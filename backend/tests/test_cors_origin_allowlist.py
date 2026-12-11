"""Regression tests for the CORS / trusted-origin allowlist hardening.

A lookalike Vercel project (``jdlx-chat-evil.vercel.app``) must never be
treated as a trusted origin: with credentialed CORS and a
``SameSite=None; Secure`` refresh cookie, a prefix allowlist turns that into
a full account-takeover chain (attacker page -> POST /auth/refresh with
credentials -> fresh access token in the response body). Only exact deployed
origins may pass; preview deployments must be added explicitly.
"""

import uuid

import chat_routes


def _register_cookie_user(client, phone):
    uname = f"org_{uuid.uuid4().hex[:6]}"
    reg = client.post(
        "/api/chat/auth/register",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={
            "full_name": "Origin Guard",
            "username": uname,
            "phone": phone,
            "password": "CookiePass123",
        },
    )
    assert reg.status_code == 201, reg.get_json()
    return uname


def test_trusted_origin_helper_is_exact_match_only():
    allowed = [
        "https://jdlx-chat.vercel.app",
        "https://chat.jdlxmobile.in",
        "http://localhost:5177",
        "http://127.0.0.1:5177",
    ]
    for origin in allowed:
        assert chat_routes._is_allowed_chat_origin(origin) is True, origin

    rejected = [
        # The reported takeover vector: attacker-registrable lookalike.
        "https://jdlx-chat-evil.vercel.app",
        "https://jdlx-chat.vercel.app.evil.example",
        "https://jdlx-chat-anything.vercel.app",
        "https://jdlx-chat-git-feature-team.vercel.app",
        "https://evil.example",
        "https://jdlxmobile.in.evil.example",
        "not-a-url",
        "",
    ]
    for origin in rejected:
        assert chat_routes._is_allowed_chat_origin(origin) is False, origin


def test_refresh_rejects_lookalike_vercel_origin(client, db):
    _register_cookie_user(client, "9888200001")

    # Legitimate deployment origin refreshes fine (cookie jar holds the
    # HttpOnly refresh cookie from registration).
    ok_ref = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={},
    )
    assert ok_ref.status_code == 200, ok_ref.get_json()

    # The lookalike Vercel origin must be denied even though the cookie is
    # valid and would otherwise mint a fresh access token.
    evil_ref = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat-evil.vercel.app",
        },
        json={},
    )
    assert evil_ref.status_code == 403

    # Denial must not consume/rotate the session: the real origin still works.
    ok_again = client.post(
        "/api/chat/auth/refresh",
        headers={
            "X-Requested-With": "JDLXChat-Cookie",
            "X-Forwarded-Proto": "https",
            "Origin": "https://jdlx-chat.vercel.app",
        },
        json={},
    )
    assert ok_again.status_code == 200, ok_again.get_json()


def test_cors_preflight_never_echoes_lookalike_origin(client):
    evil = client.options(
        "/api/chat/branding",
        headers={
            "Origin": "https://jdlx-chat-evil.vercel.app",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert evil.headers.get("Access-Control-Allow-Origin") != "https://jdlx-chat-evil.vercel.app"

    legit = client.options(
        "/api/chat/branding",
        headers={
            "Origin": "https://jdlx-chat.vercel.app",
            "Access-Control-Request-Method": "GET",
        },
    )
    assert legit.headers.get("Access-Control-Allow-Origin") == "https://jdlx-chat.vercel.app"
