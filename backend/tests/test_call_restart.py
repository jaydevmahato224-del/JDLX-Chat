"""ICE-restart signaling on an established call.

A network drop (handover, tunnel, background throttle) used to kill the call:
ICE 'failed' hung up immediately. The caller can now re-offer on the same row
(restart:true) and the callee re-answer it, without touching call state,
answered_at or the candidate list — so timing/history and every pre-existing
offer/answer rejection keep working exactly as before.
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


def _insert_call(db, room_id, caller_id, callee_id, state, started_at, last_seen, answered_at):
    cursor = db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
            candidates, started_at, answered_at, last_seen)
           VALUES (?, ?, ?, 'voice', ?, ?, ?, ?, ?, ?, ?)""",
        (room_id, caller_id, callee_id, state, 'v=0-offer\r\n', 'v=0-answer\r\n',
         '["candidate:seed"]', started_at, answered_at, last_seen),
    )
    db.commit()
    return cursor.lastrowid


def _active_call(db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(
        db, room, alice, bob, "active",
        started_at=now - 120, last_seen=now - 120, answered_at=now - 100,
    )
    return alice, bob, room, call_id, now


def test_restart_offer_replaces_offer_sdp_on_the_same_active_row(client, db, monkeypatch):
    import chat_routes

    alice, bob, room, call_id, now = _active_call(db)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )

    res = client.post(
        f"/api/chat/rooms/{room}/call/offer",
        headers=_headers(alice),
        json={
            "call_type": "voice",
            "offer_sdp": "v=0-restart-offer\r\n",
            "call_id": call_id,
            "restart": True,
        },
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"] == {
        "call_id": call_id, "call_type": "voice", "state": "active", "restart": True,
    }

    row = db.execute(
        "SELECT state, offer_sdp, answer_sdp, answered_at, started_at, candidates "
        "FROM official_chat_calls WHERE id = ?",
        (call_id,),
    ).fetchone()
    assert row["state"] == "active"
    assert row["offer_sdp"] == "v=0-restart-offer\r\n"
    # Everything a restart must NOT disturb:
    assert row["answer_sdp"] == 'v=0-answer\r\n'
    assert row["answered_at"] == now - 100
    assert row["started_at"] == now - 120
    assert row["candidates"] == '["candidate:seed"]'

    # The callee is woken to re-answer, with no push ring (not re-ringing).
    assert (f"chat_user_{bob}", "call_offer", {
        "room_id": room, "call_id": call_id,
        "offer_sdp": "v=0-restart-offer\r\n", "restart": True,
    }) in sent


def test_restart_offer_requires_the_caller_and_the_named_live_call(client, db):
    alice, bob, room, call_id, _now = _active_call(db)

    # The callee cannot inject a restart offer.
    res = client.post(
        f"/api/chat/rooms/{room}/call/offer",
        headers=_headers(bob),
        json={"offer_sdp": "v=0-x\r\n", "call_id": call_id, "restart": True},
    )
    assert res.status_code == 404, res.get_json()

    # A restart naming a different (dead) call is refused, not a new offer.
    res = client.post(
        f"/api/chat/rooms/{room}/call/offer",
        headers=_headers(alice),
        json={"offer_sdp": "v=0-x\r\n", "call_id": call_id + 999, "restart": True},
    )
    assert res.status_code == 404, res.get_json()

    row = db.execute(
        "SELECT offer_sdp FROM official_chat_calls WHERE id = ?", (call_id,)
    ).fetchone()
    assert row["offer_sdp"] == 'v=0-offer\r\n'


def test_restart_answer_updates_answer_sdp_and_broadcasts_to_caller(client, db, monkeypatch):
    import chat_routes

    alice, bob, room, call_id, now = _active_call(db)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )

    res = client.post(
        f"/api/chat/rooms/{room}/call/answer",
        headers=_headers(bob),
        json={
            "answer_sdp": "v=0-restart-answer\r\n",
            "call_id": call_id,
            "restart": True,
        },
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"] == {"state": "active", "call_id": call_id, "restart": True}

    row = db.execute(
        "SELECT state, answer_sdp, answered_at, offer_sdp "
        "FROM official_chat_calls WHERE id = ?",
        (call_id,),
    ).fetchone()
    assert row["state"] == "active"
    assert row["answer_sdp"] == "v=0-restart-answer\r\n"
    # Talk-time accounting and the offer are untouched by a restart answer.
    assert row["answered_at"] == now - 100
    assert row["offer_sdp"] == 'v=0-offer\r\n'

    assert (f"chat_user_{alice}", "call_answered", {
        "room_id": room, "call_id": call_id,
        "answer_sdp": "v=0-restart-answer\r\n", "restart": True,
    }) in sent


def test_restart_answer_rejections(client, db):
    alice, bob, room, call_id, _now = _active_call(db)

    # The caller cannot answer its own restart offer.
    res = client.post(
        f"/api/chat/rooms/{room}/call/answer",
        headers=_headers(alice),
        json={"answer_sdp": "v=0-x\r\n", "call_id": call_id, "restart": True},
    )
    assert res.status_code == 403, res.get_json()

    # A restart answer without the active row (wrong call id) is refused.
    res = client.post(
        f"/api/chat/rooms/{room}/call/answer",
        headers=_headers(bob),
        json={"answer_sdp": "v=0-x\r\n", "call_id": call_id + 999, "restart": True},
    )
    assert res.status_code == 404, res.get_json()

    # Without restart:true the pre-existing ringing-only behaviour is intact:
    # an active call cannot be answered as if it were ringing.
    res = client.post(
        f"/api/chat/rooms/{room}/call/answer",
        headers=_headers(bob),
        json={"answer_sdp": "v=0-x\r\n", "call_id": call_id},
    )
    assert res.status_code == 404, res.get_json()


def test_ice_candidates_are_deduped_and_capped_at_200(client, db, monkeypatch):
    import json
    import chat_routes

    alice, _bob, room, call_id, _now = _active_call(db)
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)

    # Post 5 batches of 50 unique candidates plus duplicates -> capped at newest 200.
    for batch_idx in range(5):
        cands = [f"candidate:{batch_idx}:{i}" for i in range(50)]
        if batch_idx == 0:
            cands.append("candidate:seed")
        res = client.post(
            f"/api/chat/rooms/{room}/call/ice-candidate",
            headers=_headers(alice),
            json={"call_id": call_id, "candidates": cands},
        )
        assert res.status_code == 200, res.get_json()

    row = db.execute("SELECT candidates FROM official_chat_calls WHERE id = ?", (call_id,)).fetchone()
    stored = json.loads(row["candidates"])
    assert len(stored) == 200
    assert stored[-1] == "candidate:4:49"
    assert "candidate:seed" not in stored
