"""HMAC-signed chat media URLs.

Chat media is rendered inside <img>/<video>/<audio> tags, which cannot attach
an Authorization header, so the serving endpoints cannot rely solely on the chat
token. Every upload and authenticated read returns a URL carrying a timestamped
HMAC signature (?m=<issued_at>:<digest>). Serving endpoints verify it strictly
(signatures expire after 30 days so a leaked JWT_SECRET cannot forge media URLs
indefinitely), while authenticated read APIs transparently refresh aging or
expired signatures so older media never stops loading for authorized users.
"""

import hashlib
import hmac
import time
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit

from jwt_config import get_jwt_secret

_MEDIA_SIG_PREFIX = "jdlx-media-v1|"
_MEDIA_MAX_AGE_S = 30 * 86400  # 30 days
_MEDIA_REFRESH_MIN_REMAINING_S = 15 * 86400  # keep <15d URLs untouched for cache/dedup stability


def media_signature(filename, issued_at=None):
    """Timestamped per-file signature. Returns 'issued_at:digest'."""
    if issued_at is None:
        issued_at = int(time.time())
    secret = (get_jwt_secret() or "").encode()
    msg = f"{_MEDIA_SIG_PREFIX}{filename}|{issued_at}".encode()
    digest = hmac.new(secret, msg, hashlib.sha256).hexdigest()[:32]
    return f"{issued_at}:{digest}"


def signed_media_url(path_or_filename):
    """Append a timestamped signature param to an already-built /static/uploads URL."""
    url = (path_or_filename or "").split("?", 1)[0]
    filename = url.rsplit("/", 1)[-1]
    if not filename:
        return url
    sep = "&" if "?" in url else "?"
    return f"{url}{sep}m={media_signature(filename)}"


def verify_media_signature(filename, provided, max_age_seconds=_MEDIA_MAX_AGE_S):
    if not filename or not provided:
        return False
    try:
        provided = str(provided)
        if ":" not in provided:
            return False
        issued_at_str, sig = provided.split(":", 1)
        issued_at = int(issued_at_str)
        if issued_at < 0:
            return False
        if max_age_seconds is not None:
            now = int(time.time())
            if now - issued_at > max_age_seconds or issued_at > now + 300:
                return False
        expected = media_signature(filename, issued_at)
        _, expected_sig = expected.split(":", 1)
        return hmac.compare_digest(sig, expected_sig)
    except Exception:
        return False


def refresh_media_url(path_or_url, min_remaining_seconds=_MEDIA_REFRESH_MIN_REMAINING_S):
    """Ensure local /static/uploads or /api/media-proxy URLs carry a fresh ?m= signature.

    URLs with a valid signature that still has >= ``min_remaining_seconds`` of
    validity are returned untouched so newly uploaded URLs keep exact equality
    for optimistic deduplication, local encrypted cache matching, and immutable
    HTTP caching. External URLs, blob:/data: URLs, and bundled assets pass through
    unchanged.
    """
    if not path_or_url or not isinstance(path_or_url, str):
        return path_or_url
    raw = path_or_url.strip()
    if not raw or raw.startswith(("blob:", "data:")):
        return path_or_url
    try:
        parts = urlsplit(raw)
    except Exception:
        return path_or_url
    path = parts.path or ""
    if not (
        path.startswith(("/static/uploads/", "/api/media-proxy/"))
        or path.startswith(("static/uploads/", "api/media-proxy/"))
    ):
        return path_or_url
    base_name = path.rsplit("/", 1)[-1]
    if not base_name:
        return path_or_url

    query_items = parse_qsl(parts.query, keep_blank_values=True)
    existing_sig = next((v for k, v in query_items if k == "m"), None)
    effective_max_age = max(1, _MEDIA_MAX_AGE_S - int(min_remaining_seconds or 0))
    if existing_sig and verify_media_signature(
        base_name, existing_sig, max_age_seconds=effective_max_age
    ):
        return path_or_url

    new_sig = media_signature(base_name)
    updated_items = [(k, v) for k, v in query_items if k != "m"]
    updated_items.append(("m", new_sig))
    new_query = urlencode(updated_items, safe=":")
    return urlunsplit((parts.scheme, parts.netloc, parts.path, new_query, parts.fragment))
