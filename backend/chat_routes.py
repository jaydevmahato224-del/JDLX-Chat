import os
import io
import zipfile
import base64
from collections import OrderedDict
import hashlib
import hmac
import json
import time
import datetime
import hashlib
import secrets
import logging
import re
import sys
import threading
from functools import wraps
from urllib.parse import parse_qs, parse_qsl, urlparse
from flask import Blueprint, request, jsonify, current_app, has_app_context, send_file, redirect, g, make_response
from werkzeug.utils import secure_filename
from werkzeug.security import generate_password_hash, check_password_hash
import jwt

import database as _db_module
import panel_sync
from database import (
    get_db,
    get_ghost_settings_for_user,
    get_ghost_settings_map,
    is_transient_db_error,
    reset_request_db,
)
from jwt_config import get_jwt_secret
from group_tools import GroupActionError, apply_group_action, group_tools, record_group_event
from media_signing import refresh_media_url, signed_media_url, verify_media_signature
from notifications.dispatch import (
    get_supabase_http_session,
    submit_broadcast_push_task,
    submit_broadcast_task,
    submit_push_task,
)
from notifications.notification_service import send_chat_device_push, send_chat_push
from utils.response_utils import success_response, error_response, json_dict_body
from auth import chat_email
from auth.oauth_handoff import consume_handoff_code, delete_handoff_code

_ORIGINAL_GET_DB = get_db


def _db_namespace():
    return (
        ("local", _db_module.DATABASE_PATH)
        if not _db_module.USE_TURSO
        else ("turso", _db_module.TURSO_URL)
    )


def _is_single_worker_mode():
    raw = (os.environ.get("WEB_CONCURRENCY") or "1").strip()
    try:
        return int(raw) <= 1
    except ValueError:
        return True


def get_chat_team_user_id(cursor=None):
    """Return the id of the dedicated JDLX Chat Team system user.

    Creates it on first call if missing (defensive fallback; normally seeded
    by database.init_db). This team identity is used as the sender of all
    broadcast notices so notices always appear to come from "JDLX Chat Team"
    rather than an admin's personal account.
    """
    if cursor is not None:
        return _db_module.ensure_chat_team_user(cursor)
    conn = get_db()
    try:
        team_id = _db_module.ensure_chat_team_user(conn.cursor())
        conn.commit()
        return team_id
    finally:
        conn.close()


# A broadcast addressed to a support room keeps its existing room and navigation.
# Team updates live in each recipient's notification history, without creating a DM.
_TEAM_UPDATE = """room_id IS NULL AND broadcast_type = 'broadcast'
    AND sender_id = (SELECT id FROM chat_users WHERE username = 'jdlx_team' AND role = 'team_system')"""


class _EventWaitEntry:
    __slots__ = ("cond", "seq", "waiters")

    def __init__(self):
        self.cond = threading.Condition()
        self.seq = 0
        self.waiters = 0


class _EventHub:
    """Race-free per-key condition hub for single-worker long-poll wakeups."""

    def __init__(self):
        self._lock = threading.Lock()
        self._entries = {}

    def acquire(self, key):
        with self._lock:
            entry = self._entries.get(key)
            if entry is None:
                entry = _EventWaitEntry()
                self._entries[key] = entry
            entry.waiters += 1
            return entry, entry.seq

    def release(self, key, entry):
        with self._lock:
            entry.waiters -= 1
            if entry.waiters <= 0 and self._entries.get(key) is entry:
                self._entries.pop(key, None)

    def current_seq(self, entry):
        with entry.cond:
            return entry.seq

    def wait(self, entry, seen_seq, timeout):
        if timeout <= 0:
            return False
        with entry.cond:
            if entry.seq != seen_seq:
                return True
            entry.cond.wait(timeout=timeout)
            return entry.seq != seen_seq

    def notify(self, key):
        with self._lock:
            entry = self._entries.get(key)
        if entry is None:
            return
        with entry.cond:
            entry.seq += 1
            entry.cond.notify_all()


_ROOM_EVENT_HUB = _EventHub()
_USER_SOCIAL_HUB = _EventHub()

_PRESENCE_LOCK = threading.Lock()
_LAST_PRESENCE_PING = {}
_PRESENCE_INTERVAL_S = 45

_AUTH_CACHE_LOCK = threading.Lock()
_AUTH_CACHE = {}
_AUTH_CACHE_TTL_S = 30.0
_AUTH_CACHE_MAX_SIZE = 4096


def _should_ping_presence(user_id, now_ts):
    if get_db is not _ORIGINAL_GET_DB:
        return True
    try:
        key = (_db_namespace(), int(user_id))
    except (TypeError, ValueError):
        return True
    with _PRESENCE_LOCK:
        last_ts = _LAST_PRESENCE_PING.get(key, 0)
        return (now_ts - last_ts) >= _PRESENCE_INTERVAL_S


def _mark_presence_pinged(user_id, now_ts):
    if get_db is not _ORIGINAL_GET_DB:
        return
    try:
        key = (_db_namespace(), int(user_id))
    except (TypeError, ValueError):
        return
    with _PRESENCE_LOCK:
        if len(_LAST_PRESENCE_PING) >= 8192:
            cutoff = now_ts - (_PRESENCE_INTERVAL_S * 2)
            stale = [k for k, ts in _LAST_PRESENCE_PING.items() if ts < cutoff]
            for k in stale:
                _LAST_PRESENCE_PING.pop(k, None)
            if len(_LAST_PRESENCE_PING) >= 8192:
                _LAST_PRESENCE_PING.clear()
        _LAST_PRESENCE_PING[key] = now_ts


def _notify_room_event(room_id):
    if not room_id or not _is_single_worker_mode():
        return
    try:
        _ROOM_EVENT_HUB.notify((_db_namespace(), int(room_id)))
    except Exception:
        pass


def _notify_user_social_event(*user_ids):
    if not _is_single_worker_mode():
        return
    ns = _db_namespace()
    for uid in user_ids:
        if not uid:
            continue
        try:
            _USER_SOCIAL_HUB.notify((ns, int(uid)))
        except Exception:
            pass


def invalidate_chat_auth_cache(user_id=None):
    """Evict cached auth rows immediately on logout or account status changes."""
    with _AUTH_CACHE_LOCK:
        if user_id is None:
            _AUTH_CACHE.clear()
            return
        try:
            _AUTH_CACHE.pop((_db_namespace(), int(user_id)), None)
        except (TypeError, ValueError):
            pass


def _get_cached_chat_auth(user_id):
    if not _is_single_worker_mode() or get_db is not _ORIGINAL_GET_DB:
        return None
    try:
        key = (_db_namespace(), int(user_id))
    except (TypeError, ValueError):
        return None
    now = time.monotonic()
    with _AUTH_CACHE_LOCK:
        entry = _AUTH_CACHE.get(key)
        if not entry:
            return None
        expires_at, is_active, min_token_iat, created_at, role = entry
        if now >= expires_at:
            _AUTH_CACHE.pop(key, None)
            return None
        return {
            "is_active": is_active,
            "min_token_iat": min_token_iat,
            "created_at": created_at,
            "role": role,
        }


def _set_cached_chat_auth(user_id, row):
    if not _is_single_worker_mode() or get_db is not _ORIGINAL_GET_DB or not row:
        return
    try:
        key = (_db_namespace(), int(user_id))
    except (TypeError, ValueError):
        return
    now = time.monotonic()
    try:
        cached_role = row["role"]
    except Exception:
        cached_role = None
    entry = (now + _AUTH_CACHE_TTL_S, row["is_active"], row["min_token_iat"], row["created_at"], cached_role)
    with _AUTH_CACHE_LOCK:
        if len(_AUTH_CACHE) >= _AUTH_CACHE_MAX_SIZE:
            expired = [k for k, v in _AUTH_CACHE.items() if now >= v[0]]
            for k in expired:
                _AUTH_CACHE.pop(k, None)
            if len(_AUTH_CACHE) >= _AUTH_CACHE_MAX_SIZE:
                _AUTH_CACHE.clear()
        _AUTH_CACHE[key] = entry

chat_bp = Blueprint('chat', __name__, url_prefix='/api/chat')

ALLOWED_IMAGE_EXTENSIONS = {'png', 'jpg', 'jpeg', 'webp', 'gif'}

# Media kinds the chat accepts, their upload size caps and extensions.
CHAT_MEDIA_LIMITS = {
    # Per-file ceilings are a high safety net only (aligned with the 32MB
    # global body cap); the user-facing limits are count-based per send
    # (max 30 images / 5 videos per message, enforced client-side) plus
    # the per-user upload rate limit below.
    'image': 32 * 1024 * 1024,
    'avatar': 5 * 1024 * 1024,
    'audio': 15 * 1024 * 1024,
    'video': 32 * 1024 * 1024,
    'document': 20 * 1024 * 1024,
}
CHAT_MEDIA_EXTENSIONS = {
    'image': {'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'heic', 'heif'},
    'avatar': {'png', 'jpg', 'jpeg', 'webp', 'avif'},
    'audio': {'webm', 'ogg', 'mp3', 'm4a', 'mp4', 'aac'},
    'video': {'mp4', 'webm', 'mov'},
    'document': {'pdf', 'zip'},
}
# Client-side E2EE image/video ciphertext envelope:
# b"JDLXEM01" (8B) + AES-GCM IV (12B) + AES-256-GCM ciphertext (incl. 16B tag).
ENCRYPTED_MEDIA_MAGIC = b"JDLXEM01"
ENCRYPTED_MEDIA_OVERHEAD = 8 + 12 + 16
ENCRYPTED_MEDIA_KINDS = {'image', 'video'}

# Panel-controlled runtime limits, backed by system_settings rows written via
# POST /admin/settings. Every reader is fail-safe: a missing row, garbage
# value or unreadable DB returns exactly the pre-existing constant/default,
# so behaviour with no panel overrides is byte-for-byte the old behaviour.
# Values are clamped so a stray generic-settings edit cannot create absurd
# sessions (e.g. a 10-year access token) or exceed the 32MB global body cap.
_PANEL_SETTING_CACHE = {}
_PANEL_SETTING_CACHE_LOCK = threading.Lock()
_PANEL_SETTING_CACHE_TTL_S = 20


def _cached_system_setting(key, default=''):
    now = time.monotonic()
    rev = panel_sync.revision('panel_settings')
    with _PANEL_SETTING_CACHE_LOCK:
        hit = _PANEL_SETTING_CACHE.get(key)
    if hit and hit[1] > now and (len(hit) < 3 or hit[2] == rev):
        return hit[0]
    value = None
    conn = None
    try:
        conn = get_db()
        row = conn.execute(
            "SELECT value FROM system_settings WHERE key = ? LIMIT 1", (key,)
        ).fetchone()
        if row is not None:
            value = row[0] if not hasattr(row, 'keys') else row['value']
    except Exception:
        value = None
    finally:
        if conn is not None:
            conn.close()
    if value is None:
        # DB unreachable/missing: keep serving the last good value (or the
        # default) for a few seconds instead of hammering the DB per call.
        with _PANEL_SETTING_CACHE_LOCK:
            stale = _PANEL_SETTING_CACHE.get(key)
        if stale:
            return stale[0]
        value = default
        expires = now + 5
    else:
        expires = now + _PANEL_SETTING_CACHE_TTL_S
    with _PANEL_SETTING_CACHE_LOCK:
        _PANEL_SETTING_CACHE[key] = (str(value), expires, rev)
    return str(value)


def _cached_setting_int(key, default, minimum, maximum):
    raw = _cached_system_setting(key, '')
    try:
        parsed = int(str(raw).strip())
    except (TypeError, ValueError):
        return default
    return max(minimum, min(maximum, parsed))


def _setting_is_true(key):
    return _cached_system_setting(key, '').strip().lower() == 'true'


def _access_token_ttl_seconds():
    # Default 24h (CHAT_ACCESS_TTL_SECONDS); existing tokens keep their exp.
    return _cached_setting_int('session_access_ttl_hours', 24, 1, 720) * 3600


def _refresh_token_ttl_seconds():
    # Default 90d (CHAT_REFRESH_TTL_SECONDS == inactivity logout window).
    return _cached_setting_int('session_refresh_ttl_days', 90, 1, 365) * 86400


def _media_limit_bytes(kind):
    default_mb = CHAT_MEDIA_LIMITS.get(kind, 32 * 1024 * 1024) // (1024 * 1024)
    mb = _cached_setting_int(f'media_{kind}_max_mb', default_mb, 1, 32)
    return mb * 1024 * 1024


_RATE_LIMIT_DISABLE_MIN_MINUTES = 5
_RATE_LIMIT_DISABLE_DEFAULT_MINUTES = 15
_RATE_LIMIT_DISABLE_MAX_MINUTES = 60
_RATE_LIMIT_DISABLE_CONFIRM_PHRASE = 'DISABLE RATE LIMITS'


def _rate_limits_disabled_until_ts():
    if not _setting_is_true('rate_limits_disabled'):
        return 0
    raw_until = _cached_system_setting('rate_limits_disabled_until', '').strip()
    try:
        until_ts = int(raw_until)
    except (TypeError, ValueError):
        return 0
    return until_ts if until_ts > int(time.time()) else 0


def _rate_limits_disabled():
    # Fail-closed unless an explicit finite expiry timestamp in the future is set.
    return _rate_limits_disabled_until_ts() > 0


def _registration_enabled():
    # Fail-open: only the exact stored value 'false' closes registrations.
    # Read directly (uncached): this gates low-frequency sign-up endpoints, and
    # an admin toggle must apply to the very next attempt.
    conn = None
    try:
        conn = get_db()
        row = conn.execute(
            "SELECT value FROM system_settings WHERE key = 'registration_enabled' LIMIT 1"
        ).fetchone()
        if row is None:
            return True
        value = row['value'] if hasattr(row, 'keys') else row[0]
        return str(value or '').strip().lower() != 'false'
    except Exception:
        return True
    finally:
        if conn is not None:
            conn.close()


def _registration_closed_response():
    return error_response("New registrations are currently closed. Please try again later.", 403)


def _invalidate_maintenance_cache():
    panel_sync.invalidate('maintenance')


# The canonical MIME for a given (kind, content). Used to verify the extension
# actually matches what the content claims to be (no HTML/JS/execution code
# disguised as a supported attachment).
CHAT_CONTENT_EXTENSIONS_BY_MIME = {
    'image/png': {'png'},
    'image/jpeg': {'jpg', 'jpeg'},
    'image/gif': {'gif'},
    'image/webp': {'webp'},
    'image/avif': {'avif'},
    'image/heic': {'heic', 'heif'},
    'video/quicktime': {'mov'},
    'audio/ogg': {'ogg'},
    'audio/mpeg': {'mp3'},
    'audio/mp4': {'m4a', 'mp4', 'aac'},
    'audio/webm': {'webm'},
    'video/mp4': {'mp4'},
    'video/webm': {'webm'},
    'application/pdf': {'pdf'},
    'application/zip': {'zip'},
}


def sniff_chat_media(data):
    """Return (kind, canonical mime, allowed extensions) from magic bytes, or None."""
    if not data:
        return None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'image', 'image/png', {'png'}
    if data.startswith(b'\xff\xd8\xff'):
        return 'image', 'image/jpeg', {'jpg', 'jpeg'}
    if data.startswith((b'GIF87a', b'GIF89a')):
        return 'image', 'image/gif', {'gif'}
    if len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'image', 'image/webp', {'webp'}

    if len(data) >= 12 and data[4:8] == b'ftyp':
        brand = data[8:12]
        # AVIF still images (major or compatible brand)
        if brand in (b'avif', b'avis') or b'avif' in data[8:min(len(data), 64)]:
            return 'image', 'image/avif', {'avif'}
        # HEIC/HEIF still images (iPhone photos)
        if brand in (b'heic', b'heix', b'hevc', b'hevx', b'heim', b'heis', b'hevm', b'hevs', b'mif1', b'msf1'):
            return 'image', 'image/heic', {'heic', 'heif'}
        # QuickTime (.mov, mostly iPhone videos)
        if brand == b'qt  ':
            return 'video', 'video/quicktime', {'mov'}
        # Direct audio M4A / AAC identification
        if brand in (b'M4A ', b'M4B ', b'M4P ', b'm4a ', b'm4b ') or b'M4A ' in data[8:min(len(data), 64)]:
            return 'audio', 'audio/mp4', {'m4a', 'mp4', 'aac'}
        return 'video', 'video/mp4', {'mp4'}
    if data.startswith(b'\x1aE\xdf\xa3'):
        return 'video', 'video/webm', {'webm'}
    if data.startswith(b'OggS'):
        return 'audio', 'audio/ogg', {'ogg'}
    if data.startswith((b'ID3', b'\xff\xfb', b'\xff\xf3', b'\xff\xf2')):
        return 'audio', 'audio/mpeg', {'mp3'}
    if data.startswith((b'\xff\xf1', b'\xff\xf9')):
        return 'audio', 'audio/mp4', {'aac', 'm4a'}
    if data.startswith(b'%PDF-'):
        return 'document', 'application/pdf', {'pdf'}
    if data.startswith((b'PK\x03\x04', b'PK\x05\x06', b'PK\x07\x08')):
        return 'document', 'application/zip', {'zip'}
    return None


def sniff_chat_media_by_kind(data, declared_kind):
    """Like sniff_chat_media, but disambiguates audio vs video containers by the
    client-declared kind (both are already validated to be a allowed kind).
    Returns (sniffed_kind, canonical_mime, allowed_extensions) or None.
    """
    res = sniff_chat_media(data)
    if not res:
        return None
    kind, mime, exts = res
    if declared_kind == 'audio':
        # Disambiguate MP4 / M4A container for audio (iOS Safari MediaRecorder records audio/mp4)
        if len(data) >= 12 and data[4:8] == b'ftyp':
            return 'audio', 'audio/mp4', {'m4a', 'mp4', 'aac'}
        # Disambiguate audio-only WebM (Android/Chrome/Firefox MediaRecorder records audio/webm;codecs=opus).
        # Require a WebM DocType + audio codec (Opus/Vorbis) and reject any video codec track.
        if mime == 'video/webm':
            head = data[:8192]
            if (
                b'webm' in head
                and any(codec in head for codec in (b'A_OPUS', b'A_VORBIS'))
                and not any(codec in head for codec in (b'V_VP8', b'V_VP9', b'V_AV1', b'V_MPEG4', b'V_THEORA', b'V_MS'))
            ):
                return 'audio', 'audio/webm', {'webm'}
        if kind in ('video', 'image', 'document'):
            return None  # Non-audio container flagged as audio
    elif declared_kind in ('image', 'avatar') and kind != 'image':
        return None
    elif declared_kind == 'video' and kind in ('image', 'document'):
        return None
    elif declared_kind == 'document' and kind != 'document':
        return None

    # The declared kind may differ from the pure-sniffed kind for ambiguous
    # containers only when it matches a real allowed kind; keep content-ext
    # check strict via CHAT_CONTENT_EXTENSIONS_BY_MIME.
    return declared_kind, mime, CHAT_CONTENT_EXTENSIONS_BY_MIME.get(mime, exts)


# Status (Stories) videos only. Length rule is size-aware: a status video
# longer than STATUS_VIDEO_MAX_SECONDS is still fine when the uploaded file
# is already compressed to STATUS_VIDEO_MAX_BYTES or less; only long AND
# large uploads are rejected (the composer compresses or trims those first).
# This is deliberately scoped to scope=status uploads in upload_chat_media
# below — regular chat video messages keep their existing size-only caps.
STATUS_VIDEO_MAX_SECONDS = 60
STATUS_VIDEO_MAX_BYTES = 15 * 1024 * 1024


def _probe_mp4_duration_seconds(data):
    """Best-effort MP4/MOV duration from the top-level moov/mvhd boxes.

    Returns seconds as a float, or None when the container cannot be parsed
    confidently (WebM/EBML, truncated files, 64-bit box sizes). Callers must
    fail open on None so an unusual-but-valid upload is never rejected; this
    is a status-length guard, not container validation (sniffing above has
    already validated the magic bytes).
    """
    try:
        if not data or len(data) < 8:
            return None

        def _boxes(buf, start, end):
            offset = start
            while offset + 8 <= end:
                size = int.from_bytes(buf[offset:offset + 4], 'big')
                box_type = buf[offset + 4:offset + 8]
                if size == 1 or size < 8:
                    return  # 64-bit size / malformed: bail out (fail open)
                box_end = offset + size
                if box_end > end:
                    return
                yield box_type, offset + 8, box_end
                offset = box_end

        for box_type, payload_start, box_end in _boxes(data, 0, len(data)):
            if box_type != b'moov':
                continue
            for child_type, child_start, child_end in _boxes(data, payload_start, box_end):
                if child_type != b'mvhd':
                    continue
                # mvhd payload: version(1) flags(3), then version-dependent
                # creation/modification/timescale/duration fields.
                version = data[child_start] if child_start < child_end else 0
                if version == 1:
                    timescale_at = child_start + 4 + 16
                    duration_at = timescale_at + 4
                    duration_len = 8
                else:
                    timescale_at = child_start + 4 + 8
                    duration_at = timescale_at + 4
                    duration_len = 4
                if duration_at + duration_len > child_end:
                    return None
                timescale = int.from_bytes(data[timescale_at:timescale_at + 4], 'big')
                duration_units = int.from_bytes(
                    data[duration_at:duration_at + duration_len], 'big'
                )
                if timescale <= 0 or duration_units <= 0:
                    return None
                seconds = duration_units / timescale
                # Sanity bound: anything beyond a day is a mis-parse, not a video.
                return seconds if seconds <= 86400 else None
            return None
        return None
    except Exception:
        return None


# Canonical image MIME per sniffed type + the extensions that may claim it.
IMAGE_MIME_BY_TYPE = {
    'png': 'image/png',
    'jpeg': 'image/jpeg',
    'gif': 'image/gif',
    'webp': 'image/webp',
    'avif': 'image/avif',
    'heic': 'image/heic',
}
IMAGE_EXTENSIONS_BY_TYPE = {
    'png': {'png'},
    'jpeg': {'jpg', 'jpeg'},
    'gif': {'gif'},
    'webp': {'webp'},
    'avif': {'avif'},
    'heic': {'heic', 'heif'},
}


def sniff_image_type(data):
    """Return (type, canonical mime) from magic bytes, or None.

    The browser-supplied Content-Type is attacker-controlled; the uploaded
    bytes are the only trustworthy signal about what a file really is.
    """
    if not data:
        return None
    if data.startswith(b'\x89PNG\r\n\x1a\n'):
        return 'png', IMAGE_MIME_BY_TYPE['png']
    if data.startswith(b'\xff\xd8\xff'):
        return 'jpeg', IMAGE_MIME_BY_TYPE['jpeg']
    if data.startswith((b'GIF87a', b'GIF89a')):
        return 'gif', IMAGE_MIME_BY_TYPE['gif']
    if len(data) >= 12 and data[:4] == b'RIFF' and data[8:12] == b'WEBP':
        return 'webp', IMAGE_MIME_BY_TYPE['webp']
    if len(data) >= 12 and data[4:8] == b'ftyp':
        brand = data[8:12]
        if brand in (b'avif', b'avis'):
            return 'avif', IMAGE_MIME_BY_TYPE['avif']
        if brand in (b'heic', b'heix', b'hevc', b'hevx', b'heim', b'heis', b'hevm', b'hevs', b'mif1', b'msf1'):
            return 'heic', IMAGE_MIME_BY_TYPE['heic']
    return None


_SVG_ACTIVE_RE = re.compile(
    r'(<\s*(?:script|foreignobject|iframe|object|embed|applet|meta)\b|'
    r'\bon[a-z0-9_-]+\s*=|'
    r'(?:javascript|vbscript)\s*:|'
    r'data\s*:\s*text/html|'
    r'(?:href|xlink:href)\s*=\s*["\']?\s*(?!#)data\s*:)',
    re.IGNORECASE,
)


def _is_safe_svg_bytes(data):
    """Ensure uploaded SVGs are UTF-8 markup without scripts/event handlers."""
    if not data:
        return False
    try:
        text = data.decode('utf-8')
    except UnicodeDecodeError:
        return False
    if '<svg' not in text.lower():
        return False
    return not bool(_SVG_ACTIVE_RE.search(text))


def _is_safe_media_or_avatar_url(value):
    """Allow empty/None, safe app-relative upload/proxy paths, or http(s) URLs."""
    if value is None:
        return True
    s = str(value).strip()
    if not s:
        return True
    if len(s) > 1000 or any(ord(c) < 32 or ord(c) == 127 for c in s):
        return False
    if s.startswith('//') or '\\' in s:
        return False
    if s.startswith('/'):
        return s.startswith('/static/') or s.startswith('/api/media-proxy/')
    try:
        parsed = urlparse(s)
    except Exception:
        return False
    return parsed.scheme in ('http', 'https') and bool(parsed.netloc)


def _extract_managed_media_basename(value):
    s = str(value or '').strip()
    if not s or s.startswith(('blob:', 'data:', '//')):
        return None
    try:
        path = urlparse(s).path or ''
    except Exception:
        return None
    for prefix in ('/static/uploads/', '/api/media-proxy/', 'static/uploads/', 'api/media-proxy/'):
        if path.startswith(prefix):
            leaf = os.path.basename(path[len(prefix):].rstrip('/'))
            return leaf or None
    return None


def _validate_media_ref_ownership(
    cursor,
    media_url,
    actor_id,
    *,
    allow_existing_url=None,
    require_avatar_prefix_for_aged=False,
):
    """Reject unsigned or forged local upload references belonging to another user."""
    if not media_url:
        return True, None
    raw = str(media_url).strip()
    if not raw:
        return True, None
    base_name = _extract_managed_media_basename(raw)
    if not base_name:
        return True, None
    if allow_existing_url and raw == str(allow_existing_url).strip():
        return True, None

    try:
        query_items = parse_qsl(urlparse(raw).query, keep_blank_values=True)
    except Exception:
        query_items = []
    provided_sig = next((v for k, v in query_items if k == 'm'), None)
    if provided_sig:
        if verify_media_signature(base_name, provided_sig):
            return True, None
        if (
            require_avatar_prefix_for_aged
            and base_name.startswith(('avatar_', 'chat_avatar_'))
            and verify_media_signature(base_name, provided_sig, max_age_seconds=None)
        ):
            return True, None
        return False, "Invalid or expired media attachment"

    # Unsigned local upload URL: never allow claiming another user's upload or cross-room file.
    try:
        row = cursor.execute(
            "SELECT uploader_id FROM uploaded_media WHERE filename = ? LIMIT 1",
            (base_name,),
        ).fetchone()
    except Exception as exc:
        if 'no such column' in str(exc).lower():
            row = None
        else:
            raise
    if row and row['uploader_id'] is not None and not same_id_check(row['uploader_id'], actor_id):
        return False, "Access denied to this media attachment"

    escaped = base_name.replace('\\', '\\\\').replace('%', '\\%').replace('_', '\\_')
    pattern = f"%/{escaped}%"
    msg_rows = cursor.execute(
        """SELECT m.media_url, r.room_type, r.user_id, r.user_two_id, r.id AS room_id
           FROM official_chat_messages m
           JOIN official_chat_rooms r ON r.id = m.room_id
           WHERE m.media_url IS NOT NULL AND m.media_url LIKE ? ESCAPE '\\'
           LIMIT 25""",
        (pattern,),
    ).fetchall()
    for mr in msg_rows:
        if _extract_managed_media_basename(mr['media_url']) != base_name:
            continue
        if mr['room_type'] == 'group':
            mem = cursor.execute(
                "SELECT 1 FROM official_chat_group_members WHERE room_id = ? AND user_id = ? LIMIT 1",
                (mr['room_id'], actor_id),
            ).fetchone()
            if not mem:
                return False, "Access denied to this media attachment"
        elif not same_id_check(mr['user_id'], actor_id) and not same_id_check(mr['user_two_id'], actor_id):
            return False, "Access denied to this media attachment"

    for table, col in (('chat_memories', 'media_url'), ('chat_support_tickets', 'evidence_url'), ('chat_statuses', 'media_url')):
        try:
            other_rows = cursor.execute(
                f"SELECT user_id, {col} AS media_ref FROM {table} WHERE {col} IS NOT NULL AND {col} LIKE ? ESCAPE '\\' LIMIT 25",
                (pattern,),
            ).fetchall()
        except Exception as exc:
            if 'no such table' in str(exc).lower():
                other_rows = []
            else:
                raise
        for orow in other_rows:
            if _extract_managed_media_basename(orow['media_ref']) == base_name and not same_id_check(orow['user_id'], actor_id):
                return False, "Access denied to this media attachment"

    try:
        cap_rows = cursor.execute(
            """SELECT sender_id, status, room_id, media_url FROM chat_message_capsules
               WHERE media_url IS NOT NULL AND media_url LIKE ? ESCAPE '\\' LIMIT 25""",
            (pattern,),
        ).fetchall()
    except Exception as exc:
        if 'no such table' in str(exc).lower():
            cap_rows = []
        else:
            raise
    for crow in cap_rows:
        if _extract_managed_media_basename(crow['media_url']) != base_name:
            continue
        if same_id_check(crow['sender_id'], actor_id):
            continue
        if crow['status'] == 'unlocked':
            _, allowed = get_chat_room_for_user(cursor, crow['room_id'], actor_id)
            if allowed:
                continue
        return False, "Access denied to this media attachment"

    return True, None

logger = logging.getLogger('chat_routes')

# Official Chat runs on its OWN frontend (separate domain). Every link the
# backend hands out (invites) points there.
CHAT_FRONTEND_URL = os.environ.get('CHAT_FRONTEND_URL', '').rstrip('/')

# Canonical public origin for JDLX Chat.
DEFAULT_CHAT_FRONTEND_URL = 'https://jdlx-chat.vercel.app'


# Exact hosts the chat frontend is served from. NEVER widen this to a
# prefix/suffix pattern (e.g. ``jdlx-chat*.vercel.app``): anyone can register
# a lookalike Vercel project (jdlx-chat-evil.vercel.app), and with
# credentialed CORS plus a SameSite=None refresh cookie that is a full
# account-takeover chain (attacker origin -> POST /auth/refresh -> fresh
# access token in the response body). Preview deployments that must call
# this backend are added explicitly via the CHAT_CORS_ORIGINS env var.
_ALLOWED_CHAT_HOSTS = frozenset({
    'localhost',
    '127.0.0.1',
    'jdlx-chat.vercel.app',
    'chat.jdlxmobile.in',
    'www.chat.jdlxmobile.in',
})
try:
    _CONFIGURED_FRONTEND_HOST = (urlparse(CHAT_FRONTEND_URL).hostname or '').lower()
except Exception:
    _CONFIGURED_FRONTEND_HOST = ''


def _is_allowed_chat_origin(origin):
    """True only for origins the Official Chat frontend is really served from."""
    try:
        parsed = urlparse(origin)
    except Exception:
        return False
    if parsed.scheme not in ('http', 'https') or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    if host in _ALLOWED_CHAT_HOSTS:
        return True
    return bool(_CONFIGURED_FRONTEND_HOST) and host == _CONFIGURED_FRONTEND_HOST


def _dispatch_supabase_broadcast_worker(messages_payload):
    try:
        supabase_url = os.environ.get('SUPABASE_URL') or 'https://fpsvgonupwevbnhbiqoh.supabase.co'
        anon_key = os.environ.get('SUPABASE_ANON_KEY') or 'sb_publishable_3WwQgzqA7iTFcu4sry90LQ_xYc43CqG'
        if not supabase_url or not anon_key:
            return
        broadcast_url = f"{supabase_url.rstrip('/')}/realtime/v1/api/broadcast"
        # On private channels the public anon key cannot publish. Sign a
        # short-lived service-role token with the project JWT secret instead;
        # without the secret we keep the legacy public-channel behaviour.
        jwt_secret = (os.environ.get('SUPABASE_JWT_SECRET') or '').strip()
        if not jwt_secret and any(message.get("private") for message in messages_payload):
            return
        if jwt_secret:
            now = int(time.time())
            auth_token = jwt.encode({
                'aud': 'authenticated',
                'iat': now,
                'exp': now + 120,
                'role': 'service_role',
                'sub': 'service_role'
            }, jwt_secret, algorithm='HS256')
        else:
            auth_token = anon_key
        headers = {
            'apikey': anon_key,
            'Authorization': f'Bearer {auth_token}',
            'Content-Type': 'application/json'
        }
        if jwt_secret:
            # The batch endpoint needs the private flag on each message;
            # without it Supabase delivers the event to public channels only.
            messages_payload = [
                {**message, 'private': True} for message in messages_payload
            ]
        session = get_supabase_http_session()
        with session.post(
            broadcast_url,
            json={'messages': messages_payload},
            headers=headers,
            timeout=4,
        ) as resp:
            pass
    except Exception as e:
        logger.debug("Supabase broadcast dispatch error (non-fatal): %s", e)


def broadcast_supabase_chat_event(messages, *, private_only=False):
    """Dispatch Supabase Realtime broadcast via a bounded background pool.

    messages: list of tuples (topic_name, event_name, payload_dict)
    """
    if not messages:
        return
    formatted = []
    for item in messages:
        if len(item) == 3:
            topic, event, payload = item
            # The REST batch API takes the subtopic. Keep legacy callers'
            # channel formatting unchanged during the private music rollout.
            topic_name = (topic.removeprefix('realtime:') if private_only else
                          topic if topic.startswith('realtime:') else f"realtime:{topic}")
            formatted.append({
                'topic': topic_name,
                'event': event,
                'payload': payload,
                **({'private': True} if private_only else {}),
            })
    if not formatted:
        return
    try:
        submit_broadcast_task(_dispatch_supabase_broadcast_worker, formatted)
    except Exception as e:
        logger.debug("Failed to enqueue Supabase broadcast: %s", e)



def get_secret_key():
    try:
        if current_app and current_app.config.get("JWT_SECRET"):
            return current_app.config["JWT_SECRET"]
    except Exception:
        pass
    return get_jwt_secret()


def format_utc_iso(dt_val):
    """Normalize SQLite/Turso UTC timestamp to standard ISO 8601 with Z indicator.
    
    SQLite CURRENT_TIMESTAMP generates 'YYYY-MM-DD HH:MM:SS' without timezone.
    Browsers parse strings without 'Z' or timezone offset as LOCAL time, causing
    incorrect clock offsets (e.g., 5.5 hours behind in Indian Standard Time).
    Adding 'Z' ensures browsers accurately convert UTC to the user's local device time.
    """
    if not dt_val:
        return dt_val
    s = str(dt_val).strip()
    if not s:
        return s
    if not s.endswith('Z') and '+' not in s:
        if ' ' in s and len(s) >= 19:
            s = s.replace(' ', 'T') + 'Z'
        elif not s.endswith('Z'):
            s = s + 'Z'
    return s


# DB-backed fixed-window rate limiter for chat endpoints.
#
# The old version kept a dict in process memory: it grew without bound (every
# scope+key ever seen stayed forever), counters were per gunicorn worker (so the
# real limit was N x workers) and they reset on every deploy. Rows now live in
# chat_rate_limits (created by database.init_db() and swept periodically), so
# all workers share one budget and nothing accumulates in RAM.
_CHAT_RATE_CLEANUP_INTERVAL_S = 60
_chat_rate_cleanup = {"last": 0.0}


def _sweep_chat_rate_limits(conn, now):
    """Drop stale windows at most once a minute (cheap, keeps the table tiny)."""
    mono = time.monotonic()
    if mono - _chat_rate_cleanup["last"] < _CHAT_RATE_CLEANUP_INTERVAL_S:
        return
    _chat_rate_cleanup["last"] = mono
    try:
        conn.execute(
            "DELETE FROM chat_rate_limits WHERE window_start < ?",
            (now - 3600,)
        )
        conn.commit()
    except Exception as e:
        logger.warning("Chat rate-limit sweep failed: %s", e)


_CHAT_RATE_UPSERT = """
    INSERT INTO chat_rate_limits (key, window_start, count) VALUES (?, ?, 1)
    ON CONFLICT(key) DO UPDATE SET
        count = CASE
            WHEN excluded.window_start - chat_rate_limits.window_start >= ?
            THEN 1 ELSE chat_rate_limits.count + 1 END,
        window_start = CASE
            WHEN excluded.window_start - chat_rate_limits.window_start >= ?
            THEN excluded.window_start ELSE chat_rate_limits.window_start END
    RETURNING count
"""


_AUTH_FALLBACK_RATE_SCOPES = frozenset({
    "chat_login",
    "chat_login_acct",
    "chat_handoff",
    "register",
    "mobile_login",
    "google_complete",
    "chat_refresh",
    "chat_logout",
    "key_backup",
    "key_backup_ip",
    "profile_update",
})

# Auth, step-up, account-deletion, key-backup, and admin limits can NEVER be
# bypassed by the admin panel rate-limit pause (only test-env DISABLE_RATE_LIMIT=1).
_CRITICAL_AUTH_RATE_SCOPES = frozenset({
    *_AUTH_FALLBACK_RATE_SCOPES,
    "admin_login",
    "admin_stepup",
    "chat_account_delete",
    "chat_account_delete_web",
    "chat_admin",
    "session_revoke",
    "session_revoke_others",
    "key_publish",
})

_DISABLE_RATE_LIMIT_WARNED = False


def _is_test_runtime():
    """Return True only when running inside an automated test runner."""
    return (
        "pytest" in sys.modules
        or bool(os.environ.get("PYTEST_CURRENT_TEST"))
        or (has_app_context() and bool(current_app.config.get("TESTING")))
    )


def _env_rate_limit_bypass_enabled(scope=None):
    """Allow DISABLE_RATE_LIMIT=1 only in tests and never for critical auth scopes.

    Production/staging runtimes always ignore DISABLE_RATE_LIMIT=1 so a stray
    environment variable cannot bypass auth limits or login lockouts.
    """
    global _DISABLE_RATE_LIMIT_WARNED
    if os.environ.get("DISABLE_RATE_LIMIT") != "1":
        return False
    if not _is_test_runtime():
        if not _DISABLE_RATE_LIMIT_WARNED:
            _DISABLE_RATE_LIMIT_WARNED = True
            logging.getLogger(__name__).warning(
                "[SECURITY] Ignoring DISABLE_RATE_LIMIT=1 outside test runtime"
            )
        return False
    if scope is None:
        return False
    base_scope = scope.split(":", 1)[-1] if str(scope).startswith("db_fallback:") else scope
    if base_scope in _CRITICAL_AUTH_RATE_SCOPES:
        return False
    return True


def check_chat_rate_limits(entries, commit=True):
    """Check several (scope, key, max_requests, window_seconds) budgets at once.

    One UPSERT+RETURNING per budget replaces the old SELECT + write pair, and
    every budget shares a single commit — the send path used to spend six
    Turso round-trips on rate limiting alone. Fixed-window semantics are
    unchanged: the window resets once ``window_seconds`` have elapsed and a
    request is allowed while the post-increment count is <= max_requests.

    Shared across workers through the DB. Fails OPEN if the DB is unavailable:
    a limiter outage must never take chat down (the error is logged).

    ``commit=False`` leaves the counter write in the caller's transaction so a
    route that writes more (message send) pays for one commit instead of two.
    """
    # The bounded panel kill switch (super-admin step-up, auto-expiring TTL) and
    # the test-only DISABLE_RATE_LIMIT escape hatch only pause non-auth throttles;
    # auth brute-force & login protections stay active (and env bypass is ignored in prod).
    active_entries = [
        entry
        for entry in entries
        if not _env_rate_limit_bypass_enabled(entry[0])
        and (entry[0] in _CRITICAL_AUTH_RATE_SCOPES or not _rate_limits_disabled())
    ]
    if not active_entries:
        return True

    now = int(time.time())
    allowed = True
    conn = None
    try:
        conn = get_db()
        try:
            for scope, key, max_requests, window_seconds in active_entries:
                # fetchall(), not fetchone(): libsql keeps a RETURNING statement
                # "in progress" until its rows are exhausted, and commit() then
                # raises "cannot commit transaction - SQL statements in progress".
                rows = conn.execute(
                    _CHAT_RATE_UPSERT,
                    (f"{scope}:{key}", now, window_seconds, window_seconds)
                ).fetchall()
                row = rows[0] if rows else None
                if not row or row["count"] > max_requests:
                    allowed = False
            if commit:
                conn.commit()
                _sweep_chat_rate_limits(conn, now)
            return allowed
        finally:
            conn.close()
    except Exception as e:
        # Clean up any partial write / poisoned stream on the request-scoped DB
        # so failing open here never breaks the caller's subsequent write (e.g.
        # _send_room_message_impl using commit=False).
        if conn is not None and (
            not commit
            or getattr(conn, "_dirty", False)
            or getattr(conn, "_discarded", False)
        ):
            reset_request_db()
        if any(scope in _AUTH_FALLBACK_RATE_SCOPES for scope, _, _, _ in active_entries):
            logger.warning("Chat rate limiter DB unavailable; using memory fallback: %s", e)
            return all(
                _check_memory_rate_limit(f"db_fallback:{scope}", key, max_req, win_s)
                for scope, key, max_req, win_s in active_entries
            )
        logger.warning("Chat rate limiter unavailable, allowing request: %s", e)
        return True


_MEM_RATE_LOCK = threading.Lock()
_MEM_RATE_BUCKETS = OrderedDict()
_MEM_RATE_MAX_BUCKETS = 4096


def _check_memory_rate_limit(scope, key, max_requests=120, window_seconds=60):
    """Per-worker in-memory fixed-window throttle for high-frequency read polls.

    Avoids consuming SQLite's single writer lock on every routine poll request
    while preserving per-user abuse protection, hard LRU memory cap, and DISABLE_RATE_LIMIT.
    """
    if _env_rate_limit_bypass_enabled(scope):
        return True
    base_scope = scope.split(':', 1)[-1] if str(scope).startswith('db_fallback:') else scope
    if base_scope not in _CRITICAL_AUTH_RATE_SCOPES and _rate_limits_disabled():
        return True
    now = int(time.time())
    bucket_key = f"{scope}:{key}"
    with _MEM_RATE_LOCK:
        if bucket_key not in _MEM_RATE_BUCKETS and len(_MEM_RATE_BUCKETS) >= _MEM_RATE_MAX_BUCKETS:
            expired = []
            for k, entry in _MEM_RATE_BUCKETS.items():
                entry_start = entry[0]
                entry_win = entry[2] if len(entry) >= 3 else window_seconds
                if now - entry_start >= entry_win:
                    expired.append(k)
            for k in expired:
                _MEM_RATE_BUCKETS.pop(k, None)
            if len(_MEM_RATE_BUCKETS) >= _MEM_RATE_MAX_BUCKETS:
                # Prefer evicting oldest non-lockout buckets so bursts cannot reset
                # active brute-force account lockouts; fall back only if every slot is a lockout.
                non_lockout = [k for k in _MEM_RATE_BUCKETS if not k.startswith('db_fallback:chat_login_acct:')]
                for k in non_lockout:
                    if len(_MEM_RATE_BUCKETS) < _MEM_RATE_MAX_BUCKETS:
                        break
                    _MEM_RATE_BUCKETS.pop(k, None)
                while len(_MEM_RATE_BUCKETS) >= _MEM_RATE_MAX_BUCKETS:
                    _MEM_RATE_BUCKETS.popitem(last=False)
        existing = _MEM_RATE_BUCKETS.get(bucket_key)
        if existing is not None:
            start, count = existing[0], existing[1]
        else:
            start, count = now, 0
        if now - start >= window_seconds:
            start, count = now, 1
        else:
            count += 1
        _MEM_RATE_BUCKETS[bucket_key] = (start, count, window_seconds)
        _MEM_RATE_BUCKETS.move_to_end(bucket_key)
        return count <= max_requests


def check_chat_rate_limit(scope, key, max_requests=25, window_seconds=60):
    """Allow or reject one request for (scope, key) in a fixed window."""
    return check_chat_rate_limits([(scope, key, max_requests, window_seconds)])


_DUMMY_PASSWORD_HASH = generate_password_hash("jdlx-chat-timing-guard-placeholder")
_CHAT_LOGIN_LOCK_MAX = 8
_CHAT_LOGIN_LOCK_WINDOW_S = 900


def _is_login_account_locked(acct_key):
    """True when an account identifier hit repeated failed logins (no write on check)."""
    # Login brute-force lockout stays enforced even when general chat throttles are paused.
    if not acct_key or _env_rate_limit_bypass_enabled("chat_login"):
        return False
    now = int(time.time())
    db_key = f"chat_login_acct:{acct_key}"
    try:
        conn = get_db()
        try:
            row = conn.execute(
                "SELECT window_start, count FROM chat_rate_limits WHERE key = ? LIMIT 1",
                (db_key,),
            ).fetchone()
            if not row:
                return False
            return (
                (now - int(row["window_start"])) < _CHAT_LOGIN_LOCK_WINDOW_S
                and int(row["count"]) >= _CHAT_LOGIN_LOCK_MAX
            )
        finally:
            conn.close()
    except Exception:
        with _MEM_RATE_LOCK:
            mem = _MEM_RATE_BUCKETS.get(f"db_fallback:chat_login_acct:{acct_key}")
            if not mem:
                return False
            start, count = mem[0], mem[1]
            return (now - start) < _CHAT_LOGIN_LOCK_WINDOW_S and count >= _CHAT_LOGIN_LOCK_MAX


def _record_failed_login_attempt(acct_key):
    if not acct_key or _env_rate_limit_bypass_enabled("chat_login"):
        return False
    allowed = check_chat_rate_limit(
        "chat_login_acct",
        acct_key,
        max_requests=_CHAT_LOGIN_LOCK_MAX,
        window_seconds=_CHAT_LOGIN_LOCK_WINDOW_S,
    )
    return not allowed


def _clear_failed_login_attempts(acct_key, conn=None):
    if not acct_key:
        return
    with _MEM_RATE_LOCK:
        _MEM_RATE_BUCKETS.pop(f"db_fallback:chat_login_acct:{acct_key}", None)
    if conn is not None:
        try:
            conn.execute(
                "DELETE FROM chat_rate_limits WHERE key = ?",
                (f"chat_login_acct:{acct_key}",),
            )
        except Exception:
            pass


def _parse_chat_login_identifier(identifier):
    """Resolve the same account and lockout key for password sign-in and deletion."""
    identifier = (identifier or '').strip()
    if is_valid_chat_email(identifier):
        clean_email = identifier.lower()
        return {'kind': 'email', 'value': clean_email, 'acct_key': f"email:{chat_email.mailbox_key(clean_email)}"}
    # Handles may legitimately contain ten digits alongside letters. Only
    # phone-shaped input should lose its formatting and country prefix.
    if re.fullmatch(r'[+0-9().\s-]+', identifier):
        phone = normalize_chat_phone(identifier)
        if phone:
            return {'kind': 'phone', 'value': phone, 'acct_key': f"phone:{phone}"}
    clean_username = identifier.lstrip('@').lower().strip()
    if '@' in clean_username:
        clean_username = clean_username.split('@')[0]
    clean_username = re.sub(
        r'(?:gmail|yahoo|hotmail|outlook|icloud|proton|rediff|zoho|aol)(?:com|in|net|org)?$',
        '',
        clean_username,
        flags=re.I,
    )
    clean_username = re.sub(r'[^a-z0-9_]', '', clean_username)
    return {
        'kind': 'username',
        'value': clean_username,
        'acct_key': f"user:{clean_username or identifier.lower()[:40]}",
    }


def _is_new_chat_account(raw_created_at):
    """True while a chat account is younger than 24h (stricter send budget)."""
    try:
        created_at = datetime.datetime.fromisoformat(
            str(raw_created_at).replace(' ', 'T').replace('Z', '+00:00')
        )
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=datetime.timezone.utc)
        return (
            datetime.datetime.now(datetime.timezone.utc) - created_at
        ).total_seconds() < 86400
    except Exception:
        return False


def get_client_ip_address():
    """Real client IP from the proxy chain.

    Render appends the address it observed, so the RIGHTMOST X-Forwarded-For
    entry is the trustworthy one. The leftmost entries are attacker-controlled:
    a spoofed header used to hand every login/register attempt a fresh identity
    and bypass the limiter entirely.
    """
    forwarded = request.headers.get("X-Forwarded-For", "")
    parts = [part.strip() for part in forwarded.split(",") if part.strip()]
    if parts:
        return parts[-1]
    return request.remote_addr or "unknown"


def get_client_fingerprint():
    try:
        ip = get_client_ip_address()
        ua = request.headers.get("User-Agent", "")[:80]
        return hashlib.sha256(f"{ip}:{ua}".encode()).hexdigest()[:16]
    except Exception:
        return "generic_fp"


def log_chat_security_event(conn, user_id, event_type, details=None, *, commit=True):
    try:
        ip = get_client_ip_address()
        ua = request.headers.get("User-Agent", "")[:120]
        cursor = conn.cursor()
        cursor.execute(
            "INSERT INTO official_chat_security_events (user_id, event_type, details, ip_address, user_agent) VALUES (?, ?, ?, ?, ?)",
            (user_id, event_type, details, ip, ua)
        )
        if commit:
            conn.commit()
    except Exception as e:
        if not commit and (isinstance(e, _db_module.TursoRequestUnavailable) or is_transient_db_error(e)):
            raise
        logger.warning(f"Failed to log chat security event: {e}")


CHAT_ACCESS_TTL_SECONDS = 24 * 3600
CHAT_INACTIVITY_LOGOUT_SECONDS = 90 * 24 * 3600  # 3 months continuous inactivity limit
CHAT_REFRESH_TTL_SECONDS = CHAT_INACTIVITY_LOGOUT_SECONDS
CHAT_REFRESH_COOKIE_NAME = "chat_refresh_token"
_REFRESH_ROTATION_GRACE_S = 60
_REFRESH_SWEEP_LOCK = threading.Lock()
_refresh_sweep = {"last": 0.0}
_SESSION_TOUCH_LOCK = threading.Lock()
_session_touch_ts = OrderedDict()
_SESSION_TOUCH_INTERVAL_S = 900
_SESSION_TOUCH_MAX_ENTRIES = 8192


def _chat_refresh_cookie_settings():
    is_https = (
        request.is_secure
        or os.environ.get("RENDER", "").lower() == "true"
        or os.environ.get("FORCE_HTTPS", "").lower() == "true"
        or os.environ.get("SESSION_COOKIE_SECURE", "").lower() == "true"
    )
    return {
        "httponly": True,
        "secure": is_https,
        "samesite": "None" if is_https else "Lax",
        "path": "/api/chat/auth",
    }


def _set_chat_refresh_cookie(response, refresh_token):
    if not refresh_token:
        return response
    response.set_cookie(
        CHAT_REFRESH_COOKIE_NAME,
        refresh_token,
        max_age=_refresh_token_ttl_seconds(),
        **_chat_refresh_cookie_settings(),
    )
    return response


def _clear_chat_refresh_cookie(response):
    response.set_cookie(
        CHAT_REFRESH_COOKIE_NAME,
        "",
        max_age=0,
        expires=0,
        **_chat_refresh_cookie_settings(),
    )
    return response


def _prefers_cookie_only_refresh():
    return (request.headers.get("X-Requested-With") or "").strip() == "JDLXChat-Cookie"


def _is_allowed_cookie_auth_origin():
    """Verify Origin on cookie-authenticated auth endpoints to block cross-site CSRF."""
    origin = (request.headers.get("Origin") or "").strip().rstrip("/")
    if not origin:
        return True
    if origin == "capacitor://localhost" or _is_allowed_chat_origin(origin):
        return True
    try:
        parsed_origin = urlparse(origin)
        req_host = (request.host or "").split(":")[0].lower()
        if parsed_origin.hostname and req_host and parsed_origin.hostname.lower() == req_host:
            return True
        configured_frontend = (CHAT_FRONTEND_URL or "").strip().rstrip("/")
        if configured_frontend and origin == configured_frontend:
            return True
        extra = (
            os.environ.get("CHAT_CORS_ORIGINS")
            or os.environ.get("CORS_ORIGINS")
            or ""
        ).split(",")
        if any(item.strip().rstrip("/") == origin for item in extra if item.strip()):
            return True
    except Exception:
        return False
    return False


def _build_auth_session_response(
    *,
    chat_token,
    refresh_token,
    user,
    room=None,
    message="Success",
    code=200,
    include_room=True,
):
    if isinstance(user, dict) and user.get("profile_image"):
        user = {**user, "profile_image": refresh_media_url(user["profile_image"])}
    payload = {
        "chat_token": chat_token,
        "user": user,
    }
    if include_room:
        payload["room"] = room
    if refresh_token and not _prefers_cookie_only_refresh():
        payload["refresh_token"] = refresh_token
    resp = make_response(success_response(payload, message, code))
    if refresh_token:
        _set_chat_refresh_cookie(resp, refresh_token)
    return resp


def _record_refresh_token(
    jti,
    family_id,
    user_id,
    expires_at,
    now_ts,
    *,
    cursor=None,
    rotated_at=None,
    replaced_by_jti=None,
    last_active_at=None,
):
    active_ts = int(last_active_at if last_active_at is not None else now_ts)
    meta = _current_chat_device_meta()
    params = (
        jti, family_id, user_id, rotated_at, replaced_by_jti, expires_at, now_ts, active_ts,
        meta.get('device_fp'), meta.get('device_label'), meta.get('user_agent'), meta.get('ip_address'),
    )
    sql = """INSERT OR REPLACE INTO chat_refresh_tokens
             (jti, family_id, user_id, rotated_at, replaced_by_jti, revoked, expires_at, created_at,
              last_active_at, device_fp, device_label, user_agent, ip_address)
             VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)"""
    do_sweep = False
    mono = time.monotonic()
    with _REFRESH_SWEEP_LOCK:
        if mono - _refresh_sweep["last"] >= 3600:
            _refresh_sweep["last"] = mono
            do_sweep = True

    if cursor is not None:
        try:
            cursor.execute(sql, params)
            if do_sweep:
                cursor.execute("DELETE FROM chat_refresh_tokens WHERE expires_at < ?", (now_ts,))
        except Exception as exc:
            if isinstance(exc, _db_module.TursoRequestUnavailable) or is_transient_db_error(exc):
                raise
            logger.debug("Refresh token persistence skipped on caller cursor: %s", exc)
        return

    if cursor is None and get_db is not _ORIGINAL_GET_DB:
        # Leave synthetic test token helpers side-effect-free when get_db is
        # monkeypatched for transient commit-failure fault injection.
        return

    conn = None
    try:
        conn = get_db()
        conn.execute(sql, params)
        if do_sweep:
            conn.execute("DELETE FROM chat_refresh_tokens WHERE expires_at < ?", (now_ts,))
        conn.commit()
    except Exception as exc:
        logger.debug("Refresh token persistence skipped: %s", exc)
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _touch_user_session_activity(user_id, now_ts=None):
    """Best-effort sliding activity heartbeat so active sessions never hit 90d inactivity."""
    if not user_id or get_db is not _ORIGINAL_GET_DB:
        return
    now = int(now_ts if now_ts is not None else time.time())
    key = (_db_namespace(), str(user_id))
    with _SESSION_TOUCH_LOCK:
        prev = _session_touch_ts.get(key, 0)
        if now - prev < _SESSION_TOUCH_INTERVAL_S:
            return
        if key not in _session_touch_ts and len(_session_touch_ts) >= _SESSION_TOUCH_MAX_ENTRIES:
            stale = [k for k, ts in _session_touch_ts.items() if now - ts >= _SESSION_TOUCH_INTERVAL_S]
            for k in stale:
                _session_touch_ts.pop(k, None)
            while len(_session_touch_ts) >= _SESSION_TOUCH_MAX_ENTRIES:
                _session_touch_ts.popitem(last=False)
        _session_touch_ts[key] = now
        _session_touch_ts.move_to_end(key)

    new_exp = now + _refresh_token_ttl_seconds()
    conn = None
    try:
        conn = get_db()
        conn.execute(
            """UPDATE chat_refresh_tokens
               SET last_active_at = ?,
                   expires_at = CASE WHEN expires_at < ? THEN ? ELSE expires_at END
               WHERE user_id = ? AND revoked = 0 AND expires_at >= ?""",
            (now, new_exp, new_exp, user_id, now),
        )
        conn.commit()
    except Exception:
        pass
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _describe_chat_device(user_agent):
    """Human-friendly device label derived from the User-Agent header."""
    ua = str(user_agent or '').strip()
    if not ua:
        return 'Unknown device'
    lower = ua.lower()
    if 'jdlxchat' in lower or 'capacitor' in lower:
        if 'android' in lower:
            os_name = 'Android'
        elif 'iphone' in lower or 'ipad' in lower:
            os_name = 'iOS'
        else:
            os_name = 'Mobile'
        return f'JDLX Chat App ({os_name})'
    if 'android' in lower:
        os_name = 'Android'
    elif 'iphone' in lower:
        os_name = 'iPhone'
    elif 'ipad' in lower:
        os_name = 'iPad'
    elif 'windows' in lower:
        os_name = 'Windows'
    elif 'macintosh' in lower or 'mac os' in lower:
        os_name = 'macOS'
    elif 'cros' in lower:
        os_name = 'ChromeOS'
    elif 'linux' in lower:
        os_name = 'Linux'
    else:
        os_name = 'Unknown OS'
    browser = 'Browser'
    for token, label in (
        ('edg/', 'Edge'),
        ('opr/', 'Opera'),
        ('opera', 'Opera'),
        ('crios/', 'Chrome'),
        ('chrome/', 'Chrome'),
        ('fxios/', 'Firefox'),
        ('firefox/', 'Firefox'),
        ('safari/', 'Safari'),
    ):
        if token in lower:
            browser = label
            break
    return f'{browser} on {os_name}'


def _current_chat_device_meta():
    """Device metadata for the current request (safe outside request context)."""
    try:
        ua = request.headers.get('User-Agent', '')[:200]
        return {
            'device_fp': get_client_fingerprint(),
            'device_label': _describe_chat_device(ua)[:80],
            'user_agent': ua,
            'ip_address': get_client_ip_address()[:64],
        }
    except Exception:
        return {'device_fp': None, 'device_label': None, 'user_agent': None, 'ip_address': None}


_SESSION_REVOCATION_LOCK = threading.Lock()
_session_revocation_cache = {}
_SESSION_REVOCATION_CACHE_TTL_S = 30


def _invalidate_chat_session_revocation_cache(family_id=None):
    with _SESSION_REVOCATION_LOCK:
        if family_id is None:
            _session_revocation_cache.clear()
        else:
            _session_revocation_cache.pop(str(family_id), None)


def _is_chat_session_revoked(family_id):
    """True when this refresh-session family was explicitly signed out.

    Cached for 30s per family so the hot auth path costs one indexed lookup
    at most every half minute per session. Fails open on DB errors: the
    global min_token_iat revocation and refresh-token rotation still apply.
    """
    fid = str(family_id or '').strip()
    if not fid:
        return False
    now_mono = time.monotonic()
    with _SESSION_REVOCATION_LOCK:
        cached = _session_revocation_cache.get(fid)
        if cached and cached[0] > now_mono:
            return cached[1]
    revoked = False
    conn = None
    try:
        conn = get_db()
        row = conn.execute(
            "SELECT 1 FROM chat_session_revocations WHERE family_id = ? LIMIT 1",
            (fid,),
        ).fetchone()
        revoked = row is not None
    except Exception as exc:
        logger.debug("Session revocation check skipped: %s", exc)
        return False
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    with _SESSION_REVOCATION_LOCK:
        if len(_session_revocation_cache) > 10000:
            _session_revocation_cache.clear()
        _session_revocation_cache[fid] = (now_mono + _SESSION_REVOCATION_CACHE_TTL_S, revoked)
    return revoked


def _detect_chat_new_device_login(cursor, user_id, device_fp, device_label):
    """Alert (never block) when a login comes from an unseen device fingerprint."""
    if not user_id or not device_fp:
        return False
    try:
        prior = cursor.execute(
            """SELECT COUNT(DISTINCT family_id) AS cnt FROM chat_refresh_tokens
               WHERE user_id = ? AND revoked = 0 AND expires_at >= ?
                 AND device_fp IS NOT NULL""",
            (user_id, int(time.time())),
        ).fetchone()
        prior_count = int(prior[0] or 0) if prior else 0
        if prior_count <= 0:
            return False
        seen = cursor.execute(
            "SELECT 1 FROM chat_refresh_tokens WHERE user_id = ? AND device_fp = ? LIMIT 1",
            (user_id, device_fp),
        ).fetchone()
        if seen:
            return False
        try:
            ip = get_client_ip_address()
            ua = request.headers.get('User-Agent', '')[:120]
        except Exception:
            ip, ua = 'unknown', ''
        label = (device_label or 'Unknown device')[:80]
        cursor.execute(
            """INSERT INTO official_chat_security_events
               (user_id, event_type, details, ip_address, user_agent)
               VALUES (?, 'NEW_DEVICE_LOGIN', ?, ?, ?)""",
            (user_id, f"New device sign-in: {label}", ip, ua),
        )
        cursor.execute(
            "INSERT INTO official_chat_notifications (user_id, title, message) VALUES (?, ?, ?)",
            (
                user_id,
                'New device sign-in',
                f"We noticed a sign-in to your account from a new device ({label}). "
                "If this wasn't you, change your password and sign out all devices from "
                "Security & Data.",
            ),
        )
        return True
    except Exception as exc:
        if is_transient_db_error(exc):
            raise
        logger.debug("New-device login detection skipped: %s", exc)
        return False


CHAT_SECURITY_EVENT_RETENTION_DAYS = 180
CHAT_NOTIFICATION_RETENTION_DAYS = 90
CHAT_SUPPORT_TICKET_RETENTION_DAYS = 365
CHAT_REVOKED_REFRESH_RETENTION_DAYS = 30
CHAT_SESSION_REVOCATION_RETENTION_DAYS = 90
_CHAT_RETENTION_LOCK = threading.Lock()
_chat_retention = {"last": 0.0}
_CHAT_RETENTION_INTERVAL_S = 24 * 3600


def _run_chat_retention_sweep(*, force=False, conn=None):
    """Delete data older than the published retention windows.

    Runs at most once per 24h opportunistically on authenticated traffic, and
    can be forced from the admin Security Center. Only resolved/read/expired
    rows are removed so active conversations, unresolved alerts and open
    support tickets are never touched.
    """
    mono = time.monotonic()
    with _CHAT_RETENTION_LOCK:
        if not force and (mono - _chat_retention["last"]) < _CHAT_RETENTION_INTERVAL_S:
            return None
        _chat_retention["last"] = mono

    own_conn = conn is None
    if own_conn:
        conn = get_db()
    now_ts = int(time.time())
    counts = {}
    try:
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM chat_refresh_tokens WHERE expires_at < ? OR (revoked = 1 AND created_at < ?)",
            (now_ts, now_ts - CHAT_REVOKED_REFRESH_RETENTION_DAYS * 86400),
        )
        counts['refresh_tokens'] = max(cursor.rowcount, 0)
        cursor.execute(
            "DELETE FROM chat_session_revocations WHERE created_at < ?",
            (now_ts - CHAT_SESSION_REVOCATION_RETENTION_DAYS * 86400,),
        )
        counts['session_revocations'] = max(cursor.rowcount, 0)
        cursor.execute(
            """DELETE FROM official_chat_security_events
               WHERE COALESCE(resolved, 0) = 1
                 AND datetime(created_at) < datetime('now', ?)""",
            (f'-{CHAT_SECURITY_EVENT_RETENTION_DAYS} days',),
        )
        counts['security_events'] = max(cursor.rowcount, 0)
        cursor.execute(
            """DELETE FROM official_chat_notifications
               WHERE is_read = 1
                 AND datetime(created_at) < datetime('now', ?)""",
            (f'-{CHAT_NOTIFICATION_RETENTION_DAYS} days',),
        )
        counts['notifications'] = max(cursor.rowcount, 0)
        ticket_cutoff = f'-{CHAT_SUPPORT_TICKET_RETENTION_DAYS} days'
        cursor.execute(
            """DELETE FROM chat_support_ticket_messages
               WHERE ticket_id IN (
                   SELECT id FROM chat_support_tickets
                   WHERE status IN ('resolved', 'closed')
                     AND COALESCE(appeal_status, 'none') != 'pending'
                     AND datetime(updated_at) < datetime('now', ?)
               )""",
            (ticket_cutoff,),
        )
        counts['support_ticket_messages'] = max(cursor.rowcount, 0)
        cursor.execute(
            """DELETE FROM chat_support_tickets
               WHERE status IN ('resolved', 'closed')
                 AND COALESCE(appeal_status, 'none') != 'pending'
                 AND datetime(updated_at) < datetime('now', ?)""",
            (ticket_cutoff,),
        )
        counts['support_tickets'] = max(cursor.rowcount, 0)

        summary = {key: int(value) for key, value in counts.items()}
        summary['ran_at'] = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(now_ts))
        cursor.execute(
            "INSERT OR REPLACE INTO chat_system_config (key, value) VALUES ('chat_retention_last_run', ?)",
            (json.dumps(summary),),
        )
        conn.commit()
        return summary
    except Exception as exc:
        try:
            conn.rollback()
        except Exception:
            pass
        logger.warning("Chat retention sweep failed: %s", exc)
        return None
    finally:
        if own_conn and conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _maybe_run_chat_retention_sweep():
    mono = time.monotonic()
    with _CHAT_RETENTION_LOCK:
        if (mono - _chat_retention["last"]) < _CHAT_RETENTION_INTERVAL_S:
            return
    _run_chat_retention_sweep()


def issue_chat_token(
    user_id,
    email,
    name=None,
    username=None,
    role='user',
    *,
    family_id=None,
    refresh_jti=None,
    cursor=None,
):
    """Issues 24h access token and 90-day rotating JTI-tracked refresh token."""
    now = int(time.time())
    fp = get_client_fingerprint()
    secret = get_secret_key()
    fid = family_id or secrets.token_hex(12)
    jti = refresh_jti or secrets.token_hex(16)
    refresh_exp = now + _refresh_token_ttl_seconds()

    access_payload = {
        'user_id': user_id,
        'email': email,
        'name': name or '',
        'username': username or '',
        'role': role or 'user',
        'type': 'official_chat',
        'fp': fp,
        # Session family: lets one device be signed out without waiting for
        # this 24h access token to expire (see chat_session_revocations).
        'fid': fid,
        'iat': now,
        'exp': now + _access_token_ttl_seconds()
    }
    refresh_payload = {
        'user_id': user_id,
        'email': email,
        'type': 'official_chat_refresh',
        'jti': jti,
        'fid': fid,
        'fp': fp,
        'iat': now,
        'exp': refresh_exp
    }
    # A fresh family_id means a brand-new sign-in (not a rotation), so this is
    # the only place a new-device alert can be raised. Detection runs before
    # the session row is inserted so it cannot count itself as "seen".
    if family_id is None and cursor is not None:
        meta = _current_chat_device_meta()
        _detect_chat_new_device_login(
            cursor, user_id, meta.get('device_fp'), meta.get('device_label')
        )
    _record_refresh_token(jti, fid, user_id, refresh_exp, now, cursor=cursor)
    access_token = jwt.encode(access_payload, secret, algorithm='HS256')
    refresh_token = jwt.encode(refresh_payload, secret, algorithm='HS256')
    return access_token, refresh_token


def chat_token_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        auth_header = request.headers.get("Authorization", "")
        token = None
        if auth_header:
            parts = auth_header.split(" ", 1)
            if len(parts) == 2 and parts[1].strip():
                token = parts[1].strip()
        if not token:
            token = request.cookies.get("chat_token") or request.cookies.get("token")

        if not token:
            return error_response("Official Chat authentication required", 401)

        secret = get_secret_key()
        try:
            payload = jwt.decode(token, secret, algorithms=["HS256"])
        except jwt.ExpiredSignatureError:
            return jsonify({'success': False, 'error': 'Chat session expired', 'token_expired': True}), 401
        except Exception:
            return error_response("Invalid chat credentials", 401)

        # Chat and Store share ONE JWT secret, so the token type is the only
        # thing separating the two identity realms. Requiring it exactly stops
        # a storefront session token (no `type` claim) and a chat refresh token
        # (`official_chat_refresh`) from being replayed as a chat access token:
        # both used to authenticate as whichever chat_users row matched user_id.
        if payload.get("type") != "official_chat":
            return error_response("Invalid chat credentials", 401)

        user_id = payload.get("user_id") or payload.get("id")
        if not user_id:
            return error_response("Invalid session payload", 401)

        # Per-device sign-out: the session family is revoked immediately while
        # the account keeps its other devices signed in. Access tokens minted
        # before this claim existed have no `fid` and simply expire normally.
        session_fid = payload.get("fid")
        if session_fid and _is_chat_session_revoked(session_fid):
            return error_response("Session signed out. Please log in again.", 401)

        # Revocation check: logout bumps chat_users.min_token_iat, so every
        # token issued before it (access AND refresh) dies immediately instead
        # of living out its full 1h / 14d lifetime.
        row = _get_cached_chat_auth(user_id)
        if row is None:
            for attempt in (0, 1):
                try:
                    conn = get_db()
                    try:
                        row = conn.execute(
                            "SELECT role, is_active, min_token_iat, created_at FROM chat_users WHERE id = ? AND COALESCE(role, '') != 'team_system'",
                            (user_id,)
                        ).fetchone()
                    finally:
                        conn.close()
                    break
                except Exception as auth_db_err:
                    if not attempt and is_transient_db_error(auth_db_err):
                        logger.warning("chat_token_required hit transient DB error, retrying: %s", auth_db_err)
                        reset_request_db()
                        time.sleep(0.05)
                        continue
                    if is_transient_db_error(auth_db_err):
                        return error_response("Chat service temporarily unavailable", 503)
                    return error_response("Invalid chat credentials", 401)
            if row is not None:
                _set_cached_chat_auth(user_id, row)
        if not row or not row['is_active']:
            return error_response("Chat account not found. Please sign in again.", 401)
        issued_at = payload.get('iat')
        # iat has one-second granularity, so `<` keeps a sign-in that happens in
        # the same second as a logout usable. Tokens older than the revocation
        # second die immediately; password changes additionally revoke refresh
        # rows explicitly (see chat_change_password).
        if row['min_token_iat'] and issued_at and issued_at < row['min_token_iat']:
            return error_response("Session signed out. Please log in again.", 401)

        _touch_user_session_activity(user_id, int(time.time()))
        _maybe_run_chat_retention_sweep()

        # Role is DB-authoritative, never the token claim: a demoted
        # privileged user must lose chat-admin powers on the very next
        # request, not when their 24h access token expires. Normal users
        # cost no extra query (role rides the auth row/cache above); when
        # either side looks privileged we do one fresh read so even the
        # 30s single-worker auth cache cannot resurrect a demoted role.
        _privileged_chat_roles = ('admin', 'team_admin', 'super_admin')
        claim_role = str(payload.get('role') or 'user').strip().lower()
        try:
            db_role = str(row['role'] or '').strip().lower()
        except Exception:
            db_role = ''
        if claim_role in _privileged_chat_roles or db_role in _privileged_chat_roles:
            try:
                _fresh_conn = get_db()
                try:
                    _fresh = _fresh_conn.execute(
                        "SELECT role FROM chat_users WHERE id = ?", (user_id,)
                    ).fetchone()
                    if _fresh:
                        db_role = str(_fresh['role'] or '').strip().lower()
                finally:
                    _fresh_conn.close()
            except Exception:
                pass
        effective_role = db_role or claim_role

        request.chat_user = {
            'user_id': user_id,
            'email': payload.get('email', ''),
            'name': payload.get('name', ''),
            'username': payload.get('username', ''),
            'role': effective_role,
            'type': payload.get('type', 'official_chat'),
            'session_id': session_fid,
            # Account age drives the stricter new-account send budget. Carried
            # from the auth row so hot routes never spend an extra query on it.
            'created_at': row['created_at']
        }
        return f(*args, **kwargs)
    return decorated


def db_retry_on_transient(view):
    """Replay a read-only view when Turso rolled back a stale pooled stream.

    Production showed random 500s on plain history reads:
    "interactive transaction was rolled back because the stream was idle for
    too long" (SQLITE_BUSY). The client turned that into "Could not load
    messages", so one bad stream made an open chat look offline. The rollback
    kills that connection, so the retry has to start from a fresh one.
    """
    @wraps(view)
    def wrapper(*args, **kwargs):
        for attempt in (0, 1):
            try:
                return view(*args, **kwargs)
            except Exception as exc:
                if attempt or not is_transient_db_error(exc):
                    raise
                logger.warning(
                    "%s hit a transient DB error, retrying on a fresh connection: %s",
                    view.__name__, exc
                )
                reset_request_db()
                time.sleep(0.1)
    return wrapper


def get_chat_user_row(conn, chat_user_id):
    """Fetch the Official Chat identity row (chat_users) or None."""
    cursor = conn.cursor()
    cursor.execute(
        """SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active,
                  CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
           FROM chat_users WHERE id = ?""",
        (chat_user_id,)
    )
    row = cursor.fetchone()
    if not row:
        return None
    user_dict = dict(row)
    if user_dict.get('profile_image'):
        user_dict['profile_image'] = refresh_media_url(user_dict['profile_image'])
    return user_dict


def clean_and_validate_chat_username(raw_username):
    """Sanitize and validate an Official Chat username handle.

    Strict rules:
    - Never contains email address or domain (@, .com, .in, etc.)
    - If user pasted or autofilled an email (e.g. user@gmail.com or usergmailcom),
      automatically extract and sanitize the username prefix.
    - 3 to 30 characters, lowercase alphanumeric and underscore only.
    - Must contain at least one letter (prevents purely numeric handles that clash with phone numbers).
    - Cannot contain email provider names (gmail, yahoo, outlook, icloud, etc.).
    """
    if not raw_username or not str(raw_username).strip():
        return None, "Username must be 3-30 characters long and can only contain letters, numbers, and underscores."

    u = str(raw_username).strip().lower()
    # Strip leading @
    u = u.lstrip('@').strip()

    # If full email was entered/pasted, strip everything from @ onwards
    if '@' in u:
        u = u.split('@')[0]

    # Strip domain extensions and common email provider names from ends
    u = re.sub(r'(?:gmail|yahoo|hotmail|outlook|icloud|proton|rediff|zoho|aol)(?:com|in|net|org)?$', '', u, flags=re.I)
    u = re.sub(r'\.(?:com|in|net|org|co|io|app|ai)$', '', u, flags=re.I)
    u = u.strip('_')

    if not re.match(r'^[a-z0-9_]{3,30}$', u):
        return None, "Username must be 3-30 characters long and can only contain letters, numbers, and underscores."

    if not re.search(r'[a-z]', u):
        return None, "Username must contain at least one letter (numbers-only is reserved for mobile numbers)."
    if re.search(r'(gmail|yahoo|hotmail|outlook|icloud|proton|rediff)', u, re.I):
        return None, "Username cannot contain email service names (e.g. gmail, yahoo)."

    if u == 'jdlx_team':
        return None, "This username is reserved for JDLX Chat Team."
    return u, None


CHAT_EMAIL_RE = re.compile(r'^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$')


def is_valid_chat_email(value):
    """True for a syntactically valid email address (lowercased compare)."""
    email = str(value or '').strip().lower()
    return bool(CHAT_EMAIL_RE.fullmatch(email)) and chat_email.mailbox_key(email) != '@gmail.com'


def chat_password_policy_error(password):
    """Strong-password policy for NEW chat passwords (registration / Google
    sign-up completion). Login is intentionally NOT gated by this so existing
    accounts can always sign in. Returns an error message, or None when the
    password satisfies the policy: 8+ characters with at least one uppercase
    letter, one lowercase letter and one number."""
    pw = str(password or '')
    if len(pw) < 8:
        return "Password must be at least 8 characters long."
    if not re.search(r'[A-Z]', pw):
        return "Password must include at least one uppercase letter."
    if not re.search(r'[a-z]', pw):
        return "Password must include at least one lowercase letter."
    if not re.search(r'\d', pw):
        return "Password must include at least one number."
    return None


CHAT_GENDERS = {'male', 'female', 'other', 'prefer_not_to_say'}
MAX_SYNC_CONTACTS = 1000
CHAT_MIN_AGE = 13
CHAT_MAX_AGE = 120
_ISO_DATE_RE = re.compile(r'^\d{4}-\d{2}-\d{2}$')


def validate_chat_date_of_birth(raw_dob, today=None):
    """Validate an ISO YYYY-MM-DD birth date and enforce the 13+ age policy.

    Returns (iso_dob, age_years, error_message).
    """
    value = str(raw_dob or '').strip()
    if not _ISO_DATE_RE.match(value):
        return None, None, "Please enter a valid date of birth (YYYY-MM-DD)."
    try:
        dob = datetime.date.fromisoformat(value)
    except ValueError:
        return None, None, "Please enter a valid calendar date of birth."

    today = today or datetime.date.today()
    if dob > today:
        return None, None, "Date of birth cannot be in the future."

    age = (today.year - dob.year) - ((today.month, today.day) < (dob.month, dob.day))
    if age > CHAT_MAX_AGE:
        return None, None, "Please enter a valid date of birth."
    if age < CHAT_MIN_AGE:
        return None, age, "Children under 13 cannot create or use a JDLX Chat account, even with permission."
    return dob.isoformat(), age, None


def _submitted_chat_dob(data, *, current=None):
    """Legacy clients can omit DOB. Validate any supplied date before writing."""
    if 'date_of_birth' not in data:
        return None, None
    dob, age, error = validate_chat_date_of_birth(data['date_of_birth'])
    if error:
        return None, error
    # Older profile forms also send the unchanged DOB when editing other fields.
    if dob != current and age < 18 and data.get('parental_permission') is not True:
        return None, "Users aged 13–17 need permission and supervision from a parent or guardian."
    return dob, None


def normalize_chat_phone(raw_phone):
    """Normalize a phone string to a canonical 10-digit mobile number, or ''."""
    digits = re.sub(r'\D', '', str(raw_phone or ''))
    if not digits:
        return ''
    if digits.startswith('0091') and len(digits) == 14:
        digits = digits[4:]
    elif digits.startswith('91') and len(digits) == 12:
        digits = digits[2:]
    elif digits.startswith('0') and len(digits) == 11:
        digits = digits[1:]
    return digits if len(digits) == 10 else ''


@chat_email.conflict_response
def create_chat_identity(full_name='', username='', phone='', email='', password=None, *, date_of_birth=None):
    """Validate + create a NEW CHAT identity. Returns the chat user dict, or an
    (error_response, status) tuple on validation failure.

    Registration only: an existing phone/email row is NEVER modified. The old
    upsert behaviour let anyone who knew a mobile number overwrite the matching
    account's name/username/password and receive a valid token without any
    password check - a full account takeover. Existing accounts must sign in via
    /auth/register (already registered) or /auth/login instead.

    Operates exclusively on `chat_users` - the storefront `users` table is
    never read or written here, so Chat and Store sessions/data can never mix.
    """
    full_name = (full_name or '').strip()
    email = chat_email.clean_address(email)
    phone = (phone or '').strip()
    cleaned_phone = normalize_chat_phone(phone)

    if not full_name or len(full_name) < 2:
        return error_response("Full Name is mandatory so friends and contacts can identify you.", 400)

    clean_username, u_err = clean_and_validate_chat_username(username)
    if u_err:
        return error_response(u_err, 400)

    if not cleaned_phone:
        return error_response("Please enter a valid 10-digit mobile number.", 400)
    if email == 'team@jdlxchat.in':
        return error_response("This email is reserved for JDLX Chat Team.", 400)
    if email and not is_valid_chat_email(email):
        return error_response("Please enter a valid email address.", 400)

    pw_hash = generate_password_hash(password) if (password and len(str(password)) >= 6) else None

    conn = get_db()
    try:
        cursor = conn.cursor()

        cursor.execute("SELECT id FROM chat_users WHERE LOWER(username) = ?", (clean_username,))
        if cursor.fetchone():
            return error_response(f"Username '@{clean_username}' is already taken. Please choose another username.", 409)

        if cleaned_phone:
            cursor.execute("SELECT id FROM chat_users WHERE phone = ? LIMIT 1", (cleaned_phone,))
            if cursor.fetchone():
                return error_response("An Official Chat account already exists with this mobile number. Please sign in with your password.", 409)

        if chat_email.taken(cursor, email):
            return error_response(chat_email.CONFLICT, 409)

        cursor.execute(
            "INSERT INTO chat_users (email, phone, name, username, password_hash, date_of_birth, role) VALUES (?, ?, ?, ?, ?, ?, 'customer')",
            (email or None, cleaned_phone or None, full_name, clean_username, pw_hash, date_of_birth)
        )
        conn.commit()
        cursor.execute("SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active FROM chat_users WHERE id = ?", (cursor.lastrowid,))
        return dict(cursor.fetchone())
    finally:
        conn.close()


def get_or_create_chat_room(conn, user_id, user_name='Valued Customer', username=None):
    cursor = conn.cursor()
    # Check for active room
    cursor.execute(
        "SELECT * FROM official_chat_rooms WHERE user_id = ? AND status = 'active' AND user_two_id IS NULL ORDER BY id DESC LIMIT 1",
        (user_id,)
    )
    room = cursor.fetchone()
    if room:
        room_dict = dict(room)
        updated = False
        if username and not room_dict.get('username'):
            cursor.execute("UPDATE official_chat_rooms SET username = ? WHERE id = ?", (username, room_dict['id']))
            updated = True
        if not room_dict.get('e2e_secret'):
            e2e_sec = secrets.token_hex(32)
            cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_sec, room_dict['id']))
            updated = True
        if updated:
            conn.commit()
            cursor.execute("SELECT * FROM official_chat_rooms WHERE id = ?", (room_dict['id'],))
            room = cursor.fetchone()
        return dict(room)

    # Create new official chat room (peer messenger container)
    room_key = f"CR-{secrets.token_hex(6).upper()}"
    title = f"Chat @{username or user_id}"
    e2e_secret = secrets.token_hex(32)
    cursor.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, title, status, room_type, last_message, username, e2e_secret)
           VALUES (?, ?, ?, 'active', 'direct', 'Welcome to Official Chat Messenger', ?, ?)""",
        (user_id, room_key, title, username, e2e_secret)
    )
    room_id = cursor.lastrowid
    conn.commit()

    cursor.execute("SELECT * FROM official_chat_rooms WHERE id = ?", (room_id,))
    new_room = cursor.fetchone()
    return dict(new_room)


# -----------------------------------------------------------------------------
# AUTHENTICATION ENDPOINTS
# -----------------------------------------------------------------------------

@chat_bp.route('/auth/profile-preview', methods=['POST'])
def chat_auth_profile_preview():
    """DEPRECATED - Official Chat is a standalone app with its own identity.

    Storefront accounts and Chat accounts are separate; the storefront token
    can never sign a user into Chat anymore.
    """
    return error_response(
        "Official Chat sign-in via the JDLX storefront session is discontinued. "
        "Please log in directly inside the Official Chat app.",
        410,
    )


@chat_bp.route('/auth/sso', methods=['POST'])
def chat_auth_sso():
    """DEPRECATED - Storefront SSO removed (Chat identities live in chat_users)."""
    return error_response(
        "Official Chat sign-in via the JDLX storefront session is discontinued. "
        "Please log in directly inside the Official Chat app.",
        410,
    )


@chat_bp.route('/auth/sso/grant-code', methods=['POST'])
def grant_chat_sso_code():
    """DEPRECATED - Storefront SSO removed."""
    return error_response(
        "Official Chat Single Sign-On is discontinued. "
        "Please log in directly inside the Official Chat app.",
        410,
    )


@chat_bp.route('/auth/refresh', methods=['POST'])
def chat_auth_refresh():
    """Exchange a valid refresh token for a fresh access token + rotated refresh token."""
    # Key by device fingerprint (IP + User-Agent), not raw IP alone: mobile
    # carriers put thousands of subscribers behind one CGNAT address, so an
    # IP-only budget lets unrelated users exhaust each other's refresh allowance
    # and park valid sessions on 429s. The per-device budget is unchanged
    # (40/300s); a valid refresh token is still required for every call, so
    # splitting the bucket by device weakens no credential protection.
    refresh_key = get_client_fingerprint()
    if not check_chat_rate_limit("chat_refresh", refresh_key, max_requests=40, window_seconds=300):
        return error_response("Too many session refresh attempts. Please try again later.", 429)

    data = json_dict_body(request)
    body_refresh = data.get('refresh_token')
    cookie_refresh = request.cookies.get(CHAT_REFRESH_COOKIE_NAME)
    using_cookie = (not body_refresh) and bool(cookie_refresh)
    if using_cookie and not _is_allowed_cookie_auth_origin():
        return error_response("Cross-origin session refresh denied", 403, {"auth_error": "origin_denied"})

    refresh_token = body_refresh or cookie_refresh
    if not refresh_token:
        return error_response("Refresh token required", 400, {"auth_error": "missing_refresh"})

    def _cookie_aware_error(msg, code=401):
        resp = make_response(error_response(msg, code, {"auth_error": "session_rejected"}))
        if using_cookie and code in (401, 404):
            _clear_chat_refresh_cookie(resp)
        return resp

    secret = get_secret_key()
    try:
        payload = jwt.decode(refresh_token, secret, algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return _cookie_aware_error("Session expired after 3 months of inactivity. Please sign in again.", 401)
    except Exception:
        return _cookie_aware_error("Invalid refresh token", 401)

    if payload.get('type') != 'official_chat_refresh':
        return _cookie_aware_error("Invalid token type", 401)

    user_id = payload.get('user_id')
    if payload.get('fp') and payload.get('fp') != get_client_fingerprint():
        logger.debug("Chat refresh client fingerprint changed for user=%s", user_id)

    now_ts = int(time.time())
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, google_sub, email, phone, name, username, profile_image, gender, date_of_birth, bio,
                      role, is_active, min_token_iat,
                      CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
               FROM chat_users WHERE id = ?""",
            (user_id,)
        )
        user_row = cursor.fetchone()
        if not user_row or not user_row['is_active'] or user_row['role'] == 'team_system':
            return _cookie_aware_error("Chat account not found. Please sign in again.", 404)
        issued_at = payload.get('iat')
        # See chat_token_required for why this stays a strict `<`.
        if user_row['min_token_iat'] and issued_at and issued_at < user_row['min_token_iat']:
            return _cookie_aware_error("Session signed out. Please log in again.", 401)

        token_jti = payload.get('jti') or f"legacy_{hashlib.sha256(str(refresh_token).encode('utf-8')).hexdigest()[:24]}"
        tok_row = cursor.execute(
            """SELECT jti, family_id, user_id, rotated_at, revoked, expires_at, created_at, last_active_at
               FROM chat_refresh_tokens WHERE jti = ? LIMIT 1""",
            (token_jti,),
        ).fetchone()

        family_id = None
        new_jti = secrets.token_hex(16)
        if tok_row:
            family_id = tok_row['family_id']
            db_active = int(tok_row['last_active_at'] or 0) if 'last_active_at' in tok_row.keys() else 0
            if db_active > 0:
                last_active_ts = db_active
            else:
                last_active_ts = max(
                    int(tok_row['created_at'] or 0) if 'created_at' in tok_row.keys() else 0,
                    int(issued_at or 0),
                )
            if last_active_ts and (now_ts - last_active_ts) >= _refresh_token_ttl_seconds():
                cursor.execute(
                    "UPDATE chat_refresh_tokens SET revoked = 1 WHERE family_id = ?",
                    (family_id,),
                )
                conn.commit()
                return _cookie_aware_error(
                    "Session expired after 3 months of inactivity. Please sign in again.",
                    401,
                )
            if tok_row['revoked'] or str(tok_row['user_id']) != str(user_id):
                cursor.execute(
                    "UPDATE chat_refresh_tokens SET revoked = 1 WHERE family_id = ?",
                    (family_id,),
                )
                log_chat_security_event(conn, user_id, 'TOKEN_REUSE_DETECTED', 'Revoked refresh token presented')
                return _cookie_aware_error("Session revoked for security. Please sign in again.", 401)
            if tok_row['rotated_at']:
                if (now_ts - int(tok_row['rotated_at'])) > _REFRESH_ROTATION_GRACE_S:
                    cursor.execute(
                        "UPDATE chat_refresh_tokens SET revoked = 1 WHERE family_id = ?",
                        (family_id,),
                    )
                    log_chat_security_event(conn, user_id, 'TOKEN_REUSE_DETECTED', 'Rotated refresh token replayed after grace window')
                    return _cookie_aware_error("Session revoked for security. Please sign in again.", 401)
            else:
                upd = cursor.execute(
                    """UPDATE chat_refresh_tokens
                       SET rotated_at = ?, replaced_by_jti = ?
                       WHERE jti = ? AND rotated_at IS NULL AND revoked = 0""",
                    (now_ts, new_jti, token_jti),
                )
                if getattr(upd, "rowcount", 1) == 0:
                    reread = cursor.execute(
                        "SELECT rotated_at, revoked FROM chat_refresh_tokens WHERE jti = ? LIMIT 1",
                        (token_jti,),
                    ).fetchone()
                    if not reread or reread['revoked'] or (
                        reread['rotated_at'] and (now_ts - int(reread['rotated_at'])) > _REFRESH_ROTATION_GRACE_S
                    ):
                        return _cookie_aware_error("Session revoked for security. Please sign in again.", 401)
        else:
            family_id = payload.get('fid') or secrets.token_hex(12)
            _record_refresh_token(
                token_jti,
                family_id,
                user_id,
                int(payload.get('exp') or (now_ts + _refresh_token_ttl_seconds())),
                now_ts,
                cursor=cursor,
                rotated_at=now_ts,
                replaced_by_jti=new_jti,
            )

        user_data = dict(user_row)
        user_data.pop('min_token_iat', None)
        new_token, new_refresh = issue_chat_token(
            user_data['id'],
            user_data['email'],
            user_data.get('name'),
            user_data.get('username'),
            user_data.get('role', 'customer'),
            family_id=family_id,
            refresh_jti=new_jti,
            cursor=cursor,
        )
        # Keep the audit write in the same transaction. No more database
        # round trips after rotation commits and before the cookie goes out.
        log_chat_security_event(conn, user_id, 'TOKEN_ROTATION', "Refreshed short-lived chat session", commit=False)
        conn.commit()
        return _build_auth_session_response(
            chat_token=new_token,
            refresh_token=new_refresh,
            user=user_data,
            message="Session refreshed",
            include_room=False,
        )
    finally:
        conn.close()


_CHAT_SESSION_ID_RE = re.compile(r'^[a-f0-9]{12,64}$')


def _revoke_chat_session_rows(cursor, user_id, family_ids, *, reason, revoked_by, now_ts):
    """Mark refresh rows revoked AND record the family so live access tokens die."""
    for fid in family_ids:
        cursor.execute(
            """INSERT OR REPLACE INTO chat_session_revocations
               (family_id, user_id, reason, revoked_by, created_at)
               VALUES (?, ?, ?, ?, ?)""",
            (fid, user_id, reason, revoked_by, now_ts),
        )
        cursor.execute(
            "UPDATE chat_refresh_tokens SET revoked = 1 WHERE family_id = ? AND user_id = ?",
            (fid, user_id),
        )
        _invalidate_chat_session_revocation_cache(fid)
    return len(family_ids)


@chat_bp.route('/auth/sessions', methods=['GET'])
@chat_token_required
def chat_list_sessions():
    """List this account's active device sessions (refresh-session families)."""
    user_id = request.chat_user['user_id']
    if not check_chat_rate_limit("session_list", f"user_{user_id}", max_requests=60, window_seconds=60):
        return error_response("Too many session checks. Please try again shortly.", 429)
    current_fid = request.chat_user.get('session_id')
    now_ts = int(time.time())
    conn = get_db()
    try:
        cursor = conn.cursor()
        rows = cursor.execute(
            """SELECT family_id, MAX(last_active_at) AS last_active_at,
                      MAX(expires_at) AS expires_at
               FROM chat_refresh_tokens
               WHERE user_id = ? AND revoked = 0 AND expires_at >= ?
               GROUP BY family_id
               ORDER BY last_active_at DESC""",
            (user_id, now_ts),
        ).fetchall()
        sessions = []
        for row in rows:
            fid = row['family_id']
            meta = cursor.execute(
                """SELECT device_label, user_agent, ip_address, created_at
                   FROM chat_refresh_tokens
                   WHERE family_id = ? AND user_id = ?
                   ORDER BY created_at ASC LIMIT 1""",
                (fid, user_id),
            ).fetchone()
            first_seen = meta['created_at'] if meta else None
            sessions.append({
                'session_id': fid,
                'current': bool(current_fid and fid == current_fid),
                'device_label': (meta['device_label'] if meta else None) or 'Unknown device',
                'user_agent': meta['user_agent'] if meta else None,
                'ip_address': meta['ip_address'] if meta else None,
                'first_seen_at': int(first_seen) if first_seen else None,
                'last_active_at': int(row['last_active_at'] or 0) or None,
                'expires_at': int(row['expires_at'] or 0) or None,
            })
        return success_response(
            {'sessions': sessions, 'total': len(sessions)},
            "Sessions retrieved",
        )
    finally:
        conn.close()


@chat_bp.route('/auth/sessions/<family_id>/revoke', methods=['POST'])
@chat_token_required
def chat_revoke_session(family_id):
    """Sign out one device immediately without disturbing the other sessions."""
    user_id = request.chat_user['user_id']
    if not check_chat_rate_limit("session_revoke", f"user_{user_id}", max_requests=30, window_seconds=300):
        return error_response("Too many session changes. Please try again shortly.", 429)
    current_fid = request.chat_user.get('session_id')
    fid = str(family_id or '').strip().lower()
    if not _CHAT_SESSION_ID_RE.match(fid):
        return error_response("Invalid session identifier", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        owned = cursor.execute(
            "SELECT 1 FROM chat_refresh_tokens WHERE family_id = ? AND user_id = ? LIMIT 1",
            (fid, user_id),
        ).fetchone()
        if not owned:
            return error_response("Session not found", 404)
        _revoke_chat_session_rows(
            cursor, user_id, [fid],
            reason='user_revoked', revoked_by='user', now_ts=int(time.time()),
        )
        log_chat_security_event(
            conn, user_id, 'SESSION_REVOKED',
            f"Signed out session {fid[:8]}… from device management",
            commit=False,
        )
        conn.commit()
        return success_response(
            {'session_id': fid, 'current': bool(current_fid and fid == current_fid)},
            "Session revoked",
        )
    finally:
        conn.close()


@chat_bp.route('/auth/sessions/revoke-others', methods=['POST'])
@chat_token_required
def chat_revoke_other_sessions():
    """Sign out every other device, keeping the caller's session active."""
    user_id = request.chat_user['user_id']
    if not check_chat_rate_limit("session_revoke_others", f"user_{user_id}", max_requests=10, window_seconds=300):
        return error_response("Too many session changes. Please try again shortly.", 429)
    current_fid = request.chat_user.get('session_id')
    if not current_fid:
        return error_response(
            "Please sign in again before managing your devices.", 400
        )
    now_ts = int(time.time())
    conn = get_db()
    try:
        cursor = conn.cursor()
        rows = cursor.execute(
            """SELECT DISTINCT family_id FROM chat_refresh_tokens
               WHERE user_id = ? AND revoked = 0 AND expires_at >= ?
                 AND family_id != ?""",
            (user_id, now_ts, current_fid),
        ).fetchall()
        family_ids = [row['family_id'] for row in rows]
        if family_ids:
            _revoke_chat_session_rows(
                cursor, user_id, family_ids,
                reason='revoke_others', revoked_by='user', now_ts=now_ts,
            )
            log_chat_security_event(
                conn, user_id, 'SESSION_REVOKED',
                f"Signed out {len(family_ids)} other device session(s)",
                commit=False,
            )
        conn.commit()
        return success_response(
            {'revoked_count': len(family_ids), 'current_session_id': current_fid},
            "Other sessions revoked",
        )
    finally:
        conn.close()


@chat_bp.route('/auth/exchange-handoff', methods=['POST'])
def chat_exchange_handoff():
    """Redeem the one-time code returned to the Android app after Google OAuth.

    The code only leaves the Custom Tab, never the session token. A matching
    PKCE verifier (kept inside the app) releases the chat access + refresh
    tokens over HTTPS. Web/PWA sign-in never calls this endpoint.
    """
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("chat_handoff", client_ip, max_requests=20, window_seconds=300):
        return error_response("Too many sign-in attempts. Please try again later.", 429)

    data = json_dict_body(request)
    code = str(data.get('code') or '').strip()
    verifier = str(data.get('verifier') or '').strip()
    if not code:
        return error_response("code is required", 400)
    # The verifier is optional here on purpose: PKCE-bound codes enforce the
    # verifier match inside consume_handoff_code; challenge-less codes (legacy
    # web rollout path) are single-use and short-lived instead.

    conn = get_db()
    try:
        cursor = conn.cursor()
        payload, reason = consume_handoff_code(cursor, code, verifier)
        if not payload:
            conn.rollback()
            logger.warning("Chat OAuth hand-off rejected (%s)", reason)
            return error_response(
                "This sign-in link is invalid or has expired. Please sign in again.", 401
            )
        delete_handoff_code(cursor, code)

        chat_user = dict(payload.get('user') or {})
        refresh_token = chat_user.pop('refresh_token', None)
        if not payload.get('token') or not chat_user.get('id'):
            conn.rollback()
            return error_response("Invalid sign-in session. Please sign in again.", 401)

        # Re-validate the authenticated user row server-side at redemption time
        # and ensure private auth columns never leave the server.
        cursor.execute(
            """SELECT id, google_sub, email, phone, name, username, profile_image, gender, date_of_birth, role, is_active,
                      CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
               FROM chat_users WHERE id = ? LIMIT 1""",
            (chat_user['id'],),
        )
        fresh_row = cursor.fetchone()
        if fresh_row is not None:
            fresh_user = dict(fresh_row)
            if fresh_user.get('role') == 'team_system' or not fresh_user.get('is_active', 1):
                conn.commit()
                return error_response("Chat account is temporarily locked. Please contact support.", 403)
            chat_user = fresh_user
        else:
            for hidden_col in ('password_hash', 'security_pin_hash', 'min_token_iat', 'failed_login_attempts', 'locked_until'):
                chat_user.pop(hidden_col, None)

        conn.commit()
    except Exception as e:
        logger.error("Chat OAuth hand-off exchange failed: %s", e)
        return error_response("Could not complete sign-in. Please try again.", 500)
    finally:
        conn.close()

    return _build_auth_session_response(
        chat_token=payload['token'],
        refresh_token=refresh_token,
        user=chat_user,
        message="Signed in",
        include_room=False,
    )


@chat_bp.route('/auth/logout-device', methods=['POST'])
def chat_logout_device():
    """End one signed session, including its live access tokens. Never fall back to all devices."""
    if not check_chat_rate_limit("chat_logout", get_client_ip_address(), max_requests=20, window_seconds=300):
        return error_response("Too many logout requests. Please try again later.", 429)
    cookie = request.cookies.get(CHAT_REFRESH_COOKIE_NAME)
    if cookie and not _is_allowed_cookie_auth_origin():
        return error_response("Cross-origin logout denied", 403)
    data = json_dict_body(request)
    auth = request.headers.get('Authorization', '')
    secret = get_secret_key()

    def session_for(token, expected):
        if not token:
            return None
        try:
            claims = jwt.decode(token, secret, algorithms=["HS256"])
        except jwt.InvalidTokenError:
            return None
        fid = claims.get('fid')
        if (claims.get('type') == expected and claims.get('user_id')
                and isinstance(fid, str) and _CHAT_SESSION_ID_RE.fullmatch(fid)):
            return claims['user_id'], fid
        return None

    cookie_session = session_for(cookie, 'official_chat_refresh')
    access = auth[7:].strip() if auth.startswith('Bearer ') else None
    session = (session_for(access, 'official_chat')
               or session_for(data.get('refresh_token'), 'official_chat_refresh')
               or cookie_session)
    if not session:
        return error_response("Invalid chat session", 401)
    user_id, fid = session
    conn = get_db()
    try:
        _revoke_chat_session_rows(conn.cursor(), user_id, [fid], reason='logout_device',
                                  revoked_by='user', now_ts=int(time.time()))
        log_chat_security_event(conn, user_id, 'SESSION_REVOKED', 'Signed out this device', commit=False)
        conn.commit()
        _invalidate_chat_session_revocation_cache(fid)
        response = make_response(success_response(None, "Signed out this device"))
        if cookie_session == session:
            _clear_chat_refresh_cookie(response)
        return response
    finally:
        conn.close()


@chat_bp.route('/auth/logout', methods=['POST'])
def chat_auth_logout():
    """Revoke every outstanding token for the caller: access and refresh.
    Bumps chat_users.min_token_iat and revokes chat_refresh_tokens rows."""
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("chat_logout", client_ip, max_requests=20, window_seconds=300):
        return error_response("Too many logout requests. Please try again later.", 429)

    data = json_dict_body(request)
    secret = get_secret_key()

    candidates = []
    auth_header = request.headers.get('Authorization', '')
    if auth_header.startswith('Bearer '):
        candidates.append(auth_header.split(' ', 1)[1].strip())
    if data.get('refresh_token'):
        candidates.append(str(data['refresh_token']).strip())
    cookie_refresh = request.cookies.get(CHAT_REFRESH_COOKIE_NAME)
    if cookie_refresh:
        if not candidates and not _is_allowed_cookie_auth_origin():
            return error_response("Cross-origin logout denied", 403)
        candidates.append(str(cookie_refresh).strip())

    user_id = None
    for candidate in candidates:
        if not candidate:
            continue
        try:
            payload = jwt.decode(candidate, secret, algorithms=["HS256"])
        except Exception:
            continue
        if str(payload.get('type') or '').startswith('official_chat'):
            user_id = payload.get('user_id') or payload.get('id')
            if user_id:
                break

    if not user_id:
        resp = make_response(error_response("Invalid chat session", 401))
        if cookie_refresh:
            _clear_chat_refresh_cookie(resp)
        return resp

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE chat_users SET min_token_iat = ? WHERE id = ?",
            (int(time.time()), user_id)
        )
        cursor.execute(
            "UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?",
            (user_id,)
        )
        conn.commit()
        invalidate_chat_auth_cache(user_id)
        log_chat_security_event(conn, user_id, 'CHAT_LOGOUT', 'Revoked all chat access + refresh tokens')
        resp = make_response(success_response(None, "Logged out of Official Chat"))
        _clear_chat_refresh_cookie(resp)
        return resp
    finally:
        conn.close()


@chat_bp.route('/auth/delete-account', methods=['POST'])
def chat_auth_delete_account():
    """Public website account deletion (identifier + password).

    Powers the /delete-account page for users who cannot open the app. The
    in-app flow uses DELETE /profile with the signed-in session instead.
    """
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("chat_account_delete_web", client_ip, max_requests=10, window_seconds=900):
        return error_response("Too many deletion attempts. Please try again later.", 429)

    data = json_dict_body(request)
    identifier = (data.get('identifier') or '').strip()
    password = str(data.get('password') or '')
    if not identifier or not password:
        return error_response("Enter your username/email/mobile number and password.", 400)
    if str(data.get('confirm') or '').strip().upper() != 'DELETE':
        return error_response("Type DELETE to confirm account deletion.", 400)

    parsed = _parse_chat_login_identifier(identifier)
    generic_error = "Invalid account details or password."

    conn = get_db()
    try:
        cursor = conn.cursor()
        if parsed['kind'] == 'email':
            row = chat_email.password_user(cursor, parsed['value'])
        elif parsed['kind'] == 'phone':
            cursor.execute(
                "SELECT id, email, phone, username, role, password_hash FROM chat_users WHERE phone = ? LIMIT 1",
                (parsed['value'],),
            )
            row = cursor.fetchone()
        else:
            cursor.execute(
                "SELECT id, email, phone, username, role, password_hash FROM chat_users WHERE LOWER(username) = ? LIMIT 1",
                (parsed['value'],),
            )
            row = cursor.fetchone()

        if not row or (row['role'] or '') == 'team_system' or not row['password_hash']:
            # Constant-cost verification prevents account enumeration.
            check_password_hash(_DUMMY_PASSWORD_HASH, password)
            _record_failed_login_attempt(parsed['acct_key'])
            return error_response(generic_error, 401)

        user_row = dict(row)
        if not _verify_chat_account_deletion_password(user_row, password):
            _record_failed_login_attempt(parsed['acct_key'])
            return error_response(generic_error, 401)

        removed_uploads = []
        delete_chat_account_data(cursor, user_row['id'], removed_uploads=removed_uploads)
        log_chat_security_event(
            conn,
            None,
            'CHAT_ACCOUNT_DELETED',
            f"Chat account #{user_row['id']} self-deleted from the website",
            commit=False,
        )
        conn.commit()
        clear_deleted_upload_cache(removed_uploads)
        invalidate_chat_auth_cache(user_row['id'])
        return success_response(None, "Your account and associated data have been deleted.")
    finally:
        conn.close()


@chat_bp.route('/keys', methods=['POST'])
@chat_token_required
def publish_chat_public_key():
    """Store this device's ECDH public key (SPKI base64) for true E2EE.

    Only public key material is accepted - the private key never leaves the
    browser, so the server can neither derive room keys nor read DM plaintext.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("key_publish", f"user_{my_id}", max_requests=10, window_seconds=300):
        return error_response("Too many key updates. Please try again later.", 429)

    data = json_dict_body(request)
    public_key = (data.get('public_key') or '').strip()
    if not public_key or len(public_key) > 400:
        return error_response("Invalid public key", 400)

    try:
        spki = base64.b64decode(public_key, validate=True)
    except Exception:
        return error_response("Invalid public key", 400)

    # P-256 SPKI DER is exactly 91 bytes and starts with the EC public-key
    # header. Anything else is not a key we can do ECDH with.
    ec_p256_spki_prefix = bytes.fromhex('3059301306072a8648ce3d020106082a8648ce3d030107034200')
    if len(spki) != 91 or not spki.startswith(ec_p256_spki_prefix):
        return error_response("Invalid public key", 400)

    identity_backup = (data.get('identity_backup') or '').strip()
    if identity_backup and len(identity_backup) > 4000:
        return error_response("Invalid identity backup", 400)

    # Optional proof verifier for PIN-unlock lockout clearing: HMAC over the
    # PIN-derived backup key, computed client-side at backup save time. When
    # a new backup is stored without a verifier, any stale verifier is
    # cleared so a later claim can never match the old PIN's verifier.
    backup_verifier = (data.get('identity_backup_verifier') or '').strip().lower()
    if backup_verifier and not re.fullmatch(r'[0-9a-f]{64}', backup_verifier):
        return error_response("Invalid identity backup verifier", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if identity_backup:
            cursor.execute(
                "UPDATE chat_users SET public_key = ?, identity_backup = ?, identity_backup_verifier = ? WHERE id = ?",
                (public_key, identity_backup, backup_verifier or None, my_id)
            )
        else:
            cursor.execute("UPDATE chat_users SET public_key = ? WHERE id = ?", (public_key, my_id))
        conn.commit()
        return success_response({'public_key': public_key}, "Encryption key published")
    finally:
        conn.close()


@chat_bp.route('/realtime-token', methods=['GET'])
@chat_token_required
def get_chat_realtime_token():
    """Issue a short-lived Supabase Realtime JWT for private channels.

    The token only allows this chat user's personal topic plus the room topics
    they participate in. Requires SUPABASE_JWT_SECRET; without it the endpoint
    reports 503 and the frontend keeps using the legacy public channels.
    """
    jwt_secret = (os.environ.get('SUPABASE_JWT_SECRET') or '').strip()
    if not jwt_secret:
        return error_response('Realtime authorization is not configured', 503)

    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id FROM official_chat_rooms WHERE user_id = ? OR user_two_id = ?
               UNION
               SELECT room_id FROM official_chat_group_members WHERE user_id = ?
               ORDER BY 1 DESC LIMIT 100""",
            (my_id, my_id, my_id)
        )
        topics = [f"chat_room_{row[0]}" for row in cursor.fetchall()]
    finally:
        conn.close()

    topics.append(f"chat_user_{my_id}")
    now = int(time.time())
    expires_in = 3600
    token = jwt.encode({
        'aud': 'authenticated',
        'iat': now,
        'exp': now + expires_in,
        'sub': str(my_id),
        'role': 'authenticated',
        'chat_user_id': my_id,
        'allowed_topics': topics
    }, jwt_secret, algorithm='HS256')
    return success_response({
        'token': token,
        'expires_in': expires_in,
        'topics': topics
    }, 'Realtime token issued')


def _get_backup_lockout_remaining(cursor, user_id, now_ts=None):
    now = int(now_ts if now_ts is not None else time.time())
    row = cursor.execute(
        "SELECT window_start, count FROM chat_rate_limits WHERE key = ?",
        (f"key_backup_lock:user_{user_id}",),
    ).fetchone()
    if not row:
        return 0, 0
    locked_until = int(row['window_start'] or 0) + int(row['count'] or 0)
    if locked_until > now:
        return locked_until - now, locked_until
    return 0, 0


@chat_bp.route('/keys/backup', methods=['GET'])
@chat_token_required
def get_chat_identity_backup():
    """Retrieve the device-synced identity keypair for cross-device consistency."""
    my_id = request.chat_user['user_id']
    client_ip = get_client_ip_address()
    if not check_chat_rate_limits([
        ("key_backup", f"user_{my_id}", 20, 300),
        ("key_backup_ip", f"ip_{client_ip}", 30, 300),
    ]):
        return error_response("Too many key backup requests. Please try again later.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        retry_after, locked_until = _get_backup_lockout_remaining(cursor, my_id)
        if retry_after > 0:
            resp = make_response(error_response(
                f"Recovery PIN temporarily locked after repeated failures. Try again in {retry_after}s.",
                429,
            ))
            resp.headers['Retry-After'] = str(retry_after)
            return resp
        cursor.execute("SELECT public_key, identity_backup FROM chat_users WHERE id = ?", (my_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("User not found", 404)
        return success_response({
            'public_key': row['public_key'],
            'identity_backup': row['identity_backup'] if 'identity_backup' in row.keys() else None
        }, "Identity backup retrieved")
    finally:
        conn.close()


@chat_bp.route('/keys/backup/attempt', methods=['POST'])
@chat_token_required
def record_chat_backup_attempt():
    """Server-enforced brute-force lockout for Recovery PIN unlock attempts."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    status_val = str(data.get('status') or '').strip().lower()
    if status_val not in ('failed', 'succeeded'):
        return error_response("Invalid attempt status", 400)

    now_ts = int(time.time())
    fail_key = f"key_backup_fail:user_{my_id}"
    lock_key = f"key_backup_lock:user_{my_id}"
    conn = get_db()
    try:
        cursor = conn.cursor()
        if status_val == 'succeeded':
            # A client claim of success must NEVER clear the lockout by
            # itself — otherwise anyone with a session token can reset the
            # counter after every guess and brute-force online forever.
            # Clearing requires proof: the HMAC verifier computed client-side
            # from the PIN-derived backup key (stored at backup-save time).
            # Legacy accounts without a stored verifier simply let the
            # lockout expire by time. Either way the response shape is
            # unchanged; the web client fire-and-forgets this call.
            provided = (data.get('verifier') or '').strip().lower()
            verifier_row = cursor.execute(
                "SELECT identity_backup_verifier FROM chat_users WHERE id = ?", (my_id,)
            ).fetchone()
            stored_verifier = ''
            if verifier_row:
                try:
                    stored_verifier = str(verifier_row['identity_backup_verifier'] or '').strip().lower()
                except Exception:
                    stored_verifier = ''
            if stored_verifier and provided and secrets.compare_digest(provided, stored_verifier):
                cursor.execute("DELETE FROM chat_rate_limits WHERE key IN (?, ?)", (fail_key, lock_key))
                conn.commit()
                return success_response({'attempts': 0, 'retry_after': 0, 'locked_until': 0}, "Backup unlocked")
            retry_after_now, locked_until_now = _get_backup_lockout_remaining(cursor, my_id)
            fail_row = cursor.execute(
                "SELECT count FROM chat_rate_limits WHERE key = ?", (fail_key,)
            ).fetchone()
            current_attempts = int(fail_row['count']) if fail_row else 0
            return success_response(
                {'attempts': current_attempts, 'retry_after': retry_after_now, 'locked_until': locked_until_now},
                "Attempt recorded",
            )

        rows = cursor.execute(_CHAT_RATE_UPSERT, (fail_key, now_ts, 1800, 1800)).fetchall()
        attempts = int(rows[0]['count']) if rows else 1
        cooldown_s = 0
        if attempts >= 8:
            cooldown_s = 900
        elif attempts >= 5:
            cooldown_s = 300
        elif attempts >= 4:
            cooldown_s = 120
        elif attempts >= 3:
            cooldown_s = 30

        locked_until = 0
        if cooldown_s > 0:
            locked_until = now_ts + cooldown_s
            cursor.execute(
                """INSERT INTO chat_rate_limits (key, window_start, count) VALUES (?, ?, ?)
                   ON CONFLICT(key) DO UPDATE SET window_start = excluded.window_start, count = excluded.count""",
                (lock_key, now_ts, cooldown_s),
            )
        conn.commit()
        if cooldown_s > 0:
            return jsonify({
                'success': False,
                'message': f"Incorrect PIN. Too many attempts — try again in {cooldown_s}s.",
                'data': {
                    'attempts': attempts,
                    'retry_after': cooldown_s,
                    'locked_until': locked_until,
                },
            }), 429
        return success_response({'attempts': attempts, 'retry_after': 0, 'locked_until': 0}, "Attempt recorded")
    finally:
        conn.close()


@chat_bp.route('/push/public-key', methods=['GET'])
def chat_push_public_key():
    """VAPID public key used to create Web Push subscriptions.

    Public by design (it is the browser's subscribe key); `enabled` tells the
    app whether the server has a usable VAPID private key at all, and
    `native_enabled` whether native (FCM) device pushes can be delivered from
    this deployment. Without FCM credentials the Android app must not claim
    notifications are active: nothing would ever arrive while it is closed.
    """
    from notifications.notification_service import (
        get_chat_fcm_project_id,
        get_chat_vapid_public_key,
        is_chat_fcm_configured,
        is_chat_vapid_enabled,
    )
    key = get_chat_vapid_public_key()
    return success_response({
        'public_key': key,
        'enabled': bool(key and is_chat_vapid_enabled()),
        'native_enabled': bool(is_chat_fcm_configured()),
        # Public Firebase project ids are safe to expose; a mismatch with the
        # APK's google-services.json project makes every device push fail.
        'native_project': get_chat_fcm_project_id(),
    }, "Chat push configuration")


@chat_bp.route('/push/subscribe', methods=['POST'])
@chat_token_required
def chat_push_subscribe():
    """Store this browser's push subscription for the signed-in chat identity."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("push_subscribe", f"user_{my_id}", max_requests=20, window_seconds=300):
        return error_response("Too many push updates. Please try again later.", 429)

    data = json_dict_body(request)
    endpoint = str(data.get('endpoint') or '').strip()
    keys = data.get('keys') or {}
    p256dh = str(keys.get('p256dh') or '').strip()
    auth = str(keys.get('auth') or '').strip()
    device_model = str(data.get('device_model') or '').strip()[:120] or None

    if not endpoint.startswith('https://') or len(endpoint) > 1000:
        return error_response("Invalid push endpoint", 400)
    if not p256dh or len(p256dh) > 300 or not auth or len(auth) > 300:
        return error_response("Invalid push keys", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # An endpoint belongs to exactly one chat account. Re-subscribing the
        # same browser after switching accounts moves it instead of leaking the
        # previous account's pushes.
        cursor.execute(
            """INSERT INTO chat_push_subscriptions (chat_user_id, endpoint, p256dh, auth, device_model)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(endpoint) DO UPDATE SET
                 chat_user_id = excluded.chat_user_id,
                 p256dh = excluded.p256dh,
                 auth = excluded.auth,
                 device_model = excluded.device_model,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, endpoint, p256dh, auth, device_model)
        )
        # Keep at most 10 browsers per account (oldest drop off).
        cursor.execute(
            """DELETE FROM chat_push_subscriptions
               WHERE chat_user_id = ? AND id NOT IN (
                 SELECT id FROM chat_push_subscriptions
                 WHERE chat_user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 10
               )""",
            (my_id, my_id)
        )
        conn.commit()
        return success_response({'subscribed': True}, "Push notifications enabled")
    finally:
        conn.close()


@chat_bp.route('/push/subscribe', methods=['DELETE'])
@chat_token_required
def chat_push_unsubscribe():
    """Remove this browser's push subscription (only for the caller)."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    endpoint = str(data.get('endpoint') or '').strip()
    if not endpoint:
        return error_response("Push endpoint required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM chat_push_subscriptions WHERE endpoint = ? AND chat_user_id = ?",
            (endpoint, my_id)
        )
        conn.commit()
        return success_response({'subscribed': False}, "Push notifications disabled")
    finally:
        conn.close()


@chat_bp.route('/push/device', methods=['POST'])
@chat_token_required
def chat_push_device_register():
    """Store this Android/iOS device's FCM token for the chat identity."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("chat_push_device", f"user_{my_id}", max_requests=20, window_seconds=300):
        return error_response("Too many push updates. Please try again later.", 429)

    data = json_dict_body(request)
    token = str(data.get('token') or '').strip()
    device_type = str(data.get('device_type') or 'android').strip().lower()[:20]
    device_model = str(data.get('device_model') or '').strip()[:120] or None
    supports_rich_chat_push = 1 if data.get('supports_rich_chat_push') else 0

    if not token or len(token) > 4096:
        return error_response("Invalid device token", 400)
    if device_type not in ('android', 'ios'):
        return error_response("Unsupported device type", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # A token belongs to exactly one chat account. Re-registering after an
        # account switch moves it instead of leaking the old account's pushes.
        cursor.execute(
            """INSERT INTO chat_push_tokens (chat_user_id, fcm_token, device_type, device_model, supports_rich_chat_push)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(fcm_token) DO UPDATE SET
                 chat_user_id = excluded.chat_user_id,
                 device_type = excluded.device_type,
                 device_model = excluded.device_model,
                 supports_rich_chat_push = excluded.supports_rich_chat_push,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, token, device_type, device_model, supports_rich_chat_push)
        )
        # Keep at most 10 devices per account.
        cursor.execute(
            """DELETE FROM chat_push_tokens
               WHERE chat_user_id = ? AND id NOT IN (
                 SELECT id FROM chat_push_tokens
                 WHERE chat_user_id = ? ORDER BY updated_at DESC, id DESC LIMIT 10
               )""",
            (my_id, my_id)
        )
        conn.commit()
        return success_response({'registered': True}, "Device push enabled")
    finally:
        conn.close()


@chat_bp.route('/push/device', methods=['DELETE'])
@chat_token_required
def chat_push_device_unregister():
    """Remove only the caller's device token."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    token = str(data.get('token') or '').strip()
    if not token:
        return error_response("Device token required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "DELETE FROM chat_push_tokens WHERE fcm_token = ? AND chat_user_id = ?",
            (token, my_id)
        )
        conn.commit()
        return success_response({'registered': False}, "Device push disabled")
    finally:
        conn.close()


def _notify_contacts_user_joined(conn, new_user):
    """Notify users who already saved this mobile number in their synced phonebook."""
    try:
        new_id = int(new_user.get('id') or 0)
        new_phone = normalize_chat_phone(new_user.get('phone'))
        if not new_id or not new_phone:
            return []
        username = new_user.get('username') or f"user_{new_id}"
        cursor = conn.cursor()
        cursor.execute(
            """SELECT c.user_id AS owner_id, c.contact_name
               FROM chat_user_contacts c
               JOIN chat_users u ON u.id = c.user_id
               WHERE c.contact_phone = ? AND c.user_id != ? AND u.is_active = 1""",
            (new_phone, new_id),
        )
        matches = cursor.fetchall()
        notified = []
        for row in matches:
            owner_id = row['owner_id']
            if chat_block_exists(cursor, owner_id, new_id):
                continue
            cursor.execute(
                "SELECT 1 FROM chat_contact_suggestion_alerts WHERE user_id = ? AND suggested_user_id = ? LIMIT 1",
                (owner_id, new_id),
            )
            if cursor.fetchone():
                continue
            cursor.execute(
                "INSERT OR IGNORE INTO chat_contact_suggestion_alerts (user_id, suggested_user_id) VALUES (?, ?)",
                (owner_id, new_id),
            )
            label = (row['contact_name'] or new_user.get('name') or f"@{username}").strip()
            msg = f"{label} (@{username}) is now on JDLX Chat! Tap to connect."
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, title, message)
                   VALUES (?, 'Contact on JDLX Chat', ?)""",
                (owner_id, msg[:500]),
            )
            notified.append((owner_id, msg))
        return notified
    except Exception as exc:
        logger.warning("Contact-joined notification skipped: %s", exc)
        return []


def _emit_contact_joined_events(new_user_id, notified):
    if not notified:
        return
    try:
        _notify_user_social_event(*(owner_id for owner_id, _ in notified))
        broadcast_supabase_chat_event([
            (f"chat_user_{owner_id}", "friend_event", {'from_user_id': new_user_id, 'action': 'contact_joined'})
            for owner_id, _ in notified
        ])
        for owner_id, msg in notified:
            _dispatch_chat_pushes(
                [owner_id],
                "Contact on JDLX Chat",
                msg,
                "/chat?open=suggestions",
                tag=f"contact-joined-{new_user_id}",
            )
    except Exception as exc:
        logger.warning("Contact-joined realtime/push skipped: %s", exc)


@chat_bp.route('/auth/login-mobile', methods=['POST'])
def chat_login_mobile():
    """Register a NEW chat identity into the `chat_users` table.

    Registration only - an existing phone/email/username is rejected instead of
    being updated (upserting here let anyone who knew a mobile number overwrite
    that account's password and receive a token without any password check).
    Existing accounts sign in through /auth/login with their password.

    Fully independent from the storefront `users` table: registering in Chat
    (even with the same phone/email used in the store) NEVER creates, matches,
    or updates a storefront account.
    """
    # Security: IP Rate Limiting (max 10 attempts per 5 minutes per IP)
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("mobile_login", client_ip, max_requests=10, window_seconds=300):
        return error_response("Too many login attempts. Please wait 5 minutes before trying again.", 429)
    if not _registration_enabled():
        return _registration_closed_response()

    data = json_dict_body(request)
    full_name = (data.get('full_name') or data.get('name') or '').strip()
    raw_username = (data.get('username') or '').strip().lstrip('@').lower().strip()
    phone = (data.get('phone') or '').strip()
    email = chat_email.clean_address(data.get('email'))
    password = data.get('password')

    date_of_birth, dob_err = _submitted_chat_dob(data)
    if dob_err:
        return error_response(dob_err, 400)
    chat_user = create_chat_identity(
        full_name=full_name,
        username=raw_username,
        phone=phone,
        email=email,
        password=password,
        date_of_birth=date_of_birth,
    )
    if isinstance(chat_user, tuple):  # (error_response, status)
        return chat_user

    conn = get_db()
    try:
        cursor = conn.cursor()
        chat_token, refresh_token = issue_chat_token(
            chat_user['id'],
            chat_user['email'],
            chat_user.get('name'),
            chat_user.get('username'),
            chat_user.get('role', 'customer'),
            cursor=cursor,
        )
        room = get_or_create_chat_room(conn, chat_user['id'], chat_user.get('name', 'Customer'), chat_user.get('username'))
        log_chat_security_event(conn, chat_user['id'], 'CHAT_REGISTER', f"Chat registration as @{chat_user.get('username')}")
        notified = _notify_contacts_user_joined(conn, chat_user)
        conn.commit()
        invalidate_chat_auth_cache(chat_user['id'])
        _emit_contact_joined_events(chat_user['id'], notified)

        return _build_auth_session_response(
            chat_token=chat_token,
            refresh_token=refresh_token,
            user=chat_user,
            room=room,
            message="Official Chat login successful",
        )
    finally:
        conn.close()


@chat_bp.route('/auth/check-username', methods=['GET'])
def chat_auth_check_username():
    """Real-time availability check for chat handle.
    Enforces no email domains/addresses, alphanumeric + underscores, and uniqueness in chat_users.
    """
    # This endpoint is unauthenticated by design (it runs while signing up), so
    # it is an enumeration oracle unless throttled: cap lookups per IP so the
    # handle space cannot be bulk-scraped.
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("username_check", client_ip, max_requests=20, window_seconds=60):
        return error_response("Too many username checks. Please wait a minute and try again.", 429)

    raw = request.args.get('username', '').strip()
    clean_u, err = clean_and_validate_chat_username(raw)
    if err:
        resp = jsonify({
            'success': False,
            'available': False,
            'sanitized': clean_u or '',
            'message': err
        })
        resp.headers['Cache-Control'] = 'no-store'
        return resp, 200

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? LIMIT 1", (clean_u,))
        taken = cursor.fetchone()
        resp = jsonify({
            'success': True,
            'available': not bool(taken),
            'sanitized': clean_u,
            'message': (
                f"@{clean_u} is already taken. Please choose another username."
                if taken else f"@{clean_u} is available!"
            )
        })
        resp.headers['Cache-Control'] = 'no-store'
        return resp, 200
    finally:
        conn.close()


@chat_bp.route('/auth/register', methods=['POST'])
@chat_email.conflict_response
def chat_auth_register():
    """Register a new Official Chat user with full name, unique handle, mobile, and password."""
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("register", client_ip, max_requests=10, window_seconds=300):
        return error_response("Too many registration attempts. Please wait a few minutes before trying again.", 429)
    if not _registration_enabled():
        return _registration_closed_response()

    data = json_dict_body(request)
    full_name = (data.get('full_name') or data.get('name') or '').strip()
    raw_username = (data.get('username') or '').strip()
    phone = (data.get('phone') or '').strip()
    password = data.get('password') or ''
    email = chat_email.clean_address(data.get('email'))
    gender = (data.get('gender') or '').strip().lower()

    if not full_name or len(full_name) < 2:
        return error_response("Please enter your full name (at least 2 characters).", 400)

    clean_u, u_err = clean_and_validate_chat_username(raw_username)
    if u_err:
        return error_response(u_err, 400)

    # Email is optional if already captured elsewhere on legacy flows, while
    # a 10-digit mobile number is mandatory on new registrations so friends
    # can discover each other via contacts.
    if email == 'team@jdlxchat.in':
        return error_response("This email is reserved for JDLX Chat Team.", 400)
    if email and not is_valid_chat_email(email):
        return error_response("Please enter a valid email address.", 400)

    cleaned_phone = normalize_chat_phone(phone)
    if not cleaned_phone:
        return error_response("Please enter a valid 10-digit mobile number.", 400)

    pw_policy_err = chat_password_policy_error(password)
    if pw_policy_err:
        return error_response(pw_policy_err, 400)

    if gender and gender not in CHAT_GENDERS:
        return error_response("Please select a valid gender.", 400)

    date_of_birth, dob_err = _submitted_chat_dob(data)
    if dob_err:
        return error_response(dob_err, 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # 1. Uniqueness check for username
        cursor.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? LIMIT 1", (clean_u,))
        if cursor.fetchone():
            return error_response(f"Username '@{clean_u}' is already taken. Please choose another username.", 409)

        # 2. Check if mobile number already registered
        cursor.execute("SELECT id FROM chat_users WHERE phone = ? LIMIT 1", (cleaned_phone,))
        if cursor.fetchone():
            # Never echo the existing account's @handle here: that turned a
            # duplicate-phone error into an unauthenticated phone -> handle
            # lookup (username enumeration + account disclosure).
            return error_response(
                "An Official Chat account already exists with this mobile number. "
                "Please sign in with your password.",
                409
            )

        # 3. Check email if provided
        if chat_email.taken(cursor, email):
            return error_response(chat_email.CONFLICT, 409)

        pw_hash = generate_password_hash(password)
        cursor.execute(
            """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, date_of_birth, role)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'customer')""",
            (full_name, clean_u, cleaned_phone, email or None, pw_hash, gender or None, date_of_birth)
        )
        new_id = cursor.lastrowid
        cursor.execute("SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active FROM chat_users WHERE id = ?", (new_id,))
        chat_user = dict(cursor.fetchone())

        chat_token, refresh_token = issue_chat_token(
            chat_user['id'],
            chat_user['email'],
            chat_user.get('name'),
            chat_user.get('username'),
            chat_user.get('role', 'customer'),
            cursor=cursor,
        )
        room = get_or_create_chat_room(conn, chat_user['id'], chat_user.get('name', 'Customer'), chat_user.get('username'))
        log_chat_security_event(conn, chat_user['id'], 'CHAT_REGISTER', f"Registered as @{chat_user.get('username')}")
        notified = _notify_contacts_user_joined(conn, chat_user)
        conn.commit()
        invalidate_chat_auth_cache(chat_user['id'])
        _emit_contact_joined_events(chat_user['id'], notified)

        return _build_auth_session_response(
            chat_token=chat_token,
            refresh_token=refresh_token,
            user=chat_user,
            room=room,
            message="Account created successfully",
            code=201,
        )
    finally:
        conn.close()


def _is_google_avatar_url(url):
    if not url or not isinstance(url, str):
        return False
    try:
        host = (urlparse(url.strip()).hostname or "").lower()
    except Exception:
        return False
    return host == "googleusercontent.com" or host.endswith(".googleusercontent.com")


def refresh_google_profile_image(cursor, user_id, previous_image, picture):
    existing = (previous_image or '').strip()
    if picture and picture != existing and (not existing or _is_google_avatar_url(existing)):
        cursor.execute(
            "UPDATE chat_users SET profile_image = ? WHERE id = ? AND profile_image IS ?",
            (picture, user_id, previous_image),
        )


@chat_bp.route('/auth/google/complete', methods=['POST'])
@chat_email.conflict_response
def chat_google_complete_signup():
    """Finish a Google sign-up by collecting the details Chat needs.

    Google only proves the email. A brand-new Google user is never inserted
    until they choose a username, password, gender and 10-digit mobile number -
    otherwise the account could not sign in again without Google and would be
    undiscoverable by friends.
    """
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("google_complete", client_ip, max_requests=10, window_seconds=300):
        return error_response("Too many attempts. Please wait a few minutes and try again.", 429)

    data = json_dict_body(request)
    ticket = (data.get('ticket') or '').strip()
    if not ticket:
        return error_response("Google sign-up session missing. Please sign in with Google again.", 400)

    try:
        payload = jwt.decode(ticket, get_secret_key(), algorithms=["HS256"])
    except jwt.ExpiredSignatureError:
        return error_response("Google sign-up session expired. Please sign in with Google again.", 401)
    except Exception:
        return error_response("Invalid Google sign-up session. Please sign in with Google again.", 401)

    if payload.get('type') != 'official_chat_google_signup':
        return error_response("Invalid Google sign-up session.", 401)

    google_sub = (payload.get('google_sub') or '').strip()
    email = chat_email.clean_address(payload.get('email'))
    picture = (payload.get('picture') or '').strip() or None
    existing_user_id = payload.get('existing_user_id')
    # An existing account linking Google is a sign-in, not a registration.
    if not existing_user_id and not _registration_enabled():
        return _registration_closed_response()
    if email == 'team@jdlxchat.in':
        return error_response("This email is reserved for JDLX Chat Team.", 403)
    if not google_sub or not is_valid_chat_email(email):
        return error_response("Google account details are incomplete. Please sign in with Google again.", 400)

    full_name = (data.get('full_name') or payload.get('name') or '').strip()
    raw_username = (data.get('username') or '').strip()
    phone = (data.get('phone') or '').strip()
    gender = (data.get('gender') or '').strip().lower()
    password = data.get('password') or ''

    if not full_name or len(full_name) < 2:
        return error_response("Please enter your full name (at least 2 characters).", 400)
    clean_u, u_err = clean_and_validate_chat_username(raw_username)
    if u_err:
        return error_response(u_err, 400)
    if gender not in CHAT_GENDERS:
        return error_response("Please select your gender.", 400)
    date_of_birth, dob_err = _submitted_chat_dob(data)
    if dob_err:
        return error_response(dob_err, 400)
    pw_policy_err = chat_password_policy_error(password)
    if pw_policy_err:
        return error_response(pw_policy_err, 400)

    cleaned_phone = normalize_chat_phone(phone)
    if not cleaned_phone:
        return error_response("Please enter a valid 10-digit mobile number.", 400)

    pw_hash = generate_password_hash(password)
    conn = get_db()
    try:
        cursor = conn.cursor()

        target_id = None
        if existing_user_id:
            cursor.execute("SELECT id, google_sub, email, profile_image, is_active, role FROM chat_users WHERE id = ?", (existing_user_id,))
            existing = cursor.fetchone()
            if not existing:
                return error_response("Account no longer exists. Please sign in with Google again.", 404)
            if not existing['is_active'] or existing['role'] == 'team_system':
                return error_response("This chat account is inactive. Please contact support.", 403)
            if existing['google_sub'] and existing['google_sub'] != google_sub:
                return error_response("This account is linked to a different Google account.", 403)
            if existing['email'] and existing['email'].strip().lower() != email:
                return error_response("This account email does not match the Google account.", 403)
            target_id = existing['id']

        if chat_email.taken(cursor, email, excluding=target_id):
            return error_response(chat_email.CONFLICT, 409)
        cursor.execute("SELECT id FROM chat_users WHERE google_sub = ? AND id IS NOT ? LIMIT 1",
                       (google_sub, target_id))
        if cursor.fetchone():
            return error_response("This Google account is already registered. Please sign in.", 409)

        cursor.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? LIMIT 1", (clean_u,))
        taken = cursor.fetchone()
        if taken and taken['id'] != target_id:
            return error_response(f"Username '@{clean_u}' is already taken. Please choose another username.", 409)

        cursor.execute("SELECT id FROM chat_users WHERE phone = ? LIMIT 1", (cleaned_phone,))
        phone_row = cursor.fetchone()
        if phone_row and phone_row['id'] != target_id:
            return error_response("This mobile number is already linked to another chat account.", 409)

        if target_id:
            cursor.execute(
                """UPDATE chat_users
                   SET name = ?, username = ?, phone = ?, gender = ?,
                       date_of_birth = COALESCE(?, date_of_birth), password_hash = ?,
                       google_sub = ?, email = ?
                   WHERE id = ? AND is_active = 1 AND role IS NOT 'team_system'
                     AND google_sub IS ? AND email IS ?
                   RETURNING id""",
                (full_name, clean_u, cleaned_phone, gender, date_of_birth, pw_hash,
                 google_sub, email, target_id, existing['google_sub'], existing['email'])
            )
            if not cursor.fetchall():
                return error_response("Account details changed. Please sign in again.", 409)
            refresh_google_profile_image(cursor, target_id, existing['profile_image'], picture)
        else:
            cursor.execute(
                """INSERT INTO chat_users (google_sub, email, phone, name, username, password_hash, gender, date_of_birth, profile_image, role)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'customer')""",
                (google_sub, email, cleaned_phone, full_name, clean_u, pw_hash, gender, date_of_birth, picture)
            )
            target_id = cursor.lastrowid

        cursor.execute(
            "SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active FROM chat_users WHERE id = ?",
            (target_id,)
        )
        chat_user = dict(cursor.fetchone())

        chat_token, refresh_token = issue_chat_token(
            chat_user['id'],
            chat_user['email'],
            chat_user.get('name'),
            chat_user.get('username'),
            chat_user.get('role', 'customer'),
            cursor=cursor,
        )
        room = get_or_create_chat_room(conn, chat_user['id'], chat_user.get('name', 'Customer'), chat_user.get('username'))
        log_chat_security_event(
            conn, chat_user['id'], 'GOOGLE_SIGNUP_COMPLETE',
            f"Google sign-up completed as @{chat_user.get('username')}"
        )
        notified = _notify_contacts_user_joined(conn, chat_user)
        conn.commit()
        invalidate_chat_auth_cache(chat_user['id'])
        _emit_contact_joined_events(chat_user['id'], notified)

        status = 200 if existing_user_id else 201
        return _build_auth_session_response(
            chat_token=chat_token,
            refresh_token=refresh_token,
            user=chat_user,
            room=room,
            message="Account ready",
            code=status,
        )
    finally:
        conn.close()


@chat_bp.route('/auth/login', methods=['POST'])
@db_retry_on_transient
def chat_auth_login():
    """Login with username, email or mobile number + Password."""
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("chat_login", client_ip, max_requests=15, window_seconds=300):
        return error_response("Too many login attempts. Please wait 5 minutes before trying again.", 429)

    data = json_dict_body(request)
    identifier = (data.get('identifier') or data.get('username') or data.get('phone') or '').strip()
    password = data.get('password') or ''

    if not identifier:
        return error_response("Please enter your username, email or mobile number.", 400)
    if not password:
        return error_response("Please enter your password.", 400)

    parsed = _parse_chat_login_identifier(identifier)
    acct_key = parsed['acct_key']

    if _is_login_account_locked(acct_key):
        return error_response(
            "Too many failed login attempts for this account. Please wait 15 minutes before trying again.",
            429,
        )

    generic_invalid_msg = "Invalid username, mobile number, or password."

    conn = get_db()
    try:
        cursor = conn.cursor()
        user_row = None
        if parsed['kind'] == 'email':
            user_row = chat_email.password_user(cursor, parsed['value'])
        elif parsed['kind'] == 'phone':
            cursor.execute(
                "SELECT id, google_sub, email, phone, name, username, password_hash, profile_image, gender, date_of_birth, role, is_active FROM chat_users WHERE phone = ? LIMIT 1",
                (parsed['value'],)
            )
            user_row = cursor.fetchone()
        else:
            cursor.execute(
                "SELECT id, google_sub, email, phone, name, username, password_hash, profile_image, gender, date_of_birth, role, is_active FROM chat_users WHERE LOWER(username) = ? LIMIT 1",
                (parsed['value'],)
            )
            user_row = cursor.fetchone()

        if not user_row or user_row['role'] == 'team_system' or not dict(user_row).get('password_hash'):
            # Constant-cost verification prevents timing-based account enumeration.
            check_password_hash(_DUMMY_PASSWORD_HASH, password)
            _record_failed_login_attempt(acct_key)
            return error_response(generic_invalid_msg, 401)

        user_data = dict(user_row)
        stored_pw_hash = user_data.get('password_hash')
        try:
            pw_matches = check_password_hash(stored_pw_hash, password)
        except ValueError:
            pw_matches = False
        if not pw_matches:
            _record_failed_login_attempt(acct_key)
            return error_response(generic_invalid_msg, 401)

        if not user_data.get('is_active', 1):
            return error_response("This chat account is inactive. Please contact support.", 403)

        # Remove password_hash from response payload
        user_data.pop('password_hash', None)
        _clear_failed_login_attempts(acct_key, conn)

        chat_token, refresh_token = issue_chat_token(
            user_data['id'],
            user_data['email'],
            user_data.get('name'),
            user_data.get('username'),
            user_data.get('role', 'customer'),
            cursor=cursor,
        )
        room = get_or_create_chat_room(conn, user_data['id'], user_data.get('name', 'Customer'), user_data.get('username'))
        log_chat_security_event(
            conn,
            user_data['id'],
            'CHAT_LOGIN',
            f"Chat password login as @{user_data.get('username')}",
            commit=False,
        )
        conn.commit()

        return _build_auth_session_response(
            chat_token=chat_token,
            refresh_token=refresh_token,
            user=user_data,
            room=room,
            message="Official Chat login successful",
        )
    finally:
        conn.close()


@chat_bp.route('/auth/change-password', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_change_password():
    """Let an authenticated chat user change their own password.

    Requires current password for verification. New password must satisfy the
    strong-password policy. On success the password hash is updated and
    min_token_iat is bumped to revoke all other active sessions (force
    re-login on every device). The caller's current token remains valid until
    they next use it — after that they must sign in with the new password.
    """
    user_id = request.chat_user['user_id']
    data = json_dict_body(request)
    current_password = data.get('current_password') or data.get('currentPassword') or ''
    new_password = data.get('new_password') or data.get('newPassword') or ''

    if not current_password:
        return error_response("Current password is required.", 400)
    if not new_password:
        return error_response("New password is required.", 400)

    pw_policy_err = chat_password_policy_error(new_password)
    if pw_policy_err:
        return error_response(pw_policy_err, 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, password_hash, is_active, min_token_iat FROM chat_users WHERE id = ?",
            (user_id,),
        )
        user_row = cursor.fetchone()
        if not user_row:
            return error_response("User not found", 404)
        user_data = dict(user_row)

        if not user_data.get('is_active', 1):
            return error_response("This chat account is inactive.", 403)

        stored_hash = user_data.get('password_hash')
        if not stored_hash:
            return error_response("No password set on this account. Use Google login instead.", 400)
        try:
            pw_matches = check_password_hash(stored_hash, current_password)
        except ValueError:
            pw_matches = False
        if not pw_matches:
            return error_response("Current password is incorrect.", 401)

        if check_password_hash(stored_hash, new_password):
            return error_response("New password must be different from your current password.", 400)

        new_hash = generate_password_hash(new_password)
        now_ts = int(time.time())
        cursor.execute(
            "UPDATE chat_users SET password_hash = ?, min_token_iat = ? WHERE id = ?",
            (new_hash, now_ts, user_id),
        )
        # min_token_iat is second-granular, so a refresh token minted in the
        # same second as this change would otherwise survive the comparison.
        # Revoke the rows explicitly so "sign out everywhere" is exact.
        cursor.execute(
            "UPDATE chat_refresh_tokens SET revoked = 1 WHERE user_id = ?",
            (user_id,),
        )
        # Also remove FCM push tokens and Web Push subscriptions so a password change stops pushes on all devices immediately.
        cursor.execute(
            "DELETE FROM chat_push_tokens WHERE chat_user_id = ?",
            (user_id,),
        )
        cursor.execute(
            "DELETE FROM chat_push_subscriptions WHERE chat_user_id = ?",
            (user_id,),
        )
        invalidate_chat_auth_cache(user_id)
        log_chat_security_event(
            conn,
            user_id,
            'CHAT_PASSWORD_CHANGE',
            "User changed their own password; all sessions revoked",
            commit=False,
        )
        conn.commit()

        return success_response(
            {"password_changed": True, "min_token_iat": now_ts},
            "Password changed successfully. Please sign in again on all devices.",
        )
    finally:
        conn.close()


def get_or_create_direct_room(conn, user1_id, user2_id):
    """Finds or creates a 1-to-1 direct peer-to-peer chat room between two users."""
    u_min = min(user1_id, user2_id)
    u_max = max(user1_id, user2_id)
    room_key = f"DM-{u_min}-{u_max}"
    cursor = conn.cursor()
    cursor.execute(
        """SELECT * FROM official_chat_rooms 
           WHERE (user_id = ? AND user_two_id = ?) 
              OR (user_id = ? AND user_two_id = ?) 
              OR room_key = ? 
           LIMIT 1""",
        (u_min, u_max, u_max, u_min, room_key)
    )
    room = cursor.fetchone()
    if room:
        room_dict = dict(room)
        if not room_dict.get('e2e_secret'):
            e2e_secret = secrets.token_hex(32)
            cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_secret, room_dict['id']))
            conn.commit()
            room_dict['e2e_secret'] = e2e_secret
        return room_dict

    # Fetch participants to format title
    cursor.execute("SELECT id, name, username FROM chat_users WHERE id IN (?, ?)", (user1_id, user2_id))
    users = {row['id']: dict(row) for row in cursor.fetchall()}
    u1 = users.get(user1_id, {})
    u2 = users.get(user2_id, {})
    title = f"{u1.get('username') or u1.get('name') or 'User'} & {u2.get('username') or u2.get('name') or 'User'}"
    e2e_secret = secrets.token_hex(32)

    cursor.execute(
        """INSERT INTO official_chat_rooms 
           (user_id, user_two_id, room_key, title, status, room_type, last_message, e2e_secret)
           VALUES (?, ?, ?, ?, 'active', 'direct', 'Chat started', ?)""",
        (u_min, u_max, room_key, title, e2e_secret)
    )
    conn.commit()
    room_id = cursor.lastrowid
    cursor.execute("SELECT * FROM official_chat_rooms WHERE id = ?", (room_id,))
    return dict(cursor.fetchone())


CHAT_MESSAGE_COLUMNS = (
    "id, room_id, user_id, sender_type, sender_name, message, media_url, "
    "message_type, is_read, COALESCE(receipt_hidden, 0) AS receipt_hidden, "
    "created_at, username, reply_to_id, deleted, edited_at, updated_at, archived, "
    "COALESCE(view_once, 0) AS view_once, view_once_consumed_at"
)

CHAT_REACTION_EMOJIS = {'👍', '❤️', '😂', '😮', '😢', '🙏'}


def _sanitize_chat_message(m, viewer_id=None, viewer_hide_receipts=False):
    """Normalises timestamps, enforces Ghost read-receipt rules, and hides deleted ciphertext."""
    if m.get('deleted'):
        m['message'] = ''
        m['media_url'] = None
        m['message_type'] = 'deleted'
    else:
        m.setdefault('view_once', 0)
        m.setdefault('view_once_consumed_at', None)
        if m.get('view_once_consumed_at'):
            # View-once media is burned for everyone once consumed; never
            # hand a fresh signed URL out for it again.
            m['media_url'] = None
        if not m.get('archived') and m.get('sender_type') == 'user':
            m['archive_version'] = _archive_version(m)
        if m.get('media_url'):
            m['media_url'] = refresh_media_url(m['media_url'])
    receipt_hidden = bool(m.pop('receipt_hidden', 0))
    if viewer_id is not None and same_id_check(m.get('user_id'), viewer_id):
        if receipt_hidden or viewer_hide_receipts:
            m['is_read'] = 0
    for key in ('created_at', 'edited_at'):
        if m.get(key):
            m[key] = format_utc_iso(m[key])
    m.setdefault('reactions', [])
    return m


def _record_room_read_progress(cursor, room_id, user_id, max_read_id, now_ts, hide_receipt=False):
    """Advance unread watermark while optionally suppressing peer-visible read receipts."""
    if not max_read_id:
        return
    cursor.execute(
        """INSERT INTO official_chat_read_state
             (room_id, user_id, last_read_id, visible_last_read_id, last_delivered_id, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(room_id, user_id) DO UPDATE SET
             last_read_id = MAX(COALESCE(official_chat_read_state.last_read_id, 0), excluded.last_read_id),
             visible_last_read_id = CASE
               WHEN ? = 1 THEN COALESCE(official_chat_read_state.visible_last_read_id, 0)
               ELSE MAX(COALESCE(official_chat_read_state.visible_last_read_id, 0), excluded.last_read_id)
             END,
             last_delivered_id = MAX(COALESCE(official_chat_read_state.last_delivered_id, 0), excluded.last_read_id),
             updated_at = excluded.updated_at""",
        (
            room_id,
            user_id,
            max_read_id,
            0 if hide_receipt else max_read_id,
            max_read_id,
            now_ts,
            1 if hide_receipt else 0,
        ),
    )


def _record_room_delivery_progress(cursor, room_id, user_id, max_delivered_id, now_ts):
    """Advance persisted delivery watermark without touching read/seen state."""
    if not max_delivered_id:
        return
    cursor.execute(
        """INSERT INTO official_chat_read_state
             (room_id, user_id, last_read_id, visible_last_read_id, last_delivered_id, updated_at)
           VALUES (?, ?, 0, 0, ?, ?)
           ON CONFLICT(room_id, user_id) DO UPDATE SET
             last_delivered_id = MAX(COALESCE(official_chat_read_state.last_delivered_id, 0), excluded.last_delivered_id),
             updated_at = excluded.updated_at""",
        (room_id, user_id, max_delivered_id, now_ts),
    )


_DELIVERY_TOKEN_TTL_S = 7 * 86400


def _sign_delivery_token(room_id, recipient_id, message_id, *, ttl_s=_DELIVERY_TOKEN_TTL_S):
    """Stateless HMAC token scoped strictly to acking delivery of one push message."""
    import hmac as _hmac
    exp = int(time.time()) + max(60, int(ttl_s))
    msg = f"v1|{int(room_id)}|{int(recipient_id)}|{int(message_id)}|{exp}".encode("utf-8")
    sig = _hmac.new(get_secret_key().encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return f"v1.{exp}.{sig}"


def _verify_delivery_token(token, room_id, message_id):
    """Parse and expiry-check a delivery token for `(room_id, message_id)`."""
    if not isinstance(token, str) or not message_id:
        return None
    parts = token.strip().split(".")
    if len(parts) != 3 or parts[0] != "v1":
        return None
    try:
        exp = int(parts[1])
        sig_hex = parts[2]
    except ValueError:
        return None
    if exp < int(time.time()) or len(sig_hex) != 64:
        return None
    return (exp, sig_hex)


def _check_delivery_token_for_user(parsed_tok, room_id, recipient_id, message_id):
    import hmac as _hmac
    if not parsed_tok or not recipient_id or not message_id:
        return False
    exp, sig_hex = parsed_tok
    msg = f"v1|{int(room_id)}|{int(recipient_id)}|{int(message_id)}|{exp}".encode("utf-8")
    expected = _hmac.new(get_secret_key().encode("utf-8"), msg, hashlib.sha256).hexdigest()
    return _hmac.compare_digest(expected, sig_hex)


def _attach_message_reactions(cursor, messages, my_id):
    """Adds aggregated [{emoji, count, mine}] to a list of message dicts."""
    if not messages:
        return
    ids = [m['id'] for m in messages]
    placeholders = ",".join("?" for _ in ids)
    cursor.execute(
        f"""SELECT message_id, emoji, user_id FROM chat_message_reactions
            WHERE message_id IN ({placeholders})""",
        ids
    )
    by_message = {}
    for row in cursor.fetchall():
        per_emoji = by_message.setdefault(row['message_id'], {})
        entry = per_emoji.setdefault(row['emoji'], {'emoji': row['emoji'], 'count': 0, 'mine': False})
        entry['count'] += 1
        if row['user_id'] == my_id:
            entry['mine'] = True
    for m in messages:
        m['reactions'] = list(by_message.get(m['id'], {}).values())


def chat_block_exists(cursor, user_a, user_b):
    """True when either user has blocked the other (blocks stop both sides)."""
    cursor.execute(
        """SELECT 1 FROM chat_blocks
           WHERE (blocker_id = ? AND blocked_id = ?)
              OR (blocker_id = ? AND blocked_id = ?)
           LIMIT 1""",
        (user_a, user_b, user_b, user_a)
    )
    return cursor.fetchone() is not None


def chat_friendship_accepted(cursor, user_a, user_b):
    """True only when an ACCEPTED friend request connects the two users.

    A direct room alone is not consent: rooms can outlive/import stale data,
    so every direct message is re-checked against this.
    """
    cursor.execute(
        """SELECT 1 FROM official_chat_friend_requests
           WHERE ((sender_id = ? AND receiver_id = ?)
               OR (sender_id = ? AND receiver_id = ?))
             AND status = 'accepted'
           LIMIT 1""",
        (user_a, user_b, user_b, user_a)
    )
    return cursor.fetchone() is not None


def _clean_group_title(value):
    """Group names are user text: strip control chars and cap the length."""
    title = re.sub(r'[\u0000-\u001F\u007F-\u009F]', '', str(value or '')).strip()
    return title[:80]


def _clean_group_description(value):
    """Group description is user text: strip control chars and cap the length."""
    description = re.sub(r'[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]', '', str(value or '')).strip()
    return description[:512]


def _coerce_group_setting_bool(value):
    """Accept JSON booleans, numbers and common string spellings."""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return bool(value)
    return str(value or '').strip().lower() in ('1', 'true', 'yes', 'on')


def _parse_group_member_ids(raw_ids, actor_id=None):
    """Normalise a member-id list (dedupe and drop the actor without silently dropping selections)."""
    if not isinstance(raw_ids, list):
        return None
    ids = []
    for raw in raw_ids:
        if isinstance(raw, bool) or (isinstance(raw, float) and not raw.is_integer()):
            return None
        try:
            uid = int(raw)
        except (TypeError, ValueError):
            return None
        if uid > 2**53 - 1:
            return None
        if uid <= 0 or (actor_id is not None and uid == actor_id):
            continue
        if uid not in ids:
            ids.append(uid)
            if len(ids) >= MAX_GROUP_MEMBERS:
                break  # Both callers reject this many additional members.
    return ids


def get_chat_room_for_user(cursor, room_id, user_id):
    """Return (room_dict, allowed).

    Direct rooms keep their existing participant columns. Group rooms are
    authorised ONLY through official_chat_group_members, which also means a
    removed member loses access immediately without touching the room row.
    """
    cursor.execute(
        """SELECT r.* FROM official_chat_rooms r WHERE r.id = ?
           AND (r.user_two_id IS NULL OR NOT EXISTS (
               SELECT 1 FROM chat_users WHERE role = 'team_system' AND id IN (r.user_id, r.user_two_id)))""",
        (room_id,),
    )
    row = cursor.fetchone()
    if not row:
        return None, False
    room = dict(row)
    if room.get('room_type') == 'group':
        if (room.get('status') or 'active') == 'deleted':
            return None, False
        cursor.execute(
            "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, user_id)
        )
        member = cursor.fetchone()
        if member:
            room['group_role'] = member['role'] or 'member'
            return room, True
        return room, False
    if room.get('user_id') == user_id or room.get('user_two_id') == user_id:
        return room, True
    return room, False


def _group_member_rows(cursor, room_id, viewer_id=None):
    cursor.execute(
        """SELECT gm.user_id, gm.role, gm.joined_at, gm.member_tag,
                  u.name, u.username, u.profile_image,
                  CASE WHEN u.last_seen_at >= datetime('now', '-90 seconds')
                       THEN 1 ELSE 0 END AS is_online
           FROM official_chat_group_members gm
           JOIN chat_users u ON u.id = gm.user_id
           WHERE gm.room_id = ?
           ORDER BY CASE WHEN gm.role = 'admin' THEN 0 ELSE 1 END,
                    gm.joined_at ASC, gm.user_id ASC""",
        (room_id,)
    )
    rows = cursor.fetchall()
    uid_list = [r['user_id'] for r in rows] + ([viewer_id] if viewer_id is not None else [])
    ghost_map = get_ghost_settings_map(cursor, uid_list)
    viewer_ghost = ghost_map.get(int(viewer_id), {}) if viewer_id is not None else {}
    members = []
    for row in rows:
        member = dict(row)
        uid = int(member.pop('user_id'))
        member['id'] = uid
        member_ghost = ghost_map.get(uid, {})
        hide_online = bool(viewer_ghost.get('hide_online_status') or member_ghost.get('hide_online_status'))
        member['is_online'] = False if hide_online else bool(member.get('is_online'))
        member['joined_at'] = format_utc_iso(member.get('joined_at'))
        if member.get('profile_image'):
            member['profile_image'] = refresh_media_url(member['profile_image'])
        members.append(member)
    return members


def _group_member_ids(cursor, room_id):
    cursor.execute(
        "SELECT user_id FROM official_chat_group_members WHERE room_id = ? ORDER BY joined_at ASC, user_id ASC",
        (room_id,)
    )
    return [int(row['user_id']) for row in cursor.fetchall()]


def _group_unread_count(cursor, room_id, user_id):
    cursor.execute(
        """SELECT COUNT(*) AS cnt FROM official_chat_messages m
           LEFT JOIN official_chat_read_state rs
             ON rs.room_id = m.room_id AND rs.user_id = ?
           LEFT JOIN official_chat_room_clears c
             ON c.room_id = m.room_id AND c.user_id = ?
           WHERE m.room_id = ? AND m.user_id != ?
             AND COALESCE(m.deleted, 0) = 0
             AND m.id > COALESCE(rs.last_read_id, 0)
             AND m.id > COALESCE(c.cleared_upto_id, 0)
             AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)""",
        (user_id, user_id, room_id, user_id, user_id)
    )
    row = cursor.fetchone()
    return int(row['cnt'] or 0) if row else 0


def _group_min_visible_read_state(cursor, room_id, viewer_id):
    """Return (other_member_count, min_visible_read_id) for viewer's sent group messages."""
    cursor.execute(
        """SELECT COUNT(*) AS other_count,
                  MIN(CASE WHEN rs.visible_last_read_id IS NULL
                           THEN COALESCE(rs.last_read_id, 0)
                           ELSE rs.visible_last_read_id END) AS min_read
           FROM official_chat_group_members gm
           LEFT JOIN official_chat_read_state rs
             ON rs.room_id = gm.room_id AND rs.user_id = gm.user_id
           WHERE gm.room_id = ? AND gm.user_id != ?""",
        (room_id, viewer_id),
    )
    row = cursor.fetchone()
    other_count = int(row['other_count'] or 0) if row else 0
    min_read = int(row['min_read'] or 0) if (row and other_count > 0) else 0
    return other_count, min_read


def _group_min_delivered_state(cursor, room_id, viewer_id):
    """Return (other_member_count, min_delivered_id) for viewer's sent group messages."""
    cursor.execute(
        """SELECT COUNT(*) AS other_count,
                  MIN(MAX(COALESCE(rs.last_delivered_id, 0), COALESCE(rs.last_read_id, 0))) AS min_delivered
           FROM official_chat_group_members gm
           LEFT JOIN official_chat_read_state rs
             ON rs.room_id = gm.room_id AND rs.user_id = gm.user_id
           WHERE gm.room_id = ? AND gm.user_id != ?""",
        (room_id, viewer_id),
    )
    row = cursor.fetchone()
    other_count = int(row['other_count'] or 0) if row else 0
    min_delivered = int(row['min_delivered'] or 0) if (row and other_count > 0) else 0
    return other_count, min_delivered


def _format_group_conversation(
    room,
    user_id,
    my_role,
    member_ids,
    last_read_id,
    last_msg,
    unread_count,
    e2e_secret,
    last_message_is_read,
    cleared_upto_id=0,
    last_msg_is_delivered=False,
):
    member_count = len(member_ids)
    last_time = last_msg['created_at'] if last_msg else room.get('created_at')
    return {
        'id': room['id'],
        'room_key': room['room_key'],
        'e2e_secret': e2e_secret,
        'room_type': 'group',
        'is_group': True,
        'is_direct': False,
        'is_system': False,
        'other_user': None,
        'contact_name': room.get('title') or 'Group',
        'contact_username': 'group',
        'contact_avatar': refresh_media_url(room.get('avatar')) if room.get('avatar') else None,
        'contact_online': False,
        'contact_public_key': None,
        'contact_bio': f"{member_count} member{'s' if member_count != 1 else ''}",
        'contact_joined_at': format_utc_iso(room.get('created_at')),
        'blocked_by_me': False,
        'blocked_me': False,
        'last_message_id': last_msg['id'] if last_msg else None,
        'last_message': (last_msg['message'] if last_msg else '') or '',
        'last_message_at': format_utc_iso(last_time) if last_time else None,
        'last_message_user_id': last_msg['user_id'] if last_msg else None,
        'last_message_sender_name': last_msg['sender_name'] if last_msg else None,
        'last_message_type': (last_msg['message_type'] or 'text') if last_msg else 'text',
        'last_message_is_read': last_message_is_read,
        'last_msg_is_delivered': bool(last_message_is_read or last_msg_is_delivered),
        'unread_count': unread_count,
        'member_count': member_count,
        'member_ids': member_ids,
        'creator_id': room.get('user_id'),
        'is_creator': same_id_check(room.get('user_id'), user_id),
        'my_role': my_role or 'member',
        'description': room.get('description') or '',
        'only_admins_post': bool(room.get('only_admins_post')),
        'members_can_add': bool(room.get('members_can_add')),
        'last_read_id': last_read_id,
        'cleared_upto_id': cleared_upto_id,
    }


def _build_group_conversation(cursor, room_id, user_id):
    """Inbox shape for a group. Mirrors direct conversations for the UI while
    keeping group-only fields (member_count, is_group) additive."""
    cursor.execute(
        "SELECT * FROM official_chat_rooms WHERE id = ? AND room_type = 'group' AND COALESCE(status, 'active') != 'deleted'",
        (room_id,)
    )
    row = cursor.fetchone()
    if not row:
        return None
    room = dict(row)
    cursor.execute(
        "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
        (room_id, user_id)
    )
    my_member = cursor.fetchone()
    if not my_member:
        return None

    member_ids = _group_member_ids(cursor, room_id)
    member_count = len(member_ids)

    cursor.execute(
        "SELECT last_read_id FROM official_chat_read_state WHERE room_id = ? AND user_id = ?",
        (room_id, user_id)
    )
    read_row = cursor.fetchone()
    last_read_id = int(read_row['last_read_id'] or 0) if read_row else 0

    cursor.execute(
        "SELECT cleared_upto_id FROM official_chat_room_clears WHERE room_id = ? AND user_id = ?",
        (room_id, user_id)
    )
    clear_row = cursor.fetchone()
    cleared_upto = int(clear_row['cleared_upto_id'] or 0) if clear_row else 0

    cursor.execute(
        """SELECT id, user_id, sender_name, message, message_type, created_at, is_read
           FROM official_chat_messages
           WHERE room_id = ? AND id > ?
             AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
           ORDER BY id DESC LIMIT 1""",
        (room_id, cleared_upto, user_id)
    )
    last_msg = cursor.fetchone()

    unread_count = _group_unread_count(cursor, room_id, user_id)

    e2e_secret = room.get('e2e_secret')
    if not e2e_secret:
        e2e_secret = secrets.token_hex(32)
        cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_secret, room_id))

    last_message_is_read = False
    last_msg_is_delivered = False
    if last_msg and last_msg['user_id'] == user_id:
        my_ghost = get_ghost_settings_for_user(cursor, user_id)
        if not my_ghost.get('hide_read_receipts'):
            # A group message counts as seen only when every other member visibly read it.
            other_count, min_read = _group_min_visible_read_state(cursor, room_id, user_id)
            last_message_is_read = bool(other_count > 0 and min_read >= last_msg['id'])
        d_other_count, min_del = _group_min_delivered_state(cursor, room_id, user_id)
        last_msg_is_delivered = bool(last_message_is_read or (d_other_count > 0 and min_del >= last_msg['id']))

    return _format_group_conversation(
        room,
        user_id,
        my_member['role'] or 'member',
        member_ids,
        last_read_id,
        last_msg,
        unread_count,
        e2e_secret,
        last_message_is_read,
        cleared_upto_id=cleared_upto,
        last_msg_is_delivered=last_msg_is_delivered,
    )


def _build_group_conversations_batch(cursor, user_id):
    """Fetch all group inbox items for ``user_id`` in bounded set queries."""
    cursor.execute(
        """SELECT r.*, gm.role AS my_role
           FROM official_chat_group_members gm
           JOIN official_chat_rooms r ON r.id = gm.room_id
           WHERE gm.user_id = ? AND r.room_type = 'group' AND COALESCE(r.status, 'active') != 'deleted'""",
        (user_id,)
    )
    room_rows = [dict(r) for r in cursor.fetchall()]
    if not room_rows:
        return [], False

    members_by_room = {}
    read_state_by_room = {}
    cleared_by_room = {}
    deleted_at_by_room = {}
    unread_by_room = {}
    last_msg_by_room = {}
    min_read_by_room = {}

    chunk_size = 200
    all_room_ids = [r['id'] for r in room_rows]
    for start in range(0, len(all_room_ids), chunk_size):
        chunk_ids = all_room_ids[start:start + chunk_size]
        ph = ",".join("?" for _ in chunk_ids)

        cursor.execute(
            """SELECT room_id, cleared_upto_id, deleted_at
               FROM official_chat_room_clears
               WHERE user_id = ? AND room_id IN ({ph})""".format(ph=ph),
            (user_id, *chunk_ids),
        )
        for row in cursor.fetchall():
            cleared_by_room[row['room_id']] = int(row['cleared_upto_id'] or 0)
            if 'deleted_at' in row.keys() and row['deleted_at']:
                deleted_at_by_room[row['room_id']] = row['deleted_at']

        cursor.execute(
            f"""SELECT room_id, user_id
                FROM official_chat_group_members
                WHERE room_id IN ({ph})
                ORDER BY joined_at ASC, user_id ASC""",
            chunk_ids,
        )
        for row in cursor.fetchall():
            members_by_room.setdefault(row['room_id'], []).append(int(row['user_id']))

        cursor.execute(
            f"""SELECT room_id, last_read_id
                FROM official_chat_read_state
                WHERE user_id = ? AND room_id IN ({ph})""",
            (user_id, *chunk_ids),
        )
        for row in cursor.fetchall():
            read_state_by_room[row['room_id']] = int(row['last_read_id'] or 0)

        cursor.execute(
            f"""SELECT m.room_id, COUNT(*) AS cnt
                FROM official_chat_messages m
                LEFT JOIN official_chat_read_state rs
                  ON rs.room_id = m.room_id AND rs.user_id = ?
                LEFT JOIN official_chat_room_clears c
                  ON c.room_id = m.room_id AND c.user_id = ?
                WHERE m.room_id IN ({ph}) AND m.user_id != ?
                  AND m.id > COALESCE(rs.last_read_id, 0)
                  AND m.id > COALESCE(c.cleared_upto_id, 0)
                  AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                GROUP BY m.room_id""",
            (user_id, user_id, *chunk_ids, user_id, user_id),
        )
        for row in cursor.fetchall():
            unread_by_room[row['room_id']] = int(row['cnt'] or 0)

        cursor.execute(
            f"""SELECT room_id, id, user_id, sender_name, message, message_type, created_at, is_read
                FROM (
                    SELECT m.room_id, m.id, m.user_id, m.sender_name, m.message, m.message_type,
                           m.created_at, m.is_read,
                           ROW_NUMBER() OVER (PARTITION BY m.room_id ORDER BY m.id DESC) AS rn
                    FROM official_chat_messages m
                    LEFT JOIN official_chat_room_clears c
                      ON c.room_id = m.room_id AND c.user_id = ?
                    WHERE m.room_id IN ({ph})
                      AND m.id > COALESCE(c.cleared_upto_id, 0)
                      AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                ) sub
                WHERE rn = 1""",
            (user_id, *chunk_ids, user_id),
        )
        for row in cursor.fetchall():
            last_msg_by_room[row['room_id']] = row

        self_sent_ids = [
            rid for rid in chunk_ids
            if last_msg_by_room.get(rid) and last_msg_by_room[rid]['user_id'] == user_id
        ]
        min_delivered_by_room = {}
        if self_sent_ids:
            sph = ",".join("?" for _ in self_sent_ids)
            cursor.execute(
                f"""SELECT gm.room_id,
                           MIN(CASE WHEN rs.visible_last_read_id IS NULL THEN COALESCE(rs.last_read_id, 0) ELSE rs.visible_last_read_id END) AS min_read,
                           MIN(MAX(COALESCE(rs.last_delivered_id, 0), COALESCE(rs.last_read_id, 0))) AS min_delivered
                    FROM official_chat_group_members gm
                    LEFT JOIN official_chat_read_state rs
                      ON rs.room_id = gm.room_id AND rs.user_id = gm.user_id
                    WHERE gm.room_id IN ({sph}) AND gm.user_id != ?
                    GROUP BY gm.room_id""",
                (*self_sent_ids, user_id),
            )
            for row in cursor.fetchall():
                min_read_by_room[row['room_id']] = int(row['min_read'] or 0)
                min_delivered_by_room[row['room_id']] = int(row['min_delivered'] or 0)

    my_ghost = get_ghost_settings_for_user(cursor, user_id)
    needs_commit = False
    conversations = []
    for room in room_rows:
        rid = room['id']
        member_ids = members_by_room.get(rid, [])
        e2e_secret = room.get('e2e_secret')
        if not e2e_secret:
            e2e_secret = secrets.token_hex(32)
            cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_secret, rid))
            needs_commit = True
        last_msg = last_msg_by_room.get(rid)
        # Same server-side Delete Chat tombstone as direct rooms: hidden
        # until a post-delete message (visible above the clear watermark)
        # resurrects the group, which also drops the marker.
        if rid in deleted_at_by_room:
            if last_msg is None:
                continue
            cursor.execute(
                "UPDATE official_chat_room_clears SET deleted_at = NULL WHERE room_id = ? AND user_id = ?",
                (rid, user_id),
            )
            needs_commit = True
        last_message_is_read = False
        last_msg_is_delivered = False
        if last_msg and last_msg['user_id'] == user_id:
            if not my_ghost.get('hide_read_receipts'):
                last_message_is_read = bool(
                    len(member_ids) > 1 and min_read_by_room.get(rid, 0) >= last_msg['id']
                )
            last_msg_is_delivered = bool(
                last_message_is_read
                or (len(member_ids) > 1 and min_delivered_by_room.get(rid, 0) >= last_msg['id'])
            )
        conversations.append(
            _format_group_conversation(
                room,
                user_id,
                room.get('my_role') or 'member',
                member_ids,
                read_state_by_room.get(rid, 0),
                last_msg,
                unread_by_room.get(rid, 0),
                e2e_secret,
                last_message_is_read,
                cleared_upto_id=cleared_by_room.get(rid, 0),
                last_msg_is_delivered=last_msg_is_delivered,
            )
        )
    return conversations, needs_commit


def same_id_check(a, b):
    """Small helper kept local to avoid importing the frontend id helper."""
    try:
        return int(a) == int(b)
    except (TypeError, ValueError):
        return False


def _group_details(cursor, room_id, user_id):
    cursor.execute(
        "SELECT * FROM official_chat_rooms WHERE id = ? AND room_type = 'group' AND COALESCE(status, 'active') != 'deleted'",
        (room_id,)
    )
    row = cursor.fetchone()
    if not row:
        return None
    room = dict(row)
    cursor.execute(
        "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
        (room_id, user_id)
    )
    my_member = cursor.fetchone()
    if not my_member:
        return None
    members = _group_member_rows(cursor, room_id, viewer_id=user_id)
    return {
        'id': room['id'],
        'title': room.get('title') or 'Group',
        'name': room.get('title') or 'Group',
        'avatar': refresh_media_url(room.get('avatar')) if room.get('avatar') else None,
        'room_key': room['room_key'],
        'room_type': 'group',
        'e2e_secret': room.get('e2e_secret'),
        'creator_id': room.get('user_id'),
        'is_creator': same_id_check(room.get('user_id'), user_id),
        'my_role': my_member['role'] or 'member',
        'description': room.get('description') or '',
        'only_admins_post': bool(room.get('only_admins_post')),
        'members_can_add': bool(room.get('members_can_add')),
        'member_count': len(members),
        'members': members,
        'created_at': format_utc_iso(room.get('created_at')),
    }


def _group_member_is_admin(cursor, room_id, user_id):
    cursor.execute(
        "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
        (room_id, user_id)
    )
    row = cursor.fetchone()
    return bool(row and (row['role'] or '') in ('admin', 'creator'))


def _insert_group_notifications(cursor, room_id, member_ids, title, message):
    """Create inbox notifications for group membership changes."""
    for member_id in member_ids:
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, ?, ?, ?)""",
            (member_id, room_id, title[:120], message[:500])
        )


def _broadcast_group_metadata_update(room_id, member_ids, action='group_updated', actor_id=None):
    """Wake single-worker social hub and emit Supabase group_updated broadcasts."""
    unique_ids = []
    seen = set()
    for uid in member_ids or ():
        try:
            iv = int(uid)
        except (TypeError, ValueError):
            continue
        if iv and iv not in seen:
            seen.add(iv)
            unique_ids.append(iv)
    if unique_ids:
        _notify_user_social_event(*unique_ids)
    _notify_room_event(room_id)
    payload = {'room_id': room_id, 'action': action, 'actor_id': actor_id}
    broadcast_items = [(f"chat_room_{room_id}", "group_updated", payload)]
    for uid in unique_ids:
        broadcast_items.append((f"chat_user_{uid}", "group_updated", payload))
    broadcast_supabase_chat_event(broadcast_items)


def _dispatch_chat_pushes(user_ids, title, body, url, tag=None, extra_data=None, respect_rich_capability=False):
    """Best-effort Web Push + FCM to chat users, off the request thread.

    Used for group fan-out (messages, creation, new members) where a single
    recipient-loop in the route would duplicate the thread/import boilerplate.
    Never raises: push delivery must not affect the chat flow.
    """
    ids = []
    for uid in user_ids or []:
        try:
            uid = int(uid)
        except (TypeError, ValueError):
            continue
        if uid > 0 and uid not in ids:
            ids.append(uid)
    if not ids:
        return
    try:
        from notifications.notification_service import send_chat_device_push, send_chat_push
    except Exception as push_err:
        logger.warning("Chat push unavailable: %s", push_err)
        return
    for uid in ids:
        try:
            per_user_extra = dict(extra_data) if isinstance(extra_data, dict) else None
            if per_user_extra is not None:
                per_user_extra['recipient_id'] = str(uid)
                raw_rid = per_user_extra.get('room_id')
                raw_mid = per_user_extra.get('message_id')
                if per_user_extra.get('type') == 'chat_message' and raw_rid and raw_mid:
                    try:
                        per_user_extra['delivery_token'] = _sign_delivery_token(int(raw_rid), uid, int(raw_mid))
                    except (TypeError, ValueError):
                        pass
            submit_push_task(
                send_chat_push,
                uid,
                title,
                body,
                url,
                tag,
                extra=per_user_extra if per_user_extra else None,
            )
            submit_push_task(
                send_chat_device_push,
                uid,
                title,
                body,
                url,
                **({
                    'data': per_user_extra,
                    'respect_rich_capability': respect_rich_capability,
                } if per_user_extra else {}),
            )
        except Exception as push_err:
            logger.warning("Chat push dispatch failed for %s: %s", uid, push_err)


@chat_bp.route('/messages/<int:message_id>', methods=['PATCH'])
@chat_token_required
def edit_chat_message(message_id):
    """Edit an own text message within 15 minutes."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("message_edit", f"user_{my_id}", max_requests=60, window_seconds=300):
        return error_response("Too many message edits. Please slow down.", 429)
    data = json_dict_body(request)
    new_text = (data.get('message') or '').strip()
    if not new_text:
        return error_response("Message text is required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            f"SELECT {CHAT_MESSAGE_COLUMNS} FROM official_chat_messages WHERE id = ?",
            (message_id,)
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Message not found", 404)
        msg = dict(row)

        room, room_allowed = get_chat_room_for_user(cursor, msg['room_id'], my_id)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)
        # Official specialist/admin rows carry the customer's own user_id
        # (schema legacy), so the user_id check alone would let a customer
        # rewrite or tombstone messages shown as sent by "JDLX Senior
        # Specialist". Staff-authored content is identified by sender_type and
        # is never editable by chat users.
        if (msg.get('sender_type') or 'user') != 'user':
            return error_response("You can only edit your own messages", 403)
        if msg['user_id'] != my_id:
            return error_response("You can only edit your own messages", 403)
        if msg.get('deleted'):
            return error_response("Deleted messages cannot be edited", 400)
        msg_type = msg.get('message_type') or 'text'
        if msg_type != 'text':
            # Allow caption-only edits on encrypted (enc:v2:) photo/video messages;
            # media_url stays untouched on the server.
            is_enc_caption_edit = (
                msg_type in ('image', 'video')
                and not msg.get('view_once')
                and isinstance(new_text, str)
                and new_text.startswith('enc:v2:')
            )
            if not is_enc_caption_edit:
                return error_response("Only text messages can be edited", 400)

        try:
            created = datetime.datetime.fromisoformat(
                str(msg['created_at']).replace(' ', 'T').replace('Z', '+00:00')
            )
            if created.tzinfo is None:
                created = created.replace(tzinfo=datetime.timezone.utc)
            too_old = (
                datetime.datetime.now(datetime.timezone.utc) - created
            ).total_seconds() > 900
        except Exception:
            too_old = False
        if too_old:
            return error_response("Messages can only be edited within 15 minutes", 400)

        cursor.execute(
            """UPDATE official_chat_messages
               SET message = ?, edited_at = CURRENT_TIMESTAMP, updated_at = ?
               WHERE id = ?""",
            (new_text, int(time.time()), message_id)
        )

        # Keep the inbox preview in sync when the edited message is the latest.
        cursor.execute(
            "SELECT MAX(id) AS max_id FROM official_chat_messages WHERE room_id = ?",
            (msg['room_id'],)
        )
        latest = cursor.fetchone()
        if latest and latest['max_id'] == message_id:
            preview = new_text if new_text.startswith(('enc:v1:', 'enc:v2:')) else new_text[:60]
            cursor.execute(
                "UPDATE official_chat_rooms SET last_message = ? WHERE id = ?",
                (preview, msg['room_id'])
            )
        conn.commit()
        _notify_room_event(msg['room_id'])

        cursor.execute(
            f"SELECT {CHAT_MESSAGE_COLUMNS} FROM official_chat_messages WHERE id = ?",
            (message_id,)
        )
        updated = dict(cursor.fetchone())
        _attach_message_reactions(cursor, [updated], my_id)
        _sanitize_chat_message(updated)
        return success_response([updated], "Message edited")
    finally:
        conn.close()


@chat_bp.route('/messages/<int:message_id>', methods=['DELETE'])
@chat_token_required
def delete_chat_message(message_id):
    """Delete for me (hide) or for everyone (sender-only tombstone)."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    scope = str(request.args.get('scope') or data.get('scope') or 'me').strip().lower()
    if scope not in ('me', 'everyone'):
        return error_response("Invalid delete scope", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, room_id, user_id, sender_type, media_url FROM official_chat_messages WHERE id = ?",
            (message_id,)
        )
        msg = cursor.fetchone()
        if not msg:
            return error_response("Message not found", 404)

        room, room_allowed = get_chat_room_for_user(cursor, msg['room_id'], my_id)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

        if scope == 'me':
            cursor.execute(
                "INSERT OR IGNORE INTO chat_message_hides (message_id, user_id) VALUES (?, ?)",
                (message_id, my_id)
            )
            conn.commit()
            _notify_user_social_event(my_id)
            return success_response({'message_id': message_id, 'scope': 'me'}, "Message deleted for you")

        if (msg['sender_type'] or 'user') != 'user':
            # Specialist/admin rows are authored by staff (sender_type), even
            # though their user_id is the customer's own — never tombstoneable
            # by the customer ("delete for everyone").
            return error_response("You can only delete your own message for everyone", 403)
        if msg['user_id'] != my_id:
            return error_response("You can only delete your own message for everyone", 403)

        old_media_filename = _extract_chat_upload_filename(msg['media_url'])
        cursor.execute(
            """UPDATE official_chat_messages
               SET message = '', media_url = NULL, message_type = 'deleted',
                   deleted = 1, archived = 0, edited_at = NULL, is_read = 1, updated_at = ?
               WHERE id = ?""",
            (int(time.time()), message_id)
        )
        cursor.execute(
            "SELECT MAX(id) AS max_id FROM official_chat_messages WHERE room_id = ?",
            (msg['room_id'],)
        )
        latest = cursor.fetchone()
        if latest and latest['max_id'] == message_id:
            cursor.execute(
                "UPDATE official_chat_rooms SET last_message = ? WHERE id = ?",
                ("This message was deleted", msg['room_id'])
            )
        if old_media_filename:
            upload_folder = current_app.config.get(
                'UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads')
            )
            _delete_unreferenced_chat_media_files(cursor, [old_media_filename], upload_folder)
        conn.commit()
        _notify_room_event(msg['room_id'])
        return success_response({'message_id': message_id, 'scope': 'everyone'}, "Message deleted")
    finally:
        conn.close()


@chat_bp.route('/messages/<int:message_id>/reaction', methods=['POST'])
@chat_token_required
def react_to_chat_message(message_id):
    """Toggle one emoji reaction per user per message."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("reaction", f"user_{my_id}", max_requests=60, window_seconds=60):
        return error_response("Too many reactions.", 429)

    data = json_dict_body(request)
    emoji = str(data.get('emoji') or '').strip()
    if emoji not in CHAT_REACTION_EMOJIS:
        return error_response("Unsupported reaction", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, room_id FROM official_chat_messages WHERE id = ?", (message_id,)
        )
        msg = cursor.fetchone()
        if not msg:
            return error_response("Message not found", 404)

        room, room_allowed = get_chat_room_for_user(cursor, msg['room_id'], my_id)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

        cursor.execute(
            "SELECT emoji FROM chat_message_reactions WHERE message_id = ? AND user_id = ?",
            (message_id, my_id)
        )
        existing = cursor.fetchone()
        if existing and existing['emoji'] == emoji:
            cursor.execute(
                "DELETE FROM chat_message_reactions WHERE message_id = ? AND user_id = ?",
                (message_id, my_id)
            )
        else:
            cursor.execute(
                """INSERT OR REPLACE INTO chat_message_reactions
                   (message_id, user_id, emoji, created_at)
                   VALUES (?, ?, ?, CURRENT_TIMESTAMP)""",
                (message_id, my_id, emoji)
            )
        cursor.execute(
            "UPDATE official_chat_messages SET updated_at = ? WHERE id = ?",
            (int(time.time()), message_id)
        )
        conn.commit()
        _notify_room_event(msg['room_id'])

        holder = {'id': message_id}
        _attach_message_reactions(cursor, [holder], my_id)
        return success_response({'reactions': holder['reactions']}, "Reaction updated")
    finally:
        conn.close()


@chat_bp.route('/users/<int:target_id>/block', methods=['POST'])
@chat_token_required
def block_chat_user(target_id):
    """Block a user: stops DMs and friend requests in both directions."""
    my_id = request.chat_user['user_id']
    if target_id == my_id:
        return error_response("You cannot block yourself", 400)
    if not check_chat_rate_limit("block", f"user_{my_id}", max_requests=30, window_seconds=3600):
        return error_response("Too many block updates. Please try again later.", 429)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, role FROM chat_users WHERE id = ?", (target_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("User not found", 404)
        # The JDLX Chat Team system user cannot be blocked by anyone.
        if row['role'] == 'team_system':
            return error_response("The JDLX Chat Team account cannot be blocked.", 403)

        cursor.execute(
            "INSERT OR IGNORE INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)",
            (my_id, target_id)
        )
        # Drop pending requests so the block also cleans up the social state.
        cursor.execute(
            """DELETE FROM official_chat_friend_requests
               WHERE status = 'pending'
                 AND ((sender_id = ? AND receiver_id = ?)
                   OR (sender_id = ? AND receiver_id = ?))""",
            (my_id, target_id, target_id, my_id)
        )
        conn.commit()
        _notify_user_social_event(my_id, target_id)
        return success_response({'blocked': True, 'user_id': target_id}, "User blocked")
    finally:
        conn.close()


@chat_bp.route('/users/<int:target_id>/block', methods=['DELETE'])
@chat_token_required
def unblock_chat_user(target_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        if cursor.execute("SELECT 1 FROM chat_users WHERE id = ? AND role = 'team_system'", (target_id,)).fetchone():
            return error_response("The JDLX Chat Team account cannot be blocked.", 403)
        cursor.execute(
            "DELETE FROM chat_blocks WHERE blocker_id = ? AND blocked_id = ?",
            (my_id, target_id)
        )
        conn.commit()
        _notify_user_social_event(my_id, target_id)
        return success_response({'blocked': False, 'user_id': target_id}, "User unblocked")
    finally:
        conn.close()


@chat_bp.route('/blocks', methods=['GET'])
@chat_token_required
def list_blocked_chat_users():
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT b.blocked_id AS id, b.created_at, u.name, u.username, u.profile_image
               FROM chat_blocks b JOIN chat_users u ON u.id = b.blocked_id
               WHERE b.blocker_id = ? AND COALESCE(u.role, '') != 'team_system'
               ORDER BY b.created_at DESC""",
            (my_id,)
        )
        blocked_rows = []
        for r in cursor.fetchall():
            item = dict(r)
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
            blocked_rows.append(item)
        return success_response(blocked_rows, "Blocked users retrieved")
    finally:
        conn.close()


@chat_bp.route('/reports', methods=['POST'])
@chat_token_required
def report_chat_user():
    """Report a user for abuse. Stored for admin review."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("report", f"user_{my_id}", max_requests=10, window_seconds=3600):
        return error_response("Too many reports. Please try again later.", 429)

    data = json_dict_body(request)
    reported_id = data.get('reported_user_id') or data.get('user_id')
    try:
        reported_id = int(reported_id)
    except (TypeError, ValueError):
        return error_response("Invalid reported user", 400)
    if reported_id == my_id:
        return error_response("You cannot report yourself", 400)

    reason = str(data.get('reason') or '').strip().lower()
    if reason not in {'spam', 'harassment', 'scam', 'impersonation', 'other'}:
        return error_response("Invalid report reason", 400)
    details = str(data.get('details') or '').strip()[:2000]
    if reason == 'other' and details.startswith('[CHILD SAFETY]'):
        reason = 'child_safety'

    room_id = data.get('room_id')
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM chat_users WHERE id = ? AND COALESCE(role, '') != 'team_system'", (reported_id,))
        if not cursor.fetchone():
            return error_response("User not found", 404)

        if room_id is not None:
            try:
                room_id = int(room_id)
            except (TypeError, ValueError):
                return error_response("Invalid room", 400)
            room, room_allowed = get_chat_room_for_user(cursor, room_id, my_id)
            if not room:
                return error_response("Chat room not found", 404)
            if not room_allowed:
                return error_response("Access denied to this chat room", 403)
        else:
            room_id = None

        cursor.execute(
            """INSERT INTO chat_reports (reporter_id, reported_id, room_id, reason, details)
               VALUES (?, ?, ?, ?, ?)""",
            (my_id, reported_id, room_id, reason, details)
        )
        report_id = cursor.lastrowid
        conn.commit()
        return success_response({'report_id': report_id}, "Report submitted")
    finally:
        conn.close()


def _serialize_discovery_user(row, my_id, ghost_map=None):
    target_id = row['id']
    gmap = ghost_map or {}
    my_hide_online = bool(gmap.get(int(my_id), {}).get('hide_online_status'))
    target_hide_online = bool(gmap.get(int(target_id), {}).get('hide_online_status'))
    u = {
        'id': target_id,
        'name': row['name'],
        'username': row['username'],
        'profile_image': refresh_media_url(row['profile_image']) if row['profile_image'] else None,
        'role': row['role'],
        'is_online': False if (my_hide_online or target_hide_online) else bool(row['is_online']),
        'room_id': row['room_id'],
        'friend_request_id': row['friend_request_id']
    }
    fr_status = row['fr_status']
    if fr_status == 'accepted':
        u['friend_status'] = 'friends'
    elif fr_status and row['fr_sender_id'] == my_id:
        u['friend_status'] = 'pending_sent'
    elif fr_status:
        u['friend_status'] = 'pending_received'
    else:
        u['friend_status'] = 'none'
    return u


_DISCOVERY_USER_SELECT = """
    SELECT
        u.id,
        u.name,
        u.username,
        u.profile_image,
        u.role,
        u.phone AS matched_phone,
        CASE WHEN u.last_seen_at >= datetime('now', '-90 seconds') THEN 1 ELSE 0 END AS is_online,
        fr.id AS friend_request_id,
        fr.sender_id AS fr_sender_id,
        fr.status AS fr_status,
        r.id AS room_id
    FROM (SELECT * FROM chat_users WHERE COALESCE(role, '') != 'team_system'
          AND COALESCE(is_active, 1) = 1) u
    LEFT JOIN official_chat_friend_requests fr ON fr.id = (
        SELECT id FROM official_chat_friend_requests
        WHERE status IN ('pending', 'accepted')
          AND ((sender_id = ? AND receiver_id = u.id) OR (sender_id = u.id AND receiver_id = ?))
        ORDER BY id DESC LIMIT 1
    )
    LEFT JOIN official_chat_rooms r ON r.id = (
        SELECT id FROM official_chat_rooms
        WHERE (user_id = ? AND user_two_id = u.id) OR (user_id = u.id AND user_two_id = ?)
        LIMIT 1
    )
"""


def _build_contact_matches(cursor, my_id):
    """Split a user's synced phonebook into registered JDLX Chat users and
    unregistered contacts available for SMS/WhatsApp invite."""
    cursor.execute(
        "SELECT contact_phone, contact_name FROM chat_user_contacts WHERE user_id = ? ORDER BY contact_name ASC, contact_phone ASC",
        (my_id,),
    )
    saved_rows = cursor.fetchall()
    if not saved_rows:
        return [], []

    phone_to_name = {}
    for r in saved_rows:
        p = normalize_chat_phone(r['contact_phone'])
        if p and p not in phone_to_name:
            phone_to_name[p] = (r['contact_name'] or '').strip()

    if not phone_to_name:
        return [], []

    phones = list(phone_to_name.keys())
    registered = []
    seen_user_ids = set()
    matched_phones = set()

    # Keep IN (...) clauses bounded well below SQLite's parameter limit.
    chunk_size = 300
    for idx in range(0, len(phones), chunk_size):
        chunk = phones[idx:idx + chunk_size]
        placeholders = ",".join("?" for _ in chunk)
        cursor.execute(
            _DISCOVERY_USER_SELECT + f"""
            WHERE u.phone IN ({placeholders})
              AND u.id != ?
              AND u.id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id = ?)
              AND u.id NOT IN (SELECT blocker_id FROM chat_blocks WHERE blocked_id = ?)
            """,
            (my_id, my_id, my_id, my_id, *chunk, my_id, my_id, my_id),
        )
        rows = cursor.fetchall()
        ghost_map = get_ghost_settings_map(cursor, [my_id, *[r['id'] for r in rows]])
        for row in rows:
            phone_val = normalize_chat_phone(row['matched_phone'])
            if phone_val:
                matched_phones.add(phone_val)
            uid = row['id']
            if uid in seen_user_ids:
                continue
            seen_user_ids.add(uid)
            user_obj = _serialize_discovery_user(row, my_id, ghost_map=ghost_map)
            user_obj['contact_name'] = phone_to_name.get(phone_val) or row['name']
            user_obj['uses_jdlx_chat'] = True
            registered.append(user_obj)

    status_rank = {'pending_received': 0, 'none': 1, 'pending_sent': 2, 'friends': 3}
    registered.sort(key=lambda u: (
        status_rank.get(u.get('friend_status'), 9),
        (u.get('contact_name') or u.get('name') or '').lower(),
    ))

    unregistered = [
        {'contact_name': name or phone, 'phone': phone}
        for phone, name in phone_to_name.items()
        if phone not in matched_phones
    ]
    unregistered.sort(key=lambda c: ((c.get('contact_name') or '').lower(), c.get('phone') or ''))
    return registered, unregistered


@chat_bp.route('/contacts/sync', methods=['POST'])
@chat_token_required
def sync_chat_contacts():
    """Sync phonebook contacts and return registered JDLX Chat matches + invite candidates."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("contacts_sync", f"user_{my_id}", max_requests=15, window_seconds=600):
        return error_response("Too many contact sync attempts. Please wait a moment.", 429)

    data = json_dict_body(request)
    raw_contacts = data.get('contacts')
    if not isinstance(raw_contacts, list):
        return error_response("contacts must be a list", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT phone FROM chat_users WHERE id = ? LIMIT 1", (my_id,))
        me_row = cursor.fetchone()
        my_phone = normalize_chat_phone(me_row['phone']) if me_row else ''

        deduped = {}
        for item in raw_contacts:
            if isinstance(item, dict):
                raw_phone = item.get('phone') or item.get('number') or ''
                raw_name = item.get('name') or item.get('contact_name') or ''
            elif isinstance(item, str):
                raw_phone = item
                raw_name = ''
            else:
                continue
            phone = normalize_chat_phone(raw_phone)
            if not phone or (my_phone and phone == my_phone):
                continue
            name = str(raw_name or '').strip()[:120]
            if phone not in deduped:
                if len(deduped) >= MAX_SYNC_CONTACTS:
                    continue
                deduped[phone] = name
            elif not deduped[phone] and name:
                deduped[phone] = name

        cursor.execute("DELETE FROM chat_user_contacts WHERE user_id = ?", (my_id,))
        if deduped:
            cursor.executemany(
                """INSERT INTO chat_user_contacts (user_id, contact_phone, contact_name)
                   VALUES (?, ?, ?)""",
                [(my_id, p, n or None) for p, n in deduped.items()],
            )

        registered, unregistered = _build_contact_matches(cursor, my_id)

        # Notify the user once when already-registered phonebook contacts are
        # discovered (and not yet connected or sent a request).
        newly_discovered = []
        for u in registered:
            if u.get('friend_status') != 'none':
                continue
            cursor.execute(
                "SELECT 1 FROM chat_contact_suggestion_alerts WHERE user_id = ? AND suggested_user_id = ? LIMIT 1",
                (my_id, u['id']),
            )
            if not cursor.fetchone():
                newly_discovered.append(u)

        notifications_created = 0
        if newly_discovered:
            cursor.executemany(
                "INSERT OR IGNORE INTO chat_contact_suggestion_alerts (user_id, suggested_user_id) VALUES (?, ?)",
                [(my_id, u['id']) for u in newly_discovered],
            )
            if len(newly_discovered) == 1:
                first = newly_discovered[0]
                label = first.get('contact_name') or first.get('name') or f"@{first.get('username')}"
                msg = f"{label} (@{first.get('username')}) is using JDLX Chat! Tap to connect."
            else:
                first = newly_discovered[0]
                label = first.get('contact_name') or first.get('name') or f"@{first.get('username')}"
                others = len(newly_discovered) - 1
                msg = f"{label} and {others} other contact{'s' if others > 1 else ''} are using JDLX Chat! Tap to view."
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, title, message)
                   VALUES (?, 'Contact on JDLX Chat', ?)""",
                (my_id, msg[:500]),
            )
            notifications_created = 1

        conn.commit()
        if notifications_created:
            _notify_user_social_event(my_id)
        return success_response({
            'registered': registered,
            'unregistered': unregistered,
            'registered_count': len(registered),
            'unregistered_count': len(unregistered),
            'synced_count': len(deduped),
            'notifications_created': notifications_created,
        }, "Contacts synced")
    finally:
        conn.close()


@chat_bp.route('/contacts/suggestions', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def get_chat_contact_suggestions():
    """Return previously synced contacts split into registered users and invitees."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        registered, unregistered = _build_contact_matches(cursor, my_id)
        return success_response({
            'registered': registered,
            'unregistered': unregistered,
            'registered_count': len(registered),
            'unregistered_count': len(unregistered),
            'synced_count': len(registered) + len(unregistered),
        }, "Contact suggestions retrieved")
    finally:
        conn.close()


@chat_bp.route('/users/search', methods=['GET'])
@chat_token_required
def search_chat_users():
    """Find users by @username or name (a full 10-digit mobile number matches
    exactly). Email/phone are never returned: search is unauthenticated-adjacent
    PII surface, and prefix-matching phone numbers let anyone enumerate
    accounts."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("search", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many searches. Please wait a moment.", 429)

    q = (request.args.get('q') or '').strip().lstrip('@').lower()
    if not q:
        return success_response([])

    # Exact identifiers only: a full mobile number or a complete email address
    # (people share those deliberately). Prefix/wildcard phone/email search is
    # removed so nobody can walk the number/handle space and harvest accounts.
    phone_exact = None
    if re.fullmatch(r'[\d+\-\s()]+', q):
        candidate_phone = normalize_chat_phone(q)
        if candidate_phone:
            phone_exact = candidate_phone
    email_exact = q if is_valid_chat_email(q) else None

    conn = get_db()
    try:
        cursor = conn.cursor()
        if email_exact:
            cursor.execute(
                _DISCOVERY_USER_SELECT + """
                WHERE LOWER(u.email) = ? AND u.id != ?
                  AND u.id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id = ?)
                  AND u.id NOT IN (SELECT blocker_id FROM chat_blocks WHERE blocked_id = ?)
                LIMIT 1
                """,
                (my_id, my_id, my_id, my_id, email_exact, my_id, my_id, my_id)
            )
        elif phone_exact:
            cursor.execute(
                _DISCOVERY_USER_SELECT + """
                WHERE u.phone = ? AND u.id != ?
                  AND u.id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id = ?)
                  AND u.id NOT IN (SELECT blocker_id FROM chat_blocks WHERE blocked_id = ?)
                LIMIT 1
                """,
                (my_id, my_id, my_id, my_id, phone_exact, my_id, my_id, my_id)
            )
        else:
            # Underscores are valid handle characters. Treat them and other
            # LIKE metacharacters literally, including in the ranking clauses.
            literal = q.replace('!', '!!').replace('%', '!%').replace('_', '!_')
            prefix = f"{literal}%"
            like_q = f"%{literal}%"
            cursor.execute(
                _DISCOVERY_USER_SELECT + """
                WHERE (LOWER(u.username) LIKE ? ESCAPE '!' OR LOWER(u.name) LIKE ? ESCAPE '!') AND u.id != ?
                  AND u.id NOT IN (SELECT blocked_id FROM chat_blocks WHERE blocker_id = ?)
                  AND u.id NOT IN (SELECT blocker_id FROM chat_blocks WHERE blocked_id = ?)
                ORDER BY 
                    CASE WHEN LOWER(u.username) = ? THEN 0
                         WHEN LOWER(u.username) LIKE ? ESCAPE '!' THEN 1
                         WHEN LOWER(u.name) LIKE ? ESCAPE '!' THEN 2
                         ELSE 3 END,
                    u.id ASC
                LIMIT 30
                """,
                (my_id, my_id, my_id, my_id, like_q, like_q, my_id, my_id, my_id, q, prefix, prefix)
            )

        rows = cursor.fetchall()
        ghost_map = get_ghost_settings_map(cursor, [my_id, *[r['id'] for r in rows]])
        users = [_serialize_discovery_user(row, my_id, ghost_map=ghost_map) for row in rows]
        return success_response(users, "Users found")
    finally:
        conn.close()


@chat_bp.route('/conversations', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def get_chat_conversations():
    """Returns list of active conversation threads for current user (WhatsApp-like inbox).
    Optimized: Replaces 51+ sequential N+1 Turso queries with a single unified SQL query.
    """
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT 
                   r.id AS room_id,
                   r.room_key,
                   r.e2e_secret,
                   r.screenshot_protection,
                   r.profile_screenshot_protection,
                   r.created_at,
                   u.id AS other_id,
                   u.name AS contact_name,
                   u.username AS contact_username,
                   u.profile_image AS contact_avatar,
                   u.public_key AS contact_public_key,
                   COALESCE(u.bio, 'Hey there! I am using JDLX Chat') AS contact_bio,
                   u.created_at AS contact_joined_at,
                   u.last_seen_at AS contact_last_seen,
                   CASE WHEN u.last_seen_at >= datetime('now', '-90 seconds') THEN 1 ELSE 0 END AS contact_online,
                   CASE WHEN b_me.blocker_id IS NOT NULL THEN 1 ELSE 0 END AS blocked_by_me,
                   CASE WHEN b_them.blocker_id IS NOT NULL THEN 1 ELSE 0 END AS blocked_me,
                   COALESCE(unread.cnt, 0) AS unread_count,
                   COALESCE(c_clear.cleared_upto_id, 0) AS cleared_upto_id,
                   c_clear.deleted_at AS deleted_at,
                   last_msg.id AS last_msg_id,
                   last_msg.message AS last_msg_text,
                   last_msg.created_at AS last_msg_created_at,
                   last_msg.user_id AS last_msg_user_id,
                   last_msg.sender_type AS last_msg_sender_type,
                   last_msg.sender_name AS last_msg_sender_name,
                   CASE 
                       WHEN last_msg.deleted = 1 THEN 'deleted'
                       WHEN last_msg.message_type IS NOT NULL AND last_msg.message_type != '' THEN last_msg.message_type
                       ELSE 'text'
                   END AS last_msg_type,
                   COALESCE(last_msg.is_read, 0) AS last_msg_is_read,
                   COALESCE(last_msg.receipt_hidden, 0) AS last_msg_receipt_hidden,
                   MAX(COALESCE(peer_rs.last_delivered_id, 0), COALESCE(peer_rs.last_read_id, 0)) AS peer_last_delivered_id
               FROM official_chat_rooms r
               JOIN chat_users u ON u.id = CASE WHEN r.user_id = ? THEN r.user_two_id ELSE r.user_id END
               LEFT JOIN official_chat_read_state peer_rs ON peer_rs.room_id = r.id AND peer_rs.user_id = u.id
               LEFT JOIN chat_blocks b_me ON b_me.blocker_id = ? AND b_me.blocked_id = u.id
               LEFT JOIN chat_blocks b_them ON b_them.blocker_id = u.id AND b_them.blocked_id = ?
               LEFT JOIN official_chat_room_clears c_clear ON c_clear.room_id = r.id AND c_clear.user_id = ?
               LEFT JOIN (
                   SELECT m.room_id, COUNT(*) AS cnt
                   FROM official_chat_messages m
                   LEFT JOIN official_chat_room_clears cc
                     ON cc.room_id = m.room_id AND cc.user_id = ?
                   WHERE (m.user_id != ? OR m.sender_type != 'user')
                     AND m.is_read = 0
                     AND COALESCE(m.deleted, 0) = 0
                     AND m.id > COALESCE(cc.cleared_upto_id, 0)
                     AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                   GROUP BY m.room_id
               ) unread ON unread.room_id = r.id
               LEFT JOIN official_chat_messages last_msg ON last_msg.id = (
                   SELECT id FROM official_chat_messages
                   WHERE room_id = r.id
                     AND id > COALESCE(c_clear.cleared_upto_id, 0)
                     AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                   ORDER BY id DESC LIMIT 1
               )
               WHERE r.user_two_id IS NOT NULL AND COALESCE(u.role, '') != 'team_system'
                 AND (r.user_id = ? OR r.user_two_id = ?)
               ORDER BY COALESCE(last_msg.created_at, r.created_at) DESC""",
            (my_id, my_id, my_id, my_id, my_id, my_id, my_id, my_id, my_id, my_id)
        )
        rows = cursor.fetchall()
        # Accepted-friend set for the caller, used only to keep never-messaged
        # rooms of ex-friends/stale rooms out of the inbox (see loop below).
        cursor.execute(
            """SELECT sender_id, receiver_id FROM official_chat_friend_requests
               WHERE status = 'accepted' AND (sender_id = ? OR receiver_id = ?)""",
            (my_id, my_id),
        )
        accepted_friend_ids = set()
        for _fr in cursor.fetchall():
            _peer = _fr['receiver_id'] if same_id_check(_fr['sender_id'], my_id) else _fr['sender_id']
            try:
                accepted_friend_ids.add(int(_peer))
            except (TypeError, ValueError):
                accepted_friend_ids.add(_peer)
        ghost_map = get_ghost_settings_map(
            cursor,
            [my_id, *[r['other_id'] for r in rows if r['other_id'] is not None]],
        )
        my_ghost = ghost_map.get(int(my_id), {})
        conversations = []
        needs_commit = False

        for r in rows:
            room_id = r['room_id']
            other_id = r['other_id']
            peer_ghost = ghost_map.get(int(other_id), {}) if other_id is not None else {}
            is_blocked = bool(r['blocked_by_me'] or r['blocked_me'])
            online_visible = (not is_blocked) and (not my_ghost.get('hide_online_status')) and (not peer_ghost.get('hide_online_status'))
            last_seen_visible = (not is_blocked) and (not my_ghost.get('hide_last_seen')) and (not peer_ghost.get('hide_last_seen'))
            receipt_visible = (not my_ghost.get('hide_read_receipts')) and (not peer_ghost.get('hide_read_receipts'))
            contact_online = bool(r['contact_online']) if online_visible else False
            contact_last_seen = format_utc_iso(r['contact_last_seen']) if (last_seen_visible and r['contact_last_seen']) else None

            e2e_sec = r['e2e_secret']
            if not e2e_sec:
                e2e_sec = secrets.token_hex(32)
                cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_sec, room_id))
                needs_commit = True

            contact_name = r['contact_name'] or r['contact_username'] or 'Friend'
            contact_username = r['contact_username'] or f"user_{other_id}"

            has_last_msg = r['last_msg_id'] is not None
            raw_last_msg = r['last_msg_text'] if has_last_msg else ''
            last_msg_time = r['last_msg_created_at'] if has_last_msg else r['created_at']

            # Server-side "Delete Chat" tombstone: stays out of the caller's
            # inbox until a message newer than the clear watermark resurrects
            # it (any visible message here is by construction post-delete,
            # because Delete Chat advances the watermark in the same step).
            room_deleted_at = r['deleted_at'] if 'deleted_at' in r.keys() else None
            if room_deleted_at and not has_last_msg:
                continue
            if room_deleted_at and has_last_msg:
                cursor.execute(
                    "UPDATE official_chat_room_clears SET deleted_at = NULL WHERE room_id = ? AND user_id = ?",
                    (room_id, my_id),
                )
                needs_commit = True
            # Never-messaged rooms whose friendship no longer exists (unfriended
            # or stale/imported rooms) must not reappear as empty inbox rows.
            # Rooms WITH visible history stay listed after unfriend, so the
            # existing "chat history stays available" behaviour is unchanged,
            # and re-accepting the friendship makes an empty room list again.
            if not has_last_msg:
                try:
                    _peer_key = int(other_id)
                except (TypeError, ValueError):
                    _peer_key = other_id
                if _peer_key not in accepted_friend_ids:
                    continue
            last_msg_is_mine = bool(
                has_last_msg and r['last_msg_sender_type'] == 'user'
                and same_id_check(r['last_msg_user_id'], my_id)
            )
            last_msg_seen = (
                bool(r['last_msg_is_read'])
                and (not bool(r['last_msg_receipt_hidden']))
                and (receipt_visible if last_msg_is_mine else True)
            ) if has_last_msg else False
            last_msg_delivered = (
                bool(
                    last_msg_seen
                    or int(r['peer_last_delivered_id'] or 0) >= int(r['last_msg_id'])
                )
                if (has_last_msg and last_msg_is_mine)
                else False
            )

            conversations.append({
                'id': room_id,
                'room_key': r['room_key'],
                'e2e_secret': e2e_sec,
                'room_type': 'direct',
                'is_group': False,
                'is_direct': True,
                'is_system': False,
                'screenshot_protection': bool(r['screenshot_protection']),
                'profile_screenshot_protection': bool(r['profile_screenshot_protection']),
                'other_user': {
                    'id': other_id,
                    'name': r['contact_name'],
                    'username': r['contact_username'],
                    'profile_image': refresh_media_url(r['contact_avatar']) if r['contact_avatar'] else r['contact_avatar'],
                    'public_key': r['contact_public_key'],
                    'bio': r['contact_bio'] or 'Hey there! I am using JDLX Chat',
                    'is_online': contact_online,
                    'last_seen_at': contact_last_seen,
                },
                'contact_name': contact_name,
                'contact_username': contact_username,
                'contact_avatar': refresh_media_url(r['contact_avatar']) if r['contact_avatar'] else r['contact_avatar'],
                'contact_online': contact_online,
                'contact_last_seen': contact_last_seen,
                'contact_public_key': r['contact_public_key'],
                'contact_bio': r['contact_bio'] or 'Hey there! I am using JDLX Chat',
                'contact_joined_at': format_utc_iso(r['contact_joined_at']) if r['contact_joined_at'] else None,
                'blocked_by_me': bool(r['blocked_by_me']),
                'blocked_me': bool(r['blocked_me']),
                'last_message_id': r['last_msg_id'],
                'last_message': raw_last_msg or '',
                'last_message_at': format_utc_iso(last_msg_time) if last_msg_time else None,
                'last_message_user_id': r['last_msg_user_id'] if has_last_msg else None,
                'last_message_sender_type': r['last_msg_sender_type'] if has_last_msg else None,
                'last_message_sender_name': r['last_msg_sender_name'] if has_last_msg else None,
                'last_message_type': (r['last_msg_type'] or 'text') if has_last_msg else 'text',
                'last_message_is_read': last_msg_seen,
                'last_msg_is_delivered': last_msg_delivered,
                'unread_count': int(r['unread_count']),
                'cleared_upto_id': int(r['cleared_upto_id'] or 0),
                'member_count': 2,
                'member_ids': [other_id] if other_id else []
            })

        # Groups are additive: batch all group queries for the user in one pass.
        group_convs, group_needs_commit = _build_group_conversations_batch(cursor, my_id)
        conversations.extend(group_convs)
        if group_needs_commit:
            needs_commit = True

        if request.args.get('include_team_updates') == '1':
            latest = cursor.execute(
                f"""SELECT id, title, message, created_at,
                           (SELECT COUNT(*) FROM official_chat_notifications
                            WHERE user_id = ? AND is_read = 0 AND {_TEAM_UPDATE}) AS unread_count
                    FROM official_chat_notifications WHERE user_id = ? AND {_TEAM_UPDATE}
                    ORDER BY id DESC LIMIT 1""", (my_id, my_id),
            ).fetchone()
            if latest:
                team_avatar = _db_module.resolve_official_chat_logo(
                    cursor,
                    upload_folder=current_app.config.get('UPLOAD_FOLDER'),
                )
                team_row = cursor.execute(
                    "SELECT bio FROM chat_users WHERE username = 'jdlx_team' AND role = 'team_system' LIMIT 1"
                ).fetchone()
                conversations.append({
                    'id': 'jdlx-team',
                    'room_type': 'team_updates',
                    'is_system': True,
                    'is_official': True,
                    'contact_name': 'JDLX Chat Team',
                    'contact_username': 'jdlx_team',
                    'contact_avatar': team_avatar,
                    'contact_bio': (team_row['bio'] if team_row and team_row['bio'] else 'Official JDLX Chat team updates.'),
                    'last_message_id': latest['id'],
                    'last_message_title': latest['title'],
                    'last_message': latest['message'],
                    'last_message_at': format_utc_iso(latest['created_at']),
                    'unread_count': latest['unread_count'],
                })

        conversations.sort(
            key=lambda c: c.get('last_message_at') or c.get('contact_joined_at') or '',
            reverse=True
        )

        if needs_commit:
            conn.commit()

        return success_response(conversations, "Conversations retrieved")
    finally:
        conn.close()


@chat_bp.route('/direct-chat/<int:target_user_id>', methods=['POST'])
@chat_token_required
def open_direct_chat(target_user_id):
    """Start or open a direct 1-to-1 conversation with another user."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("direct_chat", f"user_{my_id}", max_requests=30, window_seconds=60):
        return error_response("Too many chat requests. Please wait a moment.", 429)
    if my_id == target_user_id:
        return error_response("You cannot create a conversation with yourself", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id, name, username, profile_image, public_key FROM chat_users WHERE id = ? AND COALESCE(role, '') != 'team_system'", (target_user_id,))
        target_user = cursor.fetchone()
        if not target_user:
            return error_response("User not found", 404)

        # Consent gate (strict): a 1-to-1 chat can only be opened when an
        # ACCEPTED friend request connects the two users. An existing room no
        # longer bypasses this - a stale/legacy room must never become a way to
        # message someone who never accepted the request.
        if not chat_friendship_accepted(cursor, my_id, target_user_id):
            return error_response(
                "Send a friend request first - you can chat once they accept it.",
                403
            )

        if chat_block_exists(cursor, my_id, target_user_id):
            return error_response("You can't start a chat with this user.", 403)

        room = get_or_create_direct_room(conn, my_id, target_user_id)
        cursor.execute(
            "SELECT cleared_upto_id FROM official_chat_room_clears WHERE room_id = ? AND user_id = ?",
            (room['id'], my_id),
        )
        clear_row = cursor.fetchone()
        cleared_upto = int(clear_row['cleared_upto_id'] or 0) if clear_row else 0
        cursor.execute(
            """SELECT message, created_at
               FROM official_chat_messages
               WHERE room_id = ? AND id > ?
                 AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
               ORDER BY id DESC LIMIT 1""",
            (room['id'], cleared_upto, my_id),
        )
        visible_last = cursor.fetchone()
        target_dict = dict(target_user)
        if target_dict.get('profile_image'):
            target_dict['profile_image'] = refresh_media_url(target_dict['profile_image'])
        conn.commit()

        fallback_last_msg = '' if cleared_upto > 0 else 'Conversation opened'
        last_msg_text = (visible_last['message'] if visible_last else '') or fallback_last_msg
        last_msg_at = (
            visible_last['created_at']
            if visible_last
            else (room.get('created_at') if cleared_upto > 0 else (room.get('last_message_at') or room.get('created_at')))
        )
        conversation = {
            'id': room['id'],
            'room_key': room['room_key'],
            'e2e_secret': room.get('e2e_secret') or room.get('room_key'),
            'is_direct': True,
            'is_system': False,
            'other_user': target_dict,
            'contact_name': target_dict.get('name') or target_dict.get('username'),
            'contact_username': target_dict.get('username') or f"user_{target_user_id}",
            'contact_avatar': target_dict.get('profile_image'),
            'contact_public_key': target_dict.get('public_key'),
            'contact_bio': target_dict.get('bio') or 'Hey there! I am using JDLX Chat',
            'contact_joined_at': format_utc_iso(target_dict.get('created_at')) if target_dict.get('created_at') else None,
            'last_message': last_msg_text,
            'last_message_at': format_utc_iso(last_msg_at),
            'unread_count': 0,
            'cleared_upto_id': cleared_upto,
        }

        return success_response({
            'room': room,
            'conversation': conversation
        }, "Direct chat opened")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# GROUP CHAT
# -----------------------------------------------------------------------------

MAX_GROUP_MEMBERS = 50


def _validate_group_friends(cursor, actor_id, member_ids):
    """Every new group member must be an accepted friend of the actor.

    This preserves the existing social consent model: a group can't be used to
    pull a stranger into a conversation they never agreed to join.
    """
    if not member_ids:
        return None
    placeholders = ','.join('?' for _ in member_ids)
    cursor.execute(
        f"SELECT id, name, username FROM chat_users WHERE id IN ({placeholders}) AND COALESCE(role, '') != 'team_system'",
        member_ids
    )
    found = {int(row['id']): dict(row) for row in cursor.fetchall()}
    for member_id in member_ids:
        if member_id not in found:
            return "One of the selected friends no longer exists"
        if chat_block_exists(cursor, actor_id, member_id):
            return "You can't add a blocked user to a group"
        if not chat_friendship_accepted(cursor, actor_id, member_id):
            return "You can only add friends who accepted your friend request"
    return found


@chat_bp.route('/groups', methods=['POST'])
@chat_token_required
def create_chat_group():
    """Create a group from accepted friends and add it to the inbox."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_create", f"user_{my_id}", max_requests=10, window_seconds=3600):
        return error_response("Too many groups created. Please try again later.", 429)

    data = json_dict_body(request)
    if not isinstance(data, dict):
        return error_response("Expected group details", 400)
    name = _clean_group_title(data.get('name') or data.get('title'))
    if len(name) < 2:
        return error_response("Group name must be at least 2 characters", 400)

    member_ids = _parse_group_member_ids(data.get('member_ids'), my_id)
    if member_ids is None:
        return error_response("Invalid group members", 400)
    if not member_ids:
        return error_response("Add at least one friend to create a group", 400)
    if len(member_ids) + 1 > MAX_GROUP_MEMBERS:
        return error_response(f"A group can have at most {MAX_GROUP_MEMBERS} members", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        members = _validate_group_friends(cursor, my_id, member_ids)
        if isinstance(members, str):
            return error_response(members, 403)

        room_key = f"GRP-{my_id}-{secrets.token_hex(6)}"
        e2e_secret = secrets.token_hex(32)
        cursor.execute(
            """INSERT INTO official_chat_rooms
               (user_id, user_two_id, room_key, title, status, room_type,
                last_message, last_message_at, e2e_secret)
               VALUES (?, NULL, ?, ?, 'active', 'group', 'Group created', CURRENT_TIMESTAMP, ?)""",
            (my_id, room_key, name, e2e_secret)
        )
        room_id = cursor.lastrowid
        if not room_id:
            row = cursor.execute(
                "SELECT id FROM official_chat_rooms WHERE room_key = ? LIMIT 1",
                (room_key,),
            ).fetchone()
            room_id = int(row['id']) if row else None
        if not room_id:
            conn.rollback()
            return error_response("Could not create the group", 500)
        cursor.execute(
            """INSERT INTO official_chat_group_members
               (room_id, user_id, role, added_by) VALUES (?, ?, 'admin', ?)""",
            (room_id, my_id, my_id)
        )
        for member_id in member_ids:
            cursor.execute(
                """INSERT INTO official_chat_group_members
                   (room_id, user_id, role, added_by) VALUES (?, ?, 'member', ?)""",
                (room_id, member_id, my_id)
            )

        actor = request.chat_user.get('username') or f"user_{my_id}"
        _insert_group_notifications(
            cursor, room_id, member_ids,
            f"Added to {name}",
            f"@{actor} added you to the group \"{name}\""
        )
        record_group_event(cursor, room_id, 'created')
        conn.commit()

        conversation = _build_group_conversation(cursor, room_id, my_id)
        conn.commit()
        _broadcast_group_metadata_update(room_id, [my_id, *member_ids], action='created', actor_id=my_id)
        _dispatch_chat_pushes(
            member_ids,
            f"Added to {name}",
            f"@{actor} added you to the group \"{name}\"",
            f"/chat?room={room_id}",
            f"group-added-{room_id}",
        )
        return success_response({
            'group': _group_details(cursor, room_id, my_id),
            'conversation': conversation
        }, "Group created", 201)
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>', methods=['GET'])
@chat_token_required
def get_chat_group(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        group.update(group_tools(cursor, room_id, my_id))
        return success_response(group, "Group retrieved")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/tools', methods=['POST'])
@chat_token_required
def change_group_tools(room_id):
    uid = request.chat_user['user_id']
    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return error_response('Expected a group action', 400)
    if not check_chat_rate_limit('group_tools', f'user_{uid}', max_requests=60, window_seconds=60):
        return error_response('Too many group updates. Try again shortly.', 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        # Authorize against current membership in the same transaction as
        # the change. In particular, a late vote cannot hit a replacement poll.
        cursor.execute("BEGIN IMMEDIATE")
        room, allowed = get_chat_room_for_user(cursor, room_id, uid)
        if not allowed or room.get('room_type') != 'group':
            conn.rollback()
            return error_response('Group unavailable', 404)
        apply_group_action(cursor, room, uid, data)
        if data['action'] in ('transfer', 'pin', 'unpin', 'poll', 'close_poll'):
            record_group_event(cursor, room_id, data['action'])
        transfer = data['action'] == 'transfer'
        members = _group_member_ids(cursor, room_id) if transfer else []
        conn.commit()
        if transfer:
            _broadcast_group_metadata_update(room_id, members, action='owner_changed', actor_id=uid)
        else:
            # The room only gets an invalidation. Votes and private results
            # never travel in a broadcast or an inbox notification.
            broadcast_supabase_chat_event([(f'chat_room_{room_id}', 'group_tools_updated', {'room_id': room_id})])
        return success_response({'room_id': room_id}, 'Group updated')
    except GroupActionError as exc:
        conn.rollback()
        return error_response(str(exc), exc.status)
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>', methods=['PATCH'])
@chat_token_required
def rename_chat_group(room_id):
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    name = _clean_group_title(data.get('name') or data.get('title'))
    if len(name) < 2:
        return error_response("Group name must be at least 2 characters", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        if not _group_member_is_admin(cursor, room_id, my_id):
            return error_response("Only group admins can rename this group", 403)

        cursor.execute("UPDATE official_chat_rooms SET title = ? WHERE id = ?", (name, room_id))
        member_ids = _group_member_ids(cursor, room_id)
        if group['title'] != name:
            record_group_event(cursor, room_id, 'renamed')
        conn.commit()
        _broadcast_group_metadata_update(room_id, member_ids, action='renamed', actor_id=my_id)
        return success_response(_group_details(cursor, room_id, my_id), "Group renamed")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/avatar', methods=['PATCH'])
@chat_token_required
def update_chat_group_avatar(room_id):
    """Set or clear the group picture. Admins only.

    The image itself is uploaded through /chat/upload (kind=avatar); this
    endpoint stores the resulting media URL on the group room.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_avatar", f"user_{my_id}", max_requests=20, window_seconds=300):
        return error_response("Too many group picture updates. Please wait a moment.", 429)
    data = json_dict_body(request)
    avatar = str(data.get('avatar') or '').strip()
    if avatar and not _is_safe_media_or_avatar_url(avatar):
        return error_response("Invalid group picture URL", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        if not _group_member_is_admin(cursor, room_id, my_id):
            return error_response("Only group admins can change the group picture", 403)
        if avatar:
            ok, media_err = _validate_media_ref_ownership(
                cursor,
                avatar,
                my_id,
                allow_existing_url=group.get('avatar'),
                require_avatar_prefix_for_aged=True,
            )
            if not ok:
                return error_response(media_err or "Invalid group picture URL", 403)

        cursor.execute(
            "UPDATE official_chat_rooms SET avatar = ? WHERE id = ?",
            (avatar or None, room_id)
        )
        member_ids = _group_member_ids(cursor, room_id)
        record_group_event(cursor, room_id, 'avatar_updated')
        conn.commit()
        _broadcast_group_metadata_update(room_id, member_ids, action='avatar_updated', actor_id=my_id)
        return success_response(
            _group_details(cursor, room_id, my_id),
            "Group picture updated" if avatar else "Group picture removed"
        )
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/settings', methods=['PATCH'])
@chat_token_required
def update_chat_group_settings(room_id):
    """Update admin-controlled group settings (description, posting/add rules).

    Only admins can change these. Fields not present in the request keep their
    current value, so old clients and partial updates stay compatible.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_settings", f"user_{my_id}", max_requests=30, window_seconds=300):
        return error_response("Too many group setting updates. Please wait a moment.", 429)
    data = json_dict_body(request)
    if not isinstance(data, dict):
        return error_response("Expected group details", 400)
    updates = {}
    if 'description' in data:
        updates['description'] = _clean_group_description(data.get('description'))
    if 'only_admins_post' in data:
        updates['only_admins_post'] = 1 if _coerce_group_setting_bool(data.get('only_admins_post')) else 0
    if 'members_can_add' in data:
        updates['members_can_add'] = 1 if _coerce_group_setting_bool(data.get('members_can_add')) else 0
    if not updates:
        return error_response("No group settings provided", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        if not _group_member_is_admin(cursor, room_id, my_id):
            return error_response("Only group admins can change group settings", 403)

        assignments = ', '.join(f"{column} = ?" for column in updates)
        cursor.execute(
            f"UPDATE official_chat_rooms SET {assignments} WHERE id = ?",
            (*updates.values(), room_id)
        )
        member_ids = _group_member_ids(cursor, room_id)
        actor = request.chat_user.get('username') or f"user_{my_id}"
        other_member_ids = [uid for uid in member_ids if not same_id_check(uid, my_id)]
        if other_member_ids:
            changed = []
            if 'description' in updates:
                changed.append('description')
            if 'only_admins_post' in updates:
                changed.append('who can send messages')
            if 'members_can_add' in updates:
                changed.append('who can add members')
            _insert_group_notifications(
                cursor, room_id, other_member_ids,
                f"{group['title']} settings updated",
                f"@{actor} updated {' and '.join(changed)} in \"{group['title']}\""
            )
        for key, value in updates.items():
            if group.get(key) != value:
                code = key if key == 'description' else f"{key}_{int(value)}"
                record_group_event(cursor, room_id, code)
        conn.commit()
        _broadcast_group_metadata_update(room_id, member_ids, action='settings_updated', actor_id=my_id)
        return success_response(_group_details(cursor, room_id, my_id), "Group settings updated")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/members/<int:member_id>/role', methods=['PATCH'])
@chat_token_required
def update_chat_group_member_role(room_id, member_id):
    """Promote a member to admin or demote an admin back to member.

    The creator keeps admin rights for the life of the group, and an admin
    cannot change their own role (so a group always has a reachable admin).
    """
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    if not isinstance(data, dict):
        return error_response("Expected group details", 400)
    role = str(data.get('role') or '').strip().lower()
    if role not in ('admin', 'member'):
        return error_response("Role must be 'admin' or 'member'", 400)
    if same_id_check(member_id, my_id):
        return error_response("You can't change your own role", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        if not _group_member_is_admin(cursor, room_id, my_id):
            return error_response("Only group admins can change member roles", 403)
        if same_id_check(group.get('creator_id'), member_id):
            return error_response("The group creator is always an admin", 400)

        cursor.execute(
            "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        member = cursor.fetchone()
        if not member:
            return error_response("This person is not in the group", 404)

        if (member['role'] or 'member') == role:
            return success_response(_group_details(cursor, room_id, my_id), "Role already set")

        cursor.execute(
            "UPDATE official_chat_group_members SET role = ? WHERE room_id = ? AND user_id = ?",
            (role, room_id, member_id)
        )
        if role == 'admin':
            title = f"You are now an admin of {group['title']}"
            message = f"@{request.chat_user.get('username') or my_id} made you an admin of \"{group['title']}\""
        else:
            title = f"Admin rights removed in {group['title']}"
            message = f"You are no longer an admin of \"{group['title']}\""
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, ?, ?, ?)""",
            (member_id, room_id, title[:120], message[:500])
        )
        member_ids = _group_member_ids(cursor, room_id)
        record_group_event(cursor, room_id, 'promoted' if role == 'admin' else 'demoted')
        conn.commit()
        _broadcast_group_metadata_update(room_id, member_ids, action='role_updated', actor_id=my_id)
        return success_response(_group_details(cursor, room_id, my_id), "Member role updated")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/members', methods=['POST'])
@chat_token_required
def add_chat_group_members(room_id):
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_add_member", f"user_{my_id}", max_requests=30, window_seconds=3600):
        return error_response("Too many member changes. Please try again later.", 429)

    data = json_dict_body(request)
    if not isinstance(data, dict):
        return error_response("Expected group details", 400)
    new_ids = _parse_group_member_ids(data.get('member_ids'), my_id)
    if not new_ids:
        return error_response("Select at least one friend to add", 400)
    if len(new_ids) >= MAX_GROUP_MEMBERS:
        return error_response(f"A group can have at most {MAX_GROUP_MEMBERS} members", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        is_admin = _group_member_is_admin(cursor, room_id, my_id)
        if not is_admin and not group.get('members_can_add'):
            return error_response("Only group admins can add members", 403)

        existing_ids = set(_group_member_ids(cursor, room_id))
        new_ids = [uid for uid in new_ids if uid not in existing_ids]
        if not new_ids:
            return error_response("Those friends are already in this group", 400)
        if len(existing_ids) + len(new_ids) > MAX_GROUP_MEMBERS:
            return error_response(f"A group can have at most {MAX_GROUP_MEMBERS} members", 400)

        members = _validate_group_friends(cursor, my_id, new_ids)
        if isinstance(members, str):
            return error_response(members, 403)

        cursor.execute(
            "SELECT COALESCE(MAX(id), 0) AS max_id FROM official_chat_messages WHERE room_id = ?",
            (room_id,)
        )
        joined_at_id = int(cursor.fetchone()['max_id'] or 0)
        for member_id in new_ids:
            cursor.execute(
                """INSERT INTO official_chat_group_members
                   (room_id, user_id, role, added_by) VALUES (?, ?, 'member', ?)""",
                (room_id, member_id, my_id)
            )
            # New members see prior history but start with zero unread instead of
            # inheriting every old message as an unread badge.
            if joined_at_id:
                cursor.execute(
                    """INSERT OR REPLACE INTO official_chat_read_state
                       (room_id, user_id, last_read_id, visible_last_read_id, last_delivered_id, updated_at) VALUES (?, ?, ?, ?, ?, ?)""",
                    (room_id, member_id, joined_at_id, joined_at_id, joined_at_id, int(time.time()))
                )

        actor = request.chat_user.get('username') or f"user_{my_id}"
        _insert_group_notifications(
            cursor, room_id, new_ids,
            f"Added to {group['title']}",
            f"@{actor} added you to the group \"{group['title']}\""
        )
        all_member_ids = _group_member_ids(cursor, room_id)
        record_group_event(cursor, room_id, 'members_added')
        conn.commit()
        _broadcast_group_metadata_update(room_id, all_member_ids, action='members_added', actor_id=my_id)
        _dispatch_chat_pushes(
            new_ids,
            f"Added to {group['title']}",
            f"@{actor} added you to the group \"{group['title']}\"",
            f"/chat?room={room_id}",
            f"group-added-{room_id}",
        )
        return success_response(_group_details(cursor, room_id, my_id), "Members added")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/members/<int:member_id>', methods=['DELETE'])
@chat_token_required
def remove_chat_group_member(room_id, member_id):
    my_id = request.chat_user['user_id']
    if member_id == my_id:
        return error_response("Use leave group to remove yourself", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        group = _group_details(cursor, room_id, my_id)
        if not group:
            return error_response("Group not found or you are not a member", 404)
        if not _group_member_is_admin(cursor, room_id, my_id):
            return error_response("Only group admins can remove members", 403)
        if same_id_check(group.get('creator_id'), member_id):
            return error_response("The group creator cannot be removed", 400)

        cursor.execute(
            "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        member = cursor.fetchone()
        if not member:
            return error_response("This person is not in the group", 404)

        cursor.execute(
            "DELETE FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_read_state WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_room_deliveries WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_message_saves WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        cursor.execute(
            "DELETE FROM chat_typing WHERE room_id = ? AND user_id = ?",
            (room_id, member_id)
        )
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, ?, ?, ?)""",
            (member_id, room_id, f"Removed from {group['title']}",
             f"You were removed from the group \"{group['title']}\"")
        )
        remaining_ids = _group_member_ids(cursor, room_id)
        now_gc_ts = int(time.time())
        left_group_calls = cursor.execute(
            """UPDATE official_chat_group_call_participants
                  SET state = 'left'
                WHERE user_id = ? AND state IN ('invited', 'joined')
                  AND group_call_id IN (
                      SELECT id FROM official_chat_group_calls WHERE room_id = ? AND state != 'ended'
                  )
               RETURNING group_call_id""",
            (member_id, room_id),
        ).fetchall()
        affected_calls = {int(r['group_call_id']) for r in left_group_calls}
        for gcid in affected_calls:
            _group_call_maybe_end(cursor, gcid, now_gc_ts)
        record_group_event(cursor, room_id, 'member_removed')
        conn.commit()
        for gcid in affected_calls:
            _group_call_broadcast(remaining_ids, "group_call_participant_left", {
                "group_call_id": gcid, "room_id": room_id, "user_id": member_id,
            })
        _broadcast_group_metadata_update(room_id, [*remaining_ids, member_id], action='member_removed', actor_id=my_id)
        return success_response(_group_details(cursor, room_id, my_id), "Member removed")
    finally:
        conn.close()


@chat_bp.route('/groups/<int:room_id>/members/me', methods=['DELETE'])
@chat_token_required
def leave_chat_group(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        cursor.execute("SELECT * FROM official_chat_rooms WHERE id = ? AND room_type = 'group'", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Group not found", 404)
        room = dict(row)
        cursor.execute(
            "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        member = cursor.fetchone()
        if not member:
            return error_response("You are not a member of this group", 403)

        cursor.execute(
            "DELETE FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_read_state WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_room_deliveries WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        cursor.execute(
            "DELETE FROM official_chat_message_saves WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        cursor.execute(
            "DELETE FROM chat_typing WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )

        new_creator_id = None
        if same_id_check(room.get('user_id'), my_id):
            cursor.execute(
                """SELECT user_id FROM official_chat_group_members
                   WHERE room_id = ?
                   ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, joined_at ASC, user_id ASC
                   LIMIT 1""",
                (room_id,)
            )
            next_member = cursor.fetchone()
            if next_member:
                new_creator_id = int(next_member['user_id'])
                cursor.execute(
                    "UPDATE official_chat_rooms SET user_id = ? WHERE id = ?",
                    (new_creator_id, room_id)
                )
                cursor.execute(
                    "UPDATE official_chat_group_members SET role = 'admin' WHERE room_id = ? AND user_id = ?",
                    (room_id, new_creator_id)
                )
                cursor.execute(
                    """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
                       VALUES (?, ?, ?, ?)""",
                    (new_creator_id, room_id, f"You are now admin of {room['title']}",
                     f"@{request.chat_user.get('username') or my_id} left the group. You are now the admin.")
                )
            else:
                # Nobody left: retire the room so it disappears from every inbox.
                cursor.execute("DELETE FROM official_chat_group_tools WHERE room_id = ?", (room_id,))
                cursor.execute(
                    "UPDATE official_chat_rooms SET status = 'deleted' WHERE id = ?",
                    (room_id,)
                )
        remaining_ids = _group_member_ids(cursor, room_id)
        now_gc_ts = int(time.time())
        left_group_calls = cursor.execute(
            """UPDATE official_chat_group_call_participants
                  SET state = 'left'
                WHERE user_id = ? AND state IN ('invited', 'joined')
                  AND group_call_id IN (
                      SELECT id FROM official_chat_group_calls WHERE room_id = ? AND state != 'ended'
                  )
               RETURNING group_call_id""",
            (my_id, room_id),
        ).fetchall()
        affected_calls = {int(r['group_call_id']) for r in left_group_calls}
        for gcid in affected_calls:
            _group_call_maybe_end(cursor, gcid, now_gc_ts)
        if remaining_ids:
            record_group_event(cursor, room_id, 'member_left')
        else:
            cursor.execute('DELETE FROM official_chat_group_events WHERE room_id=?', (room_id,))
        conn.commit()
        for gcid in affected_calls:
            _group_call_broadcast(remaining_ids, "group_call_participant_left", {
                "group_call_id": gcid, "room_id": room_id, "user_id": my_id,
            })
        _broadcast_group_metadata_update(room_id, [*remaining_ids, my_id], action='member_left', actor_id=my_id)
        return success_response(
            {'room_id': room_id, 'new_creator_id': new_creator_id},
            "Left group"
        )
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/messages', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def get_room_messages(room_id):
    """Get all messages for a specific chat room, marking incoming messages as read."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        room_dict, can_access = get_chat_room_for_user(cursor, room_id, my_id)
        if not room_dict:
            return error_response("Chat room not found", 404)
        if not can_access:
            return error_response("Access denied to this chat room", 403)

        is_group_room = room_dict.get('room_type') == 'group'
        other_id = None if is_group_room else (
            room_dict.get('user_two_id') if room_dict['user_id'] == my_id else room_dict['user_id']
        )
        peer_pubkey = None
        if other_id:
            cursor.execute("SELECT public_key FROM chat_users WHERE id = ?", (other_id,))
            peer_row = cursor.fetchone()
            if peer_row and peer_row['public_key']:
                peer_pubkey = peer_row['public_key']

        e2e_sec = room_dict.get('e2e_secret')
        if not e2e_sec:
            e2e_sec = secrets.token_hex(32)
            cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_sec, room_id))
            conn.commit()
            room_dict['e2e_secret'] = e2e_sec

        # Per-user clear watermark: messages the caller already cleared stay
        # hidden for them only (the other participant keeps the history).
        cursor.execute(
            "SELECT cleared_upto_id FROM official_chat_room_clears WHERE room_id = ? AND user_id = ?",
            (room_id, request.chat_user['user_id'])
        )
        cleared_row = cursor.fetchone()
        cleared_upto = (cleared_row['cleared_upto_id'] if cleared_row else 0) or 0

        # Pagination / incremental polling: without this every 4s poll (and
        # every send) transferred the ENTIRE room history, which gets slow and
        # expensive as a conversation grows.
        after_id = request.args.get('after_id', type=int)
        before_id = request.args.get('before_id', type=int)
        limit = request.args.get('limit', type=int) or 200
        limit = max(1, min(limit, 500))

        msg_columns = CHAT_MESSAGE_COLUMNS
        hidden_filter = "AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)"
        if after_id is not None:
            # Polling: only what arrived after the client's newest message.
            cursor.execute(
                f"""SELECT {msg_columns} FROM official_chat_messages
                    WHERE room_id = ? AND id > ? AND id > ? {hidden_filter}
                    ORDER BY id ASC LIMIT ?""",
                (room_id, after_id, cleared_upto, my_id, limit)
            )
            raw_messages = cursor.fetchall()
        elif before_id is not None:
            # Older page (scroll up). Newest-first internally, ascending to UI.
            cursor.execute(
                f"""SELECT {msg_columns} FROM official_chat_messages
                    WHERE room_id = ? AND id < ? AND id > ? {hidden_filter}
                    ORDER BY id DESC LIMIT ?""",
                (room_id, before_id, cleared_upto, my_id, limit)
            )
            raw_messages = list(reversed(cursor.fetchall()))
        else:
            # Initial open: the newest page only, oldest -> newest.
            cursor.execute(
                f"""SELECT {msg_columns} FROM official_chat_messages
                    WHERE room_id = ? AND id > ? {hidden_filter}
                    ORDER BY id DESC LIMIT ?""",
                (room_id, cleared_upto, my_id, limit)
            )
            raw_messages = list(reversed(cursor.fetchall()))

        cursor.execute("SELECT public_key FROM chat_users WHERE id = ?", (my_id,))
        me_key_row = cursor.fetchone()
        my_pubkey = me_key_row['public_key'] if me_key_row and me_key_row['public_key'] else None

        my_ghost = get_ghost_settings_for_user(cursor, my_id)
        hide_receipts = bool(my_ghost.get('hide_read_receipts'))

        messages = [dict(m) for m in raw_messages]
        _attach_message_reactions(cursor, messages, my_id)
        group_other_count, group_min_read = 0, 0
        group_del_other_count, group_min_delivered = 0, 0
        peer_last_delivered_id = 0
        has_own_user_msg = any(m.get('user_id') == my_id and (m.get('sender_type') or 'user') == 'user' for m in messages)
        if has_own_user_msg:
            if is_group_room:
                if not hide_receipts:
                    group_other_count, group_min_read = _group_min_visible_read_state(cursor, room_id, my_id)
                group_del_other_count, group_min_delivered = _group_min_delivered_state(cursor, room_id, my_id)
            elif other_id:
                cursor.execute(
                    """SELECT MAX(COALESCE(last_delivered_id, 0), COALESCE(last_read_id, 0)) AS del_id
                       FROM official_chat_read_state WHERE room_id = ? AND user_id = ?""",
                    (room_id, other_id),
                )
                del_row = cursor.fetchone()
                peer_last_delivered_id = int(del_row['del_id'] or 0) if del_row else 0
        for m in messages:
            msg_text = str(m.get('message') or '')
            m['e2e_secret'] = e2e_sec if msg_text.startswith('enc:v1:') else None
            m['contact_public_key'] = peer_pubkey
            if m.get('user_id') == my_id:
                m['sender_public_key'] = my_pubkey
                m['recipient_public_key'] = peer_pubkey
                if (m.get('sender_type') or 'user') == 'user':
                    if is_group_room:
                        m['is_read'] = 1 if (not hide_receipts and group_other_count > 0 and m['id'] <= group_min_read) else 0
                        m['is_delivered'] = 1 if (m['is_read'] or (group_del_other_count > 0 and m['id'] <= group_min_delivered)) else 0
                    else:
                        m['is_delivered'] = 1 if (m.get('is_read') or m['id'] <= peer_last_delivered_id) else 0
            else:
                m['sender_public_key'] = peer_pubkey
                m['recipient_public_key'] = my_pubkey
            _sanitize_chat_message(m, viewer_id=my_id, viewer_hide_receipts=hide_receipts)

        # Mark messages sent by others as read. SKIPPED for history-pagination
        # fetches (before_id): the viewer is scrolling OLDER content they
        # already knew about — flipping every unread message in the room (and
        # jumping the read watermark to the newest id) reported the peer's
        # ticks as ✓✓ for content that was never displayed.
        if before_id is None:
            needs_read_update = bool(raw_messages) or (after_id is None)
            if not needs_read_update:
                cursor.execute(
                    """SELECT 1 FROM official_chat_messages
                       WHERE room_id = ? AND is_read = 0
                         AND (user_id != ? OR sender_type != 'user')
                       LIMIT 1""",
                    (room_id, my_id)
                )
                needs_read_update = cursor.fetchone() is not None

            if needs_read_update:
                cursor.execute(
                    """UPDATE official_chat_messages SET is_read = 1, receipt_hidden = ?
                       WHERE room_id = ? AND is_read = 0
                         AND (user_id != ? OR sender_type != 'user')""",
                    (1 if hide_receipts else 0, room_id, my_id)
                )

                # Read receipts: remember how far the caller has read so the sender's
                # realtime loop can turn its ticks into ✓✓ for exactly those messages.
                # Staff-authored rows (sender_type) carry the viewer's own user_id,
                # so authorship — not user_id — decides what counts as incoming.
                cursor.execute(
                    """SELECT MAX(id) AS max_id FROM official_chat_messages
                       WHERE room_id = ? AND (user_id != ? OR sender_type != 'user')""",
                    (room_id, my_id)
                )
                read_row = cursor.fetchone()
                max_read_id = int(read_row['max_id'] or 0) if read_row else 0
                if max_read_id:
                    _record_room_read_progress(
                        cursor, room_id, my_id, max_read_id, int(time.time()), hide_receipt=hide_receipts
                    )

                # Read receipts are best-effort: a stream that was rolled back while it
                # sat idle must not turn a successful history fetch into a 500 (the
                # production log shows exactly that failure on this endpoint).
                try:
                    conn.commit()
                    _notify_user_social_event(my_id)
                    if not hide_receipts and other_id:
                        _notify_user_social_event(other_id)
                except Exception as commit_err:
                    if not is_transient_db_error(commit_err):
                        raise
                    logger.warning("Read-state commit failed, served history anyway: %s", commit_err)
            elif e2e_sec and not room_dict.get('e2e_secret'):
                # Already committed above when e2e_secret was backfilled.
                pass

        resp = make_response(success_response(messages, "Messages retrieved"))
        resp.headers['X-Chat-Cleared-Upto'] = str(int(cleared_upto or 0))
        return resp
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/read', methods=['POST'])
@chat_token_required
def mark_chat_room_read(room_id):
    """Mark incoming messages in a room as read and persist the read receipt."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    max_id = data.get('max_id')

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, can_access = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not can_access:
            return error_response("Access denied", 403)

        is_group_room = room.get('room_type') == 'group'
        my_ghost = get_ghost_settings_for_user(cursor, my_id)
        hide_receipts = bool(my_ghost.get('hide_read_receipts'))
        now = int(time.time())
        if max_id:
            cursor.execute(
                """UPDATE official_chat_messages SET is_read = 1, receipt_hidden = ?
                   WHERE room_id = ? AND id <= ? AND is_read = 0
                     AND (user_id != ? OR sender_type != 'user')""",
                (1 if hide_receipts else 0, room_id, max_id, my_id)
            )
            _record_room_read_progress(cursor, room_id, my_id, max_id, now, hide_receipt=hide_receipts)
        else:
            cursor.execute(
                """UPDATE official_chat_messages SET is_read = 1, receipt_hidden = ?
                   WHERE room_id = ? AND is_read = 0
                     AND (user_id != ? OR sender_type != 'user')""",
                (1 if hide_receipts else 0, room_id, my_id)
            )
            cursor.execute(
                """SELECT COALESCE(MAX(id), 0) AS max_id FROM official_chat_messages
                   WHERE room_id = ? AND (user_id != ? OR sender_type != 'user')""",
                (room_id, my_id)
            )
            last_id = cursor.fetchone()['max_id'] or 0
            if last_id:
                _record_room_read_progress(cursor, room_id, my_id, last_id, now, hide_receipt=hide_receipts)
        # Clear message notifications belonging to this room once the user has
        # opened/read it, while leaving official Team Updates untouched.
        cursor.execute(
            f"""UPDATE official_chat_notifications SET is_read = 1
                WHERE user_id = ? AND room_id = ? AND is_read = 0
                  AND NOT COALESCE(({_TEAM_UPDATE}), 0)""",
            (my_id, room_id)
        )
        conn.commit()
        _notify_user_social_event(my_id)
        if not hide_receipts and not is_group_room:
            peer_id = room.get('user_two_id') if room.get('user_id') == my_id else room.get('user_id')
            if peer_id:
                _notify_user_social_event(peer_id)
        return success_response({'room_id': room_id}, "Marked as read")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/delivered', methods=['POST'])
def mark_chat_room_delivered(room_id):
    """Persist device-level message delivery so sender gets double ticks even when app is closed.

    Accepts either:
      - A normal authenticated chat session (Bearer JWT or auth cookie), OR
      - A stateless HMAC `delivery_token` bound to `(room_id, recipient_id, message_id)`
        sent in the push payload so killed Android/Web Push handlers can ack
        delivery without touching refresh tokens or E2EE keys.
    """
    data = json_dict_body(request)
    raw_max_id = data.get('max_id')
    delivery_token = data.get('delivery_token')
    try:
        requested_id = int(raw_max_id) if raw_max_id is not None else 0
    except (TypeError, ValueError):
        return error_response("Invalid message id", 400)

    ack_user_id = None
    using_delivery_token = False
    auth_header = request.headers.get("Authorization", "")
    token = None
    if auth_header:
        parts = auth_header.split(" ", 1)
        if len(parts) == 2 and parts[1].strip():
            token = parts[1].strip()
    if not token:
        token = request.cookies.get("chat_token") or request.cookies.get("token")
    jwt_payload = None
    if token:
        try:
            decoded = jwt.decode(token, get_secret_key(), algorithms=["HS256"])
            if decoded.get("type") == "official_chat":
                session_fid = decoded.get("fid")
                if not (session_fid and _is_chat_session_revoked(session_fid)):
                    jwt_payload = decoded
        except Exception:
            jwt_payload = None

    parsed_del_tok = None
    conn = get_db()
    try:
        cursor = conn.cursor()
        if jwt_payload is not None:
            cand_uid = jwt_payload.get("user_id") or jwt_payload.get("id")
            if cand_uid:
                auth_row = _get_cached_chat_auth(cand_uid)
                if auth_row is None:
                    auth_row = cursor.execute(
                        "SELECT role, is_active, min_token_iat, created_at FROM chat_users WHERE id = ? AND COALESCE(role, '') != 'team_system'",
                        (cand_uid,),
                    ).fetchone()
                    if auth_row is not None:
                        _set_cached_chat_auth(cand_uid, auth_row)
                issued_at = jwt_payload.get('iat')
                if auth_row and auth_row['is_active'] and not (auth_row['min_token_iat'] and issued_at and issued_at < auth_row['min_token_iat']):
                    ack_user_id = int(cand_uid)

        if ack_user_id is None:
            if not delivery_token or requested_id <= 0:
                return error_response("Official Chat authentication required", 401)
            parsed_del_tok = _verify_delivery_token(delivery_token, room_id, requested_id)
            if not parsed_del_tok:
                return error_response("Invalid delivery token", 401)
            using_delivery_token = True

        if using_delivery_token:
            cursor.execute(
                "SELECT id, room_type, user_id, user_two_id FROM official_chat_rooms WHERE id = ? LIMIT 1",
                (room_id,),
            )
            rm_row = cursor.fetchone()
            if not rm_row:
                return error_response("Chat room not found", 404)
            if rm_row['room_type'] == 'group':
                cursor.execute(
                    "SELECT user_id FROM official_chat_group_members WHERE room_id = ?",
                    (room_id,),
                )
                candidates = [int(r['user_id']) for r in cursor.fetchall()]
            else:
                candidates = [
                    int(u) for u in (rm_row['user_id'], rm_row['user_two_id']) if u is not None
                ]
            for cid in candidates:
                if _check_delivery_token_for_user(parsed_del_tok, room_id, cid, requested_id):
                    ack_user_id = cid
                    break
            if ack_user_id is None:
                return error_response("Invalid delivery token", 401)

        room, can_access = get_chat_room_for_user(cursor, room_id, ack_user_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not can_access:
            return error_response("Access denied", 403)

        is_group_room = room.get('room_type') == 'group'
        other_id = None if is_group_room else (
            room['user_two_id'] if same_id_check(room['user_id'], ack_user_id) else room['user_id']
        )

        cursor.execute(
            """SELECT COALESCE(MAX(id), 0) AS max_id FROM official_chat_messages
               WHERE room_id = ? AND (user_id != ? OR sender_type != 'user')""",
            (room_id, ack_user_id),
        )
        max_row = cursor.fetchone()
        highest_incoming = int(max_row['max_id'] or 0) if max_row else 0
        target_id = min(requested_id, highest_incoming) if requested_id > 0 else highest_incoming
        if target_id <= 0:
            return success_response({'room_id': room_id, 'last_delivered_id': 0}, "No incoming messages")

        cursor.execute(
            """SELECT COALESCE(last_delivered_id, 0) AS del_id
               FROM official_chat_read_state WHERE room_id = ? AND user_id = ?""",
            (room_id, ack_user_id),
        )
        prev_row = cursor.fetchone()
        prev_delivered = int(prev_row['del_id'] or 0) if prev_row else 0
        if target_id > prev_delivered:
            _record_room_delivery_progress(cursor, room_id, ack_user_id, target_id, int(time.time()))
            conn.commit()
            broadcast_items = [
                (
                    f"chat_room_{room_id}",
                    "delivery_receipt",
                    {
                        "user_id": ack_user_id,
                        "room_id": room_id,
                        "last_delivered_id": target_id,
                    },
                )
            ]
            if other_id:
                broadcast_items.append(
                    (
                        f"chat_user_{other_id}",
                        "delivery_receipt",
                        {
                            "user_id": ack_user_id,
                            "room_id": room_id,
                            "last_delivered_id": target_id,
                        },
                    )
                )
                _notify_user_social_event(other_id)
            broadcast_supabase_chat_event(broadcast_items)
            return success_response({'room_id': room_id, 'last_delivered_id': target_id}, "Marked as delivered")
        return success_response({'room_id': room_id, 'last_delivered_id': prev_delivered}, "Already delivered")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/messages', methods=['POST'])
@chat_token_required
def send_room_message(room_id):
    """Send a message, retrying once after a transient remote-DB failure.

    Turso can drop a stream after the message write but before/while the
    response is produced. The client sees a 500 or its 35s timeout and retries;
    without an idempotency key that produced duplicate bubbles. The retry is
    only safe when the client supplied ``client_message_id`` (all current
    builds do), because the implementation returns the already-committed row
    instead of inserting it again.
    """
    # Latency probe: a send that takes seconds pinpoints a stalled DB stage in
    # the Railway logs instead of only showing up as a client 35s timeout.
    g._jdlx_send_started = time.monotonic()
    try:
        return _send_room_message_impl(room_id)
    except Exception as exc:
        data = json_dict_body(request)
        client_message_id = str(data.get('client_message_id') or '').strip()
        if not client_message_id or not is_transient_db_error(exc):
            raise
        logger.warning("Retrying message send after transient DB error: %s", exc)
        # Drop and close the stale/poisoned request-scoped DB wrapper so the
        # idempotent retry opens a fresh connection.
        reset_request_db()
        g._jdlx_send_retried = True
        return _send_room_message_impl(room_id)


def _sender_changed(payload, authenticated_id):
    # Both participants can post to the same room. A retry with a different
    # session must never turn one participant's draft into the other's send.
    # Older clients omit this check. Only the session supplies the author.
    return ('expected_sender_id' in payload
            and str(payload['expected_sender_id']).strip() != str(authenticated_id))


def _send_room_message_impl(room_id):
    """Send a message inside a specific 1-to-1 or group room."""
    my_id = request.chat_user['user_id']
    is_new_account = _is_new_chat_account(request.chat_user.get('created_at'))
    data = json_dict_body(request)
    if _sender_changed(data, my_id):
        return error_response("Account changed. Check your account before sending again.", 409)
    message_text = (data.get('message') or '').strip()
    media_url = data.get('media_url')
    if media_url is not None:
        media_url = str(media_url).strip() or None
        if media_url and not _is_safe_media_or_avatar_url(media_url):
            return error_response("Invalid media URL", 400)
    message_type = data.get('message_type', 'text')
    client_message_id = str(data.get('client_message_id') or '').strip()[:128]
    # View-once only ever applies to a photo/video that actually has media;
    # anything else silently stores as a normal message (no new error path
    # on the send hot path for existing clients).
    view_once = 1 if (
        data.get('view_once') in (1, True, '1')
        and media_url
        and str(message_type or '') in ('image', 'photo', 'video')
    ) else 0

    if not message_text and not media_url:
        return error_response("Message text or media is required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room_dict, can_access = get_chat_room_for_user(cursor, room_id, my_id)
        if not room_dict:
            return error_response("Chat room not found", 404)
        if not can_access:
            return error_response("Access denied to this chat room", 403)
        if media_url:
            ok, media_err = _validate_media_ref_ownership(cursor, media_url, my_id)
            if not ok:
                return error_response(media_err or "Invalid media URL", 403)

        is_group_room = room_dict.get('room_type') == 'group'
        if (
            is_group_room
            and room_dict.get('only_admins_post')
            and not _group_member_is_admin(cursor, room_id, my_id)
        ):
            return error_response("Only group admins can send messages in this group", 403)
        recipient_id = None
        if room_dict.get('user_two_id') and not is_group_room:
            recipient_id = room_dict['user_two_id'] if room_dict['user_id'] == my_id else room_dict['user_id']

        # Safety: direct messages require BOTH an accepted friendship and no
        # block in either direction. Group access is enforced by membership
        # above and deliberately skips the 1-to-1 friendship gate. The safety
        # flags and both profiles come back in one statement — this used to be
        # three sequential round-trips on every send.
        cursor.execute(
            """SELECT
                 EXISTS(SELECT 1 FROM chat_blocks
                        WHERE (blocker_id = ? AND blocked_id = ?)
                           OR (blocker_id = ? AND blocked_id = ?)) AS blocked,
                 EXISTS(SELECT 1 FROM official_chat_friend_requests
                        WHERE ((sender_id = ? AND receiver_id = ?)
                            OR (sender_id = ? AND receiver_id = ?))
                          AND status = 'accepted') AS friends,
                 me.name AS my_name,
                 me.username AS my_username,
                 me.public_key AS my_pubkey,
                 peer.public_key AS peer_pubkey
               FROM chat_users me
               LEFT JOIN chat_users peer ON peer.id = ?
               WHERE me.id = ?""",
            (my_id, recipient_id, recipient_id, my_id,
             my_id, recipient_id, recipient_id, my_id,
             recipient_id, my_id)
        )
        profile_row = cursor.fetchone()
        if recipient_id:
            if profile_row and profile_row['blocked']:
                return error_response(
                    "You can't message this user. Unblock or ask them to unblock you.",
                    403
                )
            if not profile_row or not profile_row['friends']:
                return error_response(
                    "You can only message someone after they accept your friend request.",
                    403
                )

        my_name = profile_row['my_name'] if profile_row and profile_row['my_name'] else 'Friend'
        my_username = profile_row['my_username'] if profile_row and profile_row['my_username'] else f"user_{my_id}"
        my_pubkey = profile_row['my_pubkey'] if profile_row and profile_row['my_pubkey'] else None
        peer_pubkey = profile_row['peer_pubkey'] if profile_row and profile_row['peer_pubkey'] else None

        e2e_sec = room_dict.get('e2e_secret')
        if not e2e_sec:
            e2e_sec = secrets.token_hex(32)
            cursor.execute("UPDATE official_chat_rooms SET e2e_secret = ? WHERE id = ?", (e2e_sec, room_id))
            conn.commit()
            room_dict['e2e_secret'] = e2e_sec

        started = getattr(g, '_jdlx_send_started', None) or time.monotonic()
        after_prepare = time.monotonic()

        def existing_send_response(row):
            """Return a previously committed send for the same client key."""
            created = dict(row)
            _sanitize_chat_message(created)
            created['reactions'] = []
            created['sender_public_key'] = my_pubkey
            created['recipient_public_key'] = peer_pubkey
            created['contact_public_key'] = peer_pubkey
            created['e2e_secret'] = (
                e2e_sec if str(created.get('message') or '').startswith('enc:v1:') else None
            )
            return success_response([created], "Message already sent")

        # Insert user message. Idempotency is enforced by the unique index on
        # (room_id, user_id, client_message_id) + ON CONFLICT DO NOTHING, so a
        # client retry never creates a second bubble. The pre-INSERT SELECT is
        # gone: it cost a Turso round-trip on EVERY send just to cover the rare
        # retry, and the conflict branch below handles that case instead.

        # Reply/quote target must belong to this same room.
        reply_to_id = data.get('reply_to_id')
        if reply_to_id is not None:
            try:
                reply_to_id = int(reply_to_id)
            except (TypeError, ValueError):
                return error_response("Invalid reply target", 400)
            cursor.execute(
                "SELECT id FROM official_chat_messages WHERE id = ? AND room_id = ?",
                (reply_to_id, room_id)
            )
            if not cursor.fetchone():
                return error_response("Reply target not found in this chat", 400)

        # Rate limiting is applied only now, after every read. It used to run
        # first, which opened a write transaction before the room/profile/reply
        # reads and held Turso's single write lock across all of them (~0.6s
        # each). Concurrent sends and presence heartbeats queued behind that
        # lock for tens of seconds, which the client saw as "Timed out after
        # 35s". Keeping it next to the INSERT keeps the lock held for one short
        # burst instead. A retry must not consume a second budget for the same
        # logical message.
        if not getattr(g, '_jdlx_send_retried', False):
            budgets = [("send_message", f"user_{my_id}", 40, 60)]
            if is_new_account:
                budgets.append(("new_account_send", f"user_{my_id}", 300, 3600))
            # commit=False: the counter rides along in the message transaction
            # below, saving one Turso round-trip on every send.
            if not check_chat_rate_limits(budgets, commit=False):
                return error_response("You are sending messages too fast. Please slow down.", 429)
            # A failed limiter write can reset the shared request connection.
            # Continue the already-authorized send on a usable cursor.
            if conn.is_closed:
                conn = get_db()
                cursor = conn.cursor()

        sender_display = (my_name or my_username or 'Friend').strip()
        is_encrypted = message_text.startswith(('enc:v1:', 'enc:v2:'))
        if is_encrypted:
            # Keep the ciphertext as the inbox preview. The server still cannot
            # read it, while the two clients can decrypt it for a real preview.
            preview = message_text
            notif_text = "Sent you a chat"
        else:
            preview = (message_text[:60] + '...') if len(message_text) > 60 else message_text
            notif_text = message_text or "Sent you a chat"

        # Group members are read before the write transaction so membership
        # lookups never sit inside the write lock either.
        group_member_ids = []
        group_push_title = ''
        group_push_body = ''
        if is_group_room:
            group_push_title = room_dict.get('title') or 'Group'
            group_push_body = f"{sender_display}: {notif_text}"
            group_member_ids = [
                member_id for member_id in _group_member_ids(cursor, room_id)
                if not same_id_check(member_id, my_id)
            ]

        # Build the response row from known values instead of SELECT-ing the
        # row back: one less Turso round-trip on every send, identical shape.
        now_ts = int(time.time())
        created_at_value = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
        stored_message = message_text or "Sent an attachment"
        # fetchall(), not fetchone(): libsql leaves a RETURNING statement
        # "in progress" until its rows are exhausted, and the later commit()
        # then fails with "SQL statements in progress" (a 500 on send).
        inserted_rows = cursor.execute(
            """INSERT INTO official_chat_messages 
               (room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read, username, reply_to_id, updated_at, created_at, client_message_id, view_once)
               VALUES (?, ?, 'user', ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(room_id, user_id, client_message_id) DO NOTHING
               RETURNING id""",
            (room_id, my_id, my_name, stored_message, media_url, message_type, my_username, reply_to_id, now_ts, created_at_value, client_message_id or None, view_once)
        ).fetchall()
        inserted = inserted_rows[0] if inserted_rows else None
        if not inserted:
            # A concurrent retry won the unique-key race: return its row and
            # skip the room bump/notifications/pushes for this attempt.
            if client_message_id:
                cursor.execute(
                    """SELECT id, room_id, user_id, sender_type, sender_name, message,
                              media_url, message_type, is_read, created_at, username,
                              reply_to_id, deleted, edited_at, updated_at, archived, client_message_id,
                              view_once, view_once_consumed_at
                       FROM official_chat_messages
                       WHERE room_id = ? AND user_id = ? AND client_message_id = ?
                       LIMIT 1""",
                    (room_id, my_id, client_message_id)
                )
                already_sent = cursor.fetchone()
                if already_sent:
                    # Commit the limiter counter taken above (the message write
                    # itself was a no-op thanks to ON CONFLICT DO NOTHING).
                    conn.commit()
                    return existing_send_response(already_sent)
            return error_response("Message could not be saved", 500)
        new_msg_id = inserted['id'] if hasattr(inserted, 'keys') else inserted[0]
        after_insert = time.monotonic()

        cursor.execute(
            """UPDATE official_chat_rooms 
               SET last_message = ?, last_message_at = CURRENT_TIMESTAMP 
               WHERE id = ?""",
            (preview or "Attachment", room_id)
        )

        # Notify recipient in direct chat (peer public key was fetched with
        # the sender profile above — no extra round-trip here).
        if recipient_id:
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
                   VALUES (?, ?, ?, ?)""",
                (recipient_id, room_id, sender_display, notif_text)
            )

        # Group rooms have no single recipient: every other member gets an
        # inbox notification (and, after commit, an OS push) for the message.
        # The member list was read before the write transaction opened.
        if is_group_room:
            _insert_group_notifications(
                cursor, room_id, group_member_ids, group_push_title, group_push_body
            )

        conn.commit()
        _notify_room_event(room_id)
        if recipient_id:
            _notify_user_social_event(recipient_id)
        if group_member_ids:
            _notify_user_social_event(*group_member_ids)
        after_commit = time.monotonic()
        total_ms = (after_commit - started) * 1000
        if total_ms >= 2000:
            logger.warning(
                "Slow chat send room=%s user=%s total=%.0fms pre=%.0fms insert=%.0fms rest=%.0fms",
                room_id, my_id, total_ms,
                (after_prepare - started) * 1000,
                (after_insert - after_prepare) * 1000,
                (after_commit - after_insert) * 1000,
            )

        # OS notifications while the recipient's app is closed: Web Push for
        # browsers and FCM for the packaged Android app. Best-effort and off the
        # request thread so slow push HTTP never delays the message.
        chat_push_extra = {
            'type': 'chat_message',
            'room_id': str(room_id),
            'message_id': str(new_msg_id),
            'sender_id': str(my_id),
            'sender_name': sender_display,
            'is_group': '1' if is_group_room else '0',
            'message_type': str(message_type or 'text'),
            'has_media': '1' if media_url else '0',
        }
        if is_group_room:
            chat_push_extra['room_title'] = group_push_title
        if is_encrypted and len(message_text) <= 1400:
            chat_push_extra['cipher_message'] = message_text
            if not is_group_room and my_pubkey:
                chat_push_extra['sender_public_key'] = my_pubkey

        if recipient_id:
            try:
                from notifications.notification_service import send_chat_push, send_chat_device_push
                push_title = sender_display
                push_url = f"/chat?room={room_id}"
                dm_extra = {
                    **chat_push_extra,
                    'recipient_id': str(recipient_id),
                    'title': push_title,
                    'body': notif_text,
                    'delivery_token': _sign_delivery_token(room_id, recipient_id, new_msg_id),
                }
                submit_push_task(
                    send_chat_push,
                    recipient_id,
                    push_title,
                    notif_text,
                    push_url,
                    f"chat-room-{room_id}",
                    extra=dm_extra,
                )
                submit_push_task(
                    send_chat_device_push,
                    recipient_id,
                    push_title,
                    notif_text,
                    push_url,
                    data=dm_extra,
                    tag=f"chat-room-{room_id}",
                    respect_rich_capability=True,
                )
            except Exception as push_err:
                logger.warning("Chat message push skipped: %s", push_err)

        if group_member_ids:
            group_extra = {
                **chat_push_extra,
                'title': group_push_title,
                'body': group_push_body,
            }
            _dispatch_chat_pushes(
                group_member_ids,
                group_push_title,
                group_push_body,
                f"/chat?room={room_id}",
                f"chat-room-{room_id}",
                extra_data=group_extra,
                respect_rich_capability=True,
            )

        # Return ONLY the message just created. Sending used to reply with the
        # whole room history, so each send re-downloaded the conversation.
        created = {
            'id': new_msg_id,
            'room_id': room_id,
            'user_id': my_id,
            'sender_type': 'user',
            'sender_name': my_name,
            'message': stored_message,
            'media_url': media_url,
            'message_type': message_type,
            'is_read': 0,
            'created_at': created_at_value,
            'username': my_username,
            'reply_to_id': reply_to_id,
            'deleted': 0,
            'edited_at': None,
            'updated_at': now_ts,
            'client_message_id': client_message_id or None,
            'view_once': view_once,
            'view_once_consumed_at': None,
        }
        created['reactions'] = []
        created['sender_public_key'] = my_pubkey
        created['recipient_public_key'] = peer_pubkey
        created['contact_public_key'] = peer_pubkey
        created['e2e_secret'] = e2e_sec if message_text.startswith('enc:v1:') else None
        _sanitize_chat_message(created)

        # Instant Server-Side Realtime Broadcast via Supabase (<30ms)
        # Guarantees recipient receives message immediately even if sender's client socket was sleeping
        broadcast_items = [
            (f"chat_room_{room_id}", "new_message", created)
        ]
        if recipient_id:
            broadcast_items.append((
                f"chat_user_{recipient_id}",
                "incoming_chat",
                {
                    "room_id": room_id,
                    "sender_id": my_id,
                    "message_id": new_msg_id
                }
            ))
        for member_id in group_member_ids:
            broadcast_items.append((
                f"chat_user_{member_id}",
                "incoming_chat",
                {
                    "room_id": room_id,
                    "sender_id": my_id,
                    "message_id": new_msg_id
                }
            ))
        broadcast_supabase_chat_event(broadcast_items)
        return success_response([created], "Message sent")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# FRIEND REQUESTS & SOCIAL COMMUNITY ENDPOINTS
# -----------------------------------------------------------------------------

def _chat_social_revision(cursor, my_id):
    """Lightweight fingerprint check (2 queries) used between long-poll sleeps."""
    cursor.execute(
        """SELECT id, status, updated_at FROM official_chat_friend_requests
           WHERE sender_id = ? OR receiver_id = ?""",
        (my_id, my_id)
    )
    signature = "|".join(
        f"{r['id']}:{r['status']}:{r['updated_at']}" for r in cursor.fetchall()
    )

    # Realtime inbox awareness: track newest incoming message across user's rooms
    # so messages trigger instant delivery even when user is browsing the conversation list.
    # Direct rooms are owned through user_id/user_two_id; group rooms through
    # official_chat_group_members. Without the group arm, a group message never
    # bumped this revision, so the inbox long-poll stayed asleep for groups.
    cursor.execute(
        """SELECT MAX(m.id) AS max_id, COUNT(m.id) AS unread
           FROM official_chat_messages m
           JOIN official_chat_rooms r ON m.room_id = r.id
           LEFT JOIN official_chat_room_clears cc
             ON cc.room_id = m.room_id AND cc.user_id = ?
           LEFT JOIN official_chat_read_state grs
             ON grs.room_id = m.room_id AND grs.user_id = ?
           WHERE (
                   (COALESCE(r.room_type, 'direct') != 'group' AND m.is_read = 0 AND (r.user_id = ? OR r.user_two_id = ?))
                   OR (r.room_type = 'group' AND COALESCE(r.status, 'active') != 'deleted' AND EXISTS (
                         SELECT 1 FROM official_chat_group_members gm
                         WHERE gm.room_id = r.id AND gm.user_id = ?
                       ) AND m.id > COALESCE(grs.last_read_id, 0))
                 )
             AND (m.user_id != ? OR m.sender_type != 'user')
             AND COALESCE(m.deleted, 0) = 0
             AND m.id > COALESCE(cc.cleared_upto_id, 0)
             AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)""",
        (my_id, my_id, my_id, my_id, my_id, my_id, my_id)
    )
    msg_state = cursor.fetchone()
    max_msg_id = (msg_state['max_id'] if msg_state else 0) or 0
    unread_msgs = (msg_state['unread'] if msg_state else 0) or 0
    signature += f"|msg:{max_msg_id}:{unread_msgs}"

    cursor.execute(
        """SELECT r.id, COALESCE(r.title, '') AS title, COALESCE(r.avatar, '') AS avatar,
                  COALESCE(r.status, 'active') AS status, COALESCE(gm.role, 'member') AS role,
                  (SELECT COUNT(*) FROM official_chat_group_members gm2 WHERE gm2.room_id = r.id) AS cnt
           FROM official_chat_group_members gm
           JOIN official_chat_rooms r ON r.id = gm.room_id
           WHERE gm.user_id = ? AND r.room_type = 'group'
           ORDER BY r.id ASC""",
        (my_id,),
    )
    group_rows = cursor.fetchall()
    if group_rows:
        signature += "|grp:" + ",".join(
            f"{g['id']}:{g['title']}:{g['avatar']}:{g['status']}:{g['role']}:{g['cnt']}"
            for g in group_rows
        )

    cursor.execute(
        """SELECT
               (SELECT COUNT(*) || ':' || COALESCE(SUM(cleared_upto_id), 0)
                FROM official_chat_room_clears WHERE user_id = ?) AS clr_sig,
               (SELECT COUNT(*) FROM chat_message_hides WHERE user_id = ?) AS hide_cnt""",
        (my_id, my_id),
    )
    clear_sig_row = cursor.fetchone()
    if clear_sig_row:
        signature += f"|clr:{clear_sig_row['clr_sig']}:{clear_sig_row['hide_cnt']}"

    cursor.execute(
        """SELECT COALESCE(MAX(id), 0) AS max_notif_id,
                  COALESCE(SUM(CASE WHEN is_read = 0 THEN 1 ELSE 0 END), 0) AS unread_notifs
           FROM official_chat_notifications
           WHERE user_id = ?""",
        (my_id,)
    )
    notif_state = cursor.fetchone()
    max_notif_id = (notif_state['max_notif_id'] if notif_state else 0) or 0
    unread_notifs = (notif_state['unread_notifs'] if notif_state else 0) or 0
    signature += f"|notif:{max_notif_id}:{unread_notifs}"
    return (
        max_msg_id,
        unread_msgs,
        hashlib.sha1(signature.encode()).hexdigest()[:16],
    )


def _chat_social_state(cursor, my_id, roster=None):
    """Snapshot of friends + friend requests, with a revision fingerprint.

    Shared shape with /friends; the revision changes on every new request,
    accept or decline so the realtime poll can return immediately.
    """
    cursor.execute(
        """SELECT fr.id AS request_id,
                  CASE WHEN fr.sender_id = ? THEN fr.receiver_id ELSE fr.sender_id END AS friend_id,
                  u.name, u.username, u.profile_image
           FROM official_chat_friend_requests fr
           JOIN chat_users u ON u.id = CASE WHEN fr.sender_id = ? THEN fr.receiver_id ELSE fr.sender_id END
           WHERE (fr.sender_id = ? OR fr.receiver_id = ?)
             AND fr.status = 'accepted'
             AND COALESCE(u.role, '') != 'team_system'
           ORDER BY fr.updated_at DESC""",
        (my_id, my_id, my_id, my_id)
    )
    friends = [dict(row) for row in cursor.fetchall()]

    cursor.execute(
        """SELECT fr.id AS request_id, fr.created_at, u.id AS user_id, u.name, u.username, u.profile_image
           FROM official_chat_friend_requests fr
           JOIN chat_users u ON u.id = fr.sender_id
           WHERE fr.receiver_id = ?
             AND fr.status = 'pending'
             AND COALESCE(u.role, '') != 'team_system'
           ORDER BY fr.created_at DESC""",
        (my_id,)
    )
    incoming = [dict(row) for row in cursor.fetchall()]

    cursor.execute(
        """SELECT fr.id AS request_id, fr.created_at, u.id AS user_id, u.name, u.username, u.profile_image
           FROM official_chat_friend_requests fr
           JOIN chat_users u ON u.id = fr.receiver_id
           WHERE fr.sender_id = ?
             AND fr.status = 'pending'
             AND COALESCE(u.role, '') != 'team_system'
           ORDER BY fr.created_at DESC""",
        (my_id,)
    )
    outgoing = [dict(row) for row in cursor.fetchall()]

    max_msg_id, unread_msgs, revision = _chat_social_revision(cursor, my_id)

    state = {
        'pending_count': len(incoming),
        'unread_messages': unread_msgs,
        'latest_message_id': max_msg_id,
        'revision': revision,
    }
    # The wake-up revision includes unread counts but misses profile changes.
    # Only omit lists when this account's actual ordered rows match. Fingerprint
    # before re-signing media, and refresh signed URLs at least once an hour.
    if roster is not None:
        has_images = any(row.get('profile_image') for group in (friends, incoming, outgoing) for row in group)
        media_epoch = int(time.time()) // 3600 if has_images else 0
        rows = json.dumps([my_id, media_epoch, friends, incoming, outgoing],
                          separators=(',', ':'), default=str).encode()
        state['roster'] = hashlib.sha256(rows).hexdigest()[:24]
        if roster == state['roster']:
            state['roster_unchanged'] = True
            return state

    for items in (friends, incoming, outgoing):
        for item in items:
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
    state.update(friends=friends, incoming_requests=incoming, outgoing_requests=outgoing)
    return state


@chat_bp.route('/social/events', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_social_events():
    """Long-poll friend requests/accepts so they land instantly.

    Returns as soon as the caller's friendship revision changes (new request,
    accept, decline) or after `timeout` seconds. Without this the UI only
    learned about a request on the next 30-second list refresh.
    """
    my_id = request.chat_user['user_id']
    if not _check_memory_rate_limit("social_events", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many realtime checks. Please slow down.", 429)

    since = (request.args.get('since') or '').strip()
    roster = request.args.get('roster')
    try:
        timeout = max(1, min(int(request.args.get('timeout', 3)), 4))
    except (TypeError, ValueError):
        timeout = 3

    deadline = time.time() + timeout
    conn = get_db()
    hub_key = (_db_namespace(), int(my_id))
    single_worker = _is_single_worker_mode()
    wait_entry, _ = _USER_SOCIAL_HUB.acquire(hub_key) if single_worker else (None, 0)
    try:
        cursor = conn.cursor()
        while True:
            seen_seq = _USER_SOCIAL_HUB.current_seq(wait_entry) if wait_entry is not None else 0
            if not since:
                state = _chat_social_state(cursor, my_id, roster)
                state['server_time'] = int(time.time())
                return success_response(state, "Social state retrieved")

            _, _, revision = _chat_social_revision(cursor, my_id)
            if revision != since:
                state = _chat_social_state(cursor, my_id, roster)
                state['server_time'] = int(time.time())
                return success_response(state, "Social state retrieved")

            remaining = deadline - time.time()
            if remaining <= 0:
                state = _chat_social_state(cursor, my_id, roster)
                state['server_time'] = int(time.time())
                msg = "Social state retrieved" if state['revision'] != since else "No social changes"
                return success_response(state, msg)

            # Same as the room long-poll: never sleep while holding a pooled
            # connection, or a handful of idle clients starve every slot.
            release = getattr(conn, 'release', None)
            if callable(release):
                release()
            if wait_entry is not None:
                _USER_SOCIAL_HUB.wait(wait_entry, seen_seq, remaining)
            else:
                time.sleep(min(1.5, max(0.1, remaining)))
            if callable(release):
                conn = get_db()
                cursor = conn.cursor()
            if wait_entry is not None and time.time() >= deadline:
                state = _chat_social_state(cursor, my_id, roster)
                state['server_time'] = int(time.time())
                msg = "Social state retrieved" if state['revision'] != since else "No social changes"
                return success_response(state, msg)
    finally:
        if wait_entry is not None:
            _USER_SOCIAL_HUB.release(hub_key, wait_entry)
        conn.close()


@chat_bp.route('/friends', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def get_chat_friends_and_requests():
    """Get accepted friends, incoming friend requests, and outgoing requests."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()

        # 1. Accepted Friends
        cursor.execute(
            """SELECT fr.id AS request_id, 
                      CASE WHEN fr.sender_id = ? THEN fr.receiver_id ELSE fr.sender_id END AS friend_id,
                      u.name, u.username, u.profile_image,
                      CASE WHEN u.last_seen_at >= datetime('now', '-90 seconds') THEN 1 ELSE 0 END AS is_online
               FROM official_chat_friend_requests fr
               JOIN chat_users u ON u.id = CASE WHEN fr.sender_id = ? THEN fr.receiver_id ELSE fr.sender_id END
               WHERE (fr.sender_id = ? OR fr.receiver_id = ?) AND fr.status = 'accepted' AND COALESCE(u.role, '') != 'team_system'
               ORDER BY fr.updated_at DESC""",
            (my_id, my_id, my_id, my_id)
        )
        friends = []
        for f in cursor.fetchall():
            item = dict(f)
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
            friends.append(item)
        ghost_map = get_ghost_settings_map(cursor, [my_id, *[f['friend_id'] for f in friends]])
        my_ghost = ghost_map[int(my_id)]
        my_hide_online = bool(my_ghost.get('hide_online_status'))
        for f in friends:
            fg = ghost_map.get(int(f['friend_id']), {})
            if my_hide_online or fg.get('hide_online_status'):
                f['is_online'] = 0

        # 2. Incoming Requests
        cursor.execute(
            """SELECT fr.id AS request_id, fr.created_at, u.id AS user_id, u.name, u.username, u.profile_image
               FROM official_chat_friend_requests fr
               JOIN chat_users u ON u.id = fr.sender_id
               WHERE fr.receiver_id = ? AND fr.status = 'pending' AND COALESCE(u.role, '') != 'team_system'
               ORDER BY fr.created_at DESC""",
            (my_id,)
        )
        incoming = []
        for r in cursor.fetchall():
            item = dict(r)
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
            incoming.append(item)

        # 3. Outgoing Requests
        cursor.execute(
            """SELECT fr.id AS request_id, fr.created_at, u.id AS user_id, u.name, u.username, u.profile_image
               FROM official_chat_friend_requests fr
               JOIN chat_users u ON u.id = fr.receiver_id
               WHERE fr.sender_id = ? AND fr.status = 'pending' AND COALESCE(u.role, '') != 'team_system'
               ORDER BY fr.created_at DESC""",
            (my_id,)
        )
        outgoing = []
        for r in cursor.fetchall():
            item = dict(r)
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
            outgoing.append(item)

        return success_response({
            'friends': friends,
            'my_ghost_settings': {**my_ghost, 'updated_at': format_utc_iso(my_ghost.get('updated_at'))},
            'incoming_requests': incoming,
            'outgoing_requests': outgoing,
            'pending_count': len(incoming)
        }, "Friends retrieved")
    finally:
        conn.close()


def _friend_id(value):
    """Accept JSON integers and decimal strings within SQLite's rowid range."""
    if isinstance(value, str):
        value = value.strip()
        if not re.fullmatch(r'[0-9]{1,19}', value):
            return None
        value = int(value)
    return value if type(value) is int and 0 < value < 2**63 else None


@chat_bp.route('/friends/request', methods=['POST'])
@chat_token_required
def send_chat_friend_request():
    """Send a friend request by target_user_id or username."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("friend_request", f"user_{my_id}", max_requests=20, window_seconds=300):
        return error_response("Too many friend requests. Please wait a few minutes.", 429)
    data = json_dict_body(request)
    raw_id = data.get('target_user_id')
    if raw_id is None or raw_id == '':
        raw_id = data.get('receiver_id')
    target_user_id = _friend_id(raw_id)
    target_username = data.get('username')
    if raw_id not in (None, '') and target_user_id is None:
        return error_response("Invalid target user", 400)
    if target_username is not None and not isinstance(target_username, str):
        return error_response("Invalid username", 400)
    target_username = (target_username or '').strip().lstrip('@').lower()

    conn = get_db()
    try:
        cursor = conn.cursor()
        if target_user_id:
            cursor.execute("SELECT id FROM chat_users WHERE COALESCE(role, '') != 'team_system' AND COALESCE(is_active, 1) = 1 AND id = ?", (target_user_id,))
        elif target_username:
            cursor.execute("SELECT id FROM chat_users WHERE COALESCE(role, '') != 'team_system' AND COALESCE(is_active, 1) = 1 AND LOWER(username) = ?", (target_username,))
        else:
            return error_response("Target user or username required", 400)

        target = cursor.fetchone()
        if not target:
            return error_response("User not found", 404)

        target_id = target['id']

        if target_id == my_id:
            return error_response("You cannot send a friend request to yourself", 400)

        # The unique constraint is directional. Serialize the pair lookup and
        # write so simultaneous Add taps see each other and follow mutual accept.
        cursor.execute("BEGIN IMMEDIATE")
        if chat_block_exists(cursor, my_id, target_id):
            conn.rollback()
            return error_response("You can't send a friend request to this user.", 403)

        # Check existing connection
        cursor.execute(
            """SELECT id, sender_id, receiver_id, status 
               FROM official_chat_friend_requests 
               WHERE (sender_id = ? AND receiver_id = ?) OR (sender_id = ? AND receiver_id = ?)
               ORDER BY status = 'accepted' DESC, status = 'pending' DESC, id DESC LIMIT 1""",
            (my_id, target_id, target_id, my_id)
        )
        existing = cursor.fetchone()
        if existing:
            ex_dict = dict(existing)
            if ex_dict['status'] == 'accepted':
                conn.rollback()
                return success_response({'status': 'friends'}, "You are already connected as friends!")
            elif ex_dict['status'] == 'declined':
                # A declined request must not block the pair forever: remove the
                # old row and let this attempt create a fresh pending request.
                cursor.execute(
                    "DELETE FROM official_chat_friend_requests WHERE id = ?",
                    (ex_dict['id'],)
                )
            elif ex_dict['sender_id'] == my_id:
                conn.rollback()
                return success_response({'status': 'pending', 'request_id': ex_dict['id']}, "Friend request already sent!")
            else:
                # Target user had already sent us a request! Auto-accept it!
                cursor.execute(
                    """UPDATE official_chat_friend_requests SET status = 'accepted', updated_at = CURRENT_TIMESTAMP
                       WHERE id = ? AND status = 'pending'""",
                    (ex_dict['id'],)
                )
                if cursor.rowcount == 0:
                    conn.rollback()
                    return error_response("This friend request has already changed. Please refresh.", 409)
                get_or_create_direct_room(conn, my_id, target_id)
                conn.commit()
                _notify_user_social_event(my_id, target_id)
                broadcast_supabase_chat_event([(
                    f"chat_user_{target_id}",
                    "friend_event",
                    {'from_user_id': my_id, 'action': 'accept'}
                )])
                return success_response({'status': 'friends'}, "Mutual connection! You are now friends.")

        cursor.execute(
            """INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status)
               VALUES (?, ?, 'pending')""",
            (my_id, target_id)
        )
        req_id = cursor.lastrowid

        # Notify recipient
        my_uname = request.chat_user.get('username') or f"user_{my_id}"
        my_sender_label = (request.chat_user.get('name') or my_uname).strip()
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, title, message)
               VALUES (?, 'New Friend Request', ?)""",
            (target_id, f"{my_sender_label} sent you a friend request on Official Chat!")
        )
        conn.commit()
        _notify_user_social_event(my_id, target_id)
        broadcast_supabase_chat_event([(
            f"chat_user_{target_id}",
            "friend_event",
            {'from_user_id': my_id, 'action': 'request'}
        )])

        # Best-effort OS push so the recipient sees the request even when the
        # Chat app is closed. Runs off-thread: push HTTP is slow and must never
        # delay or fail the friend-request response. The service worker skips
        # showing it when a visible Chat tab already got the in-app toast.
        try:
            from notifications.notification_service import send_chat_push, send_chat_device_push
            push_args = (
                target_id,
                "New friend request",
                f"{my_sender_label} wants to connect on JDLX Chat",
                "/chat?open=requests",
            )
            submit_push_task(send_chat_push, *push_args, f"friend-request-{req_id}")
            submit_push_task(send_chat_device_push, *push_args)
        except Exception as push_err:
            logger.warning("Chat friend-request push skipped: %s", push_err)

        return success_response({'request_id': req_id, 'status': 'pending'}, "Friend request sent successfully!")
    finally:
        conn.close()


@chat_bp.route('/friends/respond', methods=['POST'])
@chat_token_required
def respond_chat_friend_request():
    """Accept or decline an incoming friend request."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    request_id = _friend_id(data.get('request_id'))
    action = data.get('action')
    action = action.strip().lower() if isinstance(action, str) else ''

    if not request_id or action not in ('accept', 'decline'):
        return error_response("Valid request_id and action ('accept' or 'decline') required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # Only the first response can decide a pending request. Another device
        # may have answered it while this client's request sheet was open.
        decision = 'accepted' if action == 'accept' else 'declined'
        changed = cursor.execute(
            """UPDATE official_chat_friend_requests SET status = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND receiver_id = ? AND status = 'pending'
                 AND sender_id NOT IN (SELECT id FROM chat_users WHERE role = 'team_system')
               RETURNING sender_id""",
            (decision, request_id, my_id),
        ).fetchone()
        if not changed:
            previous = cursor.execute(
                """SELECT sender_id, status FROM official_chat_friend_requests
                   WHERE id = ? AND receiver_id = ?
                     AND sender_id NOT IN (SELECT id FROM chat_users WHERE role = 'team_system')""",
                (request_id, my_id),
            ).fetchone()
            if not previous:
                return error_response("Friend request not found", 404)
            if previous['status'] != decision:
                return error_response("This friend request was already answered.", 409)
            # A retry after a lost response gets the original outcome without
            # inserting another notification or broadcasting the decision again.
            data = {'status': decision}
            if action == 'accept':
                data['room_id'] = get_or_create_direct_room(conn, my_id, previous['sender_id'])['id']
            return success_response(data, "Friend request already answered.")

        sender_id = changed['sender_id']
        if action == 'accept':
            room = get_or_create_direct_room(conn, my_id, sender_id)

            my_uname = request.chat_user.get('username') or f"user_{my_id}"
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
                   VALUES (?, ?, 'Friend Request Accepted', ?)""",
                (sender_id, room['id'], f"@{my_uname} accepted your friend request. You can now chat!")
            )
            conn.commit()
            _notify_user_social_event(my_id, sender_id)
            broadcast_supabase_chat_event([(
                f"chat_user_{sender_id}",
                "friend_event",
                {'from_user_id': my_id, 'action': 'accept', 'room_id': room['id']}
            )])
            return success_response({'status': 'accepted', 'room_id': room['id']}, "Friend request accepted! Chat ready.")
        else:
            conn.commit()
            _notify_user_social_event(my_id, sender_id)
            broadcast_supabase_chat_event([(
                f"chat_user_{sender_id}",
                "friend_event",
                {'from_user_id': my_id, 'action': 'decline'}
            )])
            return success_response({'status': 'declined'}, "Friend request declined")
    finally:
        conn.close()


@chat_bp.route('/friends/<int:target_id>', methods=['DELETE'])
@chat_token_required
@db_retry_on_transient
def remove_chat_friend(target_id):
    """Remove an accepted friendship without deleting the direct chat history."""
    my_id = request.chat_user['user_id']
    if target_id == my_id:
        return error_response("You cannot remove yourself as a friend", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        removed_rows = cursor.execute(
            """DELETE FROM official_chat_friend_requests
               WHERE status = 'accepted'
                 AND ? NOT IN (SELECT id FROM chat_users WHERE role = 'team_system')
                 AND ((sender_id = ? AND receiver_id = ?)
                   OR (sender_id = ? AND receiver_id = ?))
               RETURNING id""",
            (target_id, my_id, target_id, target_id, my_id),
        ).fetchall()
        removed = removed_rows[0] if removed_rows else None
        if not removed:
            return error_response("Friendship not found", 404)

        conn.commit()
        _notify_user_social_event(my_id, target_id)
        broadcast_supabase_chat_event([
            (f"chat_user_{my_id}", "friend_event", {'from_user_id': target_id, 'action': 'remove'}),
            (f"chat_user_{target_id}", "friend_event", {'from_user_id': my_id, 'action': 'remove'}),
        ])
        return success_response({'status': 'removed', 'friend_id': target_id}, "Friend removed")
    finally:
        conn.close()


@chat_bp.route('/invite-info', methods=['GET'])
@chat_token_required
def get_chat_invite_info():
    """Generates a shareable invite link & pre-filled text to invite contacts."""
    username = request.chat_user.get('username') or f"user_{request.chat_user['user_id']}"
    origin = CHAT_FRONTEND_URL or DEFAULT_CHAT_FRONTEND_URL
    invite_url = f"{origin}/chat/login?ref=@{username}"
    share_text = f"Hey! Chat with me on JDLX Chat – secure, encrypted messaging. Connect with my @{username} handle here: {invite_url}"
    return success_response({
        'username': username,
        'invite_url': invite_url,
        'share_text': share_text
    }, "Invite details generated")


@chat_bp.route('/auth/session', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_auth_session():
    """Verify active chat session and return current user and room state."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, name, username, email, phone, gender, date_of_birth, profile_image, role, bio,
                      CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
               FROM chat_users WHERE id = ?""",
            (user_id,)
        )
        user_row = cursor.fetchone()
        if not user_row:
            return error_response("User not found", 404)

        user_data = dict(user_row)
        if user_data.get('profile_image'):
            user_data['profile_image'] = refresh_media_url(user_data['profile_image'])
        room = get_or_create_chat_room(conn, user_id, user_data.get('name', 'Customer'))

        # Fetch unread notifications count
        cursor.execute(
            "SELECT COUNT(*) AS cnt FROM official_chat_notifications WHERE user_id = ? AND is_read = 0",
            (user_id,)
        )
        notif_cnt = cursor.fetchone()['cnt'] or 0

        return success_response({
            'user': user_data,
            'room': room,
            'unread_notifications_count': notif_cnt
        }, "Chat session active")
    finally:
        conn.close()


@chat_bp.route('/profile', methods=['GET', 'PUT'])
@chat_token_required
@db_retry_on_transient
def chat_user_profile():
    """Get or update current authenticated user's profile details."""
    user_id = request.chat_user['user_id']
    if request.method == 'PUT' and not check_chat_rate_limit("profile_update", f"user_{user_id}", max_requests=20, window_seconds=300):
        return error_response("Too many profile updates. Please try again later.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        if request.method == 'GET':
            cursor.execute(
                """SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active, bio, created_at, public_key,
                          CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
                   FROM chat_users WHERE id = ?""",
                (user_id,)
            )
            row = cursor.fetchone()
            if not row:
                return error_response("User not found", 404)
            profile_dict = dict(row)
            if profile_dict.get('profile_image'):
                profile_dict['profile_image'] = refresh_media_url(profile_dict['profile_image'])
            return success_response({"profile": profile_dict})

        # PUT: Update profile fields
        data = json_dict_body(request)
        for field in ('name', 'username', 'bio', 'gender', 'profile_image'):
            if data.get(field) is not None and not isinstance(data[field], str):
                return error_response(f"Invalid {field.replace('_', ' ')}.", 400)
        name = (data.get('name') or '').strip()
        raw_username = data.get('username')
        bio = (data.get('bio') or '').strip()
        gender = (data.get('gender') or '').strip().lower()
        profile_image = data.get('profile_image')

        cursor.execute("SELECT * FROM chat_users WHERE id = ?", (user_id,))
        current_user = cursor.fetchone()
        if not current_user:
            return error_response("User not found", 404)
        current_user = dict(current_user)

        # 1. Validate & sanitize Name
        if 'name' in data and not name:
            return error_response("Please enter a display name.", 400)
        if name:
            if len(name) > 80:
                name = name[:80]
        else:
            name = current_user.get('name') or 'Customer'

        # 2. Validate & sanitize Username if provided
        final_username = current_user.get('username')
        if 'username' in data and final_username and not (raw_username or '').strip():
            return error_response("Enter a username to replace your current one.", 400)
        if raw_username is not None and str(raw_username).strip():
            clean_u, u_err = clean_and_validate_chat_username(raw_username)
            if u_err or not clean_u:
                return error_response(u_err or "Invalid username handle.", 400)
            cursor.execute("SELECT id FROM chat_users WHERE LOWER(username) = ? AND id != ? LIMIT 1", (clean_u, user_id))
            if cursor.fetchone():
                return error_response(f"Username @{clean_u} is already taken by another user.", 409)
            final_username = clean_u

        # 3. Bio / Status (WhatsApp style about)
        if len(bio) > 200:
            bio = bio[:200]
        if not bio and 'bio' in data:
            bio = ''
        elif not bio:
            bio = current_user.get('bio') or ''

        # 4. Gender
        valid_genders = ('male', 'female', 'other', 'prefer_not_to_say')
        if gender and gender not in valid_genders:
            return error_response("Please select a valid gender.", 400)
        if gender not in valid_genders:
            gender = current_user.get('gender')

        # 4b. Date of Birth (private to owner; enforces 13+ policy whenever updated)
        date_of_birth, dob_err = _submitted_chat_dob(data, current=current_user.get('date_of_birth'))
        if dob_err:
            return error_response(dob_err, 400)

        # 5. Profile Image
        if 'profile_image' in data:
            profile_image = (str(profile_image).strip() or None) if profile_image is not None else None
            if profile_image and not _is_safe_media_or_avatar_url(profile_image):
                return error_response("Invalid profile image URL", 400)
            if profile_image:
                ok, media_err = _validate_media_ref_ownership(
                    cursor,
                    profile_image,
                    user_id,
                    allow_existing_url=current_user.get('profile_image'),
                    require_avatar_prefix_for_aged=True,
                )
                if not ok:
                    return error_response(media_err or "Invalid profile image URL", 403)

        # Only submitted columns belong to this edit. A concurrent bio save
        # must not write the avatar read before an upload committed.
        validated = {'name': name, 'username': final_username, 'bio': bio,
                     'gender': gender, 'profile_image': profile_image}
        updates = {column: value for column, value in validated.items() if column in data}
        if date_of_birth and date_of_birth != current_user.get('date_of_birth'):
            updates['date_of_birth'] = date_of_birth
        if updates:
            assignments = ', '.join(f"{column} = ?" for column in updates)
            cursor.execute(f"UPDATE chat_users SET {assignments} WHERE id = ?",
                           (*updates.values(), user_id))
        conn.commit()

        cursor.execute(
            """SELECT id, google_sub, email, phone, name, username, gender, date_of_birth, profile_image, role, is_active, bio, created_at, public_key,
                      CASE WHEN identity_backup IS NOT NULL AND TRIM(identity_backup) != '' THEN 1 ELSE 0 END AS has_key_backup
               FROM chat_users WHERE id = ?""",
            (user_id,)
        )
        updated_row = dict(cursor.fetchone())
        if updated_row.get('profile_image'):
            updated_row['profile_image'] = refresh_media_url(updated_row['profile_image'])
        return success_response({"message": "Profile updated successfully", "user": updated_row})
    finally:
        conn.close()


def _delete_chat_room_scope(cursor, room_id):
    """Delete a room and every row scoped to it (messages, calls, settings)."""
    # A direct chat can contain more messages than the database's bound
    # variable limit. Keep IDs in SQL and remove both participants' receipts.
    for table in ("chat_message_hides", "chat_message_reactions"):
        cursor.execute(
            f"DELETE FROM {table} WHERE message_id IN (SELECT id FROM official_chat_messages WHERE room_id = ?)",
            (room_id,),
        )
    cursor.execute("DELETE FROM official_chat_messages WHERE room_id = ?", (room_id,))
    for table in (
        "official_chat_message_saves",
        "official_chat_room_deliveries",
        "official_chat_group_tools",
        "official_chat_group_events",
        "official_chat_room_clears",
        "official_chat_read_state",
        "chat_typing",
        "official_chat_calls",
        "official_chat_live_locations",
        "chat_message_capsules",
        "chat_reconnect_room_state",
        "chat_reconnect_deliveries",
        "official_chat_notifications",
        "chat_safety_domain_reports",
    ):
        cursor.execute(f"DELETE FROM {table} WHERE room_id = ?", (room_id,))
    cursor.execute(
        """DELETE FROM official_chat_direct_poll_votes
           WHERE poll_row_id IN (SELECT id FROM official_chat_direct_polls WHERE room_id = ?)""",
        (room_id,),
    )
    cursor.execute("DELETE FROM official_chat_direct_polls WHERE room_id = ?", (room_id,))
    cursor.execute("DELETE FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
    cursor.execute(
        """DELETE FROM official_chat_group_call_signals
           WHERE group_call_id IN (SELECT id FROM official_chat_group_calls WHERE room_id = ?)""",
        (room_id,),
    )
    cursor.execute(
        """DELETE FROM official_chat_group_call_participants
           WHERE group_call_id IN (SELECT id FROM official_chat_group_calls WHERE room_id = ?)""",
        (room_id,),
    )
    cursor.execute("DELETE FROM official_chat_group_calls WHERE room_id = ?", (room_id,))
    cursor.execute("DELETE FROM official_chat_group_members WHERE room_id = ?", (room_id,))
    cursor.execute("DELETE FROM official_chat_rooms WHERE id = ?", (room_id,))


def delete_chat_account_data(cursor, user_id, *, removed_uploads=None):
    """Permanently remove a chat account and all of its personal data.

    Runs on the caller's connection so the whole deletion is one transaction.
    Shared group rooms survive: ownership passes to the earliest remaining
    member. Direct rooms, the user's messages and every user-scoped row are
    deleted. Returns the deleted user row (dict) or None when already gone.
    """
    user_id = int(user_id)
    cursor.execute(
        "SELECT id, email, phone, username, role FROM chat_users WHERE id = ?",
        (user_id,),
    )
    user_row = cursor.fetchone()
    if not user_row:
        return None
    user_row = dict(user_row)
    if (user_row.get('role') or '') == 'team_system':
        raise PermissionError('The JDLX Chat Team system account cannot be deleted.')

    # Direct rooms disappear with the account. Group rooms are handled below:
    # they survive as long as another member remains.
    cursor.execute(
        """SELECT id FROM official_chat_rooms
           WHERE COALESCE(room_type, 'direct') != 'group'
             AND (user_id = ? OR user_two_id = ?)""",
        (user_id, user_id),
    )
    rooms_to_delete = {int(row['id']) for row in cursor.fetchall()}

    cursor.execute(
        "SELECT room_id, role FROM official_chat_group_members WHERE user_id = ?",
        (user_id,),
    )
    group_memberships = [dict(row) for row in cursor.fetchall()]
    for membership in group_memberships:
        room_id = int(membership['room_id'])
        cursor.execute(
            """SELECT user_id FROM official_chat_group_members
               WHERE room_id = ? AND user_id != ?
               ORDER BY CASE WHEN role = 'admin' THEN 0 ELSE 1 END, joined_at ASC, user_id ASC
               LIMIT 1""",
            (room_id, user_id),
        )
        successor = cursor.fetchone()
        if not successor:
            rooms_to_delete.add(room_id)
            continue
        if (membership.get('role') or '') == 'admin':
            cursor.execute(
                "UPDATE official_chat_group_members SET role = 'admin' WHERE room_id = ? AND user_id = ?",
                (room_id, successor['user_id']),
            )
        cursor.execute(
            "UPDATE official_chat_rooms SET user_id = ? WHERE id = ? AND user_id = ?",
            (successor['user_id'], room_id, user_id),
        )
    cursor.execute(
        "UPDATE official_chat_group_members SET added_by = NULL WHERE added_by = ?",
        (user_id,),
    )

    for room_id in rooms_to_delete:
        _delete_chat_room_scope(cursor, room_id)

    # Messages authored by the user in surviving shared group rooms.
    # Use subqueries so accounts with >999 messages never hit SQLite variable limits.
    cursor.execute(
        "DELETE FROM chat_message_hides WHERE message_id IN (SELECT id FROM official_chat_messages WHERE user_id = ?)",
        (user_id,),
    )
    cursor.execute(
        "DELETE FROM chat_message_reactions WHERE message_id IN (SELECT id FROM official_chat_messages WHERE user_id = ?)",
        (user_id,),
    )
    cursor.execute(
        "DELETE FROM official_chat_message_saves WHERE message_id IN (SELECT id FROM official_chat_messages WHERE user_id = ?)",
        (user_id,),
    )
    cursor.execute(
        """UPDATE official_chat_group_tools SET pin_id=NULL, pin_until=NULL
           WHERE pin_id IN (SELECT id FROM official_chat_messages WHERE user_id = ?)""",
        (user_id,),
    )
    cursor.execute("DELETE FROM official_chat_room_deliveries WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_messages WHERE user_id = ?", (user_id,))

    cursor.execute("""UPDATE official_chat_group_tools SET poll_id=NULL,poll_creator=NULL,
                      poll_payload=NULL,poll_size=NULL,poll_until=NULL WHERE poll_creator=?""", (user_id,))
    # Room participation state.
    cursor.execute("DELETE FROM official_chat_message_saves WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_room_clears WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_read_state WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_typing WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_calls WHERE caller_id = ? OR callee_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM official_chat_live_locations WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_direct_poll_votes WHERE user_id = ?", (user_id,))
    cursor.execute(
        """DELETE FROM official_chat_direct_poll_votes
           WHERE poll_row_id IN (SELECT id FROM official_chat_direct_polls WHERE creator_id = ?)""",
        (user_id,),
    )
    cursor.execute("DELETE FROM official_chat_direct_polls WHERE creator_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_ludo_matches WHERE creator_id = ?", (user_id,))
    cursor.execute(
        "DELETE FROM official_chat_group_call_signals WHERE from_user_id = ? OR to_user_id = ?",
        (user_id, user_id),
    )
    cursor.execute("DELETE FROM official_chat_group_call_participants WHERE user_id = ?", (user_id,))
    cursor.execute("UPDATE official_chat_group_calls SET initiator_id = 0 WHERE initiator_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_message_capsules WHERE sender_id = ? OR recipient_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM chat_reconnect_room_state WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_reconnect_deliveries WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_group_members WHERE user_id = ?", (user_id,))

    # User-scoped profile, safety, social, notification and key material.
    cursor.execute("DELETE FROM chat_message_hides WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_message_reactions WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_blocks WHERE blocker_id = ? OR blocked_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM chat_reports WHERE reporter_id = ? OR reported_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM chat_safety_domain_reports WHERE reporter_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_friend_requests WHERE sender_id = ? OR receiver_id = ?", (user_id, user_id))
    cursor.execute("DELETE FROM official_chat_notifications WHERE user_id = ?", (user_id,))
    cursor.execute("UPDATE official_chat_notifications SET sender_id = NULL WHERE sender_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_push_subscriptions WHERE chat_user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_push_tokens WHERE chat_user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_refresh_tokens WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_session_revocations WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_user_contacts WHERE user_id = ?", (user_id,))
    cursor.execute(
        "DELETE FROM chat_contact_suggestion_alerts WHERE user_id = ? OR suggested_user_id = ?",
        (user_id, user_id),
    )
    cursor.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_mood_checkins WHERE user_id = ?", (user_id,))
    cursor.execute(
        "DELETE FROM chat_user_mood_responses WHERE sender_id = ? OR target_user_id = ?",
        (user_id, user_id),
    )
    cursor.execute("DELETE FROM chat_reconnect_settings WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_memories WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM chat_ghost_settings WHERE user_id = ?", (user_id,))
    cursor.execute(
        "DELETE FROM chat_status_views WHERE viewer_id = ? OR status_id IN (SELECT id FROM chat_statuses WHERE user_id = ?)",
        (user_id, user_id),
    )
    cursor.execute("DELETE FROM chat_statuses WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_security_events WHERE user_id = ?", (user_id,))
    cursor.execute("DELETE FROM official_chat_sso_codes WHERE user_id = ?", (user_id,))

    # Support ticket history contains the user's complaints and contact data.
    cursor.execute(
        """DELETE FROM chat_support_ticket_messages
           WHERE ticket_id IN (SELECT id FROM chat_support_tickets WHERE user_id = ?)""",
        (user_id,),
    )
    cursor.execute("DELETE FROM chat_support_tickets WHERE user_id = ?", (user_id,))

    # Clear per-identifier login lockout counters so no email/phone/handle
    # reference survives the deletion.
    acct_keys = []
    if user_row.get('email'):
        acct_keys.append(f"email:{str(user_row['email']).lower()}")
    if user_row.get('phone'):
        acct_keys.append(f"phone:{re.sub(r'[^0-9]', '', str(user_row['phone']))}")
    if user_row.get('username'):
        acct_keys.append(f"user:{str(user_row['username']).lower()}")
    for acct_key in acct_keys:
        cursor.execute("DELETE FROM chat_rate_limits WHERE key = ?", (f"chat_login_acct:{acct_key}",))

    cursor.execute("DELETE FROM chat_users WHERE id = ?", (user_id,))
    # The periodic upload sweep deliberately excludes avatars. Include them
    # here, but preserve anything still used by a group, forward or memory.
    cursor.execute(
        f"""DELETE FROM uploaded_media WHERE uploader_id = ?
            AND (filename GLOB 'chat_*' OR filename GLOB 'avatar_*')
            AND filename NOT GLOB 'chat_logo_*'
            {_MEDIA_UNREFERENCED_CONDITIONS} RETURNING filename""",
        (user_id,),
    )
    names = [row['filename'] for row in cursor.fetchall()]
    if removed_uploads is not None:
        removed_uploads.extend(names)
    return user_row


def clear_deleted_upload_cache(names):
    """Only unlink managed cache files once the deletion has committed."""
    folder = current_app.config.get('UPLOAD_FOLDER') or os.path.join(os.path.dirname(__file__), 'static', 'uploads')
    for name in names:
        if not _CHAT_UPLOAD_FILENAME_RE.fullmatch(name) or not name.startswith(('chat_', 'avatar_')):
            continue
        try:
            os.remove(os.path.join(folder, name))
        except FileNotFoundError:
            pass
        except OSError:
            logger.warning("Could not clear a deleted chat upload from the disk cache")


def _verify_chat_account_deletion_password(user_row, password):
    """Verify the deletion password; passwordless (Google) accounts pass."""
    stored_hash = (user_row or {}).get('password_hash')
    if not stored_hash:
        return True
    try:
        return bool(check_password_hash(stored_hash, password or ''))
    except ValueError:
        return False


@chat_bp.route('/profile', methods=['DELETE'])
@chat_token_required
def delete_chat_user_profile():
    """Delete the signed-in user's chat account and all associated data."""
    user_id = request.chat_user['user_id']
    if not check_chat_rate_limit("chat_account_delete", f"user_{user_id}", max_requests=5, window_seconds=900):
        return error_response("Too many deletion attempts. Please try again later.", 429)
    data = json_dict_body(request)
    if str(data.get('confirm') or '').strip().upper() != 'DELETE':
        return error_response("Type DELETE to confirm account deletion.", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, email, phone, username, role, password_hash FROM chat_users WHERE id = ?",
            (user_id,),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Chat account not found. Please sign in again.", 401)
        user_row = dict(row)
        if (user_row.get('role') or '') == 'team_system':
            return error_response("This system account cannot be deleted.", 403)
        if not _verify_chat_account_deletion_password(user_row, str(data.get('password') or '')):
            return error_response("Password is incorrect. Account was not deleted.", 403)

        removed_uploads = []
        delete_chat_account_data(cursor, user_id, removed_uploads=removed_uploads)
        log_chat_security_event(
            conn,
            None,
            'CHAT_ACCOUNT_DELETED',
            f"Chat account #{user_id} self-deleted from the app",
            commit=False,
        )
        conn.commit()
        clear_deleted_upload_cache(removed_uploads)
        invalidate_chat_auth_cache(user_id)
        resp = make_response(success_response(None, "Your account and associated data have been deleted."))
        _clear_chat_refresh_cookie(resp)
        return resp
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# CHAT ROOM & MESSAGING ENDPOINTS
# -----------------------------------------------------------------------------

@chat_bp.route('/room', methods=['GET'])
@chat_token_required
def get_chat_room():
    """Get active official chat room details for user."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT name FROM chat_users WHERE id = ?", (user_id,))
        u_row = cursor.fetchone()
        user_name = u_row['name'] if u_row and u_row['name'] else 'Customer'
        room = get_or_create_chat_room(conn, user_id, user_name)
        return success_response(room, "Room retrieved")
    finally:
        conn.close()


@chat_bp.route('/messages', methods=['GET'])
@chat_token_required
def get_chat_messages():
    """Get all messages for user's official chat room, marking incoming messages as read."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        # Legacy support room only: a DM room can also have user_id = me (the
        # lower-id participant), so user_two_id IS NULL is required here.
        cursor.execute(
            "SELECT id FROM official_chat_rooms WHERE user_id = ? AND status = 'active' AND user_two_id IS NULL LIMIT 1",
            (user_id,)
        )
        room = cursor.fetchone()
        if not room:
            # Auto-create if not exists
            user_name = request.chat_user.get('name', 'Customer')
            room_dict = get_or_create_chat_room(conn, user_id, user_name)
            room_id = room_dict['id']
        else:
            room_id = room['id']

        # Fetch messages
        cursor.execute(
            """SELECT id, room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read, created_at
               FROM official_chat_messages 
               WHERE room_id = ? 
               ORDER BY created_at ASC, id ASC""",
            (room_id,)
        )
        messages = [dict(m) for m in cursor.fetchall()]
        for m in messages:
            if m.get('created_at'):
                m['created_at'] = format_utc_iso(m['created_at'])
            if m.get('media_url'):
                m['media_url'] = refresh_media_url(m['media_url'])

        # Mark specialist messages as read — only for messages not sent by the
        # current user, so one user's fetch doesn't mark another user's messages read.
        cursor.execute(
            "UPDATE official_chat_messages SET is_read = 1 WHERE room_id = ? AND sender_type != 'user' AND is_read = 0 AND user_id != ?",
            (room_id, user_id)
        )
        conn.commit()

        return success_response(messages, "Messages retrieved")
    finally:
        conn.close()


@chat_bp.route('/messages', methods=['POST'])
@chat_token_required
def send_chat_message():
    """Send a user message in Official Chat, with intelligent specialist auto-reply."""
    user_id = request.chat_user['user_id']
    if not check_chat_rate_limit("send_support_message", f"user_{user_id}", max_requests=30, window_seconds=60):
        return error_response("You are sending messages too fast. Please slow down.", 429)
    data = json_dict_body(request)
    message_text = (data.get('message') or '').strip()
    media_url = data.get('media_url')
    if media_url is not None:
        media_url = str(media_url).strip() or None
        if media_url and not _is_safe_media_or_avatar_url(media_url):
            return error_response("Invalid media URL", 400)
    message_type = data.get('message_type', 'text')

    if not message_text and not media_url:
        return error_response("Message text or media is required", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if media_url:
            ok, media_err = _validate_media_ref_ownership(cursor, media_url, user_id)
            if not ok:
                return error_response(media_err or "Invalid media URL", 403)
        cursor.execute("SELECT id, name FROM chat_users WHERE id = ?", (user_id,))
        u_row = cursor.fetchone()
        sender_name = u_row['name'] if u_row and u_row['name'] else 'Customer'

        room = get_or_create_chat_room(conn, user_id, sender_name)
        room_id = room['id']

        # Insert user message
        cursor.execute(
            """INSERT INTO official_chat_messages 
               (room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read)
               VALUES (?, ?, 'user', ?, ?, ?, ?, 1)""",
            (room_id, user_id, sender_name, message_text or "Sent an attachment", media_url, message_type)
        )
        user_msg_id = cursor.lastrowid

        # Update room last_message
        preview = (message_text[:60] + '...') if len(message_text) > 60 else message_text
        cursor.execute(
            """UPDATE official_chat_rooms 
               SET last_message = ?, last_message_at = CURRENT_TIMESTAMP 
               WHERE id = ?""",
            (preview or "Attachment", room_id)
        )

        # Context-aware smart automated assistant response
        lower_msg = message_text.lower()
        auto_reply = None

        if any(w in lower_msg for w in ['order', 'track', 'delivery', 'dispatch', 'kahan', 'status']):
            auto_reply = (
                "📦 I am checking your order status right now! If this is regarding a recent purchase, "
                "please share your Order ID or tap 'Order Status' below. Our logistics dispatch team "
                "is tracking it in real-time."
            )
        elif any(w in lower_msg for w in ['return', 'exchange', 'replace', 'damaged', 'faulty', 'tuta']):
            auto_reply = (
                "🔄 We are here to help with your return or replacement request. JDLX guarantees zero-hassle "
                "support. If your item was damaged or incorrect, please attach a quick photo here so our "
                "inspection team can instantly approve your resolution."
            )
        elif any(w in lower_msg for w in ['refund', 'money', 'paisa', 'payment', 'cashback']):
            auto_reply = (
                "💸 Regarding your refund/payment: approved refunds are credited back to your JDLX Wallet or original "
                "payment method within 24–48 banking hours. Our finance supervisor has been notified."
            )
        elif any(w in lower_msg for w in ['vip', 'membership', 'premium', 'discount', 'coupon']):
            auto_reply = (
                "👑 JDLX VIP Concierge: Active members enjoy priority shipping, exclusive preview access, and direct hotline support. "
                "Let me know what offer or perk you would like to know more about!"
            )
        else:
            auto_reply = (
                "Thank you for reaching out to JDLX Official Chat. Our Senior Specialist has received your message "
                "and is currently reviewing your account details. A dedicated specialist will assist you shortly!"
            )

        if auto_reply:
            specialist_name = room.get('assigned_specialist', 'JDLX Senior Specialist (Verified)')
            cursor.execute(
                """INSERT INTO official_chat_messages 
                   (room_id, user_id, sender_type, sender_name, message, message_type, is_read)
                   VALUES (?, ?, 'specialist', ?, ?, 'text', 0)""",
                (room_id, user_id, specialist_name, auto_reply)
            )
            spec_msg_id = cursor.lastrowid

            # Add isolated chat notification for this reply
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
                   VALUES (?, ?, 'New Specialist Reply', ?)""",
                (user_id, room_id, f"Specialist: {auto_reply[:90]}...")
            )

        conn.commit()
        _notify_room_event(room_id)
        _notify_user_social_event(user_id)

        # Fetch latest messages to return
        cursor.execute(
            """SELECT id, room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read, created_at
               FROM official_chat_messages 
               WHERE room_id = ? 
               ORDER BY created_at ASC, id ASC""",
            (room_id,)
        )
        messages = [dict(m) for m in cursor.fetchall()]
        for m in messages:
            if m.get('created_at'):
                m['created_at'] = format_utc_iso(m['created_at'])
            if m.get('media_url'):
                m['media_url'] = refresh_media_url(m['media_url'])

        return success_response(messages, "Message sent successfully")
    finally:
        conn.close()


_CHAT_UPLOAD_SWEEP_INTERVAL_S = 3600
_CHAT_UPLOAD_SWEEP_LOCK = threading.Lock()
_chat_upload_sweep = {"last": 0.0, "running": False}


_CHAT_UPLOAD_FILENAME_RE = re.compile(r'^[A-Za-z0-9._-]+$')
_MEDIA_UNREFERENCED_CONDITIONS = """
                 AND NOT EXISTS (
                     SELECT 1 FROM official_chat_messages m
                     WHERE m.media_url IS NOT NULL
                       AND m.media_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_statuses s
                     WHERE s.media_url IS NOT NULL
                       AND s.media_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_users u
                     WHERE u.profile_image IS NOT NULL
                       AND u.profile_image LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM official_chat_rooms r
                     WHERE r.avatar IS NOT NULL
                       AND r.avatar LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_memories cm
                     WHERE cm.media_url IS NOT NULL
                       AND cm.media_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_message_capsules cc
                     WHERE cc.media_url IS NOT NULL
                       AND cc.media_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_support_tickets st
                     WHERE st.evidence_url IS NOT NULL
                       AND st.evidence_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_support_ticket_messages tm
                     WHERE tm.media_url IS NOT NULL
                       AND tm.media_url LIKE '%' || uploaded_media.filename || '%'
                 )
                 AND NOT EXISTS (
                     SELECT 1 FROM system_settings ss
                     WHERE ss.value IS NOT NULL
                       AND ss.value LIKE '%' || uploaded_media.filename || '%'
                 )"""


def _extract_chat_upload_filename(media_url):
    """Extract a managed `chat_*` upload filename from a message media_url, or None."""
    if not media_url or not isinstance(media_url, str):
        return None
    raw = media_url.strip()
    if not raw:
        return None
    try:
        parsed = urlparse(raw)
        path = parsed.path or ''
        if path.endswith('/media-proxy') or path == '/api/media-proxy':
            qs_path = (parse_qs(parsed.query).get('path') or [None])[0]
            if qs_path:
                path = qs_path
        name = os.path.basename(path)
    except Exception:
        return None
    if (
        not name
        or not name.startswith('chat_')
        or name.startswith(('chat_logo_', 'chat_avatar_', 'avatar_'))
        or not _CHAT_UPLOAD_FILENAME_RE.match(name)
    ):
        return None
    return name


def _delete_unreferenced_chat_media_files(cursor, candidate_filenames, upload_folder):
    """Delete DB blobs and disk caches for unreferenced `chat_` upload filenames."""
    clean_names = []
    seen = set()
    for fname in candidate_filenames or ():
        if not fname or fname in seen or not _CHAT_UPLOAD_FILENAME_RE.match(fname):
            continue
        if not fname.startswith('chat_') or fname.startswith(('chat_logo_', 'chat_avatar_', 'avatar_')):
            continue
        seen.add(fname)
        clean_names.append(fname)
    if not clean_names:
        return 0

    deleted_count = 0
    for start in range(0, len(clean_names), 100):
        chunk = clean_names[start:start + 100]
        ph = ','.join('?' for _ in chunk)
        # Test references and delete in one statement. A concurrent forward
        # or saved memory must not lose its upload between a SELECT and DELETE.
        cursor.execute(
            f"""DELETE FROM uploaded_media
                WHERE filename IN ({ph})
                  AND filename LIKE 'chat_%'
                  AND filename NOT LIKE 'chat_logo_%'
                  AND filename NOT LIKE 'chat_avatar_%'
                  AND filename NOT LIKE 'avatar_%'
                  {_MEDIA_UNREFERENCED_CONDITIONS} RETURNING filename""",
            chunk,
        )
        orphans = [row['filename'] for row in cursor.fetchall()]
        for name in orphans:
            deleted_count += 1
            if upload_folder:
                try:
                    disk_path = os.path.join(upload_folder, name)
                    if os.path.isfile(disk_path):
                        os.remove(disk_path)
                except OSError:
                    pass
    return deleted_count


def _run_orphaned_chat_uploads_sweep(upload_folder):
    conn = None
    try:
        conn = get_db()
        cursor = conn.cursor()
        cursor.execute(
            f"""SELECT filename FROM uploaded_media
               WHERE filename LIKE 'chat_%'
                 AND filename NOT LIKE 'chat_logo_%'
                 AND filename NOT LIKE 'chat_avatar_%'
                 AND filename NOT LIKE 'avatar_%'
                 AND created_at < datetime('now', '-7 days')
                 {_MEDIA_UNREFERENCED_CONDITIONS}
               LIMIT 200"""
        )
        stale = [row['filename'] for row in cursor.fetchall()]
        if not stale:
            return
        deleted_count = 0
        # Batch atomic deletes into small chunks and commit after each chunk so
        # SQLite/Turso's global write lock is never held across all 200 rows.
        for start in range(0, len(stale), 20):
            chunk = stale[start:start + 20]
            try:
                deleted_count += _delete_unreferenced_chat_media_files(cursor, chunk, upload_folder)
                conn.commit()
            except Exception as chunk_err:
                try:
                    conn.rollback()
                except Exception:
                    pass
                logger.warning("Chat upload sweep chunk skipped: %s", chunk_err)
        if deleted_count:
            logger.info("Swept %s unused chat uploads", deleted_count)
    except Exception as e:
        logger.warning("Chat upload sweep skipped: %s", e)
    finally:
        # Always clear the in-flight flag, otherwise the first successful sweep
        # would leave "running" set and no later sweep would ever start.
        with _CHAT_UPLOAD_SWEEP_LOCK:
            _chat_upload_sweep["running"] = False
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass


def _sweep_orphaned_chat_uploads(conn=None):
    """Delete week-old chat uploads that no message references (off-thread).

    Runs at most once an hour (inside an upload request), caps work at 200
    rows, and only touches `chat_` filenames, so the DB does not accumulate
    abandoned 5MB blobs forever without blocking the upload response.
    """
    mono = time.monotonic()
    with _CHAT_UPLOAD_SWEEP_LOCK:
        if _chat_upload_sweep["running"] or (mono - _chat_upload_sweep["last"] < _CHAT_UPLOAD_SWEEP_INTERVAL_S):
            return
        _chat_upload_sweep["last"] = mono
        _chat_upload_sweep["running"] = True

    upload_folder = current_app.config.get(
        'UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads')
    )
    try:
        threading.Thread(
            target=_run_orphaned_chat_uploads_sweep,
            args=(upload_folder,),
            daemon=True,
            name="chat-upload-sweep",
        ).start()
    except Exception:
        with _CHAT_UPLOAD_SWEEP_LOCK:
            _chat_upload_sweep["running"] = False


def _save_upload_file_to_disk(upload_folder, unique_filename, file_bytes, log_prefix="[CHAT UPLOAD]"):
    """Best-effort local disk cache write alongside durable Turso DB persistence."""
    os.makedirs(upload_folder, exist_ok=True)
    disk_path = os.path.join(upload_folder, unique_filename)
    try:
        with open(disk_path, 'wb') as f:
            f.write(file_bytes)
    except Exception as e:
        print(f"{log_prefix} Failed to save to disk: {e}")


def _persist_uploaded_media(
    unique_filename,
    mime_type,
    file_bytes,
    *,
    uploader_id=None,
    after_insert=None,
    retry_any_first_error=False,
):
    """Persist upload bytes in `uploaded_media`, resetting poisoned request DBs on retry."""
    last_db_err = None
    for attempt in (0, 1):
        conn = get_db()
        try:
            cursor = conn.cursor()
            cursor.execute(
                """INSERT OR REPLACE INTO uploaded_media (filename, mime_type, data, content_sha256, uploader_id)
                   VALUES (?, ?, ?, ?, ?)""",
                (unique_filename, mime_type, file_bytes, hashlib.sha256(file_bytes).hexdigest(), uploader_id),
            )
            if after_insert is not None:
                after_insert(cursor, conn)
            conn.commit()
            return
        except Exception as db_exc:
            last_db_err = db_exc
            if attempt == 0 and (retry_any_first_error or is_transient_db_error(db_exc)):
                reset_request_db()
                time.sleep(0.15)
                continue
            raise
        finally:
            try:
                conn.close()
            except Exception:
                pass
    if last_db_err is not None:
        raise last_db_err


@chat_bp.route('/upload', methods=['POST'])
@chat_token_required
def upload_chat_media():
    """Upload an image attachment for Official Chat with database persistence."""
    uploader_id = request.chat_user['user_id']
    if not check_chat_rate_limit("chat_upload", f"user_{uploader_id}", max_requests=60, window_seconds=60):
        return error_response("Too many uploads. Please wait a moment.", 429)
    # Uploads are tied to a room the caller actually participates in, so an
    # authenticated account can't use chat as free unlimited file storage.
    # Note: User profile avatars belong to the caller's account and do not require a room_id.
    declared_kind = (request.form.get('kind') or request.args.get('kind') or 'image').strip().lower()
    if declared_kind not in CHAT_MEDIA_LIMITS:
        return error_response("Unsupported media type", 400)

    room_row = None
    upload_scope = (request.form.get('scope') or request.args.get('scope') or '').strip().lower()
    if (
        declared_kind in ('avatar', 'profile')
        or (upload_scope == 'status' and declared_kind in ('image', 'video'))
        or (upload_scope == 'support' and declared_kind in ('image', 'document'))
    ):
        room_id = None
    else:
        if _sender_changed(request.form, uploader_id):
            return error_response("Account changed. Check your account before uploading again.", 409)
        raw_room_id = request.form.get('room_id') or request.args.get('room_id')
        try:
            room_id = int(raw_room_id)
        except (TypeError, ValueError):
            return error_response("A valid room_id is required for uploads", 400)

        conn = get_db()
        try:
            room_row, room_allowed = get_chat_room_for_user(
                conn.cursor(), room_id, uploader_id
            )
        finally:
            conn.close()
        if not room_row:
            return error_response("Chat room not found", 404)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

    if 'file' not in request.files:
        return error_response("No file provided", 400)

    file = request.files['file']
    if not file or not file.filename:
        return error_response("Empty file", 400)

    filename = secure_filename(file.filename)
    if not filename or '.' not in filename:
        return error_response("Invalid file name", 400)
    ext = filename.rsplit('.', 1)[1].lower()

    wants_encrypted = str(request.form.get('encrypted') or request.args.get('encrypted') or '').strip() == '1'
    if wants_encrypted:
        if upload_scope or room_id is None or declared_kind not in ENCRYPTED_MEDIA_KINDS:
            return error_response("Encrypted uploads are only supported for chat photos and videos", 400)
        if ext != 'enc':
            return error_response("Encrypted media uploads must use the .enc format", 400)
    elif ext not in CHAT_MEDIA_EXTENSIONS[declared_kind]:
        return error_response(
            f"Allowed {declared_kind} formats: {', '.join(sorted(CHAT_MEDIA_EXTENSIONS[declared_kind]))}",
            400
        )
    if upload_scope == 'support' and declared_kind == 'document' and ext != 'pdf':
        return error_response("Support attachments only allow PDF documents.", 400)

    # Read one byte past the per-kind cap: never buffer an unbounded body.
    size_limit = _media_limit_bytes(declared_kind)
    effective_limit = size_limit + (ENCRYPTED_MEDIA_OVERHEAD if wants_encrypted else 0)
    file_bytes = file.read(effective_limit + 1)
    if len(file_bytes) > effective_limit:
        return error_response(
            f"This {declared_kind} is too large to upload. Please choose a file up to {size_limit // (1024 * 1024)} MB.",
            400
        )

    if wants_encrypted:
        # Ciphertext blobs are opaque to the server; verify only the JDLXEM01
        # framing header and store as inert application/octet-stream without
        # invoking image sniffing or PIL transcoding.
        if len(file_bytes) < ENCRYPTED_MEDIA_OVERHEAD or not file_bytes.startswith(ENCRYPTED_MEDIA_MAGIC):
            return error_response("Invalid encrypted media envelope", 400)
        mime_type = 'application/octet-stream'
        sniffed_kind = declared_kind
    else:
        # Never trust the client Content-Type or extension: sniff magic bytes and
        # store the canonical MIME. Otherwise HTML/JS/executables renamed to a
        # supported extension would be served as text/html from our own origin
        # (stored XSS).
        sniffed = sniff_chat_media_by_kind(file_bytes, declared_kind)
        if not sniffed:
            return error_response("File content is not a supported media type", 400)
        sniffed_kind, mime_type, allowed_exts = sniffed
        if ext not in allowed_exts:
            return error_response("File extension does not match its content", 400)
        if mime_type == 'application/zip' and not zipfile.is_zipfile(io.BytesIO(file_bytes)):
            return error_response("File content is not a valid ZIP archive", 400)

    # Status-only length rule: longer than STATUS_VIDEO_MAX_SECONDS is fine
    # when the file is already compressed to STATUS_VIDEO_MAX_BYTES or less;
    # long AND larger than that is rejected. Chat video messages (no
    # scope=status) are untouched. MP4/MOV durations come from the
    # moov/mvhd boxes; anything unparseable (e.g. WebM) fails open here and
    # is bounded by the status composer's compression/trim flow plus the
    # per-kind size caps above.
    if upload_scope == 'status' and declared_kind == 'video':
        duration_seconds = _probe_mp4_duration_seconds(file_bytes)
        if (
            duration_seconds is not None
            and duration_seconds > STATUS_VIDEO_MAX_SECONDS
            and len(file_bytes) > STATUS_VIDEO_MAX_BYTES
        ):
            return error_response(
                f"This status video is longer than {STATUS_VIDEO_MAX_SECONDS} seconds and larger than 15 MB. "
                "Please trim it to a shorter part, or compress it to 15 MB or less.",
                400,
            )
    if sniffed_kind != declared_kind:
        # WebM/EBML registered as audio/webm or video/webm, MP4 as video/mp4 -
        # only the server-declared kind disambiguates those two, which we
        # already trusted once the container passed the above.
        pass

    # Use a distinct `avatar_` prefix so any legacy `LIKE 'chat_%'` orphan sweep
    # (including a sibling service sharing the Turso DB) never deletes user/group avatars.
    unique_prefix = "avatar" if declared_kind == "avatar" else "chat"
    unique_filename = f"{unique_prefix}_{secrets.token_hex(8)}_{filename}"

    # Apply server-side downscale safeguard for avatars or explicit/legacy compressed uploads;
    # preserve original image bytes untouched when the client sends `original=1`
    # or when uploading an E2EE ciphertext blob.
    _MAX_UPLOAD_IMAGE_PIXELS = 25_000_000
    _MAX_UPLOAD_IMAGE_SIDE = 12_000
    wants_original = str(request.form.get('original') or request.args.get('original') or '').strip() == '1'
    if not wants_encrypted and (declared_kind == 'avatar' or (
        declared_kind == 'image'
        and not wants_original
        and mime_type in ('image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/heic')
    )):
        try:
            from PIL import Image as PILImage, ImageOps as PILImageOps
            import io as py_io
            PILImage.MAX_IMAGE_PIXELS = _MAX_UPLOAD_IMAGE_PIXELS
            # HEIC/HEIF (iPhone photos) only decodes when pillow-heif is
            # installed on the server; when it is missing the open below
            # fails and the original bytes are stored untouched (existing
            # fail-open safeguard), so this is strictly best-effort.
            try:
                from pillow_heif import register_heif_opener
                register_heif_opener()
            except Exception:
                pass
            try:
                with PILImage.open(py_io.BytesIO(file_bytes)) as pil_img:
                    img_w, img_h = pil_img.size
                    if (
                        img_w <= 0
                        or img_h <= 0
                        or img_w * img_h > _MAX_UPLOAD_IMAGE_PIXELS
                        or max(img_w, img_h) > _MAX_UPLOAD_IMAGE_SIDE
                    ):
                        return error_response(
                            "Image dimensions exceed the maximum allowed size.",
                            400,
                        )
                    transposed = PILImageOps.exif_transpose(pil_img)
                    work_img = transposed if transposed is not None else pil_img
                    try:
                        max_edge = 512 if declared_kind == 'avatar' else 1280
                        target_byte_cap = 80 * 1024 if declared_kind == 'avatar' else 320 * 1024
                        if max(work_img.size) > max_edge or len(file_bytes) > target_byte_cap:
                            work_img.thumbnail((max_edge, max_edge), PILImage.Resampling.LANCZOS)
                            out_io = py_io.BytesIO()
                            rgb_img = work_img
                            if work_img.mode in ('RGBA', 'LA') or (work_img.mode == 'P' and 'transparency' in work_img.info):
                                bg = PILImage.new('RGB', work_img.size, (255, 255, 255))
                                rgba = work_img.convert('RGBA')
                                try:
                                    bg.paste(work_img, mask=rgba.split()[3])
                                finally:
                                    rgba.close()
                                rgb_img = bg
                            elif work_img.mode != 'RGB':
                                rgb_img = work_img.convert('RGB')
                            try:
                                rgb_img.save(out_io, format='JPEG', quality=74, optimize=True)
                            finally:
                                if rgb_img is not work_img:
                                    rgb_img.close()
                            opt_bytes = out_io.getvalue()
                            if len(opt_bytes) < len(file_bytes):
                                file_bytes = opt_bytes
                                mime_type = 'image/jpeg'
                                if not unique_filename.lower().endswith(('.jpg', '.jpeg')):
                                    unique_filename = unique_filename.rsplit('.', 1)[0] + '.jpg'
                    finally:
                        if work_img is not pil_img:
                            work_img.close()
            except PILImage.DecompressionBombError:
                return error_response(
                    "Image dimensions exceed the maximum allowed size.",
                    400,
                )
        except Exception as img_err:
            logger.warning("Server-side image optimization safeguard bypassed: %s", img_err)

    # Persist in uploaded_media BEFORE writing to disk so a DB failure never leaves
    # orphaned files behind on disk (retrying transient Turso drops safely).
    _persist_uploaded_media(unique_filename, mime_type, file_bytes, uploader_id=uploader_id)
    upload_folder = current_app.config.get('UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads'))
    _save_upload_file_to_disk(upload_folder, unique_filename, file_bytes, "[CHAT UPLOAD]")
    _sweep_orphaned_chat_uploads()

    media_url = signed_media_url(f"/static/uploads/{unique_filename}")
    return success_response({
        'url': media_url,
        'filename': unique_filename,
        'media_kind': declared_kind,
        'mime_type': mime_type,
        'encrypted': wants_encrypted,
    }, "File uploaded successfully")


# -----------------------------------------------------------------------------
# ISOLATED CHAT NOTIFICATIONS ENDPOINTS
# -----------------------------------------------------------------------------

@chat_bp.get('/team-updates')
@chat_token_required
def get_team_updates():
    before = request.args.get('before_id', type=int)
    if 'before_id' in request.args and (before is None or not 0 < before < 2**63):
        return error_response("Invalid update cursor", 400)
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        rows = conn.execute(
            f"""SELECT id, title, message, is_read, created_at FROM official_chat_notifications
                WHERE user_id = ? AND {_TEAM_UPDATE} {"AND id < ?" if before else ""}
                ORDER BY id DESC LIMIT 41""", (user_id, before) if before else (user_id,),
        ).fetchall()
        updates = [{**dict(row), 'created_at': format_utc_iso(row['created_at'])} for row in rows[:40]]
        return success_response({'updates': updates, 'has_more': len(rows) > 40})
    finally:
        conn.close()


@chat_bp.post('/team-updates/read')
@chat_token_required
def mark_team_updates_read():
    data = request.get_json(silent=True)
    through = data.get('through_id') if isinstance(data, dict) else None
    if type(through) is not int or not 0 < through < 2**63:
        return error_response("Invalid last update", 400)
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        conn.execute(
            f"""UPDATE official_chat_notifications SET is_read = 1
                WHERE user_id = ? AND id <= ? AND is_read = 0 AND {_TEAM_UPDATE}""",
            (user_id, through),
        )
        conn.commit()
        _notify_user_social_event(user_id)
        return success_response(None, "Team updates marked as read")
    finally:
        conn.close()


@chat_bp.route('/notifications', methods=['GET'])
@chat_token_required
def get_chat_notifications():
    """Get user's isolated official chat notifications (100% separated from store)."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            f"""SELECT id, user_id, room_id, title, message, is_read, created_at,
                      CASE WHEN {_TEAM_UPDATE} THEN 1 ELSE 0 END AS is_team_update
               FROM official_chat_notifications
               WHERE user_id = ?
               ORDER BY created_at DESC LIMIT 50""",
            (user_id,)
        )
        notifications = [dict(n) for n in cursor.fetchall()]
        for n in notifications:
            if n.get('created_at'):
                n['created_at'] = format_utc_iso(n['created_at'])
        return success_response(notifications, "Chat notifications retrieved")
    finally:
        conn.close()


@chat_bp.route('/notifications/<int:nid>/read', methods=['PATCH', 'POST'])
@chat_token_required
def mark_chat_notification_read(nid):
    """Mark an isolated chat notification as read."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE official_chat_notifications SET is_read = 1 WHERE id = ? AND user_id = ?",
            (nid, user_id)
        )
        conn.commit()
        _notify_user_social_event(user_id)
        return success_response(None, "Notification marked as read")
    finally:
        conn.close()


@chat_bp.route('/notifications/<int:nid>', methods=['DELETE'])
@chat_token_required
def delete_chat_notification(nid):
    """Delete an isolated chat notification for current user."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            f"DELETE FROM official_chat_notifications WHERE id = ? AND user_id = ? AND NOT COALESCE(({_TEAM_UPDATE}), 0)",
            (nid, user_id)
        )
        if not cursor.rowcount and cursor.execute(
            f"SELECT 1 FROM official_chat_notifications WHERE id = ? AND user_id = ? AND {_TEAM_UPDATE}",
            (nid, user_id),
        ).fetchone():
            return error_response("Official team updates are read-only.", 403)
        conn.commit()
        _notify_user_social_event(user_id)
        return success_response(None, "Notification deleted")
    finally:
        conn.close()


@chat_bp.route('/notifications/read-all', methods=['POST'])
@chat_token_required
def mark_all_chat_notifications_read():
    """Mark all isolated chat notifications as read for current user."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "UPDATE official_chat_notifications SET is_read = 1 WHERE user_id = ?",
            (user_id,)
        )
        conn.commit()
        _notify_user_social_event(user_id)
        return success_response(None, "All chat notifications marked as read")
    finally:
        conn.close()


# ── JDLX Team Admin Broadcast Notices (WhatsApp-style broadcast) ──
# A JDLX team admin (role == 'admin' or 'team_admin') can send updates /
# notices to all users or selected users. Notices land in each target user's
# notification drawer (official_chat_notifications) and are pushed via FCM /
# web push where available.

def admin_or_chat_token_required(f):
    """Authenticate a shared admin route from either identity realm.

    Broadcast notices are sent from two surfaces: the in-app Team Admin screen
    (an Official Chat access token, ``type == 'official_chat'``) and the
    standalone admin panel, which signs in against the storefront ``users``
    table and receives a ``type == 'admin'`` JWT. Storefront session tokens
    (no ``type`` claim) and chat refresh tokens stay rejected, exactly as the
    chat realm guard always did.
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        token = ''
        auth_header = request.headers.get("Authorization", "")
        if auth_header.startswith("Bearer "):
            token = auth_header.split(" ", 1)[1].strip()
        if not token:
            token = request.cookies.get("chat_token") or request.cookies.get("token") or ""
        token_type = ''
        if token:
            try:
                payload = jwt.decode(
                    token, get_secret_key(), algorithms=["HS256"],
                    options={"verify_exp": False},
                )
                token_type = str(payload.get("type") or "").strip().lower()
            except Exception:
                token_type = ''
        # admin_token_required is defined below this point in the module; the
        # name resolves at call time, once the module is fully loaded.
        if token_type in ('admin', 'access'):
            return admin_token_required(f)(*args, **kwargs)
        return chat_token_required(f)(*args, **kwargs)
    return decorated


def _require_chat_admin():
    admin_user = getattr(request, 'admin_user', None)
    if admin_user:
        role = str(admin_user.get('role') or '').strip().lower()
    else:
        role = request.chat_user.get('role', 'customer')
    if role not in ('admin', 'team_admin', 'super_admin'):
        return error_response("Admin access required", 403)
    return None


def _broadcast_actor_chat_user_id():
    """Chat-user id of the sender, or None when an admin-panel token is used.

    The two realms have independent id sequences, so a panel admin's
    ``users.id`` must never be subtracted from the ``chat_users`` target list.
    """
    if getattr(request, 'admin_user', None):
        return None
    return request.chat_user.get('user_id')


def _admin_broadcast_extended(c, data, title, message, mode, team_id, send_push):
    """Broadcast modes ported from the local admin tool: support-room messages
    ('rooms') and single-user notice ('user'). Existing 'all'/'selected'
    behavior in admin_send_broadcast is untouched."""
    room_kind_sql = (
        "CASE WHEN r.room_type = 'group' THEN 'group' "
        "WHEN r.user_two_id IS NULL THEN 'support' ELSE 'direct' END"
    )
    targets = []  # list of (user_id, room_id|None)
    if mode == 'rooms':
        rows = c.execute(
            f"""SELECT r.user_id, r.id AS room_id
                FROM official_chat_rooms r
                WHERE r.status = 'active' AND {room_kind_sql} = 'support' AND r.user_id != ?""",
            (team_id,),
        ).fetchall()
        room_text = f"📢 {title}\n\n{message}"
        for row in rows:
            c.execute(
                """INSERT INTO official_chat_messages
                   (room_id, user_id, sender_type, sender_name, message, message_type, is_read)
                   VALUES (?, ?, 'system', 'JDLX Official Announcement', ?, 'text', 0)""",
                (row['room_id'], row['user_id'], room_text),
            )
            message_id = c.lastrowid
            c.execute(
                "UPDATE official_chat_rooms SET last_message = ?, last_message_at = CURRENT_TIMESTAMP WHERE id = ?",
                (room_text[:160], row['room_id']),
            )
            targets.append((row['user_id'], row['room_id'], message_id))
        notice = message[:140]
    else:  # user mode
        raw_uid = data.get('user_id')
        uid_str = str(raw_uid or '').strip()
        if not re.fullmatch(r'[0-9]{1,19}', uid_str) or not (0 < int(uid_str) <= 9223372036854775807):
            return error_response("Valid target user_id is required", 400)
        if len(message) > 500:
            return error_response("Broadcast message must be 500 characters or fewer", 400)
        uid = int(uid_str)
        if uid == team_id or not c.execute("SELECT id FROM chat_users WHERE id = ? LIMIT 1", (uid,)).fetchone():
            return error_response("Target user not found", 404)
        targets.append((uid, None, None))
        notice = message

    for user_id, room_id, _mid in targets:
        c.execute(
            """INSERT INTO official_chat_notifications
               (user_id, room_id, title, message, sender_id, broadcast_type, is_read, created_at)
               VALUES (?, ?, ?, ?, ?, 'broadcast', 0, datetime('now'))""",
            (user_id, room_id, title, notice, team_id),
        )
    return targets


_MAX_BROADCAST_SELECTED_USERS = 1000


def _collect_broadcast_push_targets(cursor, user_ids):
    """Return `(web_ids, fcm_ids)` with registered push endpoints using chunked IN queries."""
    unique_ids = []
    seen = set()
    for uid in user_ids or ():
        try:
            iv = int(uid)
        except (TypeError, ValueError):
            continue
        if iv > 0 and iv not in seen:
            seen.add(iv)
            unique_ids.append(iv)
    if not unique_ids:
        return [], []
    web_ids = []
    fcm_ids = []
    web_seen = set()
    fcm_seen = set()
    for start in range(0, len(unique_ids), 400):
        chunk = unique_ids[start:start + 400]
        ph = ','.join('?' for _ in chunk)
        for device_row in cursor.execute(
            f"SELECT DISTINCT chat_user_id FROM chat_push_subscriptions WHERE chat_user_id IN ({ph})",
            chunk,
        ).fetchall():
            uid = int(device_row['chat_user_id'])
            if uid not in web_seen:
                web_seen.add(uid)
                web_ids.append(uid)
        for device_row in cursor.execute(
            f"SELECT DISTINCT chat_user_id FROM chat_push_tokens WHERE chat_user_id IN ({ph})",
            chunk,
        ).fetchall():
            uid = int(device_row['chat_user_id'])
            if uid not in fcm_seen:
                fcm_seen.add(uid)
                fcm_ids.append(uid)
    return web_ids, fcm_ids


def _enqueue_broadcast_pushes(web_ids, fcm_ids, title, body, url, tag="admin-broadcast"):
    """Enqueue broadcast pushes on the isolated broadcast pool (never starves DM pushes)."""
    queued_web = 0
    queued_fcm = 0
    dropped = 0
    for uid in web_ids:
        if submit_broadcast_push_task(send_chat_push, uid, title, body, url=url, tag=tag):
            queued_web += 1
        else:
            dropped += 1
    for uid in fcm_ids:
        if submit_broadcast_push_task(send_chat_device_push, uid, title, body, url=url, tag=tag):
            queued_fcm += 1
        else:
            dropped += 1
    return queued_web, queued_fcm, dropped


@chat_bp.route('/admin/broadcast', methods=['POST'])
@admin_or_chat_token_required
@db_retry_on_transient
def admin_send_broadcast():
    """JDLX Team Admin: send a broadcast notice to all users or selected users."""
    admin_err = _require_chat_admin()
    if admin_err:
        return admin_err

    data = json_dict_body(request)
    title = (data.get('title') or 'JDLX Team Update').strip()[:120]
    message = (data.get('message') or '').strip()
    mode = (data.get('mode') or 'all').strip().lower()
    target_user_ids = data.get('user_ids') or []

    if not message:
        return error_response("Broadcast message is required", 400)

    # send_push defaults to True to preserve the pre-existing behavior for
    # current clients; the web panel passes an explicit false to skip push.
    send_push = data.get('send_push') is not False

    if mode not in ('all', 'selected', 'rooms', 'user'):
        return error_response("mode must be 'all', 'selected', 'rooms' or 'user'", 400)

    admin_id = _broadcast_actor_chat_user_id()
    conn = get_db()
    try:
        c = conn.cursor()
        # The JDLX Chat Team system user is the sender of all broadcast notices,
        # not the admin's personal account. Notices appear to come from
        # "JDLX Chat Team" with the app logo as its profile picture. Resolved
        # after the cursor exists, and a NULL id is rejected: `id NOT IN (?, ?)`
        # with a NULL never matches, which would silently deliver to nobody.
        team_id = get_chat_team_user_id(c)
        if team_id is None:
            return error_response("Could not resolve the JDLX Chat Team sender account.", 500)

        if mode in ('rooms', 'user'):
            extended = _admin_broadcast_extended(c, data, title, message, mode, team_id, send_push)
            if not isinstance(extended, list):
                return extended
            conn.commit()
            _log_chat_admin_audit(
                conn, 'ADMIN_BROADCAST', 'official_chat_rooms', None,
                f"mode={mode}, delivered={len(extended)}",
            )
            conn.commit()
            recipient_ids = {uid for uid, _rid, _mid in extended}
            # Guard post-commit target lookup so transient DB errors never trigger
            # @db_retry_on_transient to re-insert already committed broadcast rows.
            web_ids, fcm_ids = [], []
            if send_push and recipient_ids:
                try:
                    web_ids, fcm_ids = _collect_broadcast_push_targets(c, recipient_ids)
                except Exception:
                    logger.warning("Broadcast push target lookup failed after commit (mode=%s)", mode, exc_info=True)
            # Release DB permit before queueing outbound HTTP push / broadcast work.
            conn.close()
            conn = None
            queued_web = queued_fcm = dropped = 0
            if send_push and (web_ids or fcm_ids):
                push_url = '/chat' if mode == 'rooms' else '/chat?open=team'
                try:
                    queued_web, queued_fcm, dropped = _enqueue_broadcast_pushes(
                        web_ids, fcm_ids, title, message[:160], push_url, tag="admin-broadcast"
                    )
                except Exception:
                    logger.warning("Team broadcast push enqueue failed (mode=%s)", mode, exc_info=True)
            try:
                events = []
                for uid, room_id, message_id in extended:
                    if room_id is not None:
                        events.append((f"chat_room_{room_id}", "new_message", {"room_id": room_id, "message_id": message_id}))
                        events.append((f"chat_user_{uid}", "friend_event", {"action": "broadcast", "room_id": room_id}))
                    else:
                        events.append((f"chat_user_{uid}", "friend_event", {"action": "admin_broadcast"}))
                for start in range(0, len(events), 100):
                    broadcast_supabase_chat_event(events[start:start + 100])
            except Exception:
                pass
            return success_response({
                'delivered': len(extended),
                'recipients': len(recipient_ids),
                'push_sent': queued_web + queued_fcm,
                'push_queued': queued_web + queued_fcm,
                'push_dropped': dropped,
                'push_async': True,
                'push': {'web': queued_web, 'fcm': queued_fcm},
                'mode': mode,
                'sender_id': team_id,
                'sender_name': 'JDLX Chat Team',
            }, f"Broadcast delivered to {len(extended)} target(s)")

        if mode == 'all':
            exclude_ids = (team_id,) if admin_id is None else (admin_id, team_id)
            placeholders = ', '.join('?' for _ in exclude_ids)
            rows = c.execute(
                f"SELECT id FROM chat_users WHERE COALESCE(is_active, 1) = 1 AND COALESCE(role, '') != 'team_system' AND id NOT IN ({placeholders})",
                exclude_ids,
            ).fetchall()
            target_ids = [r['id'] for r in rows]
        else:
            if not target_user_ids or not isinstance(target_user_ids, list):
                return error_response("user_ids list is required for selected mode", 400)
            if len(target_user_ids) > _MAX_BROADCAST_SELECTED_USERS:
                return error_response(
                    f"At most {_MAX_BROADCAST_SELECTED_USERS} user_ids are allowed per broadcast",
                    400,
                )
            # Deduplicate, exclude admin self and team system user, and batch-verify
            # all targets exist and are active via chunked WHERE id IN (...) queries.
            seen = set()
            candidate_ids = []
            for uid in target_user_ids:
                try:
                    uid = int(uid)
                except (ValueError, TypeError):
                    continue
                if (admin_id is not None and uid == admin_id) or uid == team_id or uid in seen:
                    continue
                seen.add(uid)
                candidate_ids.append(uid)
            active_ids = set()
            for start in range(0, len(candidate_ids), 400):
                chunk = candidate_ids[start:start + 400]
                ph = ','.join('?' for _ in chunk)
                for row in c.execute(
                    f"SELECT id FROM chat_users WHERE COALESCE(is_active, 1) = 1 AND id IN ({ph})",
                    chunk,
                ).fetchall():
                    active_ids.add(int(row['id']))
            target_ids = [uid for uid in candidate_ids if uid in active_ids]

        if not target_ids:
            return success_response({'delivered': 0, 'broadcast_id': None}, "No eligible target users")

        # Insert a broadcast record per target user so each user can mark their
        # own copy read independently (same pattern as other notifications).
        # sender_id is always the JDLX Chat Team system user, not the admin.
        c.executemany(
            """INSERT INTO official_chat_notifications
               (user_id, title, message, sender_id, broadcast_type, is_read, created_at)
               VALUES (?, ?, ?, ?, 'broadcast', 0, datetime('now'))""",
            [(uid, title, message[:500], team_id) for uid in target_ids],
        )
        conn.commit()
        _log_chat_admin_audit(
            conn, 'ADMIN_BROADCAST', 'official_chat_notifications', None,
            f"mode={mode}, delivered={len(target_ids)}",
        )
        conn.commit()

        # Only registered recipients need a provider call. Collect targets first
        # and close the DB connection before dispatching onto the isolated pool.
        # Guard post-commit lookup so transient errors never cause retries that
        # duplicate committed broadcast rows.
        web_ids, fcm_ids = [], []
        if send_push:
            try:
                web_ids, fcm_ids = _collect_broadcast_push_targets(c, target_ids)
            except Exception:
                logger.warning("Broadcast push target lookup failed after commit (mode=%s)", mode, exc_info=True)
        conn.close()
        conn = None

        queued_web = queued_fcm = dropped = 0
        if send_push and (web_ids or fcm_ids):
            try:
                queued_web, queued_fcm, dropped = _enqueue_broadcast_pushes(
                    web_ids, fcm_ids, title, message[:160], "/chat?open=team", tag="admin-broadcast"
                )
            except Exception:
                logger.warning("Team broadcast push enqueue failed", exc_info=True)

        # Realtime alert to online users.
        _notify_user_social_event(*target_ids)
        try:
            for start in range(0, len(target_ids), 100):
                broadcast_supabase_chat_event([
                    (f"chat_user_{uid}", "friend_event", {"action": "admin_broadcast"})
                    for uid in target_ids[start:start + 100]
                ])
        except Exception:
            pass

        push_queued = queued_web + queued_fcm
        return success_response({
            'delivered': len(target_ids),
            'push_sent': push_queued,
            'push_queued': push_queued,
            'push_dropped': dropped,
            'push_async': True,
            'mode': mode,
            'sender_id': team_id,
            'sender_name': 'JDLX Chat Team',
        }, f"Broadcast delivered to {len(target_ids)} user(s)")
    finally:
        if conn is not None:
            conn.close()


@chat_bp.route('/admin/broadcast-history', methods=['GET'])
@admin_or_chat_token_required
@db_retry_on_transient
def admin_broadcast_history():
    """JDLX Team Admin: list broadcasts sent by the JDLX Chat Team system user."""
    admin_err = _require_chat_admin()
    if admin_err:
        return admin_err

    team_id = get_chat_team_user_id()
    limit, offset = _admin_pagination()

    conn = get_db()
    try:
        c = conn.cursor()
        # Distinct broadcasts sent by the JDLX Chat Team system user.
        rows = c.execute(
            """SELECT sender_id, title, message, broadcast_type, created_at,
                      COUNT(*) AS delivery_count,
                      SUM(CASE WHEN is_read = 1 THEN 1 ELSE 0 END) AS read_count
                 FROM official_chat_notifications
                WHERE sender_id = ? AND broadcast_type = 'broadcast'
             GROUP BY sender_id, title, message, created_at
             ORDER BY created_at DESC
                 LIMIT ? OFFSET ?""",
            (team_id, limit, offset),
        ).fetchall()
        history = []
        for r in rows:
            d = dict(r)
            d['created_at'] = format_utc_iso(d.get('created_at'))
            history.append(d)
        return success_response({'broadcasts': history}, "Broadcast history retrieved")
    finally:
        conn.close()


@chat_bp.route('/unread-count', methods=['GET'])
@chat_token_required
def get_chat_unread_count():
    """Returns isolated unread count for Official Chat badge."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        # Count every unread message in ANY room the user participates in.
        # The old query only looked at rooms where user_id = me (legacy support
        # rooms) and excluded sender_type='user', so direct messages were never
        # counted at all - and for the user_two_id side of a DM room nothing
        # was counted even in the room filter.
        cursor.execute(
            """SELECT COUNT(*) AS unread_msgs
               FROM official_chat_messages m
               JOIN official_chat_rooms r ON m.room_id = r.id
               LEFT JOIN official_chat_room_clears cc
                 ON cc.room_id = m.room_id AND cc.user_id = ?
               LEFT JOIN official_chat_read_state grs
                 ON grs.room_id = m.room_id AND grs.user_id = ?
               WHERE (
                   (COALESCE(r.room_type, 'direct') != 'group' AND m.is_read = 0 AND (r.user_id = ? OR r.user_two_id = ?))
                   OR (r.room_type = 'group' AND COALESCE(r.status, 'active') != 'deleted'
                       AND m.room_id IN (SELECT room_id FROM official_chat_group_members WHERE user_id = ?)
                       AND m.id > COALESCE(grs.last_read_id, 0))
                 )
                 AND (m.user_id != ? OR m.sender_type != 'user')
                 AND COALESCE(m.deleted, 0) = 0
                 AND m.id > COALESCE(cc.cleared_upto_id, 0)
                 AND m.id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)""",
            (user_id, user_id, user_id, user_id, user_id, user_id, user_id)
        )
        unread_msgs = cursor.fetchone()['unread_msgs'] or 0

        cursor.execute(
            "SELECT COUNT(*) AS unread_notifs FROM official_chat_notifications WHERE user_id = ? AND is_read = 0",
            (user_id,)
        )
        unread_notifs = cursor.fetchone()['unread_notifs'] or 0

        return success_response({
            'unread_messages': unread_msgs,
            'unread_notifications': unread_notifs,
            # The bell badge opens the notification centre, so it must match the
            # unread rows listed there. Every chat message ALSO writes a mirror
            # row into official_chat_notifications for its recipient (DM, group,
            # specialist), so adding unread_msgs here double-counted each unread
            # chat: one unread message made the badge show "2" forever.
            'total_unread': unread_notifs
        }, "Unread count retrieved")
    finally:
        conn.close()


@chat_bp.route('/clear', methods=['POST'])
@chat_token_required
def clear_chat_history():
    """Clears user's active official chat messages and resets conversation."""
    user_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        # Support room ONLY. This query used to match a DM room whenever the
        # caller was its lower-id participant and then DELETE all of its
        # messages for BOTH sides - which is exactly how direct-chat history
        # vanished. Direct rooms are cleared through /rooms/<id>/clear, which
        # is participant-checked and per-user.
        cursor.execute(
            "SELECT id FROM official_chat_rooms WHERE user_id = ? AND status = 'active' AND user_two_id IS NULL",
            (user_id,)
        )
        room = cursor.fetchone()
        if room:
            room_id = room['id']
            cursor.execute("DELETE FROM official_chat_messages WHERE room_id = ?", (room_id,))
            # Preserve official JDLX Chat Team broadcast updates (read-only history).
            cursor.execute(
                f"DELETE FROM official_chat_notifications WHERE user_id = ? AND NOT COALESCE(({_TEAM_UPDATE}), 0)",
                (user_id,),
            )
            
            # Re-seed welcome message
            cursor.execute("SELECT name FROM chat_users WHERE id = ?", (user_id,))
            u_row = cursor.fetchone()
            user_name = u_row['name'] if u_row and u_row['name'] else 'Customer'
            
            welcome_text = (
                f"Hello {user_name}! 👋 Conversation restarted.\n"
                "I am your assigned JDLX Specialist. How can I assist you right now?"
            )
            cursor.execute(
                """INSERT INTO official_chat_messages 
                   (room_id, user_id, sender_type, sender_name, message, message_type, is_read)
                   VALUES (?, ?, 'specialist', 'JDLX Senior Specialist (Verified)', ?, 'text', 0)""",
                (room_id, user_id, welcome_text)
            )
            cursor.execute(
                "UPDATE official_chat_rooms SET last_message = ?, last_message_at = CURRENT_TIMESTAMP WHERE id = ?",
                ("Conversation restarted", room_id)
            )
            conn.commit()

        return success_response(None, "Chat conversation restarted")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/typing', methods=['POST', 'DELETE'])
@chat_token_required
def set_room_typing(room_id):
    """Refresh or clear only the caller's short-lived typing state."""
    my_id = request.chat_user['user_id']
    stopping = request.method == 'DELETE'
    if not check_chat_rate_limit("typing_stop" if stopping else "typing", f"user_{my_id}", max_requests=60, window_seconds=60):
        return error_response("Too many typing updates.", 429)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, room_allowed = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

        if stopping:
            cursor.execute("DELETE FROM chat_typing WHERE room_id = ? AND user_id = ?", (room_id, my_id))
            removed = cursor.rowcount
            conn.commit()
            if removed:
                _notify_room_event(room_id)
            return success_response(None, "Typing stopped")

        my_ghost = get_ghost_settings_for_user(cursor, my_id)
        if my_ghost.get('hide_typing_indicator'):
            return success_response(None, "Typing suppressed by Ghost Mode")

        cursor.execute(
            "INSERT OR REPLACE INTO chat_typing (room_id, user_id, updated_at) VALUES (?, ?, ?)",
            (room_id, my_id, int(time.time()))
        )
        conn.commit()
        # Wake waiting peers for a new burst, not on every heartbeat.
        data = request.get_json(silent=True)
        if isinstance(data, dict) and data.get('started') is True:
            _notify_room_event(room_id)
        return success_response(None, "Typing state updated")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/events', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def poll_room_events(room_id):
    """Long-poll realtime events for a room: new messages + presence.

    Read typing once, immediately before responding. A snapshot taken before
    waiting could replay an expired indicator or miss a new one. Read receipts
    and edit/delete/reaction changes travel via the broadcast channel.

    Read state is still WRITTEN here (messages fetched by this poll are marked
    read, which drives unread badges); only the peer's receipt is no longer
    read back on every cycle.

    Long-poll instead of WebSocket/SSE keeps the sync gunicorn deployment
    working (no new dependency/worker class) while still delivering messages in
    well under a second instead of the old 4s full-room poll. Requests are
    capped at ~12s so a thread is never held indefinitely.
    """
    my_id = request.chat_user['user_id']
    if not _check_memory_rate_limit("room_events", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many realtime checks. Please slow down.", 429)
    after_id = request.args.get('after_message_id', type=int) or 0
    timeout = request.args.get('timeout', type=int) or 3
    timeout = max(1, min(timeout, 4))
    known_online = request.args.get('online', type=int)

    conn = get_db()
    hub_key = (_db_namespace(), int(room_id))
    single_worker = _is_single_worker_mode()
    wait_entry, _ = _ROOM_EVENT_HUB.acquire(hub_key) if single_worker else (None, 0)
    try:
        cursor = conn.cursor()
        room, room_allowed = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

        is_group_room = room.get('room_type') == 'group'
        other_id = None if is_group_room else (
            room['user_two_id'] if room['user_id'] == my_id else room['user_id']
        )

        cursor.execute(
            "SELECT cleared_upto_id FROM official_chat_room_clears WHERE room_id = ? AND user_id = ?",
            (room_id, my_id)
        )
        cleared_row = cursor.fetchone()
        cleared_upto = (cleared_row['cleared_upto_id'] if cleared_row else 0) or 0

        # Reuse e2e_secret already loaded by get_chat_room_for_user.
        room_secret = room.get('e2e_secret')

        deadline = time.time() + timeout
        attempted_presence = False
        last_online_check = 0
        peer_online = None
        peer_last_seen = None
        ghost_map = get_ghost_settings_map(cursor, [my_id, other_id] if other_id else [my_id])
        my_ghost = ghost_map.get(int(my_id), {})
        peer_ghost = ghost_map.get(int(other_id), {}) if other_id else {}
        can_see_peer_online = bool(other_id) and (not my_ghost.get('hide_online_status')) and (not peer_ghost.get('hide_online_status'))
        can_see_peer_last_seen = bool(other_id) and (not my_ghost.get('hide_last_seen')) and (not peer_ghost.get('hide_last_seen'))
        hide_receipts = bool(my_ghost.get('hide_read_receipts'))
        def event_response(messages):
            # The request may have released its DB connection while sleeping.
            # The current cursor belongs to the reacquired connection.
            now = int(time.time())
            typing_user_id = typing_name = None
            if (other_id or is_group_room) and not my_ghost.get('hide_typing_indicator'):
                try:
                    cursor.execute(
                        """SELECT t.user_id, u.name, u.username
                           FROM chat_typing t
                           JOIN chat_users u ON u.id = t.user_id
                           LEFT JOIN chat_ghost_settings g ON g.user_id = t.user_id
                           LEFT JOIN chat_ghost_settings viewer ON viewer.user_id = ?
                           WHERE t.room_id = ? AND t.updated_at >= ? AND t.user_id != ?
                             AND COALESCE(g.hide_typing_indicator, 0) = 0
                             AND COALESCE(viewer.hide_typing_indicator, 0) = 0
                           ORDER BY t.updated_at DESC, t.user_id LIMIT 1""",
                        (my_id, room_id, now - 5, my_id),
                    )
                    typing = cursor.fetchone()
                    if typing:
                        typing_user_id = typing["user_id"]
                        if is_group_room:
                            typing_name = typing["name"] or typing["username"] or None
                except Exception:
                    # Missing typing tables on older deployments must not break chat.
                    pass
            return success_response({
                'messages': messages,
                'peer_typing': typing_user_id is not None,
                'peer_typing_user_id': typing_user_id,
                'peer_typing_user_name': typing_name,
                'peer_online': peer_online,
                'peer_last_seen': peer_last_seen,
                'cleared_upto_id': cleared_upto,
                'server_time': now
            }, "Events retrieved" if messages else "No new events")

        woken = False
        while True:
            now = int(time.time())
            seen_seq = _ROOM_EVENT_HUB.current_seq(wait_entry) if wait_entry is not None else 0
            # Presence heartbeat: process-wide 45s throttle per user so a 3s
            # poll doesn't write last_seen_at on every single HTTP request.
            if not attempted_presence and _should_ping_presence(my_id, now):
                attempted_presence = True
                try:
                    cursor.execute(
                        "UPDATE chat_users SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?",
                        (my_id,)
                    )
                    conn.commit()
                    _mark_presence_pinged(my_id, now)
                except Exception as hb_err:
                    # Presence is only a heartbeat: never fail the poll for it.
                    # Turso rolls back an interactive transaction that sat idle
                    # on a pooled stream ("SQLITE_BUSY ... idle for too long"),
                    # which leaves that connection unusable, so the next
                    # statement turned the whole long-poll into a 500 for the
                    # client. Swap in a fresh connection and keep polling; the
                    # next ping retries the write.
                    logger.warning("Long-poll presence heartbeat failed: %s", hb_err)
                    try:
                        conn.close()
                    except Exception:
                        pass
                    reset_request_db()
                    conn = get_db()
                    cursor = conn.cursor()

            cursor.execute(
                f"""SELECT {CHAT_MESSAGE_COLUMNS} FROM official_chat_messages
                    WHERE room_id = ? AND id > ? AND id > ?
                      AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                    ORDER BY id ASC LIMIT 100""",
                (room_id, after_id, cleared_upto, my_id)
            )
            rows = cursor.fetchall()

            if other_id:
                # The peer's online flag changes slowly; querying it every
                # 0.75s cycle was one of the biggest remote-DB read loads.
                if peer_online is None or now - last_online_check >= 15:
                    cursor.execute(
                        """SELECT CASE WHEN last_seen_at >= datetime('now', '-90 seconds')
                                       THEN 1 ELSE 0 END AS online,
                                  last_seen_at
                           FROM chat_users WHERE id = ?""",
                        (other_id,)
                    )
                    online_row = cursor.fetchone()
                    peer_online = bool(online_row and online_row['online']) if can_see_peer_online else False
                    peer_last_seen = (
                        format_utc_iso(online_row['last_seen_at'])
                        if (can_see_peer_last_seen and online_row and online_row['last_seen_at'])
                        else None
                    )
                    last_online_check = now
            else:
                peer_online = False
                peer_last_seen = None

            online_changed = (known_online is not None) and (int(peer_online) != int(known_online))

            if rows or online_changed:
                merged = {}
                for row in rows:
                    merged[row['id']] = dict(row)
                messages = sorted(merged.values(), key=lambda m: m['id'])
                if messages:
                    _attach_message_reactions(cursor, messages, my_id)
                    key_ids = [my_id, other_id] if other_id else [my_id]
                    ph = ",".join("?" for _ in key_ids)
                    cursor.execute(
                        f"SELECT id, public_key FROM chat_users WHERE id IN ({ph})",
                        key_ids,
                    )
                    pubkeys = {r['id']: r['public_key'] for r in cursor.fetchall()}
                    my_pubkey = pubkeys.get(my_id) or None
                    peer_pubkey = pubkeys.get(other_id) if other_id else None
                    group_other_count, group_min_read = 0, 0
                    group_del_other_count, group_min_delivered = 0, 0
                    peer_last_delivered_id = 0
                    has_own_user_msg = any(m.get('user_id') == my_id and (m.get('sender_type') or 'user') == 'user' for m in messages)
                    if has_own_user_msg:
                        if is_group_room:
                            if not hide_receipts:
                                group_other_count, group_min_read = _group_min_visible_read_state(cursor, room_id, my_id)
                            group_del_other_count, group_min_delivered = _group_min_delivered_state(cursor, room_id, my_id)
                        elif other_id:
                            cursor.execute(
                                """SELECT MAX(COALESCE(last_delivered_id, 0), COALESCE(last_read_id, 0)) AS del_id
                                   FROM official_chat_read_state WHERE room_id = ? AND user_id = ?""",
                                (room_id, other_id),
                            )
                            del_row = cursor.fetchone()
                            peer_last_delivered_id = int(del_row['del_id'] or 0) if del_row else 0

                    for m in messages:
                        msg_text = str(m.get('message') or '')
                        m['e2e_secret'] = room_secret if msg_text.startswith('enc:v1:') else None
                        m['contact_public_key'] = peer_pubkey
                        if m.get('user_id') == my_id:
                            m['sender_public_key'] = my_pubkey
                            m['recipient_public_key'] = peer_pubkey
                            if (m.get('sender_type') or 'user') == 'user':
                                if is_group_room:
                                    m['is_read'] = 1 if (not hide_receipts and group_other_count > 0 and m['id'] <= group_min_read) else 0
                                    m['is_delivered'] = 1 if (m['is_read'] or (group_del_other_count > 0 and m['id'] <= group_min_delivered)) else 0
                                else:
                                    m['is_delivered'] = 1 if (m.get('is_read') or m['id'] <= peer_last_delivered_id) else 0
                        else:
                            m['sender_public_key'] = peer_pubkey
                            m['recipient_public_key'] = my_pubkey
                        _sanitize_chat_message(m, viewer_id=my_id, viewer_hide_receipts=hide_receipts)
                if rows:
                    # Reading via long-poll counts as read too (badge + receipts).
                    # Same authorship rule as the clear endpoint: staff rows carry
                    # the viewer's own user_id, so they must still mark as read.
                    cursor.execute(
                        """UPDATE official_chat_messages SET is_read = 1, receipt_hidden = ?
                           WHERE room_id = ? AND is_read = 0
                             AND (user_id != ? OR sender_type != 'user')""",
                        (1 if hide_receipts else 0, room_id, my_id)
                    )
                    cursor.execute(
                        """SELECT MAX(id) AS max_id FROM official_chat_messages
                           WHERE room_id = ? AND (user_id != ? OR sender_type != 'user')""",
                        (room_id, my_id)
                    )
                    latest = cursor.fetchone()
                    latest_id = int(latest['max_id'] or 0) if latest else 0
                    if latest_id:
                        _record_room_read_progress(cursor, room_id, my_id, latest_id, now, hide_receipt=hide_receipts)
                    try:
                        conn.commit()
                        _notify_user_social_event(my_id)
                        if not hide_receipts and other_id:
                            _notify_user_social_event(other_id)
                    except Exception as commit_err:
                        # Same as the history endpoint: the messages were read,
                        # so deliver them; only the tick/bookkeeping write is
                        # lost if the stream died while sleeping.
                        if not is_transient_db_error(commit_err):
                            raise
                        logger.warning("Long-poll read-state commit failed: %s", commit_err)

                return event_response(messages)

            remaining = deadline - time.time()
            if woken or remaining <= 0:
                return event_response([])

            # Hand the pooled stream back before sleeping. Holding it across
            # the gap meant every open chat occupied one pool slot for as long
            # as the chat stayed open.
            release = getattr(conn, 'release', None)
            if callable(release):
                release()
            if wait_entry is not None:
                woken = _ROOM_EVENT_HUB.wait(wait_entry, seen_seq, remaining)
            else:
                time.sleep(min(1.5, max(0.1, remaining)))
            if callable(release):
                conn = get_db()
                cursor = conn.cursor()
            if wait_entry is not None and not woken:
                return event_response([])
    finally:
        if wait_entry is not None:
            _ROOM_EVENT_HUB.release(hub_key, wait_entry)
        conn.close()


def _purge_mutually_cleared_room_data(cursor, room_id, room, upload_folder):
    """Physically purge messages/calls/media only once EVERY participant cleared them.

    Single-side clear hides history behind the caller's per-user watermark while
    keeping the other participant's copy intact. Once every participant in a DM
    or group has cleared up to a common message/call ID, those rows are no
    longer visible to anyone and can be safely removed from the database.
    """
    is_group = room.get('room_type') == 'group'
    participant_ids = []
    if is_group:
        cursor.execute(
            "SELECT user_id FROM official_chat_group_members WHERE room_id = ?",
            (room_id,),
        )
        participant_ids = [int(r['user_id']) for r in cursor.fetchall()]
    elif room.get('user_two_id') is not None:
        u1 = room.get('user_id')
        u2 = room.get('user_two_id')
        if u1 is not None and u2 is not None:
            participant_ids = [int(u1), int(u2)] if int(u1) != int(u2) else [int(u1)]
    else:
        # Legacy single-user support rooms retain server logs for admin review.
        return 0, 0

    if not participant_ids:
        return 0, 0

    ph = ','.join('?' for _ in participant_ids)
    cursor.execute(
        f"""SELECT user_id, COALESCE(cleared_upto_id, 0) AS cleared_upto_id,
                   COALESCE(cleared_upto_call_id, 0) AS cleared_upto_call_id
            FROM official_chat_room_clears
            WHERE room_id = ? AND user_id IN ({ph})""",
        (room_id, *participant_ids),
    )
    clear_rows = {int(r['user_id']): dict(r) for r in cursor.fetchall()}
    if len(clear_rows) < len(set(participant_ids)):
        return 0, 0

    purge_msg_id = min(clear_rows[uid]['cleared_upto_id'] for uid in set(participant_ids))
    purge_call_id = 0 if is_group else min(clear_rows[uid]['cleared_upto_call_id'] for uid in set(participant_ids))

    purged_msgs = 0
    if purge_msg_id > 0:
        cursor.execute(
            """SELECT media_url FROM official_chat_messages
               WHERE room_id = ? AND id <= ? AND media_url IS NOT NULL""",
            (room_id, purge_msg_id),
        )
        media_candidates = [
            fname
            for fname in (_extract_chat_upload_filename(r['media_url']) for r in cursor.fetchall())
            if fname
        ]
        cursor.execute(
            """DELETE FROM chat_message_reactions
               WHERE message_id IN (
                   SELECT id FROM official_chat_messages WHERE room_id = ? AND id <= ?
               )""",
            (room_id, purge_msg_id),
        )
        cursor.execute(
            """DELETE FROM chat_message_hides
               WHERE message_id IN (
                   SELECT id FROM official_chat_messages WHERE room_id = ? AND id <= ?
               )""",
            (room_id, purge_msg_id),
        )
        cursor.execute(
            "DELETE FROM official_chat_messages WHERE room_id = ? AND id <= ?",
            (room_id, purge_msg_id),
        )
        purged_msgs = max(0, int(cursor.rowcount or 0))
        if purged_msgs > 0:
            has_newer = cursor.execute(
                "SELECT 1 FROM official_chat_messages WHERE room_id = ? LIMIT 1",
                (room_id,),
            ).fetchone()
            if not has_newer:
                cursor.execute(
                    "UPDATE official_chat_rooms SET last_message = '' WHERE id = ?",
                    (room_id,),
                )
        if media_candidates:
            try:
                _delete_unreferenced_chat_media_files(cursor, media_candidates, upload_folder)
            except Exception as media_err:
                logger.warning("Post-purge media cleanup skipped for room %s: %s", room_id, media_err)

    purged_calls = 0
    if purge_call_id > 0:
        cursor.execute(
            """DELETE FROM official_chat_calls
               WHERE room_id = ? AND id <= ?
                 AND COALESCE(state, '') NOT IN ('ringing', 'active')""",
            (room_id, purge_call_id),
        )
        purged_calls = max(0, int(cursor.rowcount or 0))

    return purged_msgs, purged_calls


@chat_bp.route('/rooms/<int:room_id>/clear', methods=['POST'])
@chat_token_required
def clear_room_history(room_id):
    """Clear a conversation for the CALLER only, purging mutually cleared data."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    clear_memories = bool(data.get('clear_memories')) if isinstance(data, dict) else False
    # "Delete Chat" (WhatsApp-style) = clear + server-side per-user tombstone
    # so the room stays out of the caller's list on every device / after
    # re-login until a newer message resurrects it. Plain clears leave the
    # room listed (empty), exactly as before.
    delete_from_list = bool(data.get('delete_from_list') or data.get('delete_chat')) if isinstance(data, dict) else False

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, room_allowed = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not room_allowed:
            return error_response("Access denied to this chat room", 403)

        cursor.execute(
            """SELECT COALESCE(cleared_upto_id, 0) AS prev_msg_id,
                      COALESCE(cleared_upto_call_id, 0) AS prev_call_id,
                      deleted_at AS prev_deleted_at
               FROM official_chat_room_clears
               WHERE room_id = ? AND user_id = ?""",
            (room_id, my_id),
        )
        prev_clear = cursor.fetchone()
        prev_msg_id = int(prev_clear['prev_msg_id'] or 0) if prev_clear else 0
        prev_call_id = int(prev_clear['prev_call_id'] or 0) if prev_clear else 0
        prev_deleted_at = prev_clear['prev_deleted_at'] if prev_clear else None

        cursor.execute(
            "SELECT COALESCE(MAX(id), 0) AS max_id FROM official_chat_messages WHERE room_id = ?",
            (room_id,)
        )
        max_id = max(prev_msg_id, int(cursor.fetchone()['max_id'] or 0))
        cursor.execute(
            "SELECT COALESCE(MAX(id), 0) AS max_call_id FROM official_chat_calls WHERE room_id = ?",
            (room_id,)
        )
        max_call_id = max(prev_call_id, int(cursor.fetchone()['max_call_id'] or 0))
        # Resolve the delete-from-list marker for this clear:
        # - explicit Delete Chat: stamp deleted_at now;
        # - plain clear after a post-delete message already resurrected the
        #   room (a message exists above the previous watermark): drop the
        #   marker so the emptied room stays listed, as a plain clear always
        #   has;
        # - otherwise preserve any existing marker untouched.
        if delete_from_list:
            next_deleted_at = datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%d %H:%M:%S')
        elif prev_deleted_at:
            resurrected = cursor.execute(
                "SELECT 1 FROM official_chat_messages WHERE room_id = ? AND id > ? LIMIT 1",
                (room_id, prev_msg_id),
            ).fetchone()
            next_deleted_at = None if resurrected else prev_deleted_at
        else:
            next_deleted_at = None
        cursor.execute(
            """INSERT INTO official_chat_room_clears
               (room_id, user_id, cleared_upto_id, cleared_upto_call_id, cleared_at, deleted_at)
               VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, ?)
               ON CONFLICT(room_id, user_id) DO UPDATE SET
                   cleared_upto_id = MAX(official_chat_room_clears.cleared_upto_id, excluded.cleared_upto_id),
                   cleared_upto_call_id = MAX(COALESCE(official_chat_room_clears.cleared_upto_call_id, 0), excluded.cleared_upto_call_id),
                   cleared_at = excluded.cleared_at,
                   deleted_at = excluded.deleted_at""",
            (room_id, my_id, max_id, max_call_id, next_deleted_at)
        )
        if room.get("room_type") == "group":
            cursor.execute(
                '''UPDATE official_chat_room_clears SET cleared_upto_event_id=COALESCE(
                       (SELECT MAX(id) FROM official_chat_group_events WHERE room_id=?),0)
                   WHERE room_id=? AND user_id=?''', (room_id, room_id, my_id)
            )

        # Resolve unread state while respecting caller's Ghost Mode receipt privacy.
        my_ghost = get_ghost_settings_for_user(cursor, my_id)
        hide_receipts = bool(my_ghost.get('hide_read_receipts'))
        cursor.execute(
            """UPDATE official_chat_messages
               SET is_read = 1, receipt_hidden = ?
               WHERE room_id = ? AND is_read = 0
                 AND (user_id != ? OR sender_type != 'user')""",
            (1 if hide_receipts else 0, room_id, my_id)
        )
        if max_id > 0:
            _record_room_read_progress(
                cursor, room_id, my_id, max_id, int(time.time()), hide_receipt=hide_receipts
            )

        # Clear room-scoped message/call notifications while keeping read-only Team Updates intact.
        cursor.execute(
            f"""DELETE FROM official_chat_notifications
                WHERE user_id = ? AND room_id = ? AND NOT COALESCE(({_TEAM_UPDATE}), 0)""",
            (my_id, room_id),
        )

        deleted_memories = 0
        if clear_memories:
            cursor.execute(
                "DELETE FROM chat_memories WHERE user_id = ? AND room_id = ?",
                (my_id, room_id),
            )
            deleted_memories = max(0, int(cursor.rowcount or 0))

        upload_folder = current_app.config.get(
            'UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads')
        )
        purged_msgs, purged_calls = _purge_mutually_cleared_room_data(
            cursor, room_id, room, upload_folder
        )

        conn.commit()
        _notify_user_social_event(my_id)
        return success_response(
            {
                'room_id': room_id,
                'cleared_upto_id': max_id,
                'cleared_upto_call_id': max_call_id,
                'deleted_memories': deleted_memories,
                'purged_messages': purged_msgs,
                'purged_calls': purged_calls,
                'deleted_from_list': bool(delete_from_list),
                'deleted_at': next_deleted_at,
            },
            "Conversation cleared"
        )
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# HELP & SUPPORT TICKETS (chat users + public non-user grievances)
# -----------------------------------------------------------------------------

_CHAT_SUPPORT_CATEGORIES = (
    'account', 'security', 'harassment', 'messaging', 'calls', 'bug', 'other',
)
_CHAT_SUPPORT_STATUSES = ('open', 'in_progress', 'resolved', 'closed')
_CHAT_SUPPORT_PRIORITIES = ('normal', 'urgent')
_CHAT_SUPPORT_STATUS_LABELS = {
    'open': 'Open',
    'in_progress': 'In progress',
    'resolved': 'Resolved',
    'closed': 'Closed',
}


def _require_chat_support_admin():
    admin_user = getattr(request, 'admin_user', None) or {}
    role = str(admin_user.get('role') or '').strip().lower()
    if role not in ('super_admin', 'admin', 'manager', 'support_admin'):
        return error_response("Insufficient admin privileges for this action", 403)
    return None


def _generate_chat_support_ticket_number(cursor):
    prefix = datetime.datetime.now(datetime.timezone.utc).strftime('JDLX-%y%m%d-')
    for _ in range(12):
        candidate = prefix + secrets.token_hex(3).upper()
        cursor.execute(
            "SELECT 1 FROM chat_support_tickets WHERE ticket_number = ? LIMIT 1",
            (candidate,),
        )
        if not cursor.fetchone():
            return candidate
    return prefix + secrets.token_hex(6).upper()


def _normalize_chat_support_evidence(raw_url):
    value = str(raw_url or '').strip()
    if not value:
        return None, None
    path = value.split('?', 1)[0].strip()
    if not (path.startswith('/static/uploads/') or path.startswith('/api/media-proxy/')):
        return None, "Invalid evidence attachment"
    filename = path.rsplit('/', 1)[-1]
    if not _CHAT_UPLOAD_FILENAME_RE.match(filename) or not filename.startswith('chat_'):
        return None, "Invalid evidence attachment"
    return f"/static/uploads/{filename}", None


def _serialize_chat_support_ticket(row):
    ticket = dict(row)
    evidence = ticket.get('evidence_url')
    ticket['evidence_url'] = signed_media_url(evidence) if evidence else None
    for key in ('created_at', 'updated_at', 'escalated_at'):
        if ticket.get(key):
            ticket[key] = format_utc_iso(ticket[key])
    ticket['escalated'] = bool(ticket.get('escalated'))
    return ticket


def _serialize_chat_support_message(row):
    message = dict(row)
    if message.get('created_at'):
        message['created_at'] = format_utc_iso(message['created_at'])
    return message


def _insert_chat_support_message(
    cursor, ticket_id, sender_type, message, *, sender_id=None, sender_name=None
):
    cursor.execute(
        """INSERT INTO chat_support_ticket_messages
           (ticket_id, sender_type, sender_id, sender_name, message)
           VALUES (?, ?, ?, ?, ?)""",
        (ticket_id, sender_type, sender_id, sender_name, message[:5000]),
    )
    cursor.execute(
        "UPDATE chat_support_tickets SET updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (ticket_id,),
    )
    return cursor.lastrowid


def _insert_chat_support_notification(cursor, user_id, title, message):
    if not user_id:
        return False
    cursor.execute(
        "INSERT INTO official_chat_notifications (user_id, title, message) VALUES (?, ?, ?)",
        (int(user_id), title[:120], message[:500]),
    )
    return True


def _validate_chat_support_payload(data, *, require_contact=False):
    category = str(data.get('category') or '').strip().lower()
    if category not in _CHAT_SUPPORT_CATEGORIES:
        return None, "Please select a valid complaint category."
    subject = str(data.get('subject') or '').strip()
    description = str(data.get('description') or '').strip()
    if len(subject) < 3 or len(subject) > 140:
        return None, "Subject must be between 3 and 140 characters."
    if len(description) < 10 or len(description) > 5000:
        return None, "Description must be between 10 and 5000 characters."
    payload = {
        'category': category,
        'subject': subject,
        'description': description,
    }
    if require_contact:
        name = str(data.get('name') or data.get('contact_name') or '').strip()
        email = str(data.get('email') or data.get('contact_email') or '').strip().lower()
        phone = str(data.get('phone') or data.get('contact_phone') or '').strip()
        if len(name) < 2 or len(name) > 100:
            return None, "Please enter your name (2-100 characters)."
        if not is_valid_chat_email(email):
            return None, "Please enter a valid email address."
        if phone and (len(phone) < 6 or len(phone) > 30):
            return None, "Please enter a valid phone number."
        payload.update({'contact_name': name, 'contact_email': email, 'contact_phone': phone})
    return payload, None


@chat_bp.route('/support/tickets', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def create_chat_support_ticket():
    """Create a Help & Support complaint ticket for the signed-in chat user."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("support_ticket_create", f"user_{my_id}", max_requests=5, window_seconds=3600):
        return error_response("Too many support requests. Please try again later.", 429)
    data = json_dict_body(request)
    payload, err = _validate_chat_support_payload(data)
    if err:
        return error_response(err, 400)
    evidence_url, evidence_err = _normalize_chat_support_evidence(data.get('evidence_url'))
    if evidence_err:
        return error_response(evidence_err, 400)
    priority = 'urgent' if data.get('urgent') else 'normal'
    conn = get_db()
    try:
        cursor = conn.cursor()
        if evidence_url:
            ok, media_err = _validate_media_ref_ownership(cursor, evidence_url, my_id)
            if not ok:
                return error_response(media_err or "Invalid evidence attachment", 403)
        ticket_number = _generate_chat_support_ticket_number(cursor)
        cursor.execute(
            """INSERT INTO chat_support_tickets
               (ticket_number, user_id, category, subject, description, evidence_url,
                priority, status, escalated, escalated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, CASE WHEN ? = 'urgent' THEN CURRENT_TIMESTAMP ELSE NULL END)""",
            (
                ticket_number, my_id, payload['category'], payload['subject'],
                payload['description'], evidence_url, priority,
                1 if priority == 'urgent' else 0, priority,
            ),
        )
        ticket_id = cursor.lastrowid
        _insert_chat_support_message(
            cursor, ticket_id, 'user', payload['description'],
            sender_id=my_id, sender_name=request.chat_user.get('name') or request.chat_user.get('username'),
        )
        _insert_chat_support_notification(
            cursor, my_id, f"Support request received · {ticket_number}",
            "We have received your complaint. Our support team will review it shortly.",
        )
        log_chat_security_event(
            conn, my_id, 'SUPPORT_TICKET_CREATED',
            f"Ticket {ticket_number} ({payload['category']})", commit=False,
        )
        conn.commit()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        ticket = _serialize_chat_support_ticket(cursor.fetchone())
        _dispatch_chat_pushes(
            [my_id], f"Support request received · {ticket_number}",
            "Our support team will review your complaint shortly.",
            f"/support?ticket={ticket_id}", tag=f"support-{ticket_id}",
        )
        return success_response(ticket, "Support request submitted successfully")
    finally:
        conn.close()


@chat_bp.route('/support/tickets', methods=['GET'])
@chat_token_required
def list_chat_support_tickets():
    """List the signed-in chat user's support tickets (active first)."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT * FROM chat_support_tickets
               WHERE user_id = ?
               ORDER BY
                 CASE status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END,
                 updated_at DESC, id DESC
               LIMIT 100""",
            (my_id,),
        )
        tickets = [_serialize_chat_support_ticket(row) for row in cursor.fetchall()]
        return success_response(tickets, "Support tickets fetched")
    finally:
        conn.close()


@chat_bp.route('/support/tickets/<int:ticket_id>', methods=['GET'])
@chat_token_required
def get_chat_support_ticket(ticket_id):
    """Ticket detail + full conversation for the owning chat user."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM chat_support_tickets WHERE id = ? AND user_id = ?",
            (ticket_id, my_id),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        cursor.execute(
            """SELECT * FROM chat_support_ticket_messages
               WHERE ticket_id = ? ORDER BY id ASC LIMIT 500""",
            (ticket_id,),
        )
        ticket = _serialize_chat_support_ticket(row)
        ticket['messages'] = [_serialize_chat_support_message(m) for m in cursor.fetchall()]
        return success_response(ticket, "Support ticket fetched")
    finally:
        conn.close()


@chat_bp.route('/support/tickets/<int:ticket_id>/messages', methods=['POST'])
@chat_token_required
def reply_chat_support_ticket(ticket_id):
    """Add a user reply to an open/in-progress ticket."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("support_ticket_reply", f"user_{my_id}", max_requests=30, window_seconds=3600):
        return error_response("Too many replies. Please try again later.", 429)
    data = json_dict_body(request)
    message = str(data.get('message') or '').strip()
    if not message or len(message) > 4000:
        return error_response("Please enter a reply (1-4000 characters).", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM chat_support_tickets WHERE id = ? AND user_id = ?",
            (ticket_id, my_id),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        if row['status'] == 'closed':
            return error_response("This ticket is closed. Please submit a new support request.", 400)
        if row['status'] == 'resolved':
            return error_response("This ticket is resolved. Submit an appeal if you need it reopened.", 400)
        _insert_chat_support_message(
            cursor, ticket_id, 'user', message,
            sender_id=my_id, sender_name=request.chat_user.get('name') or request.chat_user.get('username'),
        )
        if row['status'] == 'open':
            cursor.execute(
                "UPDATE chat_support_tickets SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (ticket_id,),
            )
        conn.commit()
        cursor.execute(
            "SELECT * FROM chat_support_ticket_messages WHERE ticket_id = ? ORDER BY id ASC LIMIT 500",
            (ticket_id,),
        )
        return success_response(
            [_serialize_chat_support_message(m) for m in cursor.fetchall()],
            "Reply sent",
        )
    finally:
        conn.close()


@chat_bp.route('/support/tickets/<int:ticket_id>/escalate', methods=['POST'])
@chat_token_required
def escalate_chat_support_ticket(ticket_id):
    """Mark an active ticket urgent so the support team prioritises it."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("support_ticket_escalate", f"user_{my_id}", max_requests=10, window_seconds=3600):
        return error_response("Too many escalation requests. Please try again later.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM chat_support_tickets WHERE id = ? AND user_id = ?",
            (ticket_id, my_id),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        if row['status'] not in ('open', 'in_progress'):
            return error_response("Only open or in-progress tickets can be escalated.", 400)
        if row['escalated']:
            return success_response(_serialize_chat_support_ticket(row), "Ticket is already marked urgent")
        cursor.execute(
            """UPDATE chat_support_tickets
               SET priority = 'urgent', escalated = 1, escalated_at = CURRENT_TIMESTAMP,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (ticket_id,),
        )
        _insert_chat_support_message(
            cursor, ticket_id, 'system',
            "User marked this complaint as urgent. Support has been notified.",
        )
        _insert_chat_support_notification(
            cursor, my_id, f"Complaint escalated · {row['ticket_number']}",
            "Your complaint is now marked urgent. Our support team will prioritise it.",
        )
        log_chat_security_event(
            conn, my_id, 'SUPPORT_TICKET_ESCALATED', f"Ticket {row['ticket_number']}", commit=False,
        )
        conn.commit()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        ticket = _serialize_chat_support_ticket(cursor.fetchone())
        _dispatch_chat_pushes(
            [my_id], f"Complaint escalated · {row['ticket_number']}",
            "Your complaint is now marked urgent.",
            f"/support?ticket={ticket_id}", tag=f"support-{ticket_id}",
        )
        return success_response(ticket, "Complaint escalated")
    finally:
        conn.close()


@chat_bp.route('/support/tickets/<int:ticket_id>/appeal', methods=['POST'])
@chat_token_required
def appeal_chat_support_ticket(ticket_id):
    """Appeal a resolved ticket; reopens it for a second review."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("support_ticket_appeal", f"user_{my_id}", max_requests=10, window_seconds=3600):
        return error_response("Too many appeal requests. Please try again later.", 429)
    data = json_dict_body(request)
    message = str(data.get('message') or '').strip()
    if len(message) < 10 or len(message) > 2000:
        return error_response("Please explain your appeal (10-2000 characters).", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM chat_support_tickets WHERE id = ? AND user_id = ?",
            (ticket_id, my_id),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        if row['status'] != 'resolved':
            return error_response("Only resolved tickets can be appealed.", 400)
        if row['appeal_status']:
            return error_response("An appeal has already been submitted for this ticket.", 400)
        cursor.execute(
            """UPDATE chat_support_tickets
               SET status = 'open', appeal_status = 'pending', appeal_message = ?,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (message, ticket_id),
        )
        _insert_chat_support_message(
            cursor, ticket_id, 'user', message,
            sender_id=my_id, sender_name=request.chat_user.get('name') or request.chat_user.get('username'),
        )
        _insert_chat_support_message(
            cursor, ticket_id, 'system',
            "Appeal submitted. The ticket has been reopened for review.",
        )
        _insert_chat_support_notification(
            cursor, my_id, f"Appeal received · {row['ticket_number']}",
            "Your appeal has been received. The ticket is reopened for review.",
        )
        log_chat_security_event(
            conn, my_id, 'SUPPORT_TICKET_APPEALED', f"Ticket {row['ticket_number']}", commit=False,
        )
        conn.commit()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        ticket = _serialize_chat_support_ticket(cursor.fetchone())
        return success_response(ticket, "Appeal submitted")
    finally:
        conn.close()


@chat_bp.route('/support/public-tickets', methods=['POST'])
def create_public_chat_support_ticket():
    """Public grievance form for people who are not chat users."""
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("support_public_create", client_ip, max_requests=5, window_seconds=3600):
        return error_response("Too many support requests. Please try again later.", 429)
    data = json_dict_body(request)
    payload, err = _validate_chat_support_payload(data, require_contact=True)
    if err:
        return error_response(err, 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        ticket_number = _generate_chat_support_ticket_number(cursor)
        cursor.execute(
            """INSERT INTO chat_support_tickets
               (ticket_number, user_id, contact_name, contact_email, contact_phone,
                category, subject, description, priority, status)
               VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'normal', 'open')""",
            (
                ticket_number, payload['contact_name'], payload['contact_email'],
                payload['contact_phone'] or None, payload['category'],
                payload['subject'], payload['description'],
            ),
        )
        ticket_id = cursor.lastrowid
        _insert_chat_support_message(
            cursor, ticket_id, 'user', payload['description'],
            sender_name=payload['contact_name'],
        )
        try:
            _mirror_mail_from_public_ticket(
                cursor,
                ticket_number=ticket_number,
                contact_name=payload['contact_name'],
                contact_email=payload['contact_email'],
                category=payload['category'],
                subject=payload['subject'],
                description=payload['description'],
            )
        except Exception as mail_err:
            logger.debug("Public ticket mail mirror skipped: %s", mail_err)
        conn.commit()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        ticket = _serialize_chat_support_ticket(cursor.fetchone())
        ticket.pop('contact_email', None)
        ticket.pop('contact_phone', None)
        return success_response(
            {'ticket_number': ticket_number, 'ticket': ticket},
            "Grievance submitted successfully",
        )
    finally:
        conn.close()


@chat_bp.route('/support/public-tickets/<string:ticket_number>', methods=['GET'])
def get_public_chat_support_ticket(ticket_number):
    """Track a public grievance using ticket number + the email it was filed with."""
    email = str(request.args.get('email') or '').strip().lower()
    if not email:
        return error_response("Email is required to track a public grievance.", 400)
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("support_public_track", client_ip, max_requests=30, window_seconds=3600):
        return error_response("Too many tracking requests. Please try again later.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT * FROM chat_support_tickets WHERE UPPER(ticket_number) = ? AND user_id IS NULL",
            (ticket_number.strip().upper(),),
        )
        row = cursor.fetchone()
        if not row or str(row['contact_email'] or '').strip().lower() != email:
            return error_response("Ticket not found. Check the ticket ID and email address.", 404)
        cursor.execute(
            """SELECT * FROM chat_support_ticket_messages
               WHERE ticket_id = ? ORDER BY id ASC LIMIT 500""",
            (row['id'],),
        )
        ticket = _serialize_chat_support_ticket(row)
        ticket.pop('contact_email', None)
        ticket.pop('contact_phone', None)
        ticket['messages'] = [_serialize_chat_support_message(m) for m in cursor.fetchall()]
        return success_response(ticket, "Ticket fetched")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# ADMIN OFFICIAL CHAT CONTROLS ENDPOINTS
# -----------------------------------------------------------------------------

# Roles that may operate the Official Chat control panel (kept in sync with
# auth.role_guard.ADMIN_ROLES).
CHAT_SUPPORT_ADMIN_ROLES = {
    'super_admin', 'admin', 'manager', 'support_admin',
}
CHAT_CONFIG_ADMIN_ROLES = {
    'super_admin', 'admin', 'manager',
}
CHAT_ADMIN_PANEL_ROLES = CHAT_SUPPORT_ADMIN_ROLES | {
    'inventory_admin', 'delivery_admin',
}
_CHAT_ADMIN_PERMISSIONS = ('chat', 'official_chat', 'support', 'chat_support')


def _require_chat_config_admin():
    admin_user = getattr(request, 'admin_user', None) or {}
    role = str(admin_user.get('role') or '').strip().lower()
    if role not in CHAT_CONFIG_ADMIN_ROLES:
        return error_response("Insufficient admin privileges for this action", 403)
    return None


def _log_chat_admin_audit(conn, action_type, target_entity, target_id=None, description=None, *, admin_id=None, ip_address=None):
    """Best-effort audit record for chat admin panel mutations."""
    if admin_id is None:
        admin_user = getattr(request, 'admin_user', None) or {}
        admin_id = admin_user.get('user_id') or admin_user.get('sub')
    try:
        admin_id = int(admin_id)
    except (TypeError, ValueError):
        return
    if ip_address is None:
        ip_address = get_client_ip_address()
    try:
        conn.execute(
            """INSERT INTO admin_audit_logs
               (admin_id, action_type, target_entity, target_id, description, ip_address)
               VALUES (?, ?, ?, ?, ?, ?)""",
            (
                admin_id,
                str(action_type)[:64],
                str(target_entity)[:64],
                int(target_id) if target_id is not None else None,
                str(description or '')[:500] or None,
                ip_address,
            ),
        )
    except Exception as audit_err:
        logger.debug("Chat admin audit log skipped: %s", audit_err)


def _load_live_admin(payload):
    """Return the live admin row for a decoded token, or None.

    A JWT is only a snapshot of the moment it was issued. If the account was
    deleted, disabled or demoted afterwards, that stale token must stop working
    immediately - only the database is authoritative.
    """
    admin_id = payload.get('user_id') or payload.get('sub')
    try:
        admin_id = int(admin_id)
    except (TypeError, ValueError):
        return None

    conn = get_db()
    try:
        row = conn.execute(
            "SELECT id, role, account_status, min_token_iat FROM users WHERE id = ?",
            (admin_id,)
        ).fetchone()
        if not row:
            return None
        db_role = str(row['role'] or '').strip().lower()
        if db_role not in CHAT_ADMIN_PANEL_ROLES:
            return None
        if str(row['account_status'] or 'active').strip().lower() != 'active':
            return None

        min_iat = row['min_token_iat']
        if min_iat:
            tok_iat = payload.get('iat')
            try:
                # Matches chat_token_required's strictly-less comparison.
                if not tok_iat or int(tok_iat) < int(min_iat):
                    return None
            except (TypeError, ValueError):
                return None

        try:
            admin_row = conn.execute(
                "SELECT status FROM admins WHERE user_id = ? LIMIT 1",
                (admin_id,),
            ).fetchone()
            if admin_row and str(admin_row['status'] or '').strip().lower() == 'disabled':
                return None
        except Exception:
            pass

        if db_role not in CHAT_SUPPORT_ADMIN_ROLES:
            placeholders = ','.join('?' for _ in _CHAT_ADMIN_PERMISSIONS)
            perm_row = conn.execute(
                f"""SELECT 1 FROM admin_permissions
                    WHERE admin_id = ? AND permission IN ({placeholders})
                    LIMIT 1""",
                (admin_id, *_CHAT_ADMIN_PERMISSIONS),
            ).fetchone()
            if not perm_row:
                return None
    finally:
        conn.close()

    return {'id': admin_id, 'role': db_role}


def admin_token_required(f):
    @wraps(f)
    def decorated(*args, **kwargs):
        # Bearer only: a cookie-authenticated admin API is CSRF-able (a
        # cross-site form can trigger state-changing admin actions). The admin
        # SPA already sends the token in the Authorization header.
        auth_header = request.headers.get("Authorization", "")
        if not auth_header.startswith("Bearer "):
            return error_response("Admin authorization token missing", 401)
        token = auth_header.split(" ", 1)[1].strip()
        if not token:
            return error_response("Admin authorization token missing", 401)

        secret = get_secret_key()
        try:
            # An admin token without exp would be valid forever.
            payload = jwt.decode(
                token, secret, algorithms=["HS256"],
                options={"require": ["exp"]}
            )
        except Exception:
            return error_response("Invalid or expired admin session", 401)

        # Realm separation: chat / warehouse / delivery / request tokens share
        # the signing secret but are different session domains.
        token_type = str(payload.get('type') or '').strip().lower()
        if token_type and token_type not in ('access', 'admin'):
            return error_response("Admin privileges required", 403)

        claim_role = str(payload.get('role', '')).strip().lower()
        if claim_role not in CHAT_ADMIN_PANEL_ROLES:
            return error_response("Admin privileges required", 403)

        live_admin = _load_live_admin(payload)
        if not live_admin:
            return error_response("Admin privileges required", 403)
        if live_admin['role'] != claim_role:
            return error_response("Admin session is out of date. Please sign in again.", 403)
        if not _check_memory_rate_limit("chat_admin", f"admin_{live_admin['id']}", max_requests=180, window_seconds=60):
            return error_response("Too many admin requests. Please slow down.", 429)

        # Downstream guards read request.admin_user['role'] — hand them the
        # live DB role, not the token snapshot (already equality-checked
        # above, so this changes no behavior, only removes stale trust).
        request.admin_user = {**payload, 'role': live_admin['role']}
        return f(*args, **kwargs)
    return decorated


@chat_bp.route('/admin/support/tickets', methods=['GET'])
@admin_token_required
def admin_list_chat_support_tickets():
    """Admin inbox: filterable list of chat + public support tickets."""
    err = _require_chat_support_admin()
    if err:
        return err
    status = (request.args.get('status') or 'all').strip().lower()
    category = (request.args.get('category') or '').strip().lower()
    priority = (request.args.get('priority') or '').strip().lower()
    q = (request.args.get('q') or '').strip()
    try:
        limit = min(max(int(request.args.get('limit', 50)), 1), 100)
    except (TypeError, ValueError):
        limit = 50
    try:
        offset = max(int(request.args.get('offset', 0)), 0)
    except (TypeError, ValueError):
        offset = 0
    where, params = [], []
    if status in _CHAT_SUPPORT_STATUSES:
        where.append("t.status = ?")
        params.append(status)
    elif status == 'appeals':
        where.append("t.appeal_status = 'pending'")
    if category in _CHAT_SUPPORT_CATEGORIES:
        where.append("t.category = ?")
        params.append(category)
    if priority in _CHAT_SUPPORT_PRIORITIES:
        where.append("t.priority = ?")
        params.append(priority)
    if q:
        like = f"%{q}%"
        where.append(
            "(t.ticket_number LIKE ? OR t.subject LIKE ? OR t.contact_email LIKE ? "
            "OR u.username LIKE ? OR u.name LIKE ?)"
        )
        params.extend([like] * 5)
    where_sql = (" WHERE " + " AND ".join(where)) if where else ""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            f"""SELECT t.*, u.username AS user_username, u.name AS user_name
                FROM chat_support_tickets t
                LEFT JOIN chat_users u ON u.id = t.user_id
                {where_sql}
                ORDER BY
                  CASE WHEN t.priority = 'urgent' AND t.status IN ('open', 'in_progress') THEN 0 ELSE 1 END,
                  CASE t.status WHEN 'open' THEN 0 WHEN 'in_progress' THEN 1 WHEN 'resolved' THEN 2 ELSE 3 END,
                  t.updated_at DESC, t.id DESC
                LIMIT ? OFFSET ?""",
            (*params, limit, offset),
        )
        tickets = [_serialize_chat_support_ticket(row) for row in cursor.fetchall()]
        cursor.execute("SELECT status, COUNT(*) AS count FROM chat_support_tickets GROUP BY status")
        counts = {row['status']: row['count'] for row in cursor.fetchall()}
        cursor.execute(
            """SELECT COUNT(*) AS count FROM chat_support_tickets
               WHERE priority = 'urgent' AND status IN ('open', 'in_progress')"""
        )
        urgent_open = cursor.fetchone()['count']
        cursor.execute(
            "SELECT COUNT(*) AS count FROM chat_support_tickets WHERE appeal_status = 'pending'"
        )
        pending_appeals = cursor.fetchone()['count']
        return success_response({
            'tickets': tickets,
            'counts': counts,
            'urgent_open': urgent_open,
            'pending_appeals': pending_appeals,
            'limit': limit,
            'offset': offset,
        }, "Support tickets fetched")
    finally:
        conn.close()


@chat_bp.route('/admin/support/tickets/<int:ticket_id>', methods=['GET'])
@admin_token_required
def admin_get_chat_support_ticket(ticket_id):
    """Admin ticket detail with the complete user/support conversation."""
    err = _require_chat_support_admin()
    if err:
        return err
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT t.*, u.username AS user_username, u.name AS user_name,
                      u.email AS user_email, u.phone AS user_phone
               FROM chat_support_tickets t
               LEFT JOIN chat_users u ON u.id = t.user_id
               WHERE t.id = ?""",
            (ticket_id,),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        cursor.execute(
            """SELECT * FROM chat_support_ticket_messages
               WHERE ticket_id = ? ORDER BY id ASC LIMIT 500""",
            (ticket_id,),
        )
        ticket = _serialize_chat_support_ticket(row)
        ticket['messages'] = [_serialize_chat_support_message(m) for m in cursor.fetchall()]
        return success_response(ticket, "Support ticket fetched")
    finally:
        conn.close()


@chat_bp.route('/admin/support/tickets/<int:ticket_id>/reply', methods=['POST'])
@admin_token_required
def admin_reply_chat_support_ticket(ticket_id):
    """Support team reply; notifies the user and moves open tickets forward."""
    err = _require_chat_support_admin()
    if err:
        return err
    data = json_dict_body(request)
    message = str(data.get('message') or '').strip()
    if not message or len(message) > 4000:
        return error_response("Please enter a reply (1-4000 characters).", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        if row['status'] == 'closed':
            return error_response("This ticket is closed. Reopen it before replying.", 400)
        _insert_chat_support_message(
            cursor, ticket_id, 'support', message, sender_name='JDLX Support Team',
        )
        if row['status'] == 'open':
            cursor.execute(
                "UPDATE chat_support_tickets SET status = 'in_progress', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (ticket_id,),
            )
        _insert_chat_support_notification(
            cursor, row['user_id'], f"Support reply · {row['ticket_number']}",
            message,
        )
        _log_chat_admin_audit(
            conn, 'SUPPORT_TICKET_REPLY', 'chat_support_ticket', ticket_id,
            f"Replied to {row['ticket_number']}",
        )
        conn.commit()
        if row['user_id']:
            _dispatch_chat_pushes(
                [row['user_id']], f"Support reply · {row['ticket_number']}", message,
                f"/support?ticket={ticket_id}", tag=f"support-{ticket_id}",
            )
        cursor.execute(
            """SELECT * FROM chat_support_ticket_messages
               WHERE ticket_id = ? ORDER BY id ASC LIMIT 500""",
            (ticket_id,),
        )
        return success_response(
            [_serialize_chat_support_message(m) for m in cursor.fetchall()],
            "Reply sent",
        )
    finally:
        conn.close()


@chat_bp.route('/admin/support/tickets/<int:ticket_id>', methods=['PATCH'])
@admin_token_required
def admin_update_chat_support_ticket(ticket_id):
    """Update status/priority/resolution or decide a pending appeal."""
    err = _require_chat_support_admin()
    if err:
        return err
    data = json_dict_body(request)
    new_status = str(data.get('status') or '').strip().lower()
    new_priority = str(data.get('priority') or '').strip().lower()
    resolution_note = data.get('resolution_note')
    resolution_note = str(resolution_note).strip() if resolution_note is not None else None
    appeal_decision = str(data.get('appeal_decision') or '').strip().lower()
    if new_status and new_status not in _CHAT_SUPPORT_STATUSES:
        return error_response("Invalid ticket status.", 400)
    if new_priority and new_priority not in _CHAT_SUPPORT_PRIORITIES:
        return error_response("Invalid ticket priority.", 400)
    if appeal_decision and appeal_decision not in ('accepted', 'rejected'):
        return error_response("Invalid appeal decision.", 400)
    if resolution_note is not None and len(resolution_note) > 2000:
        return error_response("Resolution note must be under 2000 characters.", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM chat_support_tickets WHERE id = ?", (ticket_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Support ticket not found", 404)
        notifications = []
        status_handled = False
        if appeal_decision:
            if row['appeal_status'] != 'pending':
                return error_response("This ticket has no pending appeal.", 400)
            status_handled = True
            if appeal_decision == 'accepted':
                new_status = 'open'
                cursor.execute(
                    """UPDATE chat_support_tickets
                       SET appeal_status = 'accepted', status = 'open',
                           updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (ticket_id,),
                )
                _insert_chat_support_message(
                    cursor, ticket_id, 'system',
                    "Appeal accepted. The ticket has been reopened for another review.",
                )
                notifications.append((
                    f"Appeal accepted · {row['ticket_number']}",
                    "Your appeal was accepted and the ticket is reopened for review.",
                ))
            else:
                new_status = 'closed'
                cursor.execute(
                    """UPDATE chat_support_tickets
                       SET appeal_status = 'rejected', status = 'closed',
                           updated_at = CURRENT_TIMESTAMP
                       WHERE id = ?""",
                    (ticket_id,),
                )
                _insert_chat_support_message(
                    cursor, ticket_id, 'system',
                    "Appeal rejected. The ticket has been closed.",
                )
                notifications.append((
                    f"Appeal decision · {row['ticket_number']}",
                    "Your appeal was reviewed and the ticket remains closed.",
                ))
        if new_status and new_status != row['status'] and not status_handled:
            cursor.execute(
                "UPDATE chat_support_tickets SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (new_status, ticket_id),
            )
            _insert_chat_support_message(
                cursor, ticket_id, 'system',
                f"Ticket status changed to {_CHAT_SUPPORT_STATUS_LABELS.get(new_status, new_status)}.",
            )
            if new_status == 'resolved':
                notifications.append((
                    f"Ticket resolved · {row['ticket_number']}",
                    "Your support ticket has been resolved. You can appeal if you disagree with the resolution.",
                ))
            elif new_status == 'closed':
                notifications.append((
                    f"Ticket closed · {row['ticket_number']}",
                    "Your support ticket has been closed.",
                ))
            elif new_status == 'open':
                notifications.append((
                    f"Ticket reopened · {row['ticket_number']}",
                    "Your support ticket has been reopened.",
                ))
        if resolution_note is not None and resolution_note:
            cursor.execute(
                "UPDATE chat_support_tickets SET resolution_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (resolution_note, ticket_id),
            )
            _insert_chat_support_message(
                cursor, ticket_id, 'support',
                f"Resolution: {resolution_note}", sender_name='JDLX Support Team',
            )
            notifications.append((
                f"Resolution update · {row['ticket_number']}",
                resolution_note,
            ))
        if new_priority and new_priority != row['priority']:
            cursor.execute(
                """UPDATE chat_support_tickets
                   SET priority = ?, escalated = CASE WHEN ? = 'urgent' THEN 1 ELSE escalated END,
                       escalated_at = CASE WHEN ? = 'urgent' THEN COALESCE(escalated_at, CURRENT_TIMESTAMP) ELSE escalated_at END,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (new_priority, new_priority, new_priority, ticket_id),
            )
            _insert_chat_support_message(
                cursor, ticket_id, 'system',
                f"Priority changed to {new_priority}.",
            )
        for title, body in notifications:
            _insert_chat_support_notification(cursor, row['user_id'], title, body)
        _log_chat_admin_audit(
            conn, 'SUPPORT_TICKET_UPDATE', 'chat_support_ticket', ticket_id,
            f"Status={new_status or row['status']} Priority={new_priority or row['priority']}"
            + (f" Appeal={appeal_decision}" if appeal_decision else ""),
        )
        conn.commit()
        if row['user_id'] and notifications:
            title, body = notifications[-1]
            _dispatch_chat_pushes(
                [row['user_id']], title, body,
                f"/support?ticket={ticket_id}", tag=f"support-{ticket_id}",
            )
        cursor.execute(
            """SELECT t.*, u.username AS user_username, u.name AS user_name
               FROM chat_support_tickets t
               LEFT JOIN chat_users u ON u.id = t.user_id
               WHERE t.id = ?""",
            (ticket_id,),
        )
        ticket = _serialize_chat_support_ticket(cursor.fetchone())
        cursor.execute(
            """SELECT * FROM chat_support_ticket_messages
               WHERE ticket_id = ? ORDER BY id ASC LIMIT 500""",
            (ticket_id,),
        )
        ticket['messages'] = [_serialize_chat_support_message(m) for m in cursor.fetchall()]
        return success_response(ticket, "Support ticket updated")
    finally:
        conn.close()


@chat_bp.route('/admin/stats', methods=['GET'])
@admin_token_required
def get_chat_admin_stats():
    """Retrieve aggregate statistics for the Official Chat control panel."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        
        # Total rooms
        cursor.execute("SELECT COUNT(*) AS total_rooms FROM official_chat_rooms")
        total_rooms = cursor.fetchone()['total_rooms'] or 0

        # Active rooms
        cursor.execute("SELECT COUNT(*) AS active_rooms FROM official_chat_rooms WHERE status = 'active'")
        active_rooms = cursor.fetchone()['active_rooms'] or 0

        # Total messages
        cursor.execute("SELECT COUNT(*) AS total_messages FROM official_chat_messages")
        total_messages = cursor.fetchone()['total_messages'] or 0

        # Unread messages (from customer, waiting for admin/specialist response)
        cursor.execute("SELECT COUNT(*) AS unread_messages FROM official_chat_messages WHERE sender_type = 'user' AND is_read = 0")
        unread_messages = cursor.fetchone()['unread_messages'] or 0

        # Total registered users with chat handles
        cursor.execute("SELECT COUNT(*) AS total_chat_users FROM chat_users WHERE username IS NOT NULL AND username != ''")
        total_chat_users = cursor.fetchone()['total_chat_users'] or 0

        return success_response({
            'total_rooms': total_rooms,
            'active_rooms': active_rooms,
            'total_messages': total_messages,
            'unread_messages': unread_messages,
            'total_chat_users': total_chat_users,
            'specialists_online': 4  # Certified specialist pool
        }, "Admin chat stats retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/rooms', methods=['GET'])
@admin_token_required
def get_chat_admin_rooms():
    """List all official customer chat rooms with search and filter for admin console."""
    status_filter = request.args.get('status')
    search_query = (request.args.get('q') or '').strip().lower()

    conn = get_db()
    try:
        cursor = conn.cursor()
        query = """
            SELECT 
                r.id, 
                r.user_id, 
                r.room_key, 
                r.title, 
                r.status, 
                r.assigned_specialist, 
                r.last_message, 
                r.last_message_at, 
                r.created_at,
                r.username AS room_username,
                u.name AS user_name,
                u.email AS user_email,
                u.phone AS user_phone,
                u.username AS user_handle,
                u.profile_image,
                (
                    SELECT COUNT(*) 
                    FROM official_chat_messages m 
                    WHERE m.room_id = r.id AND m.sender_type = 'user' AND m.is_read = 0
                ) AS unread_count
            FROM official_chat_rooms r
            LEFT JOIN chat_users u ON r.user_id = u.id
            WHERE 1=1
        """
        params = []

        if status_filter and status_filter != 'all':
            query += " AND r.status = ?"
            params.append(status_filter)

        if search_query:
            clean_q = search_query.lstrip('@')
            query += " AND (LOWER(u.name) LIKE ? OR LOWER(u.username) LIKE ? OR LOWER(r.username) LIKE ? OR u.phone LIKE ?)"
            params.extend([f"%{clean_q}%", f"%{clean_q}%", f"%{clean_q}%", f"%{clean_q}%"])

        query += " ORDER BY r.last_message_at DESC LIMIT 100"
        cursor.execute(query, tuple(params))
        rooms = [dict(row) for row in cursor.fetchall()]
        for r in rooms:
            if r.get('last_message_at'):
                r['last_message_at'] = format_utc_iso(r['last_message_at'])
            if r.get('created_at'):
                r['created_at'] = format_utc_iso(r['created_at'])
            if r.get('profile_image'):
                r['profile_image'] = refresh_media_url(r['profile_image'])

        return success_response(rooms, "Admin chat rooms retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/rooms/<int:room_id>/messages', methods=['GET'])
@admin_token_required
def get_chat_admin_room_messages(room_id):
    """Retrieve full message history for a specific room and mark user messages as read."""
    if denied := _require_chat_support_admin():
        return denied
    conn = get_db()
    try:
        cursor = conn.cursor()
        
        # Verify room exists
        cursor.execute(
            """SELECT r.*, u.name as user_name, u.phone as user_phone, u.email as user_email, u.username as user_handle
               FROM official_chat_rooms r
               LEFT JOIN chat_users u ON r.user_id = u.id
               WHERE r.id = ?""",
            (room_id,)
        )
        room_row = cursor.fetchone()
        if not room_row:
            return error_response("Chat room not found", 404)
        room_dict = dict(room_row)
        room_dict.pop('e2e_secret', None)
        is_support_room = (
            (room_dict.get('room_type') or 'direct') != 'group'
            and room_dict.get('user_two_id') is None
        )

        # Mark user messages as read only for official support rooms (never mutate DM/group reads on GET).
        if is_support_room:
            cursor.execute(
                "UPDATE official_chat_messages SET is_read = 1 WHERE room_id = ? AND sender_type = 'user'",
                (room_id,)
            )
            conn.commit()

        # Fetch messages
        cursor.execute(
            """SELECT id, room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read, created_at, username
               FROM official_chat_messages
               WHERE room_id = ?
               ORDER BY id ASC""",
            (room_id,)
        )
        messages = [dict(m) for m in cursor.fetchall()]
        for m in messages:
            if m.get('created_at'):
                m['created_at'] = format_utc_iso(m['created_at'])
            if m.get('media_url'):
                m['media_url'] = refresh_media_url(m['media_url'])
            raw_msg = m.get('message') or ''
            is_enc = isinstance(raw_msg, str) and raw_msg.startswith(('enc:v1:', 'enc:v2:'))
            m['is_encrypted'] = is_enc
            m['display_message'] = '[End-to-End Encrypted Message]' if is_enc else raw_msg

        return success_response({
            'room': room_dict,
            'messages': messages
        }, "Room messages retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/rooms/<int:room_id>/reply', methods=['POST'])
@admin_token_required
def post_chat_admin_reply(room_id):
    """Send an official admin/specialist reply into customer support room."""
    if denied := _require_chat_support_admin():
        return denied
    data = json_dict_body(request)
    message_text = (data.get('message') or '').strip()
    specialist_name = (data.get('specialist_name') or 'JDLX Senior Specialist (Verified)').strip()[:120]
    media_url = data.get('media_url')
    if media_url is not None:
        media_url = str(media_url).strip() or None
        if media_url and not _is_safe_media_or_avatar_url(media_url):
            return error_response("Invalid media URL", 400)

    if not message_text and not media_url:
        return error_response("Message cannot be empty", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, user_id, user_two_id, COALESCE(room_type, 'direct') AS room_type FROM official_chat_rooms WHERE id = ?",
            (room_id,),
        )
        room = cursor.fetchone()
        if not room:
            return error_response("Room not found", 404)
        if room['room_type'] == 'group' or room['user_two_id'] is not None:
            return error_response("Specialist replies are only allowed in official support rooms", 403)

        user_id = room['user_id']

        # Insert specialist message
        cursor.execute(
            """INSERT INTO official_chat_messages 
               (room_id, user_id, sender_type, sender_name, message, media_url, message_type, is_read)
               VALUES (?, ?, 'specialist', ?, ?, ?, 'text', 0)""",
            (room_id, user_id, specialist_name, message_text, media_url)
        )
        msg_id = cursor.lastrowid

        # Update room last_message
        preview = (message_text[:60] + '...') if len(message_text) > 60 else message_text
        cursor.execute(
            "UPDATE official_chat_rooms SET last_message = ?, last_message_at = CURRENT_TIMESTAMP WHERE id = ?",
            (preview, room_id)
        )

        # Insert isolated chat notification
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, ?, 'Specialist Message', ?)""",
            (user_id, room_id, f"{specialist_name}: {message_text[:90]}")
        )
        _log_chat_admin_audit(
            conn,
            'CHAT_ADMIN_REPLY',
            'chat_room',
            room_id,
            f"Specialist reply sent in room {room_id}",
        )
        conn.commit()
        _notify_room_event(room_id)
        _notify_user_social_event(user_id)

        cursor.execute("SELECT * FROM official_chat_messages WHERE id = ?", (msg_id,))
        new_msg = dict(cursor.fetchone())
        if new_msg.get('created_at'):
            new_msg['created_at'] = format_utc_iso(new_msg['created_at'])

        return success_response(new_msg, "Specialist reply sent successfully")
    finally:
        conn.close()


CHAT_ROOM_STATUSES = {'active', 'closed', 'flagged'}


@chat_bp.route('/admin/rooms/<int:room_id>/status', methods=['PATCH'])
@admin_token_required
def update_chat_admin_room_status(room_id):
    """Update room status ('active' | 'closed' | 'flagged') or assign specialist."""
    if denied := _require_chat_support_admin():
        return denied
    data = json_dict_body(request)
    new_status = data.get('status')
    specialist = data.get('assigned_specialist')

    if new_status is None and specialist is None:
        return error_response("Provide a status or an assigned_specialist to update", 400)

    if new_status is not None:
        new_status = str(new_status).strip().lower()
        if new_status not in CHAT_ROOM_STATUSES:
            return error_response(
                f"Invalid status. Allowed: {', '.join(sorted(CHAT_ROOM_STATUSES))}", 400
            )

    if specialist is not None:
        # An empty string clears the assignment (admin panel "Unassign").
        specialist = str(specialist).strip()
        if len(specialist) > 120:
            return error_response("assigned_specialist must be 120 characters or fewer", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # Check existence first: updating/`dict()`-ing a missing room used to
        # raise AttributeError (500) instead of a clean 404.
        cursor.execute("SELECT id FROM official_chat_rooms WHERE id = ?", (room_id,))
        if not cursor.fetchone():
            return error_response("Chat room not found", 404)

        if new_status is not None:
            cursor.execute("UPDATE official_chat_rooms SET status = ? WHERE id = ?", (new_status, room_id))
        if specialist is not None:
            cursor.execute("UPDATE official_chat_rooms SET assigned_specialist = ? WHERE id = ?", (specialist, room_id))
        _log_chat_admin_audit(
            conn,
            'CHAT_ROOM_STATUS',
            'chat_room',
            room_id,
            f"status={new_status or '-'} specialist={specialist if specialist is not None else '-'}",
        )
        conn.commit()

        cursor.execute("SELECT * FROM official_chat_rooms WHERE id = ?", (room_id,))
        updated_room = dict(cursor.fetchone())
        updated_room.pop('e2e_secret', None)
        return success_response(updated_room, "Room status updated")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# OFFICIAL CHAT BRANDING & APP ICON ADMIN CONTROLS
# -----------------------------------------------------------------------------

DEFAULT_SUPPORT_EMAIL = 'jdlxofficial@gmail.com'


@chat_bp.route('/branding', methods=['GET'])
def get_chat_branding():
    """Public chat branding (name/logo) for the login and app shell.

    The login page renders before any session exists, so it cannot call the
    admin-only /admin/settings. It used to call a `/settings` route that only
    ever existed on the storefront backend, which answered 404 here — a failed
    preflight on every visit and the "Failed to load chat branding" console
    error. Only the two display fields are exposed; everything else stays
    behind the admin guard.
    """
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT key, value FROM system_settings WHERE key IN "
            "('official_chat_logo', 'official_chat_name', 'official_chat_terms_text', "
            "'official_chat_privacy_text', 'official_chat_grievance_text', "
            "'official_chat_child_safety_text', 'official_chat_account_deletion_text', "
            "'official_chat_grievance_officer', 'registration_enabled', "
            "'construction_mode', 'construction_mode_message', 'support_email')"
        )
        branding = {
            'official_chat_logo': '',
            'official_chat_name': 'JDLX Chat',
            'official_chat_terms_text': '',
            'official_chat_privacy_text': '',
            'official_chat_grievance_text': '',
            'official_chat_child_safety_text': '',
            'official_chat_account_deletion_text': '',
            'official_chat_grievance_officer': '',
            'registration_enabled': True,
            'maintenance_enabled': False,
            'maintenance_message': '',
            'support_email': DEFAULT_SUPPORT_EMAIL,
        }
        raw_settings = {}
        for row in cursor.fetchall():
            raw_settings[row['key']] = row['value']
            if row['key'] in branding:
                branding[row['key']] = row['value']
        # Panel runtime gates ride along so the app shell can react without a
        # second public endpoint. Missing/garbage rows keep defaults:
        # registration open, maintenance off, default support email.
        branding['registration_enabled'] = str(raw_settings.get('registration_enabled') or '').strip().lower() != 'false'
        branding['maintenance_enabled'] = str(raw_settings.get('construction_mode') or '').strip().lower() == 'true'
        branding['maintenance_message'] = str(raw_settings.get('construction_mode_message') or '').strip()
        support_email = str(raw_settings.get('support_email') or '').strip()
        branding['support_email'] = (
            support_email if re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", support_email)
            else DEFAULT_SUPPORT_EMAIL
        )
        if branding.get('official_chat_logo') and not _db_module.is_valid_official_chat_logo(
            cursor,
            branding['official_chat_logo'],
            upload_folder=current_app.config.get('UPLOAD_FOLDER'),
        ):
            branding['official_chat_logo'] = ''
        body, status = success_response(branding, 'Chat branding')
        # Short shared cache (30s, matching the app's refetch cycle) so a
        # maintenance/registration toggle reaches open sessions within a
        # cycle without making branding a per-request DB hit.
        body.headers['Cache-Control'] = 'public, max-age=30'
        return body, status
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# START.IO ADVERTISING REMOTE TOGGLES (fail-closed)
# -----------------------------------------------------------------------------
# Ads are OFF unless an admin explicitly turns them on here. The public route
# exposes only the three boolean toggles — never the Start.io App ID (that is
# a client-side identifier carried by the Android manifest/plugin) and never
# any user/message data. See src/utils/adManager.js for the client contract.
_ADS_SETTING_KEYS = ('ads_enabled', 'ads_banner_enabled', 'ads_native_enabled')


def _ads_flag_enabled(value):
    return str(value or '').strip().lower() == 'true'


_ADS_SMARTLINK_SETTING_KEY = 'ads_smartlink_url'
_ADS_INPAGE_ZONE_SETTING_KEY = 'ads_inpage_zone'
_ADS_SMARTLINK_RE = re.compile(r"^https://uplcm\.com/4/[1-9][0-9]*$")
_ADS_ZONE_RE = re.compile(r"^[1-9][0-9]*$")
_MONETAG_DEFAULT_INPAGE_ZONE = '12481770'


def _allowed_inpage_zones():
    """Publisher-owned In-Page Push zone IDs accepted on this domain.

    Always retains the shipped default zone (`12481770`) and optionally reads
    additional comma-separated zone IDs from `MONETAG_ALLOWED_ZONES`.
    """
    zones = {_MONETAG_DEFAULT_INPAGE_ZONE}
    raw = str(os.getenv('MONETAG_ALLOWED_ZONES') or '').strip()
    if raw:
        for item in raw.split(','):
            candidate = item.strip()
            if candidate and len(candidate) <= 20 and _ADS_ZONE_RE.match(candidate):
                zones.add(candidate)
    return zones


def _ads_smartlink_url(value):
    text = str(value or '').strip()
    return text if _ADS_SMARTLINK_RE.match(text) else ''


def _ads_inpage_zone(value):
    text = str(value or '').strip()
    if not (len(text) <= 20 and _ADS_ZONE_RE.match(text)):
        return ''
    return text if text in _allowed_inpage_zones() else ''


_TRUSTED_APK_HOSTS = frozenset({
    'jdlx-chat.vercel.app',
    'chat.jdlxmobile.in',
    'www.chat.jdlxmobile.in',
    'jdlx-chat-production.up.railway.app',
})
_APK_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_APK_HASH_CACHE_LOCK = threading.Lock()
_APK_HASH_CACHE = {}


def _normalize_apk_sha256(value):
    text = str(value or '').strip().lower()
    return text if _APK_SHA256_RE.match(text) else ''


def _resolve_local_chat_apk_path():
    backend_root = os.path.dirname(os.path.abspath(__file__))
    configured_apk = (os.environ.get('CHAT_APK_PATH') or '').strip()
    candidates = tuple(
        path for path in (
            configured_apk,
            os.path.join(backend_root, 'static', 'downloads', 'official-chat.apk'),
            os.path.join(backend_root, 'static', 'downloads', 'jdlx-chat.apk'),
        ) if path
    )
    return next((p for p in candidates if os.path.isfile(p)), None)


def _compute_file_sha256(path):
    real = os.path.realpath(path)
    stat_res = os.stat(real)
    sig = (int(getattr(stat_res, 'st_mtime_ns', int(stat_res.st_mtime * 1e9))), int(stat_res.st_size))
    with _APK_HASH_CACHE_LOCK:
        cached = _APK_HASH_CACHE.get(real)
        if cached and cached[0] == sig:
            return cached[1]
    digest = hashlib.sha256()
    with open(real, 'rb') as fh:
        while True:
            chunk = fh.read(65536)
            if not chunk:
                break
            digest.update(chunk)
    hex_digest = digest.hexdigest().lower()
    with _APK_HASH_CACHE_LOCK:
        if len(_APK_HASH_CACHE) > 32:
            _APK_HASH_CACHE.clear()
        _APK_HASH_CACHE[real] = (sig, hex_digest)
    return hex_digest


def _read_static_apk_release_sha256(apk_path):
    if not apk_path:
        return ''
    release_path = os.path.join(os.path.dirname(os.path.abspath(apk_path)), 'apk-release.json')
    if not os.path.isfile(release_path):
        return ''
    try:
        with open(release_path, encoding='utf-8') as fh:
            meta = json.load(fh)
        if isinstance(meta, dict):
            return _normalize_apk_sha256(meta.get('sha256'))
    except Exception:
        pass
    return ''


def _url_targets_backend_apk_endpoint(raw_url):
    text = str(raw_url or '').strip()
    if not text:
        return False
    try:
        return (urlparse(text).path or '').rstrip('/') == '/api/chat/download/apk'
    except Exception:
        return False


def _is_trusted_apk_download_url(raw_url):
    text = str(raw_url or '').strip()
    if not text or len(text) > 500:
        return False
    try:
        parsed = urlparse(text)
    except Exception:
        return False
    if parsed.scheme != 'https' or parsed.username or parsed.password:
        return False
    host = (parsed.hostname or '').lower()
    if host not in _TRUSTED_APK_HOSTS:
        return False
    path = parsed.path or ''
    return path.endswith('.apk') or path == '/api/chat/download/apk'


def _read_ads_settings(cursor):
    cursor.execute(
        "SELECT key, value FROM system_settings WHERE key IN "
        "('ads_enabled', 'ads_banner_enabled', 'ads_native_enabled', ?, ?)",
        (_ADS_SMARTLINK_SETTING_KEY, _ADS_INPAGE_ZONE_SETTING_KEY),
    )
    settings = {key: 'false' for key in _ADS_SETTING_KEYS}
    settings[_ADS_SMARTLINK_SETTING_KEY] = ''
    settings[_ADS_INPAGE_ZONE_SETTING_KEY] = ''
    for row in cursor.fetchall():
        settings[row['key']] = row['value']
    return settings


@chat_bp.route('/ads-config', methods=['GET'])
def get_chat_ads_config():
    """Shared Android and website ad switches (booleans only).

    Fail-closed: a missing row, an unreadable DB, or any unexpected value
    means "no ads". Cached briefly (300s) like /branding so the flag check
    does not hit the DB on every eligible-screen render, while an admin
    kill-switch still takes effect within minutes rather than app releases.
    """
    config = {
        'ads_enabled': False,
        'ads_banner_enabled': False,
        'ads_native_enabled': False,
        'smartlink_url': '',
        'inpage_zone': '',
    }
    conn = get_db()
    try:
        cursor = conn.cursor()
        settings = _read_ads_settings(cursor)
        for key in _ADS_SETTING_KEYS:
            config[key] = _ads_flag_enabled(settings.get(key))
        # Panel-set placements (validated again on read): empty means the
        # client keeps its build-time defaults.
        config['smartlink_url'] = _ads_smartlink_url(settings.get(_ADS_SMARTLINK_SETTING_KEY))
        config['inpage_zone'] = _ads_inpage_zone(settings.get(_ADS_INPAGE_ZONE_SETTING_KEY))
    except Exception:
        # Fail closed: never let a config-read failure enable ads.
        config = {key: False for key in _ADS_SETTING_KEYS}
        config['smartlink_url'] = ''
        config['inpage_zone'] = ''
    finally:
        conn.close()
    body, status = success_response(config, 'Chat ads config')
    body.headers['Cache-Control'] = 'public, max-age=300'
    return body, status


@chat_bp.route('/admin/settings', methods=['GET'])
@admin_token_required
def get_chat_admin_settings():
    """Retrieve Official Chat branding & logo settings."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT key, value FROM system_settings WHERE key IN ('official_chat_logo', 'official_chat_name')")
        rows = cursor.fetchall()
        settings = {
            'official_chat_logo': '',
            'official_chat_name': 'JDLX Chat'
        }
        for row in rows:
            settings[row['key']] = row['value']
        # Ads toggles ride along for the admin panel; missing rows read as
        # 'false' (fail-closed) exactly like the public /ads-config route.
        settings.update(_read_ads_settings(cursor))
        # Panel runtime controls: every key defaults to today's behaviour.
        extra_keys = (
            'registration_enabled', 'construction_mode', 'construction_mode_message',
            'support_email', 'apk_version_name', 'apk_version_code',
            'apk_min_version_code', 'apk_force_update', 'apk_download_url', 'apk_sha256',
            'session_access_ttl_hours', 'session_refresh_ttl_days',
            'media_image_max_mb', 'media_avatar_max_mb', 'media_audio_max_mb',
            'media_video_max_mb', 'media_document_max_mb', 'rate_limits_disabled',
            'rate_limits_disabled_until',
        )
        cursor.execute(
            f"SELECT key, value FROM system_settings WHERE key IN ({', '.join('?' for _ in extra_keys)})",
            extra_keys,
        )
        extra = {row['key']: row['value'] for row in cursor.fetchall()}

        def _extra_int(key, default):
            try:
                return int(str(extra.get(key)).strip())
            except (TypeError, ValueError):
                return default

        settings['registration_enabled'] = str(extra.get('registration_enabled') or '').strip().lower() != 'false'
        settings['construction_mode'] = str(extra.get('construction_mode') or '').strip().lower() == 'true'
        settings['construction_mode_message'] = str(extra.get('construction_mode_message') or '')
        settings['support_email'] = str(extra.get('support_email') or DEFAULT_SUPPORT_EMAIL)
        settings['apk_version_name'] = str(extra.get('apk_version_name') or '')
        settings['apk_version_code'] = _extra_int('apk_version_code', 0)
        settings['apk_min_version_code'] = _extra_int('apk_min_version_code', 0)
        settings['apk_force_update'] = str(extra.get('apk_force_update') or '').strip().lower() == 'true'
        settings['apk_download_url'] = str(extra.get('apk_download_url') or '')
        settings['apk_sha256'] = _normalize_apk_sha256(extra.get('apk_sha256'))
        settings['session_access_ttl_hours'] = _extra_int('session_access_ttl_hours', 24)
        settings['session_refresh_ttl_days'] = _extra_int('session_refresh_ttl_days', 90)
        for _kind, _default_bytes in CHAT_MEDIA_LIMITS.items():
            settings[f'media_{_kind}_max_mb'] = _extra_int(
                f'media_{_kind}_max_mb', _default_bytes // (1024 * 1024)
            )
        _raw_rl_disabled = str(extra.get('rate_limits_disabled') or '').strip().lower() == 'true'
        _raw_rl_until = _extra_int('rate_limits_disabled_until', 0)
        _rl_active = _raw_rl_disabled and _raw_rl_until > int(time.time())
        settings['rate_limits_disabled'] = _rl_active
        settings['rate_limits_disabled_until'] = _raw_rl_until if _rl_active else 0
        return success_response(settings, "Chat settings retrieved")
    finally:
        conn.close()


def _verify_super_admin_step_up(admin_id, password, action_label):
    """Verify live super-admin password before risky security control mutations."""
    if not admin_id or not password:
        return "Enter your super-admin password to confirm this security change.", 400
    if not check_chat_rate_limit("admin_stepup", f"admin_{admin_id}", max_requests=5, window_seconds=300):
        return "Too many step-up password attempts. Wait 5 minutes before trying again.", 429
    conn = get_db()
    try:
        row = conn.execute(
            "SELECT password_hash, account_status FROM users WHERE id = ? LIMIT 1",
            (admin_id,),
        ).fetchone()
        pw_hash = (row['password_hash'] if row else '') or ''
        active = str((row['account_status'] if row else '') or 'active').strip().lower() == 'active'
        if not row or not active or not pw_hash or not check_password_hash(pw_hash, password):
            _log_chat_admin_audit(
                conn,
                'CHAT_RATE_LIMITS_KILL_SWITCH_DENIED',
                'system_settings',
                None,
                f"Failed step-up confirmation for {action_label}",
            )
            conn.commit()
            return "Step-up password verification failed. Rate limits remain active.", 403
        return None, 200
    finally:
        conn.close()


@chat_bp.route('/admin/settings', methods=['POST'])
@admin_token_required
def update_chat_admin_settings():
    """Update Official Chat branding, logo URL, or reset to default."""
    if denied := _require_chat_config_admin():
        return denied
    data = json_dict_body(request)
    if 'official_chat_logo' in data:
        logo_val = str(data.get('official_chat_logo') or '').strip()
        if logo_val and not _is_safe_media_or_avatar_url(logo_val):
            return error_response("Invalid logo URL", 400)
    # Ads toggles: only strict booleans / 'true'|'false' strings are accepted,
    # so a stray form value can never silently turn advertising on.
    ads_updates = {}
    for ads_key in _ADS_SETTING_KEYS:
        if ads_key not in data:
            continue
        raw_ads_val = data.get(ads_key)
        if isinstance(raw_ads_val, bool):
            ads_updates[ads_key] = 'true' if raw_ads_val else 'false'
        elif isinstance(raw_ads_val, str) and raw_ads_val.strip().lower() in ('true', 'false'):
            ads_updates[ads_key] = raw_ads_val.strip().lower()
        else:
            return error_response(f"Invalid value for {ads_key}", 400)
    # Panel runtime controls: registration gate, maintenance mode, APK
    # release overrides, session/media limits, ads placements, support
    # email. Same strict validation as the ads toggles above; every key is
    # optional so branding-only saves never rewrite unrelated state.
    _panel_bool_keys = ('registration_enabled', 'construction_mode', 'apk_force_update', 'rate_limits_disabled')
    panel_updates = {}
    for bool_key in _panel_bool_keys:
        if bool_key not in data:
            continue
        raw_bool_val = data.get(bool_key)
        if isinstance(raw_bool_val, bool):
            panel_updates[bool_key] = 'true' if raw_bool_val else 'false'
        elif isinstance(raw_bool_val, str) and raw_bool_val.strip().lower() in ('true', 'false'):
            panel_updates[bool_key] = raw_bool_val.strip().lower()
        else:
            return error_response(f"Invalid value for {bool_key}", 400)
    _rl_duration_minutes = None
    if 'rate_limits_disabled' in panel_updates:
        _admin_info = getattr(request, 'admin_user', None) or {}
        _role = str(_admin_info.get('role') or '').strip().lower()
        if _role != 'super_admin':
            return error_response("Disabling rate limits requires a super admin", 403)
        if panel_updates['rate_limits_disabled'] == 'true':
            _confirm_phrase = str(data.get('rate_limits_confirm') or '').strip().upper()
            if _confirm_phrase != _RATE_LIMIT_DISABLE_CONFIRM_PHRASE:
                return error_response(
                    f"Confirmation required: enter phrase '{_RATE_LIMIT_DISABLE_CONFIRM_PHRASE}' to pause rate limits.",
                    400,
                )
            _raw_mins = data.get('rate_limits_disable_minutes')
            if _raw_mins is None or _raw_mins == '':
                _rl_duration_minutes = _RATE_LIMIT_DISABLE_DEFAULT_MINUTES
            elif isinstance(_raw_mins, bool):
                return error_response("Invalid rate_limits_disable_minutes", 400)
            else:
                try:
                    _rl_duration_minutes = int(str(_raw_mins).strip())
                except (TypeError, ValueError):
                    return error_response("Invalid rate_limits_disable_minutes", 400)
                if not (_RATE_LIMIT_DISABLE_MIN_MINUTES <= _rl_duration_minutes <= _RATE_LIMIT_DISABLE_MAX_MINUTES):
                    return error_response(
                        f"rate_limits_disable_minutes must be between {_RATE_LIMIT_DISABLE_MIN_MINUTES} and {_RATE_LIMIT_DISABLE_MAX_MINUTES}.",
                        400,
                    )
            _step_err, _step_status = _verify_super_admin_step_up(
                _admin_info.get('user_id') or _admin_info.get('id'),
                str(data.get('confirm_password') or ''),
                f"pause rate limits ({_rl_duration_minutes}m)",
            )
            if _step_err:
                return error_response(_step_err, _step_status)
            panel_updates['rate_limits_disabled_until'] = str(int(time.time()) + (_rl_duration_minutes * 60))
        else:
            panel_updates['rate_limits_disabled_until'] = '0'

    def _panel_int_value(int_key, minimum, maximum):
        if int_key not in data:
            return None
        raw_int_val = data.get(int_key)
        if isinstance(raw_int_val, bool):
            return 'invalid'
        try:
            parsed_int = int(str(raw_int_val).strip())
        except (TypeError, ValueError):
            return 'invalid'
        if parsed_int < minimum or parsed_int > maximum:
            return 'invalid'
        return str(parsed_int)

    for int_key, _lo, _hi in (
        ('session_access_ttl_hours', 1, 720),
        ('session_refresh_ttl_days', 1, 365),
        ('apk_version_code', 0, 999999999),
        ('apk_min_version_code', 0, 999999999),
        ('media_image_max_mb', 1, 32),
        ('media_avatar_max_mb', 1, 32),
        ('media_audio_max_mb', 1, 32),
        ('media_video_max_mb', 1, 32),
        ('media_document_max_mb', 1, 32),
    ):
        parsed_val = _panel_int_value(int_key, _lo, _hi)
        if parsed_val == 'invalid':
            return error_response(f"Invalid value for {int_key}", 400)
        if parsed_val is not None:
            panel_updates[int_key] = parsed_val
    if 'construction_mode_message' in data:
        panel_updates['construction_mode_message'] = str(data.get('construction_mode_message') or '').strip()[:300]
    if 'support_email' in data:
        _support_email = str(data.get('support_email') or '').strip()
        if _support_email and not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", _support_email):
            return error_response("Invalid value for support_email", 400)
        panel_updates['support_email'] = _support_email
    if _ADS_SMARTLINK_SETTING_KEY in data:
        _smartlink_val = str(data.get(_ADS_SMARTLINK_SETTING_KEY) or '').strip()
        if _smartlink_val and not _ADS_SMARTLINK_RE.match(_smartlink_val):
            return error_response(f"Invalid value for {_ADS_SMARTLINK_SETTING_KEY}", 400)
        panel_updates[_ADS_SMARTLINK_SETTING_KEY] = _smartlink_val
    if _ADS_INPAGE_ZONE_SETTING_KEY in data:
        _zone_val = str(data.get(_ADS_INPAGE_ZONE_SETTING_KEY) or '').strip()
        if _zone_val and not _ads_inpage_zone(_zone_val):
            return error_response(
                f"Invalid value for {_ADS_INPAGE_ZONE_SETTING_KEY} (zone must be in MONETAG_ALLOWED_ZONES)",
                400,
            )
        panel_updates[_ADS_INPAGE_ZONE_SETTING_KEY] = _zone_val
    if 'apk_version_name' in data:
        panel_updates['apk_version_name'] = str(data.get('apk_version_name') or '').strip()[:40]
    if 'apk_download_url' in data:
        _apk_url_val = str(data.get('apk_download_url') or '').strip()
        if _apk_url_val and not _is_trusted_apk_download_url(_apk_url_val):
            return error_response(
                "Invalid value for apk_download_url (must be https:// on an official JDLX host ending in .apk or /api/chat/download/apk)",
                400,
            )
        panel_updates['apk_download_url'] = _apk_url_val
    if 'apk_sha256' in data:
        _raw_sha = str(data.get('apk_sha256') or '').strip().lower()
        if _raw_sha and not _APK_SHA256_RE.match(_raw_sha):
            return error_response("Invalid value for apk_sha256 (must be 64 hexadecimal characters)", 400)
        panel_updates['apk_sha256'] = _raw_sha
    conn = get_db()
    try:
        cursor = conn.cursor()
        # Changing ads toggles or placements is super-admin only; compare
        # against stored values so non-super config admins saving unrelated
        # fields (with unchanged ads values echoed back) are not blocked.
        _admin_role = str((getattr(request, 'admin_user', None) or {}).get('role') or '').strip().lower()
        _ads_check_keys = [
            *ads_updates.keys(),
            *(k for k in (_ADS_SMARTLINK_SETTING_KEY, _ADS_INPAGE_ZONE_SETTING_KEY) if k in panel_updates),
        ]
        if _ads_check_keys and _admin_role != 'super_admin':
            _ph = ','.join('?' for _ in _ads_check_keys)
            _existing_ads = {
                r['key']: str(r['value'] if r['value'] is not None else '')
                for r in cursor.execute(
                    f"SELECT key, value FROM system_settings WHERE key IN ({_ph})",
                    _ads_check_keys,
                ).fetchall()
            }
            for _ak in _ads_check_keys:
                _new_v = ads_updates[_ak] if _ak in ads_updates else panel_updates[_ak]
                _default_v = 'false' if _ak in _ADS_SETTING_KEYS else ''
                _old_v = _existing_ads.get(_ak, _default_v)
                if str(_new_v) != _old_v:
                    return error_response("Advertising settings require a super admin", 403)
        # Cross-check panel SHA-256 against the local served APK whenever
        # apk_download_url points directly to /api/chat/download/apk.
        if 'apk_sha256' in panel_updates or 'apk_download_url' in panel_updates:
            stored_apk_rows = {
                row['key']: row['value']
                for row in cursor.execute(
                    "SELECT key, value FROM system_settings WHERE key IN ('apk_download_url', 'apk_sha256')"
                ).fetchall()
            }
            eff_url = panel_updates.get('apk_download_url', stored_apk_rows.get('apk_download_url', ''))
            eff_sha = panel_updates.get('apk_sha256', _normalize_apk_sha256(stored_apk_rows.get('apk_sha256')))
            if eff_sha and _url_targets_backend_apk_endpoint(eff_url):
                local_apk = _resolve_local_chat_apk_path()
                if local_apk and _compute_file_sha256(local_apk) != eff_sha:
                    return error_response(
                        "apk_sha256 does not match the APK currently served by /api/chat/download/apk",
                        400,
                    )
        if 'official_chat_logo' in data:
            logo_val = str(data.get('official_chat_logo') or '').strip()
            cursor.execute(
                """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (logo_val,)
            )
            _db_module.ensure_chat_team_user(cursor)
        if 'official_chat_name' in data:
            name_val = str(data.get('official_chat_name') or 'JDLX Chat').strip()[:120]
            cursor.execute(
                """INSERT INTO system_settings (key, value) VALUES ('official_chat_name', ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (name_val,)
            )
        for ads_key, ads_val in ads_updates.items():
            cursor.execute(
                """INSERT INTO system_settings (key, value) VALUES (?, ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (ads_key, ads_val)
            )
        for panel_key, panel_val in panel_updates.items():
            cursor.execute(
                """INSERT INTO system_settings (key, value) VALUES (?, ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (panel_key, panel_val)
            )
        _audit_key_order = dict.fromkeys((
            'official_chat_logo', 'official_chat_name', *_ADS_SETTING_KEYS,
            _ADS_SMARTLINK_SETTING_KEY, _ADS_INPAGE_ZONE_SETTING_KEY,
            *panel_updates.keys(),
        ))
        _log_chat_admin_audit(
            conn,
            'CHAT_SETTINGS_UPDATE',
            'system_settings',
            None,
            f"Updated keys: {', '.join(k for k in _audit_key_order if k in data)}",
        )
        if panel_updates.get('rate_limits_disabled') == 'true':
            _until = panel_updates.get('rate_limits_disabled_until', '0')
            _log_chat_admin_audit(
                conn,
                'CHAT_RATE_LIMITS_KILL_SWITCH_ENABLED',
                'system_settings',
                None,
                f"Paused non-auth chat rate limits for {_rl_duration_minutes}m (until={_until}; auth/login lockouts remain active)",
            )
            logger.warning(
                "[SECURITY] Super-admin paused non-auth chat rate limits for %sm (until=%s)",
                _rl_duration_minutes,
                _until,
            )
        elif panel_updates.get('rate_limits_disabled') == 'false':
            _log_chat_admin_audit(
                conn,
                'CHAT_RATE_LIMITS_KILL_SWITCH_DISABLED',
                'system_settings',
                None,
                "Re-enabled chat rate limits",
            )
        conn.commit()
    finally:
        conn.close()

    # Apply panel limit/toggle changes to hot readers immediately across workers.
    with _PANEL_SETTING_CACHE_LOCK:
        _PANEL_SETTING_CACHE.clear()
    panel_sync.invalidate('panel_settings')
    _invalidate_maintenance_cache()

    # Clear cache
    try:
        from app import cache
        cache.clear()
    except Exception:
        pass

    return success_response(None, "Official Chat settings updated successfully")


@chat_bp.route('/admin/maintenance-mode', methods=['POST'])
@admin_token_required
def update_chat_maintenance_mode():
    """Toggle chat maintenance mode (config-admin).

    While on, the app-level gate in chat_app answers 503 to regular chat API
    calls; admin panel, health and branding stay reachable so the mode can
    always be switched back off from here. Default off, fail-open on errors.
    """
    if denied := _require_chat_config_admin():
        return denied
    data = json_dict_body(request)
    raw_enabled = data.get('enabled')
    if isinstance(raw_enabled, bool):
        enabled_val = raw_enabled
    elif isinstance(raw_enabled, str) and raw_enabled.strip().lower() in ('true', 'false'):
        enabled_val = raw_enabled.strip().lower() == 'true'
    else:
        return error_response("Invalid value for enabled", 400)
    message_val = None
    if 'message' in data:
        message_val = str(data.get('message') or '').strip()[:300]

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """INSERT INTO system_settings (key, value) VALUES ('construction_mode', ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
            ('true' if enabled_val else 'false',),
        )
        if message_val is not None:
            cursor.execute(
                """INSERT INTO system_settings (key, value) VALUES ('construction_mode_message', ?)
                   ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                (message_val,),
            )
        _log_chat_admin_audit(
            conn, 'CHAT_MAINTENANCE_MODE', 'system_settings', None,
            f"construction_mode={'true' if enabled_val else 'false'}",
        )
        conn.commit()
        _invalidate_maintenance_cache()
        if message_val is None:
            row = cursor.execute(
                "SELECT value FROM system_settings WHERE key = 'construction_mode_message' LIMIT 1"
            ).fetchone()
            message_val = str(row['value'] if row else '') or ''
        return success_response({
            'construction_mode': enabled_val,
            'construction_mode_message': message_val or '',
        }, "Maintenance mode updated")
    finally:
        conn.close()


@chat_bp.route('/apk-release', methods=['GET'])
def get_chat_apk_release():
    """Panel-set APK release overrides (camelCase, only keys actually set).

    The web client merges these over its static apk-release.json, so fields
    the panel never touched keep their shipped values. No-store: an admin
    force-update must reach clients on their next check, not a cache cycle.
    """
    overrides = {}
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT key, value FROM system_settings WHERE key IN "
            "('apk_version_name', 'apk_version_code', 'apk_min_version_code', "
            "'apk_force_update', 'apk_download_url', 'apk_sha256')"
        )
        stored = {row['key']: row['value'] for row in cursor.fetchall()}
    except Exception:
        stored = {}
    finally:
        conn.close()

    def _stored_int(key):
        try:
            return int(str(stored.get(key)).strip())
        except (TypeError, ValueError):
            return 0

    version_name = str(stored.get('apk_version_name') or '').strip()
    if version_name:
        overrides['versionName'] = version_name
    version_code = _stored_int('apk_version_code')
    if version_code > 0:
        overrides['versionCode'] = version_code
    min_code = _stored_int('apk_min_version_code')
    if min_code > 0:
        overrides['minSupportedVersionCode'] = min_code
    if 'apk_force_update' in stored:
        overrides['forceUpdate'] = str(stored.get('apk_force_update') or '').strip().lower() == 'true'
    download_url = str(stored.get('apk_download_url') or '').strip()
    if _is_trusted_apk_download_url(download_url):
        overrides['downloadUrl'] = download_url
    sha256_val = _normalize_apk_sha256(stored.get('apk_sha256'))
    if sha256_val:
        overrides['sha256'] = sha256_val
    elif _url_targets_backend_apk_endpoint(overrides.get('downloadUrl')):
        local_apk = _resolve_local_chat_apk_path()
        if local_apk:
            overrides['sha256'] = _compute_file_sha256(local_apk)

    if overrides.get('sha256') and _url_targets_backend_apk_endpoint(overrides.get('downloadUrl')):
        local_apk = _resolve_local_chat_apk_path()
        if local_apk and _compute_file_sha256(local_apk) != overrides['sha256']:
            overrides['checksumMismatch'] = True

    response = jsonify(overrides)
    response.headers['Cache-Control'] = 'no-store'
    return response


@chat_bp.route('/admin/upload-logo', methods=['POST'])
@admin_token_required
def upload_chat_logo():
    """Upload or update the Official Chat logo/app icon with persistent storage."""
    if denied := _require_chat_config_admin():
        return denied
    if 'file' not in request.files:
        return error_response("No file provided", 400)

    file = request.files['file']
    if not file or not file.filename:
        return error_response("Empty file", 400)

    filename = secure_filename(file.filename)
    ext = filename.rsplit('.', 1)[1].lower() if '.' in filename else ''
    allowed = {'png', 'jpg', 'jpeg', 'webp', 'svg'}
    if ext not in allowed:
        return error_response(f"Allowed formats: {', '.join(sorted(allowed))}", 400)

    logo_limit = 5 * 1024 * 1024
    file_bytes = file.read(logo_limit + 1)
    if len(file_bytes) > logo_limit:  # 5MB max
        return error_response("Logo image file must be under 5MB", 400)

    if ext == 'svg':
        if not _is_safe_svg_bytes(file_bytes):
            return error_response("Invalid or unsafe SVG logo file", 400)
        mime_type = 'image/svg+xml'
    else:
        sniffed = sniff_image_type(file_bytes)
        if not sniffed:
            return error_response("Logo file content is not a valid image", 400)
        sniffed_kind, mime_type = sniffed
        if ext not in IMAGE_EXTENSIONS_BY_TYPE.get(sniffed_kind, set()):
            return error_response("Logo file extension does not match its content", 400)

    unique_filename = f"chat_logo_{secrets.token_hex(6)}_{filename}"

    # 1. Persist in uploaded_media and system_settings BEFORE writing to disk
    # so a DB failure never leaves orphaned files on disk.
    media_url = signed_media_url(f"/static/uploads/{unique_filename}")

    def _link_brand_logo(cursor, db_conn):
        cursor.execute(
            """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
               ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
            (media_url,),
        )
        _db_module.ensure_chat_team_user(cursor)
        _log_chat_admin_audit(
            db_conn,
            'CHAT_LOGO_UPLOAD',
            'system_settings',
            None,
            f"Uploaded logo {unique_filename}",
        )

    _persist_uploaded_media(
        unique_filename,
        mime_type,
        file_bytes,
        after_insert=_link_brand_logo,
        retry_any_first_error=True,
    )

    # 2. Save to disk in static/uploads after DB commit succeeds
    upload_folder = current_app.config.get('UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads'))
    _save_upload_file_to_disk(upload_folder, unique_filename, file_bytes, "[CHAT LOGO UPLOAD]")

    # 3. Optional async/fast cloud mirror (done AFTER DB is committed and closed)
    try:
        from services.cloud_image_service import upload_image_to_cloud
        cloud_url = upload_image_to_cloud(file_bytes, unique_filename)
        if cloud_url and cloud_url.startswith("http"):
            media_url = cloud_url
            try:
                c2 = get_db()
                c2_cursor = c2.cursor()
                c2_cursor.execute(
                    """INSERT INTO system_settings (key, value) VALUES ('official_chat_logo', ?)
                       ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
                    (cloud_url,)
                )
                _db_module.ensure_chat_team_user(c2_cursor)
                c2.commit()
                c2.close()
            except Exception as ce2:
                print(f"[CHAT LOGO UPLOAD] Cloud URL DB update failed: {ce2}")
    except Exception as ce:
        print(f"[CHAT LOGO UPLOAD] Cloud mirror skipped: {ce}")

    # Invalidate settings cache
    try:
        from app import cache
        cache.clear()
    except Exception:
        pass

    return success_response({
        'url': media_url,
        'filename': unique_filename
    }, "Official Chat logo uploaded and updated successfully")


# -----------------------------------------------------------------------------
# CHAT ADMIN LOGIN ENDPOINT
# -----------------------------------------------------------------------------

@chat_bp.route('/admin/auth/login', methods=['POST'])
def chat_admin_login():
    """Admin login: username/email + password -> JWT Bearer token."""
    client_ip = get_client_ip_address()
    if not check_chat_rate_limit("admin_login", client_ip, max_requests=10, window_seconds=300):
        return error_response("Too many login attempts. Please wait 5 minutes before trying again.", 429)

    data = json_dict_body(request)
    identifier = (data.get('username') or data.get('email') or '').strip()
    password = data.get('password') or ''

    if not identifier or not password:
        return error_response("Username/email and password are required.", 400)

    is_email = '@' in identifier
    acct_key = f"admin:{identifier.lower()}"

    if _is_login_account_locked(acct_key):
        return error_response(
            "Too many failed login attempts for this admin account. Please wait 15 minutes before trying again.",
            429,
        )

    conn = get_db()
    try:
        cursor = conn.cursor()
        if is_email:
            cursor.execute(
                "SELECT id, name, username, email, password_hash, role, account_status FROM users WHERE LOWER(email) = ? LIMIT 1",
                (identifier.lower(),)
            )
        else:
            cursor.execute(
                "SELECT id, name, username, email, password_hash, role, account_status FROM users WHERE LOWER(username) = ? LIMIT 1",
                (identifier.lower(),)
            )
        user_row = cursor.fetchone()
        if not user_row or not dict(user_row).get('password_hash'):
            _record_failed_login_attempt(acct_key)
            return error_response("Invalid admin credentials.", 401)

        user = dict(user_row)
        if not check_password_hash(user['password_hash'], password):
            _record_failed_login_attempt(acct_key)
            return error_response("Invalid admin credentials.", 401)

        # Verify admin role and active status
        if str(user.get('account_status') or 'active').strip().lower() != 'active':
            return error_response("Admin account is not active.", 403)

        # The live admin guard (_load_live_admin) re-reads users.role on every
        # request and compares it to the token claim. Minting the claim from
        # admins.role instead let the login succeed for a role the guard then
        # rejected, so the panel opened and every API answered 403.
        panel_role = str(user.get('role') or '').strip().lower()
        if panel_role not in CHAT_ADMIN_PANEL_ROLES:
            return error_response("Admin privileges required.", 403)
        if panel_role not in CHAT_SUPPORT_ADMIN_ROLES:
            placeholders = ','.join('?' for _ in _CHAT_ADMIN_PERMISSIONS)
            perm_row = cursor.execute(
                f"""SELECT 1 FROM admin_permissions
                    WHERE admin_id = ? AND permission IN ({placeholders})
                    LIMIT 1""",
                (user['id'], *_CHAT_ADMIN_PERMISSIONS),
            ).fetchone()
            if not perm_row:
                return error_response("Admin privileges required.", 403)

        cursor.execute("SELECT role, status FROM admins WHERE user_id = ? LIMIT 1", (user['id'],))
        admin_row = cursor.fetchone()
        if not admin_row:
            return error_response("Admin privileges required.", 403)
        admin = dict(admin_row)
        if str(admin.get('status') or 'active').strip().lower() != 'active':
            return error_response("Admin account is disabled.", 403)

        admin_role = panel_role

        # Clear any prior failed attempts on successful login
        _clear_failed_login_attempts(acct_key, conn)

        # Mint admin JWT
        import jwt
        now = int(time.time())
        payload = {
            "user_id": user['id'],
            "role": admin_role,
            "type": "admin",
            "iat": now,
            "exp": now + 86400,
        }
        token = jwt.encode(payload, get_jwt_secret(), algorithm="HS256")

        _log_chat_admin_audit(
            conn,
            'ADMIN_LOGIN',
            'admin',
            user['id'],
            f"Admin login: {identifier}",
        )
        conn.commit()

        return success_response({
            'token': token,
            'user': {
                'id': user['id'],
                'name': user.get('name'),
                'username': user.get('username'),
                'email': user.get('email'),
                'role': admin_role,
            },
        }, "Admin login successful")
    finally:
        conn.close()


# -----------------------------------------------------------------------------
# CHAT ADMIN SECURITY PANEL ENDPOINTS
# -----------------------------------------------------------------------------

@chat_bp.route('/admin/security/stats', methods=['GET'])
@admin_token_required
def get_chat_admin_security_stats():
    """Aggregate security stats for the admin panel."""
    conn = get_db()
    try:
        cursor = conn.cursor()

        cursor.execute("SELECT COUNT(*) AS total_events FROM official_chat_security_events")
        total_events = cursor.fetchone()['total_events'] or 0

        cursor.execute("SELECT COUNT(*) AS unresolved_alerts FROM security_alerts WHERE resolved = 0")
        unresolved_alerts = cursor.fetchone()['unresolved_alerts'] or 0

        cursor.execute("SELECT COUNT(*) AS blocked_users FROM chat_blocks")
        blocked_users = cursor.fetchone()['blocked_users'] or 0

        cursor.execute("SELECT COUNT(*) AS failed_logins_today FROM login_attempts WHERE status = 'failed' AND datetime(timestamp) >= datetime('now', '-1 day')")
        failed_logins_today = cursor.fetchone()['failed_logins_today'] or 0

        cursor.execute("SELECT COUNT(*) AS rate_limit_hits FROM chat_rate_limits")
        rate_limit_hits = cursor.fetchone()['rate_limit_hits'] or 0

        cursor.execute(
            """SELECT COUNT(DISTINCT family_id) AS active_sessions
               FROM chat_refresh_tokens
               WHERE revoked = 0 AND expires_at >= ?""",
            (int(time.time()),),
        )
        active_sessions = cursor.fetchone()['active_sessions'] or 0

        cursor.execute(
            """SELECT COUNT(*) AS e2ee_enabled_users FROM chat_users
               WHERE public_key IS NOT NULL AND TRIM(public_key) != ''"""
        )
        e2ee_enabled_users = cursor.fetchone()['e2ee_enabled_users'] or 0

        cursor.execute(
            """SELECT COUNT(*) AS e2ee_backed_up_identities FROM chat_users
               WHERE identity_backup IS NOT NULL AND TRIM(identity_backup) != ''"""
        )
        e2ee_backed_up_identities = cursor.fetchone()['e2ee_backed_up_identities'] or 0

        cursor.execute(
            """SELECT COUNT(*) AS new_device_logins_30d
               FROM official_chat_security_events
               WHERE event_type = 'NEW_DEVICE_LOGIN'
                 AND datetime(created_at) >= datetime('now', '-30 days')"""
        )
        new_device_logins_30d = cursor.fetchone()['new_device_logins_30d'] or 0

        return success_response({
            'total_events': total_events,
            'unresolved_alerts': unresolved_alerts,
            'blocked_users': blocked_users,
            'failed_logins_today': failed_logins_today,
            'rate_limit_hits': rate_limit_hits,
            'active_sessions': active_sessions,
            'e2ee_enabled_users': e2ee_enabled_users,
            'e2ee_backed_up_identities': e2ee_backed_up_identities,
            'new_device_logins_30d': new_device_logins_30d,
        }, "Security stats retrieved")
    finally:
        conn.close()


def _chat_retention_policy():
    return {
        'security_events_days': CHAT_SECURITY_EVENT_RETENTION_DAYS,
        'notifications_days': CHAT_NOTIFICATION_RETENTION_DAYS,
        'support_tickets_days': CHAT_SUPPORT_TICKET_RETENTION_DAYS,
        'revoked_refresh_tokens_days': CHAT_REVOKED_REFRESH_RETENTION_DAYS,
        'session_revocations_days': CHAT_SESSION_REVOCATION_RETENTION_DAYS,
    }


@chat_bp.route('/admin/security/retention', methods=['GET'])
@admin_token_required
def get_chat_admin_retention_status():
    """Preview how much data the retention policy would remove right now."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        now_ts = int(time.time())

        def _count(sql, params=()):
            row = cursor.execute(sql, params).fetchone()
            return int(row[0] or 0) if row else 0

        status = {
            'eligible': {
                'expired_refresh_tokens': _count(
                    "SELECT COUNT(*) FROM chat_refresh_tokens WHERE expires_at < ?",
                    (now_ts,),
                ),
                'revoked_refresh_tokens': _count(
                    "SELECT COUNT(*) FROM chat_refresh_tokens WHERE revoked = 1 AND created_at < ?",
                    (now_ts - CHAT_REVOKED_REFRESH_RETENTION_DAYS * 86400,),
                ),
                'session_revocations': _count(
                    "SELECT COUNT(*) FROM chat_session_revocations WHERE created_at < ?",
                    (now_ts - CHAT_SESSION_REVOCATION_RETENTION_DAYS * 86400,),
                ),
                'resolved_security_events': _count(
                    """SELECT COUNT(*) FROM official_chat_security_events
                       WHERE COALESCE(resolved, 0) = 1
                         AND datetime(created_at) < datetime('now', ?)""",
                    (f'-{CHAT_SECURITY_EVENT_RETENTION_DAYS} days',),
                ),
                'read_notifications': _count(
                    """SELECT COUNT(*) FROM official_chat_notifications
                       WHERE is_read = 1
                         AND datetime(created_at) < datetime('now', ?)""",
                    (f'-{CHAT_NOTIFICATION_RETENTION_DAYS} days',),
                ),
                'closed_support_tickets': _count(
                    """SELECT COUNT(*) FROM chat_support_tickets
                       WHERE status IN ('resolved', 'closed')
                         AND COALESCE(appeal_status, 'none') != 'pending'
                         AND datetime(updated_at) < datetime('now', ?)""",
                    (f'-{CHAT_SUPPORT_TICKET_RETENTION_DAYS} days',),
                ),
            },
            'policy': _chat_retention_policy(),
            'last_run': None,
        }
        row = cursor.execute(
            "SELECT value FROM chat_system_config WHERE key = 'chat_retention_last_run'"
        ).fetchone()
        if row and row[0]:
            try:
                status['last_run'] = json.loads(row[0])
            except Exception:
                status['last_run'] = None
        return success_response(status, "Retention status retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/security/retention/run', methods=['POST'])
@admin_token_required
def run_chat_admin_retention():
    """Force the retention sweep now (same policy the daily auto-sweep uses)."""
    if denied := _require_chat_config_admin():
        return denied
    summary = _run_chat_retention_sweep(force=True)
    if summary is None:
        return error_response("Retention sweep could not be completed", 500)
    conn = get_db()
    try:
        deleted_total = sum(
            value for key, value in summary.items() if key != 'ran_at' and isinstance(value, int)
        )
        _log_chat_admin_audit(
            conn,
            'RETENTION_SWEEP_RUN',
            'system',
            None,
            f"Retention sweep deleted {deleted_total} row(s)",
        )
        conn.commit()
    finally:
        conn.close()
    return success_response(summary, "Retention sweep completed")


def _admin_pagination(default_limit=50, max_limit=200):
    """Parse limit/offset defensively: malformed values fall back instead of
    raising ValueError (which used to surface as a 500 on the admin panel)."""
    def _as_int(name, default):
        raw = request.args.get(name)
        if raw is None or str(raw).strip() == '':
            return default
        try:
            return int(raw)
        except (TypeError, ValueError):
            return default

    limit = max(1, min(_as_int('limit', default_limit), max_limit))
    offset = max(0, _as_int('offset', 0))
    return limit, offset


@chat_bp.route('/admin/security/events', methods=['GET'])
@admin_token_required
def get_chat_admin_security_events():
    """List chat security events for admin review."""
    limit, offset = _admin_pagination()

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, user_id, event_type, details, ip_address, user_agent,
                      resolved, resolved_at, resolved_by, created_at
               FROM official_chat_security_events
               ORDER BY COALESCE(resolved, 0) ASC, created_at DESC
               LIMIT ? OFFSET ?""",
            (limit, offset),
        )
        events = [dict(r) for r in cursor.fetchall()]
        for e in events:
            if e.get('created_at'):
                e['created_at'] = format_utc_iso(e['created_at'])
        return success_response(events, "Security events retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/security/events/<int:event_id>/resolve', methods=['POST'])
@admin_token_required
def resolve_chat_admin_security_event(event_id):
    """Mark a security event as resolved and record who did it."""
    if denied := _require_chat_config_admin():
        return denied
    admin_user = getattr(request, 'admin_user', None) or {}
    admin_id = admin_user.get('user_id') or admin_user.get('sub')
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            "SELECT id, COALESCE(resolved, 0) AS resolved FROM official_chat_security_events WHERE id = ?",
            (event_id,),
        )
        event_row = cursor.fetchone()
        if not event_row:
            return error_response("Security event not found", 404)
        if not event_row['resolved']:
            cursor.execute(
                """UPDATE official_chat_security_events
                      SET resolved = 1, resolved_at = CURRENT_TIMESTAMP, resolved_by = ?
                    WHERE id = ?""",
                (admin_id, event_id),
            )
        _log_chat_admin_audit(
            conn,
            'SECURITY_EVENT_RESOLVED',
            'security_event',
            event_id,
            f"Resolved security event {event_id}",
        )
        conn.commit()
        return success_response(
            {'event_id': event_id, 'resolved': True, 'resolved_by': admin_id},
            "Security event resolved",
        )
    finally:
        conn.close()


@chat_bp.route('/admin/security/blocked', methods=['GET'])
@admin_token_required
def get_chat_admin_blocked_users():
    """List all blocked users across the chat system (admin-wide view)."""
    limit, offset = _admin_pagination()

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            # chat_blocks has a composite primary key (blocker_id, blocked_id)
            # and no `id` column; selecting b.id raised "no such column" and
            # made this admin list always answer 500.
            """SELECT b.blocker_id, b.blocked_id AS user_id, b.created_at,
                      u.name, u.username, u.profile_image, u.phone, u.email
               FROM chat_blocks b
               JOIN chat_users u ON u.id = b.blocked_id
               ORDER BY b.created_at DESC
               LIMIT ? OFFSET ?""",
            (limit, offset),
        )
        blocked = []
        for r in cursor.fetchall():
            item = dict(r)
            if item.get('profile_image'):
                item['profile_image'] = refresh_media_url(item['profile_image'])
            blocked.append(item)
        return success_response(blocked, "Blocked users retrieved")
    finally:
        conn.close()


@chat_bp.route('/admin/security/blocked/<int:user_id>', methods=['DELETE'])
@admin_token_required
def admin_unblock_user(user_id):
    """Admin-wide unblock: remove all block rows involving this user as blocked."""
    if denied := _require_chat_config_admin():
        return denied
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("DELETE FROM chat_blocks WHERE blocked_id = ?", (user_id,))
        _log_chat_admin_audit(
            conn,
            'ADMIN_UNBLOCK_USER',
            'user',
            user_id,
            f"Admin unblocked user {user_id}",
        )
        # One commit for both the delete and its audit row.
        conn.commit()
        return success_response({'user_id': user_id, 'unblocked': True}, "User unblocked")
    finally:
        conn.close()


@chat_bp.route('/admin/security/rate-limits', methods=['GET'])
@admin_token_required
def get_chat_admin_rate_limits():
    """List current rate-limit entries for admin monitoring."""
    limit, offset = _admin_pagination()

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT key, window_start, count
               FROM chat_rate_limits
               ORDER BY window_start DESC
               LIMIT ? OFFSET ?""",
            (limit, offset),
        )
        limits = [dict(r) for r in cursor.fetchall()]
        return success_response(limits, "Rate limits retrieved")
    finally:
        conn.close()


# The chat APK is served from this backend only. It must never fall back to a
# storefront URL: installing the "chat" app used to download the store APK.
@chat_bp.route('/download/apk', methods=['GET'])
def download_chat_apk():
    """Direct APK download endpoint for the Official Chat Android app."""
    if not _check_memory_rate_limit("download_apk", get_client_ip_address(), max_requests=30, window_seconds=300):
        return error_response("Too many download requests. Please try again later.", 429)
    # A separate chat service may not have the APK inside its deploy image.
    # CHAT_APK_PATH lets ops point at an absolute path without changing code.
    target = _resolve_local_chat_apk_path()
    if not target:
        return error_response('Official Chat APK not found on server.', 404)

    actual_sha = _compute_file_sha256(target)
    expected_sha = ''
    conn = get_db()
    try:
        rows = {
            row['key']: row['value']
            for row in conn.execute(
                "SELECT key, value FROM system_settings WHERE key IN ('apk_download_url', 'apk_sha256')"
            ).fetchall()
        }
        panel_url = str(rows.get('apk_download_url') or '').strip()
        panel_sha = _normalize_apk_sha256(rows.get('apk_sha256'))
        if panel_sha and (not panel_url or _url_targets_backend_apk_endpoint(panel_url)):
            expected_sha = panel_sha
    except Exception:
        pass
    finally:
        conn.close()

    if not expected_sha:
        expected_sha = _read_static_apk_release_sha256(target)

    if expected_sha and actual_sha != expected_sha:
        logger.error(
            "Refusing to serve APK %s: SHA-256 mismatch (actual=%s expected=%s)",
            target,
            actual_sha,
            expected_sha,
        )
        return error_response('Official Chat APK checksum verification failed on server.', 503)

    response = make_response(
        send_file(
            target,
            mimetype='application/vnd.android.package-archive',
            as_attachment=True,
            download_name='official-chat.apk',
        )
    )
    response.headers['X-Content-Sha256'] = actual_sha
    response.headers['ETag'] = f'"{actual_sha}"'
    response.headers['Cache-Control'] = 'no-cache, must-revalidate'
    return response


# -----------------------------------------------------------------------------
# VOICE / VIDEO CALL SIGNALING (SDP + ICE candidates over HTTP, no WebSocket)
# -----------------------------------------------------------------------------
_CALL_RATE_LIMIT = {"max_requests": 30, "window_seconds": 60}


def _call_peer_ids(cursor, room_id, my_id):
    """Return (caller_is_user_id, other_id) for a direct room, or None if not a
    participant / not a direct room."""
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not allowed or room['room_type'] != 'direct':
        return None
    if my_id != room['user_id'] and my_id != room['user_two_id']:
        return None
    other_id = room['user_two_id'] if my_id == room['user_id'] else room['user_id']
    return other_id


def _call_is_stale(row, now_ts):
    """True when a ringing/active row no longer represents a live call.

    A ringing row expires after 90s, an active call whose heartbeat stopped
    5 minutes ago is abandoned, and an active call past four hours is always
    dead. The 5-minute heartbeat window (not 60s) absorbs background timer
    throttling on a live call: hidden WebViews clamp timers to ~1/min, and
    a 60s threshold misjudged those calls as dead, letting a second caller
    ring into an ongoing call instead of seeing "on another call".
    Legacy rows can carry a string timestamp; treat those as stale instead of
    letting the conversion raise and turn an offer into a 500.
    """
    def _epoch(value):
        try:
            return int(value or 0)
        except (TypeError, ValueError):
            return 0

    started_at = _epoch(row['started_at'])
    last_seen = _epoch(row['last_seen'])
    state = row['state']
    return (
        (state == 'ringing' and started_at < now_ts - 90)
        or         (state == 'active' and last_seen < now_ts - 300)
        or (state == 'active' and started_at < now_ts - 14400)
    )


def _parse_candidates(raw):
    if not raw:
        return []
    try:
        arr = json.loads(raw)
        return arr if isinstance(arr, list) else []
    except (ValueError, TypeError):
        return []


def _turn_rest_credentials(secret, user_key, ttl_seconds):
    """Ephemeral TURN credentials for coturn's ``use-auth-secret`` mode.

    The relay validates the same HMAC-SHA1 itself, so a long-lived password is
    never shipped to the browser: every call gets a username of
    ``<expiry>:<user id>`` and a credential that dies with it. Without this a
    public relay either needs a static password in the client (leak = free
    relay for anyone) or per-user accounts.
    """
    username = f"{int(time.time()) + int(ttl_seconds)}:{user_key}"
    digest = hmac.new(
        secret.encode('utf-8'), username.encode('utf-8'), hashlib.sha1
    ).digest()
    return username, base64.b64encode(digest).decode('ascii')


@chat_bp.route('/ice-servers', methods=['GET'])
@chat_token_required
def chat_ice_servers():
    """ICE servers for WebRTC calls (STUN + optional TURN relay).

    STUN alone only connects peers that can reach each other directly; mobile
    carrier NAT and strict corporate networks need a TURN relay. Configure a
    TURN provider on the backend (TURN_URLS/TURN_USERNAME/TURN_CREDENTIAL, or a
    complete list via ICE_SERVERS_JSON) and both the web app and the APK pick
    it up without a rebuild.

    For a self-hosted coturn, prefer TURN_URLS + TURN_SECRET (coturn
    ``use-auth-secret``): each call gets a short-lived HMAC credential instead
    of a shared password embedded in the client.
    """
    servers = []

    raw = (os.getenv('ICE_SERVERS_JSON') or '').strip()
    if raw:
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                servers = [s for s in parsed if isinstance(s, dict) and s.get('urls')]
        except (ValueError, TypeError):
            logger.warning('ICE_SERVERS_JSON is not valid JSON; ignoring it')

    if not servers:
        stun_env = os.getenv('STUN_URLS') or 'stun:stun.l.google.com:19302,stun:stun1.l.google.com:19302'
        stun_urls = [u.strip() for u in stun_env.split(',') if u.strip()]
        servers = [{'urls': u} for u in stun_urls]

        turn_urls = [u.strip() for u in (os.getenv('TURN_URLS') or os.getenv('TURN_URL') or '').split(',') if u.strip()]
        turn_username = (os.getenv('TURN_USERNAME') or '').strip()
        turn_credential = (os.getenv('TURN_CREDENTIAL') or os.getenv('TURN_PASSWORD') or '').strip()
        turn_secret = (os.getenv('TURN_SECRET') or os.getenv('TURN_STATIC_AUTH_SECRET') or '').strip()

        turn_entry = None
        if turn_urls and turn_secret:
            # Rotating credentials (coturn use-auth-secret) win over a static
            # password: the browser only ever holds a short-lived credential.
            ttl_raw = (os.getenv('TURN_TTL') or '').strip()
            try:
                ttl = int(ttl_raw) if ttl_raw else 3600
            except ValueError:
                ttl = 3600
            ttl = max(300, min(ttl, 86400))
            username, credential = _turn_rest_credentials(
                turn_secret, request.chat_user['user_id'], ttl
            )
            turn_entry = {
                'urls': turn_urls if len(turn_urls) > 1 else turn_urls[0],
                'username': username,
                'credential': credential,
            }
        elif turn_urls and turn_username and turn_credential:
            turn_entry = {
                'urls': turn_urls if len(turn_urls) > 1 else turn_urls[0],
                'username': turn_username,
                'credential': turn_credential,
            }
        if turn_entry:
            servers.append(turn_entry)

    # Credentials expire, so this response must never be served from a cache.
    body, status = success_response({'ice_servers': servers}, 'ICE servers')
    body.headers['Cache-Control'] = 'no-store'
    return body, status


@chat_bp.route('/calls/incoming', methods=['GET'])
@chat_token_required
def chat_incoming_call():
    """The ringing call waiting for the caller, across every room.

    Without this the callee only learns about a call while that exact room is
    open (the room-scoped /call/state poll), so calls from any other chat rang
    nowhere. Polled while the app is open; cheap indexed lookup.
    """
    my_id = request.chat_user['user_id']
    if not _check_memory_rate_limit("call_incoming", f"user_{my_id}", max_requests=90, window_seconds=60):
        return error_response("Too many call checks. Please slow down.", 429)
    now = int(time.time())
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT c.id, c.room_id, c.caller_id, c.callee_id, c.call_type,
                      c.offer_sdp, c.started_at,
                      u.name AS caller_name, u.username AS caller_username,
                      u.profile_image AS caller_avatar
               FROM official_chat_calls c
               LEFT JOIN chat_users u ON u.id = c.caller_id
               WHERE c.callee_id = ? AND c.state = 'ringing'
                 AND COALESCE(u.role, '') != 'team_system'
                 AND c.started_at IS NOT NULL AND ? - c.started_at <= 90
               ORDER BY c.id DESC LIMIT 1""",
            (my_id, now)
        )
        call = cursor.fetchone()
        group_calls = _group_call_invites_for_user(cursor, my_id, now)
        if not call:
            # A live call this user is already part of: the app/PWA may have
            # been closed or reloaded mid-call, so the in-memory call state is
            # gone while the peer's heartbeat keeps the row alive. Report it so
            # the client can show a rejoin flow instead of leaving the peer on
            # "Connecting…" forever. Stale rows are excluded the same way as
            # /call/offer does (_call_is_stale): 5-minute heartbeat window and
            # 4-hour hard cap.
            cursor.execute(
                """SELECT c.id, c.room_id, c.caller_id, c.callee_id, c.call_type,
                          c.offer_sdp, c.answer_sdp, c.started_at, c.answered_at,
                          u.name AS peer_name, u.username AS peer_username,
                          u.profile_image AS peer_avatar
                   FROM official_chat_calls c
                   LEFT JOIN chat_users u
                     ON u.id = CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END
                   JOIN official_chat_rooms r ON r.id = c.room_id
                   WHERE c.state = 'active' AND r.room_type = 'direct'
                     AND (c.caller_id = ? OR c.callee_id = ?)
                     AND c.started_at IS NOT NULL
                     AND c.last_seen IS NOT NULL AND c.last_seen >= ?
                     AND c.started_at >= ?
                   ORDER BY c.id DESC LIMIT 1""",
                (my_id, my_id, my_id, now - 300, now - 14400),
            )
            active = cursor.fetchone()
            if not active:
                return success_response({"state": "idle", "group_calls": group_calls}, "No incoming call")
            return success_response({
                "call_id": active['id'],
                "state": "active",
                "room_id": active['room_id'],
                "caller_id": active['caller_id'],
                "callee_id": active['callee_id'],
                "call_type": active['call_type'] or 'voice',
                "offer_sdp": active['offer_sdp'],
                "answer_sdp": active['answer_sdp'],
                "started_at": active['started_at'],
                "answered_at": active['answered_at'],
                "caller_name": active['peer_name'],
                "caller_username": active['peer_username'],
                "caller_avatar": refresh_media_url(active['peer_avatar']) if active['peer_avatar'] else active['peer_avatar'],
                "group_calls": group_calls,
            }, "Active call")
        return success_response({
            "call_id": call['id'],
            "state": "ringing",
            "room_id": call['room_id'],
            "caller_id": call['caller_id'],
            "callee_id": call['callee_id'],
            "call_type": call['call_type'] or 'voice',
            "offer_sdp": call['offer_sdp'],
            "started_at": call['started_at'],
            "caller_name": call['caller_name'],
            "caller_username": call['caller_username'],
            "caller_avatar": refresh_media_url(call['caller_avatar']) if call['caller_avatar'] else call['caller_avatar'],
            "group_calls": group_calls,
        }, "Incoming call")
    finally:
        conn.close()


def _parse_epoch_seconds(value):
    """Parse integer epoch seconds or SQLite/ISO UTC timestamps into int epoch seconds."""
    if value is None or value == '':
        return 0
    if isinstance(value, (int, float)):
        return int(value)
    s = str(value).strip()
    if not s:
        return 0
    try:
        return int(float(s))
    except (TypeError, ValueError):
        pass
    try:
        iso = format_utc_iso(s)
        dt = datetime.datetime.fromisoformat(iso.replace('Z', '+00:00'))
        return int(dt.timestamp())
    except (TypeError, ValueError):
        return 0


def _epoch_to_utc_iso(epoch_ts):
    """Format unix epoch seconds as YYYY-MM-DDTHH:MM:SSZ for exact local display."""
    sec = _parse_epoch_seconds(epoch_ts)
    if sec <= 0:
        return None
    dt = datetime.datetime.fromtimestamp(sec, tz=datetime.timezone.utc)
    return dt.strftime('%Y-%m-%dT%H:%M:%SZ')


def _format_call_entry(row, viewer_id, now_ts=None, include_peer=False):
    """Normalize a single official_chat_calls row relative to `viewer_id`."""
    if now_ts is None:
        now_ts = int(time.time())
    keys = set(row.keys()) if hasattr(row, 'keys') else set(row)
    outgoing = int(row['caller_id'] or 0) == int(viewer_id)
    started = _parse_epoch_seconds(row['started_at'])
    answered = _parse_epoch_seconds(row['answered_at']) if 'answered_at' in keys and row['answered_at'] else None
    ended = _parse_epoch_seconds(row['ended_at']) if 'ended_at' in keys and row['ended_at'] else None
    last_seen = _parse_epoch_seconds(row['last_seen']) if 'last_seen' in keys and row['last_seen'] else 0
    ended_by = int(row['ended_by']) if ('ended_by' in keys and row['ended_by']) else None
    end_reason = str(row['end_reason'] or '').strip().lower() if ('end_reason' in keys and row['end_reason']) else ''
    has_sdp = bool(row['has_sdp']) if 'has_sdp' in keys else bool(row['answer_sdp'] if 'answer_sdp' in keys else False)

    raw_state = str(row['state'] or 'ended')
    stale = raw_state in ('ringing', 'active') and _call_is_stale(row, now_ts)
    effective_state = 'ended' if stale else raw_state
    live_ringing = effective_state == 'ringing'
    live_active = effective_state == 'active'
    completed = bool(answered) or has_sdp or end_reason == 'completed'

    if not started and (answered or ended or last_seen):
        started = answered or ended or last_seen

    if not (live_ringing or live_active) and not ended and started:
        # Stale/abandoned rows retain an accurate fallback disconnect timestamp.
        ended = min(now_ts, started + 90) if raw_state == 'ringing' else (last_seen or started)

    if live_ringing:
        duration = 0
        outcome = 'ringing'
    elif live_active:
        duration = max(0, now_ts - (answered or started)) if completed else 0
        outcome = 'in_progress'
    elif completed:
        duration = max(0, (ended or started) - (answered or started))
        outcome = 'completed'
    else:
        duration = 0
        callee_id = int(row['callee_id'] or 0) if ('callee_id' in keys and row['callee_id']) else 0
        caller_id = int(row['caller_id'] or 0)
        declined_by_callee = (
            end_reason == 'declined'
            or (ended_by is not None and callee_id and ended_by == callee_id)
        )
        cancelled_by_caller = (
            end_reason == 'cancelled'
            or (ended_by is not None and ended_by == caller_id)
        )
        if declined_by_callee:
            outcome = 'declined'
        elif cancelled_by_caller:
            outcome = 'cancelled' if outgoing else 'missed'
        else:
            outcome = 'no_answer' if outgoing else 'missed'

    entry = {
        'id': row['id'],
        'room_id': row['room_id'],
        'caller_id': row['caller_id'],
        'callee_id': row['callee_id'] if 'callee_id' in keys else None,
        'call_type': (row['call_type'] if 'call_type' in keys else None) or 'voice',
        'direction': 'outgoing' if outgoing else 'incoming',
        'outcome': outcome,
        'state': effective_state,
        'ended_by': ended_by,
        'started_at': started,
        'answered_at': answered,
        'ended_at': ended,
        'started_at_iso': _epoch_to_utc_iso(started),
        'answered_at_iso': _epoch_to_utc_iso(answered),
        'ended_at_iso': _epoch_to_utc_iso(ended),
        'duration_seconds': duration,
    }
    if include_peer:
        raw_peer_avatar = row['peer_avatar'] if 'peer_avatar' in keys else None
        entry['peer'] = {
            'id': row['peer_id'] if 'peer_id' in keys else None,
            'name': row['peer_name'] if 'peer_name' in keys else None,
            'username': row['peer_username'] if 'peer_username' in keys else None,
            'profile_image': refresh_media_url(raw_peer_avatar) if raw_peer_avatar else raw_peer_avatar,
        }
    return entry


def _resolve_call_clear_watermark(clear_row, id_key='cleared_upto_id', call_key='cleared_upto_call_id', at_key='cleared_at'):
    """Return `(cleared_upto_call_id, legacy_cleared_at_epoch)` for a clear row."""
    if not clear_row:
        return 0, 0
    raw_call_id = clear_row[call_key]
    if raw_call_id is not None:
        return int(raw_call_id or 0), 0
    if int(clear_row[id_key] or 0) > 0 and clear_row[at_key]:
        return 0, _parse_epoch_seconds(clear_row[at_key])
    return 0, 0


@chat_bp.route('/calls/history', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_call_history():
    """Recent calls for the signed-in user, newest first, respecting clear watermarks.

    Powers the in-app call history: direction, outcome and the REAL talk time
    (answered_at -> ended_at) rather than ring + talk, which is what started_at
    would give.
    """
    my_id = request.chat_user['user_id']
    try:
        limit = int(request.args.get('limit') or 50)
    except (TypeError, ValueError):
        limit = 50
    limit = max(1, min(limit, 100))

    conn = get_db()
    try:
        cursor = conn.cursor()
        fetch_limit = min(limit * 2, 200)
        cursor.execute(
            """SELECT c.id, c.room_id, c.caller_id, c.callee_id, c.call_type,
                      c.state, c.started_at, c.answered_at, c.ended_at, c.last_seen,
                      c.ended_by, c.end_reason,
                      CASE WHEN c.answer_sdp IS NOT NULL AND c.answer_sdp != ''
                           THEN 1 ELSE 0 END AS has_sdp,
                      u.id AS peer_id, u.name AS peer_name,
                      u.username AS peer_username, u.profile_image AS peer_avatar,
                      cc.cleared_upto_id AS room_cleared_upto_id,
                      cc.cleared_upto_call_id AS room_cleared_upto_call_id,
                      cc.cleared_at AS room_cleared_at
               FROM official_chat_calls c
               LEFT JOIN chat_users u
                 ON u.id = CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END
               LEFT JOIN official_chat_room_clears cc
                 ON cc.room_id = c.room_id AND cc.user_id = ?
               WHERE (c.caller_id = ? OR c.callee_id = ?)
                 AND COALESCE(u.role, '') != 'team_system'
                 AND c.state != 'ringing'
                 AND (cc.cleared_upto_call_id IS NULL OR c.id > cc.cleared_upto_call_id)
               ORDER BY c.id DESC LIMIT ?""",
            (my_id, my_id, my_id, my_id, fetch_limit)
        )
        rows = cursor.fetchall()
    finally:
        conn.close()

    now_ts = int(time.time())
    calls = []
    for row in rows:
        _, legacy_cleared_epoch = _resolve_call_clear_watermark(
            row,
            id_key='room_cleared_upto_id',
            call_key='room_cleared_upto_call_id',
            at_key='room_cleared_at',
        )
        entry = _format_call_entry(row, my_id, now_ts=now_ts, include_peer=True)
        if legacy_cleared_epoch and (entry['started_at'] or 0) <= legacy_cleared_epoch:
            continue
        calls.append(entry)
        if len(calls) >= limit:
            break
    return success_response({'calls': calls}, 'Call history')


@chat_bp.route('/rooms/<int:room_id>/calls', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_room_calls(room_id):
    """Chronological call events for a specific room, respecting Clear Chat watermarks."""
    my_id = request.chat_user['user_id']
    try:
        limit = int(request.args.get('limit') or 100)
    except (TypeError, ValueError):
        limit = 100
    limit = max(1, min(limit, 200))

    conn = get_db()
    try:
        cursor = conn.cursor()
        room_dict, can_access = get_chat_room_for_user(cursor, room_id, my_id)
        if not room_dict:
            return error_response("Chat room not found", 404)
        if not can_access:
            return error_response("Access denied to this chat room", 403)
        if room_dict.get('room_type') != 'direct':
            return success_response({'calls': []}, 'Room calls retrieved')

        cursor.execute(
            """SELECT cleared_upto_id, cleared_upto_call_id, cleared_at
               FROM official_chat_room_clears
               WHERE room_id = ? AND user_id = ?""",
            (room_id, my_id)
        )
        clear_row = cursor.fetchone()
        cleared_upto_call_id, cleared_at_epoch = _resolve_call_clear_watermark(clear_row)

        cursor.execute(
            """SELECT c.id, c.room_id, c.caller_id, c.callee_id, c.call_type,
                      c.state, c.started_at, c.answered_at, c.ended_at, c.last_seen,
                      c.ended_by, c.end_reason,
                      CASE WHEN c.answer_sdp IS NOT NULL AND c.answer_sdp != ''
                           THEN 1 ELSE 0 END AS has_sdp
               FROM official_chat_calls c
               WHERE c.room_id = ? AND c.id > ?
               ORDER BY c.id DESC LIMIT ?""",
            (room_id, cleared_upto_call_id, limit)
        )
        rows = list(reversed(cursor.fetchall()))
    finally:
        conn.close()

    now_ts = int(time.time())
    calls = []
    for row in rows:
        entry = _format_call_entry(row, my_id, now_ts=now_ts, include_peer=False)
        if cleared_at_epoch and (entry['started_at'] or 0) <= cleared_at_epoch:
            continue
        calls.append(entry)

    return success_response({'calls': calls}, 'Room calls retrieved')


@chat_bp.route('/rooms/<int:room_id>/call/busy', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_call_busy(room_id):
    """Advisory busy preflight for outgoing calls.

    Mirrors the offer route's live-call checks (same-room call, caller busy
    elsewhere, callee busy elsewhere) so the client can say "on another
    call" immediately — before showing a ringing screen, playing ringback
    or prompting for the mic. Advisory only: the offer endpoint re-checks
    authoritatively, so a call that starts during this round-trip still
    ends in the existing 409 path. Anything inconclusive (non-direct room,
    rate limit) reports not-busy and lets the offer decide.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("call_busy", f"user_{my_id}", **_CALL_RATE_LIMIT):
        return success_response({"busy": False, "reason": "rate_limited"}, "Busy check unavailable")

    conn = get_db()
    try:
        cursor = conn.cursor()
        other_id = _call_peer_ids(cursor, room_id, my_id)
        if other_id is None:
            return success_response({"busy": False, "reason": "unavailable"}, "Busy check unavailable")

        now_ts = int(time.time())
        cursor.execute(
            """SELECT id, room_id, caller_id, callee_id, state, answer_sdp, answered_at,
                      COALESCE(started_at, 0) AS started_at,
                      COALESCE(last_seen, started_at, 0) AS last_seen
               FROM official_chat_calls
               WHERE state IN ('ringing','active')
                 AND (room_id = ? OR caller_id IN (?, ?) OR callee_id IN (?, ?))
               ORDER BY id DESC""",
            (room_id, my_id, other_id, my_id, other_id)
        )
        rows = cursor.fetchall()
        live_rows = [row for row in rows if not _call_is_stale(row, now_ts)]
        if any(int(row['room_id']) == room_id for row in live_rows):
            return success_response(
                {"busy": True, "reason": "room_busy", "message": "A call is already in progress in this room"},
                "Room busy",
            )
        for row in live_rows:
            if my_id in (row['caller_id'], row['callee_id']):
                return success_response(
                    {"busy": True, "reason": "self_busy", "message": "You are already in another call"},
                    "Caller busy",
                )
            return success_response(
                {"busy": True, "reason": "callee_busy", "message": "This person is on another call right now"},
                "Callee busy",
            )
        return success_response({"busy": False, "reason": "free"}, "Free")
    finally:
        conn.close()


# Keep the edit/delete window. A read receipt, a GET or a long poll is never
# evidence that a client successfully committed the content to local storage.
_MAILBOX_RETENTION_SECONDS = 24 * 60 * 60


def _archive_version(message):
    """Identify the exact payload. Read ticks, reactions and dates can change."""
    content = json.dumps([message['room_id'], message['id'], message['message'],
                          message.get('media_url') or ''], separators=(',', ':'))
    return hashlib.sha256(content.encode()).hexdigest()


def _matches_saved_media(cursor, media_url, digest):
    """Reject a failed/truncated download or a different file under the same id."""
    filename = _extract_chat_upload_filename(media_url)
    if not filename or not isinstance(digest, str) or not re.fullmatch('[0-9a-f]{64}', digest):
        return False
    row = cursor.execute(
        "SELECT content_sha256 FROM uploaded_media WHERE filename = ?", (filename,)
    ).fetchone()
    if not row:
        return False
    expected = row['content_sha256']
    if not expected:
        # Pre-upgrade uploads have no digest. Compute it once, on first save.
        row = cursor.execute("SELECT data FROM uploaded_media WHERE filename = ?", (filename,)).fetchone()
        if not row or not row['data']:
            return False
        expected = hashlib.sha256(bytes(row['data'])).hexdigest()
        cursor.execute("UPDATE uploaded_media SET content_sha256 = ? WHERE filename = ?", (expected, filename))
    return hmac.compare_digest(expected, digest)


# A participant with no current session still contributes a NULL family
# through the LEFT JOIN. That row cannot match a save, so cleanup waits.
# Single-customer support rooms have no DM pair and never enter this query.
_CONFIRMED_PAYLOADS = """
    WITH room AS (
        SELECT id, user_id, user_two_id, room_type FROM official_chat_rooms WHERE id = ?
    ), participants AS (
        SELECT user_id FROM room WHERE room_type != 'group' AND user_two_id IS NOT NULL
        UNION SELECT user_two_id FROM room WHERE room_type != 'group' AND user_two_id IS NOT NULL
        UNION SELECT g.user_id FROM official_chat_group_members g JOIN room r
              ON r.id = g.room_id AND r.room_type = 'group'
    ), devices AS (
        SELECT DISTINCT p.user_id, t.family_id FROM participants p
        LEFT JOIN chat_refresh_tokens t ON t.user_id = p.user_id
            AND t.revoked = 0 AND t.expires_at >= unixepoch()
    )
    SELECT s.message_id, s.version FROM official_chat_message_saves s
    JOIN devices d ON d.user_id = s.user_id AND d.family_id = s.family_id
    JOIN official_chat_messages m ON m.id = s.message_id AND m.room_id = s.room_id
    WHERE s.room_id = ? AND m.archived = 0 AND COALESCE(m.deleted, 0) = 0
      AND COALESCE(m.view_once, 0) = 0
      AND unixepoch(m.created_at) < unixepoch() - ?
    GROUP BY s.message_id, s.version HAVING COUNT(*) = (SELECT COUNT(*) FROM devices)
"""


def _archive_saved_payloads(cursor, room_id):
    """Retain positions for pagination, replies, reactions and explicit deletes."""
    params = (room_id, room_id, _MAILBOX_RETENTION_SECONDS)
    candidates = cursor.execute(
        f"""SELECT m.id, m.room_id, m.message, m.media_url, c.version
            FROM ({_CONFIRMED_PAYLOADS} LIMIT 100) c
            JOIN official_chat_messages m ON m.id = c.message_id""", params
    ).fetchall()
    saved = [row for row in candidates if _archive_version(dict(row)) == row['version']]
    if not saved:
        return []
    # Recheck membership, sessions and payload versions atomically at removal.
    # Edits invalidate all earlier receipts via the message update trigger.
    pairs = ','.join('(?, ?)' for _ in saved)
    versions = [v for row in saved for v in (row['id'], row['version'])]
    removed = cursor.execute(
        f"""UPDATE official_chat_messages SET message = '', media_url = NULL, archived = 1
            WHERE room_id = ? AND id IN (
                SELECT message_id FROM ({_CONFIRMED_PAYLOADS})
                WHERE (message_id, version) IN (VALUES {pairs})
            ) RETURNING id""",
        (room_id, *params, *versions)
    ).fetchall()
    ids = {row['id'] for row in removed}
    if not ids:
        return []
    ph = ','.join('?' for _ in ids)
    cursor.execute(
        f"""UPDATE official_chat_rooms SET last_message = '' WHERE id = ? AND
            (SELECT MAX(id) FROM official_chat_messages WHERE room_id = ?) IN ({ph})""",
        (room_id, room_id, *ids),
    )
    return [_extract_chat_upload_filename(row['media_url']) for row in saved
            if row['id'] in ids and row['media_url']]


@chat_bp.post('/rooms/<int:room_id>/saved')
@chat_token_required
@db_retry_on_transient
def confirm_room_saves(room_id):
    """Accept per-message save confirmations from this authenticated device only."""
    uid = request.chat_user['user_id']
    family = request.chat_user.get('session_id')
    data = request.get_json(silent=True)
    items = data.get('saved') if isinstance(data, dict) else None
    if not family or not isinstance(items, list) or not 1 <= len(items) <= 100:
        return error_response("Invalid save confirmation", 400)
    by_id = {}
    for item in items:
        if (not isinstance(item, dict) or type(item.get('id')) is not int
                or not 0 < item['id'] < 2**63 or not isinstance(item.get('version'), str)
                or not re.fullmatch('[0-9a-f]{64}', item['version'])):
            return error_response("Invalid message confirmation", 400)
        by_id[item['id']] = item

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, allowed = get_chat_room_for_user(cursor, room_id, uid)
        if not allowed:
            return error_response("Access denied", 403)
        marks = ','.join('?' for _ in by_id)
        rows = cursor.execute(
            f"""SELECT id, room_id, message, media_url FROM official_chat_messages
                WHERE room_id = ? AND id IN ({marks}) AND archived = 0
                AND COALESCE(deleted, 0) = 0 AND COALESCE(view_once, 0) = 0 AND sender_type = 'user'
                AND id NOT IN (SELECT message_id FROM chat_message_hides WHERE user_id = ?)
                AND id > COALESCE((SELECT cleared_upto_id FROM official_chat_room_clears
                                   WHERE room_id = ? AND user_id = ?), 0)""",
            (room_id, *by_id, uid, room_id, uid)
        ).fetchall()
        saves = []
        for row in rows:
            item = by_id[row['id']]
            if item['version'] != _archive_version(dict(row)):
                continue
            if row['media_url'] and not _matches_saved_media(cursor, row['media_url'], item.get('media_sha256')):
                continue
            saves.append((room_id, row['id'], uid, family, item['version'],
                          row['id'], room_id, row['message'], row['media_url']))
        if saves:
            cursor.executemany(
                """INSERT OR REPLACE INTO official_chat_message_saves
                   (room_id, message_id, user_id, family_id, version)
                   SELECT ?, ?, ?, ?, ? FROM official_chat_messages WHERE id = ? AND room_id = ?
                     AND message IS ? AND media_url IS ? AND archived = 0 AND COALESCE(deleted, 0) = 0""", saves)
            # Release the write lock before looking for cleanup candidates. A
            # concurrent send should not queue behind several Turso reads.
            conn.commit()
            names = _archive_saved_payloads(cursor, room_id)
            conn.commit()
            if names:
                # The normal reference check protects forwards and saved memories.
                _delete_unreferenced_chat_media_files(cursor, names, current_app.config.get('UPLOAD_FOLDER'))
                conn.commit()
        return success_response({'saved': [s[1] for s in saves]}, "Save confirmations processed")
    finally:
        conn.close()


def _room_screenshot_protection_peer(cursor, room_id, my_id):
    """(other_id, chat_enabled, profile_enabled) for a direct room.

    Returns (None, False, False) for non-participants and non-direct
    rooms, so callers fail closed with 403 and no state leaks.
    """
    other_id = _call_peer_ids(cursor, room_id, my_id)
    if other_id is None:
        return None, False, False
    cursor.execute(
        "SELECT screenshot_protection, profile_screenshot_protection "
        "FROM official_chat_rooms WHERE id = ?",
        (room_id,),
    )
    row = cursor.fetchone()
    chat_enabled = bool(row['screenshot_protection']) if row else False
    profile_enabled = bool(row['profile_screenshot_protection']) if row else False
    return other_id, chat_enabled, profile_enabled


@chat_bp.route('/rooms/<int:room_id>/screenshot-protection', methods=['PUT'])
@chat_token_required
def chat_room_screenshot_protection(room_id):
    """Toggle per-chat screenshot protection for a direct room.

    Either participant may flip it; the flag is room-level (like
    disappearing messages), so both apps enforce it while the chat is open:
    FLAG_SECURE capture blocking on Android, privacy-shield behaviours and
    no in-app download/copy affordances on web. The other participant is
    notified instantly over the realtime user channel; offline clients pick
    the flag up from the conversations payload on their next load.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("screenshot_protection", f"user_{my_id}", **_CALL_RATE_LIMIT):
        return error_response("Too many attempts. Please try again later.", 429)

    data = json_dict_body(request)
    # Legacy clients send {enabled} for the chat flag; newer clients send
    # chat_enabled / profile_enabled independently. Absent fields keep
    # their current values.
    has_chat = 'chat_enabled' in data or 'enabled' in data
    has_profile = 'profile_enabled' in data
    next_chat = bool(data.get('chat_enabled', data.get('enabled')))
    next_profile = bool(data.get('profile_enabled'))

    conn = get_db()
    try:
        cursor = conn.cursor()
        other_id, cur_chat, cur_profile = _room_screenshot_protection_peer(cursor, room_id, my_id)
        if other_id is None:
            return error_response("Access denied to this chat room", 403)
        final_chat = next_chat if has_chat else cur_chat
        final_profile = next_profile if has_profile else cur_profile
        cursor.execute(
            "UPDATE official_chat_rooms "
            "SET screenshot_protection = ?, profile_screenshot_protection = ? WHERE id = ?",
            (1 if final_chat else 0, 1 if final_profile else 0, room_id),
        )
        conn.commit()
    finally:
        conn.close()

    try:
        broadcast_supabase_chat_event([(
            f"chat_user_{other_id}",
            "screenshot_protection_changed",
            {
                "room_id": room_id,
                "enabled": final_chat,
                "chat_enabled": final_chat,
                "profile_enabled": final_profile,
                "by": my_id,
            },
        )])
    except Exception as bcast_err:
        logger.debug("Screenshot protection broadcast dispatch failed for %s: %s", other_id, bcast_err)

    return success_response(
        {
            "screenshot_protection": final_chat,
            "profile_screenshot_protection": final_profile,
        },
        "Screenshot protection updated",
    )


@chat_bp.route('/rooms/<int:room_id>/screenshot-alert', methods=['POST'])
@chat_token_required
def chat_room_screenshot_alert(room_id):
    """Tell the other participant a screenshot attempt was detected.

    Fired by the Android app (ScreenCaptureCallback, Android 14+) when the
    user tries to capture a protected chat. Ephemeral by design: an
    online peer gets an instant toast; nothing is stored. Alerts for
    rooms without protection on — or from non-participants — are dropped
    silently. Strictly rate-limited so the endpoint cannot be used to
    spam the peer with fake alerts.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit(
        "screenshot_alert", f"user_{my_id}", max_requests=6, window_seconds=60
    ):
        return success_response({}, "Alert rate limited")

    data = json_dict_body(request)
    kind = 'profile' if str(data.get('kind') or '') == 'profile' else 'chat'

    conn = get_db()
    try:
        cursor = conn.cursor()
        other_id, chat_enabled, profile_enabled = _room_screenshot_protection_peer(cursor, room_id, my_id)
        required = profile_enabled if kind == 'profile' else chat_enabled
        if other_id is None or not required:
            return success_response({}, "Ignored")
        cursor.execute(
            "SELECT name, username FROM chat_users WHERE id = ?", (my_id,)
        )
        me = cursor.fetchone()
        by_name = "The other person"
        if me:
            by_name = me['name'] or me['username'] or by_name
    finally:
        conn.close()

    try:
        broadcast_supabase_chat_event([(
            f"chat_user_{other_id}",
            "screenshot_taken",
            {"room_id": room_id, "kind": kind, "by": my_id, "by_name": by_name, "at": int(time.time())},
        )])
    except Exception as bcast_err:
        logger.debug("Screenshot alert broadcast dispatch failed for %s: %s", other_id, bcast_err)

    return success_response({}, "Alert sent")


@chat_bp.route('/rooms/<int:room_id>/call/offer', methods=['POST'])
@chat_token_required
def chat_call_offer(room_id):
    """Initiate a voice/video call. Stores an SDP offer so the callee can poll
    /call/state and retrieve it."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("call_offer", f"user_{my_id}", **_CALL_RATE_LIMIT):
        return error_response("Too many call attempts. Please try again later.", 429)

    data = json_dict_body(request)
    call_type = str(data.get('call_type') or 'voice')
    if call_type not in ('voice', 'video'):
        call_type = 'voice'
    # Keep the SDP byte-for-byte: stripping removed the trailing CRLF and
    # Chrome then rejected the whole description on the callee ("Failed to
    # parse SessionDescription ... Invalid SDP line"). Validate on a trimmed
    # copy instead, so old clients that still send a trimmed answer keep
    # working once the stored value is intact.
    offer_sdp = str(data.get('offer_sdp') or '')
    if not offer_sdp.strip():
        return error_response("Offer SDP is required", 400)
    if len(offer_sdp) > 65536:
        return error_response("Offer SDP is too large", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        other_id = _call_peer_ids(cursor, room_id, my_id)
        if other_id is None:
            return error_response("Access denied to this chat room", 403)
        if chat_block_exists(cursor, my_id, other_id):
            return error_response("You can't call this user.", 403)

        # ICE restart: the caller re-offers on the SAME live row after a
        # network drop (fresh ICE ufrag). This branch only replaces offer_sdp
        # and refreshes the heartbeat — state, answered_at and the candidate
        # list are untouched, so call timing/history and the normal offer
        # flow below are unaffected. The callee is woken with a call_offer
        # broadcast (its /call/state poll is the fallback) but NOT push-rung:
        # the call is already established on both phones.
        if data.get('restart') and data.get('call_id') is not None:
            cursor.execute(
                """SELECT id, state, caller_id FROM official_chat_calls
                   WHERE id = ? AND room_id = ?""",
                (str(data.get('call_id')), room_id),
            )
            live_call = cursor.fetchone()
            if not live_call or live_call['caller_id'] != my_id or live_call['state'] not in ('ringing', 'active'):
                return error_response("No live call to restart", 404)
            now_ts = int(time.time())
            cursor.execute(
                "UPDATE official_chat_calls SET offer_sdp = ?, last_seen = ? WHERE id = ?",
                (offer_sdp, now_ts, live_call['id']),
            )
            conn.commit()
            try:
                broadcast_supabase_chat_event([(
                    f"chat_user_{other_id}",
                    "call_offer",
                    {
                        "room_id": room_id,
                        "call_id": live_call['id'],
                        "offer_sdp": offer_sdp,
                        "restart": True,
                    },
                )])
            except Exception as bcast_err:
                logger.debug("Call restart broadcast failed for %s: %s", other_id, bcast_err)
            return success_response(
                {"call_id": live_call['id'], "call_type": call_type, "state": live_call['state'], "restart": True},
                "Call restart offered"
            )

        # Expire stale rows first: a 'ringing' row whose caller vanished
        # (closed the tab mid-ring) or an 'active' row abandoned long ago
        # would otherwise block every new offer for this room with 409 forever.
        now_ts = int(time.time())
        # One SELECT answers every question this route needs: is a call live in
        # this room, is that row stale, and is either participant already busy
        # in another room? The old room-only lookup let a callee who was
        # already talking in another chat receive a second ringing call (and a
        # push); answering it silently dropped the first call.
        cursor.execute(
            """SELECT id, room_id, caller_id, callee_id, state, answer_sdp, answered_at,
                      COALESCE(started_at, 0) AS started_at,
                      COALESCE(last_seen, started_at, 0) AS last_seen
               FROM official_chat_calls
               WHERE state IN ('ringing','active')
                 AND (room_id = ? OR caller_id IN (?, ?) OR callee_id IN (?, ?))
               ORDER BY id DESC""",
            (room_id, my_id, other_id, my_id, other_id)
        )
        rows = cursor.fetchall()
        live_rows = [row for row in rows if not _call_is_stale(row, now_ts)]
        if any(int(row['room_id']) == room_id for row in live_rows):
            return error_response("A call is already in progress in this room", 409)
        for row in live_rows:
            if my_id in (row['caller_id'], row['callee_id']):
                return error_response("You are already in another call", 409)
            return error_response("This person is on another call right now", 409)

        # Also block 1:1 calls when either participant is actively joined in a live group call.
        active_gc_rows = cursor.execute(
            """SELECT p.user_id
                 FROM official_chat_group_call_participants p
                 JOIN official_chat_group_calls gc ON gc.id = p.group_call_id
                WHERE gc.state = 'active'
                  AND p.state = 'joined'
                  AND p.user_id IN (?, ?)
                  AND COALESCE(p.last_seen, 0) >= ?
                LIMIT 2""",
            (my_id, other_id, now_ts - _GROUP_CALL_STALE_SECONDS),
        ).fetchall()
        active_gc_users = {int(r['user_id']) for r in active_gc_rows}
        if my_id in active_gc_users:
            return error_response("You are already in a group call", 409)
        if other_id in active_gc_users:
            return error_response("This person is on another call right now", 409)

        # Retire abandoned rows in this room so they stop appearing in state
        # polls (the insert below becomes the newest row either way).
        stale_in_room = [
            row for row in rows
            if int(row['room_id']) == room_id and _call_is_stale(row, now_ts)
        ]
        for row in stale_in_room:
            was_answered = bool(row['answered_at']) or bool(row['answer_sdp'])
            cursor.execute(
                "UPDATE official_chat_calls SET state = 'ended', ended_at = ?, end_reason = COALESCE(end_reason, ?) WHERE id = ?",
                (now_ts, 'completed' if was_answered else 'no_answer', row['id'])
            )
        if stale_in_room:
            conn.commit()

        now = int(time.time())
        cursor.execute(
            """INSERT INTO official_chat_calls
               (room_id, caller_id, callee_id, call_type, state, offer_sdp, candidates, started_at, last_seen)
               VALUES (?, ?, ?, ?, 'ringing', ?, '[]', ?, ?)""",
            (room_id, my_id, other_id, call_type, offer_sdp, now, now)
        )
        call_id = cursor.lastrowid
        # The caller's display name is already in the verified token payload, so
        # this no longer needs its own SELECT (one less Turso round-trip before
        # the callee can be woken).
        chat_user = request.chat_user or {}
        caller_name = str(
            chat_user.get('name') or chat_user.get('username') or ''
        ).strip()
        conn.commit()

        # Ring the callee right away when the app is open. The client watcher
        # polls /calls/incoming every 2s; this hint wakes that poll immediately,
        # so ringing no longer waits out the poll interval. It is only a wake-up
        # signal — the client re-reads the call row, so the payload cannot fake
        # a call. Dispatched on a background thread like the push below.
        try:
            broadcast_supabase_chat_event([(
                f"chat_user_{other_id}",
                "incoming_call",
                {
                    "room_id": room_id,
                    "call_id": call_id,
                    "call_type": call_type,
                    "caller_id": my_id,
                    "caller_name": caller_name,
                },
            )])
        except Exception as bcast_err:
            logger.debug("Call broadcast dispatch failed for %s: %s", other_id, bcast_err)

        # Wake the callee's phone even when the app is backgrounded or killed.
        # Best-effort and off the request thread: a push failure must never
        # fail or delay the call offer itself.
        try:
            from notifications.notification_service import send_chat_call_push

            submit_push_task(
                send_chat_call_push,
                priority='urgent',
                chat_user_id=other_id,
                call_id=call_id,
                room_id=room_id,
                call_type=call_type,
                caller_name=caller_name or 'Someone',
                caller_id=my_id,
            )
        except Exception as push_err:
            logger.warning("Call push dispatch failed for %s: %s", other_id, push_err)

        return success_response(
            {"call_id": call_id, "call_type": call_type, "state": "ringing"},
            "Call offered"
        )
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/call/answer', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_call_answer(room_id):
    """Callee answers with an SDP answer, moving the call to 'active'."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    # Unstripped for the same reason as the offer: the trailing CRLF is part of
    # a parseable SDP for Chrome.
    answer_sdp = str(data.get('answer_sdp') or '')
    if not answer_sdp.strip():
        return error_response("Answer SDP is required", 400)
    if len(answer_sdp) > 65536:
        return error_response("Answer SDP is too large", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # ICE restart answer: the callee re-answers the caller's restart offer
        # on the same ACTIVE row. Only answer_sdp + heartbeat change;
        # answered_at (talk-time accounting) and state stay as they are. The
        # caller is woken with the usual call_answered broadcast (now flagged
        # restart) so it applies the new answer immediately.
        if data.get('restart'):
            cursor.execute(
                """SELECT c.id, c.caller_id, c.callee_id, c.state
                   FROM official_chat_calls c
                   JOIN official_chat_rooms r ON r.id = c.room_id
                   WHERE c.room_id = ? AND c.state = 'active'
                     AND r.room_type = 'direct'
                     AND (r.user_id = ? OR r.user_two_id = ?)
                   AND c.id = COALESCE(?, c.id)
                   ORDER BY c.id DESC LIMIT 1""",
                (room_id, my_id, my_id, str(data.get('call_id')) if data.get('call_id') is not None else None),
            )
            active_call = cursor.fetchone()
            if not active_call:
                return error_response("No active call to restart", 404)
            if active_call['caller_id'] == my_id:
                return error_response("You cannot answer your own call", 403)
            if chat_block_exists(cursor, my_id, active_call['caller_id']):
                return error_response("You can't answer a call from this user.", 403)
            cursor.execute(
                "UPDATE official_chat_calls SET answer_sdp = ?, last_seen = ? WHERE id = ? AND state = 'active'",
                (answer_sdp, int(time.time()), active_call['id']),
            )
            conn.commit()
            try:
                broadcast_supabase_chat_event([(
                    f"chat_user_{active_call['caller_id']}",
                    "call_answered",
                    {
                        "room_id": room_id,
                        "call_id": active_call['id'],
                        "answer_sdp": answer_sdp,
                        "restart": True,
                    },
                )])
            except Exception as bcast_err:
                logger.debug("Call restart answer broadcast failed for %s: %s", active_call['caller_id'], bcast_err)
            return success_response(
                {"state": "active", "call_id": active_call['id'], "restart": True},
                "Call restart answered"
            )

        # Membership check and the ringing row in ONE statement: this used to be
        # two Turso round-trips (1-2.5s each) in front of the answer, which is
        # exactly the wait the callee feels as "Connecting…".
        call_id = data.get('call_id')
        cursor.execute(
            """SELECT c.id, c.caller_id, c.state
               FROM official_chat_calls c
               JOIN official_chat_rooms r ON r.id = c.room_id
               WHERE c.room_id = ? AND c.state = 'ringing'
                 AND r.room_type = 'direct'
                 AND (r.user_id = ? OR r.user_two_id = ?)
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_users WHERE role = 'team_system' AND id IN (r.user_id, r.user_two_id)
                 )
               AND c.id = COALESCE(?, c.id)
               ORDER BY c.id DESC LIMIT 1""",
            (room_id, my_id, my_id, str(call_id) if call_id is not None else None)
        )
        call = cursor.fetchone()
        if not call:
            return error_response("No ringing call to answer", 404)
        if call['caller_id'] == my_id:
            return error_response("You cannot answer your own call", 403)
        if chat_block_exists(cursor, my_id, call['caller_id']):
            return error_response("You can't answer a call from this user.", 403)

        # The UPDATE is idempotent (keyed by the call id), so a Turso stream
        # that rolls its idle transaction back at commit time is retried once on
        # a fresh connection instead of leaving the callee on "Connecting…".
        for attempt in (0, 1):
            try:
                answered_at = int(time.time())
                updated = cursor.execute(
                    "UPDATE official_chat_calls SET state = 'active', answer_sdp = ?, callee_id = ?, last_seen = ?, answered_at = ? WHERE id = ? AND state = 'ringing' RETURNING id",
                    (answer_sdp, my_id, answered_at, answered_at, call['id'])
                ).fetchall()
                if not updated:
                    # A lost commit response may have already applied this same answer.
                    cursor.execute("SELECT state, answer_sdp FROM official_chat_calls WHERE id = ?", (call['id'],))
                    current = cursor.fetchone()
                    if not current or current['state'] != 'active' or current['answer_sdp'] != answer_sdp:
                        return error_response("Call is no longer ringing", 409)
                conn.commit()
                break
            except Exception as answer_err:
                if attempt or not is_transient_db_error(answer_err):
                    raise
                logger.warning("Call answer commit hit a transient DB error, retrying: %s", answer_err)
                try:
                    conn.close()
                except Exception:
                    pass
                reset_request_db()
                conn = get_db()
                cursor = conn.cursor()

        # Hand the caller the answer the moment it exists. Waiting for its
        # /call/state poll meant the caller learned of the answer only on the
        # next tick — and a tick can sit behind a multi-second DB write — so its
        # ICE never started and the call stayed on "Connecting…". The stored row
        # above remains the fallback for a caller that misses this.
        try:
            broadcast_supabase_chat_event([(
                f"chat_user_{call['caller_id']}",
                "call_answered",
                {
                    "room_id": room_id,
                    "call_id": call['id'],
                    "answer_sdp": answer_sdp,
                },
            )])
        except Exception as bcast_err:
            logger.debug("Call answer broadcast failed for %s: %s", call['caller_id'], bcast_err)

        return success_response({"state": "active", "call_id": call['id']}, "Call answered")
    finally:
        conn.close()


# Bound stored ICE candidates per call so long mobile calls with network
# handovers and restarts cannot balloon /call/state responses indefinitely.
_MAX_STORED_CALL_CANDIDATES = 200


@chat_bp.route('/rooms/<int:room_id>/call/ice-candidate', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_call_ice_candidate(room_id):
    """Exchange one or more ICE candidates (appended to the call's list).

    Accepts ``candidate`` (legacy single value) or a batched ``candidates``
    array. One round-trip matters here: a phone emits a candidate every few
    hundred milliseconds, and the old per-candidate path was an access check +
    SELECT + read-modify-write UPDATE + COMMIT on a remote database. Two phones
    spent tens of seconds exchanging candidates while the UI already said
    "active", so the call stayed silent. The append is now a single UPDATE that
    matches the call and appends via json_insert.
    """
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    raw = data.get('candidates')
    if raw is None:
        raw = [data.get('candidate')]
    elif isinstance(raw, str):
        raw = [raw]
    if not isinstance(raw, list):
        raw = []
    cands = [str(c).strip() for c in raw if c and str(c).strip()][:50]
    if not cands:
        return error_response("Candidate is required", 400)
    if any(len(c) > 2048 for c in cands):
        return error_response("ICE candidate is too large", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        # Resolve the live call BEFORE broadcasting: candidates must never
        # reach the peer for a call that already ended (its next call would
        # apply them), and the sender must not get a 404 after the peer has
        # already received them. This one indexed lookup replaces both the old
        # room lookup and the subquery inside the UPDATE, so the request still
        # costs one SELECT plus one UPDATE.
        call_id = data.get('call_id')
        cursor.execute(
            """SELECT c.id AS call_id,
                      CASE WHEN c.caller_id = ? THEN c.callee_id ELSE c.caller_id END AS peer_id
               FROM official_chat_calls c
               JOIN official_chat_rooms r ON r.id = c.room_id
               WHERE c.room_id = ? AND c.state IN ('ringing','active')
                 AND r.room_type = 'direct'
                 AND (r.user_id = ? OR r.user_two_id = ?)
                 AND NOT EXISTS (
                     SELECT 1 FROM chat_users WHERE role = 'team_system' AND id IN (r.user_id, r.user_two_id)
                 )
               AND c.id = COALESCE(?, c.id)
               ORDER BY c.id DESC LIMIT 1""",
            (my_id, room_id, my_id, my_id, str(call_id) if call_id is not None else None)
        )
        live_call = cursor.fetchone()
        if not live_call:
            return error_response("No active call to exchange candidates with", 404)
        call_id = live_call['call_id']
        peer_id = live_call['peer_id']

        # Broadcast before the write: the append has taken 1-10s, and the peer
        # needs these to start its ICE checks. call_id lets the client ignore a
        # candidate that belongs to an older call.
        if peer_id is not None:
            try:
                broadcast_supabase_chat_event([(
                    f"chat_user_{peer_id}",
                    "call_ice",
                    {"room_id": room_id, "call_id": call_id, "candidates": cands},
                )])
            except Exception as bcast_err:
                logger.debug("ICE broadcast failed for %s: %s", peer_id, bcast_err)

        # Atomically merge candidates under BEGIN IMMEDIATE so concurrent
        # caller/callee trickle ICE writes cannot overwrite each other.
        try:
            cursor.execute("BEGIN IMMEDIATE")
        except Exception:
            pass
        cursor.execute(
            "SELECT candidates FROM official_chat_calls WHERE id = ?",
            (call_id,)
        )
        existing_row = cursor.fetchone()
        existing_cands = _parse_candidates(existing_row['candidates']) if existing_row else []
        seen_cands = set(existing_cands)
        merged_cands = list(existing_cands)
        for cand in cands:
            if cand not in seen_cands:
                seen_cands.add(cand)
                merged_cands.append(cand)
        if len(merged_cands) > _MAX_STORED_CALL_CANDIDATES:
            merged_cands = merged_cands[-_MAX_STORED_CALL_CANDIDATES:]
        if len(merged_cands) != len(existing_cands) or len(existing_cands) >= _MAX_STORED_CALL_CANDIDATES:
            cursor.execute(
                "UPDATE official_chat_calls SET candidates = ?, last_seen = ? WHERE id = ?",
                (json.dumps(merged_cands), int(time.time()), call_id)
            )
        else:
            cursor.execute(
                "UPDATE official_chat_calls SET last_seen = ? WHERE id = ?",
                (int(time.time()), call_id)
            )
        conn.commit()
        return success_response(None, "Candidate stored")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/call/end', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_call_end(room_id):
    """End/hangup a call. Marks the call row 'ended'."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    requested_call_id = data.get('call_id')
    conn = get_db()
    try:
        cursor = conn.cursor()
        peer_id = _call_peer_ids(cursor, room_id, my_id)
        if peer_id is None:
            # Same membership check as every other call endpoint — without it
            # any authenticated user could end the call of any room by id.
            return error_response("Access denied to this chat room", 403)
        cursor.execute(
            """SELECT id, state
               FROM official_chat_calls WHERE room_id = ? AND state IN ('ringing','active')
               AND id = COALESCE(?, id) ORDER BY id DESC LIMIT 1""",
            (room_id, str(requested_call_id) if requested_call_id is not None else None)
        )
        call = cursor.fetchone()
        if call:
            call_id = call['id']
            was_ringing = call['state'] == 'ringing'
            ended_at = int(time.time())
            # Idempotent hangup: a rolled-back idle transaction at commit time
            # used to surface as a 500 and leave the row ringing/active, which
            # then blocked the room's next call.
            for attempt in (0, 1):
                try:
                    # The peer can answer or hang up after the lookup above.
                    updated = cursor.execute(
                        """UPDATE official_chat_calls SET state = 'ended', ended_at = ?, ended_by = ?,
                                  end_reason = CASE
                                    WHEN state = 'active' OR answered_at OR LENGTH(answer_sdp) > 0 THEN 'completed'
                                    WHEN caller_id = ? THEN 'cancelled' ELSE 'declined' END
                           WHERE id = ? AND state IN ('ringing','active') RETURNING id""",
                        (ended_at, my_id, my_id, call_id)
                    ).fetchall()
                    conn.commit()
                    if not updated and not attempt:
                        return success_response(None, "Call ended")
                    break
                except Exception as end_err:
                    if attempt or not is_transient_db_error(end_err):
                        raise
                    logger.warning("Call end commit hit a transient DB error, retrying: %s", end_err)
                    try:
                        conn.close()
                    except Exception:
                        pass
                    reset_request_db()
                    conn = get_db()
                    cursor = conn.cursor()

            try:
                broadcast_supabase_chat_event([(
                    f"chat_user_{peer_id}",
                    "call_ended",
                    {"room_id": room_id, "call_id": call_id},
                )])
            except Exception as bcast_err:
                logger.debug("Call end broadcast failed for %s: %s", peer_id, bcast_err)

            if was_ringing:
                try:
                    from notifications.notification_service import send_chat_call_ended_push

                    submit_push_task(
                        send_chat_call_ended_push,
                        peer_id,
                        call_id,
                        room_id,
                        priority='urgent',
                    )
                except Exception as push_err:
                    logger.debug("Call end push skipped for %s: %s", peer_id, push_err)
        return success_response(None, "Call ended")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/call/rejoin', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_call_rejoin(room_id):
    """Signal that a participant reopened the app during a live call.

    The surviving peer (the original caller) re-offers on the same row so the
    rejoining device gets a fresh ICE negotiation. Only the other participant
    is notified; the call row, its state, timing and history are untouched.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("call_rejoin", f"user_{my_id}", **_CALL_RATE_LIMIT):
        return error_response("Too many call attempts. Please try again later.", 429)
    data = json_dict_body(request)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT c.id, c.caller_id, c.callee_id
               FROM official_chat_calls c
               JOIN official_chat_rooms r ON r.id = c.room_id
               WHERE c.room_id = ? AND c.state = 'active'
                 AND r.room_type = 'direct'
                 AND (r.user_id = ? OR r.user_two_id = ?)
                 AND c.id = COALESCE(?, c.id)
               ORDER BY c.id DESC LIMIT 1""",
            (room_id, my_id, my_id, str(data.get('call_id')) if data.get('call_id') is not None else None),
        )
        call = cursor.fetchone()
        if not call:
            return error_response("No active call to rejoin", 404)
        other_id = call['callee_id'] if call['caller_id'] == my_id else call['caller_id']
        cursor.execute(
            "UPDATE official_chat_calls SET last_seen = ? WHERE id = ?",
            (int(time.time()), call['id']),
        )
        conn.commit()
        try:
            broadcast_supabase_chat_event([(
                f"chat_user_{other_id}",
                "call_rejoin",
                {"room_id": room_id, "call_id": call['id'], "from_user_id": my_id},
            )])
        except Exception as bcast_err:
            logger.debug("Call rejoin broadcast failed for %s: %s", other_id, bcast_err)
        return success_response({"call_id": call['id'], "state": "active"}, "Call rejoin requested")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/call/state', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_call_state(room_id):
    """Current call state for a room (polled by the callee / both peers)."""
    my_id = request.chat_user['user_id']
    if not _check_memory_rate_limit("call_state", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many call checks. Please slow down.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        # One statement for the participant check and the call row: this runs
        # every 1.5s from both phones, and an extra access query cost another
        # full remote round-trip on every poll (which delayed the answer and
        # candidate delivery the call depends on).
        call_state_sql = """SELECT c.id, c.caller_id, c.callee_id, c.call_type, c.state,
                                  c.offer_sdp, c.answer_sdp, c.candidates,
                                  c.started_at, c.answered_at, c.ended_at,
                                  c.ended_by, c.end_reason, c.last_seen
                           FROM official_chat_calls c
                           JOIN official_chat_rooms r ON r.id = c.room_id
                           WHERE c.room_id = ? AND r.room_type = 'direct'
                             AND (r.user_id = ? OR r.user_two_id = ?)
                             AND NOT EXISTS (
                                 SELECT 1 FROM chat_users WHERE role = 'team_system' AND id IN (r.user_id, r.user_two_id)
                             )
                           AND c.id = COALESCE(?, c.id)
                           ORDER BY c.id DESC LIMIT 1"""
        requested_call_id = request.args.get("call_id") or None
        cursor.execute(call_state_sql, (room_id, my_id, my_id, requested_call_id))
        call = cursor.fetchone()
        if not call:
            return success_response({"state": "idle"}, "No call")

        # Auto-expire abandoned ringing calls (e.g. the caller closed the tab
        # and nobody answered): a stale 'ringing' row would otherwise block
        # every new offer for this room with 409 forever.
        # Heartbeat: a live call polls this endpoint every 1.5s, so refreshing
        # last_seen every 30s is enough to tell a running call from an
        # abandoned one without paying a DB write on every poll.
        if call['state'] in ('ringing', 'active'):
            now_ts = int(time.time())
            last_seen = call['last_seen'] if 'last_seen' in call.keys() else None
            if last_seen is None or now_ts - int(last_seen) >= 30:
                try:
                    cursor.execute(
                        "UPDATE official_chat_calls SET last_seen = ? WHERE id = ?",
                        (now_ts, call['id'])
                    )
                    conn.commit()
                except Exception as hb_err:
                    logger.warning("Call heartbeat update failed: %s", hb_err)

        if call['state'] == 'ringing' and call['started_at'] and (int(time.time()) - int(call['started_at'])) > 90:
            try:
                cursor.execute(
                    "UPDATE official_chat_calls SET state = 'ended', ended_at = ?, end_reason = COALESCE(end_reason, 'no_answer') WHERE id = ? AND state = 'ringing'",
                    (int(time.time()), call['id'])
                )
                conn.commit()
            except Exception as expiry_err:
                if not is_transient_db_error(expiry_err):
                    raise
                # The row is past the 90s ring window either way. Reporting
                # 'idle' stops both peers instead of 500ing the poll; the next
                # offer/state call retires the row.
                logger.warning("Call expiry update failed, reporting idle: %s", expiry_err)
                return success_response({"state": "idle"}, "Call expired")
            requested_call_id = request.args.get("call_id") or None
            cursor.execute(call_state_sql, (room_id, my_id, my_id, requested_call_id))
            call = cursor.fetchone()
            if not call:
                return success_response({"state": "idle"}, "No call")

        return success_response({
            "call_id": call['id'],
            "caller_id": call['caller_id'],
            "callee_id": call['callee_id'],
            "call_type": call['call_type'],
            "state": call['state'],
            "offer_sdp": call['offer_sdp'],
            "answer_sdp": call['answer_sdp'],
            "candidates": _parse_candidates(call['candidates']),
            "started_at": call['started_at'],
            "answered_at": call['answered_at'] if 'answered_at' in call.keys() else None,
            "ended_at": call['ended_at'],
            "ended_by": call['ended_by'] if 'ended_by' in call.keys() else None,
            "end_reason": call['end_reason'] if 'end_reason' in call.keys() else None,
        }, "Call state")
    finally:
        conn.close()


# ── Live location sharing ───────────────────────────────────────────────────
# Additive, WhatsApp-style. The anchor bubble is an ordinary E2EE message
# (message_type='live_location'; the JSON payload rides the encrypted text —
# see sendRoomMessage on the client). This section only relays the moving
# coordinates for the live window. One live session per user per room; every
# read/write is gated by the same room-access check the message routes use,
# so coordinates are only ever visible to room participants.
_LIVE_LOCATION_DURATIONS_MIN = (15, 60, 480)  # WhatsApp-style 15m / 1h / 8h


def _live_location_coords(data):
    """(lat, lng, accuracy|None) from a request body, or None when invalid."""
    try:
        lat = float(data.get('lat'))
        lng = float(data.get('lng'))
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lng <= 180):
        return None
    raw_accuracy = data.get('accuracy')
    if raw_accuracy is None:
        return lat, lng, None
    try:
        accuracy = float(raw_accuracy)
    except (TypeError, ValueError):
        return None
    if not (0 <= accuracy <= 100000):
        return None
    return lat, lng, accuracy


def _live_location_payload(row, now_ts):
    if row['ended_at']:
        state = 'ended'
    elif now_ts >= row['expires_at']:
        state = 'expired'
    else:
        state = 'live'
    return {
        'session_id': row['session_id'],
        'state': state,
        'user_id': row['user_id'],
        'lat': row['lat'],
        'lng': row['lng'],
        'accuracy': row['accuracy'],
        'started_at': row['started_at'],
        'updated_at': row['updated_at'],
        'expires_at': row['expires_at'],
        'ended_at': row['ended_at'],
    }


def _live_location_room(cursor, room_id, my_id):
    """(room, error_response) — exactly one of the pair is not None."""
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not room:
        return None, error_response("Chat room not found", 404)
    if not allowed:
        return None, error_response("Access denied to this chat room", 403)
    return room, None


def _live_location_session_id(data):
    session_id = str(data.get('session_id') or '').strip()
    if not (8 <= len(session_id) <= 80) or not re.fullmatch(r'[A-Za-z0-9_-]+', session_id):
        return None
    return session_id


@chat_bp.route('/rooms/<int:room_id>/live-location/start', methods=['POST'])
@chat_token_required
def chat_live_location_start(room_id):
    """Begin a live-location session. Idempotent for a retried start with the
    same session_id (the anchor bubble it belongs to already exists)."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("live_location_start", f"user_{my_id}", max_requests=10, window_seconds=60):
        return error_response("Too many live location attempts. Please try again later.", 429)
    data = json_dict_body(request)
    session_id = _live_location_session_id(data)
    if not session_id:
        return error_response("Invalid session_id", 400)
    try:
        duration_min = int(data.get('duration_min') or 0)
    except (TypeError, ValueError):
        return error_response("Invalid duration", 400)
    if duration_min not in _LIVE_LOCATION_DURATIONS_MIN:
        return error_response("Duration must be 15, 60 or 480 minutes", 400)
    coords = _live_location_coords(data)
    if not coords:
        return error_response("Invalid coordinates", 400)
    lat, lng, accuracy = coords

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _live_location_room(cursor, room_id, my_id)
        if err:
            return err
        if (room.get('room_type') or 'direct') == 'group':
            if room.get('only_admins_post') and not _group_member_is_admin(cursor, room_id, my_id):
                return error_response("Only group admins can share live location in this group", 403)
        elif room.get('user_two_id') is not None:
            peer_id = room['user_two_id'] if int(room['user_id']) == my_id else room['user_id']
            if chat_block_exists(cursor, my_id, peer_id):
                return error_response("You cannot share live location with this user", 403)
        now_ts = int(time.time())
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        existing = cursor.fetchone()
        if existing:
            if existing['user_id'] != my_id or int(existing['room_id']) != room_id:
                return error_response("This live location session already exists", 409)
            cursor.execute(
                "UPDATE official_chat_live_locations SET lat = ?, lng = ?, accuracy = ?, updated_at = ? WHERE session_id = ?",
                (lat, lng, accuracy, now_ts, session_id),
            )
            conn.commit()
            cursor.execute(
                "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
                (session_id,),
            )
            return success_response(_live_location_payload(cursor.fetchone(), now_ts), "Live location started")
        # One live session per user per room: supersede any previous one.
        cursor.execute(
            "UPDATE official_chat_live_locations SET ended_at = ? WHERE room_id = ? AND user_id = ? AND ended_at IS NULL AND expires_at > ?",
            (now_ts, room_id, my_id, now_ts),
        )
        cursor.execute(
            """INSERT INTO official_chat_live_locations
               (session_id, room_id, user_id, lat, lng, accuracy, started_at, updated_at, expires_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)""",
            (session_id, room_id, my_id, lat, lng, accuracy, now_ts, now_ts, now_ts + duration_min * 60),
        )
        conn.commit()
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        return success_response(_live_location_payload(cursor.fetchone(), now_ts), "Live location started")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/live-location/update', methods=['POST'])
@chat_token_required
def chat_live_location_update(room_id):
    """Publish the sharer's newest fix. Owner-only; 409 once ended/expired so
    a stale sender timer stops instead of resurrecting the session."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("live_location_update", f"user_{my_id}", max_requests=30, window_seconds=60):
        return error_response("Too many location updates. Please try again later.", 429)
    data = json_dict_body(request)
    session_id = _live_location_session_id(data)
    if not session_id:
        return error_response("Invalid session_id", 400)
    coords = _live_location_coords(data)
    if not coords:
        return error_response("Invalid coordinates", 400)
    lat, lng, accuracy = coords

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _live_location_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        row = cursor.fetchone()
        if not row or int(row['room_id']) != room_id:
            return error_response("Live location session not found", 404)
        if row['user_id'] != my_id:
            return error_response("Only the sharer can update this live location", 403)
        now_ts = int(time.time())
        if row['ended_at']:
            return error_response("Live location has ended", 409)
        if now_ts >= row['expires_at']:
            return error_response("Live location has expired", 409)
        cursor.execute(
            "UPDATE official_chat_live_locations SET lat = ?, lng = ?, accuracy = ?, updated_at = ? WHERE session_id = ?",
            (lat, lng, accuracy, now_ts, session_id),
        )
        conn.commit()
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        return success_response(_live_location_payload(cursor.fetchone(), now_ts), "Live location updated")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/live-location/stop', methods=['POST'])
@chat_token_required
def chat_live_location_stop(room_id):
    """End a live session (owner-only). Idempotent: stopping an already-ended
    session succeeds so a lost first response never strands the sharer."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("live_location_stop", f"user_{my_id}", max_requests=10, window_seconds=60):
        return error_response("Too many live location attempts. Please try again later.", 429)
    data = json_dict_body(request)
    session_id = _live_location_session_id(data)
    if not session_id:
        return error_response("Invalid session_id", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _live_location_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        row = cursor.fetchone()
        if not row or int(row['room_id']) != room_id:
            return error_response("Live location session not found", 404)
        if row['user_id'] != my_id:
            return error_response("Only the sharer can stop this live location", 403)
        now_ts = int(time.time())
        if not row['ended_at']:
            cursor.execute(
                "UPDATE official_chat_live_locations SET ended_at = ? WHERE session_id = ?",
                (now_ts, session_id),
            )
            conn.commit()
            cursor.execute(
                "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
                (session_id,),
            )
            row = cursor.fetchone()
        return success_response(_live_location_payload(row, now_ts), "Live location stopped")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/live-location/state', methods=['GET'])
@chat_token_required
def chat_live_location_state(room_id):
    """Current state of one session, for room participants only. The bubble
    polls this while live; an unknown/foreign session reads as not_found
    (never leaking whether the id exists in another room)."""
    my_id = request.chat_user['user_id']
    session_id = str(request.args.get('session_id') or '').strip()

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _live_location_room(cursor, room_id, my_id)
        if err:
            return err
        if not _live_location_session_id({'session_id': session_id}):
            return success_response({'session_id': session_id, 'state': 'not_found'}, "Live location state")
        cursor.execute(
            "SELECT * FROM official_chat_live_locations WHERE session_id = ?",
            (session_id,),
        )
        row = cursor.fetchone()
        if not row or int(row['room_id']) != room_id:
            return success_response({'session_id': session_id, 'state': 'not_found'}, "Live location state")
        return success_response(
            _live_location_payload(row, int(time.time())),
            "Live location state",
        )
    finally:
        conn.close()


# ── View-once media ─────────────────────────────────────────────────────────
@chat_bp.route('/rooms/<int:room_id>/messages/<int:message_id>/view-once-consume', methods=['POST'])
@chat_token_required
def chat_view_once_consume(room_id, message_id):
    """Burn a view-once photo/video after a recipient finishes viewing it.

    Mirrors delete-for-everyone's media cleanup: the message row keeps its
    caption and becomes a "viewed" placeholder, media_url is blanked (which
    also drops any saves via trigger), and the underlying upload file is
    removed once no other message references it. Idempotent — a second
    consume (double-close, retry) succeeds silently. The sender cannot
    consume their own media through this route.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("view_once_consume", f"user_{my_id}", max_requests=30, window_seconds=60):
        return error_response("Too many requests. Please try again later.", 429)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _live_location_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute(
            """SELECT id, user_id, media_url, message_type, deleted,
                      view_once, view_once_consumed_at
               FROM official_chat_messages WHERE id = ? AND room_id = ?""",
            (message_id, room_id),
        )
        msg = cursor.fetchone()
        if not msg or msg['deleted']:
            return error_response("Message not found", 404)
        if not msg['view_once']:
            return error_response("Not a view-once message", 400)
        if msg['user_id'] == my_id:
            return error_response("Only the recipient can consume this media", 403)
        if msg['view_once_consumed_at']:
            return success_response(
                {'consumed': True, 'message_id': message_id, 'already_consumed': True},
                "Already viewed",
            )
        old_filename = _extract_chat_upload_filename(msg['media_url'])
        now_ts = int(time.time())
        cursor.execute(
            """UPDATE official_chat_messages
               SET view_once_consumed_at = ?, media_url = NULL, updated_at = ?
               WHERE id = ? AND view_once_consumed_at IS NULL""",
            (now_ts, now_ts, message_id),
        )
        if not cursor.rowcount:
            # Lost a concurrent consume race: already burned, same outcome.
            conn.commit()
            return success_response(
                {'consumed': True, 'message_id': message_id, 'already_consumed': True},
                "Already viewed",
            )
        cursor.execute(
            "SELECT MAX(id) AS max_id FROM official_chat_messages WHERE room_id = ?",
            (room_id,),
        )
        latest = cursor.fetchone()
        if latest and latest['max_id'] == message_id:
            viewed_label = 'Video (viewed once)' if msg['message_type'] == 'video' else 'Photo (viewed once)'
            cursor.execute(
                "UPDATE official_chat_rooms SET last_message = ? WHERE id = ?",
                (viewed_label, room_id),
            )
        if old_filename:
            upload_folder = current_app.config.get(
                'UPLOAD_FOLDER', os.path.join(os.path.dirname(__file__), 'static', 'uploads')
            )
            _delete_unreferenced_chat_media_files(cursor, [old_filename], upload_folder)
        conn.commit()
        _notify_room_event(room_id)
        try:
            broadcast_supabase_chat_event([
                (f'chat_room_{room_id}', 'view_once_consumed', {'room_id': room_id, 'message_id': message_id}),
                (f"chat_user_{msg['user_id']}", 'view_once_consumed', {'room_id': room_id, 'message_id': message_id}),
            ])
        except Exception as bcast_err:
            logger.debug("View-once broadcast failed for room %s: %s", room_id, bcast_err)
        return success_response({'consumed': True, 'message_id': message_id}, "Media consumed")
    finally:
        conn.close()


# ── Direct-chat (1:1) polls ─────────────────────────────────────────────────
# Parallel to group polls (official_chat_group_tools, untouched): direct
# rooms have no member rows to carry votes, so votes live in their own
# table. The payload is the same encrypted-JSON shape as group polls,
# encrypted with the room's message encryption (v2 ECDH for direct rooms).
_DIRECT_POLL_PAYLOAD_RE = re.compile(r'enc:(?:v1:aad|v2:aad):[0-9a-f]{24}:(?:[0-9a-f]{2}){17,4096}')
_DIRECT_POLL_HOURS = (1, 24, 168, 720)


def _direct_poll_room(cursor, room_id, my_id):
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not room:
        return None, error_response("Chat room not found", 404)
    if not allowed or room.get('room_type') != 'direct':
        return None, error_response("Direct chat not found", 404)
    if room.get('user_two_id') is not None:
        peer_id = room['user_two_id'] if int(room['user_id']) == my_id else room['user_id']
        if chat_block_exists(cursor, my_id, peer_id):
            return None, error_response("You cannot use polls with this user", 403)
    return room, None


def _direct_poll_payload(cursor, row, my_id, now_ts):
    cursor.execute(
        """SELECT choice, COUNT(*) AS votes, MAX(user_id = ?) AS mine
           FROM official_chat_direct_poll_votes
           WHERE poll_row_id = ? AND choice IS NOT NULL GROUP BY choice""",
        (my_id, row['id']),
    )
    counts = [0] * int(row['size'])
    mine = None
    for item in cursor.fetchall():
        counts[item['choice']] = item['votes']
        if item['mine']:
            mine = item['choice']
    return {
        'id': row['poll_id'],
        'creator_id': row['creator_id'],
        'payload': row['payload'],
        'until': row['poll_until'],
        'closed': row['poll_until'] <= now_ts,
        'counts': counts,
        'mine': mine,
        'size': int(row['size']),
    }


def _direct_poll_broadcast(room_id):
    try:
        broadcast_supabase_chat_event([
            (f'chat_room_{room_id}', 'direct_poll_updated', {'room_id': room_id}),
        ])
    except Exception as bcast_err:
        logger.debug("Direct poll broadcast failed for room %s: %s", room_id, bcast_err)


@chat_bp.route('/rooms/<int:room_id>/poll/start', methods=['POST'])
@chat_token_required
def chat_direct_poll_start(room_id):
    """Start the room's one current poll. Replacing a closed/expired poll
    wipes its votes (same semantics as group polls)."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("direct_poll_start", f"user_{my_id}", max_requests=10, window_seconds=60):
        return error_response("Too many poll attempts. Please try again later.", 429)
    data = json_dict_body(request)
    size = data.get('size')
    payload = data.get('payload')
    hours = data.get('hours')
    if type(size) is not int or not 2 <= size <= 8:
        return error_response("Choose between 2 and 8 answers", 400)
    if type(hours) is not int or hours not in _DIRECT_POLL_HOURS:
        return error_response("Choose a valid duration", 400)
    if not isinstance(payload, str) or not _DIRECT_POLL_PAYLOAD_RE.fullmatch(payload):
        return error_response("Invalid encrypted poll", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        room, err = _direct_poll_room(cursor, room_id, my_id)
        if err:
            conn.rollback()
            return err
        now_ts = int(time.time())
        cursor.execute(
            """INSERT INTO official_chat_direct_polls
               (room_id, poll_id, creator_id, payload, size, poll_until, created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(room_id) DO UPDATE SET
               poll_id = excluded.poll_id, creator_id = excluded.creator_id,
               payload = excluded.payload, size = excluded.size,
               poll_until = excluded.poll_until, created_at = excluded.created_at
               WHERE poll_until <= ?""",
            (room_id, secrets.token_hex(12), my_id, payload, size, now_ts + hours * 3600, now_ts, now_ts),
        )
        if not cursor.rowcount:
            conn.rollback()
            return error_response("A poll is already open", 409)
        cursor.execute(
            """DELETE FROM official_chat_direct_poll_votes
               WHERE poll_row_id = (SELECT id FROM official_chat_direct_polls WHERE room_id = ?)""",
            (room_id,),
        )
        conn.commit()
        _direct_poll_broadcast(room_id)
        return success_response({'room_id': room_id}, "Poll started")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/poll/vote', methods=['POST'])
@chat_token_required
def chat_direct_poll_vote(room_id):
    """Cast/change/withdraw (choice=None) a vote on the current poll."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("direct_poll_vote", f"user_{my_id}", max_requests=60, window_seconds=60):
        return error_response("Too many poll updates. Please try again later.", 429)
    data = json_dict_body(request)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        room, err = _direct_poll_room(cursor, room_id, my_id)
        if err:
            conn.rollback()
            return err
        cursor.execute(
            "SELECT * FROM official_chat_direct_polls WHERE room_id = ?",
            (room_id,),
        )
        poll = cursor.fetchone()
        now_ts = int(time.time())
        if not poll or poll['poll_id'] != str(data.get('poll_id') or '') or poll['poll_until'] <= now_ts:
            conn.rollback()
            return error_response("This poll has ended or changed", 409)
        choice = data.get('choice', -1)
        if choice is not None and (type(choice) is not int or not 0 <= choice < poll['size']):
            conn.rollback()
            return error_response("Choose a valid option", 400)
        cursor.execute(
            """INSERT INTO official_chat_direct_poll_votes (poll_row_id, user_id, choice, updated_at)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(poll_row_id, user_id) DO UPDATE SET
               choice = excluded.choice, updated_at = excluded.updated_at""",
            (poll['id'], my_id, choice, now_ts),
        )
        conn.commit()
        _direct_poll_broadcast(room_id)
        return success_response({'room_id': room_id}, "Vote recorded")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/poll/close', methods=['POST'])
@chat_token_required
def chat_direct_poll_close(room_id):
    """End voting on the current poll (author only, mirroring group polls)."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("direct_poll_close", f"user_{my_id}", max_requests=10, window_seconds=60):
        return error_response("Too many poll attempts. Please try again later.", 429)
    data = json_dict_body(request)

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("BEGIN IMMEDIATE")
        room, err = _direct_poll_room(cursor, room_id, my_id)
        if err:
            conn.rollback()
            return err
        cursor.execute(
            "SELECT * FROM official_chat_direct_polls WHERE room_id = ?",
            (room_id,),
        )
        poll = cursor.fetchone()
        now_ts = int(time.time())
        if not poll or poll['poll_id'] != str(data.get('poll_id') or '') or poll['poll_until'] <= now_ts:
            conn.rollback()
            return error_response("This poll has ended or changed", 409)
        if poll['creator_id'] != my_id:
            conn.rollback()
            return error_response("Only the poll author can end this poll", 403)
        cursor.execute(
            "UPDATE official_chat_direct_polls SET poll_until = ? WHERE room_id = ?",
            (now_ts, room_id),
        )
        conn.commit()
        _direct_poll_broadcast(room_id)
        return success_response({'room_id': room_id}, "Poll ended")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/poll/state', methods=['GET'])
@chat_token_required
def chat_direct_poll_state(room_id):
    """Current poll for the room (participant-gated). No poll reads as
    data.poll=None so callers never have to error-handle the common case."""
    my_id = request.chat_user['user_id']

    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _direct_poll_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute(
            "SELECT * FROM official_chat_direct_polls WHERE room_id = ?",
            (room_id,),
        )
        row = cursor.fetchone()
        if not row:
            return success_response({'poll': None}, "No poll")
        return success_response(
            {'poll': _direct_poll_payload(cursor, row, my_id, int(time.time()))},
            "Poll state",
        )
    finally:
        conn.close()


# ── Group calls (mesh) ──────────────────────────────────────────────────────
# Additive, group-only signalling. Direct (1:1) calls keep using
# official_chat_calls and the /call/* routes above, untouched. In a group
# call every pair of joined participants holds its own RTCPeerConnection
# (mesh); this section only relays per-pair SDP/ICE/media signals and tracks
# participant ring/join/leave state. Participant limits are enforced at
# INVITE time (WhatsApp-style picker): everyone who is invited can always
# join — there is no "call full" rejection after answering.
_GROUP_CALL_MAX_PARTICIPANTS = {'video': 4, 'voice': 6}
_GROUP_CALL_RING_TTL_SECONDS = 120
_GROUP_CALL_STALE_SECONDS = 90


def _group_call_room(cursor, room_id, user_id):
    room, allowed = get_chat_room_for_user(cursor, room_id, user_id)
    if not allowed or not room or room.get('room_type') != 'group':
        return None
    return room


def _group_call_participant_rows(cursor, group_call_id):
    cursor.execute(
        """SELECT p.user_id, p.state, p.last_seen, u.name, u.username, u.profile_image
             FROM official_chat_group_call_participants p
             LEFT JOIN chat_users u ON u.id = p.user_id
            WHERE p.group_call_id = ?
            ORDER BY p.id ASC""",
        (group_call_id,),
    )
    participants = []
    for row in cursor.fetchall():
        participants.append({
            'user_id': row['user_id'],
            'state': row['state'],
            'name': row['name'] or 'Member',
            'username': row['username'] or '',
            'avatar': refresh_media_url(row['profile_image']) if row['profile_image'] else None,
            'last_seen': row['last_seen'],
        })
    return participants


def _group_call_public(cursor, gc):
    payload = {
        'group_call_id': gc['id'],
        'room_id': gc['room_id'],
        'initiator_id': gc['initiator_id'],
        'call_type': gc['call_type'] or 'voice',
        'state': gc['state'],
        'participants': _group_call_participant_rows(cursor, gc['id']),
    }
    if 'group_name' in gc.keys():
        payload['group_name'] = gc['group_name'] or 'Group'
    return payload


def _group_call_touch(cursor, group_call_id, user_id, now_ts):
    try:
        cursor.execute(
            """UPDATE official_chat_group_call_participants
                  SET last_seen = ?
                WHERE group_call_id = ? AND user_id = ?
                  AND (last_seen IS NULL OR ? - last_seen >= 10)""",
            (now_ts, group_call_id, user_id, now_ts),
        )
    except Exception as touch_err:
        logger.debug("Group call heartbeat failed: %s", touch_err)


def _group_call_expire_if_stale(cursor, gc, now_ts):
    """Return effective state, persisting 'ended' when stale. Caller commits."""
    state = gc['state']
    if state == 'ended':
        return state
    if state == 'ringing':
        created = _parse_epoch_seconds(gc['created_at'])
        if created and now_ts - created > _GROUP_CALL_RING_TTL_SECONDS:
            cursor.execute(
                "UPDATE official_chat_group_calls SET state = 'ended', ended_at = ? WHERE id = ? AND state = 'ringing'",
                (now_ts, gc['id']),
            )
            return 'ended'
    if state == 'active':
        # An active call may outlive several rounds of invitations. For an
        # invited row last_seen is the invite time. Joined rows use it for
        # heartbeats. Older invitations fall back to the call creation time.
        created = _parse_epoch_seconds(gc['created_at'])
        cutoff = now_ts - _GROUP_CALL_RING_TTL_SECONDS
        cursor.execute(
            """SELECT COUNT(CASE WHEN state = 'joined' AND last_seen >= ? THEN 1 END) AS n,
                      MIN(CASE WHEN state = 'invited' THEN COALESCE(last_seen, ?) END) AS oldest_invite
                 FROM official_chat_group_call_participants
                WHERE group_call_id = ? AND state IN ('joined', 'invited')""",
            (now_ts - _GROUP_CALL_STALE_SECONDS, created, gc['id']),
        )
        row = cursor.fetchone()
        if row and row['oldest_invite'] is not None and row['oldest_invite'] < cutoff:
            cursor.execute(
                """UPDATE official_chat_group_call_participants SET state = 'left'
                    WHERE group_call_id = ? AND state = 'invited'
                      AND COALESCE(last_seen, ?) < ?""",
                (gc['id'], created, cutoff),
            )
        if row and not row['n']:
            cursor.execute(
                "UPDATE official_chat_group_calls SET state = 'ended', ended_at = ? WHERE id = ? AND state = 'active'",
                (now_ts, gc['id']),
            )
            return 'ended'
    return state


def _group_call_maybe_end(cursor, group_call_id, now_ts):
    """End the call when nobody is joined anymore, or (while ringing) when
    every non-initiator has declined/left. Caller owns the commit."""
    cursor.execute(
        "SELECT state, initiator_id FROM official_chat_group_calls WHERE id = ?",
        (group_call_id,),
    )
    gc = cursor.fetchone()
    if not gc or gc['state'] == 'ended':
        return
    cursor.execute(
        "SELECT user_id, state FROM official_chat_group_call_participants WHERE group_call_id = ?",
        (group_call_id,),
    )
    parts = cursor.fetchall()
    if not any(p['state'] == 'joined' for p in parts):
        cursor.execute(
            "UPDATE official_chat_group_calls SET state = 'ended', ended_at = ? WHERE id = ?",
            (now_ts, group_call_id),
        )
        return
    if gc['state'] == 'ringing':
        others = [p for p in parts if int(p['user_id']) != int(gc['initiator_id'])]
        if others and all(p['state'] in ('declined', 'left') for p in others):
            cursor.execute(
                "UPDATE official_chat_group_calls SET state = 'ended', ended_at = ? WHERE id = ?",
                (now_ts, group_call_id),
            )


def _group_call_broadcast(user_ids, event, payload):
    messages = [(f"chat_user_{uid}", event, payload) for uid in user_ids if uid]
    if not messages:
        return
    try:
        broadcast_supabase_chat_event(messages)
    except Exception as bcast_err:
        logger.debug("Group call broadcast failed: %s", bcast_err)


def _group_call_notify_invitees(gc, invitee_ids, initiator_name, group_name):
    _group_call_broadcast(invitee_ids, "group_call_invite", {
        "group_call_id": gc['id'],
        "room_id": gc['room_id'],
        "call_type": gc['call_type'],
        "initiator_id": gc['initiator_id'],
        "initiator_name": initiator_name,
        "group_name": group_name,
    })
    try:
        from notifications.notification_service import send_chat_call_push
        for uid in invitee_ids:
            submit_push_task(
                send_chat_call_push,
                priority='urgent',
                chat_user_id=uid,
                call_id=gc['id'],
                room_id=gc['room_id'],
                call_type=gc['call_type'],
                caller_name=initiator_name or 'Someone',
                caller_id=gc['initiator_id'],
                group_call_id=gc['id'],
                group_name=group_name,
            )
    except Exception as push_err:
        logger.warning("Group call push dispatch failed: %s", push_err)


def _user_in_live_call(cursor, user_id, now_ts, exclude_group_call_id=None):
    """True when the user is in a live 1:1 call or a live group call.

    exclude_group_call_id lets the answer handler ignore the very invite
    being accepted (being invited to a call is not being busy in it)."""
    cursor.execute(
        """SELECT state, started_at, last_seen FROM official_chat_calls
            WHERE state IN ('ringing', 'active') AND (caller_id = ? OR callee_id = ?)
            ORDER BY id DESC LIMIT 5""",
        (user_id, user_id),
    )
    for row in cursor.fetchall():
        probe = {'state': row['state'], 'started_at': row['started_at'], 'last_seen': row['last_seen']}
        if not _call_is_stale(probe, now_ts):
            return True
    cursor.execute(
        """SELECT gc.id AS gc_id, gc.state AS gc_state, gc.created_at AS gc_created,
                  p.state AS p_state, p.last_seen AS p_last_seen
             FROM official_chat_group_call_participants p
             JOIN official_chat_group_calls gc ON gc.id = p.group_call_id
            WHERE p.user_id = ? AND gc.state IN ('ringing', 'active')
            ORDER BY gc.id DESC LIMIT 5""",
        (user_id,),
    )
    for row in cursor.fetchall():
        if exclude_group_call_id is not None and int(row['gc_id']) == int(exclude_group_call_id):
            continue
        if row['p_state'] == 'joined':
            if row['p_last_seen'] is None or now_ts - int(row['p_last_seen']) < _GROUP_CALL_STALE_SECONDS:
                return True
        elif row['p_state'] == 'invited':
            created = row['p_last_seen'] or _parse_epoch_seconds(row['gc_created'])
            if created and now_ts - created <= _GROUP_CALL_RING_TTL_SECONDS:
                return True
    return False


def _group_call_invites_for_user(cursor, user_id, now_ts):
    """Ringing group invites waiting for this user (for /calls/incoming).

    Fail-open: this additive lookup rides on the 1:1 incoming-call poll, so a
    group-schema/DB hiccup (e.g. the group tables not migrated yet) must
    degrade to "no group invites", never to a 500 that stops direct calls
    from ringing on the callee.
    """
    try:
        cursor.execute(
            """SELECT gc.id, gc.room_id, gc.call_type, gc.initiator_id, gc.created_at,
                      p.last_seen AS invited_at,
                      r.title AS group_name, u.name AS initiator_name, u.profile_image AS initiator_avatar
                 FROM official_chat_group_call_participants p
                 JOIN official_chat_group_calls gc ON gc.id = p.group_call_id
                 JOIN official_chat_rooms r ON r.id = gc.room_id
                 LEFT JOIN chat_users u ON u.id = gc.initiator_id
                WHERE p.user_id = ? AND p.state = 'invited'
                  AND (gc.state = 'ringing' OR (gc.state = 'active' AND EXISTS (
                      SELECT 1 FROM official_chat_group_call_participants live
                       WHERE live.group_call_id = gc.id AND live.state = 'joined'
                         AND live.last_seen >= ?
                  )))
                ORDER BY gc.id DESC LIMIT 5""",
            (user_id, now_ts - _GROUP_CALL_STALE_SECONDS),
        )
        invites = []
        for row in cursor.fetchall():
            created = row['invited_at'] or _parse_epoch_seconds(row['created_at'])
            if created and now_ts - created > _GROUP_CALL_RING_TTL_SECONDS:
                continue
            invites.append({
                'group_call_id': row['id'],
                'room_id': row['room_id'],
                'call_type': row['call_type'] or 'voice',
                'initiator_id': row['initiator_id'],
                'initiator_name': row['initiator_name'] or 'Someone',
                'initiator_avatar': refresh_media_url(row['initiator_avatar']) if row['initiator_avatar'] else None,
                'group_name': row['group_name'] or 'Group',
                'participants': _group_call_participant_rows(cursor, row['id']),
            })
        return invites
    except Exception as exc:
        logger.warning("Group call invite lookup failed for user %s: %s", user_id, exc)
        return []


def _group_call_fetch(cursor, room_id, group_call_id):
    cursor.execute(
        """SELECT gc.id, gc.room_id, gc.initiator_id, gc.call_type, gc.state,
                  gc.created_at, gc.ended_at, r.title AS group_name
             FROM official_chat_group_calls gc
             LEFT JOIN official_chat_rooms r ON r.id = gc.room_id
            WHERE gc.id = ? AND gc.room_id = ?""",
        (group_call_id, room_id),
    )
    return cursor.fetchone()


def _group_call_participant_state(cursor, group_call_id, user_id):
    cursor.execute(
        "SELECT state FROM official_chat_group_call_participants WHERE group_call_id = ? AND user_id = ?",
        (group_call_id, user_id),
    )
    row = cursor.fetchone()
    return row['state'] if row else None


def _group_call_parse_invitees(data, my_id):
    raw_ids = data.get('participant_ids') or []
    if not isinstance(raw_ids, list):
        return None
    invitees = []
    for value in raw_ids:
        try:
            uid = int(value)
        except (TypeError, ValueError):
            continue
        if uid != my_id and uid not in invitees:
            invitees.append(uid)
    return invitees


@chat_bp.route('/rooms/<int:room_id>/group-call/start', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_start(room_id):
    """Start a mesh group call: the initiator joins at once, selected members ring.

    Participant limits are enforced here, at invite time, so everyone who is
    invited can always join when they answer.
    """
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_call_offer", f"user_{my_id}", **_CALL_RATE_LIMIT):
        return error_response("Too many call attempts. Please try again later.", 429)
    data = json_dict_body(request)
    call_type = str(data.get('call_type') or 'voice')
    if call_type not in ('voice', 'video'):
        call_type = 'voice'
    invitees = _group_call_parse_invitees(data, my_id)
    if invitees is None:
        return error_response("participant_ids must be a list", 400)
    max_participants = _GROUP_CALL_MAX_PARTICIPANTS[call_type]
    if not invitees:
        return error_response("Choose at least one person to call", 400)
    if len(invitees) + 1 > max_participants:
        return error_response(f"A {call_type} group call supports up to {max_participants} people. Choose fewer people.", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room = _group_call_room(cursor, room_id, my_id)
        if room is None:
            return error_response("Group not found", 404)
        now_ts = int(time.time())
        if _user_in_live_call(cursor, my_id, now_ts):
            return error_response("You are already in a call", 409)
        member_ids = set(_group_member_ids(cursor, room_id))
        invitees = [
            uid for uid in invitees
            if uid in member_ids and not chat_block_exists(cursor, my_id, uid)
        ]
        if not invitees:
            return error_response("Those people can't be called right now", 400)

        cursor.execute(
            "INSERT INTO official_chat_group_calls (room_id, initiator_id, call_type, state) VALUES (?, ?, ?, 'ringing')",
            (room_id, my_id, call_type),
        )
        gid = cursor.lastrowid
        cursor.execute(
            "INSERT INTO official_chat_group_call_participants (group_call_id, user_id, state, last_seen) VALUES (?, ?, 'joined', ?)",
            (gid, my_id, now_ts),
        )
        for uid in invitees:
            cursor.execute(
                "INSERT INTO official_chat_group_call_participants (group_call_id, user_id, state, last_seen) VALUES (?, ?, 'invited', ?)",
                (gid, uid, now_ts),
            )
        conn.commit()

        cursor.execute("SELECT name FROM chat_users WHERE id = ?", (my_id,))
        me_row = cursor.fetchone()
        initiator_name = (me_row['name'] if me_row else None) or 'Someone'
        group_name = room.get('title') or 'Group'
        gc = {
            'id': gid, 'room_id': room_id, 'initiator_id': my_id,
            'call_type': call_type, 'state': 'ringing', 'group_name': group_name,
        }
        _group_call_notify_invitees(gc, invitees, initiator_name, group_name)
        return success_response(_group_call_public(cursor, gc), "Group call started")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/invite', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_invite(room_id, group_call_id):
    """Add people to a live group call (same invite-time participant limit)."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_call_invite", f"user_{my_id}", max_requests=20, window_seconds=60):
        return error_response("Too many invite attempts. Please wait a moment.", 429)
    data = json_dict_body(request)
    invitees = _group_call_parse_invitees(data, my_id)
    if invitees is None:
        return error_response("participant_ids must be a list", 400)
    if not invitees:
        return error_response("Choose at least one person to add", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        room = _group_call_room(cursor, room_id, my_id)
        if room is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        now_ts = int(time.time())
        effective = _group_call_expire_if_stale(cursor, gc, now_ts)
        if effective == 'ended':
            conn.commit()
            return error_response("This call has ended", 409)
        if _group_call_participant_state(cursor, group_call_id, my_id) != 'joined':
            conn.rollback()
            return error_response("You are not in this call", 403)

        max_participants = _GROUP_CALL_MAX_PARTICIPANTS[gc['call_type'] or 'voice']
        existing = {
            int(p['user_id']): p['state']
            for p in _group_call_participant_rows(cursor, group_call_id)
        }
        active_count = sum(1 for s in existing.values() if s in ('invited', 'joined'))
        member_ids = set(_group_member_ids(cursor, room_id))
        new_invitees = [
            uid for uid in invitees
            if uid in member_ids
            and existing.get(uid) not in ('invited', 'joined')
            and not chat_block_exists(cursor, my_id, uid)
        ]
        if not new_invitees:
            return error_response("Those people can't be added right now", 400)
        if active_count + len(new_invitees) > max_participants:
            return error_response(f"A {gc['call_type'] or 'voice'} group call supports up to {max_participants} people.", 400)

        for uid in new_invitees:
            if uid in existing:
                cursor.execute(
                    "UPDATE official_chat_group_call_participants SET state = 'invited', last_seen = ?, joined_at = NULL WHERE group_call_id = ? AND user_id = ?",
                    (now_ts, group_call_id, uid),
                )
            else:
                cursor.execute(
                    "INSERT INTO official_chat_group_call_participants (group_call_id, user_id, state, last_seen) VALUES (?, ?, 'invited', ?)",
                    (group_call_id, uid, now_ts),
                )
        conn.commit()

        cursor.execute("SELECT name FROM chat_users WHERE id = ?", (my_id,))
        me_row = cursor.fetchone()
        initiator_name = (me_row['name'] if me_row else None) or 'Someone'
        group_name = gc['group_name'] or room.get('title') or 'Group'
        notify_gc = {
            'id': gc['id'], 'room_id': gc['room_id'], 'initiator_id': gc['initiator_id'],
            'call_type': gc['call_type'],
        }
        _group_call_notify_invitees(notify_gc, new_invitees, initiator_name, group_name)
        fresh = _group_call_fetch(cursor, room_id, group_call_id)
        return success_response(_group_call_public(cursor, fresh), "People added to group call")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/answer', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_answer(room_id, group_call_id):
    """Join a ringing group call (invited -> joined). Idempotent when joined."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        now_ts = int(time.time())
        if _group_call_expire_if_stale(cursor, gc, now_ts) == 'ended':
            conn.commit()
            return error_response("This call has ended", 409)
        my_state = _group_call_participant_state(cursor, group_call_id, my_id)
        if my_state is None:
            return error_response("You are not invited to this call", 403)
        if my_state == 'joined':
            return success_response(_group_call_public(cursor, gc), "Already in group call")
        if my_state != 'invited':
            return error_response("This invite is no longer available", 409)
        if _user_in_live_call(cursor, my_id, now_ts, exclude_group_call_id=group_call_id):
            return error_response("You are already in a call", 409)

        cursor.execute(
            """UPDATE official_chat_group_call_participants
                  SET state = 'joined', joined_at = CURRENT_TIMESTAMP, last_seen = ?
                WHERE group_call_id = ? AND user_id = ? AND state = 'invited'""",
            (now_ts, group_call_id, my_id),
        )
        if cursor.rowcount == 0:
            conn.rollback()
            return error_response("This invite is no longer available", 409)
        cursor.execute(
            "UPDATE official_chat_group_calls SET state = 'active' WHERE id = ? AND state = 'ringing'",
            (group_call_id,),
        )
        conn.commit()

        others = [
            p['user_id'] for p in _group_call_participant_rows(cursor, group_call_id)
            if int(p['user_id']) != my_id
        ]
        _group_call_broadcast(others, "group_call_participant_joined", {
            "group_call_id": group_call_id, "room_id": room_id, "user_id": my_id,
        })
        fresh = _group_call_fetch(cursor, room_id, group_call_id)
        return success_response(_group_call_public(cursor, fresh), "Joined group call")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/decline', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_decline(room_id, group_call_id):
    """Decline a group call invite (invited -> declined)."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        now_ts = int(time.time())
        _group_call_expire_if_stale(cursor, gc, now_ts)
        cursor.execute(
            """UPDATE official_chat_group_call_participants SET state = 'declined'
                WHERE group_call_id = ? AND user_id = ? AND state = 'invited'""",
            (group_call_id, my_id),
        )
        if cursor.rowcount:
            _group_call_maybe_end(cursor, group_call_id, now_ts)
        conn.commit()

        others = [
            p['user_id'] for p in _group_call_participant_rows(cursor, group_call_id)
            if int(p['user_id']) != my_id
        ]
        _group_call_broadcast(others, "group_call_participant_declined", {
            "group_call_id": group_call_id, "room_id": room_id, "user_id": my_id,
        })
        fresh = _group_call_fetch(cursor, room_id, group_call_id)
        return success_response(_group_call_public(cursor, fresh), "Group call declined")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/signal', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_signal(room_id, group_call_id):
    """Relay one per-pair signal (offer/answer/ice/media) to its target peer."""
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("group_call_signal", f"user_{my_id}", max_requests=240, window_seconds=60):
        return error_response("Too many call signals. Please wait a moment.", 429)
    data = json_dict_body(request)
    kind = str(data.get('kind') or '')
    if kind not in ('offer', 'answer', 'ice', 'media'):
        return error_response("Invalid signal kind", 400)
    payload = data.get('payload')
    raw_batch = data.get('candidates') if kind == 'ice' else None
    batch_payloads = []
    if kind == 'ice' and isinstance(raw_batch, list):
        for item in raw_batch[:50]:
            text = item if isinstance(item, str) else json.dumps(item)
            if isinstance(text, str) and text.strip() and len(text) <= 2048:
                batch_payloads.append(text.strip())
        if not batch_payloads:
            return error_response("Signal payload is required", 400)
    else:
        if not isinstance(payload, str) or not payload.strip():
            return error_response("Signal payload is required", 400)
        if len(payload) > 65536:
            return error_response("Signal payload is too large", 400)
    try:
        to_user_id = int(data.get('to_user_id'))
    except (TypeError, ValueError):
        return error_response("to_user_id is required", 400)
    if to_user_id == my_id:
        return error_response("Cannot signal yourself", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        now_ts = int(time.time())
        if _group_call_expire_if_stale(cursor, gc, now_ts) == 'ended':
            conn.commit()
            return error_response("This call has ended", 409)
        if _group_call_participant_state(cursor, group_call_id, my_id) != 'joined':
            return error_response("You are not in this call", 403)
        if _group_call_participant_state(cursor, group_call_id, to_user_id) != 'joined':
            return error_response("That person is not in the call yet", 409)

        if batch_payloads:
            placeholders = ", ".join("(?, ?, ?, 'ice', ?)" for _ in batch_payloads)
            flat_params = []
            for item in batch_payloads:
                flat_params.extend((group_call_id, my_id, to_user_id, item))
            inserted_rows = cursor.execute(
                f"""INSERT INTO official_chat_group_call_signals
                       (group_call_id, from_user_id, to_user_id, kind, payload)
                   VALUES {placeholders}
                   RETURNING id""",
                tuple(flat_params),
            ).fetchall()
            signal_id = max(int(r['id']) for r in inserted_rows) if inserted_rows else None
            _group_call_touch(cursor, group_call_id, my_id, now_ts)
            conn.commit()
            _group_call_broadcast([to_user_id], "group_call_signal", {
                "group_call_id": group_call_id,
                "room_id": room_id,
                "from_user_id": my_id,
                "to_user_id": to_user_id,
                "kind": "ice",
                "signal_id": signal_id,
                "count": len(batch_payloads),
            })
            return success_response({"signal_id": signal_id, "count": len(batch_payloads)}, "Signals relayed")

        cursor.execute(
            """INSERT INTO official_chat_group_call_signals
                   (group_call_id, from_user_id, to_user_id, kind, payload)
               VALUES (?, ?, ?, ?, ?)""",
            (group_call_id, my_id, to_user_id, kind, payload),
        )
        signal_id = cursor.lastrowid
        _group_call_touch(cursor, group_call_id, my_id, now_ts)
        conn.commit()

        _group_call_broadcast([to_user_id], "group_call_signal", {
            "group_call_id": group_call_id,
            "room_id": room_id,
            "from_user_id": my_id,
            "to_user_id": to_user_id,
            "kind": kind,
            "signal_id": signal_id,
            "payload": payload,
        })
        return success_response({"signal_id": signal_id}, "Signal relayed")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/leave', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_leave(room_id, group_call_id):
    """Leave a group call (joined/invited -> left). Ends the call when empty."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        now_ts = int(time.time())
        _group_call_expire_if_stale(cursor, gc, now_ts)
        cursor.execute(
            """UPDATE official_chat_group_call_participants SET state = 'left'
                WHERE group_call_id = ? AND user_id = ? AND state IN ('invited', 'joined')""",
            (group_call_id, my_id),
        )
        changed = cursor.rowcount > 0
        if changed:
            _group_call_maybe_end(cursor, group_call_id, now_ts)
        conn.commit()

        if changed:
            others = [
                p['user_id'] for p in _group_call_participant_rows(cursor, group_call_id)
                if int(p['user_id']) != my_id
            ]
            _group_call_broadcast(others, "group_call_participant_left", {
                "group_call_id": group_call_id, "room_id": room_id, "user_id": my_id,
            })
        fresh = _group_call_fetch(cursor, room_id, group_call_id)
        return success_response(_group_call_public(cursor, fresh), "Left group call")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/end', methods=['POST'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_end(room_id, group_call_id):
    """Initiator ends the group call for everyone."""
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        if int(gc['initiator_id']) != my_id:
            return error_response("Only the call initiator can end the call for everyone", 403)

        now_ts = int(time.time())
        cursor.execute(
            "UPDATE official_chat_group_calls SET state = 'ended', ended_at = ? WHERE id = ? AND state != 'ended'",
            (now_ts, group_call_id),
        )
        cursor.execute(
            """UPDATE official_chat_group_call_participants SET state = 'left'
                WHERE group_call_id = ? AND state IN ('invited', 'joined')""",
            (group_call_id,),
        )
        conn.commit()

        everyone = [
            p['user_id'] for p in _group_call_participant_rows(cursor, group_call_id)
            if int(p['user_id']) != my_id
        ]
        _group_call_broadcast(everyone, "group_call_ended", {
            "group_call_id": group_call_id, "room_id": room_id, "initiator_id": my_id,
        })
        fresh = _group_call_fetch(cursor, room_id, group_call_id)
        return success_response(_group_call_public(cursor, fresh), "Group call ended")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/group-call/<int:group_call_id>/state', methods=['GET'])
@chat_token_required
@db_retry_on_transient
def chat_group_call_state(room_id, group_call_id):
    """Session snapshot + signals since ?since=<id> (poll fallback; join via
    broadcast hints on the chat_user channel like 1:1 calls)."""
    my_id = request.chat_user['user_id']
    if not _check_memory_rate_limit("group_call_state", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many call checks. Please slow down.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        if _group_call_room(cursor, room_id, my_id) is None:
            return error_response("Group not found", 404)
        gc = _group_call_fetch(cursor, room_id, group_call_id)
        if not gc:
            return error_response("Group call not found", 404)
        my_state = _group_call_participant_state(cursor, group_call_id, my_id)
        if my_state is None:
            return error_response("You are not part of this call", 403)

        now_ts = int(time.time())
        effective = _group_call_expire_if_stale(cursor, gc, now_ts)
        if my_state == 'joined':
            _group_call_touch(cursor, group_call_id, my_id, now_ts)
        conn.commit()

        try:
            since_id = max(0, int(request.args.get('since') or 0))
        except (TypeError, ValueError):
            since_id = 0
        if my_state in ('joined', 'invited'):
            cursor.execute(
                """SELECT id, from_user_id, to_user_id, kind, payload
                     FROM official_chat_group_call_signals
                    WHERE group_call_id = ? AND id > ?
                      AND (to_user_id = ? OR from_user_id = ?)
                    ORDER BY id ASC LIMIT 200""",
                (group_call_id, since_id, my_id, my_id),
            )
            signals = [
                {
                    'id': row['id'],
                    'from_user_id': row['from_user_id'],
                    'to_user_id': row['to_user_id'],
                    'kind': row['kind'],
                    'payload': row['payload'],
                }
                for row in cursor.fetchall()
            ]
        else:
            signals = []
        payload = _group_call_public(cursor, gc)
        payload['state'] = effective
        payload['signals'] = signals
        payload['server_time'] = now_ts
        return success_response(payload, "Group call state")
    finally:
        conn.close()


# ── On-chat Ludo multiplayer (server-authoritative, 1:1 & group rooms) ───────
import ludo_engine as _ludo


def _ludo_room(cursor, room_id, my_id):
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not room:
        return None, error_response("Chat room not found", 404)
    if not allowed:
        return None, error_response("You do not have access to this room", 403)
    if room.get('room_type') == 'direct' and room.get('user_two_id') is not None:
        peer_id = int(room['user_two_id']) if int(room['user_id']) == int(my_id) else int(room['user_id'])
        if chat_block_exists(cursor, my_id, peer_id):
            return None, error_response("You cannot start Ludo with this user", 403)
    return room, None


def _ludo_display_name(cursor, user_id, fallback='Player'):
    cursor.execute("SELECT name, username FROM chat_users WHERE id = ?", (int(user_id),))
    row = cursor.fetchone()
    if not row:
        return fallback
    return (row['name'] or row['username'] or fallback).strip()[:20] or fallback


def _ludo_broadcast(room_id, event='ludo_updated', payload=None):
    try:
        data = dict(payload or {})
        data['room_id'] = room_id
        broadcast_supabase_chat_event([(f'chat_room_{room_id}', event, data)])
    except Exception as bcast_err:
        logger.debug("Ludo broadcast failed for room %s: %s", room_id, bcast_err)


def _ludo_serialize(row, state, now_ts):
    return {
        'room_id': row['room_id'],
        'match_id': row['match_id'],
        'creator_id': row['creator_id'],
        'status': state.get('phase', row['status']),
        'version': row['version'],
        'updated_at': row['updated_at'],
        'server_time': now_ts,
        'state': state,
    }


def _ludo_stale(row, data):
    # Older clients omit these fields. An explicit null means the client saw an empty room.
    if 'match_id' in data and data['match_id'] != (row['match_id'] if row else None):
        return True
    return ('expected_version' in data and
            (not row or str(data['expected_version']) != str(row['version'])))


def _ludo_write(cursor, row, state, now_ts):
    # Versions restart at 1 on every rematch, so both identifiers are necessary.
    cursor.execute(
        """UPDATE official_chat_ludo_matches
           SET status = ?, state_json = ?, version = version + 1, updated_at = ?
           WHERE room_id = ? AND match_id = ? AND version = ?""",
        (state['phase'], json.dumps(state), now_ts, row['room_id'], row['match_id'], row['version']),
    )
    return cursor.rowcount == 1


def _ludo_expired(state, now_ts):
    timer = int((state.get('rules') or {}).get('turnTimerSec') or 0)
    if timer <= 0 or state.get('phase') not in ('playing', 'await_move'):
        return False
    active = state['players'][int(state['currentTurnIndex'])]
    return not active.get('isBot') and now_ts >= int(state.get('turnStartedAt') or now_ts) + timer


def _ludo_maybe_auto_skip(cursor, row, state, now_ts):
    if not _ludo_expired(state, now_ts):
        return row, state, False
    next_state = _ludo.skip_turn(state, reason='timeout', now_ts=now_ts)
    next_ver = int(row['version']) + 1
    if not _ludo_write(cursor, row, next_state, now_ts):
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (row['room_id'],))
        fresh = cursor.fetchone()
        return fresh, json.loads(fresh['state_json']) if fresh else None, False
    updated_row = {**dict(row), 'status': next_state['phase'], 'version': next_ver, 'updated_at': now_ts}
    return updated_row, next_state, True


@chat_bp.route('/rooms/<int:room_id>/ludo', methods=['GET'])
@chat_token_required
def chat_ludo_get(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return success_response({'match': None}, "No active Ludo match")
        state = json.loads(row['state_json'])
        now_ts = int(time.time())
        row, state, changed = _ludo_maybe_auto_skip(cursor, row, state, now_ts)
        if not row:
            return success_response({'match': None}, "Match ended")
        if changed:
            conn.commit()
            _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': row['version']})
        return success_response({'match': _ludo_serialize(row, state, now_ts)}, "Ludo match fetched")
    finally:
        conn.close()


def _is_chat_ludo_enabled(cursor):
    try:
        cursor.execute("SELECT enabled FROM chat_feature_flags WHERE flag_key = 'chat_ludo' LIMIT 1")
        row = cursor.fetchone()
        if row is None:
            return True
        return bool(row['enabled'])
    except Exception:
        return True


@chat_bp.route('/rooms/<int:room_id>/ludo/create', methods=['POST'])
@chat_token_required
def chat_ludo_create(room_id):
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("ludo_create", f"user_{my_id}", max_requests=12, window_seconds=60):
        return error_response("Too many Ludo requests. Please wait a moment.", 429)
    data = json_dict_body(request)
    with_bot = bool(data.get('with_bot', False))
    rules = data.get('rules') if isinstance(data.get('rules'), dict) else {}
    conn = get_db()
    try:
        cursor = conn.cursor()
        if not _is_chat_ludo_enabled(cursor):
            return error_response("In-chat Ludo is currently paused by the administrator.", 403)
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        existing = cursor.fetchone()
        if _ludo_stale(existing, data):
            return error_response("Match changed — please refresh", 409)
        if existing and existing['status'] in ('lobby', 'playing', 'await_move') and int(existing['creator_id']) != int(my_id):
            return error_response("A Ludo match is already active in this chat.", 409)
        my_name = _ludo_display_name(cursor, my_id, 'You')
        peer_id = None
        peer_name = None
        is_direct = room.get('room_type') == 'direct' and room.get('user_two_id') is not None
        max_players = 2 if is_direct else 6
        if is_direct and not with_bot:
            peer_id = int(room['user_two_id']) if int(room['user_id']) == int(my_id) else int(room['user_id'])
            peer_name = _ludo_display_name(cursor, peer_id, 'Friend')
        now_ts = int(time.time())
        match_id = secrets.token_hex(8)
        state = _ludo.create_lobby_state(
            room_id,
            match_id,
            my_id,
            my_name,
            peer_id=peer_id,
            peer_name=peer_name,
            with_bot=with_bot,
            max_players=max_players,
            rules=rules,
            now_ts=now_ts,
        )
        if existing:
            cursor.execute(
                """UPDATE official_chat_ludo_matches SET match_id = ?, creator_id = ?,
                   status = 'lobby', state_json = ?, version = 1, updated_at = ?, created_at = ?
                   WHERE room_id = ? AND match_id = ? AND version = ?""",
                (match_id, my_id, json.dumps(state), now_ts, now_ts, room_id,
                 existing['match_id'], existing['version']),
            )
        else:
            cursor.execute(
                """INSERT INTO official_chat_ludo_matches
                   (room_id, match_id, creator_id, status, state_json, version, updated_at, created_at)
                   VALUES (?, ?, ?, 'lobby', ?, 1, ?, ?) ON CONFLICT(room_id) DO NOTHING""",
                (room_id, match_id, my_id, json.dumps(state), now_ts, now_ts),
            )
        if not cursor.rowcount:
            conn.rollback()
            return error_response("Match changed — please refresh", 409)
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        conn.commit()
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': match_id, 'version': 1})
        if peer_id:
            try:
                _dispatch_chat_pushes(
                    [peer_id],
                    f"{my_name} invited you to Ludo!",
                    "Open the chat to roll the dice together.",
                    f"/chat?room={room_id}",
                    tag=f"ludo-{room_id}",
                )
            except Exception:
                pass
        return success_response({'match': _ludo_serialize(row, state, now_ts)}, "Ludo lobby created")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/join', methods=['POST'])
@chat_token_required
def chat_ludo_join(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo lobby in this chat", 404)
        if _ludo_stale(row, json_dict_body(request)):
            return error_response("Match changed — please refresh", 409)
        state = json.loads(row['state_json'])
        my_name = _ludo_display_name(cursor, my_id, 'Player')
        now_ts = int(time.time())
        next_state, j_err = _ludo.join_lobby(state, my_id, my_name, now_ts=now_ts)
        if j_err:
            return error_response(j_err, 409)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            return error_response("Match updated — please try again", 409)
        conn.commit()
        updated_row = {**dict(row), 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver})
        return success_response({'match': _ludo_serialize(updated_row, next_state, now_ts)}, "Joined Ludo lobby")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/bot', methods=['POST'])
@chat_token_required
def chat_ludo_bot(room_id):
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    action = 'remove' if str(data.get('action') or 'add').lower() == 'remove' else 'add'
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo lobby", 404)
        if _ludo_stale(row, data):
            return error_response("Match changed — please refresh", 409)
        if int(row['creator_id']) != int(my_id):
            return error_response("Only the host can change bot seats", 403)
        state = json.loads(row['state_json'])
        now_ts = int(time.time())
        next_state, b_err = _ludo.toggle_lobby_bot(state, action, now_ts=now_ts)
        if b_err:
            return error_response(b_err, 409)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            return error_response("Match updated — please try again", 409)
        conn.commit()
        updated_row = {**dict(row), 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver})
        return success_response({'match': _ludo_serialize(updated_row, next_state, now_ts)}, "Bot seats updated")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/start', methods=['POST'])
@chat_token_required
def chat_ludo_start(room_id):
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    rules = data.get('rules') if isinstance(data.get('rules'), dict) else None
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No Ludo lobby found", 404)
        if _ludo_stale(row, data):
            return error_response("Match changed — please refresh", 409)
        state = json.loads(row['state_json'])
        if int(row['creator_id']) != int(my_id):
            return error_response("Only the host can start the match", 403)
        now_ts = int(time.time())
        next_state, s_err = _ludo.start_match(state, rules=rules, now_ts=now_ts)
        if s_err:
            return error_response(s_err, 409)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            return error_response("Match updated — please try again", 409)
        conn.commit()
        updated_row = {**dict(row), 'status': 'playing', 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver})
        return success_response({'match': _ludo_serialize(updated_row, next_state, now_ts)}, "Ludo match started")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/roll', methods=['POST'])
@chat_token_required
def chat_ludo_roll(room_id):
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("ludo_action", f"user_{my_id}", max_requests=90, window_seconds=60):
        return error_response("Slow down a little!", 429)
    data = json_dict_body(request)
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo match", 404)
        if _ludo_stale(row, data):
            return error_response("Match changed — please refresh", 409)
        state = json.loads(row['state_json'])
        if state.get('phase') != 'playing':
            return error_response("It is not time to roll right now", 409)
        active = state['players'][int(state['currentTurnIndex'])]
        if active.get('isBot') or active.get('userId') != int(my_id):
            return error_response("It is not your turn", 403)
        now_ts = int(time.time())
        if _ludo_expired(state, now_ts):
            return error_response("Your turn has expired — refresh the match", 409)
        next_state, outcome, dice = _ludo.roll_dice(state, now_ts=now_ts)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            return error_response("Match updated — please try again", 409)
        conn.commit()
        updated_row = {**dict(row), 'status': next_state['phase'], 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver, 'outcome': outcome, 'dice': dice})
        return success_response(
            {'match': _ludo_serialize(updated_row, next_state, now_ts), 'outcome': outcome, 'dice': dice},
            "Dice rolled",
        )
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/move', methods=['POST'])
@chat_token_required
def chat_ludo_move(room_id):
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("ludo_action", f"user_{my_id}", max_requests=90, window_seconds=60):
        return error_response("Slow down a little!", 429)
    data = json_dict_body(request)
    try:
        token_index = int(data.get('token_index'))
    except (TypeError, ValueError):
        return error_response("Choose a valid token", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo match", 404)
        if _ludo_stale(row, data):
            return error_response("Match changed — please refresh", 409)
        state = json.loads(row['state_json'])
        if state.get('phase') != 'await_move':
            return error_response("Roll the dice first", 409)
        active = state['players'][int(state['currentTurnIndex'])]
        if active.get('isBot') or active.get('userId') != int(my_id):
            return error_response("It is not your turn", 403)
        now_ts = int(time.time())
        if _ludo_expired(state, now_ts):
            return error_response("Your turn has expired — refresh the match", 409)
        next_state, move = _ludo.apply_move(state, token_index, now_ts=now_ts)
        if not move:
            return error_response("That token cannot move with this roll", 409)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            return error_response("Match updated — please try again", 409)
        conn.commit()
        updated_row = {**dict(row), 'status': next_state['phase'], 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver})
        return success_response({'match': _ludo_serialize(updated_row, next_state, now_ts), 'move': move}, "Token moved")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/bot-step', methods=['POST'])
@chat_token_required
def chat_ludo_bot_step(room_id):
    """Advances a bot turn deterministically with optimistic version guard."""
    my_id = request.chat_user['user_id']
    data = json_dict_body(request)
    expected_version = data.get('expected_version')
    parsed_expected_ver = None
    if expected_version is not None:
        try:
            parsed_expected_ver = int(expected_version)
        except (TypeError, ValueError):
            return error_response("Invalid expected_version", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo match", 404)
        if 'match_id' in data and data['match_id'] != row['match_id']:
            return error_response("Match changed — please refresh", 409)
        if parsed_expected_ver is not None and parsed_expected_ver != int(row['version']):
            state = json.loads(row['state_json'])
            return success_response({'match': _ludo_serialize(row, state, int(time.time())), 'stale': True}, "Already advanced")
        state = json.loads(row['state_json'])
        if state.get('phase') not in ('playing', 'await_move'):
            return error_response("No active turn", 409)
        active = state['players'][int(state['currentTurnIndex'])]
        if not active.get('isBot'):
            return error_response("Current player is human", 409)
        now_ts = int(time.time())
        outcome = None
        dice = state.get('dice')
        move = None
        if state['phase'] == 'playing':
            next_state, outcome, dice = _ludo.roll_dice(state, now_ts=now_ts)
        else:
            choice = _ludo.choose_bot_move(state)
            if choice is None:
                next_state = _ludo.skip_turn(state, reason='no_moves', now_ts=now_ts)
            else:
                next_state, move = _ludo.apply_move(state, choice, now_ts=now_ts)
        next_ver = int(row['version']) + 1
        if not _ludo_write(cursor, row, next_state, now_ts):
            conn.rollback()
            cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
            fresh = cursor.fetchone()
            if not fresh:
                return success_response({'match': None, 'ended': True, 'stale': True}, "Match ended")
            return success_response({'match': _ludo_serialize(fresh, json.loads(fresh['state_json']), now_ts), 'stale': True}, "Already advanced")
        conn.commit()
        updated_row = {**dict(row), 'status': next_state['phase'], 'version': next_ver, 'updated_at': now_ts}
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': next_ver, 'outcome': outcome, 'dice': dice})
        return success_response(
            {'match': _ludo_serialize(updated_row, next_state, now_ts), 'outcome': outcome, 'dice': dice, 'move': move},
            "Bot turn completed",
        )
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/skip', methods=['POST'])
@chat_token_required
def chat_ludo_skip(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo match", 404)
        if _ludo_stale(row, json_dict_body(request)):
            return error_response("Match changed — please refresh", 409)
        state = json.loads(row['state_json'])
        now_ts = int(time.time())
        row, state, changed = _ludo_maybe_auto_skip(cursor, row, state, now_ts)
        if not changed:
            return error_response("Turn timer has not expired yet", 409)
        conn.commit()
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': row['match_id'], 'version': row['version']})
        return success_response({'match': _ludo_serialize(row, state, now_ts)}, "Turn skipped")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/reaction', methods=['POST'])
@chat_token_required
def chat_ludo_reaction(room_id):
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("ludo_reaction", f"user_{my_id}", max_requests=30, window_seconds=30):
        return error_response("Too many reactions", 429)
    data = json_dict_body(request)
    emoji = str(data.get('emoji') or '').strip()
    if emoji not in _ludo.QUICK_REACTIONS:
        return error_response("Unsupported reaction", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        payload = {
            'id': f"{int(time.time() * 1000)}-{secrets.token_hex(3)}",
            'playerId': str(my_id),
            'emoji': emoji,
            'at': int(time.time() * 1000),
        }
        _ludo_broadcast(room_id, 'ludo_reaction', payload)
        return success_response({'reaction': payload}, "Reaction sent")
    finally:
        conn.close()


@chat_bp.route('/rooms/<int:room_id>/ludo/end', methods=['POST'])
@chat_token_required
def chat_ludo_end(room_id):
    my_id = request.chat_user['user_id']
    conn = get_db()
    try:
        cursor = conn.cursor()
        room, err = _ludo_room(cursor, room_id, my_id)
        if err:
            return err
        cursor.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return success_response({'ended': True}, "No active match")
        if _ludo_stale(row, json_dict_body(request)):
            return error_response("Match changed — please refresh", 409)
        if int(row['creator_id']) != int(my_id) and row['status'] != 'finished':
            return error_response("Only the host can close an active match", 403)
        cursor.execute(
            "DELETE FROM official_chat_ludo_matches WHERE room_id = ? AND match_id = ?",
            (room_id, row['match_id']),
        )
        if not cursor.rowcount:
            conn.rollback()
            return error_response("Match changed — please refresh", 409)
        conn.commit()
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': None, 'ended': True})
        return success_response({'ended': True}, "Ludo match closed")
    finally:
        conn.close()


# ── Admin Games (Ludo) Monitor & Controls ───────────────────────────────────

@chat_bp.route('/admin/ludo/matches', methods=['GET'])
@admin_token_required
def admin_list_ludo_matches():
    err = _require_chat_support_admin()
    if err:
        return err
    status_filter = (request.args.get('status') or 'all').strip().lower()
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT m.*, r.room_type, r.title AS room_title
               FROM official_chat_ludo_matches m
               LEFT JOIN official_chat_rooms r ON r.id = m.room_id
               ORDER BY m.updated_at DESC
               LIMIT 100"""
        )
        rows = cursor.fetchall()
        matches = []
        counts = {'total': 0, 'playing': 0, 'lobby': 0, 'finished': 0, 'hex6': 0}
        for row in rows:
            try:
                st = json.loads(row['state_json'] or '{}')
            except Exception:
                st = {}
            phase = st.get('phase') or row['status'] or 'lobby'
            counts['total'] += 1
            if phase in ('playing', 'await_move'):
                counts['playing'] += 1
            elif phase == 'lobby':
                counts['lobby'] += 1
            elif phase == 'finished':
                counts['finished'] += 1
            if st.get('boardMode') == 'hex6':
                counts['hex6'] += 1
            if status_filter == 'playing' and phase not in ('playing', 'await_move'):
                continue
            if status_filter in ('lobby', 'finished') and phase != status_filter:
                continue
            players = st.get('players') or []
            matches.append({
                'id': row['id'],
                'room_id': row['room_id'],
                'room_type': row['room_type'] or 'direct',
                'room_title': row['room_title'] or None,
                'match_id': row['match_id'],
                'creator_id': row['creator_id'],
                'status': phase,
                'board_mode': st.get('boardMode') or 'classic4',
                'max_players': int(st.get('maxPlayers') or 2),
                'player_count': len(players),
                'players': [
                    {
                        'name': p.get('name') or 'Player',
                        'color': p.get('color') or 'red',
                        'isBot': bool(p.get('isBot')),
                        'finishedRank': p.get('finishedRank'),
                    }
                    for p in players
                ],
                'version': row['version'],
                'updated_at': row['updated_at'],
                'created_at': row['created_at'],
            })
        return success_response({'matches': matches, 'counts': counts}, "Ludo matches fetched")
    finally:
        conn.close()


@chat_bp.route('/admin/ludo/matches/<int:room_id>', methods=['DELETE'])
@admin_token_required
def admin_force_close_ludo_match(room_id):
    err = _require_chat_support_admin()
    if err:
        return err
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT match_id FROM official_chat_ludo_matches WHERE room_id = ?", (room_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("No active Ludo match in that room", 404)
        if 'match_id' in request.args and request.args['match_id'] != row['match_id']:
            return error_response("Match changed — please refresh", 409)
        cursor.execute(
            "DELETE FROM official_chat_ludo_matches WHERE room_id = ? AND match_id = ?",
            (room_id, row['match_id']),
        )
        if not cursor.rowcount:
            conn.rollback()
            return error_response("Match changed — please refresh", 409)
        _log_chat_admin_audit(
            conn, 'LUDO_MATCH_FORCE_CLOSED', 'chat_ludo_match', room_id,
            f"Force-closed Ludo match {row['match_id']} in room {room_id}",
        )
        conn.commit()
        _ludo_broadcast(room_id, 'ludo_updated', {'match_id': None, 'ended': True})
        return success_response({'ended': True, 'room_id': room_id}, "Ludo match closed")
    finally:
        conn.close()


# ── Admin Mail Inbox (Inbound Webhook + Grievance Mirror + Reply/Compose) ───

_MAIL_STATUSES = ('unread', 'read', 'replied', 'archived')
_MAIL_CATEGORIES = ('support', 'grievance', 'bug', 'account', 'business', 'general')
_MAIL_EMAIL_RE = re.compile(r'[^<\s]+@[^>\s]+\.[^>\s]+')


def _extract_email_addr(raw):
    text = str(raw or '').strip()
    if not text:
        return ''
    match = _MAIL_EMAIL_RE.search(text)
    return match.group(0).strip().lower()[:180] if match else ''


def _classify_mail_category(subject, body, explicit=''):
    clean = str(explicit or '').strip().lower()
    if clean in _MAIL_CATEGORIES:
        return clean
    blob = f"{subject or ''} {body or ''}".lower()
    if any(k in blob for k in ('grievance', 'legal', 'abuse', 'harass', 'privacy', 'gdpr', 'takedown', 'complaint')):
        return 'grievance'
    if any(k in blob for k in ('bug', 'crash', 'error', 'broken', 'glitch', 'freeze', 'lag')):
        return 'bug'
    if any(k in blob for k in ('login', 'password', 'otp', 'account', 'banned', 'delete account', 'verify')):
        return 'account'
    if any(k in blob for k in ('sponsor', 'ad ', 'ads ', 'partner', 'business', 'collab', 'press')):
        return 'business'
    if any(k in blob for k in ('help', 'support', 'issue', 'problem', 'assist')):
        return 'support'
    return 'general'


def _get_mail_setup_status(cursor=None):
    support_email = 'jdlxofficial@gmail.com'
    if cursor is not None:
        try:
            cursor.execute("SELECT value FROM system_settings WHERE key = 'support_email' LIMIT 1")
            r = cursor.fetchone()
            if r and r['value'] and str(r['value']).strip():
                support_email = str(r['value']).strip()
        except Exception:
            pass
    webhook_configured = bool((os.environ.get('MAIL_INBOUND_WEBHOOK_SECRET') or '').strip())
    resend_configured = bool(
        (os.environ.get('RESEND_API_KEY') or '').strip()
        and (os.environ.get('MAIL_FROM_EMAIL') or os.environ.get('SMTP_USER') or '').strip()
    )
    smtp_configured = bool(
        (os.environ.get('SMTP_HOST') or '').strip()
        and (os.environ.get('SMTP_USER') or '').strip()
        and (os.environ.get('SMTP_PASS') or '').strip()
    )
    provider = 'resend' if resend_configured else ('smtp' if smtp_configured else None)
    return {
        'support_email': support_email,
        'webhook_configured': webhook_configured,
        'outbound_configured': bool(provider),
        'outbound_provider': provider,
        'webhook_path': '/api/chat/mail/inbound',
    }


def _send_outbound_email(to_email, subject, body_text, *, reply_to=None):
    """Sends outbound mail via Resend API or SMTP when configured.
    Returns ('sent' | 'logged_only' | 'failed', detail_message).
    """
    resend_key = (os.environ.get('RESEND_API_KEY') or '').strip()
    from_email = (os.environ.get('MAIL_FROM_EMAIL') or os.environ.get('SMTP_USER') or '').strip()
    if resend_key and from_email:
        try:
            import urllib.request
            payload = {
                'from': from_email,
                'to': [to_email],
                'subject': subject[:200],
                'text': body_text[:20000],
            }
            if reply_to:
                payload['reply_to'] = reply_to
            req = urllib.request.Request(
                'https://api.resend.com/emails',
                data=json.dumps(payload).encode('utf-8'),
                headers={
                    'Authorization': f'Bearer {resend_key}',
                    'Content-Type': 'application/json',
                },
                method='POST',
            )
            with urllib.request.urlopen(req, timeout=12) as resp:
                if 200 <= resp.status < 300:
                    return 'sent', 'Email accepted by Resend'
            return 'failed', 'Resend rejected the email'
        except Exception as err:
            logger.warning("Resend outbound email failed: %s", err)
            return 'failed', 'Could not send via Resend'

    smtp_host = (os.environ.get('SMTP_HOST') or '').strip()
    smtp_user = (os.environ.get('SMTP_USER') or '').strip()
    smtp_pass = (os.environ.get('SMTP_PASS') or '').strip()
    if smtp_host and smtp_user and smtp_pass:
        try:
            import smtplib
            from email.message import EmailMessage
            smtp_port = int(os.environ.get('SMTP_PORT') or 587)
            msg = EmailMessage()
            msg['From'] = from_email or smtp_user
            msg['To'] = to_email
            msg['Subject'] = subject[:200]
            if reply_to:
                msg['Reply-To'] = reply_to
            msg.set_content(body_text[:20000])
            with smtplib.SMTP(smtp_host, smtp_port, timeout=12) as srv:
                srv.starttls()
                srv.login(smtp_user, smtp_pass)
                srv.send_message(msg)
            return 'sent', 'Email accepted by SMTP server'
        except Exception as err:
            logger.warning("SMTP outbound email failed: %s", err)
            return 'failed', 'Could not send via SMTP'

    return 'logged_only', 'Saved to Mail Inbox (configure RESEND_API_KEY or SMTP_* to deliver externally)'


def _mirror_mail_from_public_ticket(cursor, *, ticket_number, contact_name, contact_email, category, subject, description):
    now_ts = int(time.time())
    setup = _get_mail_setup_status(cursor)
    cat = _classify_mail_category(subject, description, category if category in _MAIL_CATEGORIES else 'grievance')
    cursor.execute(
        """INSERT INTO official_chat_mail_messages
           (thread_id, direction, from_email, from_name, to_email, subject, body_text,
            category, source, status, starred, external_id, delivery_status, created_at, updated_at)
           VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?, 'grievance_form', 'unread', 0, ?, 'received', ?, ?)""",
        (
            f"ticket-{ticket_number}",
            str(contact_email)[:180],
            str(contact_name or '')[:120],
            setup['support_email'],
            f"[{ticket_number}] {str(subject)[:160]}",
            str(description)[:20000],
            cat,
            f"ticket:{ticket_number}",
            now_ts,
            now_ts,
        ),
    )


def _serialize_mail_row(row):
    item = dict(row)
    item['starred'] = bool(item.get('starred'))
    item.pop('headers_json', None)
    return item


@chat_bp.route('/mail/inbound', methods=['POST'])
def receive_inbound_chat_mail():
    """Signed webhook for inbound email forwarders (Cloudflare Email Worker, Resend, Mailgun)."""
    import hmac
    expected = (os.environ.get('MAIL_INBOUND_WEBHOOK_SECRET') or '').strip()
    if not expected:
        return error_response("Inbound mail webhook is not configured (set MAIL_INBOUND_WEBHOOK_SECRET).", 503)
    auth_hdr = (request.headers.get('Authorization') or '').strip()
    bearer_secret = auth_hdr[7:].strip() if auth_hdr.lower().startswith('bearer ') else ''
    provided = (
        request.headers.get('X-Mail-Webhook-Secret')
        or bearer_secret
        or ''
    ).strip()
    if not provided or not hmac.compare_digest(provided, expected):
        return error_response("Unauthorized webhook request", 401)

    data = json_dict_body(request)
    from_raw = data.get('from_email') or data.get('from') or data.get('sender') or ''
    from_email = _extract_email_addr(from_raw)
    if not from_email:
        return error_response("Valid sender email is required", 400)
    from_name = str(data.get('from_name') or '').strip()[:120]
    if not from_name and '<' in str(from_raw):
        from_name = str(from_raw).split('<', 1)[0].strip().strip('"')[:120]
    to_email = _extract_email_addr(data.get('to_email') or data.get('to') or '') or 'jdlxofficial@gmail.com'
    subject = str(data.get('subject') or '(No subject)').strip()[:200] or '(No subject)'
    body_text = str(data.get('body_text') or data.get('text') or data.get('plain') or '').strip()[:20000]
    if not body_text:
        body_text = '(Empty email body)'
    external_id = str(data.get('external_id') or data.get('message_id') or '').strip()[:180] or None
    thread_id = str(data.get('thread_id') or '').strip()[:160] or f"mail-{secrets.token_hex(6)}"
    category = _classify_mail_category(subject, body_text, data.get('category'))
    now_ts = int(time.time())

    conn = get_db()
    try:
        cursor = conn.cursor()
        if external_id:
            cursor.execute("SELECT id FROM official_chat_mail_messages WHERE external_id = ? LIMIT 1", (external_id,))
            dup = cursor.fetchone()
            if dup:
                return success_response({'id': dup['id'], 'duplicate': True}, "Email already recorded")
        cursor.execute(
            """INSERT INTO official_chat_mail_messages
               (thread_id, direction, from_email, from_name, to_email, subject, body_text,
                category, source, status, starred, external_id, delivery_status, created_at, updated_at)
               VALUES (?, 'inbound', ?, ?, ?, ?, ?, ?, 'webhook', 'unread', 0, ?, 'received', ?, ?)""",
            (thread_id, from_email, from_name, to_email, subject, body_text, category, external_id, now_ts, now_ts),
        )
        mail_id = cursor.lastrowid
        conn.commit()
        return success_response({'id': mail_id, 'thread_id': thread_id}, "Inbound email saved")
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages', methods=['GET'])
@admin_token_required
def admin_list_mail_messages():
    err = _require_chat_support_admin()
    if err:
        return err
    status = (request.args.get('status') or 'all').strip().lower()
    category = (request.args.get('category') or '').strip().lower()
    q = (request.args.get('q') or '').strip()
    try:
        limit = min(max(int(request.args.get('limit', 50)), 1), 100)
    except (TypeError, ValueError):
        limit = 50
    try:
        offset = max(int(request.args.get('offset', 0)), 0)
    except (TypeError, ValueError):
        offset = 0

    if status == 'sent':
        where, params = ["direction = 'outbound'"], []
    else:
        where, params = ["direction = 'inbound'"], []
        if status == 'starred':
            where.append("starred = 1")
        elif status in _MAIL_STATUSES:
            where.append("status = ?")
            params.append(status)
        else:
            where.append("status != 'archived'")
    if category in _MAIL_CATEGORIES:
        where.append("category = ?")
        params.append(category)
    if q:
        like = f"%{q}%"
        where.append("(from_email LIKE ? OR to_email LIKE ? OR from_name LIKE ? OR subject LIKE ? OR body_text LIKE ?)")
        params.extend([like] * 5)

    where_sql = " WHERE " + " AND ".join(where)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            f"""SELECT * FROM official_chat_mail_messages
                {where_sql}
                ORDER BY updated_at DESC, id DESC
                LIMIT ? OFFSET ?""",
            (*params, limit, offset),
        )
        messages = [_serialize_mail_row(r) for r in cursor.fetchall()]
        cursor.execute(
            """SELECT
                 SUM(CASE WHEN direction = 'inbound' AND status != 'archived' THEN 1 ELSE 0 END) AS total,
                 SUM(CASE WHEN direction = 'inbound' AND status = 'unread' THEN 1 ELSE 0 END) AS unread,
                 SUM(CASE WHEN direction = 'inbound' AND starred = 1 THEN 1 ELSE 0 END) AS starred,
                 SUM(CASE WHEN direction = 'inbound' AND status = 'replied' THEN 1 ELSE 0 END) AS replied,
                 SUM(CASE WHEN direction = 'inbound' AND status = 'archived' THEN 1 ELSE 0 END) AS archived,
                 SUM(CASE WHEN direction = 'outbound' THEN 1 ELSE 0 END) AS sent
               FROM official_chat_mail_messages"""
        )
        c_row = cursor.fetchone()
        counts = {
            'total': int((c_row['total'] if c_row else 0) or 0),
            'unread': int((c_row['unread'] if c_row else 0) or 0),
            'starred': int((c_row['starred'] if c_row else 0) or 0),
            'replied': int((c_row['replied'] if c_row else 0) or 0),
            'archived': int((c_row['archived'] if c_row else 0) or 0),
            'sent': int((c_row['sent'] if c_row else 0) or 0),
        }
        return success_response({
            'messages': messages,
            'counts': counts,
            'setup': _get_mail_setup_status(cursor),
        }, "Mail inbox fetched")
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages/<int:mail_id>', methods=['GET'])
@admin_token_required
def admin_get_mail_message(mail_id):
    err = _require_chat_support_admin()
    if err:
        return err
    peek = request.args.get('peek') == '1'
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Mail message not found", 404)
        mail = _serialize_mail_row(row)
        if not peek and mail['status'] == 'unread' and mail['direction'] == 'inbound':
            now_ts = int(time.time())
            cursor.execute(
                "UPDATE official_chat_mail_messages SET status = 'read', updated_at = ? WHERE id = ?",
                (now_ts, mail_id),
            )
            conn.commit()
            mail['status'] = 'read'
            mail['updated_at'] = now_ts
        cursor.execute(
            "SELECT * FROM official_chat_mail_messages WHERE thread_id = ? ORDER BY id ASC LIMIT 200",
            (mail['thread_id'],),
        )
        mail['thread'] = [_serialize_mail_row(t) for t in cursor.fetchall()]
        return success_response(mail, "Mail fetched")
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages/<int:mail_id>', methods=['PATCH'])
@admin_token_required
def admin_update_mail_message(mail_id):
    err = _require_chat_support_admin()
    if err:
        return err
    data = json_dict_body(request)
    sets, params = [], []
    if 'status' in data:
        next_status = str(data['status'] or '').strip().lower()
        if next_status not in _MAIL_STATUSES:
            return error_response("Invalid mail status", 400)
        sets.append("status = ?")
        params.append(next_status)
    if 'starred' in data:
        sets.append("starred = ?")
        params.append(1 if data['starred'] else 0)
    if 'category' in data:
        next_cat = str(data['category'] or '').strip().lower()
        if next_cat not in _MAIL_CATEGORIES:
            return error_response("Invalid mail category", 400)
        sets.append("category = ?")
        params.append(next_cat)
    if not sets:
        return error_response("Nothing to update", 400)
    now_ts = int(time.time())
    sets.append("updated_at = ?")
    params.append(now_ts)
    params.append(mail_id)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT id FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        if not cursor.fetchone():
            return error_response("Mail message not found", 404)
        cursor.execute(f"UPDATE official_chat_mail_messages SET {', '.join(sets)} WHERE id = ?", params)
        _log_chat_admin_audit(conn, 'MAIL_UPDATED', 'chat_mail', mail_id, f"Updated mail #{mail_id}")
        conn.commit()
        cursor.execute("SELECT * FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        return success_response(_serialize_mail_row(cursor.fetchone()), "Mail updated")
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages/<int:mail_id>', methods=['DELETE'])
@admin_token_required
def admin_delete_mail_message(mail_id):
    err = _require_chat_support_admin()
    if err:
        return err
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT thread_id FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Mail message not found", 404)
        cursor.execute("DELETE FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        _log_chat_admin_audit(conn, 'MAIL_DELETED', 'chat_mail', mail_id, f"Deleted mail #{mail_id}")
        conn.commit()
        return success_response({'deleted': True}, "Mail deleted")
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages', methods=['POST'])
@admin_token_required
def admin_create_or_send_mail():
    err = _require_chat_support_admin()
    if err:
        return err
    data = json_dict_body(request)
    direction = 'outbound' if str(data.get('direction') or 'inbound').lower() == 'outbound' else 'inbound'
    subject = str(data.get('subject') or '').strip()[:200]
    body_text = str(data.get('body_text') or '').strip()[:20000]
    if not subject or not body_text:
        return error_response("Subject and message body are required", 400)
    category = _classify_mail_category(subject, body_text, data.get('category'))
    now_ts = int(time.time())

    conn = get_db()
    try:
        cursor = conn.cursor()
        setup = _get_mail_setup_status(cursor)
        if direction == 'outbound':
            to_email = _extract_email_addr(data.get('to_email') or '')
            if not to_email:
                return error_response("Valid recipient email is required", 400)
            from_email = setup['support_email']
            from_name = 'JDLX Support Team'
            delivery_status, delivery_note = _send_outbound_email(to_email, subject, body_text, reply_to=from_email)
            status = 'replied' if delivery_status == 'sent' else 'read'
            source = 'compose'
        else:
            from_email = _extract_email_addr(data.get('from_email') or '')
            if not from_email:
                return error_response("Valid sender email is required", 400)
            from_name = str(data.get('from_name') or '').strip()[:120]
            to_email = setup['support_email']
            delivery_status, delivery_note = 'received', 'Logged manually'
            status = 'unread'
            source = 'manual'

        thread_id = f"mail-{secrets.token_hex(6)}"
        cursor.execute(
            """INSERT INTO official_chat_mail_messages
               (thread_id, direction, from_email, from_name, to_email, subject, body_text,
                category, source, status, starred, delivery_status, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)""",
            (thread_id, direction, from_email, from_name, to_email, subject, body_text, category, source, status, delivery_status, now_ts, now_ts),
        )
        mail_id = cursor.lastrowid
        _log_chat_admin_audit(conn, 'MAIL_CREATED', 'chat_mail', mail_id, f"{direction} mail: {subject[:60]}")
        conn.commit()
        cursor.execute("SELECT * FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        return success_response(
            {'message': _serialize_mail_row(cursor.fetchone()), 'delivery_note': delivery_note},
            delivery_note,
        )
    finally:
        conn.close()


@chat_bp.route('/admin/mail/messages/<int:mail_id>/reply', methods=['POST'])
@admin_token_required
def admin_reply_mail_message(mail_id):
    err = _require_chat_support_admin()
    if err:
        return err
    data = json_dict_body(request)
    body_text = str(data.get('body_text') or '').strip()[:20000]
    if not body_text:
        return error_response("Reply text cannot be empty", 400)
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT * FROM official_chat_mail_messages WHERE id = ?", (mail_id,))
        orig = cursor.fetchone()
        if not orig:
            return error_response("Original mail not found", 404)
        setup = _get_mail_setup_status(cursor)
        to_email = orig['to_email'] if orig['direction'] == 'outbound' else orig['from_email']
        subj = orig['subject'] if str(orig['subject']).lower().startswith('re:') else f"Re: {orig['subject']}"
        delivery_status, delivery_note = _send_outbound_email(to_email, subj, body_text, reply_to=setup['support_email'])
        now_ts = int(time.time())
        cursor.execute(
            """INSERT INTO official_chat_mail_messages
               (thread_id, direction, from_email, from_name, to_email, subject, body_text,
                category, source, status, starred, delivery_status, created_at, updated_at)
               VALUES (?, 'outbound', ?, 'JDLX Support Team', ?, ?, ?, ?, 'reply', ?, 0, ?, ?, ?)""",
            (orig['thread_id'], setup['support_email'], to_email, subj[:200], body_text, orig['category'],
             'read' if delivery_status == 'failed' else 'replied', delivery_status, now_ts, now_ts),
        )
        # Keep failed attempts in the thread without marking the request answered.
        # A deliberate offline reply log remains a valid support workflow.
        if delivery_status != 'failed':
            cursor.execute(
                "UPDATE official_chat_mail_messages SET status = 'replied', updated_at = ? WHERE id = ?",
                (now_ts, mail_id),
            )
        _log_chat_admin_audit(conn, 'MAIL_REPLIED', 'chat_mail', mail_id, f"Replied to mail #{mail_id} ({delivery_status})")
        conn.commit()
        cursor.execute(
            "SELECT * FROM official_chat_mail_messages WHERE thread_id = ? ORDER BY id ASC LIMIT 200",
            (orig['thread_id'],),
        )
        return success_response(
            {
                'thread': [_serialize_mail_row(t) for t in cursor.fetchall()],
                'delivery_status': delivery_status,
                'delivery_note': delivery_note,
            },
            delivery_note,
        )
    finally:
        conn.close()


# ── In-Chat Animated GIF Proxy (Tenor / GIPHY, SSRF-safe CDN fetch) ─────────

@chat_bp.route('/gifs/search', methods=['GET'])
@chat_token_required
def chat_gifs_search():
    from gif_service import search_gifs
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("gif_search", f"user_{my_id}", max_requests=60, window_seconds=60):
        return error_response("Too many GIF searches. Please wait a moment.", 429)
    q = (request.args.get('q') or '').strip()[:80]
    try:
        limit = min(max(int(request.args.get('limit', 24)), 1), 36)
    except (TypeError, ValueError):
        limit = 24
    # No user ID, room ID, or chat text is forwarded to the GIF provider.
    result = search_gifs(query=q, limit=limit)
    return success_response(result, "GIFs fetched")


@chat_bp.route('/gifs/fetch', methods=['GET'])
@chat_token_required
def chat_gifs_fetch():
    from flask import Response
    from gif_service import fetch_gif_bytes
    my_id = request.chat_user['user_id']
    if not check_chat_rate_limit("gif_fetch", f"user_{my_id}", max_requests=30, window_seconds=60):
        return error_response("Too many GIF downloads. Please wait a moment.", 429)
    raw_url = (request.args.get('url') or '').strip()
    if not raw_url:
        return error_response("GIF URL is required", 400)
    data, err = fetch_gif_bytes(raw_url)
    if err:
        return error_response(err, 400)
    resp = Response(data, mimetype='image/gif')
    resp.headers['Cache-Control'] = 'private, max-age=3600'
    return resp
