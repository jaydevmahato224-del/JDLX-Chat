"""Regression tests for HttpOnly refresh cookie auth, rotation, CSRF guard, and logout."""

import time
import uuid


def _cookie_headers(res):
    return res.headers.getlist("Set-Cookie")


def test_existing_cookie_recovers_after_db_outage_and_checkin_upgrade(client, db, monkeypatch):
    import chat_routes
    import database
    import migrations_boot

    headers = {"X-Requested-With": "JDLXChat-Cookie", "Origin": "https://chat.jdlxmobile.in"}
    reg = client.post("/api/chat/auth/register", headers=headers, json={
        "full_name": "Returning User",
        "username": f"return_{uuid.uuid4().hex[:6]}",
        "phone": "9888100009",
        "password": "CookiePass123",
    })
    assert reg.status_code == 201
    user_id = reg.get_json()["data"]["user"]["id"]
    db.execute("DROP TABLE chat_mood_checkins")
    db.commit()

    def unavailable():
        raise database.TursoRequestUnavailable("database timeout")

    with monkeypatch.context() as patch:
        patch.setattr(chat_routes, "get_db", unavailable)
        retry = client.post("/api/chat/auth/refresh", headers=headers, json={})
        assert retry.status_code == 503
        assert not any(c.startswith("chat_refresh_token=") for c in _cookie_headers(retry))

    assert migrations_boot.main() == 0
    refreshed = client.post("/api/chat/auth/refresh", headers=headers, json={})
    assert refreshed.status_code == 200
    token = refreshed.get_json()["data"]["chat_token"]
    session = client.get("/api/chat/auth/session", headers={"Authorization": f"Bearer {token}"})
    assert session.status_code == 200
    assert session.get_json()["data"]["user"]["id"] == user_id


def test_cookie_mode_sets_httponly_refresh_cookie_omits_body_token_and_rotates(client, db):
    uname = f"ck_{uuid.uuid4().hex[:6]}"
    reg = client.post(
        "/api/chat/auth/register",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={
            "full_name": "Cookie User",
            "username": uname,
            "phone": "9888100001",
            "password": "CookiePass123",
        },
    )
    assert reg.status_code == 201, reg.get_json()
    reg_data = reg.get_json()["data"]
    assert reg_data["chat_token"]
    assert "refresh_token" not in reg_data

    cookies = _cookie_headers(reg)
    refresh_cookie = next((c for c in cookies if c.startswith("chat_refresh_token=")), "")
    assert refresh_cookie
    assert "HttpOnly" in refresh_cookie
    assert "Secure" in refresh_cookie
    assert "SameSite=None" in refresh_cookie
    assert "Path=/api/chat/auth" in refresh_cookie

    # Cookie-based refresh without JSON body rotates the cookie and returns a new access token.
    ref = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={},
    )
    assert ref.status_code == 200, ref.get_json()
    ref_data = ref.get_json()["data"]
    assert ref_data["chat_token"]
    assert "refresh_token" not in ref_data
    assert any(c.startswith("chat_refresh_token=") for c in _cookie_headers(ref))

    # www.chat.jdlxmobile.in must be allowed for same-origin cookie refresh & CORS
    # so visitors on the www subdomain are never force-logged-out with 403.
    www_ref = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://www.chat.jdlxmobile.in",
        },
        json={},
    )
    assert www_ref.status_code == 200, www_ref.get_json()
    www_cors = client.get(
        "/api/chat/branding",
        headers={"Origin": "https://www.chat.jdlxmobile.in"},
    )
    assert www_cors.headers.get("Access-Control-Allow-Origin") == "https://www.chat.jdlxmobile.in"

    # Cross-origin cookie refresh / logout from untrusted Origin is blocked with 403.
    evil_ref = client.post(
        "/api/chat/auth/refresh",
        headers={"Origin": "https://evil.example"},
        json={},
    )
    assert evil_ref.status_code == 403

    evil_out = client.post(
        "/api/chat/auth/logout",
        headers={"Origin": "https://evil.example"},
        json={},
    )
    assert evil_out.status_code == 403

    # Cookie-only logout revokes server tokens and clears the cookie.
    time.sleep(1.1)
    out = client.post(
        "/api/chat/auth/logout",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={},
    )
    assert out.status_code == 200
    cleared = next((c for c in _cookie_headers(out) if c.startswith("chat_refresh_token=")), "")
    assert "chat_refresh_token=;" in cleared or 'chat_refresh_token=""' in cleared

    # Previously issued access token is now dead.
    assert client.get(
        "/api/chat/auth/session",
        headers={"Authorization": f"Bearer {ref_data['chat_token']}"},
    ).status_code == 401

    # Cookie was cleared so refresh now fails with 400 (missing refresh token).
    post_out_ref = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={},
    )
    assert post_out_ref.status_code in (400, 401)


