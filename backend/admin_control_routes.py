"""Admin Control Center routes for the JDLX Chat web admin panel.

Ported from the localhost-only local_admin tool (local_admin/server.py) so
the web panel (src/pages/AdminPanel.jsx) offers the same control flows:
chat-user management, staff admins, room moderation extras, calls monitor,
reports/blocks, notifications & push devices, contacts/friend requests,
legal texts, media vault, generic system settings, DB browser and
maintenance actions.

Authorization mirrors the existing web panel guards (NOT the localhost
trust model of local_admin):
- reads: @admin_token_required (any live admin-panel role)
- writes: config-admin roles (super_admin/admin/manager), via
  _require_chat_config_admin()
- staff management, token minting and SQL writes: super_admin only
- a non-super_admin can never modify a super_admin (or team_system) target
Every mutation writes an admin_audit_logs row via _log_chat_admin_audit().
"""

import json
import logging
import os
import re
import secrets
import threading
import time

import jwt
from flask import Blueprint, Response, current_app, request
from werkzeug.security import generate_password_hash
from werkzeug.utils import secure_filename

import database as _db_module
import panel_sync
from auth import chat_email
from auth.google_config import google_credentials
from database import get_db
from media_signing import refresh_media_url, signed_media_url
from utils import env_vault
from utils.env_vault import ENV_OVERRIDE_KEYS, VaultError
from utils.response_utils import error_response, success_response, json_dict_body

from chat_routes import (
    CHAT_ADMIN_PANEL_ROLES,
    IMAGE_EXTENSIONS_BY_TYPE,
    _broadcast_group_metadata_update,
    _delete_chat_room_scope,
    _db_namespace,
    _emit_contact_joined_events,
    _group_call_broadcast,
    _group_call_maybe_end,
    _group_member_ids,
    _invalidate_maintenance_cache,
    _log_chat_admin_audit,
    _notify_contacts_user_joined,
    _require_chat_config_admin,
    _save_upload_file_to_disk,
    admin_token_required,
    chat_password_policy_error,
    clean_and_validate_chat_username,
    delete_chat_account_data,
    clear_deleted_upload_cache,
    format_utc_iso,
    get_client_ip_address,
    get_or_create_chat_room,
    get_or_create_direct_room,
    get_secret_key,
    invalidate_chat_auth_cache,
    is_valid_chat_email,
    log_chat_security_event,
    normalize_chat_phone,
    sniff_image_type,
)

admin_control_bp = Blueprint('admin_control', __name__, url_prefix='/api/chat')
logger = logging.getLogger(__name__)

_ROOM_KIND_SQL = (
    "CASE WHEN r.room_type = 'group' THEN 'group' "
    "WHEN r.user_two_id IS NULL THEN 'support' ELSE 'direct' END"
)

_LEGAL_PAGE_KEYS = {
    'terms': 'official_chat_terms_text',
    'privacy': 'official_chat_privacy_text',
    'grievance': 'official_chat_grievance_text',
    'child_safety': 'official_chat_child_safety_text',
    'account_deletion': 'official_chat_account_deletion_text',
}

# Security-critical and validated settings must only change through their
# dedicated /admin/settings handler (with role checks, validation and cache
# invalidation), never via the generic key/value side-door.
# Note: construction_mode and construction_mode_message remain allowed here
# because /admin/system-settings already invalidates maintenance cache for them.
_PROTECTED_SECURITY_SETTING_KEYS = frozenset({
    'rate_limits_disabled',
    'rate_limits_disabled_until',
    'ads_enabled',
    'ads_banner_enabled',
    'ads_native_enabled',
    'ads_smartlink_url',
    'ads_inpage_zone',
    'apk_download_url',
    'apk_sha256',
    'apk_version_code',
    'apk_min_version_code',
    'apk_force_update',
    'apk_version_name',
    'official_chat_logo',
    'support_email',
    'registration_enabled',
    'session_access_ttl_hours',
    'session_refresh_ttl_days',
    'media_image_max_mb',
    'media_avatar_max_mb',
    'media_audio_max_mb',
    'media_video_max_mb',
    'media_document_max_mb',
})

# Chat-realm roles that confer chat-admin powers (_require_chat_admin in
# chat_routes). Assigning them is super-admin only — otherwise any
# config-admin (manager/admin) could mint/patch a chat account straight to
# super_admin and own a privileged chat session. The panel UI only offers
# customer/specialist/admin for chat users, so this breaks no UI flow; the
# 'admin' chat role stays config-admin-assignable exactly as before.
_CHAT_PRIVILEGED_ASSIGN_ROLES = frozenset({'super_admin', 'team_admin'})


# ---------------------------------------------------------------------------
# Guards + small helpers
# ---------------------------------------------------------------------------

def _require_super_admin():
    admin_user = getattr(request, 'admin_user', None) or {}
    role = str(admin_user.get('role') or '').strip().lower()
    if role != 'super_admin':
        return error_response("This action requires a super admin", 403)
    return None


def _requester_role():
    admin_user = getattr(request, 'admin_user', None) or {}
    return str(admin_user.get('role') or '').strip().lower()


def _target_is_protected(target_role):
    """Non-super-admins may never modify super_admin/team_system targets."""
    if _requester_role() == 'super_admin':
        return False
    return str(target_role or '').strip().lower() in ('super_admin', 'team_system')


def _safe_int_arg(name, default, minimum, maximum):
    try:
        value = int(request.args.get(name, default))
    except (TypeError, ValueError):
        value = default
    return max(minimum, min(maximum, value))


_ADMIN_OVERVIEW_CACHE_LOCK = threading.Lock()
_ADMIN_OVERVIEW_CACHE = {'key': None, 'expires_at': 0.0, 'payload': None}
_ADMIN_OVERVIEW_TTL_S = 30.0
_SERVICES_REPORT_CACHE_LOCK = threading.Lock()
_SERVICES_REPORT_CACHE = {'key': None, 'expires_at': 0.0, 'payload': None}
_SERVICES_REPORT_TTL_S = 60.0
_RECURSIVE_CTE_RE = re.compile(r'\bWITH\s+RECURSIVE\b', re.I)
_QUOTED_IDENT_RE = re.compile(r'"(?:[^"]|"")*"|`(?:[^`]|``)*`|\[[^\]]*\]')
_IDENT_QUOTE_RE = re.compile(r'["`\[]\s*([A-Za-z_]\w*)\s*["`\]]')
_SAFE_BLOB_FN_RE = re.compile(
    r'\b(?:COUNT|LENGTH|OCTET_LENGTH|TYPEOF)\s*\(\s*(?:DISTINCT\s+)?(?:[A-Za-z_]\w*\.)?(?:\*|data)\s*\)',
    re.I,
)
_SELECT_KW_RE = re.compile(r'\bSELECT\b', re.I)
_FROM_KW_RE = re.compile(r'\bFROM\b', re.I)
_CLAUSE_END_RE = re.compile(r'\b(?:WHERE|GROUP|HAVING|ORDER|LIMIT|WINDOW|UNION|INTERSECT|EXCEPT|RETURNING)\b', re.I)


def _mask_quoted_idents(sql):
    """Replace quoted identifiers with same-length underscores for keyword scans."""
    return _QUOTED_IDENT_RE.sub(lambda m: '_' * len(m.group(0)), sql)


def _strip_parens(text):
    """Blank parenthesized groups so table checks inspect only the current query level."""
    out = []
    depth = 0
    for ch in text:
        if ch == '(':
            depth += 1
            out.append(' ')
        elif ch == ')':
            if depth > 0:
                depth -= 1
            out.append(' ')
        elif depth == 0:
            out.append(ch)
        else:
            out.append(' ')
    return ''.join(out)


def _blocks_uploaded_media_blob_read(stripped_no_literals):
    """True when a query tries to pull raw BLOB bytes from ``uploaded_media.data``.

    Scans SQL keywords on a quote-masked copy (so aliases like ``AS "from"``
    cannot terminate projection scans early) and strips parenthesized subqueries
    before checking target tables (avoiding false positives on safe nested reads).
    """
    raw = stripped_no_literals or ''
    norm = _IDENT_QUOTE_RE.sub(r'\1', raw)
    if not re.search(r'\buploaded_media\b', norm, re.I):
        return False

    masked = _mask_quoted_idents(raw)
    n = len(masked)
    for m in _SELECT_KW_RE.finditer(masked):
        pos = m.end()
        depth = 0
        from_match = None
        while pos < n:
            ch = masked[pos]
            if ch == '(':
                depth += 1
                pos += 1
                continue
            if ch == ')':
                if depth == 0:
                    break
                depth -= 1
                pos += 1
                continue
            if depth == 0:
                fm = _FROM_KW_RE.match(masked, pos)
                if fm:
                    from_match = fm
                    break
            pos += 1
        if from_match is None:
            continue
        proj = _IDENT_QUOTE_RE.sub(r'\1', raw[m.end():from_match.start()])
        tail_pos = from_match.end()
        depth = 0
        tail_end = n
        while tail_pos < n:
            ch = masked[tail_pos]
            if ch == '(':
                depth += 1
                tail_pos += 1
                continue
            if ch == ')':
                if depth == 0:
                    tail_end = tail_pos
                    break
                depth -= 1
                tail_pos += 1
                continue
            if depth == 0 and _CLAUSE_END_RE.match(masked, tail_pos):
                tail_end = tail_pos
                break
            tail_pos += 1
        outer_from = _IDENT_QUOTE_RE.sub(r'\1', _strip_parens(raw[from_match.end():tail_end]))
        if not re.search(r'\buploaded_media\b', outer_from, re.I):
            continue
        scrubbed_proj = _SAFE_BLOB_FN_RE.sub('SAFE_META()', proj)
        if '*' in scrubbed_proj or re.search(r'\bdata\b', scrubbed_proj, re.I):
            return True

    # Also guard DML RETURNING * / RETURNING data targeting uploaded_media at depth 0.
    ret_match = re.search(r'\bRETURNING\b', masked, re.I)
    if ret_match:
        dml_masked = masked[:ret_match.start()]
        dml_outer_tables = _IDENT_QUOTE_RE.sub(r'\1', _strip_parens(raw[:ret_match.start()]))
        if (
            re.search(r'\b(?:INSERT|UPDATE|DELETE|REPLACE)\b', dml_masked, re.I)
            and re.search(r'\buploaded_media\b', dml_outer_tables, re.I)
        ):
            ret_expr = _IDENT_QUOTE_RE.sub(r'\1', raw[ret_match.end():])
            scrubbed_ret = _SAFE_BLOB_FN_RE.sub('SAFE_META()', ret_expr)
            if '*' in scrubbed_ret or re.search(r'\bdata\b', scrubbed_ret, re.I):
                return True

    return False


def _admin_count(cursor, sql, params=()):
    try:
        row = cursor.execute(sql, params).fetchone()
        return int(row[0]) if row and row[0] is not None else 0
    except Exception as exc:
        # Never swallow TursoRequestUnavailable: re-raising aborts the overview
        # immediately (1 round-trip -> 503) instead of stalling 24 x 12s.
        turso_err = getattr(_db_module, 'TursoRequestUnavailable', None)
        if turso_err is not None and isinstance(exc, turso_err):
            raise
        return 0


def _admin_table_exists(cursor, name):
    try:
        return cursor.execute(
            "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
            (name,),
        ).fetchone() is not None
    except Exception:
        return False


def _fmt_rows(rows, *fields):
    for row in rows:
        for field in fields:
            if row.get(field):
                row[field] = format_utc_iso(row[field])
    return rows


def _is_stale_call(row, now_ts):
    state = str(row.get('state') or '')
    def _epoch(v):
        try:
            return int(v)
        except (TypeError, ValueError):
            return 0
    started = _epoch(row.get('started_at'))
    if state == 'ringing':
        return started < now_ts - 90
    if state == 'active':
        last_seen = _epoch(row.get('last_seen'))
        return last_seen < now_ts - 300 or started < now_ts - 14400
    return False


# ---------------------------------------------------------------------------
# System status / overview / health / maintenance
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/status', methods=['GET'])
@admin_token_required
def admin_control_status():
    """Runtime status flags only (no secret values ever leave the server)."""
    try:
        mode, target = _db_namespace()
    except Exception:
        mode, target = ('turso' if getattr(_db_module, 'USE_TURSO', False) else 'sqlite', '')
    if mode == 'local':
        mode = 'sqlite'
    if mode == 'turso':
        try:
            from urllib.parse import urlparse as _up
            db_label = f"Turso ({_up(str(target)).hostname or 'configured'})"
        except Exception:
            db_label = "Turso (configured)"
    else:
        try:
            db_label = os.path.relpath(str(target))
        except Exception:
            db_label = "SQLite (configured)"
    try:
        schema_current = bool(_db_module.chat_schema_is_current())
    except Exception:
        schema_current = False
    fcm_configured = any(os.environ.get(k) for k in (
        'FCM_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_JSON',
        'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_SERVICE_ACCOUNT',
        'FCM_SERVICE_ACCOUNT_FILE', 'GOOGLE_APPLICATION_CREDENTIALS',
    ))
    turn_configured = bool(
        os.environ.get('ICE_SERVERS_JSON')
        or ((os.environ.get('TURN_URLS') or os.environ.get('TURN_URL'))
            and (os.environ.get('TURN_SECRET') or os.environ.get('TURN_STATIC_AUTH_SECRET')
                 or (os.environ.get('TURN_USERNAME') and os.environ.get('TURN_CREDENTIAL'))))
    )
    return success_response({
        'db_mode': mode,
        'db_label': db_label,
        'schema_current': schema_current,
        'fcm_configured': bool(fcm_configured),
        'supabase_url': os.environ.get('SUPABASE_URL') or '',
        'supabase_private_ready': bool(os.environ.get('SUPABASE_JWT_SECRET')),
        'turn_configured': turn_configured,
    }, 'Admin control status')


@admin_control_bp.route('/admin/overview', methods=['GET'])
@admin_token_required
def admin_control_overview():
    cache_key = None
    try:
        cache_key = (_db_namespace(),)
    except Exception:
        cache_key = ('default',)
    force_refresh = str(request.args.get('refresh') or '').strip() == '1'
    now_mono = time.monotonic()
    if not force_refresh:
        with _ADMIN_OVERVIEW_CACHE_LOCK:
            if (
                _ADMIN_OVERVIEW_CACHE['payload'] is not None
                and _ADMIN_OVERVIEW_CACHE['key'] == cache_key
                and _ADMIN_OVERVIEW_CACHE['expires_at'] > now_mono
            ):
                return success_response(_ADMIN_OVERVIEW_CACHE['payload'], 'Admin overview retrieved')

    conn = get_db()
    try:
        c = conn.cursor()
        now_ts = int(time.time())
        stats = {
            'chat_users_total': _admin_count(c, "SELECT COUNT(*) FROM chat_users"),
            'chat_users_active': _admin_count(c, "SELECT COUNT(*) FROM chat_users WHERE COALESCE(is_active, 1) = 1"),
            'chat_users_disabled': _admin_count(c, "SELECT COUNT(*) FROM chat_users WHERE COALESCE(is_active, 1) = 0"),
            'chat_users_online': _admin_count(c, "SELECT COUNT(*) FROM chat_users WHERE last_seen_at >= datetime('now', '-90 seconds')"),
            'rooms_total': _admin_count(c, "SELECT COUNT(*) FROM official_chat_rooms"),
            'rooms_support': _admin_count(c, f"SELECT COUNT(*) FROM official_chat_rooms r WHERE {_ROOM_KIND_SQL} = 'support'"),
            'rooms_direct': _admin_count(c, f"SELECT COUNT(*) FROM official_chat_rooms r WHERE {_ROOM_KIND_SQL} = 'direct'"),
            'rooms_group': _admin_count(c, "SELECT COUNT(*) FROM official_chat_rooms WHERE room_type = 'group'"),
            'messages_total': _admin_count(c, "SELECT COUNT(*) FROM official_chat_messages WHERE COALESCE(deleted, 0) = 0"),
            'messages_unread_support': _admin_count(c, f"SELECT COUNT(*) FROM official_chat_messages m JOIN official_chat_rooms r ON r.id = m.room_id WHERE {_ROOM_KIND_SQL} = 'support' AND m.sender_type = 'user' AND COALESCE(m.is_read, 0) = 0"),
            'calls_live': _admin_count(c, "SELECT COUNT(*) FROM official_chat_calls WHERE state IN ('ringing', 'active') AND COALESCE(started_at, 0) > ?", (now_ts - 14400,)),
            'calls_total': _admin_count(c, "SELECT COUNT(*) FROM official_chat_calls"),
            'reports_open': _admin_count(c, "SELECT COUNT(*) FROM chat_reports WHERE COALESCE(status, 'open') = 'open'"),
            'reports_total': _admin_count(c, "SELECT COUNT(*) FROM chat_reports"),
            'blocks_total': _admin_count(c, "SELECT COUNT(*) FROM chat_blocks"),
            'contacts_synced': _admin_count(c, "SELECT COUNT(*) FROM chat_user_contacts"),
            'friend_requests_pending': _admin_count(c, "SELECT COUNT(*) FROM official_chat_friend_requests WHERE status = 'pending'"),
            'push_fcm_tokens': _admin_count(c, "SELECT COUNT(*) FROM chat_push_tokens"),
            'push_web_subs': _admin_count(c, "SELECT COUNT(*) FROM chat_push_subscriptions"),
            'notifications_total': _admin_count(c, "SELECT COUNT(*) FROM official_chat_notifications"),
            'security_events_total': _admin_count(c, "SELECT COUNT(*) FROM official_chat_security_events"),
            'rate_limit_keys': _admin_count(c, "SELECT COUNT(*) FROM chat_rate_limits"),
            'media_files': _admin_count(c, "SELECT COUNT(*) FROM uploaded_media"),
            'staff_admins': _admin_count(c, "SELECT COUNT(*) FROM users WHERE LOWER(role) IN ('super_admin', 'admin', 'manager', 'support_admin', 'inventory_admin', 'delivery_admin')"),
        }
        try:
            recent_events = _fmt_rows([dict(r) for r in c.execute(
                """SELECT e.id, e.user_id, e.event_type, e.details, e.ip_address, e.created_at,
                          u.username, u.name
                   FROM official_chat_security_events e
                   LEFT JOIN chat_users u ON u.id = e.user_id
                   ORDER BY e.id DESC LIMIT 12"""
            ).fetchall()], 'created_at')
        except Exception:
            recent_events = []
        try:
            recent_users = _fmt_rows([dict(r) for r in c.execute(
                """SELECT id, name, username, phone, email, is_active, created_at, last_seen_at
                   FROM chat_users ORDER BY id DESC LIMIT 8"""
            ).fetchall()], 'created_at', 'last_seen_at')
        except Exception:
            recent_users = []
        payload = {'stats': stats, 'recent_events': recent_events, 'recent_users': recent_users}
        with _ADMIN_OVERVIEW_CACHE_LOCK:
            _ADMIN_OVERVIEW_CACHE['key'] = cache_key
            _ADMIN_OVERVIEW_CACHE['expires_at'] = time.monotonic() + _ADMIN_OVERVIEW_TTL_S
            _ADMIN_OVERVIEW_CACHE['payload'] = payload
        return success_response(payload, 'Admin overview retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/health-probe', methods=['GET'])
