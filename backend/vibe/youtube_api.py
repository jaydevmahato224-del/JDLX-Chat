"""Backend-only YouTube Data API v3 metadata verification client.

Security & quota guarantees:
- Reads `YOUTUBE_API_KEY` strictly on the server via `get_vibe_youtube_data_config()`.
- Sends the key via the `X-Goog-Api-Key` request header to the hardcoded official
  HTTPS endpoint (`https://www.googleapis.com/youtube/v3/videos`) — never in URL
  query strings, logs, API responses, or exceptions.
- Uses strict connect/read timeouts, bounded thread-safe TTL caching (positive
  and short negative caching), and a conservative daily UTC lookup cap (1 quota
  unit per `videos.list` call).
- Never downloads, extracts, proxies, or auto-verifies licensing rights.
"""

from __future__ import annotations

import contextlib
import logging
import re
import threading
import time
from collections import OrderedDict
from datetime import datetime, timezone
from urllib.parse import urlparse

import requests

from vibe.config import VibeYouTubeDataConfig, get_vibe_youtube_data_config
from vibe.youtube import validate_youtube_video_id

logger = logging.getLogger("jdlx_vibe.youtube_api")

YOUTUBE_DATA_API_VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos"
YOUTUBE_DATA_API_PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems"
YOUTUBE_BATCH_CHUNK_SIZE = 50
YOUTUBE_BATCH_MAX_ITEMS = 500
_ISO_DURATION_RE = re.compile(
    r"^P(?:(?P<days>\d+)D)?(?:T(?:(?P<hours>\d+)H)?(?:(?P<minutes>\d+)M)?(?:(?P<seconds>\d+)S)?)?$"
)
_THUMBNAIL_PRIORITY = ("maxres", "standard", "high", "medium", "default")
_ALLOWED_THUMB_HOST_SUFFIXES = (".ytimg.com", ".ggpht.com", ".googleusercontent.com")
_ALLOWED_THUMB_HOSTS = frozenset({"i.ytimg.com", "img.youtube.com"})
_MAX_CACHE_ENTRIES = 512
_NEGATIVE_CACHE_TTL_S = 300
_MAX_DURATION_MS = 6 * 3600 * 1000
_MAX_DESCRIPTION_LEN = 2000
_MAX_SEARCH_TAGS = 30
_MAX_SEARCH_TAG_LEN = 60
_MAX_SEARCH_TAGS_TOTAL_LEN = 1000
_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]+")
_EXCESS_NEWLINES_RE = re.compile(r"\n{3,}")
_LANG_CODE_RE = re.compile(r"^[a-zA-Z]{2,3}(?:-[a-zA-Z0-9]{2,8})*$")
_UNAVAILABLE_UPLOAD_STATUSES = frozenset({"deleted", "rejected", "failed"})
_QUOTA_REASONS = frozenset({"quotaExceeded", "dailyLimitExceeded", "dailyLimitExceededUnreg"})
_RATE_REASONS = frozenset({"rateLimitExceeded", "userRateLimitExceeded"})


class YouTubeApiError(RuntimeError):
    """Base sanitized error for YouTube Data API v3 failures."""

    def __init__(self, message: str, *, code: str = "youtube_api_error", status_code: int = 502):
        super().__init__(message)
        self.code = code
        self.status_code = status_code


class YouTubeApiNotConfiguredError(YouTubeApiError):
    def __init__(self, message: str = "YouTube Data API v3 is not configured on the backend."):
        super().__init__(message, code="not_configured", status_code=503)


class YouTubeVideoUnavailableError(YouTubeApiError):
    def __init__(self, message: str, *, code: str = "unavailable", status_code: int = 422):
        super().__init__(message, code=code, status_code=status_code)


class YouTubeQuotaExceededError(YouTubeApiError):
    def __init__(self, message: str = "YouTube metadata lookup quota reached. Try again later."):
        super().__init__(message, code="quota_exceeded", status_code=429)


class YouTubeApiRateLimitError(YouTubeApiError):
    def __init__(self, message: str = "YouTube API rate limit reached. Please wait a moment."):
        super().__init__(message, code="rate_limited", status_code=429)


_lock = threading.Lock()
_cache: OrderedDict[str, tuple[float, bool, dict | str]] = OrderedDict()
_daily_day: str = ""
_daily_count: int = 0


