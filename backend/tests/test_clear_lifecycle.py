"""Regression tests for chat data add/clear/delete/calls/unread lifecycle."""

import time
import uuid


def _register(client, name, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": "LifecyclePass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def _befriend_and_room(client, user_a, user_b):
    auth_a = {"Authorization": f"Bearer {user_a['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {user_b['chat_token']}"}
    req = client.post(
        "/api/chat/friends/request",
        headers=auth_a,
        json={"target_user_id": user_b["user"]["id"]},
    )
    assert req.status_code == 200
    req_id = req.get_json()["data"]["request_id"]
    acc = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req_id, "action": "accept"},
    )
    assert acc.status_code == 200
    return acc.get_json()["data"]["room_id"]


def test_single_vs_dual_side_clear_purges_db_and_keeps_watermark_monotonic(client, db):
    alice = _register(client, "Life Alice", f"life_a_{uuid.uuid4().hex[:6]}", "9866000101")
    bob = _register(client, "Life Bob", f"life_b_{uuid.uuid4().hex[:6]}", "9866000102")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    room_id = _befriend_and_room(client, alice, bob)

    # Plant an image blob in uploaded_media referenced by message 1
    fname = f"chat_{uuid.uuid4().hex[:8]}_photo.png"
    db.execute("INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, 'image/png', ?)", (fname, b"\x89PNG\r\n\x1a\n"))
    db.commit()

    m1 = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "img caption", "media_url": f"/static/uploads/{fname}"},
    ).get_json()["data"][0]
    m2 = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "second msg"},
    ).get_json()["data"][0]

    # Single-side clear (Bob): Bob gets cleared header/state, Alice's copy & DB rows stay intact
    c_bob = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b)
    assert c_bob.status_code == 200
    assert c_bob.get_json()["data"]["purged_messages"] == 0

    bob_msgs_res = client.get(f"/api/chat/rooms/{room_id}/messages", headers=auth_b)
    assert bob_msgs_res.status_code == 200
    assert bob_msgs_res.get_json()["data"] == []
    assert int(bob_msgs_res.headers["X-Chat-Cleared-Upto"]) == m2["id"]

    bob_convs = client.get("/api/chat/conversations", headers=auth_b).get_json()["data"]
    assert bob_convs[0]["cleared_upto_id"] == m2["id"]
    assert bob_convs[0]["last_message"] == ""

    open_dm_bob = client.post(f"/api/chat/direct-chat/{alice['user']['id']}", headers=auth_b).get_json()["data"]["conversation"]
    assert open_dm_bob["last_message"] == ""
    assert open_dm_bob["cleared_upto_id"] == m2["id"]

    assert db.execute("SELECT COUNT(*) FROM official_chat_messages WHERE room_id = ?", (room_id,)).fetchone()[0] == 2
    assert db.execute("SELECT 1 FROM uploaded_media WHERE filename = ?", (fname,)).fetchone() is not None

    # Both sides now cleared (Alice clears too) -> physical DB rows & orphaned upload purge!
    c_alice = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_a)
    assert c_alice.status_code == 200
    assert c_alice.get_json()["data"]["purged_messages"] == 2
    assert db.execute("SELECT COUNT(*) FROM official_chat_messages WHERE room_id = ?", (room_id,)).fetchone()[0] == 0
    assert db.execute("SELECT 1 FROM uploaded_media WHERE filename = ?", (fname,)).fetchone() is None

    # Repeating clear when message table is empty keeps watermark monotonic (never resets to 0)
    c_bob_again = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b)
    assert c_bob_again.status_code == 200
    assert c_bob_again.get_json()["data"]["cleared_upto_id"] == m2["id"]


