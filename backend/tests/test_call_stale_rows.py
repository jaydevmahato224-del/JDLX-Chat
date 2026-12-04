"""A dead 'active' call row must not block a room for hours.

Reported symptom: tapping call turned the microphone on but the call never
started, and answer did nothing. The room still held an 'active' row from a
call whose peers were gone, so every offer got 409 "A call is already in
progress" until the 4-hour expiry. These tests pin the heartbeat behaviour that
fixes it.
"""

import time
import uuid

import pytest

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


def _offer(client, room_id, headers):
    return client.post(
        f"/api/chat/rooms/{room_id}/call/offer",
        headers=headers,
        json={"call_type": "voice", "offer_sdp": "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\n"},
    )


def test_abandoned_active_call_does_not_block_a_new_offer(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    stale_id = _insert_call(
        db, room, alice, bob, "active", started_at=now - 600, last_seen=now - 600
    )

    res = _offer(client, room, _headers(alice))
    assert res.status_code == 200, res.get_json()

    stale = db.execute(
        "SELECT state, ended_at FROM official_chat_calls WHERE id = ?", (stale_id,)
    ).fetchone()
    assert stale["state"] == "ended"
    assert stale["ended_at"] is not None

    ringing = db.execute(
        "SELECT state FROM official_chat_calls WHERE room_id = ? AND state = 'ringing'",
        (room,),
    ).fetchone()
    assert ringing is not None


def test_offer_wakes_the_callee_even_when_the_profile_has_no_name(client, db, monkeypatch):
    """The offer no longer SELECTs the caller's name (it comes from the token),
    and it wakes the callee's watcher instead of waiting out its 2s poll."""
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    db.execute("UPDATE chat_users SET name = '', username = '' WHERE id = ?", (alice,))
    db.commit()
    room = _direct_room(db, alice, bob)

    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )

    assert _offer(client, room, _headers(alice)).status_code == 200

    assert sent, "the callee was never woken for the ringing call"
    topic, event, payload = sent[0]
    assert topic == f"chat_user_{bob}"
    assert event == "incoming_call"
    assert payload["room_id"] == room
    # Falls back to the verified token payload when the profile has no name.
    assert payload["caller_name"] == f"User {alice}"