def reset_youtube_api_cache() -> None:
    """Clear in-memory cache and daily lookup counter (used in tests)."""
    global _daily_day, _daily_count
    with _lock:
        _cache.clear()
        _daily_day = ""
        _daily_count = 0


def _utc_today() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _scrub_secret(text: object, secret: str | None) -> str:
    cleaned = str(text or "")
    if secret:
        cleaned = cleaned.replace(secret, "[redacted]")
    return cleaned


def parse_iso8601_duration_ms(raw: object) -> int | None:
    """Parse YouTube ISO 8601 duration (`PT3M45S`) to milliseconds within 0..6h."""
    if not isinstance(raw, str):
        return None
    match = _ISO_DURATION_RE.fullmatch(raw.strip())
    if not match or raw.strip() in ("P", "PT"):
        return None
    days = int(match.group("days") or 0)
    hours = int(match.group("hours") or 0)
    minutes = int(match.group("minutes") or 0)
    seconds = int(match.group("seconds") or 0)
    total_s = days * 86400 + hours * 3600 + minutes * 60 + seconds
    if total_s <= 0:
        return None
    total_ms = total_s * 1000
    return total_ms if total_ms <= _MAX_DURATION_MS else None


def _is_safe_thumbnail_url(url: object) -> bool:
    if not isinstance(url, str):
        return False
    parsed = urlparse(url.strip())
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port is not None:
        return False
    host = (parsed.hostname or "").lower()
    if not host:
        return False
    return host in _ALLOWED_THUMB_HOSTS or host.endswith(_ALLOWED_THUMB_HOST_SUFFIXES)


def _select_best_thumbnail(thumbnails: object) -> str | None:
    if not isinstance(thumbnails, dict):
        return None
    for key in _THUMBNAIL_PRIORITY:
        entry = thumbnails.get(key)
        if isinstance(entry, dict):
            url = str(entry.get("url") or "").strip()
            if _is_safe_thumbnail_url(url):
                return url
    return None


def _clean_region_codes(raw: object) -> list[str]:
    if not isinstance(raw, list):
        return []
    out: list[str] = []
    for code in raw[:100]:
        if isinstance(code, str) and len(code) == 2 and code.isalpha():
            out.append(code.upper())
    return out


def clean_track_description(raw: object, *, max_len: int = _MAX_DESCRIPTION_LEN) -> str | None:
    """Normalize a video/track description for search metadata storage."""
    if not isinstance(raw, str):
        return None
    text = _CTRL_CHARS_RE.sub("", raw.replace("\r\n", "\n").replace("\r", "\n"))
    text = "\n".join(line.strip() for line in text.split("\n"))
    text = _EXCESS_NEWLINES_RE.sub("\n\n", text).strip()
    if not text:
        return None
    return text[:max_len].strip() or None


def normalize_search_tags_list(
    raw: object,
    *,
    max_tags: int = _MAX_SEARCH_TAGS,
    max_tag_len: int = _MAX_SEARCH_TAG_LEN,
    max_total_len: int = _MAX_SEARCH_TAGS_TOTAL_LEN,
) -> list[str]:
    """Normalize, deduplicate, and bound search tags from a list or CSV string."""
    if isinstance(raw, str):
        candidates: list[object] = re.split(r"[,;\n]+", raw)
    elif isinstance(raw, (list, tuple)):
        candidates = list(raw)
    else:
        return []

    seen: set[str] = set()
    out: list[str] = []
    total_len = 0
    for item in candidates:
        if not isinstance(item, str):
            continue
        cleaned = " ".join(_CTRL_CHARS_RE.sub("", item).split()).strip()
        if not cleaned:
            continue
        cleaned = cleaned[:max_tag_len].strip()
        key = cleaned.lower()
        if not cleaned or key in seen:
            continue
        added_len = len(cleaned) + (2 if out else 0)
        if total_len + added_len > max_total_len:
            break
        seen.add(key)
        out.append(cleaned)
        total_len += added_len
        if len(out) >= max_tags:
            break
    return out


def normalize_search_tags_text(
    raw: object,
    *,
    max_tags: int = _MAX_SEARCH_TAGS,
    max_tag_len: int = _MAX_SEARCH_TAG_LEN,
    max_total_len: int = _MAX_SEARCH_TAGS_TOTAL_LEN,
) -> str | None:
    """Return bounded comma-separated search tags or None."""
    tags = normalize_search_tags_list(
        raw,
        max_tags=max_tags,
        max_tag_len=max_tag_len,
        max_total_len=max_total_len,
    )
    return ", ".join(tags) if tags else None


