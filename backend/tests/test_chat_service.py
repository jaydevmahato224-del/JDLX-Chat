import json
import uuid
from urllib.parse import parse_qs, urlparse

import jwt
import pytest


def _chat_client(app_module):
    import chat_app

    chat_app.app.config.update(TESTING=True)
    return chat_app


def test_chat_service_is_chat_only(app_module):
    chat_app = _chat_client(app_module)
    with chat_app.app.test_client() as client:
        assert client.get("/").status_code == 200
        assert client.get("/api/health").get_json()["service"] == "jdlx-chat"

        # Storefront/warehouse/admin blueprints must not leak into this service.
        assert client.get("/api/products").status_code == 404
        assert client.get("/api/warehouse/orders").status_code == 404

        # Chat blueprint itself is present.
        response = client.post(
            "/api/chat/auth/login-mobile",
            json={
                "phone": f"99{uuid.uuid4().int % 10**8:08d}",
                "full_name": "Separate Chat User",
                "username": f"separate_{uuid.uuid4().hex[:10]}",
            },
        )
        assert response.status_code == 200
        assert response.get_json()["success"] is True


def test_chat_service_serves_db_backed_upload(app_module, db, monkeypatch, tmp_path):
    chat_app = _chat_client(app_module)
    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))
    filename = f"chat-service-{uuid.uuid4().hex}.png"
    payload = b"\x89PNG\r\n\x1a\nchat-service"
    db.execute(
        "INSERT OR REPLACE INTO uploaded_media (filename, mime_type, data) VALUES (?, ?, ?)",
        (filename, "image/png", payload),
    )
    db.commit()

    from media_signing import signed_media_url

    signed_path = signed_media_url(f"/static/uploads/{filename}")
    with chat_app.app.test_client() as client:
        # Unsigned unauthenticated requests must be rejected.
        assert client.get(f"/static/uploads/{filename}").status_code == 403

        response = client.get(signed_path)
        assert response.status_code == 200
        assert response.data == payload
        assert response.mimetype == "image/png"
        assert (tmp_path / filename).read_bytes() == payload

        cors_res = client.get(
            f"{signed_path}&download=1&filename=SavedPhoto.png",
            headers={"Origin": "https://chat.jdlxmobile.in"},
        )
        assert cors_res.status_code == 200
        assert cors_res.headers.get("Access-Control-Allow-Origin") == "https://chat.jdlxmobile.in"
        assert 'attachment; filename="SavedPhoto.png"' == cors_res.headers.get("Content-Disposition")
        assert "sandbox" in (cors_res.headers.get("Content-Security-Policy") or "")


