"""Admin Mail Inbox, Inbound Webhook, Grievance Mirror, and Admin Games (Ludo) tests."""

import uuid

import pytest
import chat_routes
import database
from chat_routes import issue_chat_token


def _user(db, name):
    c = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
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
        "INSERT INTO official_chat_rooms (user_id, room_key, title, room_type) VALUES (?, ?, 'Hex Crew', 'group')",
        (members[0], f"group-{uuid.uuid4().hex[:8]}"),
    )
    room_id = c.lastrowid
    for idx, uid in enumerate(members):
        db.execute(
            "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)",
            (room_id, uid, "creator" if idx == 0 else "member"),
        )
    db.commit()
    return room_id


def _chat_headers(uid):
    tok, _ = issue_chat_token(uid, f"{uid}@example.com", f"U{uid}", f"u{uid}", "customer")
    return {"Authorization": f"Bearer {tok}"}


def _admin_headers(make_user, mint_token, role="super_admin"):
    uid = make_user(role=role)
    return {"Authorization": f"Bearer {mint_token(uid, role=role)}"}


@pytest.fixture(autouse=True)
def _quiet_broadcasts(monkeypatch):
    events = []
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: events.extend(msgs))
    monkeypatch.setattr(chat_routes, "_dispatch_chat_pushes", lambda *a, **kw: None)
    return events


def test_inbound_mail_webhook_auth_dedup_and_classification(client, db, make_user, mint_token, monkeypatch):
    monkeypatch.delenv("MAIL_INBOUND_WEBHOOK_SECRET", raising=False)
    res_unset = client.post("/api/chat/mail/inbound", json={"from": "user@example.com", "subject": "Hi", "text": "Hello"})
    assert res_unset.status_code == 503

    monkeypatch.setenv("MAIL_INBOUND_WEBHOOK_SECRET", "super-secret-mail-key")
    res_bad = client.post(
        "/api/chat/mail/inbound",
        headers={"X-Mail-Webhook-Secret": "wrong-secret"},
        json={"from": "user@example.com", "subject": "Hi", "text": "Hello"},
    )
    assert res_bad.status_code == 401

    payload = {
        "from": "Riya Verma <riya@example.com>",
        "subject": "App crash when opening voice note",
        "text": "The audio player shows a broken error on Android.",
        "external_id": "msg-ext-101",
    }
    res_ok = client.post(
        "/api/chat/mail/inbound",
        headers={"X-Mail-Webhook-Secret": "super-secret-mail-key"},
        json=payload,
    )
    assert res_ok.status_code == 200
    mail_id = res_ok.get_json()["data"]["id"]

    # Duplicate external_id does not insert a second row
    res_dup = client.post(
        "/api/chat/mail/inbound",
        headers={"X-Mail-Webhook-Secret": "super-secret-mail-key"},
        json=payload,
    )
    assert res_dup.status_code == 200
    assert res_dup.get_json()["data"]["duplicate"] is True
    assert res_dup.get_json()["data"]["id"] == mail_id

    # Case-insensitive Bearer secret on inbound webhook
    res_bearer = client.post(
        "/api/chat/mail/inbound",
        headers={"Authorization": "bearer super-secret-mail-key"},
        json={
            "from": "alt@example.com",
            "subject": "General question",
            "text": "Testing lowercase bearer header.",
        },
    )
    assert res_bearer.status_code == 200

    # Admin list sees auto-classified bug mail & honest setup status
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)
    ah = _admin_headers(make_user, mint_token, role="support_admin")
    listing = client.get("/api/chat/admin/mail/messages?category=bug", headers=ah)
    assert listing.status_code == 200
    data = listing.get_json()["data"]
    assert data["counts"]["unread"] == 2
    assert len(data["messages"]) == 1
    assert data["setup"]["webhook_configured"] is True
    assert data["setup"]["outbound_configured"] is False
    assert data["messages"][0]["from_name"] == "Riya Verma"
    assert data["messages"][0]["from_email"] == "riya@example.com"
    assert data["messages"][0]["category"] == "bug"
    assert "headers_json" not in data["messages"][0]


def test_public_grievance_mirrors_into_mail_inbox(client, db, make_user, mint_token):
    res = client.post(
        "/api/chat/support/public-tickets",
        json={
            "name": "Karan Mehta",
            "email": "karan@example.com",
            "category": "harassment",
            "subject": "Privacy complaint about profile",
            "description": "Please review my grievance report promptly.",
        },
    )
    assert res.status_code == 200
    ticket_no = res.get_json()["data"]["ticket_number"]

    ah = _admin_headers(make_user, mint_token, role="admin")
    inbox = client.get("/api/chat/admin/mail/messages?q=karan@example.com", headers=ah)
    assert inbox.status_code == 200
    items = inbox.get_json()["data"]["messages"]
    assert len(items) == 1
    assert items[0]["source"] == "grievance_form"
    assert items[0]["category"] == "grievance"
    assert ticket_no in items[0]["subject"]


