"""Isolated thread-safe in-memory rate limiter for JDLX Vibe routes.

Never reads or writes JDLX Chat's `chat_rate_limits` database table.
"""

from __future__ import annotations

import threading
import time

_LOCK = threading.Lock()
_BUCKETS: dict[str, tuple[int, int]] = {}
_MAX_BUCKETS = 8192


def check_vibe_rate_limit_status(
    scope: str,
    key: str,
    max_requests: int,
    window_seconds: int,
) -> tuple[bool, int]:
    """Return `(allowed, retry_after_seconds)` for the given throttle bucket."""
    now = int(time.time())
    window = max(1, int(window_seconds))
    limit = max(1, int(max_requests))
    bucket_key = f"{scope}:{key}"
    with _LOCK:
        if len(_BUCKETS) > _MAX_BUCKETS:
            expired = [k for k, (start, _) in _BUCKETS.items() if now - start >= window]
            for k in expired:
                _BUCKETS.pop(k, None)
            if len(_BUCKETS) > _MAX_BUCKETS:
                # Evict oldest window entries safely to cap memory.
                for k in sorted(_BUCKETS, key=lambda name: _BUCKETS[name][0])[: len(_BUCKETS) // 4]:
                    _BUCKETS.pop(k, None)
        start, count = _BUCKETS.get(bucket_key, (now, 0))
        if now - start >= window:
            start, count = now, 1
        else:
            count += 1
        _BUCKETS[bucket_key] = (start, count)
        if count <= limit:
            return True, 0
        return False, max(1, window - (now - start))


def check_vibe_rate_limit(scope: str, key: str, max_requests: int, window_seconds: int) -> bool:
    """Return True if the request is allowed, False if throttled."""
    allowed, _retry_after = check_vibe_rate_limit_status(scope, key, max_requests, window_seconds)
    return allowed


def reset_vibe_rate_limits() -> None:
    """Test helper to clear all in-memory Vibe throttle buckets."""
    with _LOCK:
        _BUCKETS.clear()