def test_login_and_oauth_handoff_set_httponly_refresh_cookie(client, db):
    import chat_routes
    from auth.oauth_handoff import issue_handoff_code

    uname = f"ckl_{uuid.uuid4().hex[:6]}"
    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "Cookie Login",
            "username": uname,
            "phone": "9888100002",
            "password": "CookiePass123",
        },
    )
    assert reg.status_code == 201
    uid = reg.get_json()["data"]["user"]["id"]

    login_res = client.post(
        "/api/chat/auth/login",
        headers={"X-Requested-With": "JDLXChat-Cookie", "Origin": "https://chat.jdlxmobile.in"},
        json={"identifier": uname, "password": "CookiePass123"},
    )
    assert login_res.status_code == 200
    assert "refresh_token" not in login_res.get_json()["data"]
    assert any(c.startswith("chat_refresh_token=") for c in _cookie_headers(login_res))

    tok, ref = chat_routes.issue_chat_token(uid, None, "Cookie Login", uname, "customer")
    handoff_user = {"id": uid, "name": "Cookie Login", "username": uname, "refresh_token": ref}
    code = issue_handoff_code(db.cursor(), uid, handoff_user, tok, "")
    db.commit()

    ex = client.post(
        "/api/chat/auth/exchange-handoff",
        headers={"X-Requested-With": "JDLXChat-Cookie", "Origin": "https://jdlx-chat.vercel.app"},
        json={"code": code, "verifier": ""},
    )
    assert ex.status_code == 200
    ex_data = ex.get_json()["data"]
    assert ex_data["chat_token"] == tok
    assert "refresh_token" not in ex_data
    assert any(c.startswith("chat_refresh_token=") for c in _cookie_headers(ex))
    assert "password_hash" not in ex_data["user"]
    assert "security_pin_hash" not in ex_data["user"]