@pytest.mark.parametrize("frontend", ["https://jdlx-chat.vercel.app", "jdlxchat://auth"])
def test_chat_oauth_handoff_returns_code_not_url_tokens(
    client, monkeypatch, frontend
):
    """Web and native redirects carry only a one-time code bound to PKCE."""
    from auth.oauth_handoff import challenge_for_verifier
    import chat_oauth

    email = f"web-oauth-{uuid.uuid4().hex[:8]}@example.com"
    verifier = "web-verifier-0123456789abcdefghijklmnopqrstuvwxyz"
    challenge = challenge_for_verifier(verifier)

    class FakeGoogleResponse:
        def __init__(self, payload):
            self.payload = payload

        def raise_for_status(self):
            return None

        def json(self):
            return self.payload

    exchanges = []

    def exchange(url, data, **kwargs):
        exchanges.append(data["redirect_uri"])
        return FakeGoogleResponse({"access_token": "google-access"})

    monkeypatch.setattr(chat_oauth.requests, "post", exchange)
    monkeypatch.setattr(
        chat_oauth.requests,
        "get",
        lambda *args, **kwargs: FakeGoogleResponse({
            "sub": f"google-{email}",
            "email": email,
            "email_verified": True,
            "name": "Web OAuth User",
            "picture": "",
        }),
    )

    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "chat-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_SECRET", "chat-client-secret")
    monkeypatch.setenv(
        "CHAT_GOOGLE_REDIRECT_URI",
        "https://jdlx-chat-production.up.railway.app/google/callback",
    )

    with client:
        registered = client.post("/api/chat/auth/register", json={
            "full_name": "Web OAuth User",
            "username": f"weboauth_{uuid.uuid4().hex[:10]}",
            "email": email,
            "phone": f"97{uuid.uuid4().int % 10**8:08d}",
            "password": "WebOAuthPass123",
        })
        assert registered.status_code == 201

        start_res = client.get(
            f"/login/google?flow=chat&frontend_url={frontend}&ref=ref&state_challenge={challenge}"
        )
        assert start_res.status_code == 302
        signed_state = parse_qs(urlparse(start_res.headers["Location"]).query)["state"][0]

        response = client.get("/google/callback", query_string={
            "state": signed_state,
            "code": "google-auth-code",
        })
        assert response.status_code == 302
        location = urlparse(response.headers["Location"])
        query = parse_qs(location.query)
        assert exchanges == ["https://jdlx-chat-production.up.railway.app/google/callback"]
        assert location.netloc == urlparse(frontend).netloc
        assert location.path == ("" if frontend.startswith("jdlxchat:") else "/login")
        assert "token" not in query
        assert "refresh" not in query
        assert "user" not in query
        assert query["code"][0]
        assert "official_chat_token" not in response.headers.get("Set-Cookie", "")

        headers = {} if frontend.startswith("jdlxchat:") else {
            "Origin": frontend, "X-Requested-With": "JDLXChat-Cookie",
        }
        exchanged = client.post("/api/chat/auth/exchange-handoff", headers=headers, json={
            "code": query["code"][0],
            "verifier": verifier,
        })
        assert exchanged.status_code == 200, exchanged.get_json()
        data = exchanged.get_json()["data"]
        assert data["chat_token"]
        if frontend.startswith("jdlxchat:"):
            assert data["refresh_token"]
        else:
            assert "refresh_token" not in data
            assert any("chat_refresh_token=" in cookie and "HttpOnly" in cookie
                       for cookie in exchanged.headers.getlist("Set-Cookie"))


def test_chat_google_start_is_chat_only_and_uses_configured_callback(
    client, monkeypatch
):
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "chat-client-id.apps.googleusercontent.com")
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_SECRET", "test-secret")
    monkeypatch.setenv(
        "CHAT_GOOGLE_REDIRECT_URI",
        "https://jdlx-chat-backend.onrender.com/google/callback",
    )
    with client:
        response = client.get(
            "/login/google?flow=chat"
            "&frontend_url=https://jdlx-chat.vercel.app"
            "&state_challenge=challenge-123"
        )
        assert response.status_code == 302
        location = urlparse(response.headers["Location"])
        query = parse_qs(location.query)
        assert location.netloc == "accounts.google.com"
        assert query["client_id"] == ["chat-client-id.apps.googleusercontent.com"]
        assert query["redirect_uri"] == [
            "https://jdlx-chat-backend.onrender.com/google/callback"
        ]
        assert query["state"][0].startswith(
            "chat|https://jdlx-chat.vercel.app|"
        )
        assert query["state"][0].endswith("|challenge-123")

        rejected = client.get("/login/google?flow=store")
        assert rejected.status_code == 400


def test_google_placeholder_config_and_railway_callback(client, monkeypatch):
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "<google-oauth-client-id>")
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_SECRET", "<google-oauth-client-secret>")
    monkeypatch.delenv("CHAT_GOOGLE_REDIRECT_URI", raising=False)
    monkeypatch.setenv("RAILWAY_PUBLIC_DOMAIN", "jdlx-chat-production.up.railway.app")
    monkeypatch.setenv("GOOGLE_REDIRECT_URI", "https://other.example/google/callback")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    for origin in ("jdlxchat://auth", "https://jdlx-chat.vercel.app"):
        response = client.get("/login/google", query_string={
            "frontend_url": origin, "state_challenge": "challenge-123",
        })
        location = urlparse(response.location)
        assert location.netloc == urlparse(origin).netloc
        assert parse_qs(location.query) == {"error": ["google_not_configured"]}

    monkeypatch.setenv("GOOGLE_CLIENT_ID", "test-service.apps.googleusercontent.com")
    monkeypatch.setenv("GOOGLE_CLIENT_SECRET", "service-secret")
    location = urlparse(client.get("/login/google").location)
    params = parse_qs(location.query)
    assert location.hostname == "accounts.google.com"
    assert params["client_id"] == ["test-service.apps.googleusercontent.com"]
    assert params["redirect_uri"] == ["https://jdlx-chat-production.up.railway.app/google/callback"]
    assert "service-secret" not in location.query

    # A partial chat override must not pick up the service-level secret.
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "other-client.apps.googleusercontent.com")
    assert "error=google_not_configured" in client.get("/login/google").location