def test_admin_mail_crud_reply_and_role_guard(client, db, make_user, mint_token, monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("SMTP_HOST", raising=False)

    # Unauthorized role blocked
    bad_headers = _admin_headers(make_user, mint_token, role="team_admin")
    assert client.get("/api/chat/admin/mail/messages", headers=bad_headers).status_code == 403

    ah = _admin_headers(make_user, mint_token, role="super_admin")

    # Log inbound manually
    rc = client.post(
        "/api/chat/admin/mail/messages",
        headers=ah,
        json={
            "direction": "inbound",
            "from_email": "partner@example.com",
            "from_name": "Brand Team",
            "subject": "Business sponsor inquiry",
            "body_text": "Interested in sponsor collaboration.",
        },
    )
    assert rc.status_code == 200
    mail = rc.get_json()["data"]["message"]
    mail_id = mail["id"]
    assert mail["category"] == "business"
    assert mail["status"] == "unread"

    # Peek keeps unread
    peek = client.get(f"/api/chat/admin/mail/messages/{mail_id}?peek=1", headers=ah)
    assert peek.status_code == 200
    assert peek.get_json()["data"]["status"] == "unread"

    # Full open marks read
    opened = client.get(f"/api/chat/admin/mail/messages/{mail_id}", headers=ah)
    assert opened.status_code == 200
    assert opened.get_json()["data"]["status"] == "read"

    # Star & filter by starred
    patched = client.patch(
        f"/api/chat/admin/mail/messages/{mail_id}",
        headers=ah,
        json={"starred": True, "category": "business"},
    )
    assert patched.status_code == 200
    assert patched.get_json()["data"]["starred"] is True
    starred = client.get("/api/chat/admin/mail/messages?status=starred", headers=ah)
    assert starred.status_code == 200
    assert len(starred.get_json()["data"]["messages"]) == 1

    with monkeypatch.context() as patch:
        patch.setattr(chat_routes, "_send_outbound_email", lambda *args, **kwargs: ("failed", "Rejected"))
        failed = client.post(f"/api/chat/admin/mail/messages/{mail_id}/reply", headers=ah,
                             json={"body_text": "This delivery fails."}).get_json()["data"]
        assert failed["delivery_status"] == "failed"
        assert failed["thread"][0]["status"] != "replied"
        assert failed["thread"][-1]["delivery_status"] == "failed"

    # Reply honestly reports logged_only when SMTP/Resend unset
    rep = client.post(
        f"/api/chat/admin/mail/messages/{mail_id}/reply",
        headers=ah,
        json={"body_text": "Thanks for reaching out! We will reply soon."},
    )
    assert rep.status_code == 200
    rep_data = rep.get_json()["data"]
    assert rep_data["delivery_status"] == "logged_only"
    assert len(rep_data["thread"]) == 3
    assert rep_data["thread"][-1]["direction"] == "outbound"
    assert rep_data["thread"][-1]["delivery_status"] == "logged_only"

    # Compose outbound without SMTP/Resend logs honestly AND shows under status=sent
    comp = client.post(
        "/api/chat/admin/mail/messages",
        headers=ah,
        json={
            "direction": "outbound",
            "to_email": "someone@example.com",
            "subject": "Follow-up from JDLX",
            "body_text": "Checking in on your request.",
        },
    )
    assert comp.status_code == 200
    comp_id = comp.get_json()["data"]["message"]["id"]
    assert comp.get_json()["data"]["message"]["delivery_status"] == "logged_only"
    sent_listing = client.get("/api/chat/admin/mail/messages?status=sent", headers=ah)
    assert sent_listing.status_code == 200
    assert sent_listing.get_json()["data"]["counts"]["sent"] >= 1
    assert any(m["id"] == comp_id for m in sent_listing.get_json()["data"]["messages"])

    # Replying to an outbound Sent item targets original to_email, not support_email
    follow_rep = client.post(
        f"/api/chat/admin/mail/messages/{comp_id}/reply",
        headers=ah,
        json={"body_text": "One more quick update."},
    )
    assert follow_rep.status_code == 200
    assert follow_rep.get_json()["data"]["thread"][-1]["to_email"] == "someone@example.com"

    # Archive & delete
    assert client.patch(f"/api/chat/admin/mail/messages/{mail_id}", headers=ah, json={"status": "archived"}).status_code == 200
    assert client.get("/api/chat/admin/mail/messages?status=all", headers=ah).get_json()["data"]["messages"] == []
    assert len(client.get("/api/chat/admin/mail/messages?status=archived", headers=ah).get_json()["data"]["messages"]) == 1
    assert client.delete(f"/api/chat/admin/mail/messages/{mail_id}", headers=ah).status_code == 200
    assert client.get(f"/api/chat/admin/mail/messages/{mail_id}", headers=ah).status_code == 404


def test_admin_games_list_force_close_and_feature_flag_gate(client, db, make_user, mint_token, _quiet_broadcasts):
    users = [_user(db, f"P{i}") for i in range(6)]
    droom = _direct_room(db, users[0], users[1])
    groom = _group_room(db, users)

    assert client.post(f"/api/chat/rooms/{droom}/ludo/create", headers=_chat_headers(users[0]), json={}).status_code == 200
    # Malformed expected_version returns 400 instead of 500
    assert client.post(
        f"/api/chat/rooms/{droom}/ludo/bot-step",
        headers=_chat_headers(users[0]),
        json={"expected_version": "not-a-number"},
    ).status_code == 400
    assert client.post(f"/api/chat/rooms/{droom}/ludo/start", headers=_chat_headers(users[0]), json={}).status_code == 200

    assert client.post(f"/api/chat/rooms/{groom}/ludo/create", headers=_chat_headers(users[0]), json={}).status_code == 200
    for idx in range(1, 5):
        assert client.post(f"/api/chat/rooms/{groom}/ludo/join", headers=_chat_headers(users[idx]), json={}).status_code == 200

    ah = _admin_headers(make_user, mint_token, role="super_admin")
    listing = client.get("/api/chat/admin/ludo/matches", headers=ah)
    assert listing.status_code == 200
    data = listing.get_json()["data"]
    assert data["counts"]["total"] == 2
    assert data["counts"]["playing"] == 1
    assert data["counts"]["lobby"] == 1
    assert data["counts"]["hex6"] == 1

    # Unauthorized role blocked
    bad_headers = _admin_headers(make_user, mint_token, role="team_admin")
    assert client.get("/api/chat/admin/ludo/matches", headers=bad_headers).status_code == 403

    # Force close DM match broadcasts ended: true and logs audit
    _quiet_broadcasts.clear()
    url = f"/api/chat/admin/ludo/matches/{droom}"
    match_id = next(m['match_id'] for m in data['matches'] if m['room_id'] == droom)
    assert client.delete(url + "?match_id=old", headers=ah).status_code == 409
    fc = client.delete(url, query_string={"match_id": match_id}, headers=ah)
    assert fc.status_code == 200
    assert any(
        isinstance(ev, tuple) and len(ev) >= 3 and ev[1] == "ludo_updated" and ev[2].get("ended") is True
        for ev in _quiet_broadcasts
    )
    assert client.get(f"/api/chat/rooms/{droom}/ludo", headers=_chat_headers(users[0])).get_json()["data"]["match"] is None

    # Feature flag chat_ludo defaults True and can be toggled to block new matches cleanly
    flags = client.get("/api/chat/features").get_json()["data"]["flags"]
    assert flags["chat_ludo"] is True
    off = client.post("/api/chat/admin/features", headers=ah, json={"flag_key": "chat_ludo", "enabled": False})
    assert off.status_code == 200
    blocked = client.post(f"/api/chat/rooms/{droom}/ludo/create", headers=_chat_headers(users[0]), json={})
    assert blocked.status_code == 403
    on = client.post("/api/chat/admin/features", headers=ah, json={"flag_key": "chat_ludo", "enabled": True})
    assert on.status_code == 200
    assert client.post(f"/api/chat/rooms/{droom}/ludo/create", headers=_chat_headers(users[0]), json={}).status_code == 200
    # Malformed expected_version returns 400 instead of 500
    assert client.post(
        f"/api/chat/rooms/{droom}/ludo/bot-step",
        headers=_chat_headers(users[0]),
        json={"expected_version": "not-a-number"},
    ).status_code == 400


def test_ludo_mail_upgrade_avoids_full_boot_and_repairs_partial_install(db, monkeypatch):
    def unexpected_init():
        pytest.fail("A Ludo/mail upgrade should not replay the complete database setup")

    monkeypatch.setattr(database, 'init_db', unexpected_init)
    for table in database._LUDO_MAIL_TABLES:
        db.execute(f"DROP TABLE {table}")
    db.commit()
    assert not database.chat_schema_is_current()
    database.ensure_chat_schema()
    assert database.chat_schema_is_current()

    # Simulate a restart after the tables were created but before all indexes.
    db.execute("""INSERT INTO official_chat_ludo_matches
                  (room_id, match_id, creator_id, state_json, updated_at, created_at)
                  VALUES (123, 'preserve-me', 2, '{}', 100, 100)""")
    db.execute('DROP INDEX idx_chat_mail_ext')
    db.commit()
    assert not database.chat_schema_is_current()
    database.ensure_chat_schema()
    database.ensure_chat_schema()
    assert database.chat_schema_is_current()
    assert db.execute('SELECT match_id FROM official_chat_ludo_matches').fetchone()[0] == 'preserve-me'


def test_mail_setup_needs_sender_as_well_as_provider(monkeypatch):
    monkeypatch.setenv('RESEND_API_KEY', 'local-test-only')
    monkeypatch.delenv('MAIL_FROM_EMAIL', raising=False)
    monkeypatch.delenv('SMTP_USER', raising=False)
    assert not chat_routes._get_mail_setup_status()['outbound_configured']
    monkeypatch.setenv('MAIL_FROM_EMAIL', 'sender@example.com')
    assert chat_routes._get_mail_setup_status()['outbound_provider'] == 'resend'
