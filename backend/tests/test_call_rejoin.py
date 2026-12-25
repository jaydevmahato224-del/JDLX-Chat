"""Rejoin a live call after the app/PWA was closed or reloaded mid-call.

Reported symptom: during a 1:1 call, one user's app closes; the other side
stays on "Connecting…" and reopening the app shows no rejoin flow. The active
row is kept alive by the surviving peer's poll heartbeat, so /calls/incoming
now reports it and /call/rejoin wakes the original caller to re-offer on the
same row.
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


def _insert_call(db, room_id, caller_id, callee_id, state, started_at, last_seen,
                 answered_at=None, offer_sdp='v=0-offer\r\n', answer_sdp='v=0-answer\r\n'):
    cursor = db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
            candidates, started_at, answered_at, last_seen)
           VALUES (?, ?, ?, 'voice', ?, ?, ?, '[]', ?, ?, ?)""",
        (room_id, caller_id, callee_id, state, offer_sdp, answer_sdp,
         started_at, answered_at, last_seen),
    )
    db.commit()
    return cursor.lastrowid


def test_incoming_poll_reports_active_call_for_both_participants(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(
        db, room, alice, bob, "active",
        started_at=now - 60, last_seen=now, answered_at=now - 50,
    )

    res = client.get("/api/chat/calls/incoming", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["state"] == "active"
    assert data["call_id"] == call_id
    assert data["room_id"] == room
    assert data["caller_id"] == alice
    assert data["callee_id"] == bob
    assert data["offer_sdp"] == 'v=0-offer\r\n'
    assert data["answer_sdp"] == 'v=0-answer\r\n'
    assert data["caller_name"] == "Bob"

    # The callee sees the same live call and the caller as the peer.
    bob_data = client.get("/api/chat/calls/incoming", headers=_headers(bob)).get_json()["data"]
    assert bob_data["state"] == "active"
    assert bob_data["call_id"] == call_id
    assert bob_data["caller_name"] == "Alice"


def test_incoming_poll_still_returns_ringing_call_first(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_ab = _direct_room(db, alice, bob)
    room_bc = _direct_room(db, bob, carol)
    now = int(time.time())
    _insert_call(db, room_bc, bob, carol, "active",
                 started_at=now - 60, last_seen=now, answered_at=now - 50)
    ringing_id = _insert_call(db, room_ab, alice, bob, "ringing",
                              started_at=now, last_seen=now, answered_at=None,
                              answer_sdp=None)

    data = client.get("/api/chat/calls/incoming", headers=_headers(bob)).get_json()["data"]
    assert data["state"] == "ringing"
    assert data["call_id"] == ringing_id
    assert data["room_id"] == room_ab


def test_incoming_poll_ignores_stale_active_call(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    _insert_call(db, room, alice, bob, "active",
                 started_at=now - 600, last_seen=now - 600, answered_at=now - 590)

    data = client.get("/api/chat/calls/incoming", headers=_headers(alice)).get_json()["data"]
    assert data["state"] == "idle"


def test_rejoin_signal_wakes_the_other_participant_only(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(db, room, alice, bob, "active",
                           started_at=now - 60, last_seen=now - 60, answered_at=now - 50)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )

    # Bob (callee) rejoins: Alice (caller) gets the wake-up to re-offer.
    res = client.post(
        f"/api/chat/rooms/{room}/call/rejoin",
        headers=_headers(bob),
        json={"call_id": call_id},
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"] == {"call_id": call_id, "state": "active"}
    assert sent == [
        (f"chat_user_{alice}", "call_rejoin",
         {"room_id": room, "call_id": call_id, "from_user_id": bob})
    ]

    # The heartbeat is refreshed and the call row stays untouched.
    row = db.execute(
        "SELECT state, answered_at, offer_sdp, last_seen FROM official_chat_calls WHERE id = ?",
        (call_id,),
    ).fetchone()
    assert row["state"] == "active"
    assert row["offer_sdp"] == 'v=0-offer\r\n'
    assert int(row["last_seen"]) >= now - 5


def test_rejoin_rejects_non_participant_and_dead_call(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    eve = _chat_user(db, "Eve")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(db, room, alice, bob, "active",
                           started_at=now - 10, last_seen=now, answered_at=now - 5)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )

    assert client.post(
        f"/api/chat/rooms/{room}/call/rejoin",
        headers=_headers(eve),
        json={"call_id": call_id},
    ).status_code == 404

    assert client.post(
        f"/api/chat/rooms/{room}/call/rejoin",
        headers=_headers(alice),
        json={"call_id": call_id + 999},
    ).status_code == 404

    assert sent == []
