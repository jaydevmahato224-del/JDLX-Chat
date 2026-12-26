"""Tests for C3 non-blocking admin broadcast push enqueue and chunked user validation."""

import chat_routes


def _make_admin_headers(make_user, mint_token):
    admin_id = make_user(role="super_admin")
    return {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"}


def _seed_chat_user(db, username, phone, *, is_active=1):
    cur = db.execute(
        """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, role, is_active)
           VALUES (?, ?, ?, ?, 'hash', 'other', 'customer', ?)""",
        (username, username, phone, f"{username}@example.com", is_active),
    )
    db.commit()
    return int(cur.lastrowid)


def test_selected_broadcast_rejects_over_cap_and_batches_validation(client, db, make_user, mint_token, monkeypatch):
    headers = _make_admin_headers(make_user, mint_token)
    # Hard cap prevents unbounded user_ids lists.
    too_many = client.post(
        "/api/chat/admin/broadcast",
        headers=headers,
        json={
            "mode": "selected",
            "title": "Notice",
            "message": "Hello",
            "user_ids": list(range(1, 1005)),
            "send_push": False,
        },
    )
    assert too_many.status_code == 400
    assert "1000" in too_many.get_json()["error"]

    u1 = _seed_chat_user(db, "c3_u1", "9877000001")
    u2 = _seed_chat_user(db, "c3_u2", "9877000002")
    inactive = _seed_chat_user(db, "c3_off", "9877000003", is_active=0)
    db.execute(
        "INSERT INTO chat_push_subscriptions (chat_user_id, endpoint, p256dh, auth) VALUES (?, 'https://push.test/1', 'p', 'a')",
        (u1,),
    )
    db.execute(
        "INSERT INTO chat_push_tokens (chat_user_id, fcm_token, device_type) VALUES (?, 'tok_c3_2', 'android')",
        (u2,),
    )
    db.commit()

    events = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: None)
    monkeypatch.setattr(
        chat_routes,
        "submit_broadcast_push_task",
        lambda fn, *args, **kwargs: events.append(("submit", fn, args, kwargs)) or True,
    )
    monkeypatch.setattr(
        chat_routes,
        "submit_push_task",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("broadcast used normal DM push pool")),
    )
    monkeypatch.setattr(
        chat_routes,
        "send_chat_push",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("sync send_chat_push called on request thread")),
    )
    monkeypatch.setattr(
        chat_routes,
        "send_chat_device_push",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("sync send_chat_device_push called on request thread")),
    )

    real_get_db = chat_routes.get_db

    def tracked_get_db():
        conn = real_get_db()

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(conn, name)

            def close(self):
                events.append(("db_close",))
                return conn.close()

        return TrackedConn()

    monkeypatch.setattr(chat_routes, "get_db", tracked_get_db)

    res = client.post(
        "/api/chat/admin/broadcast",
        headers=headers,
        json={
            "mode": "selected",
            "title": "System Update",
            "message": "Maintenance tonight",
            "user_ids": [u1, u1, u2, inactive, "bad", 9999999],
            "send_push": True,
        },
    )
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["delivered"] == 2
    assert data["push_queued"] == 2
    assert data["push_dropped"] == 0
    assert data["push_async"] is True

    # Verify DB connection closed BEFORE any push was enqueued.
    close_idx = next(i for i, e in enumerate(events) if e[0] == "db_close")
    submit_indices = [i for i, e in enumerate(events) if e[0] == "submit"]
    assert len(submit_indices) == 2
    assert all(i > close_idx for i in submit_indices)


def test_rooms_broadcast_enqueues_push_after_db_close(client, db, make_user, mint_token, monkeypatch):
    headers = _make_admin_headers(make_user, mint_token)
    uid = _seed_chat_user(db, "c3_room_u", "9877000011")
    db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES ('c3-room', 'Room', 'support', 'active', ?, NULL)""",
        (uid,),
    )
    db.execute(
        "INSERT INTO chat_push_subscriptions (chat_user_id, endpoint, p256dh, auth) VALUES (?, 'https://push.test/r1', 'p', 'a')",
        (uid,),
    )
    db.execute(
        "INSERT INTO chat_push_tokens (chat_user_id, fcm_token, device_type) VALUES (?, 'tok_c3_r1', 'android')",
        (uid,),
    )
    db.commit()

    events = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: None)
    monkeypatch.setattr(
        chat_routes,
        "submit_broadcast_push_task",
        lambda fn, *args, **kwargs: events.append(("submit", args[0])) or True,
    )
    monkeypatch.setattr(
        chat_routes,
        "submit_push_task",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("rooms broadcast used normal DM push pool")),
    )
    real_get_db = chat_routes.get_db

    def tracked_get_db():
        conn = real_get_db()

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(conn, name)

            def close(self):
                events.append(("db_close",))
                return conn.close()

        return TrackedConn()

    monkeypatch.setattr(chat_routes, "get_db", tracked_get_db)

    res = client.post(
        "/api/chat/admin/broadcast",
        headers=headers,
        json={"mode": "rooms", "title": "Hi", "message": "Room notice", "send_push": True},
    )
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["push"] == {"web": 1, "fcm": 1}
    assert data["push_queued"] == 2
    assert data["push_async"] is True

    close_idx = next(i for i, e in enumerate(events) if e[0] == "db_close")
    submit_indices = [i for i, e in enumerate(events) if e[0] == "submit"]
    assert len(submit_indices) == 2
    assert all(i > close_idx for i in submit_indices)
