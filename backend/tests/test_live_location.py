"""Live location sharing sessions (additive endpoints; messages untouched).

The anchor bubble travels as an ordinary E2EE message; these endpoints only
relay moving coordinates for the live window. Participant-gated reads,
owner-only writes, WhatsApp-style durations (15m/1h/8h).
"""

import time
import uuid

from chat_routes import issue_chat_token

SESSION = "ll_test_session_1"


def _chat_user(db, name):
    cursor = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return cursor.lastrowid


def _direct_room(db, a, b):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type) VALUES (?, ?, ?, 'direct')",
        (a, f"direct-{a}-{b}", b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


def _start(client, headers, room, session=SESSION, lat=23.5, lng=87.3, accuracy=12, duration=60):
    return client.post(
        f"/api/chat/rooms/{room}/live-location/start",
        headers=headers,
        json={
            "session_id": session,
            "lat": lat,
            "lng": lng,
            "accuracy": accuracy,
            "duration_min": duration,
        },
    )


def _state(client, headers, room, session=SESSION):
    return client.get(
        f"/api/chat/rooms/{room}/live-location/state?session_id={session}",
        headers=headers,
    )


def test_start_update_stop_lifecycle(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah, bh = _headers(alice), _headers(bob)

    before = int(time.time())
    res = _start(client, ah, room)
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["state"] == "live"
    assert data["lat"] == 23.5 and data["lng"] == 87.3
    assert data["expires_at"] == data["started_at"] + 60 * 60
    assert before <= data["started_at"] <= int(time.time())

    # Participant (the peer) can read the live state.
    peer_state = _state(client, bh, room)
    assert peer_state.status_code == 200
    assert peer_state.get_json()["data"]["state"] == "live"

    # Owner publishes a newer fix.
    upd = client.post(
        f"/api/chat/rooms/{room}/live-location/update",
        headers=ah,
        json={"session_id": SESSION, "lat": 23.51, "lng": 87.31, "accuracy": 8},
    )
    assert upd.status_code == 200, upd.get_json()
    assert upd.get_json()["data"]["lat"] == 23.51

    # Peer cannot publish or stop someone else's session.
    assert client.post(
        f"/api/chat/rooms/{room}/live-location/update",
        headers=bh,
        json={"session_id": SESSION, "lat": 0, "lng": 0},
    ).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{room}/live-location/stop",
        headers=bh,
        json={"session_id": SESSION},
    ).status_code == 403

    # Stop keeps the final fix visible with state=ended; updates now refuse.
    stop = client.post(
        f"/api/chat/rooms/{room}/live-location/stop",
        headers=ah,
        json={"session_id": SESSION},
    )
    assert stop.status_code == 200, stop.get_json()
    stopped = stop.get_json()["data"]
    assert stopped["state"] == "ended"
    assert stopped["lat"] == 23.51
    assert stopped["ended_at"] is not None

    assert client.post(
        f"/api/chat/rooms/{room}/live-location/update",
        headers=ah,
        json={"session_id": SESSION, "lat": 23.6, "lng": 87.4},
    ).status_code == 409

    # Stop is idempotent (lost response must not strand the sharer).
    assert client.post(
        f"/api/chat/rooms/{room}/live-location/stop",
        headers=ah,
        json={"session_id": SESSION},
    ).status_code == 200


def test_only_participants_can_start_or_read(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    eve = _chat_user(db, "Eve")
    room = _direct_room(db, alice, bob)

    assert _start(client, _headers(eve), room).status_code == 403
    assert _start(client, _headers(alice), room).status_code == 200
    # Eve is not in the room: no coordinates leak to her.
    res = _state(client, _headers(eve), room)
    assert res.status_code == 403
    assert "lat" not in (res.get_json().get("data") or {})


def test_expired_session_reads_expired_and_refuses_updates(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah = _headers(alice)

    assert _start(client, ah, room, duration=15).status_code == 200
    db.execute(
        "UPDATE official_chat_live_locations SET expires_at = ? WHERE session_id = ?",
        (int(time.time()) - 5, SESSION),
    )
    db.commit()

    state = _state(client, _headers(bob), room).get_json()["data"]
    assert state["state"] == "expired"

    assert client.post(
        f"/api/chat/rooms/{room}/live-location/update",
        headers=ah,
        json={"session_id": SESSION, "lat": 23.6, "lng": 87.4},
    ).status_code == 409


def test_validation_rejects_bad_inputs(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah = _headers(alice)

    assert _start(client, ah, room, lat=95).status_code == 400
    assert _start(client, ah, room, lng=-181).status_code == 400
    assert _start(client, ah, room, lat="north").status_code == 400
    assert _start(client, ah, room, duration=30).status_code == 400
    assert _start(client, ah, room, session="x").status_code == 400
    assert _start(client, ah, room, session="has spaces!!").status_code == 400

    # Unknown session reads as not_found (200), never an error pollers choke on.
    res = client.get(
        f"/api/chat/rooms/{room}/live-location/state?session_id=ll_unknown_99",
        headers=ah,
    )
    assert res.status_code == 200
    assert res.get_json()["data"] == {"session_id": "ll_unknown_99", "state": "not_found"}


def test_new_start_supersedes_previous_live_session(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah = _headers(alice)

    assert _start(client, ah, room, session="ll_first_session").status_code == 200
    assert _start(client, ah, room, session="ll_second_session").status_code == 200

    first = _state(client, _headers(bob), room, session="ll_first_session").get_json()["data"]
    second = _state(client, _headers(bob), room, session="ll_second_session").get_json()["data"]
    assert first["state"] == "ended"
    assert second["state"] == "live"


def test_start_is_idempotent_for_same_session(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah = _headers(alice)

    assert _start(client, ah, room).status_code == 200
    # Retried start (lost response) refreshes the fix, no second row/session.
    retry = _start(client, ah, room, lat=23.9, lng=87.9)
    assert retry.status_code == 200, retry.get_json()
    assert retry.get_json()["data"]["lat"] == 23.9
    count = db.execute("SELECT COUNT(*) FROM official_chat_live_locations").fetchone()[0]
    assert count == 1


def test_anchor_messages_accepted_by_message_pipeline(client, db):
    """The location/live bubbles ride the ordinary message POST (encrypted
    JSON text + new message_type). Guard against a future type allowlist
    silently rejecting them: both types must round-trip verbatim."""
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    db.execute(
        "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
        (alice, bob),
    )
    db.commit()
    ah = _headers(alice)

    for msg_type, cid in (("location", "anchor-loc-1"), ("live_location", "anchor-live-1")):
        res = client.post(
            f"/api/chat/rooms/{room}/messages",
            headers=ah,
            json={
                "message": "enc:v2:fake-cipher-for-location-payload",
                "message_type": msg_type,
                "client_message_id": cid,
            },
        )
        assert res.status_code == 200, (msg_type, res.get_json())
        sent = res.get_json()["data"][0]
        assert sent["message_type"] == msg_type


def test_schema_probe_detects_missing_live_location_table(db):
    import database

    assert database._check_chat_schema(migrate=False) is True
    db.execute("DROP TABLE official_chat_live_locations")
    db.commit()
    assert database._check_chat_schema(migrate=False) is False
