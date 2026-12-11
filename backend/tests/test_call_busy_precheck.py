"""The busy preflight must mirror the offer route's busy verdicts.

GET /chat/rooms/<id>/call/busy is advisory: it lets the caller learn "user
is on another call" before showing a ringing screen that the offer would
reject with 409 seconds later. These tests pin that the preflight reports
the same reasons the offer enforces, and that the offer's authoritative
409 path is unchanged.
"""

import time
import uuid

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
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


def _insert_call(db, room_id, caller_id, callee_id, state, started_at, last_seen):
    cursor = db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, candidates,
            started_at, last_seen)
           VALUES (?, ?, ?, 'voice', ?, 'v=0', '[]', ?, ?)""",
        (room_id, caller_id, callee_id, state, started_at, last_seen),
    )
    db.commit()
    return cursor.lastrowid


def _busy(client, room_id, headers):
    return client.get(f"/api/chat/rooms/{room_id}/call/busy", headers=headers)


def _offer(client, room_id, headers):
    return client.post(
        f"/api/chat/rooms/{room_id}/call/offer",
        headers=headers,
        json={"call_type": "voice", "offer_sdp": "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\n"},
    )


def test_callee_busy_in_another_room_reports_callee_busy(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_bob_carol = _direct_room(db, bob, carol)
    now = int(time.time())

    # Bob is mid-call with Carol (heartbeat fresh, so the row is live).
    _insert_call(db, room_bob_carol, bob, carol, "active", started_at=now - 120, last_seen=now)

    res = _busy(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is True
    assert data["reason"] == "callee_busy"
    assert data["message"] == "This person is on another call right now"


def test_caller_busy_elsewhere_reports_self_busy(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_alice_carol = _direct_room(db, alice, carol)
    now = int(time.time())

    _insert_call(db, room_alice_carol, carol, alice, "active", started_at=now - 60, last_seen=now)

    res = _busy(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is True
    assert data["reason"] == "self_busy"


def test_live_call_in_same_room_reports_room_busy(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    _insert_call(db, room, alice, bob, "ringing", started_at=now, last_seen=now)

    res = _busy(client, room, _headers(bob))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is True
    assert data["reason"] == "room_busy"


def test_no_live_calls_reports_free(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)

    res = _busy(client, room, _headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is False
    assert data["reason"] == "free"


def test_stale_active_call_elsewhere_is_not_busy(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_bob_carol = _direct_room(db, bob, carol)
    now = int(time.time())

    # Abandoned long ago: heartbeat stopped well past the 60s stale window.
    _insert_call(
        db, room_bob_carol, bob, carol, "active",
        started_at=now - 3600, last_seen=now - 3600,
    )

    res = _busy(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["busy"] is False


def test_non_member_room_fails_open_not_busy(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room = _direct_room(db, alice, bob)

    # Carol is not a participant: the preflight must not leak busy state,
    # and must not block — the offer route enforces membership with 403.
    res = _busy(client, room, _headers(carol))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is False
    assert data["reason"] == "unavailable"


def test_offer_still_rejects_busy_callee_authoritatively(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_bob_carol = _direct_room(db, bob, carol)
    now = int(time.time())

    _insert_call(db, room_bob_carol, bob, carol, "active", started_at=now - 120, last_seen=now)

    res = _offer(client, room_with_bob, _headers(alice))
    assert res.status_code == 409, res.get_json()
    assert "another call" in res.get_json()["error"]

    # No ringing row was created for Alice's attempt.
    ringing = db.execute(
        "SELECT id FROM official_chat_calls WHERE room_id = ? AND state = 'ringing'",
        (room_with_bob,),
    ).fetchone()
    assert ringing is None


def test_active_call_with_throttled_heartbeat_still_busy(client, db):
    """Background timer throttling gaps heartbeats by ~60s+ on a live call;
    the busy verdict must not flip to free mid-call (second caller would
    ring into the ongoing call instead of seeing 'on another call')."""
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_bob_carol = _direct_room(db, bob, carol)
    now = int(time.time())

    # Bob is 15 minutes into a call with Carol; his heartbeat is 3 minutes
    # stale only because the hidden WebView's timers are throttled.
    _insert_call(
        db, room_bob_carol, bob, carol, "active",
        started_at=now - 900, last_seen=now - 180,
    )

    res = _busy(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["busy"] is True
    assert data["reason"] == "callee_busy"

    res = _offer(client, room_with_bob, _headers(alice))
    assert res.status_code == 409, res.get_json()
    assert "another call" in res.get_json()["error"]


def test_abandoned_active_call_is_not_busy(client, db):
    """A heartbeat silent well past the throttling margin is a dead call:
    it must not block new offers."""
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_with_bob = _direct_room(db, alice, bob)
    room_bob_carol = _direct_room(db, bob, carol)
    now = int(time.time())

    _insert_call(
        db, room_bob_carol, bob, carol, "active",
        started_at=now - 1200, last_seen=now - 600,
    )

    res = _busy(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["busy"] is False

    res = _offer(client, room_with_bob, _headers(alice))
    assert res.status_code == 200, res.get_json()
