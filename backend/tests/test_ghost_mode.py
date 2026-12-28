"""Tests for #7 Ghost Mode (presence, last seen, read receipts, typing, reciprocity, sync)."""

import uuid


def _register_chat_user(client, suffix, phone):
    res = client.post(
        "/api/chat/auth/login-mobile",
        json={
            "phone": phone,
            "full_name": f"Ghost {suffix}",
            "username": f"ghost_{suffix}_{uuid.uuid4().hex[:6]}",
            "password": "TestPassword!2026",
        },
    )
    assert res.status_code == 200
    data = res.get_json()["data"]
    return data["chat_token"], data["user"]


def _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b):
    req_res = client.post(
        "/api/chat/friends/request",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"target_user_id": user_b["id"]},
    )
    assert req_res.status_code == 200
    req_id = req_res.get_json()["data"]["request_id"]

    acc_res = client.post(
        "/api/chat/friends/respond",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"request_id": req_id, "action": "accept"},
    )
    assert acc_res.status_code == 200

    room_res = client.post(
        f"/api/chat/direct-chat/{user_b['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert room_res.status_code == 200
    return room_res.get_json()["data"]["room"]["id"]


def test_typing_stop_only_clears_callers_room_and_ghost_mode_is_reciprocal(client, db):
    token_a, a = _register_chat_user(client, 'ta', '9833330041')
    token_b, b = _register_chat_user(client, 'tb', '9833330042')
    room = _make_friends_and_dm(client, token_a, a, token_b, b)
    path = f"/api/chat/rooms/{room}"
    alice = {"Authorization": f"Bearer {token_a}"}
    bob = {"Authorization": f"Bearer {token_b}"}

    def poll(headers):
        return client.get(path + "/events?timeout=1&online=0", headers=headers).get_json()["data"]

    for headers in (alice, bob):
        assert client.post(path + "/typing", headers=headers).status_code == 200
    assert poll(alice)["peer_typing_user_id"] == b["id"]
    for _ in range(2):
        assert client.delete(path + "/typing", headers=bob).status_code == 200
    assert poll(alice)["peer_typing"] is False
    assert poll(bob)["peer_typing_user_id"] == a["id"]
    assert client.put("/api/chat/ghost-mode", headers=bob,
                      json={"hide_typing_indicator": True}).status_code == 200
    hidden = poll(bob)
    assert hidden["peer_typing"] is False
    assert hidden["peer_typing_user_id"] is None
    assert hidden["peer_typing_user_name"] is None


def test_poll_uses_current_typing_state_after_waiting(client, db, monkeypatch):
    import chat_routes

    token_a, a = _register_chat_user(client, 'wa', '9833330051')
    token_b, b = _register_chat_user(client, 'wb', '9833330052')
    room = _make_friends_and_dm(client, token_a, a, token_b, b)
    path = f"/api/chat/rooms/{room}"
    assert client.post(path + "/typing", headers={"Authorization": f"Bearer {token_b}"}).status_code == 200
    monkeypatch.setattr(chat_routes, "_is_single_worker_mode", lambda: True)

    def expire_while_waiting(*args):
        db.execute("UPDATE chat_typing SET updated_at = updated_at - 10")
        db.commit()
        return False

    monkeypatch.setattr(chat_routes._ROOM_EVENT_HUB, "wait", expire_while_waiting)
    event = client.get(path + "/events?after_message_id=999999&timeout=1",
                       headers={"Authorization": f"Bearer {token_a}"}).get_json()["data"]
    assert event["peer_typing"] is False


def test_ghost_mode_feature_flag_limits_and_persistence_across_relogin(client, db):
    import database

    assert database.chat_schema_is_current() is True

    flags_res = client.get("/api/chat/features")
    assert flags_res.status_code == 200
    assert flags_res.get_json()["data"]["flags"]["ghost_mode"] is True

    tok_1, user_1 = _register_chat_user(client, "gp", "9833330001")

    get_init = client.get("/api/chat/ghost-mode", headers={"Authorization": f"Bearer {tok_1}"})
    assert get_init.status_code == 200
    init_data = get_init.get_json()["data"]
    assert init_data["settings"]["hide_online_status"] is False
    assert init_data["settings"]["hide_last_seen"] is False
    assert init_data["settings"]["hide_read_receipts"] is False
    assert init_data["settings"]["hide_typing_indicator"] is False
    assert "screenshots" in init_data["limits_disclosure"].lower()
    assert "hide_read_receipts" in init_data["reciprocity_rules"]

    # Update settings and simulate logout + fresh login ("reinstall / new device")
    upd = client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_1}", "X-JDLX-Platform": "apk"},
        json={
            "hide_online_status": True,
            "hide_last_seen": True,
            "hide_read_receipts": True,
            "hide_typing_indicator": False,
        },
    )
    assert upd.status_code == 200
    assert client.post(
        "/api/chat/auth/logout",
        headers={"Authorization": f"Bearer {tok_1}"},
    ).status_code == 200

    relogin = client.post(
        "/api/chat/auth/login",
        json={"identifier": user_1["username"], "password": "TestPassword!2026"},
    )
    assert relogin.status_code == 200
    tok_2 = relogin.get_json()["data"]["chat_token"]
    get_after = client.get("/api/chat/ghost-mode", headers={"Authorization": f"Bearer {tok_2}"})
    assert get_after.status_code == 200
    after_s = get_after.get_json()["data"]["settings"]
    assert after_s["hide_online_status"] is True
    assert after_s["hide_last_seen"] is True
    assert after_s["hide_read_receipts"] is True
    assert after_s["hide_typing_indicator"] is False
    friends = client.get("/api/chat/friends", headers={"Authorization": f"Bearer {tok_2}"}).get_json()["data"]
    assert friends["my_ghost_settings"] == after_s

    # Disabling feature flag gates endpoints with 403 cleanly
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'ghost_mode'")
    db.commit()
    assert client.get("/api/chat/ghost-mode", headers={"Authorization": f"Bearer {tok_2}"}).status_code == 403


