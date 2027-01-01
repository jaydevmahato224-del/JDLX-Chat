"""Server-authoritative on-chat Ludo multiplayer tests (direct & group rooms)."""

import json
import uuid

import pytest
import chat_routes
from chat_routes import issue_chat_token


def _user(db, name):
    c = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"l{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return c.lastrowid


def _direct_room(db, a, b):
    c = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type) VALUES (?, ?, ?, 'direct')",
        (a, f"direct-{a}-{b}-{uuid.uuid4().hex[:6]}", b),
    )
    db.commit()
    return c.lastrowid


def _group_room(db, members):
    c = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, title, room_type) VALUES (?, ?, 'Ludo Gang', 'group')",
        (members[0], f"group-{uuid.uuid4().hex[:8]}"),
    )
    room_id = c.lastrowid
    for idx, uid in enumerate(members):
        role = "creator" if idx == 0 else "member"
        db.execute(
            "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)",
            (room_id, uid, role),
        )
    db.commit()
    return room_id


def _headers(uid):
    tok, _ = issue_chat_token(uid, f"{uid}@example.com", f"U{uid}", f"u{uid}", "customer")
    return {"Authorization": f"Bearer {tok}"}


@pytest.fixture(autouse=True)
def _quiet_broadcasts(monkeypatch):
    events = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: events.extend(msgs))
    monkeypatch.setattr(chat_routes, "_dispatch_chat_pushes", lambda *a, **kw: None)
    return events


def test_direct_room_ludo_lifecycle_and_turn_enforcement(client, db, monkeypatch):
    a = _user(db, "Aarav")
    b = _user(db, "Diya")
    outsider = _user(db, "Stranger")
    room = _direct_room(db, a, b)

    # Empty room returns match: None cleanly
    r0 = client.get(f"/api/chat/rooms/{room}/ludo", headers=_headers(a))
    assert r0.status_code == 200
    assert r0.get_json()["data"]["match"] is None

    # Outsider blocked
    r_out = client.get(f"/api/chat/rooms/{room}/ludo", headers=_headers(outsider))
    assert r_out.status_code == 403

    # Create 1:1 challenge — auto-seats Aarav (Red) and Diya (Yellow)
    r1 = client.post(
        f"/api/chat/rooms/{room}/ludo/create",
        headers=_headers(a),
        json={"rules": {"quickStart": True, "tripleSixForfeit": True, "turnTimerSec": 15}},
    )
    assert r1.status_code == 200
    match = r1.get_json()["data"]["match"]
    assert match["status"] == "lobby"
    assert len(match["state"]["players"]) == 2
    assert match["state"]["players"][0]["userId"] == a
    assert match["state"]["players"][1]["userId"] == b

    # Only host can start
    assert client.post(f"/api/chat/rooms/{room}/ludo/start", headers=_headers(b), json={}).status_code == 403
    rs = client.post(f"/api/chat/rooms/{room}/ludo/start", headers=_headers(a), json={})
    assert rs.status_code == 200
    assert rs.get_json()["data"]["match"]["status"] == "playing"

    # Non-active player CANNOT roll
    assert client.post(f"/api/chat/rooms/{room}/ludo/roll", headers=_headers(b), json={}).status_code == 403

    # Force dice roll = 4 via secrets.randbelow stub -> Aarav moves token 0
    monkeypatch.setattr(chat_routes._ludo.secrets, "randbelow", lambda n: 3)
    rr = client.post(f"/api/chat/rooms/{room}/ludo/roll", headers=_headers(a), json={})
    assert rr.status_code == 200
    assert rr.get_json()["data"]["dice"] == 4
    assert rr.get_json()["data"]["outcome"] == "await_move"

    # A reopened client must see the original pending roll, not roll a second die.
    restored = client.get(f"/api/chat/rooms/{room}/ludo", headers=_headers(a)).get_json()["data"]["match"]
    assert restored["state"] == rr.get_json()["data"]["match"]["state"]
    assert restored["state"]["movableTokenIndices"] == [0]
    snapshot = {"match_id": restored["match_id"], "expected_version": restored["version"]}
    assert client.post(f"/api/chat/rooms/{room}/ludo/roll", headers=_headers(a), json=snapshot).status_code == 409

    # Diya cannot move Aarav's token
    assert client.post(
        f"/api/chat/rooms/{room}/ludo/move", headers=_headers(b), json={"token_index": 0}
    ).status_code == 403

    # Aarav moves token 0 -> advances to step 4, turn passes to Diya
    rm = client.post(
        f"/api/chat/rooms/{room}/ludo/move", headers=_headers(a), json={**snapshot, "token_index": 0}
    )
    assert rm.status_code == 200
    replay = client.post(f"/api/chat/rooms/{room}/ludo/move", headers=_headers(a), json={**snapshot, "token_index": 0})
    assert replay.status_code == 409
    data = rm.get_json()["data"]
    assert data["move"]["fromStep"] == 0
    assert data["move"]["toStep"] == 4
    assert data["match"]["state"]["currentTurnIndex"] == 1
    assert data["match"]["state"]["lastMove"]["toStep"] == 4

    # Skip fails before timer expires
    assert client.post(f"/api/chat/rooms/{room}/ludo/skip", headers=_headers(a), json={}).status_code == 409

    # Valid reaction succeeds; invalid emoji rejected
    assert client.post(
        f"/api/chat/rooms/{room}/ludo/reaction", headers=_headers(b), json={"emoji": "🔥"}
    ).status_code == 200
    assert client.post(
        f"/api/chat/rooms/{room}/ludo/reaction", headers=_headers(b), json={"emoji": "INVALID"}
    ).status_code == 400

    # Non-host cannot overwrite an active match via /create OR end it; host can end it
    assert client.post(f"/api/chat/rooms/{room}/ludo/create", headers=_headers(b), json={}).status_code == 409
    assert client.post(f"/api/chat/rooms/{room}/ludo/end", headers=_headers(b), json={}).status_code == 403
    assert client.post(f"/api/chat/rooms/{room}/ludo/end", headers=_headers(a), json={}).status_code == 200
    assert client.get(f"/api/chat/rooms/{room}/ludo", headers=_headers(a)).get_json()["data"]["match"] is None


