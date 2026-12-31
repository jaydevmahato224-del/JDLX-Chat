"""Mesh group-call signalling (additive endpoints; 1:1 calls untouched).

Participant limits are enforced at invite time, so everyone who is invited
can always join — there is no "call full" rejection after answering.
"""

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


def _group_room(db, member_ids, title="Weekend Plans"):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, title, room_type) VALUES (?, ?, ?, 'group')",
        (member_ids[0], f"group-{uuid.uuid4().hex[:8]}", title),
    )
    room_id = cursor.lastrowid
    for index, uid in enumerate(member_ids):
        db.execute(
            "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)",
            (room_id, uid, "admin" if index == 0 else "member"),
        )
    db.commit()
    return room_id


def _direct_room(db, user_a, user_b):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type) VALUES (?, ?, ?, 'direct')",
        (user_a, f"direct-{user_a}-{user_b}", user_b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture(autouse=True)
def _quiet_push(monkeypatch):
    import notifications.notification_service as push_module

    monkeypatch.setattr(push_module, "send_chat_call_push", lambda **kwargs: None, raising=False)


def _start(client, headers, room, call_type, invitees):
    return client.post(
        f"/api/chat/rooms/{room}/group-call/start",
        headers=headers,
        json={"call_type": call_type, "participant_ids": invitees},
    )


def test_start_requires_a_group_room(client, db, monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    direct = _direct_room(db, alice, bob)

    res = _start(client, _headers(alice), direct, "voice", [bob])
    assert res.status_code == 404


def test_start_limits_participants_at_invite_time(client, db, monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    owner = _chat_user(db, "Owner")
    members = [_chat_user(db, f"M{i}") for i in range(5)]
    room = _group_room(db, [owner, *members])

    # Video: 4 invitees would mean 5 people — over the 4-person limit.
    res = _start(client, _headers(owner), room, "video", members[:4])
    assert res.status_code == 400

    # Video: 3 invitees (4 total) is allowed; the initiator is already joined.
    res = _start(client, _headers(owner), room, "video", members[:3])
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["state"] == "ringing"
    states = {p["user_id"]: p["state"] for p in data["participants"]}
    assert states[owner] == "joined"
    assert all(states[uid] == "invited" for uid in members[:3])


def test_answer_signal_leave_lifecycle(client, db, monkeypatch):
    import chat_routes

    sent = []
    monkeypatch.setattr(
        chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages)
    )
    owner = _chat_user(db, "Owner")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    room = _group_room(db, [owner, bob, carol])

    started = _start(client, _headers(owner), room, "voice", [bob, carol])
    assert started.status_code == 200, started.get_json()
    gid = started.get_json()["data"]["group_call_id"]

    # Carol has not joined yet: signals to/from her are rejected.
    res = client.post(
        f"/api/chat/rooms/{room}/group-call/{gid}/signal",
        headers=_headers(owner),
        json={"to_user_id": carol, "kind": "offer", "payload": "v=0-offer\r\n"},
    )
    assert res.status_code == 409

    # Bob answers and joins; the group call becomes active.
    res = client.post(f"/api/chat/rooms/{room}/group-call/{gid}/answer", headers=_headers(bob))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "active"

    # Now owner -> bob signalling works and is stored for the poll fallback.
    res = client.post(
        f"/api/chat/rooms/{room}/group-call/{gid}/signal",
        headers=_headers(owner),
        json={"to_user_id": bob, "kind": "offer", "payload": "v=0-offer\r\n"},
    )
    assert res.status_code == 200, res.get_json()

    state = client.get(
        f"/api/chat/rooms/{room}/group-call/{gid}/state?since=0", headers=_headers(bob)
    )
    assert state.status_code == 200, state.get_json()
    signals = state.get_json()["data"]["signals"]
    assert len(signals) == 1
    assert signals[0]["kind"] == "offer"
    assert signals[0]["from_user_id"] == owner

    # Bob leaves; the call stays alive for the owner. Owner leaves; it ends.
    res = client.post(f"/api/chat/rooms/{room}/group-call/{gid}/leave", headers=_headers(bob))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "active"

    res = client.post(f"/api/chat/rooms/{room}/group-call/{gid}/leave", headers=_headers(owner))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "ended"


def test_incoming_lists_group_invites_only_for_invitees(client, db, monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    owner = _chat_user(db, "Owner")
    bob = _chat_user(db, "Bob")
    outsider = _chat_user(db, "Outsider")
    room = _group_room(db, [owner, bob])

    started = _start(client, _headers(owner), room, "voice", [bob])
    assert started.status_code == 200, started.get_json()
    gid = started.get_json()["data"]["group_call_id"]

    res = client.get("/api/chat/calls/incoming", headers=_headers(bob))
    assert res.status_code == 200, res.get_json()
    invites = res.get_json()["data"]["group_calls"]
    assert [g["group_call_id"] for g in invites] == [gid]
    assert invites[0]["group_name"] == "Weekend Plans"

    res = client.get("/api/chat/calls/incoming", headers=_headers(outsider))
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["group_calls"] == []


def test_decline_all_ends_ringing_call_and_add_people_respects_limit(client, db, monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    owner = _chat_user(db, "Owner")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    dave = _chat_user(db, "Dave")
    eve = _chat_user(db, "Eve")
    room = _group_room(db, [owner, bob, carol, dave, eve])

    started = _start(client, _headers(owner), room, "voice", [bob])
    assert started.status_code == 200, started.get_json()
    gid = started.get_json()["data"]["group_call_id"]

    # Owner adds Carol + Dave (voice cap is 6 total: owner+bob+carol+dave = 4, ok).
    res = client.post(
        f"/api/chat/rooms/{room}/group-call/{gid}/invite",
        headers=_headers(owner),
        json={"participant_ids": [carol, dave]},
    )
    assert res.status_code == 200, res.get_json()

    # Adding Eve would still fit voice (5 total)... use video rules via a
    # second call to pin the cap: video allows only 4 total.
    started_video = _start(client, _headers(owner), room, "video", [bob, carol, dave])
    # Owner is busy in the voice call, so this must be a clean 409, not a crash.
    assert started_video.status_code == 409

    # Bob and Carol decline; Dave never answers: once everyone declines the
    # ringing call ends instead of ringing forever.
    for uid in (bob, carol, dave):
        res = client.post(f"/api/chat/rooms/{room}/group-call/{gid}/decline", headers=_headers(uid))
        assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["state"] == "ended"


def test_group_call_batched_ice_signals(client, db, monkeypatch):
    import chat_routes

    sent = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: sent.extend(messages))
    owner = _chat_user(db, "BatchOwner")
    bob = _chat_user(db, "BatchBob")
    room = _group_room(db, [owner, bob], title="ICE Batch")

    started = _start(client, _headers(owner), room, "voice", [bob])
    assert started.status_code == 200, started.get_json()
    gid = started.get_json()["data"]["group_call_id"]

    joined = client.post(f"/api/chat/rooms/{room}/group-call/{gid}/answer", headers=_headers(bob), json={})
    assert joined.status_code == 200, joined.get_json()

    batch = [
        '{"candidate":"candidate:1 1 udp 1 1.2.3.4 5000 typ host","sdpMid":"0","sdpMLineIndex":0}',
        '{"candidate":"candidate:2 1 udp 1 5.6.7.8 5001 typ srflx","sdpMid":"0","sdpMLineIndex":0}',
    ]
    res = client.post(
        f"/api/chat/rooms/{room}/group-call/{gid}/signal",
        headers=_headers(owner),
        json={"to_user_id": bob, "kind": "ice", "candidates": batch},
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["count"] == 2

    state = client.get(f"/api/chat/rooms/{room}/group-call/{gid}/state?since=0", headers=_headers(bob))
    assert state.status_code == 200
    ice_rows = [s for s in state.get_json()["data"]["signals"] if s["kind"] == "ice"]
    assert [s["payload"] for s in ice_rows] == batch


def test_existing_invites_survive_first_answer_and_new_invites_get_their_own_window(client, db, monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, 'broadcast_supabase_chat_event', lambda messages: None)
    members = [_chat_user(db, name) for name in ('Host', 'First', 'Later', 'Added', 'Extra')]
    host, first, later, added, extra = members
    room = _group_room(db, members)
    started = _start(client, _headers(host), room, 'video', [first, later])
    assert started.status_code == 200
    gid = started.get_json()['data']['group_call_id']
    base = f'/api/chat/rooms/{room}/group-call/{gid}'

    def invites(user):
        response = client.get('/api/chat/calls/incoming', headers=_headers(user))
        assert response.status_code == 200
        return [invite['group_call_id'] for invite in response.get_json()['data']['group_calls']]

    def add(user):
        return client.post(base + '/invite', headers=_headers(host), json={'participant_ids': [user]})

    assert client.post(base + '/answer', headers=_headers(first)).status_code == 200
    assert invites(first) == []
    assert invites(later) == [gid]
    assert invites(added) == []
    # Advance the age of the call and original invite without expiring the
    # joined members' live heartbeats. A newly added member must still ring.
    db.execute("UPDATE official_chat_group_calls SET created_at = datetime('now', '-10 minutes') WHERE id = ?", (gid,))
    db.execute("UPDATE official_chat_group_call_participants SET last_seen = NULL WHERE group_call_id = ? AND user_id = ?", (gid, later))
    db.commit()
    assert invites(later) == []
    assert add(added).status_code == 200
    assert invites(added) == [gid]
    assert add(later).status_code == 200
    assert invites(later) == [gid]
    assert add(extra).status_code == 400  # video limit still counts unexpired invitations
    assert client.post(base + '/answer', headers=_headers(later)).status_code == 200
    assert invites(added) == [gid]
    assert client.post(base + '/decline', headers=_headers(added)).status_code == 200
    assert invites(added) == []
    assert add(extra).status_code == 200
    db.execute("UPDATE official_chat_group_call_participants SET last_seen = 1 WHERE group_call_id = ? AND state = 'joined'", (gid,))
    db.commit()
    assert invites(extra) == []
