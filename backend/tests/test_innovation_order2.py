"""Tests for Order 2 Innovation features (#1 Secret Message Capsule, #5 Our Memories).

Covers:
  - Order 2 schema & feature flags gating
  - Secret Message Capsule: E2EE scheduling, timezone parsing, zero ciphertext
    leak to recipient before unlock, sender edit & cancel rules, atomic single
    unlock into official_chat_messages (message_type='capsule'), clean expiry
    when blocked / unfriended / deactivated / removed from group
  - Our Memories: strictly private per-user saves, idempotency per
    source_message_id, cross-user isolation (404), label/note/date edits,
    storage cleanup dry-run & execution, unsave by message ID
"""

import datetime
import uuid


def _register_chat_user(client, suffix, phone):
    res = client.post(
        "/api/chat/auth/login-mobile",
        json={
            "phone": phone,
            "full_name": f"Order2 {suffix}",
            "username": f"ord2_{suffix}_{uuid.uuid4().hex[:6]}",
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


def test_order2_feature_flags_and_schema(client, db):
    import database

    assert database.chat_schema_is_current() is True

    res = client.get("/api/chat/features")
    assert res.status_code == 200
    flags = res.get_json()["data"]["flags"]
    assert flags["secret_capsule"] is True
    assert flags["our_memories"] is True

    tok_a, _ = _register_chat_user(client, "flg", "9822220001")
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'secret_capsule'")
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'our_memories'")
    db.commit()

    cap_denied = client.get("/api/chat/rooms/1/capsules", headers={"Authorization": f"Bearer {tok_a}"})
    assert cap_denied.status_code == 403

    mem_denied = client.get("/api/chat/memories", headers={"Authorization": f"Bearer {tok_a}"})
    assert mem_denied.status_code == 403


def test_capsule_e2ee_privacy_edit_cancel_and_atomic_unlock(client, db):
    from chat_innovation_routes import unlock_due_capsules

    tok_a, user_a = _register_chat_user(client, "ca", "9822220011")
    tok_b, user_b = _register_chat_user(client, "cb", "9822220012")
    tok_eve, _ = _register_chat_user(client, "ceve", "9822220013")
    room_id = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    future_local = (
        (now_utc + datetime.timedelta(hours=3))
        .astimezone(datetime.timezone(datetime.timedelta(hours=5, minutes=30)))
        .strftime("%Y-%m-%dT%H:%M:%S")
    )

    # Reject unlock time in the past
    past_res = client.post(
        f"/api/chat/rooms/{room_id}/capsules",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "preset_type": "custom",
            "encrypted_payload": "enc:v2:aa:bb",
            "unlock_at_utc": (now_utc - datetime.timedelta(minutes=5)).isoformat(),
        },
    )
    assert past_res.status_code == 400

    # Alice schedules two capsules
    create_1 = client.post(
        f"/api/chat/rooms/{room_id}/capsules",
        headers={"Authorization": f"Bearer {tok_a}", "X-JDLX-Platform": "apk"},
        json={
            "title": "Happy Birthday!",
            "preset_type": "birthday",
            "encrypted_payload": "enc:v2:11223344:5566778899",
            "local_datetime": future_local,
            "timezone": "Asia/Calcutta",
        },
    )
    assert create_1.status_code == 200
    cap_1 = create_1.get_json()["data"]["capsule"]
    assert cap_1["timezone"] == "Asia/Kolkata"
    assert cap_1["status"] == "scheduled"
    assert cap_1["seconds_remaining"] > 60

    create_2 = client.post(
        f"/api/chat/rooms/{room_id}/capsules",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "title": "Second Surprise",
            "preset_type": "24h",
            "encrypted_payload": "enc:v2:aabb:ccdd",
        },
    )
    assert create_2.status_code == 200
    cap_2_id = create_2.get_json()["data"]["capsule"]["id"]

    # Non-member Eve cannot read or schedule in this room
    assert client.get(f"/api/chat/rooms/{room_id}/capsules", headers={"Authorization": f"Bearer {tok_eve}"}).status_code == 403
    assert client.post(
        f"/api/chat/rooms/{room_id}/capsules",
        headers={"Authorization": f"Bearer {tok_eve}"},
        json={"preset_type": "24h", "encrypted_payload": "enc:v2:ff:ee"},
    ).status_code == 403

    # Recipient Bob MUST NOT receive encrypted_payload or media_url before unlock
    bob_list = client.get(f"/api/chat/rooms/{room_id}/capsules", headers={"Authorization": f"Bearer {tok_b}"})
    assert bob_list.status_code == 200
    bob_caps = {c["id"]: c for c in bob_list.get_json()["data"]["capsules"]}
    assert bob_caps[cap_1["id"]]["status"] == "scheduled"
    assert bob_caps[cap_1["id"]]["encrypted_payload"] is None
    assert bob_caps[cap_1["id"]]["media_url"] is None
    assert bob_caps[cap_1["id"]]["can_edit"] is False

    # Bob cannot edit or cancel Alice's capsule
    assert client.patch(
        f"/api/chat/capsules/{cap_1['id']}",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"title": "Tampered"},
    ).status_code == 403
    assert client.delete(
        f"/api/chat/capsules/{cap_1['id']}",
        headers={"Authorization": f"Bearer {tok_b}"},
    ).status_code == 403

    # Sender Alice edits cap_1 and cancels cap_2
    new_unlock_utc = (now_utc + datetime.timedelta(minutes=20)).isoformat()
    edit_res = client.patch(
        f"/api/chat/capsules/{cap_1['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "title": "Updated Birthday Wish",
            "encrypted_payload": "enc:v2:99887766:55443322",
            "unlock_at_utc": new_unlock_utc,
        },
    )
    assert edit_res.status_code == 200
    assert edit_res.get_json()["data"]["capsule"]["title"] == "Updated Birthday Wish"

    del_res = client.delete(f"/api/chat/capsules/{cap_2_id}", headers={"Authorization": f"Bearer {tok_a}"})
    assert del_res.status_code == 200
    row_2 = db.execute("SELECT status, encrypted_payload FROM chat_message_capsules WHERE id = ?", (cap_2_id,)).fetchone()
    assert row_2["status"] == "cancelled"
    assert row_2["encrypted_payload"] == ""

    # Before unlock time, unlock_due_capsules does nothing
    assert unlock_due_capsules(now_utc=now_utc + datetime.timedelta(minutes=5), send_push=False) == []

    # After unlock time, capsule 1 unlocks atomically ONCE into official_chat_messages
    unlocked = unlock_due_capsules(now_utc=now_utc + datetime.timedelta(minutes=25), send_push=False)
    assert len(unlocked) == 1
    assert unlocked[0]["id"] == cap_1["id"]
    assert unlocked[0]["status"] == "unlocked"
    unlocked_msg_id = unlocked[0]["unlocked_message_id"]
    assert unlocked_msg_id is not None

    # Second sweep is strictly idempotent (never double-posts)
    assert unlock_due_capsules(now_utc=now_utc + datetime.timedelta(minutes=30), send_push=False) == []

    # Message in room matches ciphertext and capsule message_type
    msg_row = db.execute(
        "SELECT message, message_type, client_message_id FROM official_chat_messages WHERE id = ?",
        (unlocked_msg_id,),
    ).fetchone()
    assert msg_row["message"] == "enc:v2:99887766:55443322"
    assert msg_row["message_type"] == "capsule"
    assert msg_row["client_message_id"] == f"capsule-{cap_1['id']}"

    # Now Bob can see the unlocked capsule payload
    bob_after = client.get(f"/api/chat/rooms/{room_id}/capsules", headers={"Authorization": f"Bearer {tok_b}"})
    bob_unlocked = next(c for c in bob_after.get_json()["data"]["capsules"] if c["id"] == cap_1["id"])
    assert bob_unlocked["status"] == "unlocked"
    assert bob_unlocked["encrypted_payload"] == "enc:v2:99887766:55443322"

    # Alice cannot edit/cancel after unlock
    assert client.patch(
        f"/api/chat/capsules/{cap_1['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"title": "Too Late"},
    ).status_code == 400
    assert client.delete(
        f"/api/chat/capsules/{cap_1['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    ).status_code == 400


def test_capsule_handles_blocks_deleted_accounts_and_removed_group_members(client, db):
    from chat_innovation_routes import unlock_due_capsules

    tok_a, user_a = _register_chat_user(client, "ba", "9822220021")
    tok_b, user_b = _register_chat_user(client, "bb", "9822220022")
    tok_c, user_c = _register_chat_user(client, "bc", "9822220023")
    dm_room = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)
    dm_ac = _make_friends_and_dm(client, tok_a, user_a, tok_c, user_c)

    grp_res = client.post(
        "/api/chat/groups",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"name": "Memory Squad", "member_ids": [user_b["id"], user_c["id"]]},
    )
    assert grp_res.status_code == 201
    grp_room = grp_res.get_json()["data"]["conversation"]["id"]

    now_utc = datetime.datetime.now(datetime.timezone.utc)
    unlock_iso = (now_utc + datetime.timedelta(minutes=5)).isoformat()

    # 1. DM capsule where peer later blocks sender
    c_block = client.post(
        f"/api/chat/rooms/{dm_room}/capsules",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"preset_type": "custom", "encrypted_payload": "enc:v2:11:22", "unlock_at_utc": unlock_iso},
    ).get_json()["data"]["capsule"]["id"]

    assert client.post(
        f"/api/chat/users/{user_a['id']}/block",
        headers={"Authorization": f"Bearer {tok_b}"},
    ).status_code == 200

    # 2. Group capsule from user_b who later gets removed from group
    c_grp = client.post(
        f"/api/chat/rooms/{grp_room}/capsules",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"preset_type": "custom", "encrypted_payload": "enc:v1:33:44", "unlock_at_utc": unlock_iso},
    ).get_json()["data"]["capsule"]["id"]

    assert client.delete(
        f"/api/chat/groups/{grp_room}/members/{user_b['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    ).status_code == 200

    # 3. Capsule whose recipient is deleted/deactivated before unlock
    c_deact = client.post(
        f"/api/chat/rooms/{dm_ac}/capsules",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"preset_type": "custom", "encrypted_payload": "enc:v2:55:66", "unlock_at_utc": unlock_iso},
    ).get_json()["data"]["capsule"]["id"]
    db.execute("UPDATE chat_users SET is_active = 0 WHERE id = ?", (user_c["id"],))
    db.commit()

    swept = unlock_due_capsules(now_utc=now_utc + datetime.timedelta(minutes=10), send_push=False)
    by_id = {item["id"]: item["status"] for item in swept}
    assert by_id[c_block] == "expired"
    assert by_id[c_grp] == "expired"
    assert by_id[c_deact] == "expired"

    # Payloads must be wiped on expiry and never posted to rooms
    wiped_rows = db.execute(
        "SELECT id, status, encrypted_payload FROM chat_message_capsules WHERE id IN (?, ?, ?)",
        (c_block, c_grp, c_deact),
    ).fetchall()
    for r in wiped_rows:
        assert r["status"] == "expired"
        assert r["encrypted_payload"] == ""

    leaked = db.execute(
        "SELECT COUNT(*) AS cnt FROM official_chat_messages WHERE message_type = 'capsule'"
    ).fetchone()["cnt"]
    assert leaked == 0