def _clean_language_code(raw: object) -> str | None:
    if not isinstance(raw, str):
        return None
    cleaned = raw.strip()[:16]
    return cleaned if _LANG_CODE_RE.match(cleaned) else None


def _extract_error_reason(resp: requests.Response) -> str:
    try:
        payload = resp.json()
        errors = (payload.get("error") or {}).get("errors") or []
        if errors and isinstance(errors[0], dict):
            return str(errors[0].get("reason") or "")
    except Exception:
        pass
    return ""


def _cache_get(video_id: str, now_mono: float) -> tuple[bool, bool, dict | str] | None:
    """Return `(hit, is_ok, value)` or None if missing/expired."""
    with _lock:
        entry = _cache.get(video_id)
        if not entry:
            return None
        expires_at, is_ok, value = entry
        if now_mono >= expires_at:
            _cache.pop(video_id, None)
            return None
        _cache.move_to_end(video_id)
        return (True, is_ok, value)


def _cache_put(video_id: str, *, is_ok: bool, value: dict | str, ttl_s: int, now_mono: float) -> None:
    with _lock:
        _cache[video_id] = (now_mono + max(1, ttl_s), is_ok, value)
        _cache.move_to_end(video_id)
        while len(_cache) > _MAX_CACHE_ENTRIES:
            _cache.popitem(last=False)


def _reserve_daily_quota(daily_cap: int, today: str) -> bool:
    global _daily_day, _daily_count
    with _lock:
        if _daily_day != today:
            _daily_day = today
            _daily_count = 0
        if _daily_count >= daily_cap:
            return False
        _daily_count += 1
        return True


def _normalize_video_item(video_id: str, item: dict) -> dict:
    snippet = item.get("snippet") if isinstance(item.get("snippet"), dict) else {}
    content = item.get("contentDetails") if isinstance(item.get("contentDetails"), dict) else {}
    status = item.get("status") if isinstance(item.get("status"), dict) else {}

    upload_status = str(status.get("uploadStatus") or "").strip().lower() or None
    privacy_status = str(status.get("privacyStatus") or "").strip().lower() or None
    embeddable = status.get("embeddable")

    if upload_status in _UNAVAILABLE_UPLOAD_STATUSES:
        raise YouTubeVideoUnavailableError(
            f"YouTube video is unavailable (upload status: {upload_status}).",
            code="upload_unavailable",
            status_code=422,
        )
    if privacy_status == "private":
        raise YouTubeVideoUnavailableError(
            "Private YouTube videos cannot be added to JDLX Vibe.",
            code="private",
            status_code=422,
        )
    if embeddable is False:
        raise YouTubeVideoUnavailableError(
            "Embedding is disabled for this YouTube video by its uploader.",
            code="not_embeddable",
            status_code=422,
        )

    region = content.get("regionRestriction") if isinstance(content.get("regionRestriction"), dict) else {}
    blocked_regions = _clean_region_codes(region.get("blocked"))
    allowed_regions = _clean_region_codes(region.get("allowed"))
    region_restricted = bool(blocked_regions or allowed_regions)

    rating = content.get("contentRating") if isinstance(content.get("contentRating"), dict) else {}
    age_restricted = rating.get("ytRating") == "ytAgeRestricted"

    title = str(snippet.get("title") or "").strip()[:180]
    channel_title = str(snippet.get("channelTitle") or "").strip()[:140]
    description = clean_track_description(snippet.get("description"))
    tags = normalize_search_tags_list(snippet.get("tags"))
    category_id = str(snippet.get("categoryId") or "").strip()[:16] or None
    if category_id and not category_id.isdigit():
        category_id = None
    default_language = _clean_language_code(
        snippet.get("defaultAudioLanguage") or snippet.get("defaultLanguage")
    )
    live_state = str(snippet.get("liveBroadcastContent") or "none").strip().lower()
    if live_state not in ("none", "live", "upcoming"):
        live_state = "none"

    yt_license = str(status.get("license") or "").strip() or None
    duration_ms = parse_iso8601_duration_ms(content.get("duration"))
    thumbnail_url = _select_best_thumbnail(snippet.get("thumbnails"))

    return {
        "video_id": video_id,
        "title": title,
        "channel_title": channel_title,
        "description": description,
        "tags": tags,
        "category_id": category_id,
        "default_language": default_language,
        "duration_ms": duration_ms,
        "thumbnail_url": thumbnail_url,
        "embeddable": bool(embeddable) if isinstance(embeddable, bool) else None,
        "privacy_status": privacy_status,
        "upload_status": upload_status,
        "region_restricted": region_restricted,
        "blocked_regions": blocked_regions,
        "allowed_regions": allowed_regions,
        "age_restricted": age_restricted,
        "live_broadcast_content": live_state,
        "made_for_kids": status.get("madeForKids") is True,
        "licensed_content": content.get("licensedContent") is True,
        "yt_license": yt_license,
        "checked_at": _utc_now_iso(),
        "cached": False,
    }