def test_dm_unread_count_excludes_delete_for_me_and_global_call_history_respects_clear(client, db):
    alice = _register(client, "Call Alice", f"call_a_{uuid.uuid4().hex[:6]}", "9866000201")
    bob = _register(client, "Call Bob", f"call_b_{uuid.uuid4().hex[:6]}", "9866000202")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    room_id = _befriend_and_room(client, alice, bob)

    m1 = client.post(f"/api/chat/rooms/{room_id}/messages", headers=auth_a, json={"message": "one"}).get_json()["data"][0]
    client.post(f"/api/chat/rooms/{room_id}/messages", headers=auth_a, json={"message": "two"})

    # Delete-for-me on m1 reduces DM unread_count from 2 to 1 in /conversations
    assert client.delete(f"/api/chat/messages/{m1['id']}?scope=me", headers=auth_b).status_code == 200
    bob_convs = client.get("/api/chat/conversations", headers=auth_b).get_json()["data"]
    assert bob_convs[0]["unread_count"] == 1

    # Insert 2 completed calls in the room
    now = int(time.time())
    for offset in (120, 60):
        db.execute(
            """INSERT INTO official_chat_calls
               (room_id, caller_id, callee_id, call_type, state, offer_sdp, answer_sdp,
                started_at, answered_at, ended_at, last_seen, end_reason)
               VALUES (?, ?, ?, 'voice', 'ended', 'v=0', 'v=0', ?, ?, ?, ?, 'completed')""",
            (room_id, alice["user"]["id"], bob["user"]["id"], now - offset, now - offset + 5, now - offset + 25, now - offset + 25),
        )
    db.commit()

    assert len(client.get("/api/chat/calls/history", headers=auth_a).get_json()["data"]["calls"]) == 2
    assert len(client.get("/api/chat/calls/history", headers=auth_b).get_json()["data"]["calls"]) == 2

    # Alice clears room -> global /calls/history empties for Alice only; Bob retains both calls
    assert client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_a).status_code == 200
    assert client.get("/api/chat/calls/history", headers=auth_a).get_json()["data"]["calls"] == []
    assert len(client.get("/api/chat/calls/history", headers=auth_b).get_json()["data"]["calls"]) == 2

    # Bob also clears -> both sides cleared so official_chat_calls rows purge from DB
    assert client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b).status_code == 200
    assert db.execute("SELECT COUNT(*) FROM official_chat_calls WHERE room_id = ?", (room_id,)).fetchone()[0] == 0


def test_clear_respects_ghost_receipts_removes_room_notifs_and_supports_optional_memories_delete(client, db):
    alice = _register(client, "Mem Alice", f"mem_a_{uuid.uuid4().hex[:6]}", "9866000301")
    bob = _register(client, "Mem Bob", f"mem_b_{uuid.uuid4().hex[:6]}", "9866000302")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    room_id = _befriend_and_room(client, alice, bob)

    # Bob enables Ghost Mode hide_read_receipts
    assert client.put(
        "/api/chat/ghost-mode",
        headers=auth_b,
        json={"hide_read_receipts": True},
    ).status_code == 200

    msg = client.post(f"/api/chat/rooms/{room_id}/messages", headers=auth_a, json={"message": "remember this"}).get_json()["data"][0]

    # Seed one room notification + one saved memory + one Team Update notification
    team_id = db.execute("SELECT id FROM chat_users WHERE username = 'jdlx_team' AND role = 'team_system'").fetchone()[0]
    db.execute(
        "INSERT INTO official_chat_notifications (user_id, room_id, title, message, is_read) VALUES (?, ?, 'New message', 'remember this', 0)",
        (bob["user"]["id"], room_id),
    )
    db.execute(
        "INSERT INTO official_chat_notifications (user_id, room_id, sender_id, broadcast_type, title, message, is_read) VALUES (?, NULL, ?, 'broadcast', 'Release Notes', 'New version out', 0)",
        (bob["user"]["id"], team_id),
    )
    db.execute(
        """INSERT INTO chat_memories (user_id, room_id, source_message_id, label, encrypted_snapshot, event_date)
           VALUES (?, ?, ?, 'moment', 'enc-snap', '2026-12-07')""",
        (bob["user"]["id"], room_id, msg["id"]),
    )
    db.commit()

    # Clear without clear_memories preserves memory, deletes room notif (keeps team update), sets receipt_hidden = 1
    res1 = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b)
    assert res1.status_code == 200
    assert res1.get_json()["data"]["deleted_memories"] == 0

    msg_row = db.execute("SELECT is_read, receipt_hidden FROM official_chat_messages WHERE id = ?", (msg["id"],)).fetchone()
    assert msg_row["is_read"] == 1
    assert msg_row["receipt_hidden"] == 1
    assert db.execute("SELECT COUNT(*) FROM official_chat_notifications WHERE user_id = ? AND room_id = ?", (bob["user"]["id"], room_id)).fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM official_chat_notifications WHERE user_id = ? AND broadcast_type = 'broadcast'", (bob["user"]["id"],)).fetchone()[0] == 1
    assert db.execute("SELECT COUNT(*) FROM chat_memories WHERE user_id = ? AND room_id = ?", (bob["user"]["id"], room_id)).fetchone()[0] == 1

    # Clear with clear_memories=true removes room memories cleanly
    res2 = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b, json={"clear_memories": True})
    assert res2.status_code == 200
    assert res2.get_json()["data"]["deleted_memories"] == 1
    assert db.execute("SELECT COUNT(*) FROM chat_memories WHERE user_id = ? AND room_id = ?", (bob["user"]["id"], room_id)).fetchone()[0] == 0


