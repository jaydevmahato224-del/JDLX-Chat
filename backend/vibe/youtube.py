"""Backward-compatible YouTube provider validation and capability helpers.

Foundation module only:
- Reuses `vibe_tracks.source_provider = 'youtube'` and `vibe_tracks.source_track_id`
  as a strictly validated 11-character YouTube video ID.
- Keeps legacy clients strictly on Backblaze B2 tracks unless the caller
  explicitly advertises `youtube` provider capability AND `music_youtube` is on.
- Never modifies existing B2 `audio_object_key` requirements for non-YouTube rows.
"""

from __future__ import annotations

import logging
import re
from contextlib import closing
from urllib.parse import parse_qs, urlparse

logger = logging.getLogger("jdlx_vibe.youtube")

B2_PROVIDER = "b2"
YOUTUBE_PROVIDER = "youtube"
SUPPORTED_PROVIDERS = frozenset({B2_PROVIDER, YOUTUBE_PROVIDER})
DEFAULT_LEGACY_PROVIDERS = frozenset({B2_PROVIDER})

# Standard YouTube 11-character base64url-like video ID.
YOUTUBE_VIDEO_ID_RE = re.compile(r"^[A-Za-z0-9_-]{11}$")
# Official YouTube playlist IDs (PL..., OLAK5uy_..., UU..., RD..., FL..., etc.)
YOUTUBE_PLAYLIST_ID_RE = re.compile(r"^[A-Za-z0-9_-]{12,64}$")
YOUTUBE_EMBED_HOST = "https://www.youtube-nocookie.com"
_YOUTUBE_ALLOWED_HOSTS = frozenset({
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtube-nocookie.com",
    "www.youtube-nocookie.com",
})
_YOUTUBE_SHORT_HOSTS = frozenset({"youtu.be", "www.youtu.be"})
_YOUTUBE_PATH_PREFIXES = ("/embed/", "/shorts/", "/live/")

# SQLite/libSQL predicate matching a valid non-null 11-char YouTube video ID
# when `audio_object_key` is intentionally absent.
_YOUTUBE_ROW_SQL = (
    "({alias}.audio_object_key IS NULL"
    " AND {alias}.source_provider = 'youtube'"
    " AND {alias}.source_track_id IS NOT NULL"
    " AND LENGTH({alias}.source_track_id) = 11"
    " AND {alias}.source_track_id NOT GLOB '*[^A-Za-z0-9_-]*')"
)


def is_valid_youtube_video_id(value: object) -> bool:
    """Return True only for an exact 11-character YouTube video ID string."""
    return isinstance(value, str) and bool(YOUTUBE_VIDEO_ID_RE.fullmatch(value))


def validate_youtube_video_id(value: object) -> str:
    """Validate and return an 11-character YouTube video ID, or raise ValueError."""
    if not isinstance(value, str):
        raise ValueError("YouTube video ID must be a string.")
    cleaned = value.strip()
    if not YOUTUBE_VIDEO_ID_RE.fullmatch(cleaned):
        raise ValueError("YouTube video ID must be exactly 11 characters (A-Z, a-z, 0-9, _, -).")
    return cleaned


def extract_youtube_video_id(value: object) -> str:
    """Extract and strictly validate an 11-char YouTube video ID from an ID or HTTPS URL."""
    if not isinstance(value, str):
        raise ValueError("Provide a valid YouTube HTTPS URL or 11-character video ID.")
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 500:
        raise ValueError("Provide a valid YouTube HTTPS URL or 11-character video ID.")
    if YOUTUBE_VIDEO_ID_RE.fullmatch(cleaned):
        return cleaned

    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or parsed.username or parsed.password or not parsed.hostname:
        raise ValueError("Only valid HTTPS YouTube URLs or 11-character video IDs are accepted.")
    if parsed.port is not None:
        raise ValueError("Unexpected port in YouTube URL.")
    host = parsed.hostname.lower()
    path = parsed.path or ""

    if host in _YOUTUBE_SHORT_HOSTS:
        seg = path.lstrip("/")
        if "/" in seg:
            raise ValueError("Invalid youtu.be video URL path.")
        return validate_youtube_video_id(seg)

    if host in _YOUTUBE_ALLOWED_HOSTS:
        if path == "/watch":
            qs = parse_qs(parsed.query, keep_blank_values=True)
            values = qs.get("v") or []
            if len(values) != 1:
                raise ValueError("YouTube watch URL must contain exactly one 'v' video ID parameter.")
            return validate_youtube_video_id(values[0])
        for prefix in _YOUTUBE_PATH_PREFIXES:
            if path.startswith(prefix):
                seg = path[len(prefix):]
                if "/" in seg:
                    raise ValueError("Invalid YouTube video URL path.")
                return validate_youtube_video_id(seg)

    raise ValueError("Unsupported YouTube URL. Supply an 11-character video ID or standard HTTPS watch/embed/shorts/youtu.be link.")


