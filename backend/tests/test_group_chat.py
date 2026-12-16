"""Regression tests for group chat membership, creator succession, realtime typing/events, and read state."""

import datetime
import uuid


def _register(client, name, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": "GroupPass123!",
        },
    )
    assert res.status_code == 201, res.get_json()
    data = res.get_json()["data"]
    return data["chat_token"], data["user"]


def _make_friends(client, tok_a, user_a, tok_b, user_b):
    req = client.post(
        "/api/chat/friends/request",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"target_user_id": user_b["id"]},
    )
    assert req.status_code == 200, req.get_json()
    req_id = req.get_json()["data"]["request_id"]
    acc = client.post(
        "/api/chat/friends/respond",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"request_id": req_id, "action": "accept"},
    )
    assert acc.status_code == 200, acc.get_json()


def _create_group(client, tok, name, member_ids):
    res = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok}"},
        json={"name": name, "member_ids": member_ids},
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]["group"]["id"]


def test_group_membership_revocation_and_deleted_last_member_access_blocked(client, db):
    tok_a, user_a = _register(client, "Alice Admin", f"ga_{uuid.uuid4().hex[:6]}", "9871000001")
    tok_b, user_b = _register(client, "Bob Member", f"gb_{uuid.uuid4().hex[:6]}", "9871000002")
    tok_outsider, user_outsider = _register(client, "Out Sider", f"go_{uuid.uuid4().hex[:6]}", "9871000003")

    # Cannot add non-friend outsider
    non_friend_res = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": "Rejected Group", "member_ids": [user_outsider["id"]]},
    )
    assert non_friend_res.status_code == 403

    _make_friends(client, tok_a, user_a, tok_b, user_b)
    room_id = _create_group(client, tok_a, "Alpha Squad", [user_b["id"]])

    # Outsider cannot read/poll/type/send in group
    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_outsider}"}).status_code == 403
    assert client.get(f"/api/chat/rooms/{room_id}/events?timeout=1", headers={"Authorization": f"Bearer {tok_outsider}"}).status_code == 403

    # Remove Bob: Bob loses room access immediately across all endpoints
    rm_res = client.delete(
        f"/api/chat/groups/{room_id}/members/{user_b['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert rm_res.status_code == 200
    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"message": "enc:v1:00:11", "client_message_id": "kicked-msg"},
    ).status_code == 403
    assert client.get(f"/api/chat/rooms/{room_id}/events?timeout=1", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 403

    # Creator Alice (last remaining member) leaves: room retires to deleted AND Alice no longer retains access via user_id
    leave_res = client.delete(
        f"/api/chat/groups/{room_id}/members/me",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert leave_res.status_code == 200
    assert leave_res.get_json()["data"]["new_creator_id"] is None

    row = db.execute("SELECT status FROM official_chat_rooms WHERE id = ?", (room_id,)).fetchone()
    assert row["status"] == "deleted"

    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_a}"}).status_code == 404
    assert client.get(f"/api/chat/rooms/{room_id}/events?timeout=1", headers={"Authorization": f"Bearer {tok_a}"}).status_code == 404
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v1:00:22", "client_message_id": "deleted-room-msg"},
    ).status_code == 404


