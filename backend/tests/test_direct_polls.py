"""1:1 (direct room) polls — parallel to group polls, group flow untouched."""

import uuid

import pytest
from chat_routes import issue_chat_token

# enc:v2:aad:<24 hex iv>:<hex cipher> — shape produced by the client's
# direct-room encryption; the backend never decrypts, it only validates.
FAKE_PAYLOAD = "enc:v2:aad:" + "ab" * 12 + ":" + "cd" * 40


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


def _group_room(db, members):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, title, room_type) VALUES (?, ?, 'G', 'group')",
        (members[0], f"group-{uuid.uuid4().hex[:8]}"),
    )
    room_id = cursor.lastrowid
    for uid in members:
        db.execute(
            "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, 'creator')",
            (room_id, uid),
        )
    db.commit()
    return room_id


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def _quiet(monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)


def _state(client, headers, room):
    res = client.get(f"/api/chat/rooms/{room}/poll/state", headers=headers)
    assert res.status_code == 200, res.get_json()
    return res.get_json()["data"]["poll"]


def _start(client, headers, room, **kw):
    body = {"payload": FAKE_PAYLOAD, "size": 2, "hours": 24}
    body.update(kw)
    return client.post(f"/api/chat/rooms/{room}/poll/start", headers=headers, json=body)


def test_direct_poll_lifecycle(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ah, bh = _headers(alice), _headers(bob)

    assert _state(client, ah, room) is None

    res = _start(client, ah, room)
    assert res.status_code == 200, res.get_json()

    poll = _state(client, bh, room)
    assert poll["creator_id"] == alice
    assert poll["counts"] == [0, 0]
    assert poll["mine"] is None
    assert poll["closed"] is False
    poll_id = poll["id"]

    # Second start while open is refused.
    assert _start(client, bh, room).status_code == 409

    # Bob votes option 1; Alice sees counts but not Bob's choice as hers.
    vote = client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=bh,
        json={"poll_id": poll_id, "choice": 1},
    )
    assert vote.status_code == 200, vote.get_json()
    assert _state(client, bh, room)["mine"] == 1
    alice_view = _state(client, ah, room)
    assert alice_view["counts"] == [0, 1]
    assert alice_view["mine"] is None

    # Alice votes option 0, then withdraws.
    client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=ah,
        json={"poll_id": poll_id, "choice": 0},
    )
    assert _state(client, ah, room)["counts"] == [1, 1]
    client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=ah,
        json={"poll_id": poll_id, "choice": None},
    )
    after = _state(client, ah, room)
    assert after["counts"] == [0, 1]
    assert after["mine"] is None

    # Only the author can close; voting after close is refused.
    assert client.post(
        f"/api/chat/rooms/{room}/poll/close", headers=bh, json={"poll_id": poll_id},
    ).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{room}/poll/close", headers=ah, json={"poll_id": poll_id},
    ).status_code == 200
    assert _state(client, ah, room)["closed"] is True
    assert client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=bh,
        json={"poll_id": poll_id, "choice": 0},
    ).status_code == 409

    # A new poll after close starts clean (votes wiped).
    assert _start(client, bh, room).status_code == 200
    fresh = _state(client, ah, room)
    assert fresh["counts"] == [0, 0]
    assert fresh["creator_id"] == bob
    assert fresh["id"] != poll_id


def test_direct_poll_access_and_validation(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    eve = _chat_user(db, "Eve")
    room = _direct_room(db, alice, bob)
    ah, eh = _headers(alice), _headers(eve)

    # Outsider: nothing leaks, nothing can be created or voted. (404, not
    # 403 — same leak-safe convention as the group tools route.)
    assert client.get(f"/api/chat/rooms/{room}/poll/state", headers=eh).status_code == 404
    assert _start(client, eh, room).status_code == 404

    # Validation.
    assert _start(client, ah, room, size=1).status_code == 400
    assert _start(client, ah, room, size=9).status_code == 400
    assert _start(client, ah, room, hours=5).status_code == 400
    assert _start(client, ah, room, payload="plaintext-question").status_code == 400
    assert _start(client, ah, room, payload="enc:v9:aad:" + "ab" * 12 + ":" + "cd" * 40).status_code == 400

    assert _start(client, ah, room).status_code == 200
    poll_id = _state(client, ah, room)["id"]
    # Wrong poll token and out-of-range choice.
    assert client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=ah,
        json={"poll_id": "nope", "choice": 0},
    ).status_code == 409
    assert client.post(
        f"/api/chat/rooms/{room}/poll/vote", headers=ah,
        json={"poll_id": poll_id, "choice": 2},
    ).status_code == 400


def test_direct_poll_endpoints_reject_group_rooms(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    group = _group_room(db, [alice, bob])
    ah = _headers(alice)

    # Group polls keep flowing through /groups/<id>/tools; the direct
    # endpoints must not become a second writer for group rooms.
    assert _start(client, ah, group).status_code == 404
    assert client.get(f"/api/chat/rooms/{group}/poll/state", headers=ah).status_code == 404