def test_ghost_online_and_last_seen_independence_and_reciprocity(client, db):
    tok_a, user_a = _register_chat_user(client, "ga", "9833330011")
    tok_b, user_b = _register_chat_user(client, "gb", "9833330012")
    room_id = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    # Mark both recently active
    db.execute("UPDATE chat_users SET last_seen_at = CURRENT_TIMESTAMP WHERE id IN (?, ?)", (user_a["id"], user_b["id"]))
    db.commit()

    # Baseline: both see each other online + last_seen
    bob_convs = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
    assert bob_convs[0]["contact_online"] is True
    assert bob_convs[0]["contact_last_seen"] is not None

    # Alice hides ONLY Online status (keeps Last Seen enabled)
    client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"hide_online_status": True, "hide_last_seen": False},
    )

    bob_convs_1 = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
    assert bob_convs_1[0]["contact_online"] is False
    assert bob_convs_1[0]["contact_last_seen"] is not None

    # Reciprocal: Alice also does not see Bob online across /conversations, /friends, /events, and search
    alice_convs_1 = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert alice_convs_1[0]["contact_online"] is False

    alice_friends = client.get("/api/chat/friends", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]["friends"]
    assert alice_friends[0]["is_online"] == 0

    alice_events = client.get(
        f"/api/chat/rooms/{room_id}/events?after_message_id=0&timeout=1",
        headers={"Authorization": f"Bearer {tok_a}"},
    ).get_json()["data"]
    assert alice_events["peer_online"] is False

    search_res = client.get(
        f"/api/chat/users/search?q={user_a['username']}",
        headers={"Authorization": f"Bearer {tok_b}"},
    ).get_json()["data"]
    assert search_res[0]["is_online"] is False

    # Now Alice restores Online status, hides ONLY Last Seen
    client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"hide_online_status": False, "hide_last_seen": True},
    )
    bob_convs_2 = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
    assert bob_convs_2[0]["contact_online"] is True
    assert bob_convs_2[0]["contact_last_seen"] is None
    alice_convs_2 = client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert alice_convs_2[0]["contact_online"] is True
    assert alice_convs_2[0]["contact_last_seen"] is None