def test_group_creator_leave_prefers_existing_admin_over_earlier_member(client, db):
    tok_a, user_a = _register(client, "Creator Alice", f"ca_{uuid.uuid4().hex[:6]}", "9871000011")
    tok_b, user_b = _register(client, "Member Bob", f"cb_{uuid.uuid4().hex[:6]}", "9871000012")
    tok_c, user_c = _register(client, "Admin Carol", f"cc_{uuid.uuid4().hex[:6]}", "9871000013")
    _make_friends(client, tok_a, user_a, tok_b, user_b)
    _make_friends(client, tok_a, user_a, tok_c, user_c)

    # Bob added first, Carol second, then Carol is promoted to admin
    room_id = _create_group(client, tok_a, "Succession Group", [user_b["id"], user_c["id"]])
    t_bob = "2026-01-01 00:00:01"
    t_carol = "2026-01-01 00:00:02"
    db.execute(
        "UPDATE official_chat_group_members SET joined_at = ? WHERE room_id = ? AND user_id = ?",
        (t_bob, room_id, user_b["id"]),
    )
    db.execute(
        "UPDATE official_chat_group_members SET joined_at = ? WHERE room_id = ? AND user_id = ?",
        (t_carol, room_id, user_c["id"]),
    )
    db.commit()

    promo_res = client.patch(
        f"/api/chat/groups/{room_id}/members/{user_c['id']}/role",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"role": "admin"},
    )
    assert promo_res.status_code == 200

    # Regular member Bob cannot rename/promote/add
    assert client.patch(
        f"/api/chat/groups/{room_id}",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"name": "Hijack"},
    ).status_code == 403

    # Creator leaves -> promoted admin Carol inherits creator/ownership, NOT Bob
    leave_res = client.delete(
        f"/api/chat/groups/{room_id}/members/me",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert leave_res.status_code == 200
    assert leave_res.get_json()["data"]["new_creator_id"] == user_c["id"]
    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_a}"}).status_code == 403

    details = client.get(f"/api/chat/groups/{room_id}", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"]
    assert details["creator_id"] == user_c["id"]
    assert details["is_creator"] is True


def test_group_poll_events_typing_isolation_and_no_creator_presence_leak(client, db):
    tok_a, user_a = _register(client, "Creator A", f"pa_{uuid.uuid4().hex[:6]}", "9871000021")
    tok_b, user_b = _register(client, "Member B", f"pb_{uuid.uuid4().hex[:6]}", "9871000022")
    tok_c, user_c = _register(client, "Typer C", f"pc_{uuid.uuid4().hex[:6]}", "9871000023")
    _make_friends(client, tok_a, user_a, tok_b, user_b)
    _make_friends(client, tok_a, user_a, tok_c, user_c)
    room_id = _create_group(client, tok_a, "Typing Isolation", [user_b["id"], user_c["id"]])

    # Ensure creator has a public key & fresh last_seen_at
    db.execute(
        "UPDATE chat_users SET public_key = 'CREATOR_PUBKEY', last_seen_at = CURRENT_TIMESTAMP WHERE id = ?",
        (user_a["id"],),
    )
    db.commit()

    # Carol starts typing via REST fallback
    assert client.post(f"/api/chat/rooms/{room_id}/typing", headers={"Authorization": f"Bearer {tok_c}"}).status_code == 200

    # Bob ALSO has a message sent by Carol to fetch via /events -> no creator presence/pubkey leak
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_c}"},
        json={"message": "enc:v1:1234:5678", "client_message_id": "grp-ev-msg-1"},
    ).status_code == 200

    # Group creator Alice polls /events -> previously got peer_typing=False because other_id was None!
    alice_ev = client.get(
        f"/api/chat/rooms/{room_id}/events?after_message_id=0&timeout=1",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert alice_ev.status_code == 200
    alice_data = alice_ev.get_json()["data"]
    assert alice_data["peer_online"] is False
    assert alice_data["peer_last_seen"] is None
    assert alice_data["peer_typing"] is True
    assert alice_data["peer_typing_user_id"] == user_c["id"]
    assert alice_data["peer_typing_user_name"] == "Typer C"

    # Non-creator Bob polls /events -> does not leak creator's online status or creator's public_key
    bob_ev = client.get(
        f"/api/chat/rooms/{room_id}/events?after_message_id=0&timeout=1&online=0",
        headers={"Authorization": f"Bearer {tok_b}"},
    )
    assert bob_ev.status_code == 200
    bob_data = bob_ev.get_json()["data"]
    assert bob_data["peer_online"] is False
    assert bob_data["peer_last_seen"] is None
    assert bob_data["peer_typing"] is True
    assert bob_data["peer_typing_user_id"] == user_c["id"]
    assert bob_data["peer_typing_user_name"] == "Typer C"
    for msg in bob_data["messages"]:
        assert msg["contact_public_key"] is None
        assert msg["sender_public_key"] is None

    # Carol polling herself must NOT see herself typing
    carol_ev = client.get(
        f"/api/chat/rooms/{room_id}/events?after_message_id=999999&timeout=1",
        headers={"Authorization": f"Bearer {tok_c}"},
    )
    assert carol_ev.status_code == 200
    assert carol_ev.get_json()["data"]["peer_typing"] is False


def test_group_per_member_read_receipts_unreads_and_metadata_social_revision(client, db):
    tok_a, user_a = _register(client, "Sender A", f"ra_{uuid.uuid4().hex[:6]}", "9871000031")
    tok_b, user_b = _register(client, "Reader B", f"rb_{uuid.uuid4().hex[:6]}", "9871000032")
    tok_c, user_c = _register(client, "Pending C", f"rc_{uuid.uuid4().hex[:6]}", "9871000033")
    _make_friends(client, tok_a, user_a, tok_b, user_b)
    _make_friends(client, tok_a, user_a, tok_c, user_c)
    room_id = _create_group(client, tok_a, "Three Way", [user_b["id"], user_c["id"]])

    # Baseline social revisions
    carol_rev_0 = client.get("/api/chat/social/events?timeout=1", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"]["revision"]

    # Rename group -> must advance Carol's social revision immediately even without new messages
    rename_res = client.patch(
        f"/api/chat/groups/{room_id}",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": "Renamed Squad"},
    )
    assert rename_res.status_code == 200
    carol_state_1 = client.get("/api/chat/social/events?timeout=1", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"]
    assert carol_state_1["revision"] != carol_rev_0

    # Alice sends 1 group message
    sent = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v1:aa:bb", "client_message_id": "three-way-1"},
    )
    assert sent.status_code == 200
    msg_id = sent.get_json()["data"][0]["id"]

    # Bob reads the group; Carol has NOT opened yet
    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 200

    # Alice must NOT see blue "Seen" yet (neither in /messages nor in /conversations)
    alice_msgs = client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_msgs if m["id"] == msg_id)["is_read"] == 0
    alice_conv = next(c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"] if c["id"] == room_id)
    assert alice_conv["last_message_is_read"] is False

    # Carol's unread counts & social state MUST STILL reflect her unread group message despite Bob having read it
    carol_conv = next(c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"] if c["id"] == room_id)
    assert carol_conv["unread_count"] == 1
    assert carol_conv["contact_name"] == "Renamed Squad"
    carol_unread = client.get("/api/chat/unread-count", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"]
    assert carol_unread["unread_messages"] >= 1
    carol_soc = client.get("/api/chat/social/events?timeout=1", headers={"Authorization": f"Bearer {tok_c}"}).get_json()["data"]
    assert carol_soc["unread_messages"] >= 1

    # Once Carol ALSO reads the group -> Alice now sees is_read == 1 in both places
    assert client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_c}"}).status_code == 200
    alice_msgs_after = client.get(f"/api/chat/rooms/{room_id}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_msgs_after if m["id"] == msg_id)["is_read"] == 1
    alice_conv_after = next(c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"] if c["id"] == room_id)
    assert alice_conv_after["last_message_is_read"] is True


def test_group_creation_validation_and_null_status_inbox_visibility(client, db):
    tok_a, user_a = _register(client, "Creator X", f"cx_{uuid.uuid4().hex[:6]}", "9871000041")
    tok_b, user_b = _register(client, "Friend Y", f"fy_{uuid.uuid4().hex[:6]}", "9871000042")
    _make_friends(client, tok_a, user_a, tok_b, user_b)

    # Empty or <2 char group name returns explicit 400
    bad_name = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": " ", "member_ids": [user_b["id"]]},
    )
    assert bad_name.status_code == 400

    # Invalid JSON shape and ambiguous IDs must not insert a different member.
    for body in (['invalid'], {'name': 'Team', 'member_ids': [user_b['id'] + 0.5]},
                 {'name': 'Team', 'member_ids': [2**65]}, {'name': 'Team', 'member_ids': [True]}):
        assert client.post('/api/chat/groups', headers={'Authorization': f'Bearer {tok_a}'},
                           json=body).status_code == 400

    # Valid group even if creator ID appears in member_ids (stripped cleanly)
    created = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": "Weekend Plan", "member_ids": [user_a["id"], user_b["id"]]},
    )
    assert created.status_code == 201, created.get_json()
    room_id = created.get_json()["data"]["conversation"]["id"]

    # Null status stays visible in batch inbox fetch (matches single-room builder)
    db.execute("UPDATE official_chat_rooms SET status = NULL WHERE id = ?", (room_id,))
    db.commit()
    inbox = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert any(c["id"] == room_id and c["is_group"] is True for c in inbox)


def test_group_settings_description_admin_only_posting_and_member_add_control(client, db):
    tok_a, user_a = _register(client, "Owner A", f"sa_{uuid.uuid4().hex[:6]}", "9871000051")
    tok_b, user_b = _register(client, "Member B", f"sb_{uuid.uuid4().hex[:6]}", "9871000052")
    tok_c, user_c = _register(client, "Friend C", f"sc_{uuid.uuid4().hex[:6]}", "9871000053")
    tok_d, user_d = _register(client, "Friend D", f"sd_{uuid.uuid4().hex[:6]}", "9871000054")
    _make_friends(client, tok_a, user_a, tok_b, user_b)
    _make_friends(client, tok_b, user_b, tok_c, user_c)
    _make_friends(client, tok_b, user_b, tok_d, user_d)
    room_id = _create_group(client, tok_a, "Controls Group", [user_b["id"]])

    # Regular member cannot change settings
    assert client.patch(
        f"/api/chat/groups/{room_id}/settings",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"description": "hijack"},
    ).status_code == 403

    # Admin updates description and settings
    res = client.patch(
        f"/api/chat/groups/{room_id}/settings",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "description": "  Project updates only  ",
            "only_admins_post": True,
            "members_can_add": True,
        },
    )
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert data["description"] == "Project updates only"
    assert data["only_admins_post"] is True
    assert data["members_can_add"] is True

    # Member sees settings in details and conversation payload
    member_details = client.get(
        f"/api/chat/groups/{room_id}", headers={"Authorization": f"Bearer {tok_b}"}
    ).get_json()["data"]
    assert member_details["description"] == "Project updates only"
    assert member_details["only_admins_post"] is True
    assert member_details["members_can_add"] is True
    member_conv = next(
        c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
        if c["id"] == room_id
    )
    assert member_conv["description"] == "Project updates only"
    assert member_conv["only_admins_post"] is True
    assert member_conv["members_can_add"] is True

    # Admin-only posting blocks regular members but not admins
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"message": "enc:v1:aa:bb", "client_message_id": "blocked-post-1"},
    ).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v1:aa:bb", "client_message_id": "admin-post-1"},
    ).status_code == 200

    # Members can add their own accepted friends while members_can_add is on
    add_ok = client.post(
        f"/api/chat/groups/{room_id}/members",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"member_ids": [user_c["id"]]},
    )
    assert add_ok.status_code == 200, add_ok.get_json()

    # Turning members_can_add off restores admin-only member adds
    off = client.patch(
        f"/api/chat/groups/{room_id}/settings",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"members_can_add": False, "only_admins_post": False},
    )
    assert off.status_code == 200
    assert off.get_json()["data"]["members_can_add"] is False
    assert client.post(
        f"/api/chat/groups/{room_id}/members",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"member_ids": [user_d["id"]]},
    ).status_code == 403

    # Posting works again for regular members once restriction is off
    assert client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"message": "enc:v1:cc:dd", "client_message_id": "member-post-2"},
    ).status_code == 200


