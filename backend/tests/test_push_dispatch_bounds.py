"""Tests for C1 bounded push/broadcast dispatchers and pooled Supabase HTTP session."""

from contextlib import nullcontext
import threading
import time

from notifications import dispatch as dispatch_mod


def test_bounded_dispatcher_caps_workers_queue_and_releases_on_error():
    disp = dispatch_mod._BoundedDispatcher("test-cap", max_workers=2, max_pending=4)
    gate = threading.Event()
    active = 0
    max_active = 0
    lock = threading.Lock()
    results = []

    def work(idx, should_fail=False):
        nonlocal active, max_active
        with lock:
            active += 1
            if active > max_active:
                max_active = active
        try:
            gate.wait(timeout=2)
            if should_fail:
                raise RuntimeError("boom")
            results.append(idx)
        finally:
            with lock:
                active -= 1

    accepted = [disp.submit(work, i, should_fail=(i == 0)) for i in range(10)]
    assert accepted.count(True) == 4
    assert accepted.count(False) == 6
    stats_mid = disp.stats()
    assert stats_mid["in_flight"] == 4
    assert stats_mid["dropped"] == 6

    gate.set()
    for _ in range(40):
        if disp.stats()["in_flight"] == 0:
            break
        time.sleep(0.05)

    assert disp.stats()["in_flight"] == 0
    assert max_active <= 2
    assert sorted(results) == [1, 2, 3]

    # Slots must be fully released even after worker exception.
    done = threading.Event()
    assert disp.submit(lambda: done.set()) is True
    assert done.wait(timeout=2)
    disp._get_executor().shutdown(wait=True)


def test_urgent_call_pool_is_isolated_from_normal_push_pool(monkeypatch):
    normal_disp = dispatch_mod._BoundedDispatcher("test-normal", max_workers=1, max_pending=1)
    call_disp = dispatch_mod._BoundedDispatcher("test-call", max_workers=1, max_pending=1)
    monkeypatch.setattr(dispatch_mod, "_PUSH_DISPATCHER", normal_disp)
    monkeypatch.setattr(dispatch_mod, "_CALL_PUSH_DISPATCHER", call_disp)

    blocker = threading.Event()
    urgent_done = threading.Event()

    assert dispatch_mod.submit_push_task(blocker.wait, 2, priority="normal") is True
    # Normal pool is now completely saturated.
    assert dispatch_mod.submit_push_task(lambda: None, priority="normal") is False
    # Urgent call push still runs immediately on its isolated pool.
    assert dispatch_mod.submit_push_task(urgent_done.set, priority="urgent") is True
    assert urgent_done.wait(timeout=1.0)

    blocker.set()
    normal_disp._get_executor().shutdown(wait=True)
    call_disp._get_executor().shutdown(wait=True)


def test_group_push_fanout_uses_bounded_dispatcher_without_raw_threads(monkeypatch):
    import chat_routes
    from notifications import notification_service

    submitted = []
    monkeypatch.setattr(
        chat_routes,
        "submit_push_task",
        lambda fn, *args, priority="normal", **kwargs: submitted.append((fn, args, priority, kwargs)) or True,
    )
    monkeypatch.setattr(
        chat_routes.threading,
        "Thread",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("raw Thread spawned")),
    )
    web_fn = lambda *a, **kw: 1
    fcm_fn = lambda *a, **kw: 1
    monkeypatch.setattr(notification_service, "send_chat_push", web_fn)
    monkeypatch.setattr(notification_service, "send_chat_device_push", fcm_fn)

    recipients = list(range(1, 41))
    chat_routes._dispatch_chat_pushes(
        recipients,
        "Team",
        "New message",
        "/chat?room=77",
        "chat-room-77",
        extra_data={"type": "chat_message", "room_id": 77, "message_id": 501},
        respect_rich_capability=True,
    )

    assert len(submitted) == 80
    assert all(priority == "normal" for _, _, priority, _ in submitted)
    web_calls = [item for item in submitted if item[0] is web_fn]
    fcm_calls = [item for item in submitted if item[0] is fcm_fn]
    assert len(web_calls) == 40
    assert len(fcm_calls) == 40
    assert {c[3]["extra"]["recipient_id"] for c in web_calls} == {str(u) for u in recipients}
    assert all(c[3]["extra"]["delivery_token"] for c in web_calls)
    assert all(c[3]["respect_rich_capability"] is True for c in fcm_calls)


