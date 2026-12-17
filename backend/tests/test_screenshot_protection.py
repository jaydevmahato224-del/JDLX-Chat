"""Per-chat screenshot protection: room flag, peer broadcast, attempt alerts.

PUT /chat/rooms/<id>/screenshot-protection flips a room-level flag both
participants' apps enforce. POST /chat/rooms/<id>/screenshot-alert relays
an Android capture attempt to the other participant — only while the flag
is on, and never stored. These tests pin membership checks, the broadcast
payloads, and that the flag rides the conversations payload.
"""

import uuid

import chat_routes
from chat_routes import issue_chat_token


def _chat_user(db, name):
    cursor = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return cursor.lastrowid


def _direct_room(db, user_a, user_b):
    cursor = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type)
           VALUES (?, ?, ?, 'direct')""",
        (user_a, f"direct-{user_a}-{user_b}", user_b),
    )
    # Prod invariant: a direct room only exists under an accepted friendship
    # (created at accept time), and the inbox keeps never-messaged rooms of
    # ex-friends out of the list.
    db.execute(
        """INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status)
           VALUES (?, ?, 'accepted')""",
        (user_a, user_b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


def _set_protection(client, room_id, headers, enabled):
    return client.put(
        f"/api/chat/rooms/{room_id}/screenshot-protection",
        headers=headers,
        json={"enabled": enabled},
    )


def _set_profile_protection(client, room_id, headers, enabled):
    return client.put(
        f"/api/chat/rooms/{room_id}/screenshot-protection",
        headers=headers,
        json={"profile_enabled": enabled},
    )


def _alert(client, room_id, headers, kind=None):
    body = {} if kind is None else {"kind": kind}
    return client.post(
        f"/api/chat/rooms/{room_id}/screenshot-alert",
        headers=headers,
        json=body,
    )


def _capture_broadcasts(monkeypatch):
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )
    return sent


def test_schema_probe_detects_missing_screenshot_protection_column(db):
    """Regression: the boot probe must know about the column, otherwise
    migrations_boot skips init_db on existing databases and the
    conversations SELECT (which references the column) 500s in prod."""
    import database

    assert database.chat_schema_is_current() is True

    db.execute("ALTER TABLE official_chat_rooms DROP COLUMN screenshot_protection")
    db.commit()
    assert database.chat_schema_is_current() is False

    database.init_db()

    cols = [row[1] for row in db.execute("PRAGMA table_info(official_chat_rooms)").fetchall()]
    assert "screenshot_protection" in cols
    assert database.chat_schema_is_current() is True

    # Same guard for the profile flag added with the split toggles.
    db.execute("ALTER TABLE official_chat_rooms DROP COLUMN profile_screenshot_protection")
    db.commit()
    assert database.chat_schema_is_current() is False
    database.init_db()
    cols = [row[1] for row in db.execute("PRAGMA table_info(official_chat_rooms)").fetchall()]
    assert "profile_screenshot_protection" in cols
    assert database.chat_schema_is_current() is True


def test_participant_can_enable_and_peer_is_notified(client, db, monkeypatch):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    sent = _capture_broadcasts(monkeypatch)

    res = _set_protection(client, room, _headers(alice), True)
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["screenshot_protection"] is True

    row = db.execute(
        "SELECT screenshot_protection FROM official_chat_rooms WHERE id = ?", (room,)
    ).fetchone()
    assert row["screenshot_protection"] == 1

    topic, event, payload = sent[0]
    assert topic == f"chat_user_{bob}"
    assert event == "screenshot_protection_changed"
    assert payload == {
        "room_id": room,
        "enabled": True,
        "chat_enabled": True,
        "profile_enabled": False,
        "by": alice,
    }

    # Disabling flips it back and notifies again.
    res = _set_protection(client, room, _headers(bob), False)
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["screenshot_protection"] is False
    row = db.execute(
        "SELECT screenshot_protection FROM official_chat_rooms WHERE id = ?", (room,)
    ).fetchone()
    assert row["screenshot_protection"] == 0


def test_flag_rides_the_conversations_payload(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)

    assert _set_protection(client, room, _headers(alice), True).status_code == 200

    res = client.get("/api/chat/conversations", headers=_headers(bob))
    assert res.status_code == 200, res.get_json()
    convs = res.get_json()["data"]
    mine = [c for c in convs if c.get("id") == room]
    assert mine, "conversation missing from payload"
    assert mine[0]["screenshot_protection"] is True


def test_non_member_cannot_toggle_or_alert(client, db, monkeypatch):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room = _direct_room(db, alice, bob)
    sent = _capture_broadcasts(monkeypatch)

    res = _set_protection(client, room, _headers(carol), True)
    assert res.status_code == 403, res.get_json()

    res = _alert(client, room, _headers(carol))
    assert res.status_code == 200, res.get_json()
    assert sent == [], "non-member alert must never reach the peer"


def test_group_room_toggle_is_rejected(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    cursor = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type)
           VALUES (?, ?, ?, 'group')""",
        (alice, f"group-{alice}-{bob}", bob),
    )
    db.commit()
    group_room = cursor.lastrowid

    res = _set_protection(client, group_room, _headers(alice), True)
    assert res.status_code == 403, res.get_json()


