"""Tests for C4 per-user commit and cached sweep config/flags in reconnect cycles."""

import chat_innovation_routes as cir


def test_reconnect_sweep_commits_per_user_rolls_back_errors_and_caches_config(monkeypatch):
    events = []
    flag_calls = []
    cfg_calls = []

    class FakeCursor:
        def __init__(self):
            self._rows = []

        def execute(self, sql, params=()):
            self._rows = [{"user_id": 1}, {"user_id": 2}, {"user_id": 3}] if params[0] == 0 else []
            return self

        def fetchall(self):
            return list(self._rows)

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def commit(self):
            events.append("commit")

        def rollback(self):
            events.append("rollback")

        def close(self):
            events.append("close")

    monkeypatch.setattr(cir, "get_db", lambda: FakeConn())
    monkeypatch.setattr(
        cir,
        "_is_feature_enabled",
        lambda cursor, key: flag_calls.append(key) or True,
    )
    monkeypatch.setattr(
        cir,
        "_load_admin_reconnect_config",
        lambda cursor: cfg_calls.append(True) or {"locked": True, "milestones": [7], "quiet_start": "22:00", "quiet_end": "08:00", "lock_screen_privacy": True, "timezone": "Asia/Kolkata", "reminder_language": "mixed"},
    )
    monkeypatch.setattr(cir, "_is_in_quiet_hours", lambda *a, **kw: False)

    def fake_eval(cursor, uid, now_utc=None, include_all_rooms=False, include_recent=False):
        settings = cir._load_reconnect_settings(cursor, uid)
        assert settings["locked"] is True
        return [], settings, False

    def fake_dispatch(cursor, uid, now_utc=None, send_push=True):
        events.append(("user", uid))
        # Exercise cached flag & config inside dispatch/settings lookup.
        if uid == 2:
            raise RuntimeError("transient user failure")
        fake_eval(cursor, uid, now_utc=now_utc)
        return [{"room_id": uid}]

    monkeypatch.setattr(cir, "evaluate_reconnect_candidates", fake_eval)
    orig_dispatch = cir.dispatch_reconnect_reminders_for_user

    def wrapped_dispatch(cursor, uid, now_utc=None, send_push=True):
        # Invoke real flag check path before stubbed per-user logic.
        assert getattr(cir._RECONNECT_SWEEP_CTX, "feature_enabled", None) is True
        return fake_dispatch(cursor, uid, now_utc=now_utc, send_push=send_push)

    assert orig_dispatch is not None
    monkeypatch.setattr(cir, "dispatch_reconnect_reminders_for_user", wrapped_dispatch)

    delivered = cir._run_reconnect_cycle_locked(send_push=False, batch_size=100)
    assert delivered == 2
    assert events == [
        ("user", 1),
        "commit",
        ("user", 2),
        "rollback",
        ("user", 3),
        "commit",
        "close",
    ]
    # Flag & admin config must be fetched ONCE for the entire sweep, never per user.
    assert flag_calls == ["reconnect_mvp"]
    assert len(cfg_calls) == 1
    # Thread-local cache must be cleaned up after sweep finishes.
    assert not hasattr(cir._RECONNECT_SWEEP_CTX, "feature_enabled")
    assert not hasattr(cir._RECONNECT_SWEEP_CTX, "admin_cfg")