def test_group_call_notify_invitees_uses_urgent_priority(monkeypatch):
    import chat_routes
    from notifications import notification_service

    submitted = []
    broadcasts = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: broadcasts.extend(msgs))
    monkeypatch.setattr(
        chat_routes,
        "submit_push_task",
        lambda fn, *args, priority="normal", **kwargs: submitted.append((fn, priority, kwargs)) or True,
    )
    monkeypatch.setattr(
        chat_routes.threading,
        "Thread",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("raw Thread spawned")),
    )
    call_fn = lambda **kw: 1
    monkeypatch.setattr(notification_service, "send_chat_call_push", call_fn)

    gc = {"id": 9, "room_id": 4, "call_type": "video", "initiator_id": 1}
    chat_routes._group_call_notify_invitees(gc, [2, 3, 5], "Alice", "Friends")

    assert len(broadcasts) == 3
    assert len(submitted) == 3
    assert all(fn is call_fn and priority == "urgent" for fn, priority, _ in submitted)
    assert [kw["chat_user_id"] for _, _, kw in submitted] == [2, 3, 5]


def test_capsule_unlock_batches_privacy_query_and_uses_dispatcher(monkeypatch):
    import chat_innovation_routes as cir
    from notifications import notification_service

    executed = []

    class FakeCursor:
        def execute(self, sql, params=()):
            executed.append((sql, params))
            return self

        def fetchall(self):
            # User 2 explicitly allows lock-screen previews; user 3 defaults to hidden.
            return [{"user_id": 2, "lock_screen_privacy": 0}]

    submitted = []
    monkeypatch.setattr(
        cir,
        "submit_push_task",
        lambda fn, *args, priority="normal", **kwargs: submitted.append((fn, priority, kwargs)) or True,
    )
    monkeypatch.setattr(
        cir.threading,
        "Thread",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("raw Thread spawned")),
    )
    web_fn = lambda **kw: 1
    fcm_fn = lambda **kw: 1
    monkeypatch.setattr(notification_service, "send_chat_push", web_fn)
    monkeypatch.setattr(notification_service, "send_chat_device_push", fcm_fn)

    cir._send_capsule_unlock_notifications(
        FakeCursor(),
        {"id": 12, "room_id": 7},
        {"room_type": "group", "title": "Weekend"},
        [2, 3, 4, 2],  # duplicate 2 must be deduplicated
        "alice",
        True,
    )

    assert len(executed) == 1
    assert "WHERE user_id IN (?,?,?)" in executed[0][0]
    assert executed[0][1] == (2, 3, 4)
    assert len(submitted) == 6
    assert all(priority == "normal" for _, priority, _ in submitted)
    user2_web = [kw for fn, _, kw in submitted if fn is web_fn and kw["chat_user_id"] == 2][0]
    user3_web = [kw for fn, _, kw in submitted if fn is web_fn and kw["chat_user_id"] == 3][0]
    assert user2_web["title"] == "Secret Capsule in Weekend"
    assert user3_web["title"] == "Secret Capsule Unlocked"


def test_supabase_broadcast_reuses_persistent_http_session(monkeypatch):
    import chat_routes

    s1 = dispatch_mod.get_supabase_http_session()
    s2 = dispatch_mod.get_supabase_http_session()
    assert s1 is s2

    calls = []

    class FakeSession:
        def post(self, url, json=None, headers=None, timeout=None):
            calls.append((url, json, timeout))
            return nullcontext()

    fake_session = FakeSession()
    monkeypatch.setattr(chat_routes, "get_supabase_http_session", lambda: fake_session)
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.setenv("SUPABASE_URL", "https://local.invalid")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "local")

    chat_routes._dispatch_supabase_broadcast_worker([{"topic": "chat_room_1", "event": "m", "payload": {}}])
    chat_routes._dispatch_supabase_broadcast_worker([{"topic": "chat_room_2", "event": "m", "payload": {}}])
    assert len(calls) == 2
    assert calls[0][2] == 4