def fetch_youtube_video_metadata(
    video_id: str,
    *,
    config: VibeYouTubeDataConfig | None = None,
    session: requests.Session | None = None,
    use_cache: bool = True,
) -> dict:
    """Fetch and validate metadata for one 11-char YouTube video ID.

    Raises typed sanitized `YouTubeApiError` subclasses on missing config,
    invalid/unavailable/private/non-embeddable videos, quota exhaustion,
    rate limits, timeouts, or upstream failures. Never leaks `YOUTUBE_API_KEY`.
    """
    safe_id = validate_youtube_video_id(video_id)
    cfg = config or get_vibe_youtube_data_config()
    if not cfg.is_configured:
        raise YouTubeApiNotConfiguredError()

    now_mono = time.monotonic()
    if use_cache:
        cached = _cache_get(safe_id, now_mono)
        if cached is not None:
            _hit, is_ok, val = cached
            if is_ok and isinstance(val, dict):
                return {**val, "cached": True}
            raise YouTubeVideoUnavailableError(
                "YouTube video was not found, is private, or was removed.",
                code="not_found",
                status_code=404,
            )

    if not _reserve_daily_quota(cfg.daily_lookup_cap, _utc_today()):
        raise YouTubeQuotaExceededError(
            "Daily YouTube API lookup cap reached. Enter details manually or try tomorrow."
        )

    http_ctx = contextlib.nullcontext(session) if session is not None else requests.Session()
    try:
        with http_ctx as http:
            resp = http.get(
                YOUTUBE_DATA_API_VIDEOS_URL,
                params={
                    "part": "snippet,contentDetails,status",
                    "id": safe_id,
                },
                headers={
                    "X-Goog-Api-Key": cfg.api_key or "",
                    "Accept": "application/json",
                },
                timeout=(cfg.connect_timeout_s, cfg.read_timeout_s),
            )
    except requests.exceptions.Timeout as exc:
        logger.warning("YouTube Data API timeout for video_id=%s", safe_id)
        raise YouTubeApiError(
            "YouTube metadata lookup timed out. Please try again.",
            code="timeout",
            status_code=504,
        ) from exc
    except requests.exceptions.RequestException as exc:
        logger.warning(
            "YouTube Data API request error (%s) for video_id=%s",
            type(exc).__name__,
            _scrub_secret(safe_id, cfg.api_key),
        )
        raise YouTubeApiError(
            "Could not reach YouTube Data API right now.",
            code="network_error",
            status_code=502,
        ) from exc

    if resp.status_code != 200:
        reason = _extract_error_reason(resp)
        logger.warning(
            "YouTube Data API returned HTTP %s (reason=%s)",
            resp.status_code,
            _scrub_secret(reason or "unknown", cfg.api_key),
        )
        if resp.status_code == 429 or reason in _RATE_REASONS:
            raise YouTubeApiRateLimitError()
        if resp.status_code == 403 and reason in _QUOTA_REASONS:
            raise YouTubeQuotaExceededError()
        if resp.status_code == 403:
            raise YouTubeApiError(
                "YouTube Data API rejected the backend request. Check API key restrictions.",
                code="forbidden",
                status_code=502,
            )
        if resp.status_code == 400:
            raise YouTubeApiError(
                "YouTube Data API rejected the request parameters or API key.",
                code="bad_request",
                status_code=502,
            )
        raise YouTubeApiError(
            f"YouTube Data API returned HTTP {resp.status_code}.",
            code="upstream_error",
            status_code=502,
        )

    try:
        payload = resp.json()
    except ValueError as exc:
        raise YouTubeApiError(
            "YouTube Data API returned an unreadable response.",
            code="invalid_response",
            status_code=502,
        ) from exc

    items = payload.get("items") if isinstance(payload, dict) else None
    if not isinstance(items, list) or not items or not isinstance(items[0], dict):
        if use_cache:
            _cache_put(
                safe_id,
                is_ok=False,
                value="not_found",
                ttl_s=_NEGATIVE_CACHE_TTL_S,
                now_mono=now_mono,
            )
        raise YouTubeVideoUnavailableError(
            "YouTube video was not found, is private, or was removed.",
            code="not_found",
            status_code=404,
        )

    metadata = _normalize_video_item(safe_id, items[0])
    if use_cache:
        _cache_put(
            safe_id,
            is_ok=True,
            value=metadata,
            ttl_s=cfg.cache_ttl_s,
            now_mono=now_mono,
        )
    return metadata


