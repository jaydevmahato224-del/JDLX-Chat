"""Flask Blueprint for JDLX Vibe backend APIs & Admin Panel controls.

Registered at `/api/vibe` so it stays completely decoupled from `/api/chat/*`
database queries, maintenance checks, and messaging flows.

Security model:
- Public health endpoint returns only non-secret booleans.
- Streaming/catalogue endpoints require a valid JDLX Chat session token
  (`@chat_token_required`) and only expose published, dual-verified tracks.
- Short-lived presigned Backblaze B2 GET URLs (60-300s) enable direct browser
  Range seeking without routing full audio streams through Railway.
- Admin routes reuse `@admin_token_required` AND enforce granular server-side
  permissions (`vibe.view`, `vibe.import`, `vibe.verify_license`,
  `vibe.publish`, `vibe.delete`, `vibe.settings`).
- No user-facing download endpoint, no offline caching headers, no bulk import.
"""

from __future__ import annotations

import datetime
import hashlib
import json as _json
import logging
import os
import re
import sqlite3
import tempfile
import uuid
from urllib.parse import urlparse

from flask import Blueprint, request

from chat_routes import admin_token_required, chat_token_required
from utils.response_utils import error_response, success_response, json_dict_body
from vibe.b2_storage import BackblazeB2Client, VibeStorageError, validate_object_key
from vibe.config import (
    ALLOWED_AUDIO_MIME_TYPES,
    EXT_TO_CANONICAL_MIME,
    VibeConfigError,
    get_vibe_b2_config,
    get_vibe_db_config,
    get_vibe_openverse_config,
    get_vibe_youtube_data_config,
    missing_vibe_env_summary,
)
from vibe.db import (
    VibeDatabaseUnavailable,
    check_vibe_db_connectivity,
    execute_atomic,
    open_vibe_connection,
    row_to_dict,
)
from vibe.migrations import DEFAULT_VIBE_SETTINGS, ensure_vibe_schema_once
from vibe.openverse import (
    CURATED_DISCOVERY_PRESETS,
    OpenverseClient,
    OpenverseError,
    OpenverseLicenseError,
    OpenverseRateLimitError,
    OpenverseSSRFError,
    get_openverse_quota_snapshot,
    sniff_audio_extension,
    validate_openverse_id,
)
from vibe.incompetech import IncompetechClient
from vibe.wikimedia import ArchiveOrgClient, WikimediaCommonsClient
from vibe.permissions import USES, dual_verified_sql, grants, encode_grants, permitted_sql
from vibe.lyrics import VERSION_SQL, update_lyrics
from vibe.rate_limit import check_vibe_rate_limit, check_vibe_rate_limit_status
from vibe.youtube import (
    B2_PROVIDER,
    YOUTUBE_PROVIDER,
    extract_youtube_playlist_id,
    extract_youtube_video_id,
    is_youtube_only_track_row,
    is_youtube_track_row,
    parse_requested_providers,
    playable_track_sql,
    playback_flags,
    youtube_embed_url,
    youtube_watch_url,
)
from vibe.youtube_api import (
    YOUTUBE_BATCH_MAX_ITEMS,
    YouTubeApiError,
    YouTubeApiNotConfiguredError,
    YouTubeQuotaExceededError,
    YouTubeVideoUnavailableError,
    clean_track_description,
    fetch_youtube_playlist_video_ids,
    fetch_youtube_video_metadata,
    fetch_youtube_videos_metadata_batch,
    normalize_search_tags_list,
    normalize_search_tags_text,
)
from vibe.youtube_classifier import classify_youtube_metadata

_LANG_LABELS = {
    "hi": "Hindi",
    "en": "English",
    "pa": "Punjabi",
    "ta": "Tamil",
    "te": "Telugu",
    "bn": "Bengali",
    "mr": "Marathi",
    "gu": "Gujarati",
    "ur": "Urdu",
    "kn": "Kannada",
    "ml": "Malayalam",
    "or": "Odia",
    "as": "Assamese",
    "es": "Spanish",
    "fr": "French",
    "de": "German",
    "ja": "Japanese",
    "ko": "Korean",
}


def _language_label(raw: object) -> str | None:
    text = str(raw or "").strip()[:40]
    if not text:
        return None
    base = text.split("-", 1)[0].lower()
    return _LANG_LABELS.get(base, text)

logger = logging.getLogger("jdlx_vibe.routes")

vibe_bp = Blueprint("vibe", __name__, url_prefix="/api/vibe")

_TRACK_ID_RE = re.compile(r"^[a-zA-Z0-9_-]{8,64}$")
_SLUG_RE = re.compile(r"^[a-z0-9][a-z0-9-]{1,48}$")
_ALLOWED_REGION_TAGS = frozenset({
    "indian_independent",
    "indian_folk",
    "instrumental",
    "relaxing",
    "lofi",
    "classical",
    "electronic",
    "international",
    "other",
})
_ALLOWED_STATUS_FILTERS = frozenset({"pending_review", "approved", "published", "rejected", "archived"})
_ALLOWED_MANUAL_LICENSES = {
    "cc0": ("1.0", "https://creativecommons.org/publicdomain/zero/1.0/"),
    "pdm": ("1.0", "https://creativecommons.org/publicdomain/mark/1.0/"),
    "cc-by": ("4.0", "https://creativecommons.org/licenses/by/4.0/"),
    "original": ("1.0", ""),
}
_DEFAULT_MANUAL_LANDING_URL = "https://chat.jdlxmobile.in"
_MAX_MANUAL_DURATION_MS = 6 * 3600 * 1000
_ALLOWED_LICENSE_STATUS_UPDATES = frozenset({"verified", "rejected", "revoked"})
_ALLOWED_REVIEW_ACTIONS = frozenset({"approve", "publish", "unpublish", "reject", "archive"})
_ALLOWED_SORT_MODES = {
    "newest": "t.created_at DESC",
    "oldest": "t.created_at ASC",
    "title": "LOWER(t.title) ASC",
    "duration": "COALESCE(t.duration_ms, 0) DESC",
    "featured": "COALESCE(t.is_featured, 0) DESC, t.created_at DESC",
}
_NO_STORE_HEADERS = {
    "Cache-Control": "private, no-store, max-age=0",
    "Pragma": "no-cache",
    "X-Content-Type-Options": "nosniff",
}

# Granular server-side RBAC matrix for JDLX Vibe admin panel operations.
_VIBE_PERMISSION_ROLES: dict[str, frozenset[str]] = {
    "vibe.view": frozenset({"super_admin", "admin", "manager", "support_admin"}),
    "vibe.import": frozenset({"super_admin", "admin", "manager"}),
    "vibe.verify_license": frozenset({"super_admin", "admin", "manager"}),
    "vibe.publish": frozenset({"super_admin", "admin", "manager"}),
    "vibe.delete": frozenset({"super_admin", "admin"}),
    "vibe.settings": frozenset({"super_admin", "admin"}),
}

_DEFAULT_SETTINGS_MAP = dict(DEFAULT_VIBE_SETTINGS)


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _utc_day() -> str:
    return datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")


def _admin_role() -> str:
    admin_user = getattr(request, "admin_user", None) or {}
    return str(admin_user.get("role") or "").strip().lower()


def _admin_id() -> int:
    admin_user = getattr(request, "admin_user", None) or {}
    try:
        return int(admin_user.get("user_id") or admin_user.get("sub") or 0)
    except (TypeError, ValueError):
        return 0


def _admin_permissions(role: str | None = None) -> list[str]:
    r = (role if role is not None else _admin_role()).strip().lower()
    return sorted([perm for perm, roles in _VIBE_PERMISSION_ROLES.items() if r in roles])


def _require_vibe_permission(perm: str):
    allowed = _VIBE_PERMISSION_ROLES.get(perm, frozenset())
    if _admin_role() not in allowed:
        return error_response(f"Insufficient admin permissions ({perm} required)", 403)
    return None


def _chat_user_id() -> str:
    chat_user = getattr(request, "chat_user", None) or {}
    uid = chat_user.get("user_id") or chat_user.get("id")
    return str(uid or "anon")


def _valid_track_id(track_id: str) -> str | None:
    raw = str(track_id or "").strip()
    return raw if _TRACK_ID_RE.match(raw) else None


def _valid_https_url_or_none(raw_url: str | None) -> str | None:
    if raw_url is None:
        return None
    val = str(raw_url).strip()
    if not val:
        return None
    if len(val) > 400:
        raise ValueError("URL is too long")
    parsed = urlparse(val)
    if parsed.scheme != "https" or not parsed.hostname or parsed.username or parsed.password:
        raise ValueError("Artwork URL must be a valid HTTPS URL")
    return val


def _attach_no_store(response_tuple):
    resp, code = response_tuple
    for key, val in _NO_STORE_HEADERS.items():
        resp.headers[key] = val
    return resp, code


