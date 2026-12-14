"""Standalone WSGI entrypoint for JDLX Chat.

Deploy this file as a separate web service.  It shares the existing Turso
database and JWT secret, but only registers chat routes and chat-only OAuth.
The storefront/admin/warehouse app keeps its own entrypoint and can keep its
chat fallback enabled until the new URL is verified.
"""

import gzip
import hashlib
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

from flask import Flask, Response, abort, jsonify, request, send_from_directory
from flask_cors import CORS
from werkzeug.middleware.proxy_fix import ProxyFix

from admin_control_routes import admin_control_bp
from chat_oauth import chat_oauth_bp
from chat_routes import chat_bp
from chat_innovation_routes import chat_innovation_bp, start_reconnect_scheduler_if_needed
from database import (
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
    # 32MB global body cap: leaves multipart headroom above the 30MB video
    # per-kind cap so a max-size video upload is not rejected with a bare
    # 413 before the friendly per-kind check can respond.
    MAX_CONTENT_LENGTH=32 * 1024 * 1024,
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
    r"^https?://chat\.jdlxmobile\.in$",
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
    expose_headers=["X-Chat-Cleared-Upto"],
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
start_reconnect_scheduler_if_needed(app)


def _apply_env_overrides_from_db():
    """Re-apply panel env overrides after a redeploy (DB is the truth).

    The on-disk boot file (see database.py) covers same-deploy restarts for
    import-time constants; this covers redeploys for every runtime-read key.
    Best-effort: any failure leaves the hosting environment untouched.
    """
    try:
        from admin_control_routes import ENV_OVERRIDE_KEYS

        conn = get_db()
        try:
            conn.execute(
                """CREATE TABLE IF NOT EXISTS admin_env_overrides (
                       env_key TEXT PRIMARY KEY, env_value TEXT NOT NULL,
                       previous_value TEXT, had_previous INTEGER NOT NULL DEFAULT 0,
                       updated_by INTEGER, updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                   )"""
            )
            rows = conn.execute("SELECT env_key, env_value FROM admin_env_overrides").fetchall()
        finally:
            conn.close()
        for row in rows:
            key = row['env_key'] if hasattr(row, 'keys') else row[0]
            value = row['env_value'] if hasattr(row, 'keys') else row[1]
            if key in ENV_OVERRIDE_KEYS and isinstance(value, str) and value:
                os.environ[key] = value
    except Exception:
        pass


_apply_env_overrides_from_db()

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


@app.get("/health")
@app.get("/api/health")
def health():
    try:
        db_state = _probe_health_db()
    except Exception as exc:
        logger.warning("Chat health check DB probe warning: %s", exc)
        db_state = "unreachable"
    return jsonify({
        "status": "ok" if db_state == "ok" else "degraded",
        "service": "jdlx-chat",
        "database": db_state,
    }), 200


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
    if (request.args.get("download") or "").strip().lower() in ("1", "true", "yes"):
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


def _is_persistent_avatar_or_logo(conn, base_name):
    """True when `base_name` is actively referenced as a user/group avatar or brand logo."""
    if not base_name:
        return False
    pattern = _escape_like_contains(base_name)
    checks = (
        "SELECT 1 FROM chat_users WHERE profile_image IS NOT NULL AND profile_image LIKE ? ESCAPE '\\' LIMIT 1",
        "SELECT 1 FROM official_chat_rooms WHERE avatar IS NOT NULL AND avatar LIKE ? ESCAPE '\\' LIMIT 1",
        "SELECT 1 FROM system_settings WHERE key = 'official_chat_logo' AND value IS NOT NULL AND value LIKE ? ESCAPE '\\' LIMIT 1",
    )
    for sql in checks:
        try:
            if conn.execute(sql, (pattern,)).fetchone():
                return True
        except Exception as exc:
            if is_transient_db_error(exc):
                raise
            err_text = str(exc).lower()
            if "no such table" in err_text or "no such column" in err_text:
                continue
            raise
    return False


def _query_uploaded_media_with_retry(rel_path, base_name, *, provided_sig=None, like_fallback=False):
    """Fetch `(mime_type, data, sig_allowed)` from `uploaded_media` with transient DB retry."""
    from media_signing import verify_media_signature

    sig_valid = True
    if provided_sig:
        sig_valid = verify_media_signature(base_name, provided_sig)

    last_exc = None
    for attempt in (0, 1):
        conn = None
        try:
            conn = get_db()
            if provided_sig and not sig_valid:
                # Persistent user avatars, group icons, and chat brand logos must keep
                # loading even if their ?m= token aged past 30 days or crossed a key change.
                if not _is_persistent_avatar_or_logo(conn, base_name):
                    return None, None, False

            row = conn.execute(
                "SELECT mime_type, data FROM uploaded_media WHERE filename IN (?, ?) LIMIT 1",
                (rel_path, base_name),
            ).fetchone()
            if not row and like_fallback and base_name:
                row = conn.execute(
                    "SELECT mime_type, data FROM uploaded_media WHERE filename LIKE ? ESCAPE '\\' LIMIT 1",
                    (_escape_like_contains(base_name),),
                ).fetchone()
            if not row:
                return None, None, True
            saved_mime = _row_value(row, "mime_type", 0)
            raw_data = _row_value(row, "data", 1)
            return saved_mime, _bytes_value(raw_data) if raw_data is not None else b"", True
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
    return None, None, True


@app.route("/api/media-proxy/<path:media_ref>")
def media_proxy(media_ref):
    """Serve chat media from uploaded_media when the source host is blocked."""
    ref = (media_ref or "").strip()
    if not ref:
        abort(404)
    provided_sig = request.args.get("m")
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
    upload_folder = app.config["UPLOAD_FOLDER"]
    file_path = os.path.join(upload_folder, base_name)
    cache_control = "public, max-age=86400"

    if provided_sig:
        from media_signing import verify_media_signature
        sig_ok = verify_media_signature(base_name, provided_sig)
    else:
        sig_ok = True

    if sig_ok and os.path.isfile(file_path):
        return _build_media_disk_response(upload_folder, base_name, cache_control)

    saved_mime, data, sig_allowed = _query_uploaded_media_with_retry(
        base_name, base_name, provided_sig=provided_sig, like_fallback=False
    )
    if not sig_allowed:
        abort(403)
    if not data and os.path.isfile(file_path):
        return _build_media_disk_response(upload_folder, base_name, cache_control)
    if not data:
        abort(404)
    mime_type = (
        saved_mime
        if saved_mime in _PROXY_MIME_TYPES.values()
        else _PROXY_MIME_TYPES[ext]
    )
    return _cache_and_serve_media(
        upload_folder, base_name, file_path, data, mime_type, cache_control
    )


@app.route("/static/uploads/<path:filename>")
def serve_upload(filename):
    """Serve chat media from disk, rehydrating from uploaded_media if needed."""
    if ".." in filename.replace("\\", "/").split("/"):
        abort(404)
    ext = filename.rsplit(".", 1)[1].lower() if "." in filename else ""
    if ext not in _ALLOWED_EXTENSIONS:
        abort(403)

    base_name = os.path.basename(filename)
    provided_sig = request.args.get("m")
    signed = bool(provided_sig)
    if signed:
        from media_signing import verify_media_signature
        sig_ok = verify_media_signature(base_name, provided_sig)
    else:
        sig_ok = True

    upload_folder = app.config["UPLOAD_FOLDER"]
    file_path = os.path.join(upload_folder, filename)
    disk_cache_control = "public, max-age=31536000, immutable" if (signed and sig_ok) else "public, max-age=86400"
    if sig_ok and os.path.isfile(file_path):
        return _build_media_disk_response(upload_folder, filename, disk_cache_control)

    saved_mime, data, sig_allowed = _query_uploaded_media_with_retry(
        filename, base_name, provided_sig=provided_sig, like_fallback=True
    )
    if not sig_allowed:
        abort(403)
    if not data and os.path.isfile(file_path):
        return _build_media_disk_response(upload_folder, filename, "public, max-age=86400")
    if not data:
        abort(404)
    mime_type = (
        saved_mime
        if saved_mime in set(_MEDIA_MIME_TYPES.values())
        else _MEDIA_MIME_TYPES.get(ext, "application/octet-stream")
    )
    fallback_cache_control = (
        "public, max-age=31536000, immutable" if (signed and sig_ok) else "public, max-age=86400"
    )
    return _cache_and_serve_media(
        upload_folder, filename, file_path, data, mime_type, fallback_cache_control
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
_probe_log_state = {}


def _log_scanner_probe_best_effort():
    try:
        import time as _time
        ip = (request.remote_addr or '')[:64]
        now = int(_time.time())
        state = _probe_log_state.get(ip)
        window_start = state[0] if state and now - state[0] < 300 else now
        logged = (state[1] + 1) if state and now - state[0] < 300 else 1
        if len(_probe_log_state) > 4096:
            _probe_log_state.clear()
        _probe_log_state[ip] = [window_start, logged]
        if logged > 5:
            return
        from database import get_db as _get_db
        conn = _get_db()
        try:
            conn.execute(
                """INSERT INTO official_chat_security_events
                   (user_id, event_type, details, ip_address, user_agent)
                   VALUES (NULL, 'scanner_probe', ?, ?, ?)""",
                (
                    f"{request.method} {request.path}"[:300],
                    ip,
                    (request.headers.get('User-Agent') or '')[:120],
                ),
            )
            conn.commit()
        finally:
            conn.close()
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
# Reads are cached 15s and fail OPEN: a DB hiccup can never lock the whole
# chat out, and the admin panel/health/branding stay reachable so the mode
# can always be switched off again from AdminPanel → Settings.
_MAINTENANCE_CACHE = {'enabled': False, 'message': '', 'expires_at': 0.0}
_MAINTENANCE_EXEMPT_PREFIXES = ('/api/chat/admin/', '/health', '/api/health')


def _maintenance_state():
    now = time.monotonic()
    if _MAINTENANCE_CACHE['expires_at'] > now:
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
        # Fail open with the last known state (or off) for a few seconds.
        enabled = bool(_MAINTENANCE_CACHE['enabled'])
        message = _MAINTENANCE_CACHE['message']
        _MAINTENANCE_CACHE['expires_at'] = now + 10
        return enabled, message
    finally:
        if conn is not None:
            try:
                conn.close()
            except Exception:
                pass
    _MAINTENANCE_CACHE.update({'enabled': enabled, 'message': message, 'expires_at': now + 15})
    return enabled, message


@app.before_request
def _enforce_maintenance_mode():
    try:
        path = request.path or ''
        if path in ('/health', '/api/health', '/api/chat/branding'):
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