def test_oauth_never_emits_url_tokens_and_exchange_revalidates_user_status(client, db, monkeypatch):
    from urllib.parse import parse_qs, urlparse
    import chat_app
    import chat_oauth
    from auth.oauth_handoff import challenge_for_verifier, issue_handoff_code

    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "chat-client-id")

    # 1. Native deep-link OAuth without PKCE challenge must never redirect with token/user in URL.
    start_res = client.get("/login/google?flow=chat&frontend_url=jdlxchat://auth")
    assert start_res.status_code == 302
    start_loc = start_res.headers["Location"]
    assert start_loc.startswith("jdlxchat://auth")
    assert parse_qs(urlparse(start_loc).query).get("error") == ["pkce_required"]

    uname = f"pkce_{uuid.uuid4().hex[:6]}"
    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "PKCE User",
            "username": uname,
            "phone": "9888100003",
            "email": f"{uname}@example.com",
            "password": "PkcePass123",
        },
    )
    assert reg.status_code == 201
    uid = reg.get_json()["data"]["user"]["id"]

    with chat_app.app.test_request_context():
        handoff_res = chat_oauth._chat_handoff(
            "jdlxchat://auth",
            False,
            "",
            f"sub-{uname}",
            f"{uname}@example.com",
            "PKCE User",
            "",
        )
    assert handoff_res.status_code == 302
    handoff_loc = urlparse(handoff_res.headers["Location"])
    handoff_query = parse_qs(handoff_loc.query)
    assert "token" not in handoff_query
    assert "refresh" not in handoff_query
    assert "user" not in handoff_query
    assert handoff_query.get("error") == ["pkce_required"]
    assert "official_chat_token" not in handoff_res.headers.get("Set-Cookie", "")

    # 2. PKCE-bound code rejects missing/wrong verifier; disabled account fails closed even with valid verifier.
    verifier = "pkce-secret-verifier-0123456789abcdef"
    challenge = challenge_for_verifier(verifier)
    code_bad = issue_handoff_code(
        db.cursor(),
        uid,
        {"id": uid, "name": "Spoofed Name", "password_hash": "leak", "refresh_token": "ref-1"},
        "tok-1",
        challenge,
    )
    db.commit()
    wrong_ex = client.post(
        "/api/chat/auth/exchange-handoff",
        json={"code": code_bad, "verifier": "wrong-verifier"},
    )
    assert wrong_ex.status_code == 401

    # Fresh code returns DB-authoritative user fields (never stale/spoofed handoff JSON or password_hash).
    code_good = issue_handoff_code(
        db.cursor(),
        uid,
        {"id": uid, "name": "Spoofed Name", "password_hash": "leak", "refresh_token": "ref-2"},
        "tok-2",
        challenge,
    )
    db.commit()
    good_ex = client.post(
        "/api/chat/auth/exchange-handoff",
        json={"code": code_good, "verifier": verifier},
    )
    assert good_ex.status_code == 200
    returned_user = good_ex.get_json()["data"]["user"]
    assert returned_user["name"] == "PKCE User"
    assert "password_hash" not in returned_user

    # Locked user cannot redeem pending code.
    code_locked = issue_handoff_code(
        db.cursor(),
        uid,
        {"id": uid, "name": "PKCE User", "refresh_token": "ref-3"},
        "tok-3",
        challenge,
    )
    db.execute("UPDATE chat_users SET is_active = 0 WHERE id = ?", (uid,))
    db.commit()
    locked_ex = client.post(
        "/api/chat/auth/exchange-handoff",
        json={"code": code_locked, "verifier": verifier},
    )
    assert locked_ex.status_code == 403


def test_session_outage_stops_nested_retries_and_recovers_with_same_cookie(client, db, monkeypatch):
    import queue
    from unittest.mock import Mock

    import requests
    import chat_app
    import database

    headers = {"Origin": "https://jdlx-chat.vercel.app", "X-Requested-With": "JDLXChat-Cookie"}
    registration = client.post(
        "/api/chat/auth/register", headers=headers,
        json={"full_name": "Test Session", "username": "offline_session", "phone": "9888100066",
              "password": "SessionTest123"},
    )
    assert registration.status_code == 201
    with monkeypatch.context() as remote:
        remote.setattr(database, "USE_TURSO", True)
        remote.setattr(database, "TURSO_URL", "libsql://offline.invalid")
        remote.setattr(database, "_POOL", queue.LifoQueue())
        remote.setitem(chat_app._MAINTENANCE_CACHE, "expires_at", 0)
        http = Mock()
        http.post.side_effect = [requests.exceptions.Timeout(), Mock(status_code=429)]
        remote.setattr(database, "_get_turso_http_session", lambda: http)
        res = client.post("/api/chat/auth/refresh", headers=headers, json={})
        assert res.status_code == 503
        assert res.headers["Retry-After"] == "5"
        assert not _cookie_headers(res)
        assert http.post.call_count == 1
        assert 0 < http.post.call_args.kwargs["timeout"].total <= 12
        assert client.get("/api/chat/branding").status_code == 503
        assert http.post.call_count == 2

    assert client.post("/api/chat/auth/refresh", headers=headers, json={}).status_code == 200


def test_maintenance_and_rate_checks_use_the_same_deadline(monkeypatch):
    import pytest
    import database

    monkeypatch.setattr(database.time, "monotonic", lambda: 100)
    budget = database.TursoRequestBudget(12)
    monkeypatch.setattr(database.time, "monotonic", lambda: 110)
    assert budget.timeout((5, 12)).total == 2
    monkeypatch.setattr(database.time, "monotonic", lambda: 113)
    with pytest.raises(database.TursoRequestUnavailable):
        budget.timeout((5, 12))