def test_group_ludo_join_bot_step_and_blocked_direct_room(client, db):
    u1, u2, u3 = _user(db, "One"), _user(db, "Two"), _user(db, "Three")
    groom = _group_room(db, [u1, u2, u3])

    rc = client.post(f"/api/chat/rooms/{groom}/ludo/create", headers=_headers(u1), json={})
    assert rc.status_code == 200
    assert len(rc.get_json()["data"]["match"]["state"]["players"]) == 1

    # Cannot start with 1 player
    assert client.post(f"/api/chat/rooms/{groom}/ludo/start", headers=_headers(u1), json={}).status_code == 409

    # Join second human & add a bot seat
    rj = client.post(f"/api/chat/rooms/{groom}/ludo/join", headers=_headers(u2), json={})
    assert rj.status_code == 200
    rb = client.post(f"/api/chat/rooms/{groom}/ludo/bot", headers=_headers(u1), json={"action": "add"})
    assert rb.status_code == 200
    assert len(rb.get_json()["data"]["match"]["state"]["players"]) == 3

    rs = client.post(f"/api/chat/rooms/{groom}/ludo/start", headers=_headers(u1), json={"rules": {"quickStart": True}})
    assert rs.status_code == 200

    # Direct room with block rejects Ludo creation
    droom = _direct_room(db, u1, u3)
    db.execute("INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)", (u1, u3))
    db.commit()
    assert client.post(f"/api/chat/rooms/{droom}/ludo/create", headers=_headers(u1), json={}).status_code == 403


def test_bot_practice_mode_and_optimistic_version_guard(client, db):
    u = _user(db, "Solo")
    v = _user(db, "Peer")
    droom = _direct_room(db, u, v)

    rc = client.post(
        f"/api/chat/rooms/{droom}/ludo/create",
        headers=_headers(u),
        json={"with_bot": True, "rules": {"quickStart": True}},
    )
    assert rc.status_code == 200
    assert rc.get_json()["data"]["match"]["state"]["players"][1]["isBot"] is True
    rs = client.post(f"/api/chat/rooms/{droom}/ludo/start", headers=_headers(u), json={})
    assert rs.status_code == 200
    ver = rs.get_json()["data"]["match"]["version"]

    # Calling bot-step when it's human's turn returns 409
    assert client.post(
        f"/api/chat/rooms/{droom}/ludo/bot-step", headers=_headers(u), json={"expected_version": ver}
    ).status_code == 409