def _room_ids(convs, room_id):
    return [c["id"] for c in convs if c["id"] == room_id]


def test_delete_from_list_hides_room_for_deleter_only_until_new_message(client, db):
    """Reported bug: Delete Chat survived only as a device-local tombstone,
    so logout+login (fresh GET /conversations) resurrected the chat. The
    server-side tombstone must keep it out for the deleter only, and a newer
    message must resurrect it (WhatsApp-style), after which a plain clear
    again leaves the emptied room listed."""
    alice = _register(client, "Del Alice", f"del_a_{uuid.uuid4().hex[:6]}", "9866000401")
    bob = _register(client, "Del Bob", f"del_b_{uuid.uuid4().hex[:6]}", "9866000402")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    room_id = _befriend_and_room(client, alice, bob)

    client.post(f"/api/chat/rooms/{room_id}/messages", headers=auth_a, json={"message": "hello bob"})

    deleted = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b, json={"delete_from_list": True})
    assert deleted.status_code == 200, deleted.get_json()
    assert deleted.get_json()["data"]["deleted_from_list"] is True
    assert deleted.get_json()["data"]["deleted_at"]

    # Bob (deleter): room gone from a fresh inbox fetch (the re-login path).
    bob_convs = client.get("/api/chat/conversations", headers=auth_b).get_json()["data"]
    assert _room_ids(bob_convs, room_id) == []
    # Alice (peer): completely unaffected.
    alice_convs = client.get("/api/chat/conversations", headers=auth_a).get_json()["data"]
    assert _room_ids(alice_convs, room_id) == [room_id]
    assert alice_convs[0]["last_message"] == "hello bob"

    # A newer message resurrects the room for Bob and drops the marker.
    client.post(f"/api/chat/rooms/{room_id}/messages", headers=auth_a, json={"message": "back again"})
    bob_convs = client.get("/api/chat/conversations", headers=auth_b).get_json()["data"]
    assert _room_ids(bob_convs, room_id) == [room_id]
    assert bob_convs[0]["last_message"] == "back again"
    assert db.execute(
        "SELECT deleted_at FROM official_chat_room_clears WHERE room_id = ? AND user_id = ?",
        (room_id, bob["user"]["id"]),
    ).fetchone()["deleted_at"] is None

    # Plain clear afterwards keeps the existing semantics: room stays listed, empty.
    plain = client.post(f"/api/chat/rooms/{room_id}/clear", headers=auth_b)
    assert plain.status_code == 200
    assert plain.get_json()["data"]["deleted_from_list"] is False
    bob_convs = client.get("/api/chat/conversations", headers=auth_b).get_json()["data"]
    assert _room_ids(bob_convs, room_id) == [room_id]
    assert bob_convs[0]["last_message"] == ""