def test_alert_broadcasts_only_when_protection_is_on(client, db, monkeypatch):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    sent = _capture_broadcasts(monkeypatch)

    # Protection off: alert is dropped silently.
    res = _alert(client, room, _headers(bob))
    assert res.status_code == 200, res.get_json()
    assert sent == []

    assert _set_protection(client, room, _headers(alice), True).status_code == 200
    sent.clear()

    res = _alert(client, room, _headers(bob))
    assert res.status_code == 200, res.get_json()
    assert len(sent) == 1
    topic, event, payload = sent[0]
    assert topic == f"chat_user_{alice}"
    assert event == "screenshot_taken"
    assert payload["room_id"] == room
    assert payload["by"] == bob
    assert payload["by_name"] == "Bob"
    assert payload["at"] > 0


def test_profile_flag_toggles_independently(client, db, monkeypatch):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    sent = _capture_broadcasts(monkeypatch)

    # Legacy {enabled} only flips the chat flag.
    res = _set_protection(client, room, _headers(alice), True)
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["screenshot_protection"] is True
    assert data["profile_screenshot_protection"] is False

    # Profile-only update leaves the chat flag untouched.
    res = _set_profile_protection(client, room, _headers(bob), True)
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["screenshot_protection"] is True
    assert data["profile_screenshot_protection"] is True

    row = db.execute(
        "SELECT screenshot_protection, profile_screenshot_protection "
        "FROM official_chat_rooms WHERE id = ?",
        (room,),
    ).fetchone()
    assert (row["screenshot_protection"], row["profile_screenshot_protection"]) == (1, 1)

    _topic, _event, payload = sent[-1]
    assert payload["chat_enabled"] is True
    assert payload["profile_enabled"] is True

    # Conversations payload carries both flags for the peer.
    res = client.get("/api/chat/conversations", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    mine = [c for c in res.get_json()["data"] if c.get("id") == room]
    assert mine and mine[0]["profile_screenshot_protection"] is True


def test_profile_alert_requires_profile_flag(client, db, monkeypatch):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    sent = _capture_broadcasts(monkeypatch)

    # Chat flag on, profile flag off: profile alerts are dropped.
    assert _set_protection(client, room, _headers(alice), True).status_code == 200
    sent.clear()
    res = _alert(client, room, _headers(bob), kind="profile")
    assert res.status_code == 200, res.get_json()
    assert sent == []

    # Chat alert still works (kind defaults to chat for legacy clients).
    res = _alert(client, room, _headers(bob))
    assert res.status_code == 200, res.get_json()
    assert len(sent) == 1
    assert sent[0][2]["kind"] == "chat"
    sent.clear()

    # Profile flag on: profile alert reaches Alice with kind=profile.
    assert _set_profile_protection(client, room, _headers(alice), True).status_code == 200
    sent.clear()
    res = _alert(client, room, _headers(bob), kind="profile")
    assert res.status_code == 200, res.get_json()
    assert len(sent) == 1
    topic, event, payload = sent[0]
    assert topic == f"chat_user_{alice}"
    assert payload["kind"] == "profile"