def test_direct_room_strictly_1v1_and_group_room_supports_6_players_hex6(client, db, monkeypatch):
    users = [_user(db, f"P{i}") for i in range(7)]
    droom = _direct_room(db, users[0], users[1])

    # 1:1 DM enforces maxPlayers = 2 (no 3rd player or extra bot allowed)
    rc_dm = client.post(f"/api/chat/rooms/{droom}/ludo/create", headers=_headers(users[0]), json={})
    assert rc_dm.status_code == 200
    dm_state = rc_dm.get_json()["data"]["match"]["state"]
    assert dm_state["maxPlayers"] == 2
    assert dm_state["boardMode"] == "classic4"
    assert len(dm_state["players"]) == 2
    assert client.post(f"/api/chat/rooms/{droom}/ludo/bot", headers=_headers(users[0]), json={"action": "add"}).status_code == 409

    # Group room supports up to 6 players and automatically switches to hex6 board at 5-6 players
    groom = _group_room(db, users)
    rc_grp = client.post(f"/api/chat/rooms/{groom}/ludo/create", headers=_headers(users[0]), json={})
    assert rc_grp.status_code == 200
    assert rc_grp.get_json()["data"]["match"]["state"]["maxPlayers"] == 6

    for idx in range(1, 5):
        rj = client.post(f"/api/chat/rooms/{groom}/ludo/join", headers=_headers(users[idx]), json={})
        assert rj.status_code == 200
    assert rj.get_json()["data"]["match"]["state"]["boardMode"] == "hex6"

    # 6th seat filled via bot; 7th player rejected (6/6 full)
    rb = client.post(f"/api/chat/rooms/{groom}/ludo/bot", headers=_headers(users[0]), json={"action": "add"})
    assert rb.status_code == 200
    six_state = rb.get_json()["data"]["match"]["state"]
    assert len(six_state["players"]) == 6
    assert [p["color"] for p in six_state["players"]] == ["red", "green", "yellow", "blue", "purple", "orange"]
    assert client.post(f"/api/chat/rooms/{groom}/ludo/join", headers=_headers(users[6]), json={}).status_code == 409

    # Start and roll/move on hex6 board cleanly
    rs = client.post(f"/api/chat/rooms/{groom}/ludo/start", headers=_headers(users[0]), json={"rules": {"quickStart": True}})
    assert rs.status_code == 200
    assert rs.get_json()["data"]["match"]["state"]["boardMode"] == "hex6"
    monkeypatch.setattr(chat_routes._ludo.secrets, "randbelow", lambda n: 2)  # roll 3
    rr = client.post(f"/api/chat/rooms/{groom}/ludo/roll", headers=_headers(users[0]), json={})
    assert rr.status_code == 200
    rm = client.post(f"/api/chat/rooms/{groom}/ludo/move", headers=_headers(users[0]), json={"token_index": 0})
    assert rm.status_code == 200
    assert rm.get_json()["data"]["move"]["toStep"] == 3


def test_late_commands_cannot_change_a_new_match_or_expired_turn(client, db):
    a, b = _user(db, "One"), _user(db, "Two")
    room = _direct_room(db, a, b)
    url = f"/api/chat/rooms/{room}/ludo"
    headers = _headers(a)

    def post(action, **payload):
        return client.post(f"{url}/{action}", headers=headers, json=payload)

    first = post('create', match_id=None).get_json()['data']['match']
    assert post('create', match_id=None).status_code == 409
    assert post('end', match_id=first['match_id']).status_code == 200
    second = post('create', match_id=None, rules={"turnTimerSec": 15}).get_json()['data']['match']
    assert first['version'] == second['version']
    for action in ('create', 'bot', 'join', 'start', 'end', 'skip', 'bot-step'):
        assert post(action, match_id=first['match_id']).status_code == 409
    assert post('start', match_id=second['match_id']).status_code == 200
    assert post('roll', expected_version=1).status_code == 409

    # A delayed timer tick must not overwrite a move already saved by a peer.
    row = db.execute("SELECT * FROM official_chat_ludo_matches WHERE room_id = ?", (room,)).fetchone()
    state = json.loads(row['state_json'])
    assert state['rules']['turnTimerSec'] == 15
    state['turnStartedAt'] = 1
    db.execute("UPDATE official_chat_ludo_matches SET state_json = ?, version = 3 WHERE room_id = ?",
               (json.dumps(state), room))
    db.commit()
    fresh, _, changed = chat_routes._ludo_maybe_auto_skip(db.cursor(), row, state, 50)
    assert not changed and fresh['version'] == 3
    db.rollback()
    assert post('roll', expected_version=3).status_code == 409
    after = client.get(url, headers=headers).get_json()['data']['match']
    assert after['version'] == 4 and after['state']['currentTurnIndex'] == 1