def test_friend_request_retry_cannot_reverse_a_decision_or_notify_twice(client, db):
    alice = _register(client, "Retry Alice", "retry_alice", "9866000511")
    bob = _register(client, "Retry Bob", "retry_bob", "9866000512")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}

    def request_friend():
        result = client.post("/api/chat/friends/request", headers=auth_a,
                             json={"target_user_id": bob["user"]["id"]})
        return result.get_json()["data"]["request_id"]

    def respond(request_id, action):
        return client.post("/api/chat/friends/respond", headers=auth_b,
                           json={"request_id": request_id, "action": action})

    declined = request_friend()
    assert respond(declined, "decline").status_code == 200
    for headers, peer in [(auth_a, bob), (auth_b, alice)]:
        found = client.get("/api/chat/users/search", headers=headers,
                           query_string={"q": peer["user"]["username"]}).json["data"][0]
        assert found["friend_status"] == "none"
        assert found["friend_request_id"] is None
    assert respond(declined, "decline").status_code == 200
    assert respond(declined, "accept").status_code == 409
    assert not client.get("/api/chat/friends", headers=auth_a).json["data"]["friends"]

    accepted = request_friend()
    room_id = respond(accepted, "accept").json["data"]["room_id"]
    assert respond(accepted, "accept").json["data"]["room_id"] == room_id
    assert respond(accepted, "decline").status_code == 409
    friends = client.get("/api/chat/friends", headers=auth_a).json["data"]["friends"]
    assert [f["friend_id"] for f in friends] == [bob["user"]["id"]]
    assert db.execute(
        "SELECT COUNT(*) FROM official_chat_notifications WHERE user_id = ? AND room_id = ?",
        (alice["user"]["id"], room_id),
    ).fetchone()[0] == 1


def test_unfriend_empty_room_disappears_but_room_with_history_stays(client, db):
    """Unfriend deletes only the friendship row (history stays available),
    but a never-messaged/cleared-empty DM room of an ex-friend must not keep
    showing as an empty inbox row; re-accepting the friendship restores it."""
    alice = _register(client, "Unf Alice", f"unf_a_{uuid.uuid4().hex[:6]}", "9866000501")
    bob = _register(client, "Unf Bob", f"unf_b_{uuid.uuid4().hex[:6]}", "9866000502")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    room_id = _befriend_and_room(client, alice, bob)

    # Empty room shows while friends (accept creates the room up-front).
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_a).get_json()["data"], room_id) == [room_id]

    assert client.delete(f"/api/chat/friends/{bob['user']['id']}", headers=auth_a).status_code == 200
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_a).get_json()["data"], room_id) == []
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_b).get_json()["data"], room_id) == []

    # Re-connecting restores the empty room in the inbox.
    req = client.post(
        "/api/chat/friends/request", headers=auth_a, json={"target_user_id": bob["user"]["id"]}
    )
    assert req.status_code == 200
    req_id = req.get_json()["data"]["request_id"]
    acc = client.post("/api/chat/friends/respond", headers=auth_b, json={"request_id": req_id, "action": "accept"})
    assert acc.status_code == 200
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_a).get_json()["data"], room_id) == [room_id]

    # A room WITH visible history stays listed after unfriend ...
    carol = _register(client, "Unf Carol", f"unf_c_{uuid.uuid4().hex[:6]}", "9866000503")
    dave = _register(client, "Unf Dave", f"unf_d_{uuid.uuid4().hex[:6]}", "9866000504")
    auth_c = {"Authorization": f"Bearer {carol['chat_token']}"}
    auth_d = {"Authorization": f"Bearer {dave['chat_token']}"}
    room2 = _befriend_and_room(client, carol, dave)
    client.post(f"/api/chat/rooms/{room2}/messages", headers=auth_c, json={"message": "history stays"})
    assert client.delete(f"/api/chat/friends/{carol['user']['id']}", headers=auth_d).status_code == 200
    dave_convs = client.get("/api/chat/conversations", headers=auth_d).get_json()["data"]
    assert _room_ids(dave_convs, room2) == [room2]
    assert dave_convs[0]["last_message"] == "history stays"

    # ... and the reported unfriend + Delete Chat sequence still works and
    # persists server-side (fresh fetch = after logout+login) for Dave only.
    deleted = client.post(f"/api/chat/rooms/{room2}/clear", headers=auth_d, json={"delete_from_list": True})
    assert deleted.status_code == 200, deleted.get_json()
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_d).get_json()["data"], room2) == []
    assert _room_ids(client.get("/api/chat/conversations", headers=auth_c).get_json()["data"], room2) == [room2]