def test_live_call_still_blocks_a_second_offer(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    _insert_call(db, room, alice, bob, "active", started_at=now - 30, last_seen=now)

    res = _offer(client, room, _headers(alice))
    assert res.status_code == 409, res.get_json()


def test_state_poll_refreshes_the_heartbeat(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    call_id = _insert_call(
        db, room, alice, bob, "active", started_at=now - 300, last_seen=now - 300
    )

    res = client.get(f"/api/chat/rooms/{room}/call/state", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "active"

    refreshed = db.execute(
        "SELECT last_seen FROM official_chat_calls WHERE id = ?", (call_id,)
    ).fetchone()["last_seen"]
    assert int(refreshed) >= now - 5

    # The refreshed heartbeat keeps the room blocked for a second caller, i.e.
    # a running call is not ended by the next offer.
    assert _offer(client, room, _headers(alice)).status_code == 409


# ---------------------------------------------------------------------------
# Turso stream failures during a call write must not surface as 500s.
# Production showed: answer -> 404/500 and end -> 500 with
# "Hrana: ... stream not found" / "interactive transaction was rolled back
# because the stream was idle for too long".
# ---------------------------------------------------------------------------

def test_stream_not_found_is_treated_as_transient():
    from database import is_transient_db_error

    err = ValueError(
        'Hrana: `api error: `status=404 Not Found, '
        'body={"error":"stream not found: 7f05ffc3:1b22505"}``'
    )
    assert is_transient_db_error(err) is True


class _FlakyCommit:
    """First commit dies like a Turso idle-stream rollback, then works."""

    def __init__(self, inner):
        self._inner = inner
        self.failed = False

    def __getattr__(self, name):
        return getattr(self._inner, name)

    def commit(self):
        if not self.failed:
            self.failed = True
            raise ValueError(
                'Hrana: `stream error: `Error { message: "SQLite error: '
                'interactive transaction was rolled back because the stream '
                'was idle for too long; retry the transaction", code: '
                '"SQLITE_BUSY" }``'
            )
        self._inner.commit()


def _patch_first_commit(monkeypatch, chat_routes):
    """Make the FIRST commit of the request die like a Turso idle rollback.

    Every connection is wrapped (the auth decorator opens one before the route
    body), and the failure is shared across them, so the route's own commit is
    the one that fails — not the decorator's read-only connection.
    """
    real_get_db = chat_routes.get_db
    state = {"failed": False}

    class Flaky:
        def __init__(self, inner):
            self._inner = inner

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def commit(self):
            if not state["failed"]:
                state["failed"] = True
                raise ValueError(
                    'Hrana: `stream error: `Error { message: "SQLite error: '
                    'interactive transaction was rolled back because the stream '
                    'was idle for too long; retry the transaction", code: '
                    '"SQLITE_BUSY" }``'
                )
            self._inner.commit()

    monkeypatch.setattr(chat_routes, "get_db", lambda: Flaky(real_get_db()))


def test_answer_survives_a_transient_commit(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(db, room, alice, bob, "ringing", started_at=now, last_seen=now)
    _patch_first_commit(monkeypatch, chat_routes)

    res = client.post(
        f"/api/chat/rooms/{room}/call/answer",
        headers=_headers(bob),
        json={"answer_sdp": "v=0\r\n"},
    )
    assert res.status_code == 200, res.get_json()

    row = db.execute(
        "SELECT state, answer_sdp FROM official_chat_calls WHERE id = ?", (call_id,)
    ).fetchone()
    assert row["state"] == "active"
    # The SDP is stored verbatim: stripping the trailing CRLF made Chrome reject
    # the description on the caller ("Invalid SDP line"), so the call never
    # connected.
    assert row["answer_sdp"] == "v=0\r\n"


def test_end_survives_a_transient_commit(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(db, room, alice, bob, "active", started_at=now - 5, last_seen=now)
    _patch_first_commit(monkeypatch, chat_routes)

    res = client.post(f"/api/chat/rooms/{room}/call/end", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()

    row = db.execute(
        "SELECT state, ended_at FROM official_chat_calls WHERE id = ?", (call_id,)
    ).fetchone()
    assert row["state"] == "ended"
    assert row["ended_at"] is not None


# ---------------------------------------------------------------------------
# One user, one call. A second ringing call in a different room used to reach
# a busy callee (and a push), and answering it silently dropped the first call.
# ---------------------------------------------------------------------------

def test_callee_busy_in_another_room_is_rejected(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_ab = _direct_room(db, alice, bob)
    room_bc = _direct_room(db, bob, carol)
    now = int(time.time())

    _insert_call(db, room_bc, carol, bob, "active", started_at=now - 10, last_seen=now)

    res = _offer(client, room_ab, _headers(alice))
    assert res.status_code == 409, res.get_json()
    assert "another call" in res.get_json()["message"].lower()


def test_caller_busy_in_another_room_is_rejected(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_ab = _direct_room(db, alice, bob)
    room_ac = _direct_room(db, alice, carol)
    now = int(time.time())

    _insert_call(db, room_ac, alice, carol, "active", started_at=now - 10, last_seen=now)

    res = _offer(client, room_ab, _headers(alice))
    assert res.status_code == 409, res.get_json()
    assert "already in another call" in res.get_json()["message"].lower()


def test_stale_call_in_another_room_does_not_block(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room_ab = _direct_room(db, alice, bob)
    room_ac = _direct_room(db, alice, carol)
    now = int(time.time())

    _insert_call(db, room_ac, alice, carol, "active", started_at=now - 600, last_seen=now - 600)

    res = _offer(client, room_ab, _headers(alice))
    assert res.status_code == 200, res.get_json()


# ---------------------------------------------------------------------------
# ICE candidates must belong to a live call, and must name it, so a candidate
# from an ended call is never applied to the next peer connection.
# ---------------------------------------------------------------------------

def test_ice_without_a_live_call_does_not_broadcast(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda msgs: sent.extend(msgs)
    )

    res = client.post(
        f"/api/chat/rooms/{room}/call/ice-candidate",
        headers=_headers(alice),
        json={"candidates": ["candidate:1 1 udp 1 1.2.3.4 5000 typ host"]},
    )
    assert res.status_code == 404, res.get_json()
    assert sent == []


def test_ice_broadcast_carries_the_call_id(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    call_id = _insert_call(db, room, alice, bob, "ringing", started_at=now, last_seen=now)
    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda msgs: sent.extend(msgs)
    )

    res = client.post(
        f"/api/chat/rooms/{room}/call/ice-candidate",
        headers=_headers(alice),
        json={"candidates": ["candidate:1 1 udp 1 1.2.3.4 5000 typ host"]},
    )
    assert res.status_code == 200, res.get_json()
    assert sent and sent[0][1] == "call_ice"
    assert sent[0][2]["call_id"] == call_id
    assert sent[0][2]["room_id"] == room


def test_state_poll_survives_a_transient_expiry_commit(client, db, monkeypatch):
    """A dead Turso stream while retiring an expired ring must not 500 the
    poll: both peers should be told the call is gone."""
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    # last_seen is fresh so the 30s heartbeat does not consume the first commit.
    _insert_call(db, room, alice, bob, "ringing", started_at=now - 100, last_seen=now)
    _patch_first_commit(monkeypatch, chat_routes)

    res = client.get(f"/api/chat/rooms/{room}/call/state", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "idle"


def _ended_call(db, room, caller, callee, started, answered, ended):
    cursor = db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
            candidates, started_at, last_seen, answered_at, ended_at)
           VALUES (?, ?, ?, 'voice', 'ended', 'v=0', 'v=0', '[]', ?, ?, ?, ?)""",
        (room, caller, callee, started, ended, answered, ended),
    )
    db.commit()
    return cursor.lastrowid


def test_call_history_reports_talk_time_for_both_sides(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    # Rang for 20s, then talked for 65s.
    _ended_call(db, room, alice, bob, now - 85, now - 65, now)

    mine = client.get("/api/chat/calls/history", headers=_headers(alice)).get_json()["data"]["calls"]
    assert len(mine) == 1
    assert mine[0]["direction"] == "outgoing"
    assert mine[0]["outcome"] == "completed"
    assert mine[0]["duration_seconds"] == 65
    assert mine[0]["peer"]["id"] == bob

    theirs = client.get("/api/chat/calls/history", headers=_headers(bob)).get_json()["data"]["calls"]
    assert theirs[0]["direction"] == "incoming"
    assert theirs[0]["duration_seconds"] == 65


def test_call_history_marks_unanswered_calls(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())
    db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, candidates,
            started_at, last_seen, ended_at)
           VALUES (?, ?, ?, 'voice', 'ended', 'v=0', '[]', ?, ?, ?)""",
        (room, alice, bob, now - 30, now - 20, now - 5),
    )
    db.commit()

    mine = client.get("/api/chat/calls/history", headers=_headers(alice)).get_json()["data"]["calls"]
    assert mine[0]["outcome"] == "no_answer"
    assert mine[0]["duration_seconds"] == 0

    theirs = client.get("/api/chat/calls/history", headers=_headers(bob)).get_json()["data"]["calls"]
    assert theirs[0]["outcome"] == "missed"


def test_call_end_notifies_peer_with_call_ended_signal(client, db, monkeypatch):
    import time as _time
    import chat_routes
    from notifications import notification_service

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(_time.time())
    call_id = _insert_call(db, room, alice, bob, "ringing", started_at=now, last_seen=now)

    broadcasts = []
    ended_pushes = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda msgs: broadcasts.extend(msgs)
    )
    monkeypatch.setattr(
        notification_service,
        "send_chat_call_ended_push",
        lambda uid, cid, rid: ended_pushes.append((uid, cid, rid)),
    )

    res = client.post(f"/api/chat/rooms/{room}/call/end", headers=_headers(alice))
    assert res.status_code == 200

    for _ in range(40):
        if ended_pushes:
            break
        _time.sleep(0.05)

    assert (f"chat_user_{bob}", "call_ended", {"room_id": room, "call_id": call_id}) in broadcasts
    assert (bob, call_id, room) in ended_pushes


def test_room_calls_endpoint_returns_timings_outcomes_and_respects_clear_watermark(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    eve = _chat_user(db, "Eve")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    # 1) Completed call (answered + disconnected)
    _ended_call(db, room, alice, bob, now - 300, now - 285, now - 120)

    # 2) Declined call (callee rejected while ringing)
    c2 = _insert_call(db, room, alice, bob, "ringing", started_at=now - 60, last_seen=now - 60)
    assert client.post(f"/api/chat/rooms/{room}/call/end", headers=_headers(bob)).status_code == 200

    # Non-member cannot read room calls
    assert client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(eve)).status_code == 403

    alice_res = client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(alice))
    assert alice_res.status_code == 200
    alice_calls = alice_res.get_json()["data"]["calls"]
    assert len(alice_calls) == 2

    first, second = alice_calls
    assert first["direction"] == "outgoing"
    assert first["outcome"] == "completed"
    assert first["duration_seconds"] == 165
    assert first["started_at_iso"].endswith("Z")
    assert first["answered_at_iso"].endswith("Z")
    assert first["ended_at_iso"].endswith("Z")

    assert second["id"] == c2
    assert second["outcome"] == "declined"
    assert second["ended_by"] == bob

    bob_calls = client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(bob)).get_json()["data"]["calls"]
    assert bob_calls[0]["direction"] == "incoming"
    assert bob_calls[0]["outcome"] == "completed"
    assert bob_calls[1]["direction"] == "incoming"
    assert bob_calls[1]["outcome"] == "declined"

    # Alice clears chat -> Alice no longer sees pre-clear calls, Bob still sees them
    assert client.post(f"/api/chat/rooms/{room}/clear", headers=_headers(alice)).status_code == 200
    assert client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(alice)).get_json()["data"]["calls"] == []
    assert len(client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(bob)).get_json()["data"]["calls"]) == 2

    # Caller cancels a post-clear call -> caller sees 'cancelled', callee sees 'missed'
    c3 = _insert_call(db, room, alice, bob, "ringing", started_at=now - 10, last_seen=now - 10)
    assert client.post(f"/api/chat/rooms/{room}/call/end", headers=_headers(alice)).status_code == 200
    alice_after = client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(alice)).get_json()["data"]["calls"]
    bob_after = client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(bob)).get_json()["data"]["calls"]
    assert [c["id"] for c in alice_after] == [c3]
    assert alice_after[0]["outcome"] == "cancelled"
    assert bob_after[-1]["outcome"] == "missed"



def test_call_state_exposes_answered_at_ended_by_and_end_reason(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
            started_at, answered_at, last_seen, ended_at, ended_by, end_reason)
           VALUES (?, ?, ?, 'voice', 'ended', 'v=0', 'v=0', ?, ?, ?, ?, ?, ?)""",
        (room, alice, bob, now - 80, now - 70, now - 5, now - 5, bob, "completed"),
    )
    db.commit()

    res = client.get(f"/api/chat/rooms/{room}/call/state", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["state"] == "ended"
    assert data["answered_at"] is not None
    assert data["ended_by"] == bob
    assert data["end_reason"] == "completed"


def test_room_calls_marks_answer_sdp_or_completed_reason_as_completed(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    # Even if answered_at was null due to a partial write or started_at was null,
    # an existing answer_sdp or end_reason='completed' must NOT render as missed.
    db.execute(
        """INSERT INTO official_chat_calls
           (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
            started_at, answered_at, last_seen, ended_at, ended_by, end_reason)
           VALUES (?, ?, ?, 'voice', 'ended', 'v=0', 'v=0\r\n', NULL, NULL, ?, ?, ?, ?)""",
        (room, alice, bob, now - 10, now - 10, bob, "completed"),
    )
    db.commit()

    res = client.get(f"/api/chat/rooms/{room}/calls", headers=_headers(alice))
    assert res.status_code == 200, res.get_json()
    calls = res.get_json()["data"]["calls"]
    assert len(calls) == 1
    assert calls[0]["outcome"] == "completed"
    assert calls[0]["started_at_iso"] is not None


def test_call_end_honors_explicit_call_id_and_recovers_transient_select(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    now = int(time.time())

    c1 = _insert_call(db, room, alice, bob, "ringing", started_at=now - 30, last_seen=now - 5)
    c2 = _insert_call(db, room, alice, bob, "active", started_at=now - 10, last_seen=now)

    real_get_db = chat_routes.get_db
    state = {"failed": False}

    class FlakyCursor:
        def __init__(self, inner):
            self._inner = inner

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def cursor(self):
            return FlakySelect(self._inner.cursor())

        def execute(self, sql, *args, **kwargs):
            if not state["failed"] and "official_chat_calls" in str(sql):
                state["failed"] = True
                raise ValueError(
                    'Hrana: `api error: `status=404 Not Found, '
                    'body={"error":"stream not found: retry-select"}``'
                )
            return self._inner.execute(sql, *args, **kwargs)

    class FlakySelect:
        def __init__(self, inner):
            self._inner = inner

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def cursor(self):
            return FlakyCursor(self._inner.cursor())

        def execute(self, sql, *args, **kwargs):
            return FlakyCursor(self._inner).execute(sql, *args, **kwargs)

    monkeypatch.setattr(chat_routes, "get_db", lambda: FlakySelect(real_get_db()))

    res = client.post(
        f"/api/chat/rooms/{room}/call/end",
        headers=_headers(alice),
        json={"call_id": c1},
    )
    assert res.status_code == 200, res.get_json()
    assert state["failed"] is True

    row1 = db.execute("SELECT state FROM official_chat_calls WHERE id = ?", (c1,)).fetchone()
    row2 = db.execute("SELECT state FROM official_chat_calls WHERE id = ?", (c2,)).fetchone()
    assert row1["state"] == "ended"
    assert row2["state"] == "active"


def test_delayed_actions_address_only_the_intended_call(client, db):
    caller = _chat_user(db, "Caller")
    callee = _chat_user(db, "Callee")
    room = _direct_room(db, caller, callee)
    now = int(time.time())
    old = _insert_call(db, room, caller, callee, "ended", now - 100, now - 60)
    current = _insert_call(db, room, caller, callee, "ringing", now, now)
    headers = _headers(callee)
    route = f"/api/chat/rooms/{room}/call"

    for stale in (old, "unknown"):
        assert client.post(f"{route}/end", headers=headers, json={"call_id": stale}).status_code == 200
        assert client.post(f"{route}/answer", headers=headers, json={
            "call_id": stale, "answer_sdp": "old answer",
        }).status_code == 404
        assert client.post(f"{route}/ice-candidate", headers=headers, json={
            "call_id": stale, "candidate": "old candidate",
        }).status_code == 404

    state = client.get(f"{route}/state", headers=headers).get_json()["data"]
    assert (state["call_id"], state["state"], state["candidates"]) == (current, "ringing", [])
    assert client.get(f"{route}/state?call_id={old}", headers=headers).get_json()["data"]["state"] == "ended"
    response = client.post(f"{route}/answer", headers=headers, json={
        "call_id": str(current), "answer_sdp": "v=0\r\n",
    })
    assert response.get_json()["data"] == {"state": "active", "call_id": current}
    assert client.post(f"{route}/end", headers=headers, json={}).status_code == 200
    assert client.get(f"{route}/state?call_id={current}", headers=headers).get_json()["data"]["state"] == "ended"


@pytest.mark.parametrize("peer_action", ["answer", "decline"])
def test_hangup_uses_call_state_at_write_time(client, db, monkeypatch, peer_action):
    import chat_routes

    caller = _chat_user(db, "Caller")
    callee = _chat_user(db, "Callee")
    room = _direct_room(db, caller, callee)
    now = int(time.time())
    call_id = _insert_call(db, room, caller, callee, "ringing", now, now)
    real_get_db = chat_routes.get_db

    class InterleavedCursor:
        def __init__(self, cursor):
            self.inner = cursor

        def __getattr__(self, name):
            return getattr(self.inner, name)

        def execute(self, sql, *args):
            if "UPDATE official_chat_calls SET state = 'ended'" in sql:
                if peer_action == "answer":
                    self.inner.execute("UPDATE official_chat_calls SET state = 'active' WHERE id = ?", (call_id,))
                else:
                    self.inner.execute(
                        "UPDATE official_chat_calls SET state = 'ended', ended_by = ?, end_reason = 'declined' WHERE id = ?",
                        (callee, call_id),
                    )
            return self.inner.execute(sql, *args)

    class InterleavedConnection:
        def __init__(self):
            self.inner = real_get_db()

        def __getattr__(self, name):
            return getattr(self.inner, name)

        def cursor(self):
            return InterleavedCursor(self.inner.cursor())

    monkeypatch.setattr(chat_routes, "get_db", InterleavedConnection)
    res = client.post(f"/api/chat/rooms/{room}/call/end", headers=_headers(caller), json={"call_id": call_id})
    assert res.status_code == 200, res.get_json()
    row = db.execute("SELECT ended_by, end_reason FROM official_chat_calls WHERE id = ?", (call_id,)).fetchone()
    assert (row["ended_by"], row["end_reason"]) == (
        (caller, "completed") if peer_action == "answer" else (callee, "declined")
    )


def test_unfriend_removes_only_the_accepted_link(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    message = db.execute(
        """INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status)
           VALUES (?, ?, 'accepted')""", (alice, bob)
    )
    friendship_id = message.lastrowid
    db.execute(
        """INSERT INTO official_chat_messages
           (room_id, user_id, sender_type, sender_name, message, message_type)
           VALUES (?, ?, 'user', 'Alice', 'history remains', 'text')""", (room, alice)
    )
    db.commit()
    events = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda batch: events.extend(batch))

    response = client.delete(f"/api/chat/friends/{bob}", headers=_headers(alice))
    assert response.status_code == 200, response.get_json()
    assert response.get_json()["data"] == {"status": "removed", "friend_id": bob}
    assert db.execute("SELECT 1 FROM official_chat_friend_requests WHERE id = ?", (friendship_id,)).fetchone() is None
    assert db.execute("SELECT message FROM official_chat_messages WHERE room_id = ?", (room,)).fetchone()["message"] == "history remains"
    assert len(events) == 2
    assert [event[2]["action"] for event in events] == ["remove", "remove"]

    assert client.delete(f"/api/chat/friends/{bob}", headers=_headers(alice)).status_code == 404
    assert client.delete(f"/api/chat/friends/{alice}", headers=_headers(alice)).status_code == 400