@admin_token_required
def admin_control_health_probe():
    db_start = time.monotonic()
    db_ok, db_err = True, None
    try:
        conn = get_db()
        try:
            conn.execute("SELECT 1").fetchone()
        finally:
            conn.close()
    except Exception as exc:  # pragma: no cover - diagnostic path
        db_ok, db_err = False, str(exc)
    db_ms = round((time.monotonic() - db_start) * 1000, 1)
    try:
        mode, _target = _db_namespace()
        db_label = mode
    except Exception:
        db_label = 'unknown'
    # Avoid self-HTTP probing http://127.0.0.1:<port>/health from inside a worker
    # thread (wastes a gthread slot and risks self-deadlock under saturation).
    remote = {
        'url': 'in-process://health',
        'status_code': 200 if db_ok else 503,
        'latency_ms': db_ms,
        'body': json.dumps({'ok': db_ok, 'db': db_label}),
    }
    return success_response({
        'db': {'ok': db_ok, 'latency_ms': db_ms, 'error': db_err, 'label': db_label},
        'remote': remote,
    }, 'Health probe completed')


@admin_control_bp.route('/admin/maintenance/<action>', methods=['POST'])
@admin_token_required
def admin_control_maintenance(action):
    action = str(action or '').strip().lower()
    if action == 'init_db':
        denied = _require_super_admin()
        if denied:
            return denied
        _db_module.init_db()
        _m_conn = get_db()
        try:
            _log_chat_admin_audit(_m_conn, 'ADMIN_MAINTENANCE_INIT_DB', 'database', None, 'Schema verified & initialized')
            _m_conn.commit()
        finally:
            _m_conn.close()
        try:
            current = bool(_db_module.chat_schema_is_current())
        except Exception:
            current = False
        return success_response({'schema_current': current}, 'Database schema verified & initialized')
    if action == 'sweep_rate_limits':
        # Same lockout-bypass surface as DELETE /admin/security/rate-limits:
        # wiping every bucket is super-admin only (see that endpoint).
        denied = _require_super_admin()
        if denied:
            return denied
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        now_ts = int(time.time())
        if action == 'expire_stale_calls':
            c.execute(
                """UPDATE official_chat_calls
                   SET state = 'ended', ended_at = ?
                   WHERE (state = 'ringing' AND COALESCE(started_at, 0) < ?)
                      OR (state = 'active' AND (COALESCE(last_seen, started_at, 0) < ? OR COALESCE(started_at, 0) < ?))""",
                (now_ts, now_ts - 90, now_ts - 300, now_ts - 14400),
            )
            affected = c.rowcount
            message = f"Expired {affected} stale call row(s)"
        elif action == 'sweep_rate_limits':
            c.execute("DELETE FROM chat_rate_limits")
            affected = c.rowcount
            message = f"Cleared {affected} rate-limit bucket(s)"
        elif action == 'clear_typing':
            c.execute("DELETE FROM chat_typing")
            affected = c.rowcount
            message = f"Cleared {affected} typing row(s)"
        elif action == 'cleanup_sso_codes':
            c.execute("DELETE FROM official_chat_sso_codes WHERE used = 1 OR expires_at < CURRENT_TIMESTAMP")
            a1 = c.rowcount or 0
            c.execute("DELETE FROM oauth_handoff_codes WHERE used = 1 OR expires_at < CURRENT_TIMESTAMP")
            a2 = c.rowcount or 0
            affected = a1 + a2
            message = f"Removed {affected} expired/used auth code(s)"
        else:
            return error_response(f"Unknown maintenance action: {action}", 400)
        _log_chat_admin_audit(conn, 'ADMIN_MAINTENANCE', 'database', None, f"{action}: {affected} row(s)")
        conn.commit()
        return success_response({'affected': affected}, message)
    finally:
        conn.close()


@admin_control_bp.route('/admin/config-status', methods=['GET'])
@admin_token_required
def admin_control_config_status():
    """Presence-only view of server configuration (no secret values)."""
    groups = [
        ('turso', 'Production Turso database', ['TURSO_DATABASE_URL', 'TURSO_AUTH_TOKEN']),
        ('supabase', 'Supabase realtime', ['SUPABASE_URL', 'SUPABASE_JWT_SECRET']),
        ('fcm', 'Firebase push (FCM)', ['FCM_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_JSON',
                                        'GOOGLE_SERVICE_ACCOUNT_JSON', 'FCM_SERVICE_ACCOUNT_FILE',
                                        'GOOGLE_APPLICATION_CREDENTIALS']),
        ('turn', 'TURN calling relay', ['TURN_URLS', 'TURN_URL', 'TURN_SECRET',
                                        'TURN_STATIC_AUTH_SECRET', 'TURN_USERNAME', 'TURN_CREDENTIAL']),
    ]
    items = []
    for group, label, keys in groups:
        items.append({
            'group': group,
            'label': label,
            'configured': any(bool(os.environ.get(k)) for k in keys),
        })
    return success_response(
        {'items': items, 'note': 'Server environment is managed by the hosting provider; values are never exposed here.'},
        'Admin config status',
    )


# ---------------------------------------------------------------------------
# Connected-services inventory (presence + reachability only, never secrets)
# ---------------------------------------------------------------------------

def _services_probe_http(url, timeout=5):
    """GET a public URL; report only the HTTP status and latency.

    Any HTTP response (including 4xx) means the service is reachable.
    Error detail is reduced to the exception type name so no URL query,
    credential or upstream body can leak into the admin response.
    """
    import urllib.error
    import urllib.request

    started = time.monotonic()
    try:
        req = urllib.request.Request(url, headers={'User-Agent': 'JDLX-Chat-Admin-Status/1.0'})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            resp.read(2048)
            code = resp.status
        return {'status_code': code, 'latency_ms': round((time.monotonic() - started) * 1000), 'error': None}
    except urllib.error.HTTPError as exc:
        return {'status_code': exc.code, 'latency_ms': round((time.monotonic() - started) * 1000), 'error': None}
    except Exception as exc:  # DNS, TLS, timeout, connection refusal, ...
        return {'status_code': None, 'latency_ms': round((time.monotonic() - started) * 1000),
                'error': type(exc).__name__}


def _services_dns(host, timeout=3):
    import socket

    # Never mutate process-global socket.setdefaulttimeout() inside worker threads;
    # callers enforce the wall-clock timeout via ThreadPoolExecutor future.result().
    started = time.monotonic()
    try:
        socket.gethostbyname(host)
        return {'ok': True, 'latency_ms': round((time.monotonic() - started) * 1000), 'error': None}
    except Exception as exc:
        return {'ok': False, 'latency_ms': round((time.monotonic() - started) * 1000),
                'error': type(exc).__name__}


def _services_fcm_configured():
    return any(os.environ.get(k) for k in (
        'FCM_SERVICE_ACCOUNT_JSON', 'FIREBASE_SERVICE_ACCOUNT_JSON',
        'GOOGLE_SERVICE_ACCOUNT_JSON', 'GOOGLE_SERVICE_ACCOUNT',
        'FCM_SERVICE_ACCOUNT_FILE', 'GOOGLE_APPLICATION_CREDENTIALS',
    ))


def _services_turn_configured():
    return bool(
        os.environ.get('ICE_SERVERS_JSON')
        or ((os.environ.get('TURN_URLS') or os.environ.get('TURN_URL'))
            and (os.environ.get('TURN_SECRET') or os.environ.get('TURN_STATIC_AUTH_SECRET')
                 or (os.environ.get('TURN_USERNAME') and os.environ.get('TURN_CREDENTIAL'))))
    )


_SERVICES_PROBE_POOL = None
_SERVICES_PROBE_POOL_LOCK = threading.Lock()


def _get_services_probe_pool():
    """Shared bounded executor for live service reachability probes."""
    global _SERVICES_PROBE_POOL
    from concurrent.futures import ThreadPoolExecutor

    pool = _SERVICES_PROBE_POOL
    if pool is not None:
        return pool
    with _SERVICES_PROBE_POOL_LOCK:
        if _SERVICES_PROBE_POOL is None:
            _SERVICES_PROBE_POOL = ThreadPoolExecutor(
                max_workers=8,
                thread_name_prefix='jdlx-svc-probe',
            )
        return _SERVICES_PROBE_POOL


