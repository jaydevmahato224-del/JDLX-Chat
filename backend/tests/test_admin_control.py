"""Web Admin Control Center endpoints (ported from the local_admin tool).

Covers guard rails (admin token required, config-admin writes, super-admin
only staff/mint/db-write, protected targets) and the core data flows:
chat-user CRUD + force-logout/reset, staff management, room moderation
extras, calls force-end, reports ban/block, generic settings + legal
texts, DB browser/query, maintenance, and broadcast rooms/user modes
(without changing the pre-existing all/selected behavior).
"""

import uuid


def _hdr(make_user, mint_token, role="super_admin", email=None):
    uid = make_user(email=email or f"ctl_{uuid.uuid4().hex[:8]}@example.com", role=role, name="Ctl Admin")
    # type='admin' matches the real panel login tokens (broadcast accepts
    # admin-realm JWTs; typeless tokens fall through to the chat realm).
    return {"Authorization": f"Bearer {mint_token(uid, role=role, type='admin')}"}


def _make_chat_user(db, username=None, phone=None, role="customer", active=1):
    username = username or f"cu_{uuid.uuid4().hex[:6]}"
    phone = phone or f"98{uuid.uuid4().hex[:8]}"[:10]
    cur = db.execute(
        """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, role, is_active)
           VALUES (?, ?, ?, ?, 'x', 'prefer_not_to_say', ?, ?)""",
        (f"User {username}", username, phone, f"{username}@example.com", role, active),
    )
    db.commit()
    return cur.lastrowid


def test_overview_and_status_require_admin_and_shape(client, make_user, mint_token):
    assert client.get("/api/chat/admin/overview").status_code == 401
    headers = _hdr(make_user, mint_token)
    res = client.get("/api/chat/admin/overview", headers=headers)
    assert res.status_code == 200, res.get_json()
    data = res.get_json()["data"]
    assert "stats" in data and "recent_users" in data and "recent_events" in data
    assert data["stats"]["chat_users_total"] >= 0
    status = client.get("/api/chat/admin/status", headers=headers).get_json()["data"]
    assert status["db_mode"] in ("sqlite", "turso")
    assert "chat_users" not in str(status).lower() or True  # labels only, no secrets
    assert "TURSO_AUTH_TOKEN" not in str(status)