def fetch_youtube_videos_metadata_batch(
    video_ids: list[str] | tuple[str, ...],
    *,
    config: VibeYouTubeDataConfig | None = None,
    session: requests.Session | None = None,
    use_cache: bool = True,
) -> dict:
    """Fetch and validate metadata for up to 500 YouTube video IDs in 50-ID chunks.

    Each `videos.list` call fetches up to 50 videos for 1 YouTube Data API quota
    unit. Private, deleted, or non-embeddable videos are recorded in `errors`
    without aborting valid entries. Never downloads media or verifies rights.
    """
    cfg = config or get_vibe_youtube_data_config()
    if not cfg.is_configured:
        raise YouTubeApiNotConfiguredError()

    unique_ids: list[str] = []
    seen: set[str] = set()
    errors: dict[str, dict[str, str]] = {}
    for raw in video_ids[:YOUTUBE_BATCH_MAX_ITEMS]:
        try:
            safe_id = validate_youtube_video_id(raw)
        except ValueError as exc:
            key = str(raw or "").strip()[:32] or "invalid"
            errors[key] = {"code": "invalid_id", "message": str(exc)}
            continue
        if safe_id in seen:
            continue
        seen.add(safe_id)
        unique_ids.append(safe_id)

    items: dict[str, dict] = {}
    misses: list[str] = []
    now_mono = time.monotonic()

    for safe_id in unique_ids:
        if use_cache:
            cached = _cache_get(safe_id, now_mono)
            if cached is not None:
                _hit, is_ok, val = cached
                if is_ok and isinstance(val, dict):
                    items[safe_id] = {**val, "cached": True}
                else:
                    errors[safe_id] = {
                        "code": "not_found",
                        "message": "YouTube video was not found, is private, or was removed.",
                    }
                continue
        misses.append(safe_id)

    api_calls = 0
    quota_exceeded = False

    if misses:
        http_ctx = contextlib.nullcontext(session) if session is not None else requests.Session()
        with http_ctx as http:
            for offset in range(0, len(misses), YOUTUBE_BATCH_CHUNK_SIZE):
                chunk = misses[offset : offset + YOUTUBE_BATCH_CHUNK_SIZE]
                if not _reserve_daily_quota(cfg.daily_lookup_cap, _utc_today()):
                    quota_exceeded = True
                    for pending_id in misses[offset:]:
                        errors[pending_id] = {
                            "code": "quota_exceeded",
                            "message": "Daily YouTube API lookup cap reached.",
                        }
                    break

                api_calls += 1
                try:
                    resp = http.get(
                        YOUTUBE_DATA_API_VIDEOS_URL,
                        params={
                            "part": "snippet,contentDetails,status",
                            "id": ",".join(chunk),
                            "maxResults": len(chunk),
                        },
                        headers={
                            "X-Goog-Api-Key": cfg.api_key or "",
                            "Accept": "application/json",
                        },
                        timeout=(cfg.connect_timeout_s, cfg.read_timeout_s),
                    )
                except requests.exceptions.Timeout:
                    logger.warning("YouTube Data API batch timeout (chunk=%d)", len(chunk))
                    for pending_id in chunk:
                        errors[pending_id] = {
                            "code": "timeout",
                            "message": "YouTube metadata lookup timed out.",
                        }
                    continue
                except requests.exceptions.RequestException as exc:
                    logger.warning("YouTube Data API batch error (%s)", type(exc).__name__)
                    for pending_id in chunk:
                        errors[pending_id] = {
                            "code": "network_error",
                            "message": "Could not reach YouTube Data API right now.",
                        }
                    continue

                if resp.status_code != 200:
                    reason = _extract_error_reason(resp)
                    logger.warning(
                        "YouTube Data API batch HTTP %s (reason=%s)",
                        resp.status_code,
                        _scrub_secret(reason or "unknown", cfg.api_key),
                    )
                    if resp.status_code == 403 and reason in _QUOTA_REASONS:
                        quota_exceeded = True
                        for pending_id in misses[offset:]:
                            errors[pending_id] = {
                                "code": "quota_exceeded",
                                "message": "YouTube metadata lookup quota reached. Try again later.",
                            }
                        break
                    if resp.status_code == 429 or reason in _RATE_REASONS:
                        for pending_id in chunk:
                            errors[pending_id] = {
                                "code": "rate_limited",
                                "message": "YouTube API rate limit reached. Please wait a moment.",
                            }
                        break
                    for pending_id in chunk:
                        errors[pending_id] = {
                            "code": "upstream_error",
                            "message": f"YouTube Data API returned HTTP {resp.status_code}.",
                        }
                    continue

                try:
                    payload = resp.json()
                except ValueError:
                    for pending_id in chunk:
                        errors[pending_id] = {
                            "code": "invalid_response",
                            "message": "YouTube Data API returned an unreadable response.",
                        }
                    continue

                returned_by_id: dict[str, dict] = {}
                raw_items = payload.get("items") if isinstance(payload, dict) else None
                if isinstance(raw_items, list):
                    for raw_item in raw_items:
                        if isinstance(raw_item, dict):
                            rid = str(raw_item.get("id") or "").strip()
                            if rid:
                                returned_by_id[rid] = raw_item

                for safe_id in chunk:
                    raw_item = returned_by_id.get(safe_id)
                    if raw_item is None:
                        if use_cache:
                            _cache_put(
                                safe_id,
                                is_ok=False,
                                value="not_found",
                                ttl_s=_NEGATIVE_CACHE_TTL_S,
                                now_mono=time.monotonic(),
                            )
                        errors[safe_id] = {
                            "code": "not_found",
                            "message": "YouTube video was not found, is private, or was removed.",
                        }
                        continue
                    try:
                        meta = _normalize_video_item(safe_id, raw_item)
                        items[safe_id] = meta
                        if use_cache:
                            _cache_put(
                                safe_id,
                                is_ok=True,
                                value=meta,
                                ttl_s=cfg.cache_ttl_s,
                                now_mono=time.monotonic(),
                            )
                    except YouTubeVideoUnavailableError as exc:
                        errors[safe_id] = {"code": exc.code, "message": str(exc)}

    return {
        "items": items,
        "errors": errors,
        "api_calls": api_calls,
        "quota_exceeded": quota_exceeded,
    }