def test_group_tools_permissions_votes_pin_and_transfer(client, db):
    accounts = [_register(client, 'Group Test', 'gt_' + uuid.uuid4().hex[:8], f'987220000{i}') for i in range(4)]
    (ta, a), (tb, b), (tc, c), (td, d) = accounts
    for token, user in accounts[1:3]:
        _make_friends(client, ta, a, token, user)
    room = _create_group(client, ta, 'Plans', [b['id'], c['id']])
    url = f'/api/chat/groups/{room}'

    def hdr(token):
        return {'Authorization': f'Bearer {token}'}

    def change(token, action, status=200, **kw):
        response = client.post(url + '/tools', headers=hdr(token), json=dict(action=action, **kw))
        assert response.status_code == status, response.get_json()

    def details(token):
        return client.get(url, headers=hdr(token)).get_json()['data']

    change(td, 'tag', 404, tag='Outsider')
    change(tb, 'tag', 400, tag='Admin')
    change(tb, 'tag', tag='Coach')
    assert next(m for m in details(ta)['members'] if m['id'] == b['id'])['member_tag'] == 'Coach'
    change(tb, 'pin', 403, message_id=1)
    change(ta, 'pin', 404, message_id=999999)
    msg = client.post(f'/api/chat/rooms/{room}/messages', headers=hdr(ta),
                      json={'message': 'enc:v1:00:11', 'client_message_id': 'pin-test'})
    assert msg.status_code in (200, 201)
    mid = db.execute('SELECT max(id) FROM official_chat_messages WHERE room_id=?', (room,)).fetchone()[0]
    change(ta, 'pin', message_id=mid, hours=168)
    assert details(tb)['pin']['id'] == mid
    db.execute('INSERT INTO chat_message_hides (user_id, message_id) VALUES (?,?)', (b['id'], mid))
    db.commit()
    assert details(tb)['pin'] is None
    change(ta, 'unpin', 409, message_id=mid+1)
    change(ta, 'unpin', message_id=mid)
    assert details(ta)['pin'] is None

    payload = 'enc:v1:aad:' + '00'*12 + ':' + '0a'*50
    change(tb, 'poll', 400, payload='plaintext', size=2)
    change(tb, 'poll', 400, payload=payload, size=25)
    change(tb, 'poll', payload=payload, size=3)
    poll_id = details(ta)['poll']['id']
    change(ta, 'poll', 409, payload=payload, size=2)
    change(tc, 'vote', 400, poll_id=poll_id, choice=True)
    change(tc, 'vote', 400, poll_id=poll_id, choice=3)
    change(td, 'vote', 404, poll_id=poll_id, choice=1)
    change(tc, 'vote', poll_id=poll_id, choice=1)
    change(tc, 'vote', poll_id=poll_id, choice=0)
    assert details(ta)['poll']['counts'] == [1, 0, 0]
    assert details(ta)['poll']['mine'] is None
    assert details(tc)['poll']['mine'] == 0
    assert all('poll_choice' not in m for m in details(ta)['members'])
    change(tc, 'vote', poll_id=poll_id, choice=None)
    assert details(tb)['poll']['counts'] == [0, 0, 0]
    change(tc, 'close_poll', 403, poll_id=poll_id)
    change(tb, 'close_poll', poll_id=poll_id)
    change(tc, 'vote', 409, poll_id=poll_id, choice=0)
    client.patch(url+'/settings', headers=hdr(ta), json={'only_admins_post': True})
    change(tb, 'poll', 403, payload=payload, size=2)
    change(ta, 'poll', payload=payload, size=2)
    change(tb, 'vote', 409, poll_id=poll_id, choice=1)
    new_id = details(tb)['poll']['id']
    change(tc, 'vote', poll_id=new_id, choice=1)
    assert details(ta)['poll']['counts'] == [0, 1]
    assert client.delete(url+f"/members/{c['id']}", headers=hdr(ta)).status_code == 200
    assert details(ta)['poll']['counts'] == [0, 0]
    change(tc, 'vote', 404, poll_id=new_id, choice=0)
    change(ta, 'transfer', 409, user_id=b['id'])
    assert client.patch(url+f"/members/{b['id']}/role", headers=hdr(ta), json={'role':'admin'}).status_code == 200
    change(tb, 'transfer', 403, user_id=a['id'])
    change(ta, 'transfer', user_id=b['id'])
    assert details(tb)['is_creator']
    assert details(ta)['my_role'] == 'admin'
    change(ta, 'transfer', 403, user_id=b['id'])
    assert client.post('/api/chat/groups', headers=hdr(ta), json={
        'name':'Over capacity', 'member_ids':list(range(200, 250)),
    }).status_code == 400
    events = details(tb)['events']
    codes = [event['kind'] for event in events]
    assert codes == ['created', 'pin', 'unpin', 'poll', 'close_poll', 'only_admins_post_1',
                     'poll', 'member_removed', 'promoted', 'transfer']
    assert all(set(event) == {'id', 'kind', 'created_at'} for event in events)
    assert client.post(f'/api/chat/rooms/{room}/clear', headers=hdr(tb)).status_code == 200
    assert details(tb)['events'] == []
    assert details(ta)['events'] == events
    change(ta, 'close_poll', poll_id=new_id)
    assert [e['kind'] for e in details(tb)['events']] == ['close_poll']