def _format_reset_duration(seconds: int) -> str:
    secs = max(1, int(seconds))
    if secs < 60:
        return f"{secs}s"
    if secs < 3600:
        return f"{(secs + 59) // 60} min"
    hours, rem_mins = divmod(secs // 60, 60)
    return f"{hours}h {rem_mins}m" if rem_mins else f"{hours}h"


def _seconds_until_next_utc_day() -> tuple[int, str]:
    now = datetime.datetime.now(datetime.timezone.utc)
    tomorrow = (now + datetime.timedelta(days=1)).replace(hour=0, minute=0, second=0, microsecond=0)
    return max(1, int((tomorrow - now).total_seconds())), tomorrow.isoformat().replace("+00:00", "Z")


def _stream_rate_limit_response(
    base_message: str,
    retry_after_seconds: int,
    *,
    limit_type: str,
    reset_at: str | None = None,
):
    secs = max(1, int(retry_after_seconds))
    if not reset_at:
        reset_at = (
            datetime.datetime.now(datetime.timezone.utc) + datetime.timedelta(seconds=secs)
        ).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    resp, code = _attach_no_store(
        error_response(
            f"{base_message} Try again in {_format_reset_duration(secs)}.",
            429,
            data={
                "retry_after_seconds": secs,
                "reset_at": reset_at,
                "limit_type": limit_type,
            },
        )
    )
    resp.headers["Retry-After"] = str(secs)
    return resp, code


def _audit(
    conn,
    admin_id: int,
    action_type: str,
    target_entity: str,
    target_id: str | None,
    description: str,
    status: str = "ok",
) -> None:
    try:
        conn.execute(
            """
            INSERT INTO vibe_admin_audit_logs
                (admin_id, action_type, target_entity, target_id, description, status, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                int(admin_id),
                str(action_type)[:64],
                str(target_entity)[:64],
                str(target_id)[:80] if target_id else None,
                str(description)[:500],
                str(status)[:24],
                _utc_now_iso(),
            ),
        )
        conn.commit()
    except Exception as exc:
        logger.debug("Vibe audit log skipped: %s", type(exc).__name__)


def _read_settings(conn) -> dict[str, object]:
    raw = dict(_DEFAULT_SETTINGS_MAP)
    try:
        rows = conn.execute("SELECT key, value FROM vibe_settings").fetchall()
        for r in rows:
            raw[str(r[0])] = str(r[1])
    except Exception:
        pass

    def _int_val(key: str, default: int, lo: int, hi: int) -> int:
        try:
            return max(lo, min(hi, int(raw.get(key, default))))
        except (TypeError, ValueError):
            return default

    return {
        "vibe_enabled": raw.get("vibe_enabled", "true").lower() == "true",
        "imports_enabled": raw.get("imports_enabled", "true").lower() == "true",
        "catalogue_visibility": "hidden" if raw.get("catalogue_visibility") == "hidden" else "authenticated",
        "maintenance_mode": raw.get("maintenance_mode", "false").lower() == "true",
        "maintenance_message": str(raw.get("maintenance_message") or "")[:240],
        "stream_rate_per_min": _int_val("stream_rate_per_min", 20, 1, 120),
        "stream_rate_per_hour": _int_val("stream_rate_per_hour", 120, 10, 1000),
        "daily_egress_cap_mb": _int_val("daily_egress_cap_mb", 900, 50, 10000),
        "max_import_mb": _int_val("max_import_mb", 50, 1, 50),
    }


def _vibe_unavailable_response(settings: dict[str, object]):
    if not settings["vibe_enabled"]:
        return _attach_no_store(error_response("JDLX Vibe is temporarily disabled.", 503))
    if settings["maintenance_mode"]:
        msg = settings["maintenance_message"] or "JDLX Vibe is undergoing maintenance. Please try again shortly."
        return _attach_no_store(error_response(msg, 503))
    if settings["catalogue_visibility"] == "hidden":
        return _attach_no_store(error_response("JDLX Vibe catalogue is temporarily hidden.", 503))
    return None


def _resolve_client_providers(raw_providers=None, *, flags=None):
    """Resolve effective `(allow_b2, allow_youtube)` for a request.

    Legacy callers are audio-only and get no results in YouTube-only mode.
    YouTube tracks are eligible only when the caller explicitly advertises
    `youtube` AND `music_youtube` is enabled AND context permits it.
    """
    requested = parse_requested_providers(raw_providers)
    if flags is None:
        flags = playback_flags()
    allow_b2 = B2_PROVIDER in requested and not flags["vibe_youtube_only"]
    allow_youtube = YOUTUBE_PROVIDER in requested and flags["music_youtube"]
    return allow_b2, allow_youtube


def _public_track_payload(row_dict: dict) -> dict:
    """Strictly omit private B2 object keys and internal admin fields."""
    is_yt = is_youtube_only_track_row(row_dict)
    payload = {
        "id": row_dict.get("id"),
        "title": row_dict.get("title"),
        "artist_name": row_dict.get("artist_name"),
        "album_title": row_dict.get("album_title"),
        "genre": row_dict.get("genre"),
        "mood": row_dict.get("mood"),
        "language": row_dict.get("language"),
        "region_tag": row_dict.get("region_tag"),
        "category_slug": row_dict.get("category_slug"),
        "is_featured": bool(row_dict.get("is_featured")),
        "duration_ms": row_dict.get("duration_ms"),
        "cover_url": row_dict.get("cover_url"),
        "published_at": row_dict.get("published_at"),
        "playback_provider": YOUTUBE_PROVIDER if is_yt else B2_PROVIDER,
        "license": {
            "code": row_dict.get("license_code"),
            "version": row_dict.get("license_version"),
            "url": row_dict.get("license_url"),
            "attribution": row_dict.get("attribution_text"),
            "source_name": row_dict.get("source_name"),
            "source_landing_url": row_dict.get("source_landing_url"),
        },
        "permissions": grants(row_dict.get("usage_mask", 1) if row_dict.get("dual_verified")
                              else row_dict.get("usage_mask", 1) & 1),
        "streaming_policy": {
            "mode": "online_only",
            "download_allowed": False,
            "offline_allowed": False,
            "range_supported": not is_yt,
        },
    }
    if is_yt:
        payload["youtube_video_id"] = row_dict.get("source_track_id")
    return payload


def _open_ready_vibe_db():
    ensure_vibe_schema_once()
    return open_vibe_connection()


def _parse_pagination(default_limit: int = 20, max_limit: int = 50) -> tuple[int, int]:
    try:
        page = max(1, min(200, int(request.args.get("page", 1))))
    except (TypeError, ValueError):
        page = 1
    try:
        limit = max(1, min(max_limit, int(request.args.get("limit", default_limit))))
    except (TypeError, ValueError):
        limit = default_limit
    return page, limit


def _perform_single_openverse_import(
    conn,
    *,
    openverse_id: str,
    admin_id: int,
    region_tag: str = "other",
    mood: str | None = None,
    genre: str | None = None,
    language: str | None = None,
    category_slug: str | None = None,
    job_id: str | None = None,
):
    """Shared controlled single-track import routine (used by import & safe retry)."""
    settings = _read_settings(conn)
    if not settings["imports_enabled"]:
        return _attach_no_store(error_response("Music imports are currently paused in Vibe Settings.", 403))

    b2_cfg = get_vibe_b2_config()
    if not b2_cfg.is_configured:
        return _attach_no_store(error_response("Backblaze B2 is not configured yet.", 503))

    max_import_bytes = min(b2_cfg.max_import_bytes, int(settings["max_import_mb"]) * 1024 * 1024)
    existing = conn.execute(
        "SELECT id, status FROM vibe_tracks WHERE source_provider = 'openverse' AND source_track_id = ? LIMIT 1",
        (openverse_id,),
    ).fetchone()
    if existing:
        return _attach_no_store(
            error_response(
                "Track already imported",
                409,
                data={"track_id": existing[0], "status": existing[1]},
            )
        )

    now = _utc_now_iso()
    if job_id:
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'verifying', error_message = NULL, updated_at = ? WHERE id = ?",
            (now, job_id),
        )
    else:
        job_id = str(uuid.uuid4())
        conn.execute(
            """
            INSERT INTO vibe_import_jobs
                (id, provider, provider_track_id, requested_by_admin_id, state, bytes_downloaded, created_at, updated_at)
            VALUES (?, 'openverse', ?, ?, 'verifying', 0, ?, ?)
            """,
            (job_id, openverse_id, admin_id, now, now),
        )
    conn.commit()

    uploaded_key: str | None = None
    tmp_path: str | None = None
    b2 = BackblazeB2Client(b2_cfg)
    try:
        conn.close()
        conn = None
        ov = OpenverseClient()
        meta = ov.get_track(openverse_id)
        license_check = ov.verify_source_license(meta)

        conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'importing', updated_at = ? WHERE id = ?",
            (_utc_now_iso(), job_id),
        )
        conn.commit()
        conn.close()
        conn = None

        tmp_path, size_bytes, audio_sha256, ext, mime_type = ov.download_verified_audio_to_tempfile(
            meta["audio_url"],
            max_bytes=max_import_bytes,
        )

        # Duplicate audio content check via SHA-256 before uploading to B2.
        conn = _open_ready_vibe_db()
        dup_hash = conn.execute(
            "SELECT id, status, title FROM vibe_tracks WHERE audio_sha256 = ? LIMIT 1",
            (audio_sha256,),
        ).fetchone()
        if dup_hash:
            conn.execute(
                "UPDATE vibe_import_jobs SET state = 'rejected', error_message = ?, updated_at = ? WHERE id = ?",
                ("Duplicate audio content detected (SHA-256 match)", _utc_now_iso(), job_id),
            )
            conn.commit()
            _audit(conn, admin_id, "vibe_track_import", "vibe_track", dup_hash[0], f"Blocked duplicate SHA-256 for {openverse_id}", status="rejected")
            return _attach_no_store(
                error_response(
                    "Duplicate audio content already exists in catalogue",
                    409,
                    data={"track_id": dup_hash[0], "status": dup_hash[1]},
                )
            )
        conn.close()
        conn = None

        track_id = str(uuid.uuid4())
        dt = datetime.datetime.now(datetime.timezone.utc)
        object_key = f"tracks/{dt.year:04d}/{dt.month:02d}/{track_id}.{ext}"
        uploaded = b2.put_audio_file(
            object_key,
            tmp_path,
            size_bytes,
            audio_sha256,
            mime_type,
            metadata={
                "vibe-track-id": track_id,
                "source-provider": "openverse",
                "license": license_check["license_code"],
            },
        )
        uploaded_key = uploaded["object_key"]

        conn = _open_ready_vibe_db()
        now_done = _utc_now_iso()
        license_id = str(uuid.uuid4())
        safe_meta_subset = {
            "openverse_id": meta["openverse_id"],
            "source": meta["source"],
            "provider": meta["provider"],
            "license": meta["license"],
            "license_version": meta["license_version"],
            "license_url": meta["license_url"],
            "foreign_landing_url": meta["foreign_landing_url"],
            "filetype": meta["filetype"],
            "duration_ms": meta["duration_ms"],
            "tags": meta["tags"],
            "landing_checked": license_check["landing_checked"],
            "landing_mentions_pd": license_check["landing_mentions_pd"],
        }

        conn.execute(
            """
            INSERT INTO vibe_tracks (
                id, title, artist_name, album_title, genre, mood, language, region_tag,
                category_slug, is_featured, rights_holder, composition_verified, recording_verified,
                duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
                audio_sha256, audio_etag, cover_url, source_provider, source_track_id,
                source_url, source_landing_url, status, is_active, submitted_by_admin_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, NULL, 'openverse', ?, ?, ?, 'pending_review', 1, ?, ?, ?)
            """,
            (
                track_id,
                meta["title"],
                meta["creator"] or None,
                genre,
                mood,
                language,
                region_tag,
                category_slug,
                meta["creator"] or None,
                meta["duration_ms"],
                uploaded["object_key"],
                uploaded["content_type"],
                uploaded["size_bytes"],
                uploaded["sha256"],
                uploaded["etag"],
                openverse_id,
                f"https://api.openverse.org/v1/audio/{openverse_id}/",
                license_check["source_landing_url"],
                admin_id,
                now_done,
                now_done,
            ),
        )
        conn.execute(
            """
            INSERT INTO vibe_track_licenses (
                id, track_id, license_code, license_version, license_url, license_status,
                source_provider, source_name, source_landing_url, source_audio_url_host,
                creator_name, creator_url, rights_holder, composition_verified, recording_verified,
                attribution_text, verification_notes, raw_metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unverified', 'openverse', ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?)
            """,
            (
                license_id,
                track_id,
                license_check["license_code"],
                license_check["license_version"] or None,
                license_check["license_url"],
                meta["source"] or None,
                license_check["source_landing_url"],
                meta["audio_url_host"] or None,
                meta["creator"] or None,
                meta["creator_url"] or None,
                meta["creator"] or None,
                meta["attribution"] or None,
                license_check["verification_notes"],
                _json.dumps(safe_meta_subset),
                now_done,
                now_done,
            ),
        )
        conn.execute(
            """
            UPDATE vibe_import_jobs
            SET track_id = ?, state = 'awaiting_approval', bytes_downloaded = ?, error_message = NULL, updated_at = ?
            WHERE id = ?
            """,
            (track_id, uploaded["size_bytes"], now_done, job_id),
        )
        conn.commit()
        _audit(conn, admin_id, "vibe_track_import", "vibe_track", track_id, f"Imported Openverse {openverse_id} as pending_review")
        return _attach_no_store(
            success_response(
                {
                    "track_id": track_id,
                    "job_id": job_id,
                    "status": "pending_review",
                    "license_status": "unverified",
                    "size_bytes": uploaded["size_bytes"],
                    "mime_type": uploaded["content_type"],
                    "landing_checked": license_check["landing_checked"],
                    "landing_mentions_pd": license_check["landing_mentions_pd"],
                },
                message="Track imported for admin license verification and approval",
                code=201,
            )
        )
    except (OpenverseLicenseError, OpenverseSSRFError) as exc:
        if conn is None:
            conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'rejected', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:300], _utc_now_iso(), job_id),
        )
        conn.commit()
        _audit(conn, admin_id, "vibe_track_import", "openverse", openverse_id, str(exc)[:200], status="rejected")
        return _attach_no_store(error_response(str(exc), 400))
    except OpenverseRateLimitError as exc:
        if conn is None:
            conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:300], _utc_now_iso(), job_id),
        )
        conn.commit()
        return _attach_no_store(error_response(str(exc), 429))
    except (OpenverseError, VibeStorageError, sqlite3.IntegrityError) as exc:
        if uploaded_key:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s after import error", uploaded_key)
        if conn is None:
            conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:300] or type(exc).__name__, _utc_now_iso(), job_id),
        )
        conn.commit()
        _audit(conn, admin_id, "vibe_track_import", "openverse", openverse_id, type(exc).__name__, status="failed")
        return _attach_no_store(error_response(str(exc), 400))
    except VibeDatabaseUnavailable:
        if uploaded_key:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s after DB error", uploaded_key)
        raise
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Public health (non-secret booleans only)
# ---------------------------------------------------------------------------

@vibe_bp.get("/health")
def vibe_health():
    db_ok = False
    b2_ok = False
    vibe_enabled = True
    maintenance_mode = False
    try:
        db_ok = get_vibe_db_config().is_configured
    except VibeConfigError:
        db_ok = False
    try:
        b2_ok = get_vibe_b2_config().is_configured
    except VibeConfigError:
        b2_ok = False
    if db_ok:
        conn = None
        try:
            conn = _open_ready_vibe_db()
            settings = _read_settings(conn)
            vibe_enabled = bool(settings["vibe_enabled"])
            maintenance_mode = bool(settings["maintenance_mode"])
        except Exception:
            pass
        finally:
            if conn is not None:
                conn.close()
    status = "ok" if (db_ok and b2_ok and vibe_enabled and not maintenance_mode) else ("maintenance" if maintenance_mode else ("disabled" if not vibe_enabled else "not_configured"))
    return _attach_no_store(
        success_response(
            {
                "service": "jdlx-vibe",
                "status": status,
                "database_configured": db_ok,
                "storage_configured": b2_ok,
                "vibe_enabled": vibe_enabled,
                "maintenance_mode": maintenance_mode,
                "streaming_mode": "online_only",
            },
            message="JDLX Vibe status",
        )
    )


# ---------------------------------------------------------------------------
# Authenticated listener endpoints (published, license-verified tracks only)
# ---------------------------------------------------------------------------

def _load_enabled_categories_safe(conn=None) -> list[dict]:
    """Read enabled Vibe categories for metadata auto-routing; return [] on error."""
    own_conn = False
    try:
        if conn is None:
            conn = _open_ready_vibe_db()
            own_conn = True
        rows = conn.execute(
            "SELECT slug, name, region_tag FROM vibe_categories WHERE is_enabled = 1 ORDER BY sort_order ASC, name ASC"
        ).fetchall()
        return [row_to_dict(r) for r in rows]
    except Exception:
        return []
    finally:
        if own_conn and conn is not None:
            conn.close()


def _parse_duration_bounds() -> tuple[int | None, int | None]:
    """Parse optional min/max duration filters in ms (0..24h), ignoring invalid input."""
    def _parse(name: str) -> int | None:
        raw = request.args.get(name)
        if raw is None or str(raw).strip() == "":
            return None
        try:
            val = int(raw)
        except (TypeError, ValueError):
            return None
        return max(0, min(86_400_000, val))

    return _parse("min_duration_ms"), _parse("max_duration_ms")


@vibe_bp.get("/categories")
@chat_token_required
def list_public_categories():
    """Return only enabled categories that contain published, verified tracks."""
    allow_b2, allow_youtube = _resolve_client_providers(request.args.get("providers"))
    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        blocked = _vibe_unavailable_response(settings)
        if blocked:
            return blocked
        media_sql = playable_track_sql("t", allow_b2=allow_b2, allow_youtube=allow_youtube)
        min_dur, max_dur = _parse_duration_bounds()
        dur_clauses = []
        dur_params: list[object] = []
        if min_dur is not None:
            dur_clauses.append("t.duration_ms >= ?")
            dur_params.append(min_dur)
        if max_dur is not None:
            dur_clauses.append("(t.duration_ms IS NULL OR t.duration_ms <= ?)")
            dur_params.append(max_dur)
        dur_sql = (" AND " + " AND ".join(dur_clauses)) if dur_clauses else ""
        rows = conn.execute(
            f"""
            SELECT c.id, c.name, c.slug, c.region_tag, c.description, c.sort_order, c.is_featured,
                   COUNT(t.id) AS published_count
            FROM vibe_categories c
            INNER JOIN vibe_tracks t
                ON (t.category_slug = c.slug OR (t.category_slug IS NULL AND t.region_tag = c.region_tag))
                AND t.status = 'published' AND t.is_active = 1 AND {media_sql}{dur_sql}
            INNER JOIN vibe_track_licenses l
                ON l.track_id = t.id AND l.license_status = 'verified'
                AND {dual_verified_sql('l')} AND (l.usage_mask & 1) = 1
            WHERE c.is_enabled = 1
            GROUP BY c.id
            HAVING COUNT(t.id) > 0
            ORDER BY c.is_featured DESC, c.sort_order ASC, c.name ASC
            """,
            tuple(dur_params),
        ).fetchall()
        return _attach_no_store(success_response({"categories": [row_to_dict(r) for r in rows]}))
    except (VibeConfigError, VibeDatabaseUnavailable):
        return _attach_no_store(error_response("JDLX Vibe categories are temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/tracks")
@chat_token_required
def list_published_tracks():
    uid = _chat_user_id()
    if not check_vibe_rate_limit("vibe_list", uid, max_requests=60, window_seconds=60):
        return _attach_no_store(error_response("Too many requests. Please slow down.", 429))

    page, limit = _parse_pagination()
    offset = (page - 1) * limit
    clauses = [
        "t.status = 'published'",
        "t.is_active = 1",
        "l.license_status = 'verified'",
        dual_verified_sql("l"),
    ]
    params: list[object] = []
    if "ids" in request.args:
        ids = request.args.get("ids", "").split(",")
        if len(ids) > 100 or not all(_valid_track_id(i) for i in ids):
            return _attach_no_store(error_response("Invalid track list", 400))
        clauses.append("t.id IN (" + ",".join("?" for _ in ids) + ")")
        params.extend(ids)
    allow_b2, allow_youtube = _resolve_client_providers(request.args.get("providers"))
    clauses.append(playable_track_sql("t", allow_b2=allow_b2, allow_youtube=allow_youtube))
    use = request.args.get("use")
    if use:
        if use not in USES:
            return _attach_no_store(error_response("Unsupported music use", 400))
        clauses.append(permitted_sql(use, allow_b2=allow_b2, allow_youtube=allow_youtube))
    if use == "listen" and request.args.get("lyrics") == "1":
        clauses.append(f"{VERSION_SQL} IS NOT NULL")
    clauses.append("(l.usage_mask & 1) = 1")

    min_dur, max_dur = _parse_duration_bounds()
    if min_dur is not None:
        clauses.append("t.duration_ms >= ?")
        params.append(min_dur)
    if max_dur is not None:
        clauses.append("(t.duration_ms IS NULL OR t.duration_ms <= ?)")
        params.append(max_dur)

    region_tag = (request.args.get("region_tag") or "").strip().lower()
    if region_tag in _ALLOWED_REGION_TAGS:
        clauses.append("t.region_tag = ?")
        params.append(region_tag)

    category_slug = (request.args.get("category") or "").strip().lower()
    if _SLUG_RE.match(category_slug):
        clauses.append(
            "(t.category_slug = ? OR (t.category_slug IS NULL AND t.region_tag = "
            "(SELECT region_tag FROM vibe_categories WHERE slug = ? LIMIT 1)))"
        )
        params.extend([category_slug, category_slug])

    genre = (request.args.get("genre") or "").strip()[:40]
    if genre:
        clauses.append("LOWER(COALESCE(t.genre, '')) = LOWER(?)")
        params.append(genre)

    mood = (request.args.get("mood") or "").strip()[:40]
    if mood:
        clauses.append("LOWER(COALESCE(t.mood, '')) = LOWER(?)")
        params.append(mood)

    q = (request.args.get("q") or "").strip()[:80]
    search_rank = ""
    search_rank_params: list[object] = []
    if q:
        like = f"%{q}%"
        clauses.append(
            "("
            "LOWER(t.title) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.artist_name, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.album_title, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.genre, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.mood, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.language, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.search_tags, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.description, '')) LIKE LOWER(?)"
            ")"
        )
        params.extend([like] * 8)
        search_rank = (
            "CASE "
            "WHEN LOWER(t.title) LIKE LOWER(?) OR LOWER(COALESCE(t.artist_name, '')) LIKE LOWER(?) THEN 0 "
            "WHEN LOWER(COALESCE(t.search_tags, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.album_title, '')) LIKE LOWER(?) "
            "OR LOWER(COALESCE(t.genre, '')) LIKE LOWER(?) OR LOWER(COALESCE(t.mood, '')) LIKE LOWER(?) "
            "OR LOWER(COALESCE(t.language, '')) LIKE LOWER(?) THEN 1 "
            "ELSE 2 END,"
        )
        search_rank_params = [like] * 7

    # Rank tagged recommendations without excluding the rest of the catalogue.
    recommendation = (request.args.get("recommend") or "").lower().strip()[:40]
    rank = search_rank
    rank_params: list[object] = list(search_rank_params)
    # Home can request a blend of catalogue tags, artists and credits. Rank
    # before LIMIT so an older match is reachable even after a bulk upload.
    # ID breaks ties consistently across pages without favouring new releases.
    mix = list(dict.fromkeys(term.strip().lower()[:64] for term in request.args.getlist("mix")[:6]
                             if term.strip()))
    ordering = "COALESCE(t.is_featured, 0) DESC, t.published_at DESC, t.created_at DESC"
    if mix:
        term_score = (
            "CASE WHEN ? IN (LOWER(t.artist_name), LOWER(t.album_title)) THEN 3 "
            "WHEN INSTR(LOWER(t.title), ?) > 0 THEN 2 "
            "WHEN ? IN (LOWER(t.genre), LOWER(t.mood), t.category_slug, t.region_tag) THEN 1 ELSE 0 END"
        )
        ordering = "(" + " + ".join([term_score] * len(mix)) + ") DESC, t.id"
        for term in mix:
            rank_params.extend((term, term, term))
    elif recommendation:
        rank += "CASE WHEN LOWER(t.mood) LIKE ? OR LOWER(t.genre) LIKE ? OR t.region_tag = ? THEN 0 ELSE 1 END,"
        rank_params.extend((f"%{recommendation}%", f"%{recommendation}%", recommendation))
    elif request.args.get("discovery") == "1" and not q:
        # Interleave artists across the entire catalogue, then vary categories
        # within each round. Stable IDs keep Load more on the same ordering.
        ordering = (
            "ROW_NUMBER() OVER (PARTITION BY LOWER(TRIM(t.artist_name)) "
            "ORDER BY COALESCE(t.is_featured, 0) DESC, t.id), "
            "ROW_NUMBER() OVER (PARTITION BY COALESCE(t.category_slug, t.genre, t.region_tag) "
            "ORDER BY COALESCE(t.is_featured, 0) DESC, t.id), "
            "COALESCE(t.is_featured, 0) DESC, t.id"
        )
    params.extend(rank_params)
    where_sql = " AND ".join(clauses)
    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        blocked = _vibe_unavailable_response(settings)
        if blocked:
            return blocked

        rows = conn.execute(
            f"""
            SELECT t.id, t.title, t.artist_name, t.album_title, t.genre, t.mood,
                   t.language, t.region_tag, t.category_slug, COALESCE(t.is_featured, 0) AS is_featured,
                   t.duration_ms, t.cover_url, t.published_at,
                   t.source_provider, t.source_track_id, t.audio_object_key,
                   l.license_code, l.license_version, l.license_url, l.attribution_text,
                   l.source_name, l.source_landing_url, l.usage_mask,
                   (l.composition_verified AND l.recording_verified) AS dual_verified
            FROM vibe_tracks t
            INNER JOIN vibe_track_licenses l
                ON l.track_id = t.id AND l.license_status = 'verified'
            WHERE {where_sql}
            ORDER BY {rank} {ordering}
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()
        items = [_public_track_payload(row_to_dict(r)) for r in rows]
        return _attach_no_store(success_response({"tracks": items, "page": page, "limit": limit}))
    except VibeConfigError:
        return _attach_no_store(error_response("JDLX Vibe catalogue is not configured yet.", 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe catalogue is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/tracks/<track_id>")
@chat_token_required
def get_published_track(track_id: str):
    uid = _chat_user_id()
    if not check_vibe_rate_limit("vibe_detail", uid, max_requests=60, window_seconds=60):
        return _attach_no_store(error_response("Too many requests. Please slow down.", 429))

    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    allow_b2, allow_youtube = _resolve_client_providers(request.args.get("providers"))
    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        blocked = _vibe_unavailable_response(settings)
        if blocked:
            return blocked

        media_sql = playable_track_sql("t", allow_b2=allow_b2, allow_youtube=allow_youtube)
        row = conn.execute(
            f"""
            SELECT t.id, t.title, t.artist_name, t.album_title, t.genre, t.mood,
                   t.language, t.region_tag, t.category_slug, COALESCE(t.is_featured, 0) AS is_featured,
                   t.duration_ms, t.cover_url, t.published_at,
                   t.source_provider, t.source_track_id, t.audio_object_key,
                   l.license_code, l.license_version, l.license_url, l.attribution_text,
                   l.source_name, l.source_landing_url, l.usage_mask,
                   (l.composition_verified AND l.recording_verified) AS dual_verified
            FROM vibe_tracks t
            INNER JOIN vibe_track_licenses l
                ON l.track_id = t.id AND l.license_status = 'verified'
                AND {dual_verified_sql('l')}
            WHERE t.id = ? AND t.status = 'published' AND t.is_active = 1
              AND (l.usage_mask & 1) = 1 AND {media_sql}
            LIMIT 1
            """,
            (safe_id,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Track not found", 404))
        return _attach_no_store(success_response(_public_track_payload(row_to_dict(row))))
    except VibeConfigError:
        return _attach_no_store(error_response("JDLX Vibe catalogue is not configured yet.", 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe catalogue is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/tracks/<track_id>/stream")
@chat_token_required
def create_stream_session(track_id: str):
    """Issue a short-lived signed Backblaze B2 GET URL for online-only streaming."""
    uid = _chat_user_id()
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    body = request.get_json(silent=True) if request.data else {}
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid stream request", 400))
    usage_check = f"(l.usage_mask & 1) = 1 AND {dual_verified_sql('l')}"
    is_social = "social" in body
    raw_providers = body["providers"] if "providers" in body else request.args.get("providers")
    flags = None
    if is_social:
        allowed, retry_after = check_vibe_rate_limit_status("social_stream", uid, max_requests=60, window_seconds=60)
        if not allowed:
            return _stream_rate_limit_response(
                "Too many streaming checks.",
                retry_after,
                limit_type="social_minute",
            )
        from social_music import authorize_stream, MusicError
        try:
            use, flags = authorize_stream(int(uid), safe_id, body["social"])
        except MusicError as exc:
            return _attach_no_store(error_response(str(exc), exc.code))

    allow_b2, allow_youtube = _resolve_client_providers(raw_providers, flags=flags)
    if not allow_b2 and not allow_youtube:
        return _attach_no_store(error_response("Track not available for streaming", 404))
    if is_social:
        usage_check = permitted_sql(use, allow_b2=allow_b2, allow_youtube=allow_youtube)

    b2_cfg = None
    b2_cfg_error = None
    try:
        b2_cfg = get_vibe_b2_config()
    except VibeConfigError as exc:
        b2_cfg_error = exc
    if not allow_youtube:
        if b2_cfg_error is not None:
            return _attach_no_store(error_response("Audio storage configuration is invalid.", 503))
        if not b2_cfg.is_configured:
            return _attach_no_store(error_response("Audio streaming storage is not configured yet.", 503))

    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        blocked = _vibe_unavailable_response(settings)
        if blocked:
            return blocked

        allowed, retry_after = check_vibe_rate_limit_status(
            "vibe_stream_min",
            uid,
            max_requests=int(settings["stream_rate_per_min"]),
            window_seconds=60,
        )
        if not allowed:
            return _stream_rate_limit_response(
                "Streaming rate limit reached.",
                retry_after,
                limit_type="minute",
            )
        allowed, retry_after = check_vibe_rate_limit_status(
            "vibe_stream_hour",
            uid,
            max_requests=int(settings["stream_rate_per_hour"]),
            window_seconds=3600,
        )
        if not allowed:
            return _stream_rate_limit_response(
                "Hourly streaming limit reached.",
                retry_after,
                limit_type="hourly",
            )

        row = conn.execute(
            f"""
            SELECT t.id, t.title, t.duration_ms, t.audio_object_key, t.audio_mime_type,
                   t.audio_size_bytes, t.source_provider, t.source_track_id
            FROM vibe_tracks t
            INNER JOIN vibe_track_licenses l
                ON l.track_id = t.id AND l.license_status = 'verified'
            WHERE t.id = ? AND t.status = 'published' AND t.is_active = 1 AND {usage_check}
            LIMIT 1
            """,
            (safe_id,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Track not available for streaming", 404))

        track = row_to_dict(row)
        if is_youtube_only_track_row(track):
            if not allow_youtube:
                return _attach_no_store(error_response("Track not available for streaming", 404))
            return _attach_no_store(
                success_response(
                    {
                        "track_id": safe_id,
                        "playback_provider": YOUTUBE_PROVIDER,
                        "youtube_video_id": track["source_track_id"],
                        "duration_ms": track.get("duration_ms"),
                        "streaming_mode": "online_only",
                        "range_supported": False,
                        "download_allowed": False,
                        "offline_allowed": False,
                    }
                )
            )
        if not allow_b2:
            return _attach_no_store(error_response("Track not available for streaming", 404))
        if b2_cfg_error is not None:
            return _attach_no_store(error_response("Audio storage configuration is invalid.", 503))
        if not b2_cfg.is_configured:
            return _attach_no_store(error_response("Audio streaming storage is not configured yet.", 503))

        obj_key = track.get("audio_object_key")
        if not obj_key:
            return _attach_no_store(error_response("Track audio is not available", 404))
        try:
            validate_object_key(obj_key)
        except ValueError:
            return _attach_no_store(error_response("Track audio reference is invalid", 500))

        # Daily global egress safeguard (effective cap = min of env hard cap & admin setting).
        effective_cap = min(b2_cfg.daily_egress_cap_bytes, int(settings["daily_egress_cap_mb"]) * 1024 * 1024)
        today = _utc_day()
        est_bytes = int(track.get("audio_size_bytes") or 0)
        egress_row = conn.execute(
            """
            SELECT COALESCE(SUM(estimated_bytes), 0)
            FROM vibe_stream_events
            WHERE day_utc = ? AND event_type = 'stream_url_issued'
            """,
            (today,),
        ).fetchone()
        used_bytes = int(egress_row[0]) if egress_row and egress_row[0] is not None else 0
        if used_bytes + est_bytes > effective_cap:
            retry_after, reset_at = _seconds_until_next_utc_day()
            return _stream_rate_limit_response(
                "Daily streaming bandwidth limit reached.",
                retry_after,
                limit_type="daily_egress",
                reset_at=reset_at,
            )

        b2 = BackblazeB2Client(b2_cfg)
        signed = b2.generate_presigned_stream_url(
            obj_key,
            expires_in=b2_cfg.stream_url_ttl_s,
            content_type=track.get("audio_mime_type"),
        )

        # Best-effort aggregate tracking without storing user IDs, IPs, or chat data.
        try:
            conn.execute(
                """
                INSERT INTO vibe_stream_events
                    (track_id, day_utc, event_type, estimated_bytes, created_at)
                VALUES (?, ?, 'stream_url_issued', ?, ?)
                """,
                (safe_id, today, max(0, est_bytes), _utc_now_iso()),
            )
            conn.commit()
        except Exception as exc:
            logger.debug("Vibe stream event metric skipped: %s", type(exc).__name__)

        return _attach_no_store(
            success_response(
                {
                    "track_id": safe_id,
                    "stream_url": signed["url"],
                    "expires_in_seconds": signed["expires_in_seconds"],
                    "expires_at": signed["expires_at"],
                    "mime_type": track.get("audio_mime_type"),
                    "duration_ms": track.get("duration_ms"),
                    "streaming_mode": "online_only",
                    "range_supported": True,
                    "download_allowed": False,
                    "offline_allowed": False,
                }
            )
        )
    except VibeConfigError:
        return _attach_no_store(error_response("JDLX Vibe is not configured yet.", 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe service is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/tracks/<track_id>/playback-error")
@chat_token_required
def record_playback_error(track_id: str):
    """Lightweight privacy-safe playback error counter (no user ID or IP stored)."""
    uid = _chat_user_id()
    if not check_vibe_rate_limit("vibe_err_report", uid, max_requests=10, window_seconds=60):
        return _attach_no_store(error_response("Rate limit reached.", 429))
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))
    conn = None
    try:
        conn = _open_ready_vibe_db()
        conn.execute(
            """
            INSERT INTO vibe_stream_events
                (track_id, day_utc, event_type, estimated_bytes, created_at)
            VALUES (?, ?, 'playback_error', 0, ?)
            """,
            (safe_id, _utc_day(), _utc_now_iso()),
        )
        conn.commit()
        return _attach_no_store(success_response({"recorded": True}))
    except Exception:
        return _attach_no_store(success_response({"recorded": False}))
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Admin-only infrastructure, overview, analytics, storage & logs
# ---------------------------------------------------------------------------

@vibe_bp.get("/admin/status")
@admin_token_required
def admin_vibe_status():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    if not check_vibe_rate_limit("vibe_admin_status", str(_admin_id()), max_requests=20, window_seconds=60):
        return _attach_no_store(error_response("Too many admin status requests.", 429))

    db_status = check_vibe_db_connectivity()
    try:
        b2_status = BackblazeB2Client().check_connectivity()
    except VibeConfigError as exc:
        b2_status = {"configured": False, "reachable": False, "error": str(exc)}

    try:
        ov_cfg = get_vibe_openverse_config()
        openverse_status = {
            "api_base": ov_cfg.api_base,
            "quota": get_openverse_quota_snapshot(),
            "presets": list(CURATED_DISCOVERY_PRESETS.keys()),
        }
    except VibeConfigError as exc:
        openverse_status = {"error": str(exc)}

    return _attach_no_store(
        success_response(
            {
                "database": db_status,
                "backblaze_b2": b2_status,
                "openverse": openverse_status,
                "missing_env_vars": missing_vibe_env_summary(),
                "permissions": _admin_permissions(),
                "role": _admin_role(),
                "streaming_policy": {
                    "online_only": True,
                    "download_allowed": False,
                    "offline_playback": False,
                    "p2p": False,
                },
            }
        )
    )


@vibe_bp.get("/admin/overview")
@admin_token_required
def admin_vibe_overview():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    conn = None
    try:
        conn = _open_ready_vibe_db()
        today = _utc_day()
        counts_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN t.status = 'published' AND t.is_active = 1 THEN 1 ELSE 0 END) AS published,
                SUM(CASE WHEN t.status = 'pending_review' THEN 1 ELSE 0 END) AS pending_review,
                SUM(CASE WHEN t.status = 'approved' THEN 1 ELSE 0 END) AS approved,
                SUM(CASE WHEN t.status = 'rejected' THEN 1 ELSE 0 END) AS rejected,
                SUM(CASE WHEN t.status = 'archived' THEN 1 ELSE 0 END) AS archived,
                COALESCE(SUM(t.audio_size_bytes), 0) AS storage_bytes_measured,
                SUM(CASE WHEN l.license_status = 'unverified' OR l.license_status IS NULL THEN 1 ELSE 0 END) AS unverified,
                SUM(CASE WHEN (l.license_status = 'unverified' OR l.license_status IS NULL) AND t.source_provider = 'youtube' THEN 1 ELSE 0 END) AS unverified_youtube,
                SUM(CASE WHEN (l.license_status = 'unverified' OR l.license_status IS NULL) AND t.audio_object_key IS NOT NULL THEN 1 ELSE 0 END) AS unverified_audio,
                SUM(CASE WHEN l.license_status = 'verified' AND NOT (t.status = 'published' AND t.is_active = 1) THEN 1 ELSE 0 END) AS verified_unpublished
            FROM vibe_tracks t
            LEFT JOIN vibe_track_licenses l ON l.track_id = t.id
            """
        ).fetchone()
        stream_row = conn.execute(
            """
            SELECT
                SUM(CASE WHEN event_type = 'stream_url_issued' THEN 1 ELSE 0 END) AS total_streams,
                SUM(CASE WHEN event_type = 'playback_error' THEN 1 ELSE 0 END) AS total_errors,
                COALESCE(SUM(CASE WHEN event_type = 'stream_url_issued' THEN estimated_bytes ELSE 0 END), 0) AS est_egress_total,
                COALESCE(SUM(CASE WHEN event_type = 'stream_url_issued' AND day_utc = ? THEN estimated_bytes ELSE 0 END), 0) AS est_egress_today
            FROM vibe_stream_events
            """,
            (today,),
        ).fetchone()
        jobs_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total_jobs,
                SUM(CASE WHEN state = 'awaiting_approval' THEN 1 ELSE 0 END) AS succeeded_jobs,
                SUM(CASE WHEN state = 'failed' THEN 1 ELSE 0 END) AS failed_jobs,
                SUM(CASE WHEN state = 'rejected' THEN 1 ELSE 0 END) AS rejected_jobs
            FROM vibe_import_jobs
            """
        ).fetchone()
        cache_today = conn.execute(
            "SELECT COUNT(*) FROM vibe_openverse_cache WHERE fetched_at >= ?",
            (int(datetime.datetime.now(datetime.timezone.utc).replace(hour=0, minute=0, second=0, microsecond=0).timestamp()),),
        ).fetchone()[0]
        settings = _read_settings(conn)
        return _attach_no_store(
            success_response(
                {
                    "tracks": {
                        "total": int(counts_row[0] or 0),
                        "published": int(counts_row[1] or 0),
                        "pending_review": int(counts_row[2] or 0),
                        "approved": int(counts_row[3] or 0),
                        "rejected": int(counts_row[4] or 0),
                        "archived": int(counts_row[5] or 0),
                        "unverified": int(counts_row[7] or 0),
                        "unverified_youtube": int(counts_row[8] or 0),
                        "unverified_audio": int(counts_row[9] or 0),
                        "verified_unpublished": int(counts_row[10] or 0),
                        "measurement": "measured_from_vibe_db",
                    },
                    "streams": {
                        "total_stream_urls_issued": int(stream_row[0] or 0),
                        "playback_errors": int(stream_row[1] or 0),
                        "estimated_bandwidth_total_bytes": int(stream_row[2] or 0),
                        "estimated_bandwidth_today_bytes": int(stream_row[3] or 0),
                        "measurement": "estimated_from_stream_url_issuance",
                    },
                    "storage": {
                        "audio_bytes_measured": int(counts_row[6] or 0),
                        "measurement": "measured_from_imported_track_sizes",
                    },
                    "imports": {
                        "total": int(jobs_row[0] or 0),
                        "awaiting_approval": int(jobs_row[1] or 0),
                        "failed": int(jobs_row[2] or 0),
                        "rejected": int(jobs_row[3] or 0),
                    },
                    "openverse": {
                        "cached_searches_today": int(cache_today or 0),
                        "quota": get_openverse_quota_snapshot(),
                    },
                    "settings": settings,
                    "permissions": _admin_permissions(),
                    "role": _admin_role(),
                }
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/analytics")
@admin_token_required
def admin_vibe_analytics():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    conn = None
    try:
        conn = _open_ready_vibe_db()
        daily_rows = conn.execute(
            """
            SELECT day_utc,
                   SUM(CASE WHEN event_type = 'stream_url_issued' THEN 1 ELSE 0 END) AS streams,
                   SUM(CASE WHEN event_type = 'playback_error' THEN 1 ELSE 0 END) AS errors,
                   COALESCE(SUM(CASE WHEN event_type = 'stream_url_issued' THEN estimated_bytes ELSE 0 END), 0) AS est_bytes
            FROM vibe_stream_events
            GROUP BY day_utc
            ORDER BY day_utc DESC
            LIMIT 14
            """
        ).fetchall()
        trending_rows = conn.execute(
            """
            SELECT t.id, t.title, t.artist_name, t.region_tag, t.status,
                   COUNT(e.id) AS plays
            FROM vibe_tracks t
            LEFT JOIN vibe_stream_events e
                ON e.track_id = t.id AND e.event_type = 'stream_url_issued'
            GROUP BY t.id
            HAVING plays > 0
            ORDER BY plays DESC, t.title ASC
            LIMIT 10
            """
        ).fetchall()
        cat_rows = conn.execute(
            """
            SELECT COALESCE(t.region_tag, 'other') AS category,
                   COUNT(DISTINCT t.id) AS tracks,
                   SUM(CASE WHEN e.event_type = 'stream_url_issued' THEN 1 ELSE 0 END) AS plays
            FROM vibe_tracks t
            LEFT JOIN vibe_stream_events e ON e.track_id = t.id
            GROUP BY COALESCE(t.region_tag, 'other')
            ORDER BY plays DESC, tracks DESC
            """
        ).fetchall()
        jobs_row = conn.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN state = 'awaiting_approval' THEN 1 ELSE 0 END) AS succeeded,
                SUM(CASE WHEN state = 'failed' THEN 1 ELSE 0 END) AS failed,
                SUM(CASE WHEN state = 'rejected' THEN 1 ELSE 0 END) AS rejected
            FROM vibe_import_jobs
            """
        ).fetchone()
        totals_row = conn.execute(
            """
            SELECT
                SUM(CASE WHEN event_type = 'stream_url_issued' THEN 1 ELSE 0 END) AS total_plays,
                SUM(CASE WHEN event_type = 'playback_error' THEN 1 ELSE 0 END) AS total_errors,
                COALESCE(SUM(CASE WHEN event_type = 'stream_url_issued' THEN estimated_bytes ELSE 0 END), 0) AS est_total_bytes
            FROM vibe_stream_events
            """
        ).fetchone()
        total_jobs = int(jobs_row[0] or 0)
        succeeded_jobs = int(jobs_row[1] or 0)
        failed_jobs = int(jobs_row[2] or 0)
        return _attach_no_store(
            success_response(
                {
                    "summary": {
                        "total_plays": int(totals_row[0] or 0),
                        "total_playback_errors": int(totals_row[1] or 0),
                        "estimated_bandwidth_bytes": int(totals_row[2] or 0),
                        "actual_provider_bandwidth_available": False,
                        "privacy_note": "Aggregate counts only — no personal listening history or chat data collected.",
                    },
                    "daily_activity": [row_to_dict(r) for r in reversed(daily_rows)],
                    "trending_tracks": [row_to_dict(r) for r in trending_rows],
                    "popular_categories": [row_to_dict(r) for r in cat_rows],
                    "imports": {
                        "total": total_jobs,
                        "succeeded": succeeded_jobs,
                        "failed": failed_jobs,
                        "rejected": int(jobs_row[3] or 0),
                        "success_rate_pct": round((succeeded_jobs / total_jobs) * 100, 1) if total_jobs > 0 else None,
                    },
                }
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/storage-usage")
@admin_token_required
def admin_vibe_storage_usage():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        today = _utc_day()
        b2_cfg = get_vibe_b2_config()
        b2_status = BackblazeB2Client(b2_cfg).check_connectivity()
        db_status = check_vibe_db_connectivity()

        stor_row = conn.execute(
            "SELECT COUNT(*), COALESCE(SUM(audio_size_bytes), 0) FROM vibe_tracks WHERE audio_object_key IS NOT NULL"
        ).fetchone()
        egress_today = int(
            conn.execute(
                "SELECT COALESCE(SUM(estimated_bytes), 0) FROM vibe_stream_events WHERE day_utc = ? AND event_type = 'stream_url_issued'",
                (today,),
            ).fetchone()[0]
            or 0
        )
        egress_total = int(
            conn.execute(
                "SELECT COALESCE(SUM(estimated_bytes), 0) FROM vibe_stream_events WHERE event_type = 'stream_url_issued'"
            ).fetchone()[0]
            or 0
        )

        table_counts = {}
        for tbl in (
            "vibe_tracks",
            "vibe_track_licenses",
            "vibe_import_jobs",
            "vibe_openverse_cache",
            "vibe_categories",
            "vibe_admin_audit_logs",
            "vibe_stream_events",
        ):
            try:
                table_counts[tbl] = int(conn.execute(f"SELECT COUNT(*) FROM {tbl}").fetchone()[0] or 0)
            except Exception:
                table_counts[tbl] = None

        effective_cap_bytes = min(b2_cfg.daily_egress_cap_bytes, int(settings["daily_egress_cap_mb"]) * 1024 * 1024)
        warnings = []
        if not b2_status.get("reachable"):
            warnings.append("Backblaze B2 bucket check did not succeed.")
        if not db_status.get("reachable"):
            warnings.append("Vibe Turso database connectivity check did not succeed.")
        if effective_cap_bytes > 0 and egress_today / effective_cap_bytes >= 0.8:
            warnings.append("Estimated daily streaming egress is above 80% of the configured app safeguard.")
        storage_bytes = int(stor_row[1] or 0)
        if storage_bytes >= 8 * 1024 * 1024 * 1024:
            warnings.append("Imported audio storage is approaching the Backblaze B2 10 GB free tier.")

        return _attach_no_store(
            success_response(
                {
                    "backblaze_b2": {
                        **b2_status,
                        "objects_tracked_in_db": int(stor_row[0] or 0),
                        "audio_bytes_measured": storage_bytes,
                        "free_tier_storage_reference_bytes": 10 * 1024 * 1024 * 1024,
                        "free_tier_daily_egress_reference_bytes": 1 * 1024 * 1024 * 1024,
                        "measurement": "measured_from_db_object_sizes",
                    },
                    "turso_db": {
                        **db_status,
                        "table_row_counts": table_counts,
                        "provider_disk_bytes_available": False,
                    },
                    "bandwidth": {
                        "estimated_today_bytes": egress_today,
                        "estimated_total_bytes": egress_total,
                        "daily_safeguard_cap_bytes": effective_cap_bytes,
                        "measurement": "estimated_from_stream_url_issuance",
                    },
                    "limits": {
                        "daily_egress_cap_mb": settings["daily_egress_cap_mb"],
                        "max_import_mb": settings["max_import_mb"],
                        "stream_rate_per_min": settings["stream_rate_per_min"],
                        "stream_rate_per_hour": settings["stream_rate_per_hour"],
                    },
                    "openverse_quota": get_openverse_quota_snapshot(),
                    "warnings": warnings,
                }
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/audit-logs")
@admin_token_required
def admin_vibe_audit_logs():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    page, limit = _parse_pagination(default_limit=30, max_limit=100)
    offset = (page - 1) * limit
    action_filter = (request.args.get("action_type") or "").strip()[:64]
    clauses = []
    params: list[object] = []
    if action_filter:
        clauses.append("action_type = ?")
        params.append(action_filter)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
    conn = None
    try:
        conn = _open_ready_vibe_db()
        total = int(conn.execute(f"SELECT COUNT(*) FROM vibe_admin_audit_logs {where_sql}", tuple(params)).fetchone()[0] or 0)
        rows = conn.execute(
            f"""
            SELECT id, admin_id, action_type, target_entity, target_id, description,
                   COALESCE(status, 'ok') AS status, created_at
            FROM vibe_admin_audit_logs
            {where_sql}
            ORDER BY id DESC
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()
        return _attach_no_store(success_response({"logs": [row_to_dict(r) for r in rows], "total": total, "page": page, "limit": limit}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Openverse discovery & controlled single-track import
# ---------------------------------------------------------------------------

@vibe_bp.get("/admin/openverse/search")
@admin_token_required
def admin_openverse_search():
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    if not check_vibe_rate_limit("vibe_admin_ov_search", str(_admin_id()), max_requests=10, window_seconds=60):
        return _attach_no_store(error_response("Too many Openverse search requests.", 429))

    query = (request.args.get("q") or "").strip() or None
    preset = (request.args.get("preset") or "").strip().lower() or None
    source = (request.args.get("source") or "").strip().lower() or None
    try:
        page = max(1, min(20, int(request.args.get("page", 1))))
        page_size = max(1, min(10, int(request.args.get("page_size", 5))))
        min_dur = int(request.args.get("min_duration_s", 0) or 0)
        max_dur = int(request.args.get("max_duration_s", 0) or 0)
    except (TypeError, ValueError):
        return _attach_no_store(error_response("Invalid pagination or duration parameters", 400))

    conn = None
    try:
        try:
            conn = _open_ready_vibe_db()
        except (VibeConfigError, VibeDatabaseUnavailable):
            conn = None
        client = OpenverseClient()
        result = client.search_audio(
            query=query,
            preset=preset,
            page=page,
            page_size=page_size,
            source=source,
            db_conn=conn,
        )
        if min_dur > 0 or max_dur > 0:
            filtered = []
            for item in result.get("results") or []:
                dur_s = (item.get("duration_ms") or 0) / 1000.0
                if min_dur > 0 and dur_s < min_dur:
                    continue
                if max_dur > 0 and dur_s > max_dur:
                    continue
                filtered.append(item)
            result = {**result, "results": filtered}
        return _attach_no_store(success_response(result))
    except OpenverseRateLimitError as exc:
        resp, code = error_response(str(exc), 429)
        if exc.retry_after:
            resp.headers["Retry-After"] = str(exc.retry_after)
        return _attach_no_store((resp, code))
    except OpenverseError as exc:
        return _attach_no_store(error_response(str(exc), 400))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/openverse/tracks/<openverse_id>")
@admin_token_required
def admin_openverse_track_detail(openverse_id: str):
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    if not check_vibe_rate_limit("vibe_admin_ov_detail", str(_admin_id()), max_requests=20, window_seconds=60):
        return _attach_no_store(error_response("Too many Openverse lookup requests.", 429))

    try:
        ov = OpenverseClient()
        meta = ov.get_track(openverse_id)
        verification = None
        if meta.get("license_valid_pd"):
            verification = ov.verify_source_license(meta)
        safe_meta = {k: v for k, v in meta.items() if k != "audio_url"}
        return _attach_no_store(success_response({"track": safe_meta, "license_check": verification}))
    except OpenverseRateLimitError as exc:
        return _attach_no_store(error_response(str(exc), 429))
    except (OpenverseLicenseError, OpenverseError) as exc:
        return _attach_no_store(error_response(str(exc), 400))


@vibe_bp.post("/admin/openverse/import")
@admin_token_required
def admin_openverse_import_single():
    """Import ONE verified CC0/PDM Openverse track into private B2 as pending_review."""
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_import", str(admin_id), max_requests=6, window_seconds=60):
        return _attach_no_store(error_response("Import rate limit reached. Please slow down.", 429))

    body = json_dict_body(request)
    if any(k in body for k in ("url", "audio_url", "source_url", "remote_url")):
        return _attach_no_store(
            error_response("Arbitrary remote URL imports are forbidden. Supply openverse_id only.", 400)
        )

    try:
        openverse_id = validate_openverse_id(body.get("openverse_id") or "")
    except OpenverseError as exc:
        return _attach_no_store(error_response(str(exc), 400))

    region_tag = str(body.get("region_tag") or "other").strip().lower()
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"
    mood = str(body.get("mood") or "").strip()[:40] or None
    genre = str(body.get("genre") or "").strip()[:40] or None
    language = str(body.get("language") or "").strip()[:40] or None
    cat_slug = str(body.get("category_slug") or "").strip().lower()
    category_slug = cat_slug if _SLUG_RE.match(cat_slug) else None

    conn = None
    try:
        conn = _open_ready_vibe_db()
        return _perform_single_openverse_import(
            conn,
            openverse_id=openverse_id,
            admin_id=admin_id,
            region_tag=region_tag,
            mood=mood,
            genre=genre,
            language=language,
            category_slug=category_slug,
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


def _store_verified_pending_track(
    conn,
    *,
    provider: str,
    source_track_id: str,
    title: str,
    creator: str,
    license_code: str,
    license_version: str,
    license_url: str,
    source_url: str,
    source_landing_url: str,
    audio_url: str,
    audio_host: str,
    duration_ms: int | None,
    admin_id: int,
    region_tag: str = "other",
    category_slug: str | None = None,
    genre: str | None = None,
    mood: str | None = None,
    language: str | None = None,
    attribution: str | None = None,
    verification_notes: str = "Source verified by API metadata. Manual dual-rights check required before publishing.",
    extra_meta: dict | None = None,
):
    """Shared safe single-track importer for commercial-friendly providers."""
    settings = _read_settings(conn)
    if not settings["imports_enabled"]:
        return _attach_no_store(error_response("Music imports are currently paused in Vibe Settings.", 403))

    b2_cfg = get_vibe_b2_config()
    if not b2_cfg.is_configured:
        return _attach_no_store(error_response("Backblaze B2 is not configured yet.", 503))

    existing = conn.execute(
        "SELECT id, status FROM vibe_tracks WHERE source_provider = ? AND source_track_id = ? LIMIT 1",
        (provider, source_track_id),
    ).fetchone()
    if existing:
        return _attach_no_store(
            error_response("Track already imported", 409, data={"track_id": existing[0], "status": existing[1]})
        )

    max_import_bytes = min(b2_cfg.max_import_bytes, int(settings["max_import_mb"]) * 1024 * 1024)
    job_id = str(uuid.uuid4())
    now = _utc_now_iso()
    conn.execute(
        """
        INSERT INTO vibe_import_jobs
            (id, provider, provider_track_id, requested_by_admin_id, state, bytes_downloaded, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'importing', 0, ?, ?)
        """,
        (job_id, provider, source_track_id, admin_id, now, now),
    )
    conn.commit()

    uploaded_key: str | None = None
    tmp_path: str | None = None
    b2 = BackblazeB2Client(b2_cfg)
    try:
        conn.close()
        conn = None
        tmp_path, size_bytes, audio_sha256, ext, mime_type = OpenverseClient().download_verified_audio_to_tempfile(
            audio_url,
            max_bytes=max_import_bytes,
        )
        conn = _open_ready_vibe_db()
        dup_hash = conn.execute(
            "SELECT id, status FROM vibe_tracks WHERE audio_sha256 = ? LIMIT 1",
            (audio_sha256,),
        ).fetchone()
        if dup_hash:
            conn.execute(
                "UPDATE vibe_import_jobs SET state = 'rejected', error_message = ?, updated_at = ? WHERE id = ?",
                ("Duplicate audio content detected (SHA-256 match)", _utc_now_iso(), job_id),
            )
            conn.commit()
            return _attach_no_store(
                error_response("Duplicate audio content already exists in catalogue", 409, data={"track_id": dup_hash[0]})
            )
        conn.close()
        conn = None

        track_id = str(uuid.uuid4())
        dt = datetime.datetime.now(datetime.timezone.utc)
        object_key = f"tracks/{dt.year:04d}/{dt.month:02d}/{track_id}.{ext}"
        uploaded = b2.put_audio_file(
            object_key,
            tmp_path,
            size_bytes,
            audio_sha256,
            mime_type,
            metadata={"vibe-track-id": track_id, "source-provider": provider, "license": license_code},
        )
        uploaded_key = uploaded["object_key"]

        conn = _open_ready_vibe_db()
        now_done = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO vibe_tracks (
                id, title, artist_name, album_title, genre, mood, language, region_tag,
                category_slug, is_featured, rights_holder, composition_verified, recording_verified,
                duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
                audio_sha256, audio_etag, cover_url, source_provider, source_track_id,
                source_url, source_landing_url, status, is_active, submitted_by_admin_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, 'pending_review', 1, ?, ?, ?)
            """,
            (
                track_id,
                title[:180],
                creator[:140] or None,
                genre,
                mood,
                language,
                region_tag,
                category_slug,
                creator[:140] or None,
                duration_ms,
                uploaded["object_key"],
                uploaded["content_type"],
                uploaded["size_bytes"],
                uploaded["sha256"],
                uploaded["etag"],
                provider,
                source_track_id,
                source_url,
                source_landing_url,
                admin_id,
                now_done,
                now_done,
            ),
        )
        conn.execute(
            """
            INSERT INTO vibe_track_licenses (
                id, track_id, license_code, license_version, license_url, license_status,
                source_provider, source_name, source_landing_url, source_audio_url_host,
                creator_name, creator_url, rights_holder, composition_verified, recording_verified,
                attribution_text, verification_notes, raw_metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unverified', ?, ?, ?, ?, ?, NULL, ?, 0, 0, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                track_id,
                license_code,
                license_version or None,
                license_url,
                provider,
                provider,
                source_landing_url,
                audio_host,
                creator[:140] or None,
                creator[:140] or None,
                attribution,
                verification_notes[:500],
                _json.dumps(extra_meta or {}),
                now_done,
                now_done,
            ),
        )
        conn.execute(
            "UPDATE vibe_import_jobs SET track_id = ?, state = 'awaiting_approval', bytes_downloaded = ?, error_message = NULL, updated_at = ? WHERE id = ?",
            (track_id, uploaded["size_bytes"], now_done, job_id),
        )
        conn.commit()
        _audit(conn, admin_id, "vibe_track_import", "vibe_track", track_id, f"Imported {provider} {source_track_id} as pending_review")
        return _attach_no_store(
            success_response(
                {
                    "track_id": track_id,
                    "job_id": job_id,
                    "status": "pending_review",
                    "license_status": "unverified",
                    "size_bytes": uploaded["size_bytes"],
                    "mime_type": uploaded["content_type"],
                    "provider": provider,
                },
                message="Track imported for admin dual-rights verification and approval",
                code=201,
            )
        )
    except (OpenverseLicenseError, OpenverseSSRFError) as exc:
        if conn is None:
            conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'rejected', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:300], _utc_now_iso(), job_id),
        )
        conn.commit()
        return _attach_no_store(error_response(str(exc), 400))
    except (OpenverseError, VibeStorageError, sqlite3.IntegrityError) as exc:
        if uploaded_key:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s", uploaded_key)
        if conn is None:
            conn = _open_ready_vibe_db()
        conn.execute(
            "UPDATE vibe_import_jobs SET state = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
            (str(exc)[:300] or type(exc).__name__, _utc_now_iso(), job_id),
        )
        conn.commit()
        return _attach_no_store(error_response(str(exc), 400))
    except VibeDatabaseUnavailable:
        if uploaded_key:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s", uploaded_key)
        raise
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/sources/wikimedia/search")
@admin_token_required
def admin_wikimedia_search():
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    q = (request.args.get("q") or "").strip()
    if not q:
        return _attach_no_store(error_response("Search query 'q' is required", 400))
    try:
        limit = max(1, min(20, int(request.args.get("limit", 10))))
        results = WikimediaCommonsClient().search_audio(q, limit=limit)
        return _attach_no_store(success_response({"results": results, "source": "wikimedia"}))
    except OpenverseError as exc:
        return _attach_no_store(error_response(str(exc), 400))


@vibe_bp.post("/admin/sources/wikimedia/import")
@admin_token_required
def admin_wikimedia_import_single():
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    body = json_dict_body(request)
    if any(k in body for k in ("url", "audio_url", "source_url", "remote_url")):
        return _attach_no_store(error_response("Arbitrary URL imports are forbidden. Supply file_title only.", 400))
    file_title = str(body.get("file_title") or "").strip()
    region_tag = str(body.get("region_tag") or "classical").strip().lower()
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"
    cat_slug = str(body.get("category_slug") or "").strip().lower()
    category_slug = cat_slug if _SLUG_RE.match(cat_slug) else None
    conn = None
    try:
        info = WikimediaCommonsClient().get_file_info(file_title)
        conn = _open_ready_vibe_db()
        return _store_verified_pending_track(
            conn,
            provider="wikimedia",
            source_track_id=info["file_title"],
            title=str(body.get("title") or info["title"]),
            creator=str(body.get("artist_name") or info["creator"]),
            license_code=info["license_code"],
            license_version="1.0",
            license_url=info["license_url"],
            source_url=info["source_landing_url"],
            source_landing_url=info["source_landing_url"],
            audio_url=info["audio_url"],
            audio_host=info["audio_url_host"],
            duration_ms=None,
            admin_id=_admin_id(),
            region_tag=region_tag,
            category_slug=category_slug,
            genre=str(body.get("genre") or "").strip()[:40] or None,
            mood=str(body.get("mood") or "").strip()[:40] or None,
            attribution=f"{info['title']} — {info['creator']} ({info['license_short']}, Wikimedia Commons)",
            verification_notes="Fetched from Wikimedia Commons API; verify composition & recording tags before publishing.",
            extra_meta={"wikitext_snippet": info["wikitext_snippet"], "credit": info["credit"]},
        )
    except (OpenverseLicenseError, OpenverseError) as exc:
        return _attach_no_store(error_response(str(exc), 400))
    except (VibeConfigError, VibeDatabaseUnavailable) as exc:
        return _attach_no_store(error_response(str(exc), 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/sources/archive/import")
@admin_token_required
def admin_archive_import_single():
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    body = json_dict_body(request)
    if any(k in body for k in ("url", "audio_url", "source_url", "remote_url")):
        return _attach_no_store(error_response("Arbitrary URL imports are forbidden. Supply identifier and filename only.", 400))
    identifier = str(body.get("identifier") or "").strip()
    filename = str(body.get("filename") or "").strip()
    region_tag = str(body.get("region_tag") or "instrumental").strip().lower()
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"
    cat_slug = str(body.get("category_slug") or "").strip().lower()
    category_slug = cat_slug if _SLUG_RE.match(cat_slug) else None
    conn = None
    try:
        info = ArchiveOrgClient().get_verified_audio_file(identifier, filename)
        conn = _open_ready_vibe_db()
        return _store_verified_pending_track(
            conn,
            provider="archive.org",
            source_track_id=info["source_track_id"],
            title=str(body.get("title") or info["title"]),
            creator=str(body.get("artist_name") or info["creator"]),
            license_code=info["license_code"],
            license_version="1.0",
            license_url=info["license_url"],
            source_url=info["source_landing_url"],
            source_landing_url=info["source_landing_url"],
            audio_url=info["audio_url"],
            audio_host=info["audio_url_host"],
            duration_ms=info["duration_ms"],
            admin_id=_admin_id(),
            region_tag=region_tag,
            category_slug=category_slug,
            genre=str(body.get("genre") or "").strip()[:40] or None,
            mood=str(body.get("mood") or "").strip()[:40] or None,
            attribution=f"{body.get('title') or info['title']} — {body.get('artist_name') or info['creator']} (Archive.org {info['license_code'].upper()})",
            verification_notes="Fetched from Archive.org API metadata; verify composition & recording rights before publishing.",
            extra_meta={"identifier": identifier, "filename": filename},
        )
    except (OpenverseLicenseError, OpenverseError) as exc:
        return _attach_no_store(error_response(str(exc), 400))
    except (VibeConfigError, VibeDatabaseUnavailable) as exc:
        return _attach_no_store(error_response(str(exc), 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/sources/incompetech/import")
@admin_token_required
def admin_incompetech_import_single():
    """Controlled single-track CC BY 4.0 import from Kevin MacLeod's Incompetech catalog."""
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    body = json_dict_body(request)
    if any(k in body for k in ("url", "audio_url", "source_url", "remote_url")):
        return _attach_no_store(error_response("Arbitrary URL imports are forbidden. Supply filename only.", 400))
    filename = str(body.get("filename") or "").strip()
    region_tag = str(body.get("region_tag") or "relaxing").strip().lower()
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"
    cat_slug = str(body.get("category_slug") or "").strip().lower()
    category_slug = cat_slug if _SLUG_RE.match(cat_slug) else None
    conn = None
    try:
        info = IncompetechClient().get_track_by_filename(filename)
        conn = _open_ready_vibe_db()
        return _store_verified_pending_track(
            conn,
            provider="incompetech",
            source_track_id=info["source_track_id"],
            title=str(body.get("title") or info["title"]),
            creator=info["creator"],
            license_code=info["license_code"],
            license_version=info["license_version"],
            license_url=info["license_url"],
            source_url=info["source_landing_url"],
            source_landing_url=info["source_landing_url"],
            audio_url=info["audio_url"],
            audio_host=info["audio_url_host"],
            duration_ms=info["duration_ms"],
            admin_id=_admin_id(),
            region_tag=region_tag,
            category_slug=category_slug,
            genre=str(body.get("genre") or "").strip()[:40] or None,
            mood=str(body.get("mood") or info["feel"].split(",")[0]).strip()[:40] or None,
            attribution=info["attribution"],
            verification_notes="CC BY 4.0 original work by Kevin MacLeod (incompetech.com). Attribution mandatory; verify before publishing.",
            extra_meta={"feel": info["feel"], "instruments": info["instruments"], "filename": filename},
        )
    except (OpenverseLicenseError, OpenverseError) as exc:
        return _attach_no_store(error_response(str(exc), 400))
    except (VibeConfigError, VibeDatabaseUnavailable) as exc:
        return _attach_no_store(error_response(str(exc), 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/upload")
@admin_token_required
def admin_upload_audio_track():
    """Upload a single audio file from the Admin Panel into private Backblaze B2.

    Security & licensing rules:
    - Requires `vibe.import` permission server-side.
    - Reads file bytes up to the effective size cap and verifies audio magic bytes.
    - Blocks duplicate SHA-256 audio payloads.
    - Always stores the uploaded track as `pending_review` / `unverified` so dual
      rights verification (composition + recording) and publish remain separate steps.
    """
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_upload", str(admin_id), max_requests=10, window_seconds=60):
        return _attach_no_store(error_response("Upload rate limit reached. Please wait a moment.", 429))

    upload_file = request.files.get("file")
    if upload_file is None or not str(upload_file.filename or "").strip():
        return _attach_no_store(error_response("Select an audio file to upload.", 400))

    form = request.form
    title = str(form.get("title") or "").strip()[:180]
    artist_name = str(form.get("artist_name") or "").strip()[:140]
    if not title:
        return _attach_no_store(error_response("Track title is required.", 400))
    if not artist_name:
        return _attach_no_store(error_response("Artist name is required.", 400))

    rights_holder = str(form.get("rights_holder") or artist_name).strip()[:140] or artist_name
    license_code = str(form.get("license_code") or "").strip().lower()
    if license_code not in _ALLOWED_MANUAL_LICENSES:
        return _attach_no_store(
            error_response("license_code must be cc0, pdm, cc-by, or original.", 400)
        )
    default_ver, default_lic_url = _ALLOWED_MANUAL_LICENSES[license_code]
    license_version = str(form.get("license_version") or default_ver).strip()[:20] or default_ver

    raw_lic_url = str(form.get("license_url") or default_lic_url).strip()
    if raw_lic_url:
        try:
            license_url = _valid_https_url_or_none(raw_lic_url) or ""
        except ValueError:
            return _attach_no_store(error_response("License URL must be a valid HTTPS URL.", 400))
    else:
        license_url = ""
    if license_code in ("cc0", "pdm", "cc-by") and not license_url:
        license_url = default_lic_url

    raw_source_url = str(form.get("source_landing_url") or "").strip()
    if raw_source_url:
        try:
            source_landing_url = _valid_https_url_or_none(raw_source_url) or _DEFAULT_MANUAL_LANDING_URL
        except ValueError:
            return _attach_no_store(error_response("Source URL must be a valid HTTPS URL.", 400))
    else:
        source_landing_url = _DEFAULT_MANUAL_LANDING_URL

    try:
        cover_url = _valid_https_url_or_none(form.get("cover_url"))
    except ValueError as exc:
        return _attach_no_store(error_response(str(exc), 400))

    region_tag = str(form.get("region_tag") or "other").strip().lower()
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"
    cat_slug = str(form.get("category_slug") or "").strip().lower()
    category_slug = cat_slug if _SLUG_RE.match(cat_slug) else None
    genre = str(form.get("genre") or "").strip()[:40] or None
    mood = str(form.get("mood") or "").strip()[:40] or None
    language = str(form.get("language") or "").strip()[:40] or None
    description = clean_track_description(form.get("description"))
    search_tags = normalize_search_tags_text(form.get("search_tags") or form.get("tags"))
    rights_notes = str(form.get("rights_notes") or "").strip()[:400]

    attribution = str(form.get("attribution_text") or "").strip()[:400] or None
    if license_code == "cc-by" and not attribution:
        attribution = f'"{title}" by {artist_name} — Licensed under CC BY {license_version} ({license_url})'
    elif not attribution and license_code in ("cc0", "pdm"):
        attribution = f"{title} — {artist_name} ({license_code.upper()} {license_version})"
    elif not attribution:
        attribution = f"{title} — {artist_name}"

    comp_declared = str(form.get("composition_confirmed") or "").strip().lower() in ("1", "true", "yes", "on")
    rec_declared = str(form.get("recording_confirmed") or "").strip().lower() in ("1", "true", "yes", "on")

    duration_ms = None
    raw_duration = str(form.get("duration_ms") or "").strip()
    if raw_duration:
        try:
            parsed_dur = int(float(raw_duration))
            if 0 <= parsed_dur <= _MAX_MANUAL_DURATION_MS:
                duration_ms = parsed_dur
        except (TypeError, ValueError):
            duration_ms = None

    conn = None
    uploaded_key: str | None = None
    tmp_path: str | None = None
    b2 = None
    job_id = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        if not settings["imports_enabled"]:
            return _attach_no_store(error_response("Music uploads are currently paused in Vibe Settings.", 403))

        b2_cfg = get_vibe_b2_config()
        if not b2_cfg.is_configured:
            return _attach_no_store(error_response("Backblaze B2 is not configured yet.", 503))

        max_import_bytes = min(b2_cfg.max_import_bytes, int(settings["max_import_mb"]) * 1024 * 1024)
        hasher = hashlib.sha256()
        header = bytearray()
        total = 0
        with tempfile.NamedTemporaryFile(prefix="jdlx_vibe_ul_", suffix=".bin", delete=False) as tmp:
            tmp_path = tmp.name
            while True:
                chunk = upload_file.stream.read(65536)
                if not chunk:
                    break
                total += len(chunk)
                if total > max_import_bytes:
                    max_mb = max(1, int(max_import_bytes // (1024 * 1024)))
                    return _attach_no_store(error_response(f"Audio file exceeds the {max_mb} MB upload limit.", 413))
                if len(header) < 32:
                    header.extend(chunk[: 32 - len(header)])
                hasher.update(chunk)
                tmp.write(chunk)
        if total <= 0:
            return _attach_no_store(error_response("Uploaded audio file is empty.", 400))

        ext = sniff_audio_extension(bytes(header))
        if not ext:
            return _attach_no_store(
                error_response(
                    "Invalid audio file. Upload a valid MP3, M4A, OGG, FLAC, WAV, AAC, or WEBM file.",
                    400,
                )
            )

        client_ct = str(upload_file.mimetype or "").split(";", 1)[0].strip().lower()
        canonical_mime = EXT_TO_CANONICAL_MIME[ext]
        if client_ct in ALLOWED_AUDIO_MIME_TYPES and ALLOWED_AUDIO_MIME_TYPES[client_ct] == ext:
            canonical_mime = client_ct

        audio_sha256 = hasher.hexdigest()
        safe_orig_name = re.sub(r"[^a-zA-Z0-9._-]+", "_", str(upload_file.filename or f"track.{ext}"))[:80]
        source_track_id = f"{safe_orig_name}:{audio_sha256[:12]}"

        dup_hash = conn.execute(
            "SELECT id, status, title FROM vibe_tracks WHERE audio_sha256 = ? LIMIT 1",
            (audio_sha256,),
        ).fetchone()
        if dup_hash:
            return _attach_no_store(
                error_response(
                    f"This audio file already exists in catalogue ({dup_hash[2]}).",
                    409,
                    data={"track_id": dup_hash[0], "status": dup_hash[1]},
                )
            )

        job_id = str(uuid.uuid4())
        now = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO vibe_import_jobs
                (id, provider, provider_track_id, requested_by_admin_id, state, bytes_downloaded, created_at, updated_at)
            VALUES (?, 'manual_upload', ?, ?, 'importing', ?, ?, ?)
            """,
            (job_id, source_track_id, admin_id, total, now, now),
        )
        conn.commit()
        conn.close()
        conn = None

        track_id = str(uuid.uuid4())
        dt = datetime.datetime.now(datetime.timezone.utc)
        object_key = f"tracks/{dt.year:04d}/{dt.month:02d}/{track_id}.{ext}"
        b2 = BackblazeB2Client(b2_cfg)
        uploaded = b2.put_audio_file(
            object_key,
            tmp_path,
            total,
            audio_sha256,
            canonical_mime,
            metadata={
                "vibe-track-id": track_id,
                "source-provider": "manual_upload",
                "license": license_code,
            },
        )
        uploaded_key = uploaded["object_key"]

        conn = _open_ready_vibe_db()

        note_parts = ["Uploaded via Admin Panel."]
        if comp_declared and rec_declared:
            note_parts.append("Uploader declared both composition and recording commercial rights.")
        if rights_notes:
            note_parts.append(rights_notes)
        note_parts.append("Review in License Verification before publishing.")
        verification_notes = " ".join(note_parts)[:500]

        safe_meta = {
            "upload_filename": safe_orig_name,
            "uploader_admin_id": admin_id,
            "composition_declared": comp_declared,
            "recording_declared": rec_declared,
        }
        now_done = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO vibe_tracks (
                id, title, artist_name, album_title, genre, mood, language, region_tag,
                category_slug, is_featured, rights_holder, composition_verified, recording_verified,
                duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
                audio_sha256, audio_etag, cover_url, description, search_tags,
                source_provider, source_track_id,
                source_url, source_landing_url, status, is_active, submitted_by_admin_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual_upload', ?, ?, ?, 'pending_review', 1, ?, ?, ?)
            """,
            (
                track_id,
                title,
                artist_name,
                genre,
                mood,
                language,
                region_tag,
                category_slug,
                rights_holder,
                duration_ms,
                uploaded["object_key"],
                uploaded["content_type"],
                uploaded["size_bytes"],
                uploaded["sha256"],
                uploaded["etag"],
                cover_url,
                description,
                search_tags,
                source_track_id,
                source_landing_url,
                source_landing_url,
                admin_id,
                now_done,
                now_done,
            ),
        )
        conn.execute(
            """
            INSERT INTO vibe_track_licenses (
                id, track_id, license_code, license_version, license_url, license_status,
                source_provider, source_name, source_landing_url, source_audio_url_host,
                creator_name, creator_url, rights_holder, composition_verified, recording_verified,
                attribution_text, verification_notes, raw_metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unverified', 'manual_upload', 'admin_panel', ?, 'admin-upload', ?, NULL, ?, 0, 0, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                track_id,
                license_code,
                license_version,
                license_url,
                source_landing_url,
                artist_name,
                rights_holder,
                attribution,
                verification_notes,
                _json.dumps(safe_meta),
                now_done,
                now_done,
            ),
        )
        conn.execute(
            "UPDATE vibe_import_jobs SET track_id = ?, state = 'awaiting_approval', bytes_downloaded = ?, error_message = NULL, updated_at = ? WHERE id = ?",
            (track_id, uploaded["size_bytes"], now_done, job_id),
        )
        conn.commit()
        _audit(
            conn,
            admin_id,
            "vibe_track_upload",
            "vibe_track",
            track_id,
            f"Uploaded {safe_orig_name} ({uploaded['size_bytes']} B, {license_code}) as pending_review",
        )
        return _attach_no_store(
            success_response(
                {
                    "track_id": track_id,
                    "job_id": job_id,
                    "title": title,
                    "status": "pending_review",
                    "license_status": "unverified",
                    "size_bytes": uploaded["size_bytes"],
                    "mime_type": uploaded["content_type"],
                    "duration_ms": duration_ms,
                },
                message="Music file uploaded for license verification and approval",
                code=201,
            )
        )
    except (VibeStorageError, sqlite3.IntegrityError) as exc:
        if uploaded_key and b2 is not None:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s after upload error", uploaded_key)
        if conn is None and job_id:
            try:
                conn = _open_ready_vibe_db()
            except Exception:
                conn = None
        if conn is not None and job_id:
            try:
                conn.execute(
                    "UPDATE vibe_import_jobs SET state = 'failed', error_message = ?, updated_at = ? WHERE id = ?",
                    (str(exc)[:300] or type(exc).__name__, _utc_now_iso(), job_id),
                )
                conn.commit()
            except Exception:
                pass
        return _attach_no_store(error_response(str(exc) or "Audio upload failed.", 400))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        if uploaded_key and b2 is not None:
            try:
                b2.delete_object(uploaded_key)
            except Exception:
                logger.warning("Failed to rollback B2 object %s after DB error", uploaded_key)
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if tmp_path:
            try:
                os.unlink(tmp_path)
            except OSError:
                pass
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/youtube/lookup")
@admin_token_required
def admin_lookup_youtube_metadata():
    """Fetch official YouTube Data API v3 metadata using the server-side API key.

    Never exposes `YOUTUBE_API_KEY`, never downloads audio/video, and never
    auto-verifies licensing rights.
    """
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_youtube_lookup", str(admin_id), max_requests=20, window_seconds=60):
        return _attach_no_store(error_response("Rate limit reached. Please wait a moment.", 429))

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid JSON request body.", 400))

    raw_vid = body.get("video_id")
    raw_url = body.get("youtube_url") if "youtube_url" in body else body.get("url")
    if raw_vid is None and raw_url is None:
        return _attach_no_store(error_response("Provide a valid YouTube HTTPS URL or 11-character video ID.", 400))
    try:
        vid_from_id = extract_youtube_video_id(raw_vid) if raw_vid is not None else None
        vid_from_url = extract_youtube_video_id(raw_url) if raw_url is not None else None
    except ValueError as exc:
        return _attach_no_store(error_response(str(exc), 400))
    if vid_from_id and vid_from_url and vid_from_id != vid_from_url:
        return _attach_no_store(error_response("video_id and youtube_url refer to different videos.", 400))
    video_id = vid_from_id or vid_from_url

    try:
        meta = fetch_youtube_video_metadata(video_id)
        cats = _load_enabled_categories_safe()
        suggestion = classify_youtube_metadata(
            title=meta.get("title"),
            tags=meta.get("tags"),
            description=meta.get("description"),
            artist_name=meta.get("channel_title"),
            categories=cats,
        )
        enriched = dict(meta)
        enriched.update({
            "suggested_region_tag": suggestion["region_tag"],
            "suggested_category_slug": suggestion["category_slug"],
            "suggested_genre": suggestion["genre"],
            "suggested_mood": suggestion["mood"],
            "classification_label": suggestion["label"],
            "classification_reason": suggestion["reason"],
            "classification_matched": suggestion["matched"],
        })
        return _attach_no_store(success_response(enriched))
    except YouTubeApiError as exc:
        return _attach_no_store(error_response(str(exc), exc.status_code, data={"code": exc.code}))


@vibe_bp.post("/admin/tracks/youtube")
@admin_token_required
def admin_create_youtube_track():
    """Register a YouTube track reference in private Vibe DB as pending_review.

    Security & licensing rules:
    - Requires `vibe.import` permission server-side.
    - Strictly validates YouTube HTTPS URL or 11-character video ID.
    - Never downloads, extracts, proxies, or stores YouTube audio/video.
    - Rejects arbitrary audio/stream URLs and duplicate video IDs.
    - Always stores `audio_object_key=NULL`, `status='pending_review'`, and
      `license_status='unverified'` so dual-rights verification remains mandatory.
    """
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_youtube", str(admin_id), max_requests=20, window_seconds=60):
        return _attach_no_store(error_response("Rate limit reached. Please wait a moment.", 429))

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid JSON request body.", 400))
    if any(k in body for k in ("audio_url", "stream_url", "remote_url", "file_url")):
        return _attach_no_store(
            error_response("Arbitrary remote media URLs are forbidden. Supply a YouTube URL or video ID only.", 400)
        )

    raw_vid = body.get("video_id")
    raw_url = body.get("youtube_url") if "youtube_url" in body else body.get("url")
    if raw_vid is None and raw_url is None:
        return _attach_no_store(error_response("Provide a valid YouTube HTTPS URL or 11-character video ID.", 400))

    try:
        vid_from_id = extract_youtube_video_id(raw_vid) if raw_vid is not None else None
        vid_from_url = extract_youtube_video_id(raw_url) if raw_url is not None else None
    except ValueError as exc:
        return _attach_no_store(error_response(str(exc), 400))

    if vid_from_id and vid_from_url and vid_from_id != vid_from_url:
        return _attach_no_store(error_response("video_id and youtube_url refer to different videos.", 400))
    video_id = vid_from_id or vid_from_url

    title = str(body.get("title") or "").strip()[:180]
    artist_name = str(body.get("artist_name") or "").strip()[:140]
    if not title:
        return _attach_no_store(error_response("Track title is required.", 400))
    if not artist_name:
        return _attach_no_store(error_response("Artist name is required.", 400))

    album_title = str(body.get("album_title") or "").strip()[:140] or None
    rights_holder = str(body.get("rights_holder") or artist_name).strip()[:140] or artist_name

    duration_ms = None
    if body.get("duration_ms") is not None and body.get("duration_ms") != "":
        raw_dur = body.get("duration_ms")
        if type(raw_dur) is not int or raw_dur < 0 or raw_dur > _MAX_MANUAL_DURATION_MS:
            return _attach_no_store(
                error_response("duration_ms must be an integer between 0 and 21600000.", 400)
            )
        duration_ms = raw_dur

    raw_region = str(body.get("region_tag") or "auto").strip().lower()
    region_is_auto = raw_region in ("", "auto", "other")
    if not region_is_auto and raw_region not in _ALLOWED_REGION_TAGS:
        return _attach_no_store(error_response("Invalid region_tag.", 400))
    region_tag = "other" if region_is_auto else raw_region

    raw_cat = body.get("category_slug")
    category_slug = None
    if raw_cat is not None and str(raw_cat).strip() != "":
        cat_clean = str(raw_cat).strip().lower()
        if not _SLUG_RE.match(cat_clean):
            return _attach_no_store(error_response("Invalid category_slug.", 400))
        category_slug = cat_clean

    genre = str(body.get("genre") or "").strip()[:40] or None
    mood = str(body.get("mood") or "").strip()[:40] or None
    language = str(body.get("language") or "").strip()[:40] or None
    description = clean_track_description(body.get("description"))
    raw_tags = body.get("search_tags") if "search_tags" in body else body.get("tags")
    search_tags = normalize_search_tags_text(raw_tags)
    rights_notes = str(body.get("rights_notes") or "").strip()[:400]

    try:
        cover_url = _valid_https_url_or_none(body.get("cover_url"))
    except ValueError as exc:
        return _attach_no_store(error_response(str(exc), 400))

    license_code = str(body.get("license_code") or "original").strip().lower()
    if license_code not in _ALLOWED_MANUAL_LICENSES:
        return _attach_no_store(
            error_response("license_code must be cc0, pdm, cc-by, or original.", 400)
        )
    default_ver, default_lic_url = _ALLOWED_MANUAL_LICENSES[license_code]
    license_version = str(body.get("license_version") or default_ver).strip()[:20] or default_ver

    raw_lic_url = str(body.get("license_url") or default_lic_url).strip()
    if raw_lic_url:
        try:
            license_url = _valid_https_url_or_none(raw_lic_url) or ""
        except ValueError:
            return _attach_no_store(error_response("License URL must be a valid HTTPS URL.", 400))
    else:
        license_url = ""
    if license_code in ("cc0", "pdm", "cc-by") and not license_url:
        license_url = default_lic_url

    watch_url = youtube_watch_url(video_id)
    embed_url = youtube_embed_url(video_id)
    raw_source_url = str(body.get("source_landing_url") or "").strip()
    if raw_source_url:
        try:
            source_landing_url = _valid_https_url_or_none(raw_source_url) or watch_url
        except ValueError:
            return _attach_no_store(error_response("Source URL must be a valid HTTPS URL.", 400))
    else:
        source_landing_url = watch_url

    attribution = str(body.get("attribution_text") or "").strip()[:400] or None
    if license_code == "cc-by" and not attribution:
        attribution = f'"{title}" by {artist_name} — Licensed under CC BY {license_version} ({license_url})'
    elif not attribution and license_code in ("cc0", "pdm"):
        attribution = f"{title} — {artist_name} ({license_code.upper()} {license_version})"
    elif not attribution:
        attribution = f"{title} — {artist_name} (YouTube)"

    # Declarations are recorded strictly as notes — never auto-verified.
    comp_declared = body.get("composition_confirmed") is True
    rec_declared = body.get("recording_confirmed") is True

    # Optional-when-unconfigured YouTube Data API v3 verification:
    # - When YOUTUBE_API_KEY is configured, reject confirmed missing, private,
    #   deleted/rejected/failed, or non-embeddable videos, and enrich missing
    #   duration/thumbnail metadata.
    # - Never bypasses dual-rights review or auto-marks tracks as verified.
    api_verification: dict[str, object] = {"status": "not_configured"}
    yt_cfg = get_vibe_youtube_data_config()
    if yt_cfg.is_configured:
        try:
            yt_meta = fetch_youtube_video_metadata(video_id, config=yt_cfg)
            api_verification = {
                "status": "verified",
                "privacy_status": yt_meta.get("privacy_status"),
                "embeddable": yt_meta.get("embeddable"),
                "region_restricted": yt_meta.get("region_restricted"),
                "blocked_regions": yt_meta.get("blocked_regions") or [],
                "allowed_regions": yt_meta.get("allowed_regions") or [],
                "age_restricted": yt_meta.get("age_restricted"),
                "live_broadcast_content": yt_meta.get("live_broadcast_content"),
                "yt_license": yt_meta.get("yt_license"),
                "channel_title": yt_meta.get("channel_title"),
                "cached": bool(yt_meta.get("cached")),
                "checked_at": yt_meta.get("checked_at"),
            }
            if duration_ms is None:
                api_dur = yt_meta.get("duration_ms")
                if isinstance(api_dur, int) and 0 <= api_dur <= _MAX_MANUAL_DURATION_MS:
                    duration_ms = api_dur
            if cover_url is None and yt_meta.get("thumbnail_url"):
                try:
                    cover_url = _valid_https_url_or_none(yt_meta["thumbnail_url"])
                except ValueError:
                    cover_url = None
            if description is None and yt_meta.get("description"):
                description = clean_track_description(yt_meta["description"])
            if search_tags is None and yt_meta.get("tags"):
                search_tags = normalize_search_tags_text(yt_meta["tags"])
            if language is None and yt_meta.get("default_language"):
                language = _language_label(yt_meta["default_language"])
        except YouTubeVideoUnavailableError as exc:
            return _attach_no_store(error_response(str(exc), exc.status_code, data={"code": exc.code, "video_id": video_id}))
        except YouTubeApiNotConfiguredError:
            api_verification = {"status": "not_configured"}
        except YouTubeQuotaExceededError:
            api_verification = {"status": "skipped_quota"}
        except YouTubeApiError as exc:
            api_verification = {"status": "skipped_unavailable", "code": exc.code}

    note_parts = ["YouTube reference added via Admin Panel (no audio stored)."]
    if api_verification["status"] == "verified":
        note_parts.append(
            f"YouTube API checked ({api_verification.get('privacy_status') or 'unknown'}, embeddable)."
        )
        if api_verification.get("region_restricted"):
            note_parts.append("Warning: region restrictions reported.")
        if api_verification.get("age_restricted"):
            note_parts.append("Warning: age-restricted video.")
        if api_verification.get("live_broadcast_content") in ("live", "upcoming"):
            note_parts.append(f"Warning: {api_verification['live_broadcast_content']} broadcast.")
    elif api_verification["status"] == "skipped_quota":
        note_parts.append("YouTube API check skipped (quota cap reached).")
    elif api_verification["status"] == "skipped_unavailable":
        note_parts.append("YouTube API check skipped (temporary API error).")
    if comp_declared and rec_declared:
        note_parts.append("Submitter noted composition and recording review.")
    if rights_notes:
        note_parts.append(rights_notes)
    note_parts.append("Dual-rights verification required before publishing.")
    verification_notes = " ".join(note_parts)[:500]

    safe_meta = {
        "video_id": video_id,
        "embed_url": embed_url,
        "uploader_admin_id": admin_id,
        "composition_declared": comp_declared,
        "recording_declared": rec_declared,
        "api_verification": api_verification,
    }

    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        if not settings["imports_enabled"]:
            return _attach_no_store(error_response("Music imports are currently paused in Vibe Settings.", 403))

        existing = conn.execute(
            "SELECT id, status FROM vibe_tracks WHERE source_provider = 'youtube' AND source_track_id = ? LIMIT 1",
            (video_id,),
        ).fetchone()
        if existing:
            return _attach_no_store(
                error_response(
                    "This YouTube video is already in the catalogue.",
                    409,
                    data={"track_id": existing[0], "status": existing[1], "video_id": video_id},
                )
            )

        # Auto-classify from title/tags/description when no explicit category/style was chosen
        if region_is_auto and not category_slug:
            cats = _load_enabled_categories_safe(conn)
            suggestion = classify_youtube_metadata(
                title=title,
                tags=search_tags,
                description=description,
                artist_name=artist_name,
                categories=cats,
            )
            if suggestion["matched"]:
                region_tag = suggestion["region_tag"]
                category_slug = suggestion["category_slug"]
                if not genre and suggestion["genre"]:
                    genre = suggestion["genre"]
                if not mood and suggestion["mood"]:
                    mood = suggestion["mood"]

        track_id = str(uuid.uuid4())
        job_id = str(uuid.uuid4())
        now = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO vibe_tracks (
                id, title, artist_name, album_title, genre, mood, language, region_tag,
                category_slug, is_featured, rights_holder, composition_verified, recording_verified,
                duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
                audio_sha256, audio_etag, cover_url, description, search_tags,
                source_provider, source_track_id,
                source_url, source_landing_url, status, is_active, submitted_by_admin_id,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, 'youtube', ?, ?, ?, 'pending_review', 1, ?, ?, ?)
            """,
            (
                track_id,
                title,
                artist_name,
                album_title,
                genre,
                mood,
                language,
                region_tag,
                category_slug,
                rights_holder,
                duration_ms,
                cover_url,
                description,
                search_tags,
                video_id,
                watch_url,
                source_landing_url,
                admin_id,
                now,
                now,
            ),
        )
        conn.execute(
            """
            INSERT INTO vibe_track_licenses (
                id, track_id, license_code, license_version, license_url, license_status,
                source_provider, source_name, source_landing_url, source_audio_url_host,
                creator_name, creator_url, rights_holder, composition_verified, recording_verified,
                attribution_text, verification_notes, raw_metadata_json, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'unverified', 'youtube', 'youtube', ?, 'www.youtube-nocookie.com', ?, NULL, ?, 0, 0, ?, ?, ?, ?, ?)
            """,
            (
                str(uuid.uuid4()),
                track_id,
                license_code,
                license_version,
                license_url,
                source_landing_url,
                artist_name,
                rights_holder,
                attribution,
                verification_notes,
                _json.dumps(safe_meta),
                now,
                now,
            ),
        )
        conn.execute(
            """
            INSERT INTO vibe_import_jobs
                (id, provider, provider_track_id, track_id, requested_by_admin_id, state, bytes_downloaded, error_message, created_at, updated_at)
            VALUES (?, 'youtube', ?, ?, ?, 'awaiting_approval', 0, NULL, ?, ?)
            """,
            (job_id, video_id, track_id, admin_id, now, now),
        )
        conn.commit()
        _audit(
            conn,
            admin_id,
            "vibe_youtube_add",
            "vibe_track",
            track_id,
            f"Added YouTube {video_id} ({license_code}) as pending_review",
        )
        return _attach_no_store(
            success_response(
                {
                    "track_id": track_id,
                    "job_id": job_id,
                    "title": title,
                    "video_id": video_id,
                    "source_provider": YOUTUBE_PROVIDER,
                    "embed_url": embed_url,
                    "status": "pending_review",
                    "license_status": "unverified",
                    "duration_ms": duration_ms,
                    "cover_url": cover_url,
                    "language": language,
                    "description": description,
                    "search_tags": search_tags,
                    "tags": normalize_search_tags_list(search_tags),
                    "api_verification": api_verification,
                },
                message="YouTube track added for dual-rights verification and approval",
                code=201,
            )
        )
    except sqlite3.IntegrityError:
        return _attach_no_store(
            error_response(
                "This YouTube video is already in the catalogue.",
                409,
                data={"video_id": video_id},
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


def _parse_batch_video_tokens(body: dict) -> tuple[list[str], list[dict[str, str]]]:
    """Extract up to `YOUTUBE_BATCH_MAX_ITEMS` unique YouTube IDs from `urls` or `raw_text`."""
    raw_tokens: list[str] = []
    if isinstance(body.get("urls"), list):
        for entry in body["urls"][:YOUTUBE_BATCH_MAX_ITEMS * 2]:
            if isinstance(entry, str) and entry.strip():
                raw_tokens.append(entry.strip())
    elif isinstance(body.get("raw_text"), str):
        for token in re.split(r"[\s,;]+", body["raw_text"]):
            if token.strip():
                raw_tokens.append(token.strip())

    video_ids: list[str] = []
    seen: set[str] = set()
    invalid: list[dict[str, str]] = []
    for tok in raw_tokens:
        if len(video_ids) >= YOUTUBE_BATCH_MAX_ITEMS:
            break
        try:
            vid = extract_youtube_video_id(tok)
        except ValueError as exc:
            invalid.append({"input": tok[:120], "code": "invalid_url", "message": str(exc)})
            continue
        if vid not in seen:
            seen.add(vid)
            video_ids.append(vid)
    return video_ids, invalid


def _existing_youtube_statuses(conn, video_ids: list[str]) -> dict[str, tuple[str, str]]:
    """Lookup existing `(track_id, status)` for YouTube video IDs in bounded SQL chunks."""
    found: dict[str, tuple[str, str]] = {}
    for offset in range(0, len(video_ids), 80):
        chunk = video_ids[offset : offset + 80]
        if not chunk:
            continue
        placeholders = ",".join("?" for _ in chunk)
        rows = conn.execute(
            f"SELECT source_track_id, id, status FROM vibe_tracks WHERE source_provider = 'youtube' AND source_track_id IN ({placeholders})",
            tuple(chunk),
        ).fetchall()
        for r in rows:
            if r and r[0]:
                found[str(r[0])] = (str(r[1]), str(r[2]))
    return found


@vibe_bp.post("/admin/tracks/youtube/batch/lookup")
@admin_token_required
def admin_lookup_youtube_batch():
    """Expand a YouTube playlist URL or list of URLs/IDs into a review preview.

    Uses official `playlistItems.list` + batched `videos.list` (50 IDs/call =
    ~1 quota unit per 50 videos). Never downloads media, never uses `search.list`,
    and never auto-verifies licensing rights.
    """
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_youtube_batch_lookup", str(admin_id), max_requests=12, window_seconds=60):
        return _attach_no_store(error_response("Rate limit reached. Please wait a moment.", 429))

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid JSON request body.", 400))

    raw_playlist = body.get("playlist_url") or body.get("playlist_id")
    raw_max = body.get("max_items", 200)
    try:
        max_items = max(1, min(int(raw_max), YOUTUBE_BATCH_MAX_ITEMS))
    except (TypeError, ValueError):
        max_items = 200

    yt_cfg = get_vibe_youtube_data_config()
    api_calls = 0
    truncated = False
    playlist_id = None
    total_results = None
    invalid: list[dict[str, str]] = []

    if raw_playlist is not None and str(raw_playlist).strip() != "":
        try:
            playlist_id = extract_youtube_playlist_id(str(raw_playlist).strip())
        except ValueError as exc:
            return _attach_no_store(error_response(str(exc), 400))
        if not yt_cfg.is_configured:
            return _attach_no_store(
                error_response(
                    "YouTube Data API v3 is not configured on the backend. Add YOUTUBE_API_KEY to import playlists.",
                    503,
                    data={"code": "not_configured"},
                )
            )
        try:
            pl_res = fetch_youtube_playlist_video_ids(playlist_id, max_items=max_items, config=yt_cfg)
        except YouTubeApiError as exc:
            return _attach_no_store(error_response(str(exc), exc.status_code, data={"code": exc.code}))
        video_ids = pl_res["video_ids"]
        api_calls += int(pl_res.get("api_calls") or 0)
        truncated = bool(pl_res.get("truncated"))
        total_results = pl_res.get("total_results")
    else:
        video_ids, invalid = _parse_batch_video_tokens(body)
        if not video_ids and not invalid:
            return _attach_no_store(
                error_response("Provide a YouTube playlist URL or at least one valid YouTube URL / video ID.", 400)
            )

    if not video_ids:
        return _attach_no_store(
            success_response(
                {
                    "items": [],
                    "duplicates": [],
                    "skipped": invalid,
                    "api_configured": bool(yt_cfg.is_configured),
                    "playlist_id": playlist_id,
                    "total_results": total_results,
                    "stats": {
                        "requested": len(invalid),
                        "ready": 0,
                        "duplicates": 0,
                        "skipped": len(invalid),
                        "api_calls": api_calls,
                        "truncated": truncated,
                        "quota_exceeded": False,
                    },
                }
            )
        )

    existing_map: dict[str, tuple[str, str]] = {}
    conn = None
    try:
        conn = _open_ready_vibe_db()
        existing_map = _existing_youtube_statuses(conn, video_ids)
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()

    duplicates: list[dict[str, object]] = []
    lookup_ids: list[str] = []
    for vid in video_ids:
        if vid in existing_map:
            track_id, status = existing_map[vid]
            duplicates.append({"video_id": vid, "track_id": track_id, "status": status})
        else:
            lookup_ids.append(vid)

    items: list[dict[str, object]] = []
    skipped: list[dict[str, str]] = list(invalid)
    quota_exceeded = False

    if lookup_ids:
        cats_for_lookup = _load_enabled_categories_safe()
        if yt_cfg.is_configured:
            batch_res = fetch_youtube_videos_metadata_batch(lookup_ids, config=yt_cfg)
            api_calls += int(batch_res.get("api_calls") or 0)
            quota_exceeded = bool(batch_res.get("quota_exceeded"))
            for vid in lookup_ids:
                meta = batch_res["items"].get(vid)
                if meta is not None:
                    suggestion = classify_youtube_metadata(
                        title=meta.get("title"),
                        tags=meta.get("tags"),
                        description=meta.get("description"),
                        artist_name=meta.get("channel_title"),
                        categories=cats_for_lookup,
                    )
                    items.append(
                        {
                            "video_id": vid,
                            "title": meta.get("title") or "",
                            "artist_name": meta.get("channel_title") or "",
                            "channel_title": meta.get("channel_title") or "",
                            "duration_ms": meta.get("duration_ms"),
                            "thumbnail_url": meta.get("thumbnail_url"),
                            "description": meta.get("description"),
                            "tags": meta.get("tags") or [],
                            "category_id": meta.get("category_id"),
                            "language": _language_label(meta.get("default_language")) if meta.get("default_language") else None,
                            "embeddable": meta.get("embeddable"),
                            "privacy_status": meta.get("privacy_status"),
                            "region_restricted": bool(meta.get("region_restricted")),
                            "blocked_regions": meta.get("blocked_regions") or [],
                            "allowed_regions": meta.get("allowed_regions") or [],
                            "age_restricted": bool(meta.get("age_restricted")),
                            "made_for_kids": bool(meta.get("made_for_kids")),
                            "licensed_content": bool(meta.get("licensed_content")),
                            "live_broadcast_content": meta.get("live_broadcast_content") or "none",
                            "yt_license": meta.get("yt_license"),
                            "cached": bool(meta.get("cached")),
                            "api_status": "verified",
                            "suggested_region_tag": suggestion["region_tag"],
                            "suggested_category_slug": suggestion["category_slug"],
                            "suggested_genre": suggestion["genre"],
                            "suggested_mood": suggestion["mood"],
                            "classification_label": suggestion["label"],
                            "classification_reason": suggestion["reason"],
                            "classification_matched": suggestion["matched"],
                        }
                    )
                else:
                    err = batch_res["errors"].get(vid) or {"code": "unavailable", "message": "Unavailable video."}
                    skipped.append({"input": vid, "code": err["code"], "message": err["message"]})
        else:
            for vid in lookup_ids:
                items.append(
                    {
                        "video_id": vid,
                        "title": "",
                        "artist_name": "",
                        "channel_title": "",
                        "duration_ms": None,
                        "thumbnail_url": None,
                        "description": None,
                        "tags": [],
                        "category_id": None,
                        "language": None,
                        "embeddable": None,
                        "privacy_status": None,
                        "region_restricted": False,
                        "blocked_regions": [],
                        "allowed_regions": [],
                        "age_restricted": False,
                        "made_for_kids": False,
                        "licensed_content": False,
                        "live_broadcast_content": "none",
                        "yt_license": None,
                        "cached": False,
                        "api_status": "not_configured",
                    }
                )

    return _attach_no_store(
        success_response(
            {
                "items": items,
                "duplicates": duplicates,
                "skipped": skipped,
                "api_configured": bool(yt_cfg.is_configured),
                "playlist_id": playlist_id,
                "total_results": total_results,
                "stats": {
                    "requested": len(video_ids) + len(invalid),
                    "ready": len(items),
                    "duplicates": len(duplicates),
                    "skipped": len(skipped),
                    "api_calls": api_calls,
                    "truncated": truncated,
                    "quota_exceeded": quota_exceeded,
                },
            }
        )
    )


@vibe_bp.post("/admin/tracks/youtube/batch")
@admin_token_required
def admin_create_youtube_tracks_batch():
    """Register up to 500 reviewed YouTube track references as pending_review.

    Security & licensing guarantees (identical to single-track endpoint):
    - Requires `vibe.import` permission and `imports_enabled=true`.
    - Strictly rejects arbitrary media URLs (`audio_url`, `stream_url`, etc.).
    - Deduplicates inside the batch and against existing `vibe_tracks` rows.
    - Always inserts `audio_object_key=NULL`, `composition_verified=0`,
      `recording_verified=0`, `status='pending_review'`, `license_status='unverified'`.
    - Admin manually verifies & publishes each track later.
    """
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_youtube_batch", str(admin_id), max_requests=10, window_seconds=60):
        return _attach_no_store(error_response("Rate limit reached. Please wait a moment.", 429))

    body = request.get_json(silent=True)
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid JSON request body.", 400))
    raw_items = body.get("items")
    if not isinstance(raw_items, list) or not raw_items:
        return _attach_no_store(error_response("Provide a non-empty items array.", 400))
    if len(raw_items) > YOUTUBE_BATCH_MAX_ITEMS:
        return _attach_no_store(
            error_response(f"Batch limit is {YOUTUBE_BATCH_MAX_ITEMS} tracks per request.", 400)
        )

    defaults = body.get("defaults") if isinstance(body.get("defaults"), dict) else {}
    def_region_raw = str(defaults.get("region_tag") or "auto").strip().lower()
    def_region_is_auto = def_region_raw in ("", "auto", "other")
    if not def_region_is_auto and def_region_raw not in _ALLOWED_REGION_TAGS:
        return _attach_no_store(error_response("Invalid default region_tag.", 400))
    def_region = "other" if def_region_is_auto else def_region_raw
    def_cat_raw = str(defaults.get("category_slug") or "").strip().lower()
    if def_cat_raw and not _SLUG_RE.match(def_cat_raw):
        return _attach_no_store(error_response("Invalid default category_slug.", 400))
    def_cat = def_cat_raw or None
    def_license = str(defaults.get("license_code") or "original").strip().lower()
    if def_license not in _ALLOWED_MANUAL_LICENSES:
        return _attach_no_store(
            error_response("Default license_code must be cc0, pdm, cc-by, or original.", 400)
        )
    def_ver, def_lic_url = _ALLOWED_MANUAL_LICENSES[def_license]
    def_lic_version = str(defaults.get("license_version") or def_ver).strip()[:20] or def_ver
    try:
        def_lic_url_clean = _valid_https_url_or_none(str(defaults.get("license_url") or def_lic_url).strip()) or ""
    except ValueError:
        return _attach_no_store(error_response("Default License URL must be a valid HTTPS URL.", 400))
    if def_license in ("cc0", "pdm", "cc-by") and not def_lic_url_clean:
        def_lic_url_clean = def_lic_url
    def_genre = str(defaults.get("genre") or "").strip()[:40] or None
    def_mood = str(defaults.get("mood") or "").strip()[:40] or None
    def_language = str(defaults.get("language") or "").strip()[:40] or None
    def_rights_notes = str(defaults.get("rights_notes") or "").strip()[:400]

    # Pre-validate every row cleanly before opening a write transaction
    prepared: list[dict[str, object]] = []
    failed: list[dict[str, str]] = []
    seen_ids: set[str] = set()
    skipped_duplicates: list[dict[str, str]] = []

    for idx, entry in enumerate(raw_items):
        if not isinstance(entry, dict):
            failed.append({"index": str(idx), "video_id": "", "message": "Invalid item object."})
            continue
        if any(k in entry for k in ("audio_url", "stream_url", "remote_url", "file_url")):
            failed.append({
                "index": str(idx),
                "video_id": str(entry.get("video_id") or "")[:32],
                "message": "Arbitrary remote media URLs are forbidden.",
            })
            continue

        raw_id = entry.get("video_id") if entry.get("video_id") is not None else entry.get("youtube_url", entry.get("url"))
        try:
            video_id = extract_youtube_video_id(raw_id)
        except ValueError as exc:
            failed.append({"index": str(idx), "video_id": str(raw_id or "")[:32], "message": str(exc)})
            continue

        if video_id in seen_ids:
            skipped_duplicates.append({"video_id": video_id, "reason": "duplicate_in_batch"})
            continue
        seen_ids.add(video_id)

        title = str(entry.get("title") or "").strip()[:180]
        artist_name = str(entry.get("artist_name") or entry.get("channel_title") or "").strip()[:140]
        if not title:
            failed.append({"index": str(idx), "video_id": video_id, "message": "Track title is required."})
            continue
        if not artist_name:
            failed.append({"index": str(idx), "video_id": video_id, "message": "Artist name is required."})
            continue

        duration_ms = None
        if entry.get("duration_ms") is not None and entry.get("duration_ms") != "":
            raw_dur = entry.get("duration_ms")
            if type(raw_dur) is not int or raw_dur < 0 or raw_dur > _MAX_MANUAL_DURATION_MS:
                failed.append({"index": str(idx), "video_id": video_id, "message": "Invalid duration_ms."})
                continue
            duration_ms = raw_dur

        raw_item_region = str(entry.get("region_tag") or "").strip().lower()
        if raw_item_region == "auto":
            region_tag = "other"
            auto_classify_row = not bool(str(entry.get("category_slug") or def_cat or "").strip())
        elif raw_item_region in _ALLOWED_REGION_TAGS:
            region_tag = raw_item_region
            auto_classify_row = raw_item_region == "other" and not bool(str(entry.get("category_slug") or def_cat or "").strip())
        else:
            region_tag = def_region
            auto_classify_row = def_region_is_auto and not bool(str(entry.get("category_slug") or def_cat or "").strip())

        cat_val = str(entry.get("category_slug") or def_cat or "").strip().lower()
        category_slug = cat_val if (cat_val and _SLUG_RE.match(cat_val)) else def_cat

        lic_code = str(entry.get("license_code") or def_license).strip().lower()
        if lic_code not in _ALLOWED_MANUAL_LICENSES:
            lic_code = def_license
        l_def_ver, l_def_url = _ALLOWED_MANUAL_LICENSES[lic_code]
        lic_ver = str(entry.get("license_version") or (def_lic_version if lic_code == def_license else l_def_ver)).strip()[:20] or l_def_ver
        lic_url = def_lic_url_clean if lic_code == def_license else l_def_url

        try:
            cover_url = _valid_https_url_or_none(entry.get("cover_url") or entry.get("thumbnail_url"))
        except ValueError:
            cover_url = None

        genre = str(entry.get("genre") or def_genre or "").strip()[:40] or None
        mood = str(entry.get("mood") or def_mood or "").strip()[:40] or None
        language = str(entry.get("language") or def_language or "").strip()[:40] or None
        description = clean_track_description(entry.get("description"))
        raw_tags = entry.get("search_tags") if "search_tags" in entry else entry.get("tags")
        search_tags = normalize_search_tags_text(raw_tags)
        rights_holder = str(entry.get("rights_holder") or artist_name).strip()[:140] or artist_name
        watch_url = youtube_watch_url(video_id)
        embed_url = youtube_embed_url(video_id)

        if lic_code == "cc-by":
            attribution = f'"{title}" by {artist_name} — Licensed under CC BY {lic_ver} ({lic_url})'
        elif lic_code in ("cc0", "pdm"):
            attribution = f"{title} — {artist_name} ({lic_code.upper()} {lic_ver})"
        else:
            attribution = f"{title} — {artist_name} (YouTube)"

        note_parts = ["YouTube reference added via Admin Panel batch import (no audio stored)."]
        if entry.get("api_status") == "verified":
            note_parts.append(f"YouTube API checked ({entry.get('privacy_status') or 'unknown'}, embeddable).")
            if entry.get("region_restricted"):
                note_parts.append("Warning: region restrictions reported.")
            if entry.get("age_restricted"):
                note_parts.append("Warning: age-restricted video.")
        if def_rights_notes:
            note_parts.append(def_rights_notes)
        note_parts.append("Dual-rights verification required before publishing.")
        verification_notes = " ".join(note_parts)[:500]

        safe_meta = {
            "video_id": video_id,
            "embed_url": embed_url,
            "uploader_admin_id": admin_id,
            "batch_import": True,
            "composition_declared": False,
            "recording_declared": False,
            "api_verification": {
                "status": entry.get("api_status") if entry.get("api_status") in ("verified", "not_configured") else "not_checked",
                "privacy_status": entry.get("privacy_status"),
                "embeddable": entry.get("embeddable"),
                "category_id": str(entry.get("category_id") or "")[:16] or None,
                "blocked_regions": [str(c).upper()[:2] for c in (entry.get("blocked_regions") or [])[:50] if isinstance(c, str) and len(c) == 2],
                "allowed_regions": [str(c).upper()[:2] for c in (entry.get("allowed_regions") or [])[:50] if isinstance(c, str) and len(c) == 2],
                "made_for_kids": bool(entry.get("made_for_kids")),
                "licensed_content": bool(entry.get("licensed_content")),
                "yt_license": entry.get("yt_license"),
            },
        }

        prepared.append({
            "video_id": video_id,
            "title": title,
            "artist_name": artist_name,
            "rights_holder": rights_holder,
            "duration_ms": duration_ms,
            "region_tag": region_tag,
            "auto_classify": auto_classify_row,
            "category_slug": category_slug,
            "genre": genre,
            "mood": mood,
            "language": language,
            "cover_url": cover_url,
            "description": description,
            "search_tags": search_tags,
            "license_code": lic_code,
            "license_version": lic_ver,
            "license_url": lic_url,
            "attribution": attribution,
            "verification_notes": verification_notes,
            "watch_url": watch_url,
            "safe_meta": safe_meta,
        })

    added: list[dict[str, str]] = []
    conn = None
    try:
        conn = _open_ready_vibe_db()
        settings = _read_settings(conn)
        if not settings["imports_enabled"]:
            return _attach_no_store(error_response("Music imports are currently paused in Vibe Settings.", 403))

        existing_map = _existing_youtube_statuses(conn, [p["video_id"] for p in prepared])
        cats = _load_enabled_categories_safe(conn)
        now = _utc_now_iso()

        for item in prepared:
            vid = item["video_id"]
            if vid in existing_map:
                skipped_duplicates.append({"video_id": vid, "reason": "already_in_catalogue"})
                continue
            if item.get("auto_classify"):
                suggestion = classify_youtube_metadata(
                    title=item["title"],
                    tags=item["search_tags"],
                    description=item["description"],
                    artist_name=item["artist_name"],
                    categories=cats,
                )
                if suggestion["matched"]:
                    item["region_tag"] = suggestion["region_tag"]
                    item["category_slug"] = suggestion["category_slug"]
                    if not item["genre"] and suggestion["genre"]:
                        item["genre"] = suggestion["genre"]
                    if not item["mood"] and suggestion["mood"]:
                        item["mood"] = suggestion["mood"]
            track_id = str(uuid.uuid4())
            job_id = str(uuid.uuid4())
            try:
                conn.execute(
                    """
                    INSERT INTO vibe_tracks (
                        id, title, artist_name, album_title, genre, mood, language, region_tag,
                        category_slug, is_featured, rights_holder, composition_verified, recording_verified,
                        duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
                        audio_sha256, audio_etag, cover_url, description, search_tags,
                        source_provider, source_track_id,
                        source_url, source_landing_url, status, is_active, submitted_by_admin_id,
                        created_at, updated_at
                    ) VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, 0, ?, 0, 0, ?, NULL, NULL, NULL, NULL, NULL, ?, ?, ?, 'youtube', ?, ?, ?, 'pending_review', 1, ?, ?, ?)
                    """,
                    (
                        track_id,
                        item["title"],
                        item["artist_name"],
                        item["genre"],
                        item["mood"],
                        item["language"],
                        item["region_tag"],
                        item["category_slug"],
                        item["rights_holder"],
                        item["duration_ms"],
                        item["cover_url"],
                        item["description"],
                        item["search_tags"],
                        vid,
                        item["watch_url"],
                        item["watch_url"],
                        admin_id,
                        now,
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO vibe_track_licenses (
                        id, track_id, license_code, license_version, license_url, license_status,
                        source_provider, source_name, source_landing_url, source_audio_url_host,
                        creator_name, creator_url, rights_holder, composition_verified, recording_verified,
                        attribution_text, verification_notes, raw_metadata_json, created_at, updated_at
                    ) VALUES (?, ?, ?, ?, ?, 'unverified', 'youtube', 'youtube', ?, 'www.youtube-nocookie.com', ?, NULL, ?, 0, 0, ?, ?, ?, ?, ?)
                    """,
                    (
                        str(uuid.uuid4()),
                        track_id,
                        item["license_code"],
                        item["license_version"],
                        item["license_url"],
                        item["watch_url"],
                        item["artist_name"],
                        item["rights_holder"],
                        item["attribution"],
                        item["verification_notes"],
                        _json.dumps(item["safe_meta"]),
                        now,
                        now,
                    ),
                )
                conn.execute(
                    """
                    INSERT INTO vibe_import_jobs
                        (id, provider, provider_track_id, track_id, requested_by_admin_id, state, bytes_downloaded, error_message, created_at, updated_at)
                    VALUES (?, 'youtube', ?, ?, ?, 'awaiting_approval', 0, NULL, ?, ?)
                    """,
                    (job_id, vid, track_id, admin_id, now, now),
                )
                added.append({"track_id": track_id, "video_id": vid, "title": item["title"]})
            except sqlite3.IntegrityError:
                skipped_duplicates.append({"video_id": vid, "reason": "already_in_catalogue"})

        conn.commit()
        _audit(
            conn,
            admin_id,
            "vibe_youtube_batch_add",
            "vibe_track",
            f"batch:{len(added)}",
            f"Batch added {len(added)} YouTube tracks as pending_review (duplicates={len(skipped_duplicates)}, failed={len(failed)}, license={def_license})",
        )
        return _attach_no_store(
            success_response(
                {
                    "added": added,
                    "skipped_duplicates": skipped_duplicates,
                    "failed": failed,
                    "summary": {
                        "added_count": len(added),
                        "duplicate_count": len(skipped_duplicates),
                        "failed_count": len(failed),
                    },
                },
                message=f"Added {len(added)} YouTube tracks for manual verification and approval",
                code=201,
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.get("/admin/import-jobs")
@admin_token_required
def admin_list_import_jobs():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    page, limit = _parse_pagination(default_limit=25, max_limit=100)
    offset = (page - 1) * limit
    conn = None
    try:
        conn = _open_ready_vibe_db()
        rows = conn.execute(
            """
            SELECT j.id, j.provider, j.provider_track_id, j.track_id, j.requested_by_admin_id,
                   j.state, j.bytes_downloaded, j.error_message, j.created_at, j.updated_at,
                   t.title AS track_title, t.status AS track_status
            FROM vibe_import_jobs j
            LEFT JOIN vibe_tracks t ON t.id = j.track_id
            ORDER BY j.created_at DESC
            LIMIT ? OFFSET ?
            """,
            (limit, offset),
        ).fetchall()
        total = int(conn.execute("SELECT COUNT(*) FROM vibe_import_jobs").fetchone()[0] or 0)
        return _attach_no_store(success_response({"jobs": [row_to_dict(r) for r in rows], "total": total, "page": page, "limit": limit}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/auto-categorize")
@admin_token_required
def admin_auto_categorize_tracks():
    """Classify existing tracks into Vibe categories using stored YouTube metadata.

    Only updates `region_tag`, `category_slug`, and empty `genre`/`mood`.
    Never alters `status`, `is_active`, `license_status`, or verification flags.
    """
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        return _attach_no_store(error_response("Invalid JSON request body.", 400))

    dry_run = bool(body.get("dry_run", True))
    only_unassigned = bool(body.get("only_unassigned", True))
    source_filter = str(body.get("source_provider") or "youtube").strip().lower()
    if source_filter not in ("youtube", "all"):
        source_filter = "youtube"

    clauses = []
    if source_filter == "youtube":
        clauses.append("source_provider = 'youtube'")
    if only_unassigned:
        clauses.append("(region_tag IS NULL OR TRIM(region_tag) = '' OR LOWER(region_tag) IN ('other', 'music'))")
        clauses.append("(category_slug IS NULL OR TRIM(category_slug) = '')")
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    admin_id = _admin_id()
    conn = None
    try:
        conn = _open_ready_vibe_db()
        cats = _load_enabled_categories_safe(conn)
        rows = conn.execute(
            f"""
            SELECT id, title, artist_name, search_tags, description,
                   region_tag, category_slug, genre, mood
            FROM vibe_tracks
            {where_sql}
            LIMIT 2000
            """
        ).fetchall()

        now = _utc_now_iso()
        updates: list[tuple] = []
        breakdown: dict[str, int] = {}
        samples: list[dict[str, object]] = []
        matched = 0

        for r in rows:
            item = row_to_dict(r)
            suggestion = classify_youtube_metadata(
                title=item.get("title"),
                tags=item.get("search_tags"),
                description=item.get("description"),
                artist_name=item.get("artist_name"),
                categories=cats,
            )
            if not suggestion["matched"]:
                continue
            target_region = suggestion["region_tag"]
            target_cat = suggestion["category_slug"]
            cur_region = str(item.get("region_tag") or "").strip().lower()
            cur_cat = str(item.get("category_slug") or "").strip().lower() or None
            if cur_region == target_region and cur_cat == target_cat:
                continue
            matched += 1
            label = suggestion["label"] or target_region
            breakdown[label] = breakdown.get(label, 0) + 1
            if len(samples) < 10:
                samples.append({
                    "id": item["id"],
                    "title": item.get("title") or "",
                    "from_region": cur_region or "other",
                    "to_region": target_region,
                    "to_label": label,
                    "reason": suggestion["reason"],
                })
            next_genre = item.get("genre") or suggestion["genre"]
            next_mood = item.get("mood") or suggestion["mood"]
            updates.append((target_region, target_cat, next_genre, next_mood, now, item["id"]))

        if not dry_run and updates:
            conn.executemany(
                """
                UPDATE vibe_tracks
                SET region_tag = ?, category_slug = ?, genre = ?, mood = ?, updated_at = ?
                WHERE id = ?
                """,
                updates,
            )
            conn.commit()
            _audit(conn, admin_id, "vibe_auto_categorize", "vibe_catalogue", "batch", f"updated={len(updates)} source={source_filter} only_unassigned={only_unassigned}")

        return _attach_no_store(
            success_response(
                {
                    "dry_run": dry_run,
                    "scanned": len(rows),
                    "matched": matched,
                    "updated": 0 if dry_run else len(updates),
                    "breakdown": breakdown,
                    "samples": samples,
                }
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/import-jobs/<job_id>/retry")
@admin_token_required
def admin_retry_import_job(job_id: str):
    denied = _require_vibe_permission("vibe.import")
    if denied:
        return denied
    safe_job = _valid_track_id(job_id)
    if not safe_job:
        return _attach_no_store(error_response("Invalid job ID", 400))
    conn = None
    try:
        conn = _open_ready_vibe_db()
        row = conn.execute(
            "SELECT id, provider, provider_track_id, state FROM vibe_import_jobs WHERE id = ? LIMIT 1",
            (safe_job,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Import job not found", 404))
        if row[1] != "openverse":
            return _attach_no_store(error_response("Only Openverse import jobs can be retried", 400))
        if row[3] not in ("failed",):
            return _attach_no_store(error_response("Only failed import jobs can be retried safely", 409))
        oid = validate_openverse_id(row[2])
        return _perform_single_openverse_import(conn, openverse_id=oid, admin_id=_admin_id(), job_id=safe_job)
    except (OpenverseError, VibeConfigError) as exc:
        return _attach_no_store(error_response(str(exc), 400))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Track management, preview, dual-rights verification & safe deletion
# ---------------------------------------------------------------------------

@vibe_bp.get("/admin/tracks")
@admin_token_required
def admin_list_tracks():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied

    page, limit = _parse_pagination()
    offset = (page - 1) * limit
    clauses = []
    params: list[object] = []

    status_filter = (request.args.get("status") or "").strip().lower()
    if status_filter in _ALLOWED_STATUS_FILTERS:
        clauses.append("t.status = ?")
        params.append(status_filter)

    lic_filter = (request.args.get("license_status") or "").strip().lower()
    if lic_filter in ("unverified", "verified", "rejected", "revoked"):
        clauses.append("l.license_status = ?")
        params.append(lic_filter)

    cat_slug = (request.args.get("category_slug") or "").strip().lower()
    if _SLUG_RE.match(cat_slug):
        clauses.append("t.category_slug = ?")
        params.append(cat_slug)

    source_filter = (request.args.get("source_provider") or "").strip().lower()
    if source_filter == "youtube":
        clauses.append("t.source_provider = 'youtube'")
    elif source_filter == "b2":
        clauses.append("t.audio_object_key IS NOT NULL")

    if (request.args.get("featured") or "").strip().lower() in ("1", "true"):
        clauses.append("COALESCE(t.is_featured, 0) = 1")

    q = (request.args.get("q") or "").strip()[:80]
    if q:
        like = f"%{q}%"
        clauses.append(
            "("
            "LOWER(t.title) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.artist_name, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.album_title, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.genre, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.mood, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.language, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.search_tags, '')) LIKE LOWER(?) OR "
            "LOWER(COALESCE(t.description, '')) LIKE LOWER(?)"
            ")"
        )
        params.extend([like] * 8)

    sort_key = (request.args.get("sort") or "newest").strip().lower()
    order_sql = _ALLOWED_SORT_MODES.get(sort_key, _ALLOWED_SORT_MODES["newest"])
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    conn = None
    try:
        conn = _open_ready_vibe_db()
        total = int(
            conn.execute(
                f"SELECT COUNT(*) FROM vibe_tracks t LEFT JOIN vibe_track_licenses l ON l.track_id = t.id {where_sql}",
                tuple(params),
            ).fetchone()[0]
            or 0
        )
        rows = conn.execute(
            f"""
            SELECT t.id, t.title, t.artist_name, t.genre, t.mood, t.language, t.region_tag,
                   t.category_slug, COALESCE(t.is_featured, 0) AS is_featured,
                   COALESCE(t.rights_holder, l.rights_holder) AS rights_holder,
                   COALESCE(t.composition_verified, l.composition_verified, 0) AS composition_verified,
                   COALESCE(t.recording_verified, l.recording_verified, 0) AS recording_verified,
                   t.cover_url, t.description, t.search_tags,
                   t.duration_ms, t.audio_mime_type, t.audio_size_bytes,
                   t.source_provider, t.source_track_id, t.source_landing_url, t.status, t.is_active,
                   t.approved_by_admin_id, t.approved_at, t.published_at, t.rejection_reason,
                   t.created_at, t.updated_at,
                   l.id AS license_id, l.license_code, l.license_version, l.license_url,
                   l.license_status, l.source_name, l.verified_by_admin_id, l.verified_at,
                   l.verification_notes, l.attribution_text, l.usage_mask
            FROM vibe_tracks t
            LEFT JOIN vibe_track_licenses l ON l.track_id = t.id
            {where_sql}
            ORDER BY {order_sql}
            LIMIT ? OFFSET ?
            """,
            (*params, limit, offset),
        ).fetchall()
        return _attach_no_store(
            success_response({"tracks": [dict(row_to_dict(r), permissions=grants(r["usage_mask"])) for r in rows], "total": total, "page": page, "limit": limit})
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.patch("/admin/tracks/<track_id>")
@admin_token_required
def admin_update_track_metadata(track_id: str):
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    body = json_dict_body(request)
    updates: list[str] = []
    params: list[object] = []

    if "title" in body:
        title = str(body.get("title") or "").strip()[:180]
        if not title:
            return _attach_no_store(error_response("Title cannot be empty", 400))
        updates.append("title = ?")
        params.append(title)
    if "artist_name" in body:
        updates.append("artist_name = ?")
        params.append(str(body.get("artist_name") or "").strip()[:140] or None)
    if "rights_holder" in body:
        updates.append("rights_holder = ?")
        params.append(str(body.get("rights_holder") or "").strip()[:140] or None)
    if "genre" in body:
        updates.append("genre = ?")
        params.append(str(body.get("genre") or "").strip()[:40] or None)
    if "mood" in body:
        updates.append("mood = ?")
        params.append(str(body.get("mood") or "").strip()[:40] or None)
    if "language" in body:
        updates.append("language = ?")
        params.append(str(body.get("language") or "").strip()[:40] or None)
    if "description" in body:
        updates.append("description = ?")
        params.append(clean_track_description(body.get("description")))
    if "search_tags" in body or "tags" in body:
        raw_tags = body.get("search_tags") if "search_tags" in body else body.get("tags")
        updates.append("search_tags = ?")
        params.append(normalize_search_tags_text(raw_tags))
    if "region_tag" in body:
        rt = str(body.get("region_tag") or "other").strip().lower()
        if rt not in _ALLOWED_REGION_TAGS:
            return _attach_no_store(error_response("Invalid region_tag", 400))
        updates.append("region_tag = ?")
        params.append(rt)
    if "category_slug" in body:
        cs = str(body.get("category_slug") or "").strip().lower()
        if cs and not _SLUG_RE.match(cs):
            return _attach_no_store(error_response("Invalid category_slug", 400))
        updates.append("category_slug = ?")
        params.append(cs or None)
    if "cover_url" in body:
        try:
            cover = _valid_https_url_or_none(body.get("cover_url"))
        except ValueError as exc:
            return _attach_no_store(error_response(str(exc), 400))
        updates.append("cover_url = ?")
        params.append(cover)
    if "is_featured" in body:
        updates.append("is_featured = ?")
        params.append(1 if body.get("is_featured") else 0)

    if not updates:
        return _attach_no_store(error_response("No valid metadata fields provided", 400))

    now = _utc_now_iso()
    updates.append("updated_at = ?")
    params.append(now)
    params.append(safe_id)

    conn = None
    try:
        conn = _open_ready_vibe_db()
        cur = conn.execute(f"UPDATE vibe_tracks SET {', '.join(updates)} WHERE id = ?", tuple(params))
        conn.commit()
        if cur.rowcount == 0:
            return _attach_no_store(error_response("Track not found", 404))
        _audit(conn, _admin_id(), "vibe_track_update", "vibe_track", safe_id, f"Updated fields: {', '.join(k for k in body.keys() if k != 'confirm')[:120]}")
        return _attach_no_store(success_response({"track_id": safe_id, "updated": True}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/<track_id>/preview")
@admin_token_required
def admin_preview_track(track_id: str):
    """Short-lived (120s) presigned B2 GET URL for admin track preview (no downloads)."""
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    admin_id = _admin_id()
    if not check_vibe_rate_limit("vibe_admin_preview", str(admin_id), max_requests=30, window_seconds=60):
        return _attach_no_store(error_response("Too many preview requests.", 429))
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    try:
        b2_cfg = get_vibe_b2_config()
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    if not b2_cfg.is_configured:
        return _attach_no_store(error_response("Backblaze B2 is not configured yet.", 503))

    conn = None
    try:
        conn = _open_ready_vibe_db()
        row = conn.execute(
            "SELECT id, audio_object_key, audio_mime_type, duration_ms FROM vibe_tracks WHERE id = ? LIMIT 1",
            (safe_id,),
        ).fetchone()
        if not row or not row[1]:
            return _attach_no_store(error_response("Track audio not found", 404))
        validate_object_key(row[1])
        signed = BackblazeB2Client(b2_cfg).generate_presigned_stream_url(
            row[1],
            expires_in=120,
            content_type=row[2],
        )
        return _attach_no_store(
            success_response(
                {
                    "track_id": safe_id,
                    "stream_url": signed["url"],
                    "expires_in_seconds": signed["expires_in_seconds"],
                    "expires_at": signed["expires_at"],
                    "mime_type": row[2],
                    "duration_ms": row[3],
                    "download_allowed": False,
                }
            )
        )
    except (ValueError, VibeConfigError) as exc:
        return _attach_no_store(error_response(str(exc), 400))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/<track_id>/verify-license")
@admin_token_required
def admin_verify_track_license(track_id: str):
    denied = _require_vibe_permission("vibe.verify_license")
    if denied:
        return denied
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    body = json_dict_body(request)
    new_status = str(body.get("license_status") or "").strip().lower()
    if new_status not in _ALLOWED_LICENSE_STATUS_UPDATES:
        return _attach_no_store(error_response("license_status must be verified, rejected, or revoked", 400))

    notes = str(body.get("notes") or "").strip()[:500] or None
    rights_holder = str(body.get("rights_holder") or "").strip()[:140] or None
    comp_ok = body.get("composition_verified") is True
    rec_ok = body.get("recording_verified") is True
    try:
        usage_mask = encode_grants(body.get("permissions", {"stream": True})) if new_status == "verified" else 0
    except ValueError:
        return _attach_no_store(error_response("Invalid usage permissions", 400))

    # Never verify solely from provider metadata: when explicit booleans are sent
    # or missing in dual-rights mode, require BOTH composition and recording flags + notes.
    if new_status == "verified" and not (comp_ok and rec_ok and notes):
        return _attach_no_store(
            error_response(
                "Confirm both composition_verified=true and recording_verified=true with verification notes before marking verified.",
                400,
            )
        )

    admin_id = _admin_id()
    conn = None
    try:
        conn = _open_ready_vibe_db()
        row = conn.execute(
            "SELECT id, license_code FROM vibe_track_licenses WHERE track_id = ? LIMIT 1",
            (safe_id,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Track license metadata not found", 404))
        try:
            update_lyrics(conn, safe_id, usage_mask, body.get("timed_lyrics"))
        except ValueError as exc:
            return _attach_no_store(error_response(str(exc), 400))
        now = _utc_now_iso()
        verified_flag = 1 if (new_status == "verified" and comp_ok) else 0
        rec_flag = 1 if (new_status == "verified" and rec_ok) else 0
        tx_statements = [
            (
                """
                UPDATE vibe_track_licenses
                SET license_status = ?, usage_mask = ?, verified_by_admin_id = ?, verified_at = ?,
                    verification_notes = COALESCE(?, verification_notes),
                    rights_holder = COALESCE(?, rights_holder),
                    composition_verified = ?, recording_verified = ?, updated_at = ?
                WHERE track_id = ?
                """,
                (
                    new_status,
                    usage_mask,
                    admin_id,
                    now,
                    notes,
                    rights_holder,
                    verified_flag,
                    rec_flag,
                    now,
                    safe_id,
                ),
            ),
            (
                """
                UPDATE vibe_tracks
                SET rights_holder = COALESCE(?, rights_holder),
                    composition_verified = ?, recording_verified = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    rights_holder,
                    verified_flag,
                    rec_flag,
                    now,
                    safe_id,
                ),
            ),
        ]
        if new_status in ("rejected", "revoked"):
            tx_statements.append(
                (
                    """
                    UPDATE vibe_tracks
                    SET status = 'rejected', is_active = 0, rejection_reason = ?, updated_at = ?
                    WHERE id = ?
                    """,
                    (notes or f"License {new_status}", now, safe_id),
                )
            )
        execute_atomic(conn, tx_statements)
        _audit(conn, admin_id, "vibe_license_update", "vibe_track", safe_id, f"license_status={new_status} usage_mask={usage_mask} comp={int(comp_ok)} rec={int(rec_ok)}")
        return _attach_no_store(
            success_response(
                {
                    "track_id": safe_id,
                    "license_status": new_status,
                    "composition_verified": new_status == "verified" and comp_ok,
                    "recording_verified": new_status == "verified" and rec_ok,
                }
            )
        )
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/tracks/<track_id>/review")
@admin_token_required
def admin_review_track(track_id: str):
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    body = json_dict_body(request)
    action = str(body.get("action") or "").strip().lower()
    if action not in _ALLOWED_REVIEW_ACTIONS:
        return _attach_no_store(error_response("action must be approve, publish, unpublish, reject, or archive", 400))
    reason = str(body.get("reason") or "").strip()[:300] or None

    admin_id = _admin_id()
    conn = None
    try:
        conn = _open_ready_vibe_db()
        row = conn.execute(
            """
            SELECT t.id, t.status, t.audio_object_key, t.source_provider, t.source_track_id,
                   l.license_status,
                   COALESCE(l.composition_verified, 0) AS comp_v,
                   COALESCE(l.recording_verified, 0) AS rec_v
            FROM vibe_tracks t
            LEFT JOIN vibe_track_licenses l ON l.track_id = t.id
            WHERE t.id = ?
            LIMIT 1
            """,
            (safe_id,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Track not found", 404))
        track = row_to_dict(row)
        now = _utc_now_iso()

        if action in ("approve", "publish"):
            if track.get("license_status") != "verified" or not track.get("comp_v") or not track.get("rec_v"):
                return _attach_no_store(
                    error_response(
                        "Both composition and recording rights must be verified by an admin before approval or publishing.",
                        409,
                    )
                )
        if action == "publish" and not track.get("audio_object_key") and not is_youtube_track_row(track):
            return _attach_no_store(
                error_response(
                    "Cannot publish track without verified private audio object or valid YouTube video ID.",
                    409,
                )
            )

        if action == "approve":
            conn.execute(
                """
                UPDATE vibe_tracks
                SET status = 'approved', is_active = 1, approved_by_admin_id = ?,
                    approved_at = ?, rejection_reason = NULL, updated_at = ?
                WHERE id = ?
                """,
                (admin_id, now, now, safe_id),
            )
            new_status = "approved"
        elif action == "publish":
            conn.execute(
                """
                UPDATE vibe_tracks
                SET status = 'published', is_active = 1, approved_by_admin_id = COALESCE(approved_by_admin_id, ?),
                    approved_at = COALESCE(approved_at, ?), published_at = ?, rejection_reason = NULL, updated_at = ?
                WHERE id = ?
                """,
                (admin_id, now, now, now, safe_id),
            )
            new_status = "published"
        elif action == "unpublish":
            conn.execute(
                """
                UPDATE vibe_tracks
                SET status = 'approved', is_active = 0, updated_at = ?
                WHERE id = ?
                """,
                (now, safe_id),
            )
            new_status = "approved"
        elif action == "reject":
            conn.execute(
                """
                UPDATE vibe_tracks
                SET status = 'rejected', is_active = 0, rejection_reason = ?, updated_at = ?
                WHERE id = ?
                """,
                (reason, now, safe_id),
            )
            new_status = "rejected"
        else:
            conn.execute(
                "UPDATE vibe_tracks SET status = 'archived', is_active = 0, updated_at = ? WHERE id = ?",
                (now, safe_id),
            )
            new_status = "archived"

        conn.commit()
        _audit(conn, admin_id, f"vibe_track_{action}", "vibe_track", safe_id, f"status={new_status}")
        return _attach_no_store(success_response({"track_id": safe_id, "status": new_status}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.delete("/admin/tracks/<track_id>")
@admin_token_required
def admin_delete_track(track_id: str):
    denied = _require_vibe_permission("vibe.delete")
    if denied:
        return denied
    safe_id = _valid_track_id(track_id)
    if not safe_id:
        return _attach_no_store(error_response("Invalid track ID", 400))

    body = json_dict_body(request)
    if body.get("confirm") is False:
        return _attach_no_store(error_response("Track deletion cancelled (confirmation required).", 400))

    admin_id = _admin_id()
    conn = None
    try:
        conn = _open_ready_vibe_db()
        row = conn.execute(
            "SELECT id, status, audio_object_key FROM vibe_tracks WHERE id = ? LIMIT 1",
            (safe_id,),
        ).fetchone()
        if not row:
            return _attach_no_store(error_response("Track not found", 404))
        track = row_to_dict(row)
        if track.get("status") == "published":
            return _attach_no_store(error_response("Unpublish or archive the track before deleting it.", 409))

        obj_key = track.get("audio_object_key")
        # Delete DB rows atomically FIRST; only delete the B2 object after DB deletion
        # succeeds so a DB failure never leaves a row pointing at a wiped audio file.
        execute_atomic(conn, [
            ("DELETE FROM vibe_track_licenses WHERE track_id = ?", (safe_id,)),
            ("DELETE FROM vibe_tracks WHERE id = ?", (safe_id,)),
        ])
        try:
            _audit(conn, admin_id, "vibe_track_delete", "vibe_track", safe_id, "Deleted non-published track")
        except Exception as exc:
            logger.warning("Could not record audit log for deleted track %s: %s", safe_id, type(exc).__name__)
        try:
            conn.close()
        finally:
            conn = None
        if obj_key:
            try:
                BackblazeB2Client().delete_object(obj_key)
            except (VibeConfigError, VibeStorageError) as exc:
                logger.warning(
                    "Could not delete B2 object during track %s delete (possible orphan object): %s",
                    safe_id, type(exc).__name__,
                )
        return _attach_no_store(success_response({"track_id": safe_id, "deleted": True}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Category management
# ---------------------------------------------------------------------------

@vibe_bp.get("/admin/categories")
@admin_token_required
def admin_list_categories():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    conn = None
    try:
        conn = _open_ready_vibe_db()
        rows = conn.execute(
            """
            SELECT c.id, c.name, c.slug, c.region_tag, c.description, c.sort_order,
                   c.is_enabled, c.is_featured, c.created_at, c.updated_at,
                   COUNT(DISTINCT CASE WHEN t.status = 'published' AND t.is_active = 1 THEN t.id END) AS published_count,
                   COUNT(DISTINCT t.id) AS total_count
            FROM vibe_categories c
            LEFT JOIN vibe_tracks t
                ON t.category_slug = c.slug OR (t.category_slug IS NULL AND t.region_tag = c.region_tag)
            GROUP BY c.id
            ORDER BY c.sort_order ASC, c.name ASC
            """
        ).fetchall()
        return _attach_no_store(success_response({"categories": [row_to_dict(r) for r in rows]}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/categories")
@admin_token_required
def admin_create_category():
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied
    body = json_dict_body(request)
    name = str(body.get("name") or "").strip()[:60]
    slug = str(body.get("slug") or re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")).strip().lower()
    region_tag = str(body.get("region_tag") or "other").strip().lower()
    description = str(body.get("description") or "").strip()[:200] or None
    if not name or not _SLUG_RE.match(slug):
        return _attach_no_store(error_response("Valid category name and slug are required", 400))
    if region_tag not in _ALLOWED_REGION_TAGS:
        region_tag = "other"

    conn = None
    try:
        conn = _open_ready_vibe_db()
        max_order = int(conn.execute("SELECT COALESCE(MAX(sort_order), 0) FROM vibe_categories").fetchone()[0] or 0)
        now = _utc_now_iso()
        conn.execute(
            """
            INSERT INTO vibe_categories
                (id, name, slug, region_tag, description, sort_order, is_enabled, is_featured, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
            """,
            (slug, name, slug, region_tag, description, max_order + 1, 1 if body.get("is_featured") else 0, now, now),
        )
        conn.commit()
        _audit(conn, _admin_id(), "vibe_category_create", "vibe_category", slug, f"Created category '{name}'")
        return _attach_no_store(success_response({"id": slug, "slug": slug, "name": name}, code=201))
    except sqlite3.IntegrityError:
        return _attach_no_store(error_response("Category slug already exists", 409))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.patch("/admin/categories/<cat_id>")
@admin_token_required
def admin_update_category(cat_id: str):
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied
    safe_id = str(cat_id or "").strip().lower()
    if not _SLUG_RE.match(safe_id):
        return _attach_no_store(error_response("Invalid category ID", 400))

    body = json_dict_body(request)
    updates = []
    params: list[object] = []
    if "name" in body:
        name = str(body.get("name") or "").strip()[:60]
        if not name:
            return _attach_no_store(error_response("Category name cannot be empty", 400))
        updates.append("name = ?")
        params.append(name)
    if "description" in body:
        updates.append("description = ?")
        params.append(str(body.get("description") or "").strip()[:200] or None)
    if "region_tag" in body:
        rt = str(body.get("region_tag") or "other").strip().lower()
        if rt not in _ALLOWED_REGION_TAGS:
            return _attach_no_store(error_response("Invalid region_tag", 400))
        updates.append("region_tag = ?")
        params.append(rt)
    if "is_enabled" in body:
        updates.append("is_enabled = ?")
        params.append(1 if body.get("is_enabled") else 0)
    if "is_featured" in body:
        updates.append("is_featured = ?")
        params.append(1 if body.get("is_featured") else 0)
    if "sort_order" in body:
        try:
            updates.append("sort_order = ?")
            params.append(max(0, min(999, int(body.get("sort_order")))))
        except (TypeError, ValueError):
            return _attach_no_store(error_response("Invalid sort_order", 400))
    if not updates:
        return _attach_no_store(error_response("No valid category fields provided", 400))

    updates.append("updated_at = ?")
    params.append(_utc_now_iso())
    params.append(safe_id)
    conn = None
    try:
        conn = _open_ready_vibe_db()
        cur = conn.execute(f"UPDATE vibe_categories SET {', '.join(updates)} WHERE id = ?", tuple(params))
        conn.commit()
        if cur.rowcount == 0:
            return _attach_no_store(error_response("Category not found", 404))
        _audit(conn, _admin_id(), "vibe_category_update", "vibe_category", safe_id, "Updated category")
        return _attach_no_store(success_response({"id": safe_id, "updated": True}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.post("/admin/categories/reorder")
@admin_token_required
def admin_reorder_categories():
    denied = _require_vibe_permission("vibe.publish")
    if denied:
        return denied
    body = json_dict_body(request)
    order_ids = body.get("order")
    if not isinstance(order_ids, list) or not order_ids:
        return _attach_no_store(error_response("order must be a non-empty list of category IDs", 400))

    conn = None
    try:
        conn = _open_ready_vibe_db()
        now = _utc_now_iso()
        for idx, cid in enumerate(order_ids[:100]):
            safe = str(cid or "").strip().lower()
            if _SLUG_RE.match(safe):
                conn.execute(
                    "UPDATE vibe_categories SET sort_order = ?, updated_at = ? WHERE id = ?",
                    (idx + 1, now, safe),
                )
        conn.commit()
        _audit(conn, _admin_id(), "vibe_category_reorder", "vibe_category", None, f"Reordered {len(order_ids)} categories")
        return _attach_no_store(success_response({"reordered": len(order_ids)}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Isolated Vibe Settings (never affects JDLX Chat!)
# ---------------------------------------------------------------------------

@vibe_bp.get("/admin/settings")
@admin_token_required
def admin_get_vibe_settings():
    denied = _require_vibe_permission("vibe.view")
    if denied:
        return denied
    conn = None
    try:
        conn = _open_ready_vibe_db()
        return _attach_no_store(success_response({"settings": _read_settings(conn), "can_edit": _admin_role() in _VIBE_PERMISSION_ROLES["vibe.settings"]}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()


@vibe_bp.patch("/admin/settings")
@admin_token_required
def admin_update_vibe_settings():
    denied = _require_vibe_permission("vibe.settings")
    if denied:
        return denied
    body = json_dict_body(request)
    now = _utc_now_iso()
    admin_id = _admin_id()
    to_save: dict[str, str] = {}

    for bkey in ("vibe_enabled", "imports_enabled", "maintenance_mode"):
        if bkey in body:
            to_save[bkey] = "true" if body.get(bkey) else "false"
    if "catalogue_visibility" in body:
        vis = str(body.get("catalogue_visibility") or "").strip().lower()
        if vis not in ("authenticated", "hidden"):
            return _attach_no_store(error_response("catalogue_visibility must be authenticated or hidden", 400))
        to_save["catalogue_visibility"] = vis
    if "maintenance_message" in body:
        to_save["maintenance_message"] = str(body.get("maintenance_message") or "").strip()[:240]

    int_bounds = {
        "stream_rate_per_min": (1, 120),
        "stream_rate_per_hour": (10, 1000),
        "daily_egress_cap_mb": (50, 10000),
        "max_import_mb": (1, 50),
    }
    for ikey, (lo, hi) in int_bounds.items():
        if ikey in body:
            try:
                val = int(body.get(ikey))
            except (TypeError, ValueError):
                return _attach_no_store(error_response(f"{ikey} must be an integer", 400))
            to_save[ikey] = str(max(lo, min(hi, val)))

    if not to_save:
        return _attach_no_store(error_response("No valid settings provided", 400))

    conn = None
    try:
        conn = _open_ready_vibe_db()
        for key, value in to_save.items():
            conn.execute(
                """
                INSERT INTO vibe_settings (key, value, updated_by_admin_id, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_by_admin_id = excluded.updated_by_admin_id,
                    updated_at = excluded.updated_at
                """,
                (key, value, admin_id, now),
            )
        conn.commit()
        _audit(conn, admin_id, "vibe_settings_update", "vibe_settings", None, f"Updated keys: {', '.join(sorted(to_save.keys()))}")
        return _attach_no_store(success_response({"settings": _read_settings(conn)}))
    except VibeConfigError as exc:
        return _attach_no_store(error_response(str(exc), 503))
    except VibeDatabaseUnavailable:
        return _attach_no_store(error_response("JDLX Vibe database is temporarily unavailable.", 503))
    finally:
        if conn is not None:
            conn.close()
