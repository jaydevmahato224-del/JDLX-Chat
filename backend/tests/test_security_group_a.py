"""Regression tests for Group A security hardening fixes."""

import io
import uuid
from urllib.parse import parse_qs, urlparse


def _register(client, name, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": "SecurityPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def _befriend_and_room(client, alice, bob):
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    req = client.post(
        "/api/chat/friends/request",
        headers=auth_a,
        json={"target_user_id": bob["user"]["id"]},
    )
    assert req.status_code == 200
    resp = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req.get_json()["data"]["request_id"], "action": "accept"},
    )
    assert resp.status_code == 200
    return resp.get_json()["data"]["room_id"], auth_a, auth_b


def test_oauth_callback_rejects_missing_or_forged_csrf_nonce(client, db, monkeypatch):
    import chat_oauth

    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "chat-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_SECRET", "chat-client-secret")
    monkeypatch.setenv("CHAT_GOOGLE_REDIRECT_URI", "https://jdlx-chat-production.up.railway.app/google/callback")

    # Even if Google calls were mocked, CSRF must stop the callback before token exchange.
    called = {"token": 0}
    monkeypatch.setattr(
        chat_oauth.requests,
        "post",
        lambda *a, **k: called.__setitem__("token", called["token"] + 1),
    )

    for bad_state in (
        "chat|https://jdlx-chat.vercel.app|ref|",
        "chat|https://jdlx-chat.vercel.app|ref|forged-nonce-value",
    ):
        res = client.get(
            "/google/callback",
            query_string={"state": bad_state, "code": "attacker-code"},
        )
        assert res.status_code == 302
        query = parse_qs(urlparse(res.headers["Location"]).query)
        assert query.get("error") == ["csrf_validation_failed"]

    # Valid /login/google flow issues an HMAC-signed nonce; tampering state fails.
    start_res = client.get(
        "/login/google?flow=chat&frontend_url=https://jdlx-chat.vercel.app"
    )
    assert start_res.status_code == 302
    signed_state = parse_qs(urlparse(start_res.headers["Location"]).query)["state"][0]

    tampered = signed_state.replace("jdlx-chat.vercel.app", "localhost")
    tampered_res = client.get(
        "/google/callback",
        query_string={"state": tampered, "code": "attacker-code"},
    )
    assert tampered_res.status_code == 302
    t_query = parse_qs(urlparse(tampered_res.headers["Location"]).query)
    assert t_query.get("error") == ["csrf_validation_failed"]
    assert called["token"] == 0

    # Valid signed state with mocked Google responses succeeds even without session cookie
    # (e.g. mobile Custom Tab cookie partitioning), while deactivated accounts stay locked.
    class FakeGoogleResp:
        def __init__(self, payload):
            self.payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self.payload

    reg = _register(client, "OAuth Target", f"oa_{uuid.uuid4().hex[:6]}", "9866100021")
    email = f"oa_{uuid.uuid4().hex[:6]}@example.com"
    db.execute("UPDATE chat_users SET email = ? WHERE id = ?", (email, reg["user"]["id"]))
    db.commit()

    monkeypatch.setattr(chat_oauth.requests, "post", lambda *a, **k: FakeGoogleResp({"access_token": "tok"}))
    monkeypatch.setattr(
        chat_oauth.requests,
        "get",
        lambda *a, **k: FakeGoogleResp({"sub": f"sub-{email}", "email": email, "email_verified": True, "name": "OAuth User"}),
    )

    with client.application.test_client() as clean_client:
        ok_res = clean_client.get(
            "/google/callback",
            query_string={"state": signed_state, "code": "real-google-code"},
        )
        assert ok_res.status_code == 302
        ok_query = parse_qs(urlparse(ok_res.headers["Location"]).query)
        assert ok_query.get("code")

        db.execute("UPDATE chat_users SET is_active = 0 WHERE id = ?", (reg["user"]["id"],))
        db.commit()
        locked_res = clean_client.get(
            "/google/callback",
            query_string={"state": signed_state, "code": "real-google-code"},
        )
        assert locked_res.status_code == 302
        locked_query = parse_qs(urlparse(locked_res.headers["Location"]).query)
        assert locked_query.get("error") == ["account_locked"]


