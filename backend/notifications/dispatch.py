"""Bounded background dispatchers and pooled HTTP session for chat pushes and broadcasts.

Replaces unbounded raw ``threading.Thread`` fan-out across chat messages, group
messages, capsules, reconnect nudges, mood replies, call invites, and Supabase
Realtime broadcasts with isolated, lock-protected, queue-bounded worker pools.

Design properties:
- Bulk push fan-out (``priority="normal"``) can never starve urgent call ringing
  or dismissal pushes (``priority="urgent"``) or realtime broadcasts.
- Each pool caps both live worker threads and queued pending tasks via a
  non-blocking ``BoundedSemaphore``, preventing thread exhaustion, DB permit
  starvation, and unbounded queue growth during spikes.
- Supabase Realtime broadcasts reuse a single persistent ``requests.Session``
  with an urllib3 connection pool instead of opening a fresh TLS handshake per
  event.
"""

from concurrent.futures import ThreadPoolExecutor
import logging
import os
import threading
import time

import requests
from requests.adapters import HTTPAdapter

logger = logging.getLogger(__name__)

_DROP_WARN_INTERVAL_S = 10.0


def _bounded_env_int(name, default, minimum, maximum):
    raw = (os.environ.get(name) or "").strip()
    if not raw:
        return default
    try:
        val = int(raw)
    except ValueError:
        return default
    return max(minimum, min(maximum, val))


class _BoundedDispatcher:
    """Thread-safe lazy ThreadPoolExecutor with a hard pending-queue cap."""

    def __init__(self, name, max_workers, max_pending):
        self.name = name
        self.max_workers = int(max_workers)
        self.max_pending = int(max_pending)
        self._lock = threading.Lock()
        self._executor = None
        self._slots = threading.BoundedSemaphore(self.max_pending)
        self._dropped = 0
        self._in_flight = 0
        self._last_drop_log = 0.0

    def _get_executor(self):
        executor = self._executor
        if executor is not None:
            return executor
        with self._lock:
            if self._executor is None:
                self._executor = ThreadPoolExecutor(
                    max_workers=self.max_workers,
                    thread_name_prefix=f"jdlx-{self.name}",
                )
            return self._executor

    def submit(self, fn, *args, **kwargs):
        """Schedule ``fn(*args, **kwargs)`` without blocking the caller.

        Returns ``True`` when accepted, ``False`` when the queue is saturated
        or submission fails.
        """
        if not self._slots.acquire(blocking=False):
            now = time.monotonic()
            should_log = False
            dropped = 0
            with self._lock:
                self._dropped += 1
                dropped = self._dropped
                if now - self._last_drop_log >= _DROP_WARN_INTERVAL_S:
                    self._last_drop_log = now
                    should_log = True
            if should_log:
                logger.warning(
                    "Dispatcher '%s' saturated (max_pending=%s); dropped=%s task(s)",
                    self.name,
                    self.max_pending,
                    dropped,
                )
            return False

        with self._lock:
            self._in_flight += 1

        def _run():
            try:
                fn(*args, **kwargs)
            except Exception as exc:
                logger.debug("Dispatcher '%s' task error: %s", self.name, exc)
            finally:
                with self._lock:
                    self._in_flight = max(0, self._in_flight - 1)
                self._slots.release()

        try:
            self._get_executor().submit(_run)
            return True
        except Exception as exc:
            with self._lock:
                self._in_flight = max(0, self._in_flight - 1)
                self._dropped += 1
            self._slots.release()
            logger.debug("Dispatcher '%s' submit failed: %s", self.name, exc)
            return False

    def stats(self):
        with self._lock:
            return {
                "name": self.name,
                "max_workers": self.max_workers,
                "max_pending": self.max_pending,
                "in_flight": self._in_flight,
                "dropped": self._dropped,
            }


_PUSH_DISPATCHER = _BoundedDispatcher(
    name="push",
    max_workers=_bounded_env_int("CHAT_PUSH_WORKERS", 6, 1, 16),
    max_pending=_bounded_env_int("CHAT_PUSH_MAX_PENDING", 1024, 32, 4096),
)

_CALL_PUSH_DISPATCHER = _BoundedDispatcher(
    name="call-push",
    max_workers=_bounded_env_int("CHAT_CALL_PUSH_WORKERS", 4, 1, 16),
    max_pending=_bounded_env_int("CHAT_CALL_PUSH_MAX_PENDING", 128, 16, 1024),
)

_BROADCAST_DISPATCHER = _BoundedDispatcher(
    name="bcast",
    max_workers=_bounded_env_int("CHAT_BROADCAST_WORKERS", 4, 1, 16),
    max_pending=_bounded_env_int("CHAT_BROADCAST_MAX_PENDING", 512, 32, 4096),
)

_BROADCAST_PUSH_DISPATCHER = _BoundedDispatcher(
    name="bcast-push",
    max_workers=_bounded_env_int("CHAT_BROADCAST_PUSH_WORKERS", 2, 1, 8),
    max_pending=_bounded_env_int("CHAT_BROADCAST_PUSH_MAX_PENDING", 2048, 64, 8192),
)

_supabase_session = None
_supabase_session_lock = threading.Lock()


def submit_push_task(fn, *args, priority="normal", **kwargs):
    """Submit a best-effort push task to the bounded normal or urgent call pool."""
    dispatcher = _CALL_PUSH_DISPATCHER if priority == "urgent" else _PUSH_DISPATCHER
    return dispatcher.submit(fn, *args, **kwargs)


def submit_broadcast_push_task(fn, *args, **kwargs):
    """Submit an admin broadcast push task to its isolated lower-priority pool."""
    return _BROADCAST_PUSH_DISPATCHER.submit(fn, *args, **kwargs)


def submit_broadcast_task(fn, *args, **kwargs):
    """Submit a Supabase Realtime broadcast task to the bounded broadcast pool."""
    return _BROADCAST_DISPATCHER.submit(fn, *args, **kwargs)


def get_supabase_http_session():
    """Return a shared, pooled ``requests.Session`` for Supabase Realtime broadcasts.

    Callers must pass ``headers`` and ``timeout`` per request and avoid mutating
    session-level state so concurrent broadcast workers stay thread-safe.
    """
    global _supabase_session
    session = _supabase_session
    if session is not None:
        return session
    with _supabase_session_lock:
        if _supabase_session is None:
            session = requests.Session()
            adapter = HTTPAdapter(pool_connections=4, pool_maxsize=8)
            session.mount("https://", adapter)
            session.mount("http://", adapter)
            _supabase_session = session
        return _supabase_session


def get_dispatch_stats():
    """Return a read-only snapshot of dispatcher queue/drop counters."""
    return {
        "push": _PUSH_DISPATCHER.stats(),
        "call_push": _CALL_PUSH_DISPATCHER.stats(),
        "broadcast": _BROADCAST_DISPATCHER.stats(),
        "broadcast_push": _BROADCAST_PUSH_DISPATCHER.stats(),
    }
