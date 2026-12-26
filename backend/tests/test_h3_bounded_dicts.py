"""Tests for H3 bounded LRU eviction on _MEM_RATE_BUCKETS and _session_touch_ts."""

from collections import OrderedDict

import chat_routes


def test_memory_rate_buckets_stay_capped_under_active_burst(monkeypatch):
    monkeypatch.setattr(chat_routes, "_MEM_RATE_BUCKETS", OrderedDict())
    monkeypatch.setattr(chat_routes, "_MEM_RATE_MAX_BUCKETS", 10)

    # 50 distinct active keys inside the SAME second (none expired!) must stay capped at 10.
    for i in range(50):
        assert chat_routes._check_memory_rate_limit("burst", f"ip_{i}", max_requests=5, window_seconds=60) is True
        assert len(chat_routes._MEM_RATE_BUCKETS) <= 10

    assert len(chat_routes._MEM_RATE_BUCKETS) == 10
    # Oldest keys were evicted; newest key remains and keeps counting.
    assert "burst:ip_0" not in chat_routes._MEM_RATE_BUCKETS
    assert "burst:ip_49" in chat_routes._MEM_RATE_BUCKETS
    assert chat_routes._check_memory_rate_limit("burst", "ip_49", max_requests=1, window_seconds=60) is False


def test_session_touch_ts_stays_capped_and_prunes_stale(monkeypatch):
    monkeypatch.setattr(chat_routes, "_session_touch_ts", OrderedDict())
    monkeypatch.setattr(chat_routes, "_SESSION_TOUCH_MAX_ENTRIES", 8)
    monkeypatch.setattr(chat_routes, "get_db", chat_routes._ORIGINAL_GET_DB)

    class NoopConn:
        def execute(self, *a, **kw):
            pass

        def commit(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(chat_routes, "get_db", lambda: NoopConn())
    orig = chat_routes._ORIGINAL_GET_DB
    monkeypatch.setattr(chat_routes, "_ORIGINAL_GET_DB", chat_routes.get_db)
    assert orig is not None

    for uid in range(1, 25):
        chat_routes._touch_user_session_activity(uid, now_ts=1_800_000_000)
        assert len(chat_routes._session_touch_ts) <= 8

    assert len(chat_routes._session_touch_ts) == 8
    # Oldest user IDs evicted; newest kept.
    ns = chat_routes._db_namespace()
    assert (ns, "1") not in chat_routes._session_touch_ts
    assert (ns, "24") in chat_routes._session_touch_ts


def test_memory_rate_buckets_preserve_lockouts_and_per_bucket_windows(monkeypatch):
    import time

    monkeypatch.setattr(chat_routes, "_MEM_RATE_BUCKETS", OrderedDict())
    monkeypatch.setattr(chat_routes, "_MEM_RATE_MAX_BUCKETS", 5)

    now = 1_800_000_000
    monkeypatch.setattr(time, "time", lambda: now)

    # Seed an active 900s login lockout, a 300s login throttle, and one 60s poll bucket.
    chat_routes._check_memory_rate_limit("db_fallback:chat_login_acct", "victim@x.com", max_requests=1, window_seconds=900)
    chat_routes._check_memory_rate_limit("db_fallback:chat_login", "1.2.3.4", max_requests=5, window_seconds=300)
    chat_routes._check_memory_rate_limit("room_events", "stale_poll", max_requests=120, window_seconds=60)
    chat_routes._check_memory_rate_limit("room_events", "p1", max_requests=120, window_seconds=60)
    chat_routes._check_memory_rate_limit("room_events", "p2", max_requests=120, window_seconds=60)

    # Advance 120s: stale_poll (60s) is expired, while login (300s) and lockout (900s) are NOT.
    now += 120
    chat_routes._check_memory_rate_limit("room_events", "new_poll", max_requests=120, window_seconds=60)
    assert "room_events:stale_poll" not in chat_routes._MEM_RATE_BUCKETS
    assert "db_fallback:chat_login:1.2.3.4" in chat_routes._MEM_RATE_BUCKETS
    assert "db_fallback:chat_login_acct:victim@x.com" in chat_routes._MEM_RATE_BUCKETS

    # Burst of 10 fresh keys forces LRU eviction: active 900s lockout MUST survive!
    for i in range(10):
        chat_routes._check_memory_rate_limit("room_events", f"u_{i}", max_requests=120, window_seconds=60)
        assert len(chat_routes._MEM_RATE_BUCKETS) <= 5
    assert "db_fallback:chat_login_acct:victim@x.com" in chat_routes._MEM_RATE_BUCKETS

    # Once the 900s window genuinely expires, the lockout key IS cleaned up cleanly.
    now += 900
    chat_routes._check_memory_rate_limit("room_events", "after_expiry", max_requests=120, window_seconds=60)
    assert "db_fallback:chat_login_acct:victim@x.com" not in chat_routes._MEM_RATE_BUCKETS