def test_add_friend_handles_are_literal_and_bad_inputs_do_not_change_requests(client, db):
    alice = _register(client, "Discovery Alice", "test_alice", "9866000611")
    bob = _register(client, "Discovery Bob", "test_bob", "9866000612")
    other = _register(client, "Another Bob", "testxbob", "9866000613")
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}

    def search(query):
        response = client.get("/api/chat/users/search", headers=auth_a, query_string={"q": query})
        assert response.status_code == 200
        return [row["username"] for row in response.json["data"]]

    assert search("@test_bob") == ["test_bob"]
    assert search("test%bob") == []
    assert set(search("bob")) == {"test_bob", "testxbob"}
    db.execute("UPDATE chat_users SET is_active = 0 WHERE id = ?", (other["user"]["id"],))
    db.commit()
    assert search("bob") == ["test_bob"]
    assert search("9866000613") == []
    assert client.post("/api/chat/friends/request", headers=auth_a, json={"username": "testxbob"}).status_code == 404

    for invalid in (True, [1], {"id": 1}, 1.5, 2**63):
        assert client.post("/api/chat/friends/request", headers=auth_a,
                           json={"target_user_id": invalid}).status_code == 400
    assert client.post("/api/chat/friends/request", headers=auth_a, json={"username": ["bob"]}).status_code == 400
    sent = client.post("/api/chat/friends/request", headers=auth_a, json={"username": "@test_bob"})
    request_id = sent.json["data"]["request_id"]
    duplicate = client.post("/api/chat/friends/request", headers=auth_a, json={"receiver_id": str(bob["user"]["id"])})
    assert duplicate.json["data"]["request_id"] == request_id
    for invalid in (True, [1], {"id": 1}, 1.5, 2**63):
        assert client.post("/api/chat/friends/respond", headers=auth_b,
                           json={"request_id": invalid, "action": "accept"}).status_code == 400
    assert client.post("/api/chat/friends/respond", headers=auth_b,
                       json={"request_id": request_id, "action": ["accept"]}).status_code == 400
    assert client.post("/api/chat/friends/respond", headers=auth_a,
                       json={"request_id": request_id, "action": "accept"}).status_code == 404
    assert client.get("/api/chat/friends", headers=auth_b).json["data"]["pending_count"] == 1
    assert client.post("/api/chat/friends/respond", headers=auth_b,
                       json={"request_id": str(request_id), "action": "accept"}).status_code == 200


def test_simultaneous_mutual_friend_requests_create_one_connection(client, db):
    from concurrent.futures import ThreadPoolExecutor
    from threading import Barrier

    alice = _register(client, "Mutual Alice", "mutual_alice", "9866000614")
    bob = _register(client, "Mutual Bob", "mutual_bob", "9866000615")
    start = Barrier(2, timeout=10)

    def send(sender, target):
        with client.application.test_client() as device:
            start.wait()
            result = device.post("/api/chat/friends/request",
                                 headers={"Authorization": f"Bearer {sender['chat_token']}"},
                                 json={"target_user_id": target["user"]["id"]})
            assert result.status_code == 200
            return result.json["data"]["status"]

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(send, (alice, bob), (bob, alice)))
    assert sorted(results) == ["friends", "pending"]
    rows = db.execute("SELECT status FROM official_chat_friend_requests").fetchall()
    assert [row["status"] for row in rows] == ["accepted"]
    assert db.execute("SELECT COUNT(*) FROM official_chat_rooms WHERE room_type = 'direct' AND user_two_id IS NOT NULL").fetchone()[0] == 1
    assert db.execute("SELECT COUNT(*) FROM official_chat_notifications WHERE title = 'New Friend Request'").fetchone()[0] == 1
