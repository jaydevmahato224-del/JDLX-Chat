"""HMAC-signed chat media URLs.

Chat media is rendered inside /<video>/<audio> tags, which cannot attach
an Authorization header, so the serving endpoints cannot use the chat token.
Instead every NEW upload returns a URL carrying a timestamped HMAC signature
(?m=<issued_at>:<digest>). The serving endpoints verify it when present and
still serve legacy signature-less URLs (old messages keep working) with a
softened cache policy. Signatures expire after 30 days so a leaked JWT_SECRET
cannot forge media URLs indefinitely.
"""

import hashlib
import hmac
import time

from jwt_config import get_jwt_secret

_MEDIA_SIG_PREFIX = "jdlx-media-v1|"
_MEDIA_MAX_AGE_S = 30 * 86400  # 30 days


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
    if not provided:
        return False
    try:
        provided = str(provided)
        # New format: "issued_at:digest"
        if ":" in provided:
            issued_at_str, sig = provided.split(":", 1)
            issued_at = int(issued_at_str)
            if max_age_seconds is not None:
                now = int(time.time())
                if now - issued_at > max_age_seconds:
                    return False
            expected = media_signature(filename, issued_at)
            _, expected_sig = expected.split(":", 1)
            return hmac.compare_digest(sig, expected_sig)
        # Legacy format: bare digest (no timestamp) — accept but treat as expired
        # if max_age is enforced; here we accept for backward compatibility.
        expected = media_signature(filename)
        return hmac.compare_digest(provided, expected)
    except Exception:
        return False
