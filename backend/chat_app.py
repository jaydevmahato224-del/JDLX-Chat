"""Standalone WSGI entrypoint for JDLX Chat.

Deploy this file as a separate web service.  It shares the existing Turso
database and JWT secret, but only registers chat routes and chat-only OAuth.
The storefront/admin/warehouse app keeps its own entrypoint and can keep its
chat fallback enabled until the new URL is verified.
"""

import gzip
import hashlib
from collections import OrderedDict
import logging
import os
import re
import tempfile
import threading
import time

from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))

# Match the rest of the backend: local development may use backend/.env, while
# Render/production supplies real environment variables.
if os.environ.get("RENDER", "").lower() != "true":
    # Do not override variables supplied by the shell/test harness.
    load_dotenv(os.path.join(BASE_DIR, ".env"), override=False)

from urllib.parse import urlparse

import jwt
from flask import Flask, Response, abort, g, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix

import panel_sync
from admin_control_routes import admin_control_bp, refresh_env_overrides
from chat_oauth import chat_oauth_bp
from chat_routes import chat_bp
from chat_innovation_routes import chat_innovation_bp, start_reconnect_scheduler_if_needed
from vibe.routes import vibe_bp
from listening import music_bp
from database import (
    TursoRequestBudget,
    TursoRequestUnavailable,
    USE_TURSO,
    _open_connection,
    get_db,
    init_db,
    is_transient_db_error,
    reset_request_db,
)
from jwt_config import get_jwt_secret