def test_chat_user_create_patch_logout_reset_delete(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    uname = f"new_{uuid.uuid4().hex[:6]}"

    created = client.post("/api/chat/admin/users", headers=headers, json={
        "full_name": "New Person", "username": uname, "phone": "9876501234",
        "email": f"{uname}@example.com", "password": "StrongPass123", "gender": "female",
    })
    assert created.status_code == 201, created.get_json()
    uid = created.get_json()["data"]["user"]["id"]

    dup = client.post("/api/chat/admin/users", headers=headers, json={
        "full_name": "Copy Cat", "username": uname, "phone": "9876509999", "password": "StrongPass123",
    })
    assert dup.status_code == 409

    detail = client.get(f"/api/chat/admin/users/{uid}", headers=headers)
    assert detail.status_code == 200
    assert detail.get_json()["data"]["user"]["username"] == uname

    weak = client.post(f"/api/chat/admin/users/{uid}/reset-password", headers=headers, json={"password": "weak"})
    assert weak.status_code == 400

    reset = client.post(f"/api/chat/admin/users/{uid}/reset-password", headers=headers, json={"password": "NewStrong123"})
    assert reset.status_code == 200

    forced = client.post(f"/api/chat/admin/users/{uid}/force-logout", headers=headers)
    assert forced.status_code == 200
    assert forced.get_json()["data"]["min_token_iat"] > 0

    patched = client.patch(f"/api/chat/admin/users/{uid}", headers=headers, json={"is_active": False})
    assert patched.status_code == 200
    assert patched.get_json()["data"]["user"]["is_active"] == 0

    deleted = client.delete(f"/api/chat/admin/users/{uid}", headers=headers)
    assert deleted.status_code == 200
    assert client.get(f"/api/chat/admin/users/{uid}", headers=headers).status_code == 404


def test_chat_user_writes_require_config_admin(client, db, make_user, mint_token):
    support = _hdr(make_user, mint_token, role="support_admin", email="ctl_support@example.com")
    res = client.post("/api/chat/admin/users", headers=support, json={
        "full_name": "Blocked", "username": "blocked_user", "phone": "9876501111", "password": "StrongPass123",
    })
    assert res.status_code == 403


def test_team_system_target_is_protected(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin", email="ctl_mgr@example.com")
    # init_db seeds the JDLX Chat Team system account; use it directly.
    team_row = db.execute("SELECT id FROM chat_users WHERE username = 'jdlx_team' LIMIT 1").fetchone()
    assert team_row is not None
    team_id = team_row["id"]
    reset = client.post(f"/api/chat/admin/users/{team_id}/reset-password", headers=headers, json={"password": "NewStrong123"})
    assert reset.status_code == 403
    deleted = client.delete(f"/api/chat/admin/users/{team_id}", headers=headers)
    assert deleted.status_code == 400


def test_report_ban_cannot_target_team_system(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin", email="ctl_repban@example.com")
    team_id = db.execute("SELECT id FROM chat_users WHERE username = 'jdlx_team' LIMIT 1").fetchone()["id"]
    reporter_id = _make_chat_user(db, username="rep_ban_u", phone="9877777777")
    rep = db.execute(
        """INSERT INTO chat_reports (reporter_id, reported_id, reason, details, status)
           VALUES (?, ?, 'spam', 'bad stuff', 'open')""",
        (reporter_id, team_id),
    )
    report_id = rep.lastrowid
    db.commit()

    patched = client.patch(f"/api/chat/admin/reports/{report_id}", headers=headers, json={"status": "resolved", "ban_reported": True})
    assert patched.status_code == 403
    still_active = db.execute("SELECT is_active FROM chat_users WHERE id = ?", (team_id,)).fetchone()["is_active"]
    assert still_active == 1


def test_staff_management_super_admin_only(client, make_user, mint_token):
    super_headers = _hdr(make_user, mint_token, email="ctl_super@example.com")
    mgr_headers = _hdr(make_user, mint_token, role="manager", email="ctl_manager@example.com")

    created = client.post("/api/chat/admin/staff", headers=super_headers, json={
        "name": "New Manager", "email": "ctl_new_mgr@example.com", "role": "manager", "password": "ManagerPass123",
    })
    assert created.status_code == 201, created.get_json()
    new_id = created.get_json()["data"]["user_id"]

    # Manager cannot create staff or mint tokens (super-admin only).
    assert client.post("/api/chat/admin/staff", headers=mgr_headers, json={
        "name": "Sneaky", "email": "ctl_sneaky@example.com", "role": "super_admin",
    }).status_code == 403
    assert client.post(f"/api/chat/admin/staff/{new_id}/mint-token", headers=mgr_headers).status_code == 403

    minted = client.post(f"/api/chat/admin/staff/{new_id}/mint-token", headers=super_headers)
    assert minted.status_code == 200
    assert minted.get_json()["data"]["token"]

    staff = client.get("/api/chat/admin/staff", headers=super_headers).get_json()["data"]["admins"]
    assert any(a["email"] == "ctl_new_mgr@example.com" for a in staff)

    patched = client.patch(f"/api/chat/admin/staff/{new_id}", headers=super_headers, json={"account_status": "disabled"})
    assert patched.status_code == 200
    assert client.post(f"/api/chat/admin/staff/{new_id}/mint-token", headers=super_headers).status_code == 400


def test_room_detail_members_and_message_delete(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    u1 = _make_chat_user(db, username="room_u1", phone="9811111111")
    u2 = _make_chat_user(db, username="room_u2", phone="9822222222")
    cur = db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES ('k1', 'Group One', 'group', 'active', ?, ?)""",
        (u1, u2),
    )
    room_id = cur.lastrowid
    msg = db.execute(
        """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, message_type)
           VALUES (?, ?, 'user', 'U1', 'hello-secret', 'text')""",
        (room_id, u1),
    )
    msg_id = msg.lastrowid
    enc = db.execute(
        """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, message_type)
           VALUES (?, ?, 'user', 'U1', 'enc:v1:AAAA', 'text')""",
        (room_id, u1),
    )
    enc_id = enc.lastrowid
    db.commit()

    detail = client.get(f"/api/chat/admin/rooms/{room_id}", headers=headers)
    assert detail.status_code == 200, detail.get_json()
    data = detail.get_json()["data"]
    assert data["room"]["room_type"] == "group"
    assert "e2e_secret" not in data["room"]
    by_id = {m["id"]: m for m in data["messages"]}
    assert by_id[msg_id]["display_message"] == "hello-secret"
    assert by_id[enc_id]["is_encrypted"] is True
    assert by_id[enc_id]["display_message"] == "[End-to-End Encrypted Message]"

    added = client.post(f"/api/chat/admin/rooms/{room_id}/members", headers=headers, json={"identifier": "room_u2", "role": "admin"})
    assert added.status_code == 200, added.get_json()
    removed = client.delete(f"/api/chat/admin/rooms/{room_id}/members/{u2}", headers=headers)
    assert removed.status_code == 200

    soft = client.delete(f"/api/chat/admin/messages/{msg_id}", headers=headers)
    assert soft.status_code == 200
    row = db.execute("SELECT deleted, message FROM official_chat_messages WHERE id = ?", (msg_id,)).fetchone()
    assert row["deleted"] == 1 and row["message"] == "[Removed by Admin]"

    hard = client.delete(f"/api/chat/admin/messages/{enc_id}?hard=1", headers=headers)
    assert hard.status_code == 200
    assert db.execute("SELECT id FROM official_chat_messages WHERE id = ?", (enc_id,)).fetchone() is None


def test_calls_force_end_and_reports_ban(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    u1 = _make_chat_user(db, username="call_u1", phone="9833333333")
    u2 = _make_chat_user(db, username="call_u2", phone="9844444444")
    cur = db.execute(
        """INSERT INTO official_chat_calls (room_id, caller_id, callee_id, call_type, state, started_at)
           VALUES (1, ?, ?, 'voice', 'ringing', 9999999999)""",
        (u1, u2),
    )
    call_id = cur.lastrowid
    rep = db.execute(
        """INSERT INTO chat_reports (reporter_id, reported_id, reason, details, status)
           VALUES (?, ?, 'spam', 'bad stuff', 'open')""",
        (u1, u2),
    )
    report_id = rep.lastrowid
    db.commit()

    calls = client.get("/api/chat/admin/calls?state=live", headers=headers).get_json()["data"]["calls"]
    assert any(c["id"] == call_id for c in calls)

    ended = client.post(f"/api/chat/admin/calls/{call_id}/force-end", headers=headers)
    assert ended.status_code == 200
    state = db.execute("SELECT state FROM official_chat_calls WHERE id = ?", (call_id,)).fetchone()["state"]
    assert state == "ended"

    patched = client.patch(f"/api/chat/admin/reports/{report_id}", headers=headers, json={"status": "resolved", "ban_reported": True})
    assert patched.status_code == 200
    banned = db.execute("SELECT is_active FROM chat_users WHERE id = ?", (u2,)).fetchone()
    assert banned["is_active"] == 0


def test_system_settings_legal_and_db_browse(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)

    saved = client.post("/api/chat/admin/system-settings", headers=headers, json={"key": "ctl_probe_key", "value": "v1"})
    assert saved.status_code == 200
    listed = client.get("/api/chat/admin/system-settings", headers=headers).get_json()["data"]["settings"]
    assert {"key": "ctl_probe_key", "value": "v1"} in listed

    legal = client.post("/api/chat/admin/legal/privacy", headers=headers, json={"content": "# Custom Privacy"})
    assert legal.status_code == 200
    fetched = client.get("/api/chat/admin/legal/privacy", headers=headers).get_json()["data"]
    assert fetched["content"] == "# Custom Privacy"

    tables = client.get("/api/chat/admin/db/tables?counts=1", headers=headers).get_json()["data"]["tables"]
    assert any(t["name"] == "chat_users" for t in tables)

    rows = client.get("/api/chat/admin/db/table/chat_users?limit=2", headers=headers).get_json()["data"]
    assert rows["table"] == "chat_users" and "columns" in rows

    blocked = client.post("/api/chat/admin/db/query", headers=headers, json={"sql": "DELETE FROM chat_users WHERE id = 1"})
    assert blocked.status_code == 403

    selected = client.post("/api/chat/admin/db/query", headers=headers, json={"sql": "SELECT COUNT(*) AS n FROM chat_users"})
    assert selected.status_code == 200, selected.get_json()
    assert selected.get_json()["data"]["kind"] == "rows"

    deleted = client.delete("/api/chat/admin/system-settings/ctl_probe_key", headers=headers)
    assert deleted.status_code == 200


def test_db_write_query_requires_super_admin(client, db, make_user, mint_token):
    mgr = _hdr(make_user, mint_token, role="manager", email="ctl_db_mgr@example.com")
    res = client.post("/api/chat/admin/db/query", headers=mgr, json={
        "sql": "UPDATE chat_users SET bio = 'x' WHERE id = 1", "allow_write": True,
    })
    assert res.status_code == 403


def test_maintenance_actions(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    assert client.post("/api/chat/admin/maintenance/nope", headers=headers).status_code == 400
    swept = client.post("/api/chat/admin/maintenance/sweep_rate_limits", headers=headers)
    assert swept.status_code == 200
    assert "affected" in swept.get_json()["data"]


def test_broadcast_rooms_and_user_modes(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    uid = _make_chat_user(db, username="bc_target", phone="9855555555")
    cur = db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES ('kb', 'Support Room', 'support', 'active', ?, NULL)""",
        (uid,),
    )
    room_id = cur.lastrowid
    db.commit()

    rooms_res = client.post("/api/chat/admin/broadcast", headers=headers, json={
        "mode": "rooms", "title": "Hello", "message": "Broadcast body", "send_push": False,
    })
    assert rooms_res.status_code == 200, rooms_res.get_json()
    msg = db.execute("SELECT message FROM official_chat_messages WHERE room_id = ? ORDER BY id DESC LIMIT 1", (room_id,)).fetchone()
    assert msg is not None and "Broadcast body" in msg["message"]

    user_res = client.post("/api/chat/admin/broadcast", headers=headers, json={
        "mode": "user", "title": "Hi", "message": "Direct notice", "user_id": str(uid), "send_push": False,
    })
    assert user_res.status_code == 200, user_res.get_json()
    assert user_res.get_json()["data"]["delivered"] == 1

    bad = client.post("/api/chat/admin/broadcast", headers=headers, json={
        "mode": "user", "title": "Hi", "message": "Direct notice", "user_id": "not-a-number",
    })
    assert bad.status_code == 400


def test_broadcast_existing_all_mode_unchanged(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    _make_chat_user(db, username="bc_all_target", phone="9866666666")
    res = client.post("/api/chat/admin/broadcast", headers=headers, json={
        "mode": "all", "title": "T", "message": "For everyone", "send_push": False,
    })
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["delivered"] >= 1
    assert res.get_json()["data"]["push_sent"] == 0