def _build_services_report():
    """One entry per connected service with live reachability where a
    credential-free probe exists. Usage/quota numbers are never invented:
    where the provider only exposes them behind an authenticated dashboard
    the entry says so and links there."""
    from concurrent.futures import wait as futures_wait

    supabase_url = (os.environ.get('SUPABASE_URL') or 'https://fpsvgonupwevbnhbiqoh.supabase.co').rstrip('/')
    probes = {
        'vercel': ('https://jdlx-chat.vercel.app/', {200}),
        'railway': ('https://jdlx-chat-production.up.railway.app/api/chat/ads-config', {200}),
        'supabase': (f'{supabase_url}/rest/v1/', {200, 401, 403}),
        'monetag': ('https://nap5k.com/tag.min.js', {200}),
        'github': ('https://api.github.com/repos/jaydevmahato224-del/JDLX-Chat', {200}),
    }
    results = {}
    pool = _get_services_probe_pool()
    futures = {key: pool.submit(_services_probe_http, url) for key, (url, _ok) in probes.items()}
    futures['dns_vercel'] = pool.submit(_services_dns, 'jdlx-chat.vercel.app')
    futures['dns_chat'] = pool.submit(_services_dns, 'chat.jdlxmobile.in')
    done, not_done = futures_wait(futures.values(), timeout=8.0)
    for fut in not_done:
        fut.cancel()
    for key, fut in futures.items():
        if fut in done:
            try:
                results[key] = fut.result(timeout=0)
            except Exception:
                results[key] = {'status_code': None, 'latency_ms': None, 'error': 'Error', 'ok': False}
        else:
            results[key] = {'status_code': None, 'latency_ms': None, 'error': 'Timeout', 'ok': False}

    def probe_entry(key):
        _url, ok_codes = probes[key]
        r = results.get(key) or {}
        code = r.get('status_code')
        if code in ok_codes:
            status = 'up'
        elif code is None:
            status = 'down'
        else:
            status = 'warning'
        detail = f"HTTP {code} reachable" if code is not None else f"Unreachable ({r.get('error') or 'no response'})"
        return status, r.get('latency_ms'), detail

    # Database (this process is already serving the admin request).
    try:
        mode, _target = _db_namespace()
        if mode == 'local':
            mode = 'sqlite'
        db_label = 'Turso (production)' if mode == 'turso' else 'SQLite (local)'
        schema_current = bool(_db_module.chat_schema_is_current())
    except Exception:
        mode, db_label, schema_current = 'unknown', 'Database', False

    try:
        from notifications.notification_service import is_chat_vapid_enabled
        vapid_ok = bool(is_chat_vapid_enabled())
    except Exception:
        vapid_ok = False

    google_oauth_ok = bool(google_credentials())
    fcm_ok = bool(_services_fcm_configured())
    turn_ok = bool(_services_turn_configured())

    v_status, v_ms, v_detail = probe_entry('vercel')
    r_status, r_ms, r_detail = probe_entry('railway')
    s_status, s_ms, s_detail = probe_entry('supabase')
    m_status, m_ms, m_detail = probe_entry('monetag')
    g_status, g_ms, g_detail = probe_entry('github')
    dns_v = results.get('dns_vercel') or {}
    dns_c = results.get('dns_chat') or {}
    dns_ok_count = int(bool(dns_v.get('ok'))) + int(bool(dns_c.get('ok')))
    dns_status = 'up' if dns_ok_count == 2 else ('warning' if dns_ok_count == 1 else 'down')

    services = [
        {
            'id': 'vercel_frontend', 'name': 'Frontend & PWA hosting', 'provider': 'Vercel',
            'purpose': 'Website and PWA app (jdlx-chat.vercel.app), APK downloads, monetag verification',
            'url': 'https://jdlx-chat.vercel.app',
            'dashboardUrl': 'https://vercel.com/jaydevmahato224-dels-projects/jdlx-chat',
            'status': v_status, 'latencyMs': v_ms, 'detail': v_detail,
            'limits': ['Bandwidth, build minutes and function usage are shown only in the Vercel dashboard (Usage tab); this panel has no Vercel token and never guesses quota numbers.',
                       'Crossing a plan limit can pause deployments or serving — check Usage before upgrading.'],
            'upgrade': 'Open the Vercel project dashboard → Usage; upgrade the project plan there if usage nears the limit.',
        },
        {
            'id': 'railway_backend', 'name': 'Backend API', 'provider': 'Railway',
            'purpose': 'Chat API, auth, admin panel data, push dispatch, ICE server credentials',
            'url': 'https://jdlx-chat-production.up.railway.app',
            'dashboardUrl': 'https://railway.app/dashboard',
            'status': r_status, 'latencyMs': r_ms, 'detail': f'Ads-config: {r_detail}',
            'limits': ['Railway usage (CPU/memory/egress) is billed from the dashboard graph; no usage API token is available to this panel.',
                       'If this service shows down while the panel loads, check the Railway deployment logs first.'],
            'upgrade': 'Open Railway → project → Metrics/Usage; scale replicas or memory there if saturated.',
        },
        {
            'id': 'database', 'name': 'Chat database', 'provider': 'Turso' if mode == 'turso' else 'SQLite',
            'purpose': 'Users, rooms, messages metadata, push tokens, admin settings',
            'url': 'https://app.turso.io' if mode == 'turso' else '',
            'dashboardUrl': 'https://app.turso.io' if mode == 'turso' else '',
            'status': 'up' if schema_current else 'warning', 'latencyMs': None,
            'detail': f'{db_label}; schema {"current" if schema_current else "not current/unreadable"}',
            'limits': ['Row/storage quota is shown in the Turso dashboard; SQLite mode is bounded by the Railway volume disk.'],
            'upgrade': 'Check Turso dashboard usage; enable maintenance cleanups (System tab) for stale media/rate-limit rows.',
        },
        {
            'id': 'supabase', 'name': 'Realtime & auth support', 'provider': 'Supabase',
            'purpose': 'Supabase Realtime channels used by the chat client (project fpsvgonupwevbnhbiqoh)',
            'url': supabase_url,
            'dashboardUrl': 'https://supabase.com/dashboard/project/fpsvgonupwevbnhbiqoh',
            'status': s_status, 'latencyMs': s_ms,
            'detail': f'{s_detail}; private channels {"ready" if os.environ.get("SUPABASE_JWT_SECRET") else "not configured (public fallback)"}',
            'limits': ['Free-tier database size, bandwidth, monthly active users and realtime connections are enforced by Supabase; usage sits in the project dashboard (Settings → Usage).'],
            'upgrade': 'Open the Supabase project dashboard → Settings → Usage; upgrade the project plan there.',
        },
        {
            'id': 'monetag_web', 'name': 'Web advertising (Monetag)', 'provider': 'Monetag',
            'purpose': 'Site 3619416 · Direct Link zone 12481716 · In-Page Push zone 12481770',
            'url': 'https://jdlx-chat.vercel.app/sponsored.html',
            'dashboardUrl': 'https://publishers.monetag.com/site/3619416/zone/12481770',
            'status': m_status, 'latencyMs': m_ms, 'detail': f'{m_detail}; zone reachability only — fill/impressions are reported in Monetag Statistics',
            'limits': ['No hard serving quota is exposed; no-fill (HTTP 204) is decided per request by Monetag eligibility and category settings.'],
            'upgrade': 'No plan upgrade applies; check Statistics and category/eligibility settings in the Monetag dashboard.',
        },
        {
            'id': 'startio_android', 'name': 'Android advertising (Start.io)', 'provider': 'Start.io',
            'purpose': 'APK ads only · App ID 211283103 · Seller ID 194883441 · SDK runs inside the Android app (no web probe possible)',
            'url': 'https://start.io',
            'dashboardUrl': 'https://start.io',
            'status': 'unknown', 'latencyMs': None,
            'detail': 'Live fill is reported by the APK About → Ad status panel; the server cannot probe the in-app SDK',
            'limits': ['Fill and revenue are account-side; limits/restrictions appear in the Start.io publisher portal.'],
            'upgrade': 'Open the Start.io publisher portal → Active Apps/Debug Dashboard for account notices.',
        },
        {
            'id': 'turn_relay', 'name': 'Voice/video TURN relay', 'provider': 'Self-hosted coturn / configured TURN',
            'purpose': 'Relay for calls behind carrier NAT (ICE credentials are minted by this backend)',
            'url': '', 'dashboardUrl': '',
            'status': 'up' if turn_ok else 'down', 'latencyMs': None,
            'detail': 'TURN configured on the backend' if turn_ok else 'No TURN credentials configured — mobile-data calls may stay silent',
            'limits': ['Self-hosted: bounded by the TURN server bandwidth/CPU (deploy/turn runbook). Hosted TURN: provider quota applies.'],
            'upgrade': 'Configure TURN_URLS + TURN_SECRET (or ICE_SERVERS_JSON) on Railway, or scale the coturn host.',
        },
        {
            'id': 'web_push', 'name': 'Browser Web Push (VAPID)', 'provider': 'VAPID / browser push services',
            'purpose': 'PWA notifications when the website is closed',
            'url': '', 'dashboardUrl': '',
            'status': 'up' if vapid_ok else 'down', 'latencyMs': None,
            'detail': 'VAPID keypair available' if vapid_ok else 'No usable VAPID keypair found',
            'limits': ['No quota in JDLX code; delivery is per-browser-subscription via the browser vendor push service.'],
            'upgrade': 'Set VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY on Railway if missing (a persisted keypair is reused when present).',
        },
        {
            'id': 'fcm_push', 'name': 'Android push (FCM)', 'provider': 'Firebase Cloud Messaging',
            'purpose': 'APK notifications via device tokens',
            'url': '', 'dashboardUrl': 'https://console.firebase.google.com',
            'status': 'up' if fcm_ok else 'down', 'latencyMs': None,
            'detail': 'FCM service-account credentials configured' if fcm_ok else 'No FCM credentials configured on the backend',
            'limits': ['FCM quota is per Firebase project (dashboard → Cloud Messaging); token counts are in this panel overview.'],
            'upgrade': 'Configure a Firebase service account on Railway (FCM_SERVICE_ACCOUNT_JSON or file) matching the APK project.',
        },
        {
            'id': 'google_oauth', 'name': 'Google sign-in (OAuth)', 'provider': 'Google Identity',
            'purpose': 'Optional Google login button on the chat login screen',
            'url': 'https://accounts.google.com', 'dashboardUrl': 'https://console.cloud.google.com/apis',
            'status': 'up' if google_oauth_ok else 'warning', 'latencyMs': None,
            'detail': 'Client settings present. Google approval and callback registration are unverified.' if google_oauth_ok else 'Google OAuth credentials are missing or invalid.',
            'limits': ['Google OAuth has no JDLX-side quota; consent-screen/app limits live in Google Cloud Console.'],
            'upgrade': 'Use a Web application client. Register the Chat callback in Google Auth Platform and configure CHAT_GOOGLE_CLIENT_ID, CHAT_GOOGLE_CLIENT_SECRET and CHAT_GOOGLE_REDIRECT_URI together.',
        },
        {
            'id': 'github', 'name': 'Source repository & deploys', 'provider': 'GitHub',
            'purpose': 'Code hosting; pushes trigger Vercel (web) and Railway (backend) deployments',
            'url': 'https://github.com/jaydevmahato224-del/JDLX-Chat',
            'dashboardUrl': 'https://github.com/jaydevmahato224-del/JDLX-Chat/actions',
            'status': g_status, 'latencyMs': g_ms, 'detail': g_detail,
            'limits': ['Actions minutes/package storage are shown on the repository Actions and Settings → Billing pages.'],
            'upgrade': 'Check Actions runs for failed deploys; usage/billing lives in GitHub Settings → Billing.',
        },
        {
            'id': 'dns_domains', 'name': 'Domains & DNS', 'provider': 'Registrar / DNS host (see dashboard)',
            'purpose': 'jdlx-chat.vercel.app and chat.jdlxmobile.in',
            'url': 'https://chat.jdlxmobile.in', 'dashboardUrl': '',
            'status': dns_status,
            'latencyMs': dns_v.get('latency_ms'),
            'detail': 'Both hostnames resolve' if dns_ok_count == 2 else f'{dns_ok_count}/2 hostnames resolve',
            'limits': ['Domain renewal/expiry is registrar-side — calendar expiry is not visible from this panel.'],
            'upgrade': 'Check expiry and DNS records at the registrar; point chat.jdlxmobile.in at the Vercel production deployment.',
        },
        {
            'id': 'sentry_frontend', 'name': 'Crash reporting (Sentry)', 'provider': 'Sentry',
            'purpose': 'Frontend crash reporting, enabled only when the build sets VITE_SENTRY_DSN',
            'url': 'https://sentry.io', 'dashboardUrl': 'https://sentry.io',
            'status': 'unknown', 'latencyMs': None,
            'detail': 'Build-time flag: the server cannot see the frontend DSN; events land in the Sentry dashboard',
            'limits': ['Event quota is enforced by the Sentry org plan (Issues → quota indicator).'],
            'upgrade': 'Open sentry.io for the org quota; set VITE_SENTRY_DSN in Vercel and redeploy to enable reporting.',
        },
    ]
    summary = {'total': len(services)}
    for key in ('up', 'down', 'warning', 'unknown'):
        summary[key] = sum(1 for s in services if s['status'] == key)
    return {
        'checkedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()),
        'summary': summary,
        'services': services,
        'note': 'Reachability is probed live at request time (max 5s per service). Usage quotas that need a provider token are linked to their dashboards instead of guessed.',
    }


@admin_control_bp.route('/admin/services-status', methods=['GET'])
@admin_token_required
def admin_services_status():
    """Connected-services inventory for the admin panel. Presence and
    reachability only — no secret values ever leave the server."""
    try:
        cache_key = (
            _db_namespace(),
            os.environ.get('SUPABASE_URL') or '',
            _services_probe_http,
            _services_dns,
        )
    except Exception:
        cache_key = None
    force_refresh = str(request.args.get('refresh') or '').strip() == '1'
    now_mono = time.monotonic()
    if cache_key is not None and not force_refresh:
        with _SERVICES_REPORT_CACHE_LOCK:
            if (
                _SERVICES_REPORT_CACHE['payload'] is not None
                and _SERVICES_REPORT_CACHE['key'] == cache_key
                and _SERVICES_REPORT_CACHE['expires_at'] > now_mono
            ):
                return success_response(_SERVICES_REPORT_CACHE['payload'], 'Services status')
    try:
        report = _build_services_report()
        if cache_key is not None:
            with _SERVICES_REPORT_CACHE_LOCK:
                _SERVICES_REPORT_CACHE['key'] = cache_key
                _SERVICES_REPORT_CACHE['expires_at'] = time.monotonic() + _SERVICES_REPORT_TTL_S
                _SERVICES_REPORT_CACHE['payload'] = report
    except Exception:  # pragma: no cover - diagnostic path
        report = {'checkedAt': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'summary': {'total': 0, 'up': 0, 'down': 0, 'warning': 0, 'unknown': 0},
                  'services': [], 'note': 'Status collection failed; individual service dashboards remain authoritative.'}
    return success_response(report, 'Services status')


# ---------------------------------------------------------------------------
# Chat users control
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/users', methods=['GET'])
@admin_token_required
def admin_control_list_users():
    q = (request.args.get('q') or '').strip().lower()
    status = (request.args.get('status') or 'all').strip().lower()
    limit = _safe_int_arg('limit', 50, 1, 200)
    offset = _safe_int_arg('offset', 0, 0, 1000000)
    sort_map = {
        'id': 'u.id',
        'name': "LOWER(COALESCE(u.name, ''))",
        'username': "LOWER(COALESCE(u.username, ''))",
        'status': 'COALESCE(u.is_active, 1)',
        'seen': 'u.last_seen_at',
        'created': 'u.created_at',
    }
    sort_key = (request.args.get('sort') or 'id').strip().lower()
    direction = 'ASC' if (request.args.get('dir') or '').strip().lower() == 'asc' else 'DESC'
    order_sql = f"{sort_map.get(sort_key, 'u.id')} {direction}, u.id DESC"

    where = "1 = 1"
    params = []
    if status == 'active':
        where += " AND COALESCE(u.is_active, 1) = 1"
    elif status == 'disabled':
        where += " AND COALESCE(u.is_active, 1) = 0"
    elif status == 'online':
        where += " AND u.last_seen_at >= datetime('now', '-90 seconds')"
    if q:
        clean = q.lstrip('@')
        digits = re.sub(r'\D', '', q)
        where += (" AND (LOWER(u.name) LIKE ? OR LOWER(COALESCE(u.username, '')) LIKE ? "
                  "OR LOWER(COALESCE(u.email, '')) LIKE ? OR COALESCE(u.phone, '') LIKE ?)")
        phone_q = digits or clean
        params.extend([f"%{clean}%", f"%{clean}%", f"%{clean}%", f"%{phone_q}%"])

    conn = get_db()
    try:
        c = conn.cursor()
        total = _admin_count(c, f"SELECT COUNT(*) FROM chat_users u WHERE {where}", params)
        users = _fmt_rows([dict(r) for r in c.execute(
            f"""SELECT u.id, u.name, u.username, u.phone, u.email, u.gender, u.bio, u.profile_image,
                       u.role, COALESCE(u.is_active, 1) AS is_active,
                       COALESCE(u.min_token_iat, 0) AS min_token_iat,
                       u.created_at, u.last_seen_at,
                       CASE WHEN u.public_key IS NOT NULL AND u.public_key != '' THEN 1 ELSE 0 END AS has_e2ee,
                       CASE WHEN u.last_seen_at >= datetime('now', '-90 seconds') THEN 1 ELSE 0 END AS is_online,
                       (SELECT COUNT(*) FROM chat_push_tokens t WHERE t.chat_user_id = u.id) AS fcm_count,
                       (SELECT COUNT(*) FROM chat_push_subscriptions s WHERE s.chat_user_id = u.id) AS web_push_count,
                       (SELECT COUNT(*) FROM chat_user_contacts cc WHERE cc.user_id = u.id) AS contacts_count
                FROM chat_users u WHERE {where} ORDER BY {order_sql} LIMIT ? OFFSET ?""",
            (*params, limit, offset),
        ).fetchall()], 'created_at', 'last_seen_at')
        for u in users:
            if u.get('profile_image'):
                u['profile_image'] = refresh_media_url(u['profile_image'])
        return success_response({'users': users, 'total': total, 'limit': limit, 'offset': offset}, 'Chat users retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/users', methods=['POST'])
@admin_token_required
@chat_email.conflict_response
def admin_control_create_user():
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    full_name = (data.get('full_name') or data.get('name') or '').strip()
    raw_username = (data.get('username') or '').strip()
    phone = normalize_chat_phone(data.get('phone'))
    email = chat_email.clean_address(data.get('email'))
    gender = (data.get('gender') or 'prefer_not_to_say').strip().lower()
    role = (data.get('role') or 'customer').strip().lower() or 'customer'
    password = data.get('password') or ''

    if role == 'team_system':
        return error_response("The team_system role is reserved for the verified team account", 400)
    if role in _CHAT_PRIVILEGED_ASSIGN_ROLES and _requester_role() != 'super_admin':
        return error_response(f"Only a super admin can assign the {role} role", 403)
    if not full_name or len(full_name) < 2:
        return error_response("Full name must be at least 2 characters", 400)
    clean_u, u_err = clean_and_validate_chat_username(raw_username)
    if u_err or not clean_u:
        return error_response(u_err or "Invalid username", 400)
    if not phone:
        return error_response("Valid 10-digit mobile number is required", 400)
    if email and not is_valid_chat_email(email):
        return error_response("Invalid email address", 400)
    pw_err = chat_password_policy_error(password)
    if pw_err:
        return error_response(pw_err, 400)

    conn = get_db()
    try:
        c = conn.cursor()
        if c.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? LIMIT 1", (clean_u,)).fetchone():
            return error_response(f"Username @{clean_u} is already taken", 409)
        if c.execute("SELECT id FROM chat_users WHERE phone = ? LIMIT 1", (phone,)).fetchone():
            return error_response("Mobile number is already registered", 409)
        if chat_email.taken(c, email):
            return error_response("Email is already registered", 409)

        pw_hash = generate_password_hash(password)
        c.execute(
            """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, role, is_active)
               VALUES (?, ?, ?, ?, ?, ?, ?, 1)""",
            (full_name, clean_u, phone, email or None, pw_hash, gender, role),
        )
        new_id = c.lastrowid
        chat_user = dict(c.execute(
            "SELECT id, google_sub, email, phone, name, username, gender, profile_image, role, is_active FROM chat_users WHERE id = ?",
            (new_id,),
        ).fetchone())
        get_or_create_chat_room(conn, new_id, full_name, clean_u)
        log_chat_security_event(conn, new_id, "ADMIN_CREATE_USER", f"Created @{clean_u} from admin panel")
        _log_chat_admin_audit(conn, 'ADMIN_CREATE_USER', 'chat_users', new_id, f"Created @{clean_u}")
        notified = _notify_contacts_user_joined(conn, chat_user)
        conn.commit()
        _emit_contact_joined_events(new_id, notified)
        return success_response({'user': chat_user}, f"Created @{clean_u}", 201)
    finally:
        conn.close()


@admin_control_bp.route('/admin/users/<int:uid>', methods=['GET'])
@admin_token_required
def admin_control_get_user(uid):
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            """SELECT id, google_sub, email, phone, name, username, gender, bio, profile_image, role,
                      COALESCE(is_active, 1) AS is_active, COALESCE(min_token_iat, 0) AS min_token_iat,
                      created_at, last_seen_at,
                      CASE WHEN public_key IS NOT NULL AND public_key != '' THEN 1 ELSE 0 END AS has_e2ee,
                      CASE WHEN identity_backup IS NOT NULL AND identity_backup != '' THEN 1 ELSE 0 END AS has_key_backup
               FROM chat_users WHERE id = ?""",
            (uid,),
        ).fetchone()
        if not row:
            return error_response("Chat user not found", 404)
        user = dict(row)
        if user.get('profile_image'):
            user['profile_image'] = refresh_media_url(user['profile_image'])
        _fmt_rows([user], 'created_at', 'last_seen_at')
        fcm_tokens = [dict(r) for r in c.execute(
            "SELECT id, device_type, device_model, SUBSTR(fcm_token, 1, 24) AS token_prefix, updated_at FROM chat_push_tokens WHERE chat_user_id = ?", (uid,),
        ).fetchall()]
        web_subs = [dict(r) for r in c.execute(
            "SELECT id, device_model, SUBSTR(endpoint, 1, 48) AS endpoint_prefix, updated_at FROM chat_push_subscriptions WHERE chat_user_id = ?", (uid,),
        ).fetchall()]
        rooms = _fmt_rows([dict(r) for r in c.execute(
            """SELECT r.id, r.title, r.room_type, r.status, r.last_message, r.last_message_at
               FROM official_chat_rooms r
               WHERE r.user_id = ? OR r.user_two_id = ?
                  OR r.id IN (SELECT room_id FROM official_chat_group_members WHERE user_id = ?)
               ORDER BY r.last_message_at DESC LIMIT 30""",
            (uid, uid, uid),
        ).fetchall()], 'last_message_at')
        events = _fmt_rows([dict(r) for r in c.execute(
            """SELECT id, event_type, details, ip_address, created_at
               FROM official_chat_security_events WHERE user_id = ?
               ORDER BY id DESC LIMIT 20""",
            (uid,),
        ).fetchall()], 'created_at')
        contacts_count = _admin_count(c, "SELECT COUNT(*) FROM chat_user_contacts WHERE user_id = ?", (uid,))
        friends_count = _admin_count(
            c,
            "SELECT COUNT(*) FROM official_chat_friend_requests WHERE status = 'accepted' AND (sender_id = ? OR receiver_id = ?)",
            (uid, uid),
        )
        return success_response({
            'user': user,
            'fcm_tokens': fcm_tokens,
            'web_subs': web_subs,
            'rooms': rooms,
            'security_events': events,
            'contacts_count': contacts_count,
            'friends_count': friends_count,
        }, 'Chat user detail retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/users/<int:uid>', methods=['PATCH'])