logging.basicConfig(
    level=os.environ.get("LOG_LEVEL", "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("jdlx_chat_service")

app = Flask(__name__, static_folder=None)
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1, x_port=1)

UPLOAD_FOLDER = os.path.join(BASE_DIR, "static", "uploads")
os.makedirs(UPLOAD_FOLDER, exist_ok=True)

SECRET_KEY = get_jwt_secret()
app.secret_key = SECRET_KEY
app.config.update(
    JWT_SECRET=SECRET_KEY,
    UPLOAD_FOLDER=UPLOAD_FOLDER,
    # 52MB global body cap: leaves multipart headroom above the largest
    # per-route file caps (50MB Vibe audio imports, 32MB chat media) so a
    # max-size upload is not rejected with a bare 413 before the friendly
    # per-route check can respond. Chat media per-kind caps (1-32MB) are
    # enforced in their handlers unchanged.
    MAX_CONTENT_LENGTH=52 * 1024 * 1024,
    SESSION_COOKIE_HTTPONLY=True,
    SESSION_COOKIE_SAMESITE="Lax",
    SESSION_COOKIE_SECURE=(
        os.environ.get("RENDER", "").lower() == "true"
        or os.environ.get("FORCE_HTTPS", "").lower() == "true"
        or os.environ.get("SESSION_COOKIE_SECURE", "").lower() == "true"
    ),
)

# Only the chat frontend and the admin panel need browser access.  Additional
default_cors_origins = [
    r"^https?://localhost(:\d+)?$",
    r"^https?://127\.0\.0\.1(:\d+)?$",
    r"^capacitor://localhost$",
    r"^https?://jdlx-chat\.vercel\.app$",
    # NOTE: no jdlx-chat*.vercel.app prefix pattern here on purpose. Anyone
    # can register a lookalike Vercel project (jdlx-chat-evil.vercel.app);
    # with supports_credentials=True below that turns the prefix list into an
    # account-takeover chain via /auth/refresh. Preview deployments that must
    # call this backend are added explicitly via CHAT_CORS_ORIGINS.
    r"^https?://(www\.)?chat\.jdlxmobile\.in$",
    r"^https?://(www\.)?jdlxmobile\.in$",
    r"^https?://jdlx-mobile-admin\.vercel\.app$",
    r"^https?://jdlx-official-admin\.vercel\.app$",
    r"^https?://jdlx-mobile-wearhouse\.vercel\.app$",
]
_extra_origins = [
    item.strip()
    for item in (
        os.environ.get("CHAT_CORS_ORIGINS")
        or os.environ.get("CORS_ORIGINS")
        or ""
    ).split(",")
    if item.strip()
]
CORS(
    app,
    resources={
        r"/api/.*": {"origins": default_cors_origins + _extra_origins},
        r"/static/uploads/.*": {"origins": default_cors_origins + _extra_origins},
    },
    supports_credentials=True,
    allow_headers=["Authorization", "Content-Type", "X-Requested-With", "Accept", "X-JDLX-Platform"],
    expose_headers=["X-Chat-Cleared-Upto", "X-Content-Sha256", "Retry-After", "Content-Disposition", "X-Export-Row-Count", "X-Export-Truncated"],
    methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    # Cache the CORS preflight for a day. Without this the browser re-sent an
    # OPTIONS round-trip before EVERY authenticated call (an extra ~0.5s hop to
    # Railway from India on every message send), and any hiccup on that
    # preflight surfaced as a failed send.
    max_age=86400,
)

app.register_blueprint(chat_bp)
app.register_blueprint(chat_oauth_bp)
app.register_blueprint(chat_innovation_bp)
app.register_blueprint(admin_control_bp)
app.register_blueprint(vibe_bp)
app.register_blueprint(music_bp)
refresh_env_overrides(startup=True)
start_reconnect_scheduler_if_needed(app)


@app.before_request
def _sync_panel_environment():
    # Leave room for the response to reach the client before its 18s abort.
    # Keep the budget on this request, never on a pooled connection.
    if request.path in ('/api/chat/auth/refresh', '/api/chat/branding'):
        g.turso_budget = TursoRequestBudget(12)
    # Include Google sign-in and callback routes outside /api/chat. Health
    # probes and static files should never need a panel database read.
    if request.blueprint in (chat_bp.name, chat_oauth_bp.name, chat_innovation_bp.name, admin_control_bp.name):
        refresh_env_overrides()


_IMAGE_MIME_TYPES = {
    "png": "image/png",
    "jpg": "image/jpeg",
    "jpeg": "image/jpeg",
    "webp": "image/webp",
    "gif": "image/gif",
    "avif": "image/avif",
    "heic": "image/heic",
    "heif": "image/heic",
}
_MEDIA_MIME_TYPES = {
    **_IMAGE_MIME_TYPES,
    "svg": "image/svg+xml",
    "mp4": "video/mp4",
    "mov": "video/quicktime",
    "webm": "video/webm",
    "ogg": "audio/ogg",
    "mp3": "audio/mpeg",
    "m4a": "audio/mp4",
    "aac": "audio/aac",
    "pdf": "application/pdf",
    "zip": "application/zip",
    # End-to-end encrypted image/video ciphertext blobs (JDLXEM01 envelope).
    "enc": "application/octet-stream",
}
_ALLOWED_EXTENSIONS = set(_MEDIA_MIME_TYPES)
_PROXY_MIME_TYPES = {k: v for k, v in _MEDIA_MIME_TYPES.items() if k != "svg"}


def _row_value(row, name, index):
    return row[name] if hasattr(row, "keys") else row[index]


def _bytes_value(raw):
    if isinstance(raw, (bytes, bytearray, memoryview)):
        return bytes(raw)
    if isinstance(raw, str):
        return raw.encode("utf-8")
    return bytes(raw)


_HEALTH_PROBE_SEM = threading.Semaphore(2)
_HEALTH_PROBE_TIMEOUT_S = 2.5


def _probe_health_db():
    """Bounded SELECT 1 check so a Turso stall cannot block health workers."""
    if not USE_TURSO:
        conn = get_db()
        try:
            conn.execute("SELECT 1").fetchone()
        finally:
            conn.close()
        return "ok"

    if not _HEALTH_PROBE_SEM.acquire(blocking=False):
        return "busy"

    result = {"status": "timeout"}
    done = threading.Event()

    def _run():
        conn = None
        try:
            conn = _open_connection()
            conn.execute("SELECT 1").fetchone()
            result["status"] = "ok"
        except Exception as exc:
            logger.warning("Chat health check DB probe warning: %s", exc)
            result["status"] = "unreachable"
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
            _HEALTH_PROBE_SEM.release()
            done.set()

    threading.Thread(target=_run, daemon=True, name="health-db-probe").start()
    done.wait(timeout=_HEALTH_PROBE_TIMEOUT_S)
    return result["status"]


@app.get("/api/health/ready")
@app.get("/health")
@app.get("/api/health")
def health():
    try:
        db_state = _probe_health_db()
    except Exception as exc:
        logger.warning("Chat health check DB probe warning: %s", exc)
        db_state = "unreachable"
    # Keep liveness available during an outage. New deployments must also
    # reach the database before they can take over session traffic.
    status_code = 503 if request.path == "/api/health/ready" and db_state != "ok" else 200
    return jsonify({
        "status": "ok" if db_state == "ok" else "degraded",
        "service": "jdlx-chat",
        "database": db_state,
    }), status_code


@app.get("/")
def service_root():
    return jsonify(
        {
            "service": "jdlx-chat",
            "status": "ok",
            "api": "/api/chat",
            "health": "/api/health",
        }
    )


def _build_safe_download_filename(raw_name, source_name):
    cleaned_source = os.path.basename((source_name or "").replace("\\", "/")).strip()
    cleaned_source = re.sub(
        r"^(?:chat_logo|chat|avatar)_[a-f0-9]{6,}_",
        "",
        cleaned_source,
        flags=re.IGNORECASE,
    )
    src_ext = os.path.splitext(cleaned_source)[1].lower()

    candidate = os.path.basename((raw_name or "").replace("\\", "/")).strip()
    candidate = re.sub(r"[^A-Za-z0-9._-]+", "_", candidate).strip("._")
    if not candidate:
        candidate = re.sub(r"[^A-Za-z0-9._-]+", "_", cleaned_source).strip("._") or "JDLX_Media"
    if src_ext and os.path.splitext(candidate)[1].lower() != src_ext:
        stem = os.path.splitext(candidate)[0] or "JDLX_Media"
        candidate = f"{stem}{src_ext}"
    return candidate


def _apply_media_headers(response, cache_control, source_name=None):
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
    if cache_control:
        response.headers["Cache-Control"] = cache_control
    lower_source = str(source_name or "").lower()
    is_forced_attachment = lower_source.endswith(".enc") or lower_source.endswith(".zip")
    if is_forced_attachment or (request.args.get("download") or "").strip().lower() in ("1", "true", "yes"):
        dl_name = _build_safe_download_filename(request.args.get("filename"), source_name)
        response.headers["Content-Disposition"] = f'attachment; filename="{dl_name}"'
    return response


def _build_media_disk_response(upload_folder, rel_path, cache_control, mimetype=None):
    if not mimetype:
        mimetype = _MEDIA_MIME_TYPES.get(rel_path.rsplit(".", 1)[-1].lower())
    kwargs = {"mimetype": mimetype} if mimetype else {}
    response = send_from_directory(upload_folder, rel_path, **kwargs)
    return _apply_media_headers(response, cache_control, source_name=rel_path)


def _cache_and_serve_media(upload_folder, rel_path, file_path, data, mime_type, cache_control):
    """Persist rehydrated media atomically to disk and serve with matching ETag."""
    try:
        target_dir = os.path.dirname(file_path) or upload_folder
        os.makedirs(target_dir, exist_ok=True)
        fd, tmp_path = tempfile.mkstemp(prefix=".cache_", dir=target_dir)
        try:
            with os.fdopen(fd, "wb") as cache_file:
                cache_file.write(data)
            os.replace(tmp_path, file_path)
        except Exception:
            if os.path.exists(tmp_path):
                os.unlink(tmp_path)
            raise
    except Exception as exc:
        logger.warning("Could not cache media to disk: %s", exc)
    else:
        if os.path.isfile(file_path):
            return _build_media_disk_response(
                upload_folder, rel_path, cache_control, mimetype=mime_type
            )

    response = Response(data, mimetype=mime_type)
    response.set_etag(hashlib.sha1(data).hexdigest()[:16])
    _apply_media_headers(response, cache_control, source_name=rel_path)
    response.make_conditional(request)
    return response


def _escape_like_contains(text):
    escaped = str(text or "").replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


def _escape_like_path_suffix(base_name):
    escaped = str(base_name or "").replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%/{escaped}%"


def _extract_local_media_basename(raw_url):
    """Return the exact basename for local /static/uploads or /api/media-proxy URLs."""
    raw = str(raw_url or "").strip()
    if not raw or raw.startswith(("blob:", "data:", "//")):
        return None
    try:
        path = urlparse(raw).path or ""
    except Exception:
        return None
    for prefix in ("/static/uploads/", "/api/media-proxy/", "static/uploads/", "api/media-proxy/"):
        if path.startswith(prefix):
            leaf = os.path.basename(path[len(prefix):].rstrip("/"))
            return leaf or None
    return None


def _execute_ignoring_missing_schema(conn, sql, params=()):
    try:
        return conn.execute(sql, params).fetchall()
    except Exception as exc:
        if is_transient_db_error(exc):
            raise
        err_text = str(exc).lower()
        if "no such table" in err_text or "no such column" in err_text:
            logger.warning("Schema probe returned empty for %s: %s", (sql or "")[:120], exc)
            return []
        raise


def _rows_match_exact_basename(conn, sql, params, base_name):
    for row in _execute_ignoring_missing_schema(conn, sql, params):
        raw_val = _row_value(row, "media_ref", 0)
        if _extract_local_media_basename(raw_val) == base_name:
            return True
    return False


def _is_public_brand_logo(conn, base_name):
    """True when `base_name` is the active public `official_chat_logo`."""
    if not base_name:
        return False
    return _rows_match_exact_basename(
        conn,
        "SELECT value AS media_ref FROM system_settings WHERE key = 'official_chat_logo' AND value IS NOT NULL LIMIT 5",
        (),
        base_name,
    )


def _is_persistent_avatar_or_logo(conn, base_name):
    """True when `base_name` is actively referenced as a user/group avatar or brand logo."""
    if not base_name:
        return False
    if _is_public_brand_logo(conn, base_name):
        return True
    pattern = _escape_like_path_suffix(base_name)
    checks = (
        "SELECT profile_image AS media_ref FROM chat_users WHERE profile_image IS NOT NULL AND profile_image LIKE ? ESCAPE '\\' LIMIT 25",
        "SELECT avatar AS media_ref FROM official_chat_rooms WHERE avatar IS NOT NULL AND avatar LIKE ? ESCAPE '\\' LIMIT 25",
    )
    return any(_rows_match_exact_basename(conn, sql, (pattern,), base_name) for sql in checks)


def _extract_bearer_or_cookie_tokens():
    tokens = []
    auth_header = request.headers.get("Authorization", "")
    if auth_header:
        parts = auth_header.split(" ", 1)
        if len(parts) == 2 and parts[1].strip():
            tokens.append((parts[1].strip(), True))
    for cookie_name in ("chat_token", "token"):
        cookie_val = request.cookies.get(cookie_name)
        if cookie_val and cookie_val.strip():
            tokens.append((cookie_val.strip(), False))
    return tokens


def _is_valid_admin_token(conn, payload, *, from_header):
    if not from_header:
        return False
    token_type = str(payload.get("type") or "").strip().lower()
    if token_type and token_type not in ("access", "admin"):
        return False
    if "exp" not in payload:
        return False
    claim_role = str(payload.get("role") or "").strip().lower()
    from chat_routes import CHAT_ADMIN_PANEL_ROLES, CHAT_SUPPORT_ADMIN_ROLES, _CHAT_ADMIN_PERMISSIONS

    if claim_role not in CHAT_ADMIN_PANEL_ROLES:
        return False
    try:
        admin_id = int(payload.get("user_id") or payload.get("sub"))
    except (TypeError, ValueError):
        return False
    rows = _execute_ignoring_missing_schema(
        conn,
        "SELECT id, role, account_status, min_token_iat FROM users WHERE id = ?",
        (admin_id,),
    )
    if not rows:
        return False
    row = rows[0]
    db_role = str(_row_value(row, "role", 1) or "").strip().lower()
    if db_role != claim_role or db_role not in CHAT_ADMIN_PANEL_ROLES:
        return False
    if str(_row_value(row, "account_status", 2) or "active").strip().lower() != "active":
        return False
    min_iat = _row_value(row, "min_token_iat", 3)
    if min_iat:
        tok_iat = payload.get("iat")
        try:
            if not tok_iat or int(tok_iat) < int(min_iat):
                return False
        except (TypeError, ValueError):
            return False
    admin_rows = _execute_ignoring_missing_schema(
        conn,
        "SELECT status FROM admins WHERE user_id = ? LIMIT 1",
        (admin_id,),
    )
    if admin_rows and str(_row_value(admin_rows[0], "status", 0) or "").strip().lower() == "disabled":
        return False
    if db_role not in CHAT_SUPPORT_ADMIN_ROLES:
        ph = ",".join("?" for _ in _CHAT_ADMIN_PERMISSIONS)
        perm_rows = _execute_ignoring_missing_schema(
            conn,
            f"SELECT 1 FROM admin_permissions WHERE admin_id = ? AND permission IN ({ph}) LIMIT 1",
            (admin_id, *_CHAT_ADMIN_PERMISSIONS),
        )
        if not perm_rows:
            return False
    return True


def _resolve_valid_chat_user_id(conn, payload):
    if payload.get("type") != "official_chat":
        return None
    if "exp" not in payload:
        return None
    user_id = payload.get("user_id") or payload.get("id")
    try:
        user_id = int(user_id)
    except (TypeError, ValueError):
        return None
    session_fid = payload.get("fid")
    if session_fid:
        rev_rows = _execute_ignoring_missing_schema(
            conn,
            "SELECT 1 FROM chat_session_revocations WHERE family_id = ? LIMIT 1",
            (str(session_fid),),
        )
        if rev_rows:
            return None
    rows = _execute_ignoring_missing_schema(
        conn,
        "SELECT is_active, min_token_iat FROM chat_users WHERE id = ? AND COALESCE(role, '') != 'team_system'",
        (user_id,),
    )
    if not rows or not _row_value(rows[0], "is_active", 0):
        return None
    min_iat = _row_value(rows[0], "min_token_iat", 1)
    if min_iat:
        try:
            issued_at = payload.get("iat")
            if not issued_at or int(issued_at) < int(min_iat):
                return None
        except (TypeError, ValueError):
            return None
    return user_id


def _is_user_authorized_for_media(conn, user_id, base_name):
    """True only when `user_id` owns, sent, or is permitted to view `base_name`."""
    if not user_id or not base_name:
        return False
    if _execute_ignoring_missing_schema(
        conn,
        "SELECT 1 FROM uploaded_media WHERE filename = ? AND uploader_id = ? LIMIT 1",
        (base_name, user_id),
    ):
        return True

    pattern = _escape_like_path_suffix(base_name)
    # 1. Chat messages (must be room participant, not deleted/archived/cleared/hidden)
    if _rows_match_exact_basename(
        conn,
        """SELECT m.media_url AS media_ref
           FROM official_chat_messages m
           JOIN official_chat_rooms r ON r.id = m.room_id
           LEFT JOIN official_chat_room_clears c ON c.room_id = m.room_id AND c.user_id = ?
           WHERE m.media_url IS NOT NULL
             AND m.media_url LIKE ? ESCAPE '\\'
             AND COALESCE(m.deleted, 0) = 0
             AND COALESCE(m.archived, 0) = 0
             AND m.id > COALESCE(c.cleared_upto_id, 0)
             AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
             AND (
                 (r.room_type != 'group' AND (r.user_id = ? OR r.user_two_id = ?))
                 OR (r.room_type = 'group' AND COALESCE(r.status, 'active') != 'deleted'
                     AND EXISTS (
                         SELECT 1 FROM official_chat_group_members gm
                         WHERE gm.room_id = r.id AND gm.user_id = ?
                     ))
             )
           LIMIT 25""",
        (user_id, pattern, user_id, user_id, user_id, user_id),
        base_name,
    ):
        return True

    # 2. Private user memories & support evidence
    if _rows_match_exact_basename(
        conn,
        "SELECT media_url AS media_ref FROM chat_memories WHERE user_id = ? AND media_url IS NOT NULL AND media_url LIKE ? ESCAPE '\\' LIMIT 25",
        (user_id, pattern),
        base_name,
    ):
        return True
    if _rows_match_exact_basename(
        conn,
        "SELECT evidence_url AS media_ref FROM chat_support_tickets WHERE user_id = ? AND evidence_url IS NOT NULL AND evidence_url LIKE ? ESCAPE '\\' LIMIT 25",
        (user_id, pattern),
        base_name,
    ):
        return True

    # 3. Time capsules (sender always sees their non-cancelled scheduled/unlocked capsule; recipients only once unlocked)
    if _rows_match_exact_basename(
        conn,
        """SELECT cc.media_url AS media_ref
           FROM chat_message_capsules cc
           JOIN official_chat_rooms r ON r.id = cc.room_id
           WHERE cc.media_url IS NOT NULL
             AND cc.media_url LIKE ? ESCAPE '\\'
             AND cc.status NOT IN ('cancelled', 'expired')
             AND (
                 cc.sender_id = ?
                 OR (
                     cc.status = 'unlocked'
                     AND (
                         (r.room_type != 'group' AND (r.user_id = ? OR r.user_two_id = ?))
                         OR (r.room_type = 'group' AND COALESCE(r.status, 'active') != 'deleted'
                             AND EXISTS (
                                 SELECT 1 FROM official_chat_group_members gm
                                 WHERE gm.room_id = r.id AND gm.user_id = ?
                             ))
                     )
                 )
             )
           LIMIT 25""",
        (pattern, user_id, user_id, user_id, user_id),
        base_name,
    ):
        return True

    # 4. Status stories (owner or unblocked accepted friend matching audience rules)
    # Batch block and friendship checks in two IN queries instead of 2*N per status row.
    status_rows = _execute_ignoring_missing_schema(
        conn,
        """SELECT s.user_id, s.visibility, s.audience_ids_json, s.media_url
           FROM chat_statuses s
           WHERE s.media_url IS NOT NULL
             AND s.media_url LIKE ? ESCAPE '\\'
             AND s.expires_at > datetime('now')
           LIMIT 25""",
        (pattern,),
    )
    if status_rows:
        from chat_innovation_routes import _can_viewer_see_status
        matching_statuses = []
        author_ids = []
        author_seen = set()
        for srow in status_rows:
            if _extract_local_media_basename(_row_value(srow, "media_url", 3)) != base_name:
                continue
            author_id = int(_row_value(srow, "user_id", 0))
            if author_id == user_id:
                return True
            matching_statuses.append((author_id, srow))
            if author_id not in author_seen:
                author_seen.add(author_id)
                author_ids.append(author_id)
        if author_ids:
            ph = ",".join("?" for _ in author_ids)
            blocked_rows = _execute_ignoring_missing_schema(
                conn,
                f"""SELECT blocker_id, blocked_id FROM chat_blocks
                    WHERE (blocker_id = ? AND blocked_id IN ({ph}))
                       OR (blocked_id = ? AND blocker_id IN ({ph}))""",
                (user_id, *author_ids, user_id, *author_ids),
            ) or ()
            blocked_authors = set()
            for brow in blocked_rows:
                b1 = int(_row_value(brow, "blocker_id", 0))
                b2 = int(_row_value(brow, "blocked_id", 1))
                blocked_authors.add(b2 if b1 == user_id else b1)

            friend_rows = _execute_ignoring_missing_schema(
                conn,
                f"""SELECT sender_id, receiver_id FROM official_chat_friend_requests
                    WHERE status = 'accepted'
                      AND ((sender_id = ? AND receiver_id IN ({ph}))
                        OR (receiver_id = ? AND sender_id IN ({ph})))""",
                (user_id, *author_ids, user_id, *author_ids),
            ) or ()
            friend_authors = set()
            for frow in friend_rows:
                s1 = int(_row_value(frow, "sender_id", 0))
                r1 = int(_row_value(frow, "receiver_id", 1))
                friend_authors.add(r1 if s1 == user_id else s1)

            for author_id, srow in matching_statuses:
                if author_id in blocked_authors or author_id not in friend_authors:
                    continue
                if _can_viewer_see_status(srow, user_id):
                    return True

    # 5. Active profile avatars & group avatars for rooms the user belongs to
    if _rows_match_exact_basename(
        conn,
        "SELECT profile_image AS media_ref FROM chat_users WHERE is_active = 1 AND profile_image IS NOT NULL AND profile_image LIKE ? ESCAPE '\\' LIMIT 25",
        (pattern,),
        base_name,
    ):
        return True
    if _rows_match_exact_basename(
        conn,
        """SELECT r.avatar AS media_ref
           FROM official_chat_rooms r
           WHERE r.avatar IS NOT NULL
             AND r.avatar LIKE ? ESCAPE '\\'
             AND EXISTS (
                 SELECT 1 FROM official_chat_group_members gm
                 WHERE gm.room_id = r.id AND gm.user_id = ?
             )
           LIMIT 25""",
        (pattern, user_id),
        base_name,
    ):
        return True

    return False


def _is_authorized_media_caller(conn, base_name):
    """Authenticate Bearer/cookie caller and verify authorization for `base_name`."""
    tokens = _extract_bearer_or_cookie_tokens()
    if not tokens:
        return False
    secret = get_jwt_secret()
    for token, from_header in tokens:
        try:
            payload = jwt.decode(token, secret, algorithms=["HS256"])
        except Exception:
            continue
        if _is_valid_admin_token(conn, payload, from_header=from_header):
            return True
        chat_uid = _resolve_valid_chat_user_id(conn, payload)
        if chat_uid is not None and _is_user_authorized_for_media(conn, chat_uid, base_name):
            return True
    return False


def _query_uploaded_media_with_retry(rel_path, base_name, *, provided_sig=None, fetch_data=True):
    """Authorize (when unsigned/invalid-sig) and optionally fetch `(mime_type, data, allowed, is_public_logo)`."""
    from media_signing import verify_media_signature

    sig_valid = bool(provided_sig and verify_media_signature(base_name, provided_sig))

    last_exc = None
    for attempt in (0, 1):
        conn = None
        try:
            conn = get_db()
            is_public_logo = False
            if not sig_valid:
                is_public_logo = _is_public_brand_logo(conn, base_name)
                if provided_sig and verify_media_signature(base_name, provided_sig, max_age_seconds=None):
                    # Structurally valid, HMAC-verified expired ?m= signatures still load active avatars/logos.
                    allowed = (
                        is_public_logo
                        or _is_persistent_avatar_or_logo(conn, base_name)
                        or _is_authorized_media_caller(conn, base_name)
                    )
                else:
                    # Unsigned or forged ?m= requests NEVER bypass auth: only public brand logo or verified owner/participant/admin.
                    allowed = is_public_logo or _is_authorized_media_caller(conn, base_name)
                if not allowed:
                    return None, None, False, False

            if not fetch_data:
                return None, b"", True, is_public_logo

            row = conn.execute(
                "SELECT mime_type, data FROM uploaded_media WHERE filename IN (?, ?) LIMIT 1",
                (rel_path, base_name),
            ).fetchone()
            if not row:
                return None, None, True, is_public_logo
            saved_mime = _row_value(row, "mime_type", 0)
            raw_data = _row_value(row, "data", 1)
            return saved_mime, _bytes_value(raw_data) if raw_data is not None else b"", True, is_public_logo
        except Exception as exc:
            last_exc = exc
            if attempt == 0 and is_transient_db_error(exc):
                reset_request_db()
                continue
            raise
        finally:
            if conn is not None:
                try:
                    conn.close()
                except Exception:
                    pass
    if last_exc:
        raise last_exc
    return None, None, False, False


def _safe_upload_disk_path(upload_folder, rel_path):
    real_root = os.path.realpath(upload_folder)
    candidate = os.path.realpath(os.path.join(upload_folder, rel_path))
    if candidate != real_root and not candidate.startswith(real_root + os.sep):
        return None
    return candidate


def _serve_protected_media(rel_path, base_name, ext, *, allowed_mimes, immutable_on_valid_sig=False):
    upload_folder = app.config["UPLOAD_FOLDER"]
    file_path = _safe_upload_disk_path(upload_folder, rel_path)
    if file_path is None:
        abort(404)

    provided_sig = (request.args.get("m") or "").strip() or None
    from media_signing import verify_media_signature
    sig_ok = bool(provided_sig and verify_media_signature(base_name, provided_sig))

    has_disk_file = os.path.isfile(file_path)
    if sig_ok and has_disk_file:
        cache_control = "private, max-age=31536000, immutable" if immutable_on_valid_sig else "private, max-age=86400"
        return _build_media_disk_response(
            upload_folder, rel_path, cache_control, mimetype=allowed_mimes.get(ext)
        )

    saved_mime, data, allowed, is_public_logo = _query_uploaded_media_with_retry(
        rel_path, base_name, provided_sig=provided_sig, fetch_data=not has_disk_file
    )
    if not allowed:
        abort(403)

    if is_public_logo:
        cache_control = "public, max-age=86400"
    elif sig_ok:
        cache_control = "private, max-age=31536000, immutable" if immutable_on_valid_sig else "private, max-age=86400"
    elif provided_sig:
        cache_control = "private, max-age=86400"
    else:
        cache_control = "private, max-age=300"

    if not data and has_disk_file:
        return _build_media_disk_response(
            upload_folder, rel_path, cache_control, mimetype=allowed_mimes.get(ext)
        )
    if not data:
        abort(404)
    mime_type = (
        saved_mime
        if saved_mime in set(allowed_mimes.values())
        else allowed_mimes.get(ext, "application/octet-stream")
    )
    return _cache_and_serve_media(
        upload_folder, rel_path, file_path, data, mime_type, cache_control
    )


@app.route("/api/media-proxy/<path:media_ref>")
def media_proxy(media_ref):
    """Serve chat media from uploaded_media when the source host is blocked."""
    ref = (media_ref or "").strip()
    if not ref:
        abort(404)
    if ref.startswith(("http://", "https://")):
        candidate = ref.rsplit("/", 1)[-1]
    else:
        candidate = os.path.basename(ref)
    candidate = candidate.strip()
    if not candidate or "." not in candidate:
        abort(404)
    ext = candidate.rsplit(".", 1)[1].lower()
    if ext not in _PROXY_MIME_TYPES:
        abort(403)

    base_name = os.path.basename(candidate)
    return _serve_protected_media(
        base_name,
        base_name,
        ext,
        allowed_mimes=_PROXY_MIME_TYPES,
        immutable_on_valid_sig=False,
    )


@app.route("/static/uploads/<path:filename>")
def serve_upload(filename):
    """Serve chat media from disk, rehydrating from uploaded_media if needed."""
    normalized = (filename or "").replace("\\", "/")
    if not normalized or normalized.startswith("/") or ".." in normalized.split("/"):
        abort(404)
    ext = normalized.rsplit(".", 1)[1].lower() if "." in normalized else ""
    if ext not in _ALLOWED_EXTENSIONS:
        abort(403)

    base_name = os.path.basename(normalized)
    if not base_name:
        abort(404)
    return _serve_protected_media(
        normalized,
        base_name,
        ext,
        allowed_mimes=_MEDIA_MIME_TYPES,
        immutable_on_valid_sig=True,
    )


@app.teardown_appcontext
def close_request_db(exception=None):
    from flask import g

    conn = g.pop("_jdlx_request_db", None)
    if conn is not None:
        try:
            # The request wrapper's close() is a deliberate no-op (routes call
            # it in their own ``finally`` blocks). Only ``_hard_close()``
            # actually releases the underlying connection, which is what puts
            # it back in the Unix pool for reuse. Calling close() here instead
            # leaked every connection: each request paid a fresh Turso
            # handshake and old connections were never closed.
            hard_close = getattr(conn, "_hard_close", None)
            if hard_close is not None:
                hard_close()
            else:
                conn.close()
        except Exception:
            pass


_GZIP_MIN_BYTES = 512
_GZIP_MIMETYPES = frozenset({
    "application/json",
    "text/plain",
    "text/html",
    "application/javascript",
    "image/svg+xml",
})


# ── Scanner / probe hardening ──────────────────────────────────────────────
# This API is public by design (the app must reach it), so port scans of
# 80/443 cannot be prevented — but automated tooling gets nothing useful:
# known scanner user-agents and sensitive-path probes (.env, .git, wp-*,
# phpmyadmin, actuator...) are refused with a bare 403 before any route
# runs, and repeat probes are recorded (capped per IP) in the security
# events log. Normal browsers and the Android app are unaffected.
_SCANNER_UA_MARKERS = (
    'nmap', 'sqlmap', 'nikto', 'masscan', 'zgrab', 'nuclei', 'hydra',
    'wpscan', 'gobuster', 'ffuf', 'dirbuster', 'censys', 'shodan',
)
_SENSITIVE_PROBE_PREFIXES = (
    '/.env', '/.git', '/wp-admin', '/wp-login', '/phpmyadmin', '/actuator',
    '/server-status', '/.ds_store', '/backup', '/dump', '/config.php',
    '/.aws/', '/credentials',
)
_probe_log_lock = threading.Lock()
_probe_log_state = OrderedDict()
_PROBE_LOG_MAX_IPS = 4096
_PROBE_LOG_WINDOW_S = 300
_PROBE_PER_IP_MAX = 5
_PROBE_GLOBAL_MAX = 20
_probe_global_window = [0, 0]  # [window_start, logged_count]
_probe_db_dispatcher = None


def _get_probe_db_dispatcher():
    global _probe_db_dispatcher
    disp = _probe_db_dispatcher
    if disp is not None:
        return disp
    with _probe_log_lock:
        if _probe_db_dispatcher is None:
            from notifications.dispatch import _BoundedDispatcher
            _probe_db_dispatcher = _BoundedDispatcher("probe-log", max_workers=1, max_pending=32)
        return _probe_db_dispatcher


def _persist_scanner_probe_event(method, path, ip, user_agent):
    try:
        from database import get_db as _get_db
        conn = _get_db()
        try:
            conn.execute(
                """INSERT INTO official_chat_security_events
                   (user_id, event_type, details, ip_address, user_agent)
                   VALUES (NULL, 'scanner_probe', ?, ?, ?)""",
                (f"{method} {path}"[:300], ip, user_agent),
            )
            conn.commit()
        finally:
            conn.close()
    except Exception:
        pass


def _log_scanner_probe_best_effort():
    try:
        ip = (request.remote_addr or '')[:64]
        method = str(request.method or '')[:16]
        path = str(request.path or '')[:240]
        user_agent = (request.headers.get('User-Agent') or '')[:120]
        now = int(time.time())
        with _probe_log_lock:
            state = _probe_log_state.get(ip)
            if state and now - state[0] < _PROBE_LOG_WINDOW_S:
                window_start, logged = state[0], state[1] + 1
            else:
                window_start, logged = now, 1
            if ip not in _probe_log_state and len(_probe_log_state) >= _PROBE_LOG_MAX_IPS:
                expired = [k for k, (st, _) in _probe_log_state.items() if now - st >= _PROBE_LOG_WINDOW_S]
                for k in expired:
                    _probe_log_state.pop(k, None)
                while len(_probe_log_state) >= _PROBE_LOG_MAX_IPS:
                    _probe_log_state.popitem(last=False)
            _probe_log_state[ip] = (window_start, logged)
            _probe_log_state.move_to_end(ip)
            if logged > _PROBE_PER_IP_MAX:
                return

            if now - _probe_global_window[0] >= _PROBE_LOG_WINDOW_S:
                _probe_global_window[0] = now
                _probe_global_window[1] = 1
            else:
                _probe_global_window[1] += 1
            if _probe_global_window[1] > _PROBE_GLOBAL_MAX:
                return

        logger.warning(
            "scanner_probe blocked method=%s path=%s ip=%s ua=%s",
            method, path, ip, user_agent,
        )
        # Never write synchronously to SQLite/Turso inside an unauthenticated 403 before_request.
        _get_probe_db_dispatcher().submit(_persist_scanner_probe_event, method, path, ip, user_agent)
    except Exception:
        pass


@app.before_request
def _block_scanner_probes():
    try:
        ua = (request.headers.get('User-Agent') or '').lower()
        path = (request.path or '').lower()
        if any(marker in ua for marker in _SCANNER_UA_MARKERS) or path.startswith(_SENSITIVE_PROBE_PREFIXES):
            _log_scanner_probe_best_effort()
            return jsonify({"success": False, "message": "Forbidden"}), 403
    except Exception:
        return None
    return None


# Panel maintenance mode (`construction_mode` system setting, default off).
# A committed change invalidates every worker immediately. The 5s TTL
# covers missed signals across workers. Admin, health and branding stay reachable.
_MAINTENANCE_CACHE = {'enabled': False, 'message': '', 'expires_at': 0.0}
_MAINTENANCE_EXEMPT_PREFIXES = ('/api/chat/admin/', '/health', '/api/health')


def _maintenance_state():
    now = time.monotonic()
    revision = panel_sync.revision('maintenance')
    if _MAINTENANCE_CACHE.get('revision') == revision and _MAINTENANCE_CACHE['expires_at'] > now:
        return _MAINTENANCE_CACHE['enabled'], _MAINTENANCE_CACHE['message']
    enabled, message = False, ''
    conn = None
    try:
        conn = get_db()
        rows = conn.execute(
            "SELECT key, value FROM system_settings WHERE key IN "
            "('construction_mode', 'construction_mode_message')"
        ).fetchall()
        stored = {row['key']: row['value'] for row in rows}
        enabled = str(stored.get('construction_mode') or '').strip().lower() == 'true'
        message = str(stored.get('construction_mode_message') or '').strip()
    except Exception:
        # Fail open on transient DB errors so users aren't trapped in stale 503s.
        _MAINTENANCE_CACHE.update(enabled=False, message='', revision=revision, expires_at=now + 5)
        return False, ''
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    _MAINTENANCE_CACHE.update(enabled=enabled, message=message, revision=revision, expires_at=now + 5)
    return enabled, message


@app.before_request
def _enforce_maintenance_mode():
    try:
        path = request.path or ''
        if path in ('/health', '/api/health', '/api/chat/branding', '/api/chat/admin'):
            return None
        if path.startswith(_MAINTENANCE_EXEMPT_PREFIXES):
            return None
        if path != '/api/chat' and not path.startswith('/api/chat/'):
            return None
        enabled, message = _maintenance_state()
        if not enabled:
            return None
        return jsonify({
            "success": False,
            "message": message or "JDLX Chat is temporarily down for maintenance. Please try again shortly.",
            "maintenance": True,
        }), 503
    except Exception:
        return None


@app.after_request
def security_headers(response):
    # Never advertise the server stack to scanners (gunicorn/Werkzeug banner).
    response.headers.pop('Server', None)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault(
        "Permissions-Policy",
        "camera=(self), microphone=(self), geolocation=()",
    )
    if (
        request.is_secure
        or os.environ.get("RENDER", "").lower() == "true"
        or os.environ.get("FORCE_HTTPS", "").lower() == "true"
    ):
        response.headers.setdefault(
            "Strict-Transport-Security",
            "max-age=31536000; includeSubDomains",
        )
    if (
        response.status_code >= 400
        or (
            request.path.startswith("/api/")
            and not request.path.startswith("/api/media-proxy/")
            and request.path != "/api/chat/download/apk"
            and "Cache-Control" not in response.headers
        )
    ):
        response.headers["Cache-Control"] = "no-store"
        response.headers.setdefault("Pragma", "no-cache")
    return response


@app.after_request
def compress_response(response):
    if (
        request.method == "HEAD"
        or response.status_code != 200
        or response.direct_passthrough
        or "Content-Encoding" in response.headers
        or "Content-Range" in response.headers
    ):
        return response
    accept_encoding = (request.headers.get("Accept-Encoding") or "").lower()
    if "gzip" not in accept_encoding:
        return response
    mimetype = (response.mimetype or "").lower()
    if mimetype not in _GZIP_MIMETYPES:
        return response
    raw = response.get_data()
    if not raw or len(raw) < _GZIP_MIN_BYTES:
        return response
    compressed = gzip.compress(raw, compresslevel=5)
    if len(compressed) >= len(raw):
        return response
    response.set_data(compressed)
    response.headers["Content-Encoding"] = "gzip"
    response.headers["Content-Length"] = str(len(compressed))
    vary = response.headers.get("Vary")
    if not vary:
        response.headers["Vary"] = "Accept-Encoding"
    elif "accept-encoding" not in vary.lower():
        response.headers["Vary"] = f"{vary}, Accept-Encoding"
    return response


@app.errorhandler(404)
def not_found(_error):
    if request.path.startswith("/api/"):
        return jsonify({"success": False, "message": "Not found"}), 404
    return jsonify({"success": False, "message": "Not found"}), 404


@app.errorhandler(413)
def payload_too_large(_error):
    return jsonify({"success": False, "message": "File is too large"}), 413


@app.errorhandler(TursoRequestUnavailable)
def database_temporarily_unavailable(_error):
    return jsonify(success=False, message="Chat is temporarily unavailable. Please retry shortly."), 503, {"Retry-After": "5"}


@app.errorhandler(500)
def internal_error(error):
    # Keep full exception and traceback in server logs for diagnostics, while
    # returning a generic response so implementation details never reach clients.
    logger.exception("Unhandled chat service error: %s", error)
    return jsonify({
        "success": False,
        "message": "Internal server error",
    }), 500


if __name__ == "__main__":
    # Gunicorn/Render boots schema through migrations_boot.py.  Direct
    # `python chat_app.py` is convenient locally and should still work.
    init_db()
    app.run(
        host="0.0.0.0",
        port=int(os.environ.get("CHAT_PORT", "5001")),
        debug=os.environ.get("FLASK_DEBUG", "").lower() == "true",
    )