def test_chat_realtime_token_is_scoped_to_user_and_rooms(app_module, monkeypatch):
    """Private-channel JWTs must not grant access to another user's topics."""
    import chat_routes

    chat_app = _chat_client(app_module)
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None)
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)

    def sign_in(client, label):
        response = client.post("/api/chat/auth/login-mobile", json={
            "phone": f"99{uuid.uuid4().int % 10**8:08d}",
            "full_name": f"{label} Realtime",
            "username": f"{label.lower()}_{uuid.uuid4().hex[:8]}",
        })
        assert response.status_code == 200, response.get_json()
        return response.get_json()["data"]

    with chat_app.app.test_client() as client:
        alice = sign_in(client, "Alice")
        headers = {"Authorization": f"Bearer {alice['chat_token']}"}
        unavailable = client.get("/api/chat/realtime-token", headers=headers)
        assert unavailable.status_code == 503

        monkeypatch.setenv("SUPABASE_JWT_SECRET", "test-realtime-secret-0123456789abcdef")
        bob = sign_in(client, "Bob")
        request = client.post(
            "/api/chat/friends/request",
            headers=headers,
            json={"target_user_id": bob["user"]["id"]},
        )
        assert request.status_code == 200
        accepted = client.post(
            "/api/chat/friends/respond",
            headers={"Authorization": f"Bearer {bob['chat_token']}"},
            json={"request_id": request.get_json()["data"]["request_id"], "action": "accept"},
        )
        assert accepted.status_code == 200
        room_id = accepted.get_json()["data"]["room_id"]

        response = client.get("/api/chat/realtime-token", headers=headers)
        assert response.status_code == 200
        data = response.get_json()["data"]
        claims = jwt.decode(
            data["token"],
            "test-realtime-secret-0123456789abcdef",
            algorithms=["HS256"],
            audience="authenticated",
        )
        assert claims["chat_user_id"] == alice["user"]["id"]
        assert claims["role"] == "authenticated"
        assert f"chat_user_{alice['user']['id']}" in claims["allowed_topics"]
        assert f"chat_room_{room_id}" in claims["allowed_topics"]
        assert f"chat_user_{bob['user']['id']}" not in claims["allowed_topics"]


def test_broadcast_worker_marks_messages_private_when_configured(monkeypatch):
    """A private Supabase channel ignores broadcasts without private=true."""
    import chat_routes

    captured = {}

    class FakeResponse:
        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    class FakeSession:
        def post(self, url, json=None, headers=None, timeout=None):
            captured["body"] = json
            captured["authorization"] = (headers or {}).get("Authorization")
            return FakeResponse()

    monkeypatch.setattr(chat_routes, "get_supabase_http_session", lambda: FakeSession())
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "test-realtime-secret-0123456789abcdef")
    chat_routes._dispatch_supabase_broadcast_worker([
        {"topic": "chat_room_7", "event": "new_message", "payload": {"id": 9}}
    ])
    assert captured["body"]["messages"][0]["private"] is True
    service_claims = jwt.decode(
        captured["authorization"].split(" ", 1)[1],
        "test-realtime-secret-0123456789abcdef",
        algorithms=["HS256"],
        audience="authenticated",
    )
    assert service_claims["role"] == "service_role"

    monkeypatch.delenv("SUPABASE_JWT_SECRET")
    chat_routes._dispatch_supabase_broadcast_worker([
        {"topic": "chat_room_7", "event": "new_message", "payload": {"id": 9}}
    ])
    assert "private" not in captured["body"]["messages"][0]