def fetch_youtube_playlist_video_ids(
    playlist_id: str,
    *,
    max_items: int = YOUTUBE_BATCH_MAX_ITEMS,
    config: VibeYouTubeDataConfig | None = None,
    session: requests.Session | None = None,
) -> dict:
    """List up to `max_items` (hard-capped at 500) unique video IDs from a YouTube playlist.

    Uses official `playlistItems.list` (1 quota unit per 50 items).
    """
    cfg = config or get_vibe_youtube_data_config()
    if not cfg.is_configured:
        raise YouTubeApiNotConfiguredError()

    safe_playlist_id = str(playlist_id or "").strip()
    if not re.fullmatch(r"[A-Za-z0-9_-]{12,64}", safe_playlist_id):
        raise YouTubeApiError("Invalid YouTube playlist ID.", code="invalid_playlist", status_code=400)

    target_max = max(1, min(int(max_items or YOUTUBE_BATCH_MAX_ITEMS), YOUTUBE_BATCH_MAX_ITEMS))
    video_ids: list[str] = []
    seen: set[str] = set()
    page_token: str | None = None
    total_results: int | None = None
    api_calls = 0
    truncated = False
    max_pages = (target_max + YOUTUBE_BATCH_CHUNK_SIZE - 1) // YOUTUBE_BATCH_CHUNK_SIZE

    http_ctx = contextlib.nullcontext(session) if session is not None else requests.Session()
    with http_ctx as http:
        for _page in range(max_pages):
            if not _reserve_daily_quota(cfg.daily_lookup_cap, _utc_today()):
                raise YouTubeQuotaExceededError(
                    "Daily YouTube API lookup cap reached. Try again later."
                )
            remaining = target_max - len(video_ids)
            if remaining <= 0:
                truncated = bool(page_token)
                break
            params = {
                "part": "contentDetails",
                "playlistId": safe_playlist_id,
                "maxResults": min(YOUTUBE_BATCH_CHUNK_SIZE, remaining),
            }
            if page_token:
                params["pageToken"] = page_token
            api_calls += 1
            try:
                resp = http.get(
                    YOUTUBE_DATA_API_PLAYLIST_ITEMS_URL,
                    params=params,
                    headers={
                        "X-Goog-Api-Key": cfg.api_key or "",
                        "Accept": "application/json",
                    },
                    timeout=(cfg.connect_timeout_s, cfg.read_timeout_s),
                )
            except requests.exceptions.Timeout as exc:
                raise YouTubeApiError(
                    "YouTube playlist lookup timed out. Please try again.",
                    code="timeout",
                    status_code=504,
                ) from exc
            except requests.exceptions.RequestException as exc:
                raise YouTubeApiError(
                    "Could not reach YouTube Data API right now.",
                    code="network_error",
                    status_code=502,
                ) from exc

            if resp.status_code != 200:
                reason = _extract_error_reason(resp)
                logger.warning(
                    "YouTube playlistItems HTTP %s (reason=%s)",
                    resp.status_code,
                    _scrub_secret(reason or "unknown", cfg.api_key),
                )
                if resp.status_code == 404 or reason in ("playlistNotFound", "channelNotFound"):
                    raise YouTubeVideoUnavailableError(
                        "YouTube playlist was not found or is private.",
                        code="playlist_not_found",
                        status_code=404,
                    )
                if resp.status_code == 429 or reason in _RATE_REASONS:
                    raise YouTubeApiRateLimitError()
                if resp.status_code == 403 and reason in _QUOTA_REASONS:
                    raise YouTubeQuotaExceededError()
                if resp.status_code == 403:
                    raise YouTubeApiError(
                        "YouTube playlist is private or API key rejected the request.",
                        code="forbidden",
                        status_code=502,
                    )
                raise YouTubeApiError(
                    f"YouTube Data API returned HTTP {resp.status_code}.",
                    code="upstream_error",
                    status_code=502,
                )

            try:
                payload = resp.json()
            except ValueError as exc:
                raise YouTubeApiError(
                    "YouTube Data API returned an unreadable playlist response.",
                    code="invalid_response",
                    status_code=502,
                ) from exc

            page_info = payload.get("pageInfo") if isinstance(payload, dict) else None
            if isinstance(page_info, dict) and isinstance(page_info.get("totalResults"), int):
                total_results = page_info["totalResults"]

            raw_items = payload.get("items") if isinstance(payload, dict) else None
            if isinstance(raw_items, list):
                for entry in raw_items:
                    if not isinstance(entry, dict):
                        continue
                    details = entry.get("contentDetails")
                    raw_vid = details.get("videoId") if isinstance(details, dict) else None
                    if not isinstance(raw_vid, str):
                        continue
                    raw_vid = raw_vid.strip()
                    if raw_vid in seen:
                        continue
                    try:
                        safe_id = validate_youtube_video_id(raw_vid)
                    except ValueError:
                        continue
                    seen.add(safe_id)
                    video_ids.append(safe_id)
                    if len(video_ids) >= target_max:
                        break

            next_token = payload.get("nextPageToken") if isinstance(payload, dict) else None
            if isinstance(next_token, str) and next_token.strip() and len(video_ids) < target_max:
                page_token = next_token.strip()
            else:
                if isinstance(next_token, str) and next_token.strip() and len(video_ids) >= target_max:
                    truncated = True
                page_token = None
                break

    return {
        "playlist_id": safe_playlist_id,
        "video_ids": video_ids,
        "total_results": total_results,
        "api_calls": api_calls,
        "truncated": truncated,
    }