def test_ghost_read_receipts_typing_and_group_unread_preservation(client, db):
    tok_a, user_a = _register_chat_user(client, "ra", "9833330021")
    tok_b, user_b = _register_chat_user(client, "rb", "9833330022")
    dm_room = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    grp_res = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": "Ghost Group", "member_ids": [user_b["id"]]},
    )
    assert grp_res.status_code == 201
    grp_room = grp_res.get_json()["data"]["conversation"]["id"]

    # Bob enables hide_read_receipts + hide_typing_indicator
    assert client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"hide_read_receipts": True, "hide_typing_indicator": True},
    ).status_code == 200

    # Typing is suppressed for Bob
    client.post(f"/api/chat/rooms/{dm_room}/typing", headers={"Authorization": f"Bearer {tok_b}"})
    assert db.execute("SELECT COUNT(*) FROM chat_typing WHERE user_id = ?", (user_b["id"],)).fetchone()[0] == 0

    # Alice sends DM msg 1 + Group msg 1
    dm_1 = client.post(
        f"/api/chat/rooms/{dm_room}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v2:11:22", "client_message_id": "g-dm-1"},
    ).get_json()["data"][0]["id"]
    grp_1 = client.post(
        f"/api/chat/rooms/{grp_room}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v1:33:44", "client_message_id": "g-grp-1"},
    ).get_json()["data"][0]["id"]

    # Before Bob reads, Bob has 1 unread in DM and 1 unread in group
    bob_inbox_before = {
        c["id"]: c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
    }
    assert bob_inbox_before[dm_room]["unread_count"] == 1
    assert bob_inbox_before[grp_room]["unread_count"] == 1

    # Bob opens DM & Group -> unread clears cleanly for Bob, WITHOUT leaking Seen to Alice
    assert client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 200
    assert client.get(f"/api/chat/rooms/{grp_room}/messages", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 200

    bob_inbox_after = {
        c["id"]: c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_b}"}).get_json()["data"]
    }
    assert bob_inbox_after[dm_room]["unread_count"] == 0
    assert bob_inbox_after[grp_room]["unread_count"] == 0

    alice_dm_msgs = client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_dm_msgs if m["id"] == dm_1)["is_read"] == 0
    alice_inbox = {
        c["id"]: c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    }
    assert alice_inbox[dm_room]["last_message_is_read"] is False
    assert alice_inbox[grp_room]["last_message_is_read"] is False

    # Turning Ghost Mode OFF later must NOT retroactively reveal dm_1 / grp_1
    assert client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"hide_read_receipts": False},
    ).status_code == 200
    alice_dm_after_off = client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_dm_after_off if m["id"] == dm_1)["is_read"] == 0

    # New message sent after Ghost OFF gets normal Seen receipt
    dm_2 = client.post(
        f"/api/chat/rooms/{dm_room}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "enc:v2:55:66", "client_message_id": "g-dm-2"},
    ).get_json()["data"][0]["id"]
    assert client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_b}"}).status_code == 200
    alice_dm_2 = client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_dm_2 if m["id"] == dm_2)["is_read"] == 1

    # Reciprocal check: if Alice turns ON hide_read_receipts, Alice cannot see Seen ticks even on dm_2
    assert client.put(
        "/api/chat/ghost-mode",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"hide_read_receipts": True},
    ).status_code == 200
    alice_dm_recip = client.get(f"/api/chat/rooms/{dm_room}/messages", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert next(m for m in alice_dm_recip if m["id"] == dm_2)["is_read"] == 0
    alice_inbox_recip = {
        c["id"]: c for c in client.get("/api/chat/conversations", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    }
    assert alice_inbox_recip[dm_room]["last_message_is_read"] is False