def test_blocked_user_cannot_ring_or_answer_call_and_sdp_caps_enforced(client, db):
    alice = _register(client, "Call Alice", f"call_a_{uuid.uuid4().hex[:6]}", "9866100001")
    bob = _register(client, "Call Bob", f"call_b_{uuid.uuid4().hex[:6]}", "9866100002")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)

    # Oversized SDP and candidate rejected.
    huge_sdp = client.post(
        f"/api/chat/rooms/{room_id}/call/offer",
        headers=auth_a,
        json={"call_type": "voice", "offer_sdp": "v=0\r\n" + ("a" * 70000)},
    )
    assert huge_sdp.status_code == 400

    # Block stops outgoing call offers.
    blk = client.post(f"/api/chat/users/{bob['user']['id']}/block", headers=auth_a)
    assert blk.status_code == 200
    blocked_call = client.post(
        f"/api/chat/rooms/{room_id}/call/offer",
        headers=auth_b,
        json={"call_type": "voice", "offer_sdp": "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\n"},
    )
    assert blocked_call.status_code == 403

    # Unblocking restores call initiation, while oversized ICE candidates are rejected.
    assert client.delete(f"/api/chat/users/{bob['user']['id']}/block", headers=auth_a).status_code == 200
    ok_call = client.post(
        f"/api/chat/rooms/{room_id}/call/offer",
        headers=auth_a,
        json={"call_type": "voice", "offer_sdp": "v=0\r\no=- 0 0 IN IP4 127.0.0.1\r\n"},
    )
    assert ok_call.status_code == 200
    big_cand = client.post(
        f"/api/chat/rooms/{room_id}/call/ice-candidate",
        headers=auth_a,
        json={"candidate": "candidate:" + ("x" * 3000)},
    )
    assert big_cand.status_code == 400