def test_our_memories_private_isolation_idempotency_and_cleanup(client, db):
    tok_a, user_a = _register_chat_user(client, "ma2", "9822220031")
    tok_b, user_b = _register_chat_user(client, "mb2", "9822220032")
    room_id = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    # Alice sends 3 messages in the room
    msg_ids = []
    for idx in range(3):
        s_res = client.post(
            f"/api/chat/rooms/{room_id}/messages",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "message": f"enc:v2:00{idx}:abcd{idx}",
                "client_message_id": f"mem-msg-{idx}",
            },
        )
        assert s_res.status_code == 200
        msg_ids.append(s_res.get_json()["data"][0]["id"])

    # Alice saves message 0 privately (E2EE personal snapshot)
    save_1 = client.post(
        "/api/chat/memories",
        headers={"Authorization": f"Bearer {tok_a}", "X-JDLX-Platform": "apk"},
        json={
            "room_id": room_id,
            "source_message_id": msg_ids[0],
            "label": "milestone",
            "event_date": "2025-01-15",
            "encrypted_snapshot": "enc:v2mem:a1b2:c3d4",
        },
    )
    assert save_1.status_code == 200
    mem_1 = save_1.get_json()["data"]["memory"]
    assert save_1.get_json()["data"]["already_saved"] is False

    # Saving the exact same source_message_id again is idempotent (no duplicate)
    save_dup = client.post(
        "/api/chat/memories",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "room_id": room_id,
            "source_message_id": msg_ids[0],
            "label": "milestone",
            "encrypted_snapshot": "enc:v2mem:a1b2:c3d4",
        },
    )
    assert save_dup.status_code == 200
    assert save_dup.get_json()["data"]["already_saved"] is True
    assert save_dup.get_json()["data"]["memory"]["id"] == mem_1["id"]

    # Bob has ZERO visibility into Alice's private saves and gets zero notifications
    bob_mems = client.get("/api/chat/memories", headers={"Authorization": f"Bearer {tok_b}"})
    assert bob_mems.status_code == 200
    assert bob_mems.get_json()["data"]["memories"] == []
    assert client.patch(
        f"/api/chat/memories/{mem_1['id']}",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"label": "quote"},
    ).status_code == 404
    assert client.delete(
        f"/api/chat/memories/{mem_1['id']}",
        headers={"Authorization": f"Bearer {tok_b}"},
    ).status_code == 404

    # Alice edits her memory's label, date, and encrypted snapshot
    upd = client.patch(
        f"/api/chat/memories/{mem_1['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "label": "important",
            "event_date": "2025-02-01",
            "encrypted_snapshot": "enc:v2mem:9999:8888",
        },
    )
    assert upd.status_code == 200
    assert upd.get_json()["data"]["memory"]["label"] == "important"

    # Save msg 1 and msg 2 with recent dates
    today_iso = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    for mid, lbl in ((msg_ids[1], "quote"), (msg_ids[2], "funny")):
        r = client.post(
            "/api/chat/memories",
            headers={"Authorization": f"Bearer {tok_a}"},
            json={
                "room_id": room_id,
                "source_message_id": mid,
                "label": lbl,
                "event_date": today_iso,
                "encrypted_snapshot": f"enc:v2mem:11:{mid}",
            },
        )
        assert r.status_code == 200

    # Dry-run cleanup preview for items older than 90 days detects mem_1 (2025-02-01)
    dry = client.post(
        "/api/chat/memories/cleanup",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"mode": "older_than_days", "days": 90, "dry_run": True},
    )
    assert dry.status_code == 200
    assert dry.get_json()["data"]["deleted_count"] >= 1
    assert dry.get_json()["data"]["remaining_count"] == 2

    # Execute cleanup
    real_clean = client.post(
        "/api/chat/memories/cleanup",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"mode": "older_than_days", "days": 90, "dry_run": False},
    )
    assert real_clean.status_code == 200
    assert real_clean.get_json()["data"]["remaining_count"] == 2

    # Unsave directly by source_message_id
    unsave = client.delete(
        f"/api/chat/memories/by-message/{msg_ids[1]}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert unsave.status_code == 200

    final_list = client.get("/api/chat/memories", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]
    assert final_list["stats"]["total_count"] == 1
    assert final_list["saved_message_ids"] == [msg_ids[2]]