def extract_youtube_playlist_id(value: object) -> str:
    """Extract and strictly validate a YouTube playlist ID from an ID or HTTPS URL."""
    if not isinstance(value, str):
        raise ValueError("Provide a valid HTTPS YouTube playlist URL or playlist ID.")
    cleaned = value.strip()
    if not cleaned or len(cleaned) > 500:
        raise ValueError("Provide a valid HTTPS YouTube playlist URL or playlist ID.")
    if YOUTUBE_PLAYLIST_ID_RE.fullmatch(cleaned):
        return cleaned

    parsed = urlparse(cleaned)
    if parsed.scheme != "https" or parsed.username or parsed.password or not parsed.hostname:
        raise ValueError("Only valid HTTPS YouTube playlist URLs or playlist IDs are accepted.")
    if parsed.port is not None:
        raise ValueError("Unexpected port in YouTube playlist URL.")
    host = parsed.hostname.lower()
    if host not in _YOUTUBE_ALLOWED_HOSTS:
        raise ValueError("Unsupported YouTube playlist URL host.")

    qs = parse_qs(parsed.query, keep_blank_values=True)
    values = qs.get("list") or []
    if len(values) != 1:
        raise ValueError("YouTube playlist URL must contain exactly one 'list' playlist ID parameter.")
    playlist_id = str(values[0] or "").strip()
    if not YOUTUBE_PLAYLIST_ID_RE.fullmatch(playlist_id):
        raise ValueError("Invalid YouTube playlist ID format.")
    return playlist_id


def youtube_embed_url(video_id: str) -> str:
    """Return the official privacy-enhanced YouTube iframe embed URL."""
    safe_id = validate_youtube_video_id(video_id)
    return f"{YOUTUBE_EMBED_HOST}/embed/{safe_id}"


def youtube_watch_url(video_id: str) -> str:
    """Return the canonical HTTPS YouTube watch URL."""
    safe_id = validate_youtube_video_id(video_id)
    return f"https://www.youtube.com/watch?v={safe_id}"


def is_youtube_track_row(row_dict: dict | None) -> bool:
    """Return True when a `vibe_tracks` row represents a valid YouTube track."""
    if not isinstance(row_dict, dict):
        return False
    return (
        row_dict.get("source_provider") == YOUTUBE_PROVIDER
        and is_valid_youtube_video_id(row_dict.get("source_track_id"))
    )


def is_youtube_only_track_row(row_dict: dict | None) -> bool:
    """Return True for a valid YouTube track with no B2 `audio_object_key`."""
    return is_youtube_track_row(row_dict) and not (row_dict or {}).get("audio_object_key")


def playback_provider_for_row(row_dict: dict | None) -> str:
    """Return `'youtube'` only for valid YouTube-only rows; otherwise `'b2'`."""
    return YOUTUBE_PROVIDER if is_youtube_only_track_row(row_dict) else B2_PROVIDER


def parse_requested_providers(raw: object) -> frozenset[str]:
    """Parse caller-declared playback providers, failing closed for legacy callers.

    - Omitted / empty / invalid values default to `{'b2'}` (legacy behavior).
    - Comma-separated strings (query param) or lists/tuples/sets of strings
      (JSON body) are filtered to `SUPPORTED_PROVIDERS`.
    - If a caller supplies only unknown tokens, fails closed to `{'b2'}` so
      YouTube tracks are never exposed unless explicitly requested.
    """
    if raw is None:
        return DEFAULT_LEGACY_PROVIDERS
    if isinstance(raw, str):
        if not raw.strip():
            return DEFAULT_LEGACY_PROVIDERS
        tokens = (part.strip().lower() for part in raw.split(","))
    elif isinstance(raw, (list, tuple, set, frozenset)):
        tokens = (str(part).strip().lower() for part in raw if isinstance(part, str))
    else:
        return DEFAULT_LEGACY_PROVIDERS
    matched = frozenset(tok for tok in tokens if tok in SUPPORTED_PROVIDERS)
    return matched if matched else DEFAULT_LEGACY_PROVIDERS


def youtube_row_sql(table_alias: str = "t") -> str:
    """SQL predicate matching only valid YouTube-only track rows."""
    return _YOUTUBE_ROW_SQL.format(alias=table_alias)


def playable_track_sql(table_alias: str = "t", *, allow_b2: bool = True, allow_youtube: bool = False) -> str:
    """SQL predicate constraining playable tracks by enabled/declared provider.

    - Default (`allow_b2=True, allow_youtube=False`) returns the exact legacy
      requirement: `t.audio_object_key IS NOT NULL`.
    - Non-YouTube rows always require `t.audio_object_key IS NOT NULL`.
    """
    b2_sql = f"{table_alias}.audio_object_key IS NOT NULL"
    yt_sql = youtube_row_sql(table_alias)
    if allow_b2 and allow_youtube:
        return f"({b2_sql} OR {yt_sql})"
    if allow_b2:
        return b2_sql
    if allow_youtube:
        return yt_sql
    return "1 = 0"


def playback_flags() -> dict:
    """Read both provider switches together, before opening the Vibe DB."""
    try:
        from chat_innovation_routes import _load_feature_flags
        from database import get_db

        with closing(get_db()) as db:
            return _load_feature_flags(db.cursor())
    except Exception as exc:
        logger.warning("Could not verify Vibe playback flags: %s", type(exc).__name__)
        return {"vibe_youtube_only": True, "music_youtube": False}
