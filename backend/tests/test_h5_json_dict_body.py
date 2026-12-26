"""Tests for H5 safe dict-only JSON body parsing across all 4 route modules."""

import pytest


def _register_user(client, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": username,
            "username": username,
            "phone": phone,
            "email": f"{username}@example.com",
            "password": "StrongPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return {"Authorization": f"Bearer {res.get_json()['data']['chat_token']}"}


def _admin_headers(make_user, mint_token):
    admin_id = make_user(role="super_admin")
    return {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"}


@pytest.mark.parametrize("payload", [[], "hello", 123, True, None])
def test_non_dict_json_bodies_never_500_across_route_modules(client, make_user, mint_token, payload):
    user_hdr = _register_user(client, f"h5_{abs(hash(str(payload))) % 100000}", f"98775{abs(hash(str(payload))) % 100000:05d}")
    admin_hdr = _admin_headers(make_user, mint_token)

    checks = [
        # chat_routes.py
        ("POST", "/api/chat/auth/login", {}),
        ("POST", "/api/chat/friends/request", user_hdr),
        ("POST", "/api/chat/admin/broadcast", admin_hdr),
        # chat_innovation_routes.py
        ("PUT", "/api/chat/reconnect/settings", user_hdr),
        ("POST", "/api/chat/safety/check-url", user_hdr),
        ("POST", "/api/chat/statuses", user_hdr),
        # admin_control_routes.py
        ("POST", "/api/chat/admin/control/db/query", admin_hdr),
        # vibe/routes.py
        ("POST", "/api/vibe/admin/tracks/youtube/lookup", admin_hdr),
    ]
    for method, path, headers in checks:
        res = client.open(path, method=method, headers=headers, json=payload)
        assert res.status_code < 500, f"{method} {path} with {payload!r} returned {res.status_code}: {res.get_data(as_text=True)}"