@admin_token_required
@chat_email.conflict_response
def admin_control_patch_user(uid):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            "SELECT id, name, username, phone, email, bio, gender, role, COALESCE(is_active, 1) AS is_active, COALESCE(min_token_iat, 0) AS min_token_iat FROM chat_users WHERE id = ?",
            (uid,),
        ).fetchone()
        if not row:
            return error_response("Chat user not found", 404)
        if _target_is_protected(row['role']):
            return error_response("This account cannot be modified from the admin panel", 403)

        name = (data.get('name') if data.get('name') is not None else row['name']) or ''
        name = str(name).strip()[:80]
        if len(name) < 2:
            return error_response("Name must be at least 2 characters", 400)

        username = row['username']
        if data.get('username') is not None and str(data.get('username')).strip():
            clean_u, u_err = clean_and_validate_chat_username(str(data.get('username')))
            if u_err or not clean_u:
                return error_response(u_err or "Invalid username", 400)
            if c.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? AND id != ? LIMIT 1", (clean_u, uid)).fetchone():
                return error_response(f"Username @{clean_u} is already taken", 409)
            username = clean_u

        phone = row['phone']
        if 'phone' in data:
            raw_phone = str(data.get('phone') or '').strip()
            if not raw_phone:
                phone = None
            else:
                phone = normalize_chat_phone(raw_phone)
                if not phone:
                    return error_response("Valid 10-digit mobile number is required", 400)
                if c.execute("SELECT id FROM chat_users WHERE phone = ? AND id != ? LIMIT 1", (phone, uid)).fetchone():
                    return error_response("Mobile number is already registered", 409)

        email = row['email']
        if 'email' in data:
            raw_email = chat_email.clean_address(data.get('email'))
            if not raw_email:
                email = None
            else:
                if not is_valid_chat_email(raw_email):
                    return error_response("Invalid email address", 400)
                if raw_email != (email or '').strip().lower() and chat_email.taken(c, raw_email, excluding=uid):
                    return error_response("Email is already registered", 409)
                email = raw_email

        bio = str(data.get('bio') if data.get('bio') is not None else (row['bio'] or '')).strip()[:200]
        gender_raw = data.get('gender') if data.get('gender') is not None else row['gender']
        gender = str(gender_raw).strip().lower() if gender_raw else None
        role = str(data.get('role') if data.get('role') is not None else (row['role'] or 'customer')).strip().lower() or 'customer'
        if role == 'team_system' and str(row['role'] or '').lower() != 'team_system':
            return error_response("The team_system role is reserved for the verified team account", 400)
        if (
            role in _CHAT_PRIVILEGED_ASSIGN_ROLES
            and role != str(row['role'] or '').strip().lower()
            and _requester_role() != 'super_admin'
        ):
            return error_response(f"Only a super admin can assign the {role} role", 403)
        is_active = int(bool(data.get('is_active'))) if 'is_active' in data else int(row['is_active'])
        min_token_iat = int(row['min_token_iat'] or 0)
        if int(row['is_active']) == 1 and is_active == 0:
            min_token_iat = int(time.time())

        c.execute(
            """UPDATE chat_users
               SET name = ?, username = ?, phone = ?, email = ?, bio = ?, gender = ?,
                   role = ?, is_active = ?, min_token_iat = ?
               WHERE id = ?""",
            (name, username, phone, email, bio, gender, role, is_active, min_token_iat, uid),
        )
        if int(row['is_active']) == 1 and is_active == 0:
            c.execute("UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?", (uid,))
        _log_chat_admin_audit(conn, 'ADMIN_UPDATE_USER', 'chat_users', uid, f"is_active={is_active},role={role}")
        conn.commit()
        if int(row['is_active']) == 1 and is_active == 0:
            invalidate_chat_auth_cache(uid)
        user = dict(c.execute(
            "SELECT id, name, username, phone, email, bio, gender, role, is_active, min_token_iat FROM chat_users WHERE id = ?", (uid,),
        ).fetchone())
        return success_response({'user': user}, 'Chat user updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/users/<int:uid>/force-logout', methods=['POST'])
@admin_token_required
def admin_control_force_logout_user(uid):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT id, role FROM chat_users WHERE id = ?", (uid,)).fetchone()
        if not row:
            return error_response("Chat user not found", 404)
        if _target_is_protected(row['role']):
            return error_response("This account cannot be modified from the admin panel", 403)
        now_ts = int(time.time())
        c.execute("UPDATE chat_users SET min_token_iat = ? WHERE id = ?", (now_ts, uid))
        c.execute("UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?", (uid,))
        _log_chat_admin_audit(conn, 'ADMIN_FORCE_LOGOUT', 'chat_users', uid, 'Forced logout (min_token_iat bump)')
        conn.commit()
        invalidate_chat_auth_cache(uid)
        return success_response({'min_token_iat': now_ts}, 'User forced to sign out')
    finally:
        conn.close()


@admin_control_bp.route('/admin/users/<int:uid>/reset-password', methods=['POST'])
@admin_token_required
def admin_control_reset_user_password(uid):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    pw_err = chat_password_policy_error(data.get('password') or '')
    if pw_err:
        return error_response(pw_err, 400)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT id, role FROM chat_users WHERE id = ?", (uid,)).fetchone()
        if not row:
            return error_response("Chat user not found", 404)
        if _target_is_protected(row['role']):
            return error_response("This account cannot be modified from the admin panel", 403)
        now_ts = int(time.time())
        c.execute(
            "UPDATE chat_users SET password_hash = ?, min_token_iat = ? WHERE id = ?",
            (generate_password_hash(data.get('password') or ''), now_ts, uid),
        )
        c.execute("UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?", (uid,))
        _log_chat_admin_audit(conn, 'ADMIN_PASSWORD_RESET', 'chat_users', uid, 'Password reset by admin')
        conn.commit()
        invalidate_chat_auth_cache(uid)
        return success_response(None, 'Password reset; user must sign in again')
    finally:
        conn.close()


@admin_control_bp.route('/admin/users/<int:uid>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_user(uid):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT id, username, role FROM chat_users WHERE id = ?", (uid,)).fetchone()
        if not row:
            return error_response("Chat user not found", 404)
        if str(row['role'] or '').strip().lower() == 'team_system':
            return error_response("The JDLX Chat Team system account cannot be deleted", 400)
        if _target_is_protected(row['role']):
            return error_response("This account cannot be modified from the admin panel", 403)

        try:
            removed_uploads = []
            deleted = delete_chat_account_data(c, uid, removed_uploads=removed_uploads)
        except PermissionError as exc:
            return error_response(str(exc), 400)
        if not deleted:
            return error_response("Chat user not found", 404)
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_USER', 'chat_users', uid, f"Deleted @{row['username']}")
        conn.commit()
        clear_deleted_upload_cache(removed_uploads)
        invalidate_chat_auth_cache(uid)
        return success_response({'deleted_user_id': uid}, 'Chat user deleted')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Staff admins
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/staff', methods=['GET'])
@admin_token_required
def admin_control_list_staff():
    conn = get_db()
    try:
        c = conn.cursor()
        if not _admin_table_exists(c, 'users'):
            return success_response({'admins': []}, 'Staff admins retrieved')
        rows = [dict(r) for r in c.execute(
            """SELECT u.id, u.name, u.email, u.role,
                      COALESCE(u.account_status, 'active') AS account_status,
                      u.created_at,
                      a.status AS admin_table_status
               FROM users u
               LEFT JOIN admins a ON a.user_id = u.id
               WHERE LOWER(u.role) IN ('super_admin', 'admin', 'manager', 'support_admin', 'inventory_admin', 'delivery_admin')
                  OR a.user_id IS NOT NULL
               ORDER BY u.id ASC"""
        ).fetchall()]
        return success_response({'admins': _fmt_rows(rows, 'created_at')}, 'Staff admins retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/staff', methods=['POST'])
@admin_token_required
def admin_control_create_staff():
    denied = _require_super_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    name = (data.get('name') or '').strip()
    email = (data.get('email') or '').strip().lower()
    role = (data.get('role') or 'admin').strip().lower()
    password = data.get('password') or ''
    if role not in CHAT_ADMIN_PANEL_ROLES:
        return error_response(f"Invalid admin role. Allowed: {', '.join(sorted(CHAT_ADMIN_PANEL_ROLES))}", 400)
    if not name or not email:
        return error_response("Name and email are required", 400)

    conn = get_db()
    try:
        c = conn.cursor()
        if not _admin_table_exists(c, 'users'):
            return error_response("users table missing — run init_db maintenance first", 400)
        existing = c.execute("SELECT id FROM users WHERE LOWER(email) = ? LIMIT 1", (email,)).fetchone()
        pw_hash = generate_password_hash(password) if password else None
        if existing:
            uid = existing['id']
            c.execute(
                "UPDATE users SET name = ?, role = ?, account_status = 'active' WHERE id = ?",
                (name, role, uid),
            )
            if pw_hash:
                c.execute("UPDATE users SET password_hash = ? WHERE id = ?", (pw_hash, uid))
        else:
            google_id = f"web_admin_{secrets.token_hex(8)}"
            c.execute(
                """INSERT INTO users (google_id, name, email, role, account_status, password_hash)
                   VALUES (?, ?, ?, ?, 'active', ?)""",
                (google_id, name, email, role, pw_hash),
            )
            uid = c.lastrowid
        if _admin_table_exists(c, 'admins'):
            c.execute(
                """INSERT INTO admins (user_id, role, status) VALUES (?, ?, 'active')
                   ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, status = 'active'""",
                (uid, role),
            )
        _log_chat_admin_audit(conn, 'ADMIN_STAFF_UPSERT', 'users', uid, f"{email} role={role}")
        conn.commit()
        return success_response({'user_id': uid, 'email': email, 'role': role}, 'Staff admin saved', 201)
    finally:
        conn.close()


@admin_control_bp.route('/admin/staff/<int:uid>', methods=['PATCH'])
@admin_token_required
def admin_control_patch_staff(uid):
    denied = _require_super_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            "SELECT id, role, COALESCE(account_status, 'active') AS account_status FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
        if not row:
            return error_response("Staff user not found", 404)
        role = str(data.get('role') if data.get('role') is not None else row['role']).strip().lower()
        status = str(data.get('account_status') if data.get('account_status') is not None else row['account_status']).strip().lower()
        if role not in (CHAT_ADMIN_PANEL_ROLES | {'user'}):
            return error_response("Invalid role", 400)
        if status not in ('active', 'disabled', 'suspended'):
            return error_response("Invalid account status", 400)
        c.execute("UPDATE users SET role = ?, account_status = ? WHERE id = ?", (role, status, uid))
        if _admin_table_exists(c, 'admins'):
            if role in CHAT_ADMIN_PANEL_ROLES:
                c.execute(
                    """INSERT INTO admins (user_id, role, status) VALUES (?, ?, ?)
                       ON CONFLICT(user_id) DO UPDATE SET role = excluded.role, status = excluded.status""",
                    (uid, role, status),
                )
            else:
                admin_status = 'disabled' if role == 'user' else status
                c.execute("UPDATE admins SET role = ?, status = ? WHERE user_id = ?", (role, admin_status, uid))
        _log_chat_admin_audit(conn, 'ADMIN_STAFF_PATCH', 'users', uid, f"role={role},status={status}")
        conn.commit()
        return success_response({'id': uid, 'role': role, 'account_status': status}, 'Staff admin updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/staff/<int:uid>/mint-token', methods=['POST'])
@admin_token_required
def admin_control_mint_staff_token(uid):
    denied = _require_super_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            "SELECT id, email, name, role, COALESCE(account_status, 'active') AS account_status FROM users WHERE id = ?",
            (uid,),
        ).fetchone()
        if not row:
            return error_response("Staff user not found", 404)
        role = str(row['role'] or '').strip().lower()
        if role not in CHAT_ADMIN_PANEL_ROLES or row['account_status'] != 'active':
            return error_response("Only active staff admins can be issued a panel token", 400)
        now_ts = int(time.time())
        token = jwt.encode({
            'user_id': int(row['id']),
            'sub': str(row['id']),
            'email': row['email'],
            'name': row['name'],
            'role': role,
            'type': 'admin',
            'iat': now_ts,
            'exp': now_ts + 3600,
        }, get_secret_key(), algorithm='HS256')
        if isinstance(token, bytes):
            token = token.decode('utf-8')
        _log_chat_admin_audit(conn, 'ADMIN_MINT_TOKEN', 'users', uid, f"Minted 1h panel token for {row['email']}")
        conn.commit()
        return success_response(
            {'token': token, 'expires_in_seconds': 3600, 'role': role},
            'Panel token minted (valid 1 hour)',
        )
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Rooms: detail, members, message/room deletion
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/rooms/<int:room_id>', methods=['GET'])
@admin_token_required
def admin_control_room_detail(room_id):
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            f"""SELECT r.*, {_ROOM_KIND_SQL} AS display_room_type,
                       u1.name AS user_name, u1.username AS user_username, u1.phone AS user_phone,
                       u2.name AS user_two_name, u2.username AS user_two_username, u2.phone AS user_two_phone
                FROM official_chat_rooms r
                LEFT JOIN chat_users u1 ON u1.id = r.user_id
                LEFT JOIN chat_users u2 ON u2.id = r.user_two_id
                WHERE r.id = ?""",
            (room_id,),
        ).fetchone()
        if not row:
            return error_response("Room not found", 404)
        room = dict(row)
        room['room_type'] = room.pop('display_room_type', room.get('room_type'))
        room.pop('e2e_secret', None)
        _fmt_rows([room], 'created_at', 'last_message_at')

        messages = _fmt_rows([dict(r) for r in c.execute(
            """SELECT id, room_id, user_id, sender_type, sender_name, username, message,
                      media_url, message_type, is_read, COALESCE(deleted, 0) AS deleted, created_at
               FROM official_chat_messages WHERE room_id = ? ORDER BY id DESC LIMIT 120""",
            (room_id,),
        ).fetchall()], 'created_at')
        messages.reverse()
        for msg in messages:
            text = msg.get('message') or ''
            encrypted = isinstance(text, str) and (text.startswith('enc:v1:') or text.startswith('enc:v2:'))
            msg['is_encrypted'] = encrypted
            msg['display_message'] = '[End-to-End Encrypted Message]' if encrypted else text
            if msg.get('media_url'):
                msg['media_url'] = refresh_media_url(msg['media_url'])

        members = []
        try:
            members = _fmt_rows([dict(r) for r in c.execute(
                """SELECT gm.room_id, gm.user_id, gm.role, gm.joined_at,
                          u.name, u.username, u.phone
                   FROM official_chat_group_members gm
                   LEFT JOIN chat_users u ON u.id = gm.user_id
                   WHERE gm.room_id = ?
                   ORDER BY (gm.role IN ('admin', 'creator')) DESC, gm.joined_at ASC""",
                (room_id,),
            ).fetchall()], 'joined_at')
        except Exception:
            members = []
        return success_response({'room': room, 'messages': messages, 'members': members}, 'Room detail retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/rooms/<int:room_id>', methods=['PATCH'])