def test_unsafe_urls_and_active_svg_uploads_rejected_and_media_sandboxed(
    client, db, make_user, mint_token, monkeypatch, tmp_path
):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    user = _register(client, "Url Guard", f"urlg_{uuid.uuid4().hex[:6]}", "9866100011")
    peer = _register(client, "Url Peer", f"urlp_{uuid.uuid4().hex[:6]}", "9866100012")
    room_id, auth_u, _ = _befriend_and_room(client, user, peer)

    # Profile image rejects javascript:/data:// protocol-relative URLs, accepts https.
    for bad_url in ("javascript:alert(1)", "//attacker.example/x.png", "data:text/html,<script>1</script>"):
        res = client.put("/api/chat/profile", headers=auth_u, json={"profile_image": bad_url})
        assert res.status_code == 400, bad_url
        msg_res = client.post(
            f"/api/chat/rooms/{room_id}/messages",
            headers=auth_u,
            json={"media_url": bad_url, "message": "x"},
        )
        assert msg_res.status_code == 400, bad_url

    ok_prof = client.put(
        "/api/chat/profile",
        headers=auth_u,
        json={"profile_image": "https://cdn.example.com/avatar.png"},
    )
    assert ok_prof.status_code == 200

    # Admin logo upload rejects HTML spoofed as PNG and SVG containing scripts/event handlers.
    admin_id = make_user(email="sec_logo_admin@example.com", role="super_admin", name="Sec Admin")
    admin_auth = {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin')}"}

    fake_png = client.post(
        "/api/chat/admin/upload-logo",
        headers=admin_auth,
        data={"file": (io.BytesIO(b"<html><script>alert(1)</script></html>"), "evil.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert fake_png.status_code == 400

    evil_svg = client.post(
        "/api/chat/admin/upload-logo",
        headers=admin_auth,
        data={"file": (io.BytesIO(b'<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>'), "evil.svg", "image/svg+xml")},
        content_type="multipart/form-data",
    )
    assert evil_svg.status_code == 400

    clean_svg = client.post(
        "/api/chat/admin/upload-logo",
        headers=admin_auth,
        data={"file": (io.BytesIO(b'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><circle cx="5" cy="5" r="4"/></svg>'), "clean.svg", "image/svg+xml")},
        content_type="multipart/form-data",
    )
    assert clean_svg.status_code == 200
    svg_url = clean_svg.get_json()["data"]["url"]
    with chat_app.app.test_client() as raw_client:
        served = raw_client.get(svg_url)
        assert served.status_code == 200
        assert "sandbox" in (served.headers.get("Content-Security-Policy") or "")
        assert served.headers.get("X-Content-Type-Options") == "nosniff"


def test_admin_rbac_disabled_admins_and_audit_logs(client, db, make_user, mint_token):
    # Inventory/delivery admins without chat permission are denied.
    inv_id = make_user(email="sec_inv@example.com", role="inventory_admin", name="Inv Admin")
    inv_auth = {"Authorization": f"Bearer {mint_token(inv_id, role='inventory_admin')}"}
    assert client.get("/api/chat/admin/stats", headers=inv_auth).status_code == 403

    # Support admin can access chat stats/rooms, but cannot alter global branding.
    sup_id = make_user(email="sec_sup@example.com", role="support_admin", name="Support Admin")
    sup_auth = {"Authorization": f"Bearer {mint_token(sup_id, role='support_admin')}"}
    assert client.get("/api/chat/admin/stats", headers=sup_auth).status_code == 200
    assert client.post("/api/chat/admin/settings", headers=sup_auth, json={"official_chat_name": "Hacked"}).status_code == 403

    # Broadcast notices live on the chat identity realm: a storefront token (no
    # `type` claim) is rejected before RBAC even runs, and only chat admins may send.
    assert client.post(
        "/api/chat/admin/broadcast", headers=sup_auth, json={"message": "hi"}
    ).status_code == 401

    def _chat_admin(name, role=None):
        cursor = db.execute(
            "INSERT INTO chat_users (name, username, email, password_hash, role) "
            "VALUES (?, ?, ?, 'x', ?)",
            (name, f"sec_{uuid.uuid4().hex[:8]}", f"sec_{uuid.uuid4().hex[:8]}@example.com", role),
        )
        db.commit()
        return cursor.lastrowid

    chat_sup_id = _chat_admin("Chat Support", "support_admin")
    chat_sup_auth = {"Authorization": f"Bearer {mint_token(chat_sup_id, role='support_admin', type='official_chat')}"}
    assert client.post("/api/chat/admin/broadcast", headers=chat_sup_auth, json={"message": "hi"}).status_code == 403

    target_id = _chat_admin("Broadcast Target")
    chat_super_id = _chat_admin("Chat Super", "super_admin")
    chat_super_auth = {"Authorization": f"Bearer {mint_token(chat_super_id, role='super_admin', type='official_chat')}"}
    bc = client.post("/api/chat/admin/broadcast", headers=chat_super_auth, json={"message": "Security check"})
    assert bc.status_code == 200, bc.get_json()
    team_row = db.execute("SELECT id FROM chat_users WHERE username = 'jdlx_team'").fetchone()
    assert team_row is not None
    delivered = db.execute(
        "SELECT sender_id FROM official_chat_notifications "
        "WHERE user_id = ? AND broadcast_type = 'broadcast'",
        (target_id,),
    ).fetchall()
    assert delivered and all(r["sender_id"] == team_row["id"] for r in delivered)

    # Storefront super_admin mutations still write the shared admin audit log.
    super_id = make_user(email="sec_super@example.com", role="super_admin", name="Super Admin")
    super_auth = {"Authorization": f"Bearer {mint_token(super_id, role='super_admin')}"}
    assert client.post(
        "/api/chat/admin/settings", headers=super_auth, json={"official_chat_name": "Security Rename"}
    ).status_code == 200
    audit_row = db.execute(
        "SELECT action_type FROM admin_audit_logs WHERE admin_id = ? ORDER BY id DESC LIMIT 1",
        (super_id,),
    ).fetchone()
    assert audit_row and audit_row["action_type"] == "CHAT_SETTINGS_UPDATE"

    db.execute(
        "INSERT INTO admins (user_id, role, status) VALUES (?, 'super_admin', 'disabled')",
        (super_id,),
    )
    db.commit()
    assert client.get("/api/chat/admin/stats", headers=super_auth).status_code == 403


def test_admin_panel_token_can_broadcast(client, db, make_user, mint_token):
    """The standalone admin panel's type='admin' JWT may send and list broadcasts.

    The in-app Team Admin screen keeps using Official Chat access tokens; both
    surfaces share the same notices, while storefront tokens without a `type`
    claim stay rejected (covered above).
    """
    panel_id = make_user(email="panel_broadcast@example.com", role="super_admin", name="Panel Admin")
    auth = {"Authorization": f"Bearer {mint_token(panel_id, role='super_admin', type='admin')}"}

    target = db.execute(
        "INSERT INTO chat_users (name, username, email, password_hash, role) "
        "VALUES (?, ?, ?, 'x', 'customer')",
        ("Panel Target", f"panel_{uuid.uuid4().hex[:8]}", f"panel_{uuid.uuid4().hex[:8]}@example.com"),
    )
    db.commit()
    target_id = target.lastrowid

    sent = client.post(
        "/api/chat/admin/broadcast",
        headers=auth,
        json={"title": "Panel Notice", "message": "Hello from the admin panel"},
    )
    assert sent.status_code == 200, sent.get_json()

    team_row = db.execute("SELECT id FROM chat_users WHERE username = 'jdlx_team'").fetchone()
    delivered = db.execute(
        "SELECT sender_id FROM official_chat_notifications "
        "WHERE user_id = ? AND broadcast_type = 'broadcast'",
        (target_id,),
    ).fetchall()
    assert delivered and all(r["sender_id"] == team_row["id"] for r in delivered)

    history = client.get("/api/chat/admin/broadcast-history", headers=auth)
    assert history.status_code == 200, history.get_json()
    titles = [b["title"] for b in history.get_json()["data"]["broadcasts"]]
    assert "Panel Notice" in titles


def test_security_event_resolve_persists(client, db, make_user, mint_token):
    """Resolving an event must be stored, not just written to the audit log.

    Previously the endpoint only logged SECURITY_EVENT_RESOLVED, so the event
    came back unresolved on the next refresh and the button looked like it did
    nothing.
    """
    admin_id = make_user(email="sec_resolver@example.com", role="super_admin", name="Resolver")
    auth = {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"}

    cursor = db.execute(
        "INSERT INTO official_chat_security_events (user_id, event_type, details) "
        "VALUES (NULL, 'TEST_EVENT', 'resolve me')"
    )
    db.commit()
    event_id = cursor.lastrowid

    resolved = client.post(f"/api/chat/admin/security/events/{event_id}/resolve", headers=auth)
    assert resolved.status_code == 200, resolved.get_json()

    row = db.execute(
        "SELECT resolved, resolved_by FROM official_chat_security_events WHERE id = ?",
        (event_id,),
    ).fetchone()
    assert row["resolved"] == 1
    assert row["resolved_by"] == admin_id

    listing = client.get("/api/chat/admin/security/events?limit=100", headers=auth)
    assert listing.status_code == 200
    event = next(e for e in listing.get_json()["data"] if e["id"] == event_id)
    assert event["resolved"] == 1


def test_admin_login_mints_token_from_live_role(client, db, make_user):
    """The token role must match users.role, the role the live guard re-checks.

    The login used to claim admins.role, so a differing row made sign-in succeed
    and then every panel call answer 403 "Admin session is out of date".
    """
    from werkzeug.security import generate_password_hash

    email = "panel_role@example.com"
    uid = make_user(email=email, role="admin", name="Panel Role")
    db.execute(
        "UPDATE users SET username = ?, password_hash = ? WHERE id = ?",
        ("panelrole", generate_password_hash("PanelPass123"), uid),
    )
    db.execute(
        "INSERT INTO admins (user_id, role, status) VALUES (?, 'support_admin', 'active')",
        (uid,),
    )
    db.commit()

    res = client.post(
        "/api/chat/admin/auth/login",
        json={"username": email, "password": "PanelPass123"},
    )
    assert res.status_code == 200, res.get_json()
    token = res.get_json()["data"]["token"]
    assert client.get(
        "/api/chat/admin/stats", headers={"Authorization": f"Bearer {token}"}
    ).status_code == 200


def test_admin_login_rejects_role_without_chat_panel_access(client, db, make_user):
    """A login that the live guard would reject must not hand out a token."""
    from werkzeug.security import generate_password_hash

    email = "warehouse_login@example.com"
    uid = make_user(email=email, role="warehouse_admin", name="Warehouse Admin")
    db.execute(
        "UPDATE users SET username = ?, password_hash = ? WHERE id = ?",
        ("warehouselogin", generate_password_hash("PanelPass123"), uid),
    )
    db.execute(
        "INSERT INTO admins (user_id, role, status) VALUES (?, 'warehouse_admin', 'active')",
        (uid,),
    )
    db.commit()

    res = client.post(
        "/api/chat/admin/auth/login",
        json={"username": email, "password": "PanelPass123"},
    )
    assert res.status_code == 403
    assert "token" not in (res.get_json().get("data") or {})


def test_admin_security_lists_tolerate_bad_pagination(client, db, make_user, mint_token):
    """Malformed limit/offset must fall back, not raise a 500."""
    admin_id = make_user(email="paging_admin@example.com", role="admin", name="Paging Admin")
    auth = {"Authorization": f"Bearer {mint_token(admin_id, role='admin', type='admin')}"}

    for path in (
        "/api/chat/admin/security/events",
        "/api/chat/admin/security/blocked",
        "/api/chat/admin/security/rate-limits",
    ):
        res = client.get(f"{path}?limit=abc&offset=-5", headers=auth)
        assert res.status_code == 200, (path, res.get_json())
        res = client.get(f"{path}?limit=9999&offset=abc", headers=auth)
        assert res.status_code == 200, (path, res.get_json())


def test_password_change_revokes_refresh_tokens(client, db):
    """Changing the password must kill existing refresh tokens, not just access."""
    registered = _register(client, "Password Rotator", f"rotator_{uuid.uuid4().hex[:8]}", "9865000991")
    auth = {"Authorization": f"Bearer {registered['chat_token']}"}

    changed = client.post(
        "/api/chat/auth/change-password",
        headers=auth,
        json={"current_password": "SecurityPass123", "new_password": "RotatedPass456"},
    )
    assert changed.status_code == 200, changed.get_json()

    assert client.post(
        "/api/chat/auth/refresh", json={"refresh_token": registered["refresh_token"]}
    ).status_code == 401