@admin_token_required
def admin_control_patch_room(room_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    conn = get_db()
    try:
        c = conn.cursor()
        if not c.execute("SELECT id FROM official_chat_rooms WHERE id = ?", (room_id,)).fetchone():
            return error_response("Room not found", 404)
        changed = []
        if data.get('status') is not None:
            status_val = str(data.get('status')).strip().lower()
            if status_val not in ('active', 'closed', 'flagged'):
                return error_response("Invalid room status", 400)
            c.execute("UPDATE official_chat_rooms SET status = ? WHERE id = ?", (status_val, room_id))
            changed.append('status')
        if data.get('assigned_specialist') is not None:
            c.execute(
                "UPDATE official_chat_rooms SET assigned_specialist = ? WHERE id = ?",
                (str(data.get('assigned_specialist') or '').strip()[:120], room_id),
            )
            changed.append('assigned_specialist')
        if data.get('title') is not None and str(data.get('title') or '').strip():
            c.execute(
                "UPDATE official_chat_rooms SET title = ? WHERE id = ?",
                (str(data.get('title')).strip()[:120], room_id),
            )
            changed.append('title')
        _log_chat_admin_audit(conn, 'ADMIN_PATCH_ROOM', 'official_chat_rooms', room_id, f"Updated: {', '.join(changed) or 'none'}")
        conn.commit()
        return success_response({'updated': changed}, 'Room updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/rooms/<int:room_id>/members', methods=['POST'])
@admin_token_required
def admin_control_add_room_member(room_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    identifier = str(data.get('identifier') or '').strip()
    if not identifier:
        return error_response("Member identifier is required", 400)
    role = 'admin' if str(data.get('role') or '').strip().lower() == 'admin' else 'member'
    conn = get_db()
    try:
        c = conn.cursor()
        room = c.execute("SELECT id, room_type FROM official_chat_rooms WHERE id = ?", (room_id,)).fetchone()
        if not room or str(room['room_type'] or '') != 'group':
            return error_response("Group room not found", 404)
        ident = identifier.lstrip('@').strip().lower()
        if ident.isdigit():
            user = c.execute("SELECT id FROM chat_users WHERE id = ? LIMIT 1", (int(ident),)).fetchone()
        else:
            user = c.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? LIMIT 1", (ident,)).fetchone()
        if not user:
            return error_response("User not found", 404)
        uid = int(user['id'])
        c.execute(
            """INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)
               ON CONFLICT(room_id, user_id) DO UPDATE SET role = excluded.role""",
            (room_id, uid, role),
        )
        _log_chat_admin_audit(conn, 'ADMIN_ROOM_MEMBER_ADD', 'official_chat_rooms', room_id, f"user={uid} role={role}")
        conn.commit()
        return success_response({'user_id': uid, 'role': role}, 'Group member saved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/rooms/<int:room_id>/members/<int:member_id>', methods=['PATCH'])
@admin_token_required
def admin_control_patch_room_member(room_id, member_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    role = str(data.get('role') or '').strip().lower()
    if role not in ('admin', 'member'):
        return error_response("Invalid member role", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(
            "UPDATE official_chat_group_members SET role = ? WHERE room_id = ? AND user_id = ?",
            (role, room_id, member_id),
        )
        if not c.rowcount:
            return error_response("Group member not found", 404)
        _log_chat_admin_audit(conn, 'ADMIN_ROOM_MEMBER_ROLE', 'official_chat_rooms', room_id, f"user={member_id} role={role}")
        conn.commit()
        return success_response({'user_id': member_id, 'role': role}, 'Group member updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/rooms/<int:room_id>/members/<int:member_id>', methods=['DELETE'])
@admin_token_required
def admin_control_remove_room_member(room_id, member_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        room_row = c.execute(
            "SELECT id, user_id, COALESCE(room_type, 'direct') AS room_type FROM official_chat_rooms WHERE id = ?",
            (room_id,),
        ).fetchone()
        if room_row and room_row['room_type'] == 'group' and int(room_row['user_id'] or 0) == int(member_id):
            successor = c.execute(
                """SELECT user_id FROM official_chat_group_members
                   WHERE room_id = ? AND user_id != ?
                   ORDER BY CASE WHEN role IN ('admin', 'creator') THEN 0 ELSE 1 END, joined_at ASC, user_id ASC
                   LIMIT 1""",
                (room_id, member_id),
            ).fetchone()
            if not successor:
                return error_response("Cannot remove the sole owner from a group; delete the room instead", 400)
            c.execute(
                "UPDATE official_chat_group_members SET role = 'admin' WHERE room_id = ? AND user_id = ?",
                (room_id, successor['user_id']),
            )
            c.execute(
                "UPDATE official_chat_rooms SET user_id = ? WHERE id = ?",
                (successor['user_id'], room_id),
            )
        c.execute("DELETE FROM official_chat_group_members WHERE room_id = ? AND user_id = ?", (room_id, member_id))
        if not c.rowcount:
            return error_response("User is not a member of this group", 404)
        for cleanup_tbl in (
            'official_chat_read_state',
            'official_chat_room_deliveries',
            'official_chat_message_saves',
            'chat_typing',
        ):
            if _admin_table_exists(c, cleanup_tbl):
                c.execute(f"DELETE FROM {cleanup_tbl} WHERE room_id = ? AND user_id = ?", (room_id, member_id))
        remaining_ids = _group_member_ids(c, room_id) if _admin_table_exists(c, 'official_chat_group_members') else []
        affected_calls = set()
        if _admin_table_exists(c, 'official_chat_group_call_participants') and _admin_table_exists(c, 'official_chat_group_calls'):
            now_gc_ts = int(time.time())
            left_calls = c.execute(
                """UPDATE official_chat_group_call_participants
                      SET state = 'left'
                    WHERE user_id = ? AND state IN ('invited', 'joined')
                      AND group_call_id IN (
                          SELECT id FROM official_chat_group_calls WHERE room_id = ? AND state != 'ended'
                      )
                   RETURNING group_call_id""",
                (member_id, room_id),
            ).fetchall()
            affected_calls = {int(r['group_call_id']) for r in left_calls}
            for gcid in affected_calls:
                _group_call_maybe_end(c, gcid, now_gc_ts)
        _log_chat_admin_audit(conn, 'ADMIN_ROOM_MEMBER_REMOVE', 'official_chat_rooms', room_id, f"user={member_id}")
        conn.commit()
        for gcid in affected_calls:
            _group_call_broadcast(remaining_ids, "group_call_participant_left", {
                "group_call_id": gcid, "room_id": room_id, "user_id": member_id,
            })
        try:
            _broadcast_group_metadata_update(room_id, [*remaining_ids, member_id], action='member_removed')
        except Exception:
            pass
        return success_response(None, 'Group member removed')
    finally:
        conn.close()


@admin_control_bp.route('/admin/messages/<int:msg_id>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_message(msg_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    hard = str(request.args.get('hard') or '').strip() == '1'
    conn = get_db()
    try:
        c = conn.cursor()
        if not c.execute("SELECT id FROM official_chat_messages WHERE id = ? LIMIT 1", (msg_id,)).fetchone():
            return error_response("Message not found", 404)
        if hard:
            c.execute("DELETE FROM chat_message_reactions WHERE message_id = ?", (msg_id,))
            c.execute("DELETE FROM chat_message_hides WHERE message_id = ?", (msg_id,))
            c.execute("DELETE FROM official_chat_messages WHERE id = ?", (msg_id,))
        else:
            c.execute(
                "UPDATE official_chat_messages SET deleted = 1, message = '[Removed by Admin]', media_url = NULL WHERE id = ?",
                (msg_id,),
            )
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_MESSAGE', 'official_chat_messages', msg_id, f"hard={hard}")
        conn.commit()
        return success_response({'deleted': msg_id, 'hard': hard}, 'Message deleted')
    finally:
        conn.close()


@admin_control_bp.route('/admin/rooms/<int:room_id>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_room(room_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        if not c.execute("SELECT id FROM official_chat_rooms WHERE id = ?", (room_id,)).fetchone():
            return error_response("Room not found", 404)
        _delete_chat_room_scope(c, room_id)
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_ROOM', 'official_chat_rooms', room_id, 'Room deleted')
        conn.commit()
        return success_response({'deleted_room_id': room_id}, 'Room deleted')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Calls monitor
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/calls', methods=['GET'])
@admin_token_required
def admin_control_list_calls():
    state_filter = (request.args.get('state') or 'all').strip().lower()
    limit = _safe_int_arg('limit', 100, 1, 250)
    where = "1 = 1"
    if state_filter == 'live':
        where += " AND c.state IN ('ringing', 'active')"
    elif state_filter == 'ended':
        where += " AND c.state = 'ended'"
    conn = get_db()
    try:
        c = conn.cursor()
        calls = [dict(r) for r in c.execute(
            f"""SELECT c.id, c.room_id, c.caller_id, c.callee_id, c.call_type, c.state,
                       c.started_at, c.answered_at, c.ended_at, c.last_seen,
                       u1.name AS caller_name, u1.username AS caller_username,
                       u2.name AS callee_name, u2.username AS callee_username
                FROM official_chat_calls c
                LEFT JOIN chat_users u1 ON u1.id = c.caller_id
                LEFT JOIN chat_users u2 ON u2.id = c.callee_id
                WHERE {where} ORDER BY c.id DESC LIMIT ?""",
            (limit,),
        ).fetchall()]
        now_ts = int(time.time())
        for row in calls:
            def _epoch(v):
                try:
                    return int(v)
                except (TypeError, ValueError):
                    return 0
            row['started_epoch'] = _epoch(row.get('started_at'))
            answered = _epoch(row.get('answered_at'))
            ended = _epoch(row.get('ended_at'))
            row['duration_seconds'] = max(0, (ended or now_ts) - answered) if answered else 0
            row['stale'] = _is_stale_call(row, now_ts) if row.get('state') in ('ringing', 'active') else False
        return success_response({'calls': calls}, 'Calls retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/calls/<int:call_id>/force-end', methods=['POST'])
@admin_token_required
def admin_control_force_end_call(call_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute(
            "SELECT id, room_id, caller_id, callee_id FROM official_chat_calls WHERE id = ?",
            (call_id,),
        ).fetchone()
        if not row:
            return error_response("Call not found", 404)
        now_ts = int(time.time())
        c.execute(
            "UPDATE official_chat_calls SET state = 'ended', ended_at = ? WHERE id = ?",
            (now_ts, call_id),
        )
        _log_chat_admin_audit(conn, 'ADMIN_FORCE_END_CALL', 'official_chat_calls', call_id, f"room={row['room_id']}")
        conn.commit()
        return success_response({'call_id': call_id, 'ended_at': now_ts}, 'Call ended')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Reports & blocks
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/reports', methods=['GET'])
@admin_token_required
def admin_control_list_reports():
    status = (request.args.get('status') or 'all').strip().lower()
    where = "1 = 1"
    params = []
    if status != 'all':
        where += " AND COALESCE(rep.status, 'open') = ?"
        params.append(status)
    conn = get_db()
    try:
        c = conn.cursor()
        reports = _fmt_rows([dict(r) for r in c.execute(
            f"""SELECT rep.*, u1.name AS reporter_name, u1.username AS reporter_username,
                       u2.name AS reported_name, u2.username AS reported_username,
                       COALESCE(u2.is_active, 1) AS reported_is_active
                FROM chat_reports rep
                LEFT JOIN chat_users u1 ON u1.id = rep.reporter_id
                LEFT JOIN chat_users u2 ON u2.id = rep.reported_id
                WHERE {where} ORDER BY
                  CASE WHEN rep.reason='child_safety' AND COALESCE(rep.status,'open')='open'
                       THEN 0 ELSE 1 END, rep.id DESC LIMIT 150""",
            params,
        ).fetchall()], 'created_at')
        return success_response({'reports': reports}, 'Reports retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/reports/<int:report_id>', methods=['PATCH'])
@admin_token_required
def admin_control_patch_report(report_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    status = str(data.get('status') or 'reviewed').strip().lower()
    if status not in ('open', 'reviewed', 'resolved', 'dismissed'):
        return error_response("Invalid report status", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT * FROM chat_reports WHERE id = ?", (report_id,)).fetchone()
        if not row:
            return error_response("Report not found", 404)
        if data.get('ban_reported') and row['reported_id']:
            target = c.execute("SELECT role FROM chat_users WHERE id = ?", (row['reported_id'],)).fetchone()
            if target and _target_is_protected(target['role']):
                return error_response("This account cannot be modified from the admin panel", 403)
        c.execute("UPDATE chat_reports SET status = ? WHERE id = ?", (status, report_id))
        banned_uid = None
        if data.get('ban_reported') and row['reported_id']:
            now_ts = int(time.time())
            banned_uid = int(row['reported_id'])
            c.execute(
                "UPDATE chat_users SET is_active = 0, min_token_iat = ? WHERE id = ?",
                (now_ts, banned_uid),
            )
            c.execute("UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?", (banned_uid,))
            _log_chat_admin_audit(conn, 'ADMIN_BAN_FROM_REPORT', 'chat_users', banned_uid, f"report={report_id}")
        if data.get('block_pair') and row['reporter_id'] and row['reported_id']:
            c.execute(
                "INSERT OR IGNORE INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)",
                (row['reporter_id'], row['reported_id']),
            )
        _log_chat_admin_audit(conn, 'ADMIN_PATCH_REPORT', 'chat_reports', report_id, f"status={status}")
        conn.commit()
        if banned_uid is not None:
            invalidate_chat_auth_cache(banned_uid)
        return success_response({'id': report_id, 'status': status}, 'Report updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/blocks', methods=['GET'])
@admin_token_required
def admin_control_list_blocks():
    conn = get_db()
    try:
        c = conn.cursor()
        blocks = _fmt_rows([dict(r) for r in c.execute(
            """SELECT b.blocker_id, b.blocked_id, b.created_at,
                      u1.name AS blocker_name, u1.username AS blocker_username,
                      u2.name AS blocked_name, u2.username AS blocked_username
               FROM chat_blocks b
               LEFT JOIN chat_users u1 ON u1.id = b.blocker_id
               LEFT JOIN chat_users u2 ON u2.id = b.blocked_id
               ORDER BY b.created_at DESC LIMIT 200"""
        ).fetchall()], 'created_at')
        return success_response({'blocks': blocks}, 'Blocks retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/blocks', methods=['DELETE'])
@admin_token_required
def admin_control_delete_block():
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    raw_blocker = data.get('blocker_id')
    raw_blocked = data.get('blocked_id')
    if isinstance(raw_blocker, bool) or isinstance(raw_blocked, bool):
        return error_response("blocker_id and blocked_id must be valid integers", 400)
    try:
        blocker_id = int(raw_blocker)
        blocked_id = int(raw_blocked)
    except (TypeError, ValueError):
        return error_response("blocker_id and blocked_id are required", 400)
    if blocker_id <= 0 or blocked_id <= 0:
        return error_response("blocker_id and blocked_id must be positive integers", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(
            "DELETE FROM chat_blocks WHERE blocker_id = ? AND blocked_id = ?",
            (blocker_id, blocked_id),
        )
        _log_chat_admin_audit(conn, 'ADMIN_UNBLOCK_PAIR', 'chat_blocks', None, f"{blocker_id}->{blocked_id}")
        conn.commit()
        return success_response(None, 'Block removed')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Notifications & push devices
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/notifications', methods=['GET'])
@admin_token_required
def admin_control_list_notifications():
    conn = get_db()
    try:
        c = conn.cursor()
        notifications = _fmt_rows([dict(r) for r in c.execute(
            """SELECT n.*, u.username, u.name AS user_name
               FROM official_chat_notifications n
               LEFT JOIN chat_users u ON u.id = n.user_id
               ORDER BY n.id DESC LIMIT 120"""
        ).fetchall()], 'created_at')
        return success_response({'notifications': notifications}, 'Notifications retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/notifications/<int:nid>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_notification(nid):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute("DELETE FROM official_chat_notifications WHERE id = ?", (nid,))
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_NOTIFICATION', 'official_chat_notifications', nid, 'Notification deleted')
        conn.commit()
        return success_response(None, 'Notification deleted')
    finally:
        conn.close()


@admin_control_bp.route('/admin/push-devices', methods=['GET'])
@admin_token_required
def admin_control_list_push_devices():
    conn = get_db()
    try:
        c = conn.cursor()
        fcm = [dict(r) for r in c.execute(
            """SELECT t.id, t.chat_user_id, SUBSTR(t.fcm_token, 1, 28) AS token_preview,
                      t.device_type, t.device_model, t.updated_at, u.username, u.name
               FROM chat_push_tokens t
               LEFT JOIN chat_users u ON u.id = t.chat_user_id
               ORDER BY t.id DESC LIMIT 120"""
        ).fetchall()]
        web = [dict(r) for r in c.execute(
            """SELECT s.id, s.chat_user_id, SUBSTR(s.endpoint, 1, 56) AS endpoint_preview,
                      s.device_model, s.updated_at, u.username, u.name
               FROM chat_push_subscriptions s
               LEFT JOIN chat_users u ON u.id = s.chat_user_id
               ORDER BY s.id DESC LIMIT 120"""
        ).fetchall()]
        return success_response({'fcm': fcm, 'web': web}, 'Push devices retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/push-devices/<kind>/<int:device_id>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_push_device(kind, device_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    tables = {'fcm': 'chat_push_tokens', 'web': 'chat_push_subscriptions'}
    kind = str(kind or '').strip().lower()
    if kind not in tables:
        return error_response("Invalid push device kind", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(f"DELETE FROM {tables[kind]} WHERE id = ?", (device_id,))
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_PUSH_DEVICE', tables[kind], device_id, f"kind={kind}")
        conn.commit()
        return success_response(None, 'Push device removed')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Contacts & friend requests
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/contacts', methods=['GET'])
@admin_token_required
def admin_control_list_contacts():
    q = (request.args.get('q') or '').strip()
    where = "1 = 1"
    params = []
    if q:
        digits = re.sub(r'\D', '', q)
        if digits:
            where += " AND (c.contact_phone LIKE ? OR CAST(c.user_id AS TEXT) = ? OR LOWER(COALESCE(c.contact_name, '')) LIKE ?)"
            params.extend([f"%{digits}%", q, f"%{q.lower()}%"])
        else:
            clean = q.lstrip('@').lower()
            where += " AND (LOWER(COALESCE(c.contact_name, '')) LIKE ? OR LOWER(COALESCE(owner.username, '')) LIKE ? OR LOWER(COALESCE(owner.name, '')) LIKE ?)"
            params.extend([f"%{clean}%", f"%{clean}%", f"%{clean}%"])
    conn = get_db()
    try:
        c = conn.cursor()
        contacts = [dict(r) for r in c.execute(
            f"""SELECT c.id, c.user_id, c.contact_phone, c.contact_name, c.updated_at,
                       owner.username AS owner_username, owner.name AS owner_name,
                       matched.id AS matched_user_id, matched.username AS matched_username,
                       matched.name AS matched_name
                FROM chat_user_contacts c
                LEFT JOIN chat_users owner ON owner.id = c.user_id
                LEFT JOIN chat_users matched ON matched.phone = c.contact_phone
                WHERE {where} ORDER BY c.id DESC LIMIT 150""",
            params,
        ).fetchall()]
        return success_response({'contacts': contacts}, 'Contacts retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/friend-requests', methods=['GET'])
@admin_token_required
def admin_control_list_friend_requests():
    status = (request.args.get('status') or 'all').strip().lower()
    where = "1 = 1"
    params = []
    if status != 'all':
        where += " AND fr.status = ?"
        params.append(status)
    conn = get_db()
    try:
        c = conn.cursor()
        requests_list = [dict(r) for r in c.execute(
            f"""SELECT fr.*, u1.name AS sender_name, u1.username AS sender_username,
                       u2.name AS receiver_name, u2.username AS receiver_username
                FROM official_chat_friend_requests fr
                LEFT JOIN chat_users u1 ON u1.id = fr.sender_id
                LEFT JOIN chat_users u2 ON u2.id = fr.receiver_id
                WHERE {where} ORDER BY fr.id DESC LIMIT 150""",
            params,
        ).fetchall()]
        return success_response({'requests': requests_list}, 'Friend requests retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/friend-requests/<int:fr_id>', methods=['PATCH'])
@admin_token_required
def admin_control_patch_friend_request(fr_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    status = str(data.get('status') or '').strip().lower()
    if status not in ('pending', 'accepted', 'declined'):
        return error_response("Invalid friend request status", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT * FROM official_chat_friend_requests WHERE id = ?", (fr_id,)).fetchone()
        if not row:
            return error_response("Friend request not found", 404)
        c.execute(
            "UPDATE official_chat_friend_requests SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (status, fr_id),
        )
        if status == 'accepted':
            try:
                get_or_create_direct_room(conn, int(row['sender_id']), int(row['receiver_id']))
            except Exception:
                pass
        _log_chat_admin_audit(conn, 'ADMIN_PATCH_FRIEND_REQUEST', 'official_chat_friend_requests', fr_id, f"status={status}")
        conn.commit()
        return success_response({'id': fr_id, 'status': status}, 'Friend request updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/friend-requests/<int:fr_id>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_friend_request(fr_id):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute("DELETE FROM official_chat_friend_requests WHERE id = ?", (fr_id,))
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_FRIEND_REQUEST', 'official_chat_friend_requests', fr_id, 'Friend request deleted')
        conn.commit()
        return success_response(None, 'Friend request deleted')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Generic system settings + legal texts
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/system-settings', methods=['GET'])
@admin_token_required
def admin_control_list_system_settings():
    conn = get_db()
    try:
        c = conn.cursor()
        rows = [dict(r) for r in c.execute(
            "SELECT key, value FROM system_settings ORDER BY key ASC"
        ).fetchall()]
        return success_response({'settings': rows}, 'System settings retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/system-settings', methods=['POST'])
@admin_token_required
def admin_control_upsert_system_settings():
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    updates = data.get('settings')
    if not isinstance(updates, dict):
        if 'key' in data:
            updates = {data.get('key'): data.get('value')}
        else:
            return error_response("settings object or key/value is required", 400)
    for raw_key in updates:
        bad_key = str(raw_key or '').strip()
        if bad_key in _PROTECTED_SECURITY_SETTING_KEYS:
            msg = (
                "Manage rate-limit pause from Chat Settings with super-admin step-up confirmation."
                if bad_key.startswith('rate_limits_')
                else f"Manage '{bad_key}' through its dedicated Chat Settings endpoint."
            )
            return error_response(msg, 403)
    conn = get_db()
    try:
        c = conn.cursor()
        written = []
        for raw_key, raw_value in updates.items():
            key = str(raw_key or '').strip()[:120]
            if not key:
                continue
            str_val = '' if raw_value is None else (str(raw_value).lower() if isinstance(raw_value, bool) else str(raw_value))
            c.execute(
                """INSERT INTO system_settings (key, value) VALUES (?, ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (key, str_val),
            )
            written.append(key)
        _log_chat_admin_audit(conn, 'ADMIN_SYSTEM_SETTINGS', 'system_settings', None, f"Keys: {', '.join(written)[:400]}")
        conn.commit()
        if {'construction_mode', 'construction_mode_message'}.intersection(written):
            _invalidate_maintenance_cache()
        return success_response({'updated_keys': written}, 'System settings saved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/system-settings/<path:key>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_system_setting(key):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    bad_key = str(key or '').strip()
    if bad_key in _PROTECTED_SECURITY_SETTING_KEYS:
        msg = (
            "Manage rate-limit pause from Chat Settings with super-admin step-up confirmation."
            if bad_key.startswith('rate_limits_')
            else f"Manage '{bad_key}' through its dedicated Chat Settings endpoint."
        )
        return error_response(msg, 403)
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute("DELETE FROM system_settings WHERE key = ?", (str(key),))
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_SYSTEM_SETTING', 'system_settings', None, f"key={key}")
        conn.commit()
        if key in ('construction_mode', 'construction_mode_message'):
            _invalidate_maintenance_cache()
        return success_response(None, 'Setting deleted (app default restored)')
    finally:
        conn.close()


@admin_control_bp.route('/admin/legal/<page>', methods=['GET'])
@admin_token_required
def admin_control_get_legal(page):
    key = _LEGAL_PAGE_KEYS.get(str(page or '').strip().lower())
    if not key:
        return error_response("Unknown legal page", 404)
    conn = get_db()
    try:
        c = conn.cursor()
        row = c.execute("SELECT value FROM system_settings WHERE key = ?", (key,)).fetchone()
        return success_response(
            {'page': page, 'key': key, 'content': (row['value'] if row and row['value'] else '')},
            'Legal text retrieved',
        )
    finally:
        conn.close()


@admin_control_bp.route('/admin/legal/<page>', methods=['POST'])
@admin_token_required
def admin_control_post_legal(page):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    page_key = str(page or '').strip().lower()
    key = _LEGAL_PAGE_KEYS.get(page_key)
    if not key:
        return error_response("Unknown legal page", 400)
    data = json_dict_body(request)
    content = data.get('content')
    if not isinstance(content, str) or not content.strip():
        return error_response("Legal content is required", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        c.execute(
            """INSERT INTO system_settings (key, value) VALUES (?, ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
            (key, content.strip()),
        )
        _log_chat_admin_audit(conn, f'ADMIN_UPDATE_{page_key.upper()}', 'system_settings', None, f"key={key}")
        conn.commit()
        return success_response({'key': key}, 'Legal text saved')
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Media vault
# ---------------------------------------------------------------------------

def _upload_folder():
    configured = current_app.config.get('UPLOAD_FOLDER')
    if configured:
        return configured
    return os.path.join(os.path.dirname(os.path.abspath(__file__)), 'static', 'uploads')


@admin_control_bp.route('/admin/media', methods=['GET'])
@admin_token_required
def admin_control_list_media():
    conn = get_db()
    try:
        c = conn.cursor()
        if not _admin_table_exists(c, 'uploaded_media'):
            return success_response({'media': []}, 'Media retrieved')
        rows = [dict(r) for r in c.execute(
            """SELECT id, filename, mime_type, LENGTH(data) AS byte_size, created_at
               FROM uploaded_media ORDER BY id DESC LIMIT 120"""
        ).fetchall()]
        folder = _upload_folder()
        for row in rows:
            _fmt_rows([row], 'created_at')
            row['on_disk'] = os.path.isfile(os.path.join(folder, os.path.basename(row.get('filename') or '')))
            row['preview_url'] = signed_media_url(f"/static/uploads/{row['filename']}") if row.get('filename') else None
        return success_response({'media': rows}, 'Media retrieved')
    finally:
        conn.close()


@admin_control_bp.route('/admin/media/<path:filename>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_media(filename):
    denied = _require_chat_config_admin()
    if denied:
        return denied
    safe = os.path.basename(str(filename or ''))
    if not safe:
        return error_response("Invalid filename", 400)
    conn = get_db()
    try:
        c = conn.cursor()
        if _admin_table_exists(c, 'uploaded_media'):
            c.execute("DELETE FROM uploaded_media WHERE filename = ?", (safe,))
        _log_chat_admin_audit(conn, 'ADMIN_DELETE_MEDIA', 'uploaded_media', None, f"filename={safe}")
        conn.commit()
    finally:
        conn.close()
    try:
        disk_path = os.path.join(_upload_folder(), safe)
        if os.path.isfile(disk_path):
            os.unlink(disk_path)
    except OSError:
        pass
    return success_response(None, 'Media deleted')


# ---------------------------------------------------------------------------
# Rate-limit clearing (list already exists at /admin/security/rate-limits)
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/security/rate-limits', methods=['DELETE'])
@admin_token_required
def admin_control_clear_rate_limits():
    # Clearing buckets defeats brute-force lockouts, so this sits in the
    # super-admin tier alongside pausing rate limits (chat settings kill
    # switch): a manager/config-admin must not wipe every bucket — or
    # iterate the list endpoint resetting buckets one by one. Super-admin
    # single-bucket unlocks and bulk clears remain available (audited).
    denied = _require_super_admin()
    if denied:
        return denied
    key = (request.args.get('key') or '').strip()
    conn = get_db()
    try:
        c = conn.cursor()
        if key:
            c.execute("DELETE FROM chat_rate_limits WHERE key = ?", (key,))
        else:
            c.execute("DELETE FROM chat_rate_limits")
        affected = c.rowcount or 0
        _log_chat_admin_audit(conn, 'ADMIN_CLEAR_RATE_LIMITS', 'chat_rate_limits', None, f"key={key or 'ALL'} cleared={affected}")
        conn.commit()
        return success_response({'cleared': affected}, f"Cleared {affected} rate-limit bucket(s)")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# DB browser + SQL console (super-admin writes only, always audited)
# ---------------------------------------------------------------------------

def _quote_ident(name):
    return '"' + str(name).replace('"', '""') + '"'


# DB Browser / SQL-console secret handling.
# The browser endpoints used to be readable by ANY live admin-panel role and
# returned every column verbatim — password hashes, the VAPID private key,
# live push/session/OAuth-handoff tokens and key/value secrets such as
# jwt_fallback_secret leaked to low-privilege admins. Defense in depth:
#   1. DB Browser (tables + rows) is super-admin only, like staff/SQL writes.
#   2. Sensitive columns are ALWAYS masked in browser rows (even for
#      super-admins — the browser is for operational rows, and grid shape /
#      column names stay intact so the panel flow is unchanged).
#   3. SQL console keeps its existing roles (config-admin reads, super
#      writes) but non-super callers can neither reference sensitive columns
#      nor receive them back from SELECT * — results are masked by column
#      name. Super-admin console output is unchanged (and already audited).
_DB_REDACTED = '[REDACTED]'

_DB_SENSITIVE_EXACT_COLUMNS = frozenset({
    'password_hash', 'password_salt', 'security_pin_hash', 'pin_hash',
    'private_key', 'secret', 'e2e_secret', 'jwt_fallback_secret', 'fcm_token', 'token',
    'auth_token', 'access_token', 'refresh_token', 'id_token',
    'setup_token', 'share_token', 'otp_hash', 'otp_salt', 'env_value',
    'previous_value', 'user_json', 'jti', 'code', 'challenge',
    'identity_backup', 'identity_backup_verifier', 'p256dh', 'auth', 'endpoint',
})

_DB_SENSITIVE_BY_TABLE = {
    'oauth_handoff_codes': frozenset({'code', 'challenge', 'token', 'user_json'}),
    'admin_env_overrides': frozenset({'env_value', 'previous_value'}),
}

_DB_KV_VALUE_TABLES = frozenset({'chat_system_config', 'system_settings'})

_DB_NON_SUPER_BLOCKED_TABLES_RE = re.compile(
    r'\b(oauth_handoff_codes|admin_env_overrides|chat_vapid_keys|'
    r'chat_push_subscriptions|chat_push_tokens|chat_refresh_tokens|'
    r'chat_session_revocations|official_chat_sso_codes)\b',
    re.I,
)

_SQL_READ_ONLY_PRAGMAS = frozenset({
    'table_info', 'table_list', 'table_xinfo', 'index_list', 'index_info',
    'foreign_key_list', 'compile_options', 'database_list', 'collation_list',
    'function_list', 'pragma_list',
})

_DB_SENSITIVE_SQL_REF_RE = re.compile(
    r'\b(password_hash|password_salt|security_pin_hash|pin_hash|private_key'
    r'|jwt_fallback_secret|fcm_token|otp_hash|otp_salt|env_value|previous_value'
    r'|auth_token|access_token|refresh_token|id_token|setup_token|share_token'
    r'|secret_key|e2e_secret|identity_backup|identity_backup_verifier'
    r'|p256dh|user_json|challenge)\b|\btoken\b|\botp\b|\bsecret\b',
    re.I,
)


def _db_column_is_sensitive(table_name, col):
    c = str(col or '').strip().lower()
    t = str(table_name or '').strip().lower()
    if not c:
        return False
    if c in _DB_SENSITIVE_EXACT_COLUMNS:
        return True
    if c in _DB_SENSITIVE_BY_TABLE.get(t, frozenset()):
        return True
    if c.endswith('_token') or c.endswith('_secret'):
        return True
    if 'private_key' in c:
        return True
    if 'password' in c and not c.endswith('_at'):
        return True
    if c.endswith('_pin_hash'):
        return True
    if c == 'otp' or c.startswith('otp_') or c.endswith('_otp'):
        return True
    return False


def _db_kv_key_is_sensitive(key):
    k = str(key or '').strip().lower()
    if not k or 'public' in k:
        return False
    # Deliberately NOT a blanket "*_key" rule: ordinary settings such as
    # "*_key_id" / public identifiers must stay visible in the browser.
    return any(w in k for w in (
        'secret', 'token', 'password', 'private', 'api_key', 'apikey',
        'access_key', 'auth_key', 'signing_key', 'server_key',
        'vault', 'jwt', 'vapid', 'handoff', 'credential',
    ))


def _db_mask_sensitive_row(row, table_name=None):
    """Return a copy of `row` with sensitive values replaced by [REDACTED].

    Key/value tables (chat_system_config / system_settings) are row-aware:
    the `value` of a secret-looking key (e.g. jwt_fallback_secret) is masked
    while ordinary settings stay visible.
    """
    out = dict(row)
    key_val = None
    has_key_col = False
    for key_col in ('key', 'setting_key', 'env_key', 'flag_key'):
        if key_col in out:
            key_val = out[key_col]
            has_key_col = True
            break
    kv_sensitive = _db_kv_key_is_sensitive(key_val) if key_val is not None else False
    # Fail closed on free-form SQL queries (table_name is None) when a KV value
    # column is selected without its identifying key column.
    kv_blind_value = table_name is None and not has_key_col
    table_sensitive_kv = str(table_name or '').strip().lower() in _DB_KV_VALUE_TABLES
    for col in list(out.keys()):
        c = str(col).strip().lower()
        if _db_column_is_sensitive(table_name, col):
            out[col] = _DB_REDACTED
        elif (kv_sensitive or kv_blind_value) and (table_sensitive_kv or table_name is None) and c in (
            'value', 'env_value', 'previous_value', 'setting_value', 'config_value',
        ):
            out[col] = _DB_REDACTED
    return out


@admin_control_bp.route('/admin/db/tables', methods=['GET'])
@admin_token_required
def admin_control_db_tables():
    denied = _require_super_admin()
    if denied:
        return denied
    include_counts = str(request.args.get('counts') or '').strip().lower() in ('1', 'true', 'yes')
    include_columns = str(request.args.get('columns') or '').strip().lower() in ('1', 'true', 'yes')
    conn = get_db()
    try:
        c = conn.cursor()
        names = [r[0] for r in c.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name ASC"
        ).fetchall()]
        tables = []
        for name in names:
            entry = {'name': name, 'row_count': -1, 'columns': []}
            if include_counts:
                entry['row_count'] = _admin_count(c, f"SELECT COUNT(*) FROM {_quote_ident(name)}")
            if include_columns:
                try:
                    entry['columns'] = [dict(r) for r in c.execute(f"PRAGMA table_info({_quote_ident(name)})").fetchall()]
                except Exception:
                    entry['columns'] = []
            tables.append(entry)
        return success_response({'tables': tables, 'counts_included': include_counts}, 'DB tables retrieved')
    finally:
        conn.close()


def _db_escape_like(value):
    return str(value).replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def _build_db_table_query_parts(table_name, columns, *, q='', search_col='', sort_col='', sort_dir='desc'):
    """Build strictly parameterized WHERE + ORDER BY clauses for DB browse/export.
    Sensitive columns and uploaded_media.data are excluded from search so search
    cannot act as a blind oracle against secret values.
    """
    col_set = set(columns)
    searchable_cols = [
        col for col in columns
        if not (table_name == 'uploaded_media' and col == 'data')
        and not _db_column_is_sensitive(table_name, col)
    ]
    if str(table_name or '').strip().lower() in _DB_KV_VALUE_TABLES:
        searchable_cols = [
            col for col in searchable_cols
            if str(col).strip().lower() not in ('value', 'env_value', 'previous_value', 'setting_value', 'config_value')
        ]

    where_sql = ''
    params = []
    q_clean = str(q or '').strip()[:160]
    search_col_clean = str(search_col or '').strip()
    if q_clean:
        pattern = f"%{_db_escape_like(q_clean)}%"
        if search_col_clean and search_col_clean in searchable_cols:
            where_sql = f" WHERE CAST({_quote_ident(search_col_clean)} AS TEXT) LIKE ? ESCAPE '\\'"
            params.append(pattern)
        elif searchable_cols:
            clauses = [f"CAST({_quote_ident(col)} AS TEXT) LIKE ? ESCAPE '\\'" for col in searchable_cols]
            where_sql = " WHERE (" + " OR ".join(clauses) + ")"
            params.extend([pattern] * len(searchable_cols))

    sort_col_clean = str(sort_col or '').strip()
    direction = 'ASC' if str(sort_dir or '').strip().lower() == 'asc' else 'DESC'
    if sort_col_clean and sort_col_clean in col_set and not (table_name == 'uploaded_media' and sort_col_clean == 'data'):
        order_sql = f" ORDER BY {_quote_ident(sort_col_clean)} {direction}, rowid {direction}"
        effective_sort_col = sort_col_clean
    else:
        order_sql = f" ORDER BY rowid {direction}"
        effective_sort_col = 'rowid'

    return where_sql, params, order_sql, searchable_cols, effective_sort_col, direction.lower()


@admin_control_bp.route('/admin/db/table/<table_name>', methods=['GET'])
@admin_token_required
def admin_control_db_table_rows(table_name):
    denied = _require_super_admin()
    if denied:
        return denied
    limit = _safe_int_arg('limit', 50, 1, 200)
    offset = _safe_int_arg('offset', 0, 0, 1000000)
    q = str(request.args.get('q') or '').strip()
    search_col = str(request.args.get('search_col') or '').strip()
    sort_col = str(request.args.get('sort_col') or '').strip()
    sort_dir = str(request.args.get('sort_dir') or 'desc').strip().lower()
    conn = get_db()
    try:
        c = conn.cursor()
        if not _admin_table_exists(c, table_name):
            return error_response("Table not found", 404)
        columns = [r['name'] for r in c.execute(f"PRAGMA table_info({_quote_ident(table_name)})").fetchall()]
        sensitive_columns = [col for col in columns if _db_column_is_sensitive(table_name, col)]
        where_sql, params, order_sql, searchable_cols, effective_sort_col, effective_sort_dir = _build_db_table_query_parts(
            table_name, columns, q=q, search_col=search_col, sort_col=sort_col, sort_dir=sort_dir,
        )
        total_all = _admin_count(c, f"SELECT COUNT(*) FROM {_quote_ident(table_name)}")
        total = _admin_count(
            c,
            f"SELECT COUNT(*) FROM {_quote_ident(table_name)}{where_sql}",
            tuple(params),
        ) if where_sql else total_all
        select_cols = []
        for col in columns:
            if table_name == 'uploaded_media' and col == 'data':
                select_cols.append(f"('[BLOB ' || LENGTH({_quote_ident(col)}) || ' bytes]') AS {_quote_ident(col)}")
            else:
                select_cols.append(_quote_ident(col))
        rows = []
        for r in c.execute(
            f"SELECT {', '.join(select_cols)} FROM {_quote_ident(table_name)}{where_sql}{order_sql} LIMIT ? OFFSET ?",
            (*params, limit, offset),
        ).fetchall():
            row = {}
            for col in columns:
                val = r[col]
                if isinstance(val, (bytes, bytearray)):
                    val = f"[BINARY {len(val)} bytes]"
                row[col] = val
            # Secrets (password hashes, VAPID private key, live tokens,
            # key/value secrets) are never returned raw — not even to
            # super-admins through the browser grid. Column names and row
            # shape are unchanged, so the panel rendering flow is intact.
            rows.append(_db_mask_sensitive_row(row, table_name))
        return success_response(
            {
                'table': table_name,
                'columns': columns,
                'sensitive_columns': sensitive_columns,
                'searchable_columns': searchable_cols,
                'rows': rows,
                'total': total,
                'total_all': total_all,
                'limit': limit,
                'offset': offset,
                'sort_col': effective_sort_col,
                'sort_dir': effective_sort_dir,
                'q': q,
                'search_col': search_col if search_col in searchable_cols else '',
            },
            'DB table rows retrieved',
        )
    finally:
        conn.close()


@admin_control_bp.route('/admin/db/export', methods=['POST'])
@admin_token_required
def admin_control_db_export():
    """Super-admin custom column export in PDF, XLSX, CSV, JSON, TSV, TXT, or SQL.
    Reuses the exact row masking rules of the DB browser so credentials and
    secret keys are ALWAYS redacted in every exported format.
    """
    from db_export import SUPPORTED_EXPORT_FORMATS, export_mime_type, safe_export_filename, serialize_db_export

    denied = _require_super_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    table_name = str(data.get('table') or '').strip()
    fmt = str(data.get('format') or 'csv').strip().lower()
    if not table_name:
        return error_response("Table name is required", 400)
    if fmt not in SUPPORTED_EXPORT_FORMATS:
        return error_response(f"Unsupported format. Choose one of: {', '.join(SUPPORTED_EXPORT_FORMATS)}", 400)

    try:
        limit = min(max(int(data.get('limit', 1000)), 1), 5000)
    except (TypeError, ValueError):
        limit = 1000
    try:
        offset = min(max(int(data.get('offset', 0)), 0), 1000000)
    except (TypeError, ValueError):
        offset = 0

    include_header = data.get('include_header', True) is not False
    dedupe = data.get('dedupe') is True
    strip_empty = data.get('strip_empty') is True
    title = str(data.get('title') or '').strip()[:100]
    filename_suffix = str(data.get('filename_suffix') or '').strip()[:40]
    q = str(data.get('q') or '').strip()[:160]
    search_col = str(data.get('search_col') or '').strip()
    sort_col = str(data.get('sort_col') or '').strip()
    sort_dir = str(data.get('sort_dir') or 'desc').strip().lower()

    conn = get_db()
    try:
        c = conn.cursor()
        if not _admin_table_exists(c, table_name):
            return error_response("Table not found", 404)
        all_columns = [r['name'] for r in c.execute(f"PRAGMA table_info({_quote_ident(table_name)})").fetchall()]
        col_set = set(all_columns)

        requested_cols = data.get('columns')
        if isinstance(requested_cols, list) and len(requested_cols) > 0:
            selected_cols = []
            seen_cols = set()
            for raw_col in requested_cols:
                cname = str(raw_col or '').strip()
                if cname not in col_set:
                    return error_response(f"Invalid column: {cname}", 400)
                if cname not in seen_cols:
                    selected_cols.append(cname)
                    seen_cols.add(cname)
        else:
            selected_cols = list(all_columns)

        if not selected_cols:
            return error_response("Select at least one column to export", 400)

        # Ensure key columns needed for row-aware KV secret masking are read even
        # when the admin exports only `value` from a key/value config table.
        is_kv_table = str(table_name or '').strip().lower() in _DB_KV_VALUE_TABLES
        query_cols = list(selected_cols)
        if is_kv_table:
            for kc in ('key', 'setting_key', 'env_key', 'flag_key'):
                if kc in col_set and kc not in query_cols:
                    query_cols.append(kc)

        where_sql, params, order_sql, _, _, _ = _build_db_table_query_parts(
            table_name, all_columns, q=q, search_col=search_col, sort_col=sort_col, sort_dir=sort_dir,
        )
        select_cols = []
        for col in query_cols:
            if table_name == 'uploaded_media' and col == 'data':
                select_cols.append(f"('[BLOB ' || LENGTH({_quote_ident(col)}) || ' bytes]') AS {_quote_ident(col)}")
            else:
                select_cols.append(_quote_ident(col))

        fetched = c.execute(
            f"SELECT {', '.join(select_cols)} FROM {_quote_ident(table_name)}{where_sql}{order_sql} LIMIT ? OFFSET ?",
            (*params, limit + 1, offset),
        ).fetchall()
        truncated = len(fetched) > limit
        fetched = fetched[:limit]

        export_rows = []
        seen_tuples = set()
        for r in fetched:
            full_row = {}
            for col in query_cols:
                val = r[col]
                if isinstance(val, (bytes, bytearray)):
                    val = f"[BINARY {len(val)} bytes]"
                full_row[col] = val
            masked = _db_mask_sensitive_row(full_row, table_name)
            projected = {col: masked.get(col) for col in selected_cols}
            if strip_empty and all(projected[col] is None or str(projected[col]).strip() == '' for col in selected_cols):
                continue
            if dedupe:
                sig = tuple('' if projected[col] is None else str(projected[col]) for col in selected_cols)
                if sig in seen_tuples:
                    continue
                seen_tuples.add(sig)
            export_rows.append(projected)

        filter_note = f"Filter: {q[:32]}" if q else ""
        try:
            payload_bytes = serialize_db_export(
                fmt,
                table_name,
                selected_cols,
                export_rows,
                include_header=include_header,
                title=title,
                filter_note=filter_note,
                truncated=truncated,
            )
        except Exception as exc:
            logger.warning("DB export serialization failed (%s/%s): %s", table_name, fmt, exc)
            return error_response("Could not generate export file", 500)

        _log_chat_admin_audit(
            conn,
            'ADMIN_DB_EXPORT',
            table_name,
            None,
            f"format={fmt}, cols={len(selected_cols)}, rows={len(export_rows)}, dedupe={dedupe}, filtered={bool(q)}",
        )
        conn.commit()

        filename = safe_export_filename(table_name, fmt, suffix=filename_suffix)
        resp = Response(payload_bytes, mimetype=export_mime_type(fmt))
        resp.headers['Content-Disposition'] = f'attachment; filename="{filename}"'
        resp.headers['Cache-Control'] = 'no-store'
        resp.headers['X-Export-Row-Count'] = str(len(export_rows))
        resp.headers['X-Export-Truncated'] = '1' if truncated else '0'
        return resp
    finally:
        conn.close()


_SQL_WRITE_RE = re.compile(r'\b(INSERT|UPDATE|DELETE|DROP|ALTER|CREATE|REPLACE|VACUUM|ATTACH|DETACH|REINDEX)\b', re.I)


def _strip_sql_comments_and_strings(sql):
    text = re.sub(r'--[^\n]*', ' ', sql)
    text = re.sub(r'/\*[\s\S]*?\*/', ' ', text)
    return re.sub(r"'(?:''|[^'])*'", "''", text)


def _is_read_only_pragma(sql):
    cleaned = _strip_sql_comments_and_strings(sql).strip()
    if '=' in cleaned:
        return False
    m = re.match(r'PRAGMA\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?([A-Za-z_][A-Za-z0-9_]*)\b', cleaned, re.I)
    return bool(m and m.group(1).lower() in _SQL_READ_ONLY_PRAGMAS)


def _leading_sql_keyword(sql):
    text = sql.lstrip()
    while text:
        if text.startswith('--'):
            nl = text.find('\n')
            if nl < 0:
                return ''
            text = text[nl + 1:].lstrip()
            continue
        if text.startswith('/*'):
            end = text.find('*/')
            if end < 0:
                return ''
            text = text[end + 2:].lstrip()
            continue
        break
    m = re.match(r'[A-Za-z]+', text)
    return m.group(0).upper().rstrip(';(') if m else ''


@admin_control_bp.route('/admin/db/query', methods=['POST'])
@admin_token_required
def admin_control_db_query():
    denied = _require_chat_config_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    sql = str(data.get('sql') or '').strip()
    allow_write = data.get('allow_write') is True
    if not sql:
        return error_response("SQL is required", 400)
    stripped = sql.rstrip(';').strip()
    if ';' in _strip_sql_comments_and_strings(stripped):
        return error_response("Only one SQL statement is allowed", 400)
    first_word = _leading_sql_keyword(stripped)
    stripped_no_literals = _strip_sql_comments_and_strings(stripped)
    if _RECURSIVE_CTE_RE.search(stripped_no_literals):
        return error_response("Recursive CTE queries are disabled in the console", 403)
    if _blocks_uploaded_media_blob_read(stripped_no_literals):
        return error_response(
            "Direct BLOB reads on uploaded_media.data are blocked; select metadata columns instead",
            403,
        )
    has_write_kw = bool(_SQL_WRITE_RE.search(stripped_no_literals))
    if first_word == 'PRAGMA':
        is_read = _is_read_only_pragma(stripped)
    else:
        is_read = first_word in ('SELECT', 'EXPLAIN') or (first_word == 'WITH' and not has_write_kw)
    if not is_read:
        if not allow_write:
            return error_response(f"{first_word or 'Write'} query blocked — enable Allow Write SQL (super-admin only)", 403)
        denied = _require_super_admin()
        if denied:
            return denied
    # Non-super config-admins keep read access, but must never pull secrets
    # through the console: secret-bearing tables and sensitive column names
    # (even aliased) are blocked, and SELECT * results are masked below.
    # Super-admin output is unchanged (already audit-logged per query).
    is_super_admin = _requester_role() == 'super_admin'
    if not is_super_admin and is_read and (
        _DB_NON_SUPER_BLOCKED_TABLES_RE.search(stripped_no_literals)
        or _DB_SENSITIVE_SQL_REF_RE.search(stripped_no_literals)
        or re.search(r'\b(chat_system_config|system_settings)\b', stripped_no_literals, re.I)
    ):
        return error_response(
            "Sensitive tables and columns (passwords, tokens, secrets, private keys) can only be queried by a super admin",
            403,
        )
    conn = get_db()
    try:
        c = conn.cursor()
        started = time.monotonic()
        try:
            cursor = c.execute(stripped)
        except Exception as exc:
            return error_response(f"SQL Error: {exc}", 400)
        elapsed_ms = round((time.monotonic() - started) * 1000, 1)
        _log_chat_admin_audit(
            conn, 'ADMIN_DB_QUERY', 'database', None,
            f"{'READ' if is_read else 'WRITE'}: {stripped[:160]}",
        )
        if is_read or cursor.description:
            fetched = cursor.fetchmany(250)
            columns = [d[0] for d in cursor.description] if cursor.description else []
            rows = []
            for r in fetched:
                row = {}
                for idx, col in enumerate(columns):
                    val = r[idx]
                    if isinstance(val, (bytes, bytearray)):
                        val = f"[BINARY {len(val)} bytes]"
                    row[col] = val
                if not is_super_admin and is_read:
                    row = _db_mask_sensitive_row(row, None)
                rows.append(row)
            conn.commit()
            return success_response(
                {'kind': 'rows', 'columns': columns, 'rows': rows, 'truncated': len(fetched) == 250, 'elapsed_ms': elapsed_ms},
                'Query executed',
            )
        conn.commit()
        return success_response(
            {'kind': 'write', 'rowcount': cursor.rowcount if cursor.rowcount is not None else 0, 'elapsed_ms': elapsed_ms},
            'Query executed',
        )
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Runtime env overrides (super-admin only, DB-backed, masked on read)
# ---------------------------------------------------------------------------
# The hosting environment stays the baseline; an override row wins over it.
# `restart=False` keys are read per-request by their consumers, so setting
# os.environ applies them immediately. `restart=True` keys are consumed at
# import time (or cached after first use) and only take effect on the next
# process restart — the boot file (runtime_env.local.json, written alongside
# the DB row) lets import-time readers pick them up before any DB connection
# exists, and chat_app re-applies DB rows after a redeploy. Values are NEVER
# returned by the API (masked last-4 only for panel-set rows) and never
# written to the audit log.

_ENV_OVERRIDE_MAX_VALUE_LEN = 16384


def _ensure_env_overrides_table(conn):
    conn.execute(
        """CREATE TABLE IF NOT EXISTS admin_env_overrides (
               env_key TEXT PRIMARY KEY,
               env_value TEXT NOT NULL,
               previous_value TEXT,
               had_previous INTEGER NOT NULL DEFAULT 0,
               updated_by INTEGER,
               updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
           )"""
    )


def _env_boot_file_path():
    return _db_module.ENV_BOOT_FILE


@admin_control_bp.errorhandler(VaultError)
def _panel_vault_error(error):
    return error_response(str(error), 503)


_env_lock = threading.Lock()
_env_revision = object()
_env_refresh_at = 0.0
_runtime_previous = {
    key: value for key, value in _db_module._env_before_boot_overrides.items()
    if key in ENV_OVERRIDE_KEYS and not ENV_OVERRIDE_KEYS[key]['restart']
}


def _apply_runtime_value(key, value):
    if value is not None:
        _runtime_previous.setdefault(key, os.environ.get(key))
        os.environ[key] = value
    elif key in _runtime_previous:
        # Undo only settings this worker applied, preserving missing vs empty.
        original = _runtime_previous.pop(key)
        if original is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = original


def _apply_env_snapshot(values, *, startup=False):
    for key in _runtime_previous.keys() - values.keys():
        _apply_runtime_value(key, None)
    for key, value in values.items():
        if ENV_OVERRIDE_KEYS[key]['restart']:
            if startup:
                os.environ[key] = value
        else:
            _apply_runtime_value(key, value)


def refresh_env_overrides(*, startup=False, writer=None, strict_boot_write=False):
    """Load a committed snapshot on boot, after a write or on a sibling's signal."""
    global _env_revision, _env_refresh_at

    if not startup and writer is None and time.monotonic() < _env_refresh_at:
        if panel_sync.revision('env') == _env_revision:
            return
    with _env_lock:
        # Sample before SELECT. A write racing the query leaves a different
        # revision for the next request, even if this read sees the old rows.
        revision = panel_sync.revision('env')
        now = time.monotonic()
        if not startup and writer is None and revision == _env_revision and now < _env_refresh_at:
            return
        # A routine expiry must not stall unrelated requests behind a slow
        # database. A changed revision still waits for the new snapshot.
        _env_refresh_at = now + 60
        conn = writer
        try:
            if conn is None:
                conn = get_db()
            if startup:
                _ensure_env_overrides_table(conn)
                # Also cover direct Flask startup without migrations_boot.py.
                env_vault.migrate_overrides(conn)
            values = env_vault.read_values(conn)
        except VaultError as exc:
            if strict_boot_write:
                raise
            # An unreadable snapshot (missing/rotated APP_VAULT_KEY) must not
            # crash startup or erase known-good values. Admin routes return 503.
            _env_revision, _env_refresh_at = revision, now + 5
            logger.error(
                'Could not authenticate the panel override snapshot%s (%s)',
                ' on startup' if startup else '',
                exc,
            )
            return
        except Exception:
            if strict_boot_write:
                raise
            # Never treat an unreadable DB as a mass deletion.
            _env_revision, _env_refresh_at = revision, now + 1
            if writer is not None:
                logger.warning('Panel change committed but boot cache refresh failed')
            return
        finally:
            if writer is None and conn is not None:
                conn.close()

        _apply_env_snapshot(values, startup=startup)
        # Periodic reconciliation covers a missed notification or an external
        # DB change. Normal requests perform only a local stat.
        _env_revision = revision
        if writer is not None:
            try:
                env_vault.write_boot_file(_env_boot_file_path(), values)
            except OSError:
                if strict_boot_write:
                    raise
                logger.warning('Could not update the panel boot cache')


def _publish_env_change(conn, key, value, *, strict=False):
    # Preserve immediate application in the writer even if the follow-up
    # snapshot query fails after the successful commit.
    if not ENV_OVERRIDE_KEYS[key]['restart']:
        with _env_lock:
            _apply_runtime_value(key, value)
    panel_sync.invalidate('env')
    # Another worker can commit and replace the boot cache while our SELECT
    # is in flight. If that happens, republish from the latest DB snapshot.
    revision = panel_sync.revision('env')
    refresh_env_overrides(writer=conn, strict_boot_write=strict)
    if panel_sync.revision('env') != revision:
        refresh_env_overrides(writer=conn, strict_boot_write=strict)


def _is_boot_path_writable(boot_path):
    target = os.path.abspath(boot_path)
    parent = os.path.dirname(target)
    if os.path.exists(target):
        return os.access(target, os.W_OK) and os.access(parent, os.W_OK | os.X_OK)
    return os.path.exists(parent) and os.access(parent, os.W_OK | os.X_OK)


def _restore_env_override_row(conn, key, prev_row):
    if prev_row is None:
        conn.execute("DELETE FROM admin_env_overrides WHERE env_key = ?", (key,))
        return
    conn.execute(
        """INSERT INTO admin_env_overrides
               (env_key, env_value, previous_value, had_previous, updated_by, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(env_key) DO UPDATE SET
               env_value = excluded.env_value,
               previous_value = excluded.previous_value,
               had_previous = excluded.had_previous,
               updated_by = excluded.updated_by,
               updated_at = excluded.updated_at""",
        (
            key,
            prev_row['env_value'],
            prev_row['previous_value'],
            prev_row['had_previous'],
            prev_row['updated_by'],
            prev_row['updated_at'],
        ),
    )


def _rollback_failed_env_publish(conn, key, prev_row, action_label):
    _restore_env_override_row(conn, key, prev_row)
    _log_chat_admin_audit(
        conn,
        'ADMIN_ENV_OVERRIDE_WRITE_FAILED',
        'admin_env_overrides',
        None,
        f"env_key={key} action={action_label} reason=boot_cache_write_failed",
    )
    conn.commit()
    panel_sync.invalidate('env')
    refresh_env_overrides(writer=conn, strict_boot_write=False)


def _mask_env_value(value):
    text = str(value or '')
    return ('••••' + text[-4:]) if len(text) > 4 else '••••'


def _validate_env_override(key, value):
    """Return (error_message_or_None, normalized_value)."""
    text = str(value)
    if '\x00' in text:
        return "Invalid env value", None
    if key == 'TURN_TTL':
        try:
            ttl = int(text.strip())
        except (TypeError, ValueError):
            return "TURN_TTL must be an integer between 300 and 86400", None
        if ttl < 300 or ttl > 86400:
            return "TURN_TTL must be an integer between 300 and 86400", None
        return None, str(ttl)
    if key == 'FORCE_LOCAL_DB':
        lowered = text.strip().lower()
        if lowered in ('1', 'true', 'yes'):
            return None, '1'
        if lowered in ('0', 'false', 'no'):
            return None, '0'
        return "FORCE_LOCAL_DB must be 1 or 0", None
    if key == 'TURSO_DATABASE_URL':
        if not text.startswith(('libsql://', 'https://')):
            return "TURSO_DATABASE_URL must start with libsql:// or https://", None
    if key in ('SUPABASE_URL', 'CHAT_FRONTEND_URL'):
        if not text.startswith('https://'):
            return f"{key} must start with https://", None
    return None, text


@admin_control_bp.route('/admin/env-overrides', methods=['GET'])
@admin_token_required
def admin_control_list_env_overrides():
    denied = _require_chat_config_admin()
    if denied:
        return denied
    conn = get_db()
    try:
        _ensure_env_overrides_table(conn)
        conn.commit()
        rows = {}
        for row in conn.execute(
            "SELECT env_key, env_value, updated_at FROM admin_env_overrides"
        ).fetchall():
            rows[row['env_key']] = row
    finally:
        conn.close()

    items = []
    db_values = {}
    for key, meta in ENV_OVERRIDE_KEYS.items():
        row = rows.get(key)
        if row is not None:
            decrypted = env_vault.decrypt('env_value/' + key, row['env_value'])
            db_values[key] = decrypted
            updated_at = row['updated_at']
            pending_restart = bool(meta['restart'] and os.environ.get(key) != decrypted)
            items.append({
                'key': key,
                'label': meta['label'],
                'secret': meta['secret'],
                'restart_required': meta['restart'],
                'pending_restart': pending_restart,
                'configured': True,
                'source': 'panel',
                'masked_value': _mask_env_value(decrypted),
                'updated_at': format_utc_iso(updated_at) if updated_at else None,
            })
        elif os.environ.get(key):
            items.append({
                'key': key,
                'label': meta['label'],
                'secret': meta['secret'],
                'restart_required': meta['restart'],
                'pending_restart': False,
                'configured': True,
                'source': 'environment',
                'masked_value': None,
                'updated_at': None,
            })
        else:
            items.append({
                'key': key,
                'label': meta['label'],
                'secret': meta['secret'],
                'restart_required': meta['restart'],
                'pending_restart': False,
                'configured': False,
                'source': 'none',
                'masked_value': None,
                'updated_at': None,
            })
    boot_path = _env_boot_file_path()
    boot_writable = _is_boot_path_writable(boot_path)
    try:
        boot_synced = env_vault.load_boot_file(boot_path) == db_values
    except (OSError, VaultError):
        boot_synced = False
    return success_response({
        'items': items,
        'boot_status': {
            'writable': boot_writable,
            'synced': boot_synced,
            'pending_restart_keys': [item['key'] for item in items if item.get('pending_restart')],
        },
    }, 'Env overrides retrieved')


@admin_control_bp.route('/admin/env-overrides', methods=['POST'])
@admin_token_required
def admin_control_set_env_override():
    denied = _require_super_admin()
    if denied:
        return denied
    data = json_dict_body(request)
    key = str(data.get('key') or '').strip()
    if key not in ENV_OVERRIDE_KEYS:
        return error_response("Unknown env key", 400)
    raw_value = data.get('value')
    if not isinstance(raw_value, str) or not raw_value.strip():
        return error_response("Env value is required", 400)
    value = raw_value.strip()
    if len(value) > _ENV_OVERRIDE_MAX_VALUE_LEN:
        return error_response("Env value is too long", 400)
    error, normalized = _validate_env_override(key, value)
    if error:
        return error_response(error, 400)

    meta = ENV_OVERRIDE_KEYS[key]
    admin_user = getattr(request, 'admin_user', None) or {}
    try:
        updated_by = int(admin_user.get('user_id') or admin_user.get('sub'))
    except (TypeError, ValueError):
        updated_by = None

    encrypted = env_vault.encrypt('env_value/' + key, normalized)
    conn = get_db()
    try:
        _ensure_env_overrides_table(conn)
        # Refuse to mix keys or overwrite an unreadable active snapshot.
        env_vault.read_values(conn)
        prev_row_raw = conn.execute(
            "SELECT env_key, env_value, previous_value, had_previous, updated_by, updated_at "
            "FROM admin_env_overrides WHERE env_key = ? LIMIT 1",
            (key,),
        ).fetchone()
        prev_row = dict(prev_row_raw) if prev_row_raw is not None else None
        baseline = _runtime_previous.get(
            key, _db_module._env_before_boot_overrides.get(key, os.environ.get(key))
        )
        had_previous = int(baseline is not None)
        previous_value = env_vault.encrypt('previous_value/' + key, baseline) if had_previous else None
        conn.execute(
            """INSERT INTO admin_env_overrides
                   (env_key, env_value, previous_value, had_previous, updated_by, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(env_key) DO UPDATE SET
                   env_value = excluded.env_value,
                   updated_by = excluded.updated_by,
                   updated_at = CURRENT_TIMESTAMP""",
            (key, encrypted, previous_value, had_previous, updated_by),
        )
        conn.commit()
        try:
            _publish_env_change(conn, key, normalized, strict=True)
        except (OSError, VaultError, RuntimeError) as exc:
            logger.error("Rolling back env override %s after boot cache write failed: %s", key, exc)
            _rollback_failed_env_publish(conn, key, prev_row, 'set')
            return error_response(
                "Could not persist the panel boot cache (filesystem read-only or permission denied). "
                "The override was rolled back cleanly so restarts will not revert to hosting values.",
                503,
            )
        _log_chat_admin_audit(conn, 'ADMIN_ENV_OVERRIDE_SET', 'admin_env_overrides', None, f"env_key={key}")
        conn.commit()
    finally:
        conn.close()

    return success_response({
        'key': key,
        'restart_required': meta['restart'],
        'boot_cache_synced': True,
        'masked_value': _mask_env_value(normalized),
    }, 'Env override saved; applies on next restart' if meta['restart'] else 'Env override saved and applied')


@admin_control_bp.route('/admin/env-overrides/<key>', methods=['DELETE'])
@admin_token_required
def admin_control_delete_env_override(key):
    denied = _require_super_admin()
    if denied:
        return denied
    if key not in ENV_OVERRIDE_KEYS:
        return error_response("Unknown env key", 400)
    conn = get_db()
    try:
        _ensure_env_overrides_table(conn)
        if key not in env_vault.read_values(conn):
            return error_response("No panel override for this key", 404)
        prev_row_raw = conn.execute(
            "SELECT env_key, env_value, previous_value, had_previous, updated_by, updated_at "
            "FROM admin_env_overrides WHERE env_key = ? LIMIT 1",
            (key,),
        ).fetchone()
        prev_row = dict(prev_row_raw) if prev_row_raw is not None else None
        conn.execute("DELETE FROM admin_env_overrides WHERE env_key = ?", (key,))
        conn.commit()
        try:
            _publish_env_change(conn, key, None, strict=True)
        except (OSError, VaultError, RuntimeError) as exc:
            logger.error("Rolling back env override deletion %s after boot cache write failed: %s", key, exc)
            _rollback_failed_env_publish(conn, key, prev_row, 'delete')
            return error_response(
                "Could not update the panel boot cache (filesystem read-only or permission denied). "
                "Deletion was rolled back cleanly.",
                503,
            )
        _log_chat_admin_audit(conn, 'ADMIN_ENV_OVERRIDE_DELETE', 'admin_env_overrides', None, f"env_key={key}")
        conn.commit()
    finally:
        conn.close()

    return success_response({'key': key, 'removed': True, 'boot_cache_synced': True}, 'Env override removed')


# ---------------------------------------------------------------------------
# JDLX Reconnect centralized admin management
# ---------------------------------------------------------------------------

@admin_control_bp.route('/admin/reconnect/config', methods=['GET', 'PUT'])
@admin_token_required
def admin_control_reconnect_config():
    denied = _require_chat_config_admin()
    if denied:
        return denied

    from chat_innovation_routes import get_admin_reconnect_state, save_admin_reconnect_config

    conn = get_db()
    try:
        cursor = conn.cursor()
        if request.method == 'GET':
            return success_response(get_admin_reconnect_state(cursor), 'JDLX Reconnect config retrieved')

        data = json_dict_body(request)
        try:
            state = save_admin_reconnect_config(cursor, data)
        except ValueError as exc:
            return error_response(str(exc), 400)
        _log_chat_admin_audit(
            conn,
            'ADMIN_RECONNECT_CONFIG',
            'system_settings',
            None,
            f"enabled={state['enabled']}, locked={state['locked']}, milestones={state['milestones']}, lang={state['reminder_language']}",
        )
        conn.commit()
        return success_response(state, 'JDLX Reconnect settings updated')
    finally:
        conn.close()


@admin_control_bp.route('/admin/reconnect/status', methods=['GET'])
@admin_token_required
def admin_control_reconnect_status():
    denied = _require_chat_config_admin()
    if denied:
        return denied

    from chat_innovation_routes import get_reconnect_sweep_status

    return success_response(get_reconnect_sweep_status(), 'JDLX Reconnect sweep status retrieved')


@admin_control_bp.route('/admin/reconnect/run', methods=['GET', 'POST'])
@admin_token_required
def admin_control_reconnect_run():
    denied = _require_chat_config_admin()
    if denied:
        return denied

    from chat_innovation_routes import (
        RECONNECT_RUN_SYNC_WAIT_SECONDS,
        get_reconnect_sweep_status,
        start_reconnect_sweep_async,
    )

    if request.method == 'GET':
        return success_response(get_reconnect_sweep_status(), 'JDLX Reconnect sweep status retrieved')

    data = json_dict_body(request)
    async_only = bool(data.get('async')) or (request.args.get('async') == '1')
    admin_user = getattr(request, 'admin_user', None) or {}
    captured_admin_id = admin_user.get('user_id') or admin_user.get('sub')
    captured_ip = get_client_ip_address()

    def _audit_completed(delivered_count):
        audit_conn = get_db()
        try:
            _log_chat_admin_audit(
                audit_conn,
                'ADMIN_RECONNECT_SWEEP',
                'chat_reconnect_deliveries',
                None,
                f"delivered_count={delivered_count}",
                admin_id=captured_admin_id,
                ip_address=captured_ip,
            )
            audit_conn.commit()
        finally:
            audit_conn.close()

    job = start_reconnect_sweep_async(
        wait_seconds=0.0 if async_only else RECONNECT_RUN_SYNC_WAIT_SECONDS,
        on_complete=_audit_completed,
    )
    if job.get('status') == 'failed':
        return error_response(job.get('error') or 'JDLX Reconnect sweep failed', 500)
    if job.get('already_running'):
        msg = 'JDLX Reconnect sweep is already running in background'
    elif job.get('running'):
        msg = 'JDLX Reconnect sweep started in background'
    else:
        msg = 'JDLX Reconnect sweep completed'
    return success_response(job, msg)



