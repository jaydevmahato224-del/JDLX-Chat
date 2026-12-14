"""Admin panel runtime controls: env overrides, maintenance mode,
registration toggle, ads placements, APK overrides, session/media limits.

Every control must default to the exact pre-existing behaviour when unset,
and writes must stay behind the established guards (config-admin for
settings, super-admin for env overrides and rate-limit disabling).
"""

import os
import uuid


def _hdr(make_user, mint_token, role="super_admin", email=None):
    uid = make_user(email=email or f"pc_{uuid.uuid4().hex[:8]}@example.com", role=role, name="Panel Controls Admin")
    return {"Authorization": f"Bearer {mint_token(uid, role=role, type='admin')}"}


def _reset_maintenance_cache():
    import chat_app

    chat_app._MAINTENANCE_CACHE.update({'enabled': False, 'message': '', 'expires_at': 0.0})


def test_registration_toggle_blocks_new_signups_only(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin")

    # Default (no DB row): gate open, validation proceeds as before.
    open_res = client.post("/api/chat/auth/register", json={})
    assert open_res.status_code == 400

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"registration_enabled": False},
    )
    assert saved.status_code == 200, saved.get_json()

    closed = client.post("/api/chat/auth/register", json={})
    assert closed.status_code == 403
    assert closed.get_json()["success"] is False

    closed_mobile = client.post("/api/chat/auth/login-mobile", json={})
    assert closed_mobile.status_code == 403

    # Branding mirrors the gate for the login UI.
    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["registration_enabled"] is False

    # Re-opening restores the historical flow immediately (uncached read).
    reopened = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"registration_enabled": True},
    )
    assert reopened.status_code == 200
    assert client.post("/api/chat/auth/register", json={}).status_code == 400


def test_maintenance_mode_gates_chat_api_but_not_admin(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin")
    _reset_maintenance_cache()

    assert client.get("/api/chat/ads-config").status_code == 200

    saved = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": True, "message": "Back soon"},
    )
    assert saved.status_code == 200, saved.get_json()
    _reset_maintenance_cache()

    blocked = client.get("/api/chat/ads-config")
    assert blocked.status_code == 503
    body = blocked.get_json()
    assert body["maintenance"] is True
    assert body["message"] == "Back soon"

    # Admin panel, health and branding stay reachable to switch it off again.
    assert client.get("/api/chat/admin/settings", headers=headers).status_code == 200
    assert client.get("/health").status_code == 200
    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["maintenance_enabled"] is True
    assert branding["maintenance_message"] == "Back soon"

    off = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": False},
    )
    assert off.status_code == 200
    _reset_maintenance_cache()
    assert client.get("/api/chat/ads-config").status_code == 200


def test_maintenance_mode_validation_and_guard(client, make_user, mint_token):
    support = _hdr(make_user, mint_token, role="support_admin")
    res = client.post(
        "/api/chat/admin/maintenance-mode", headers=support,
        json={"enabled": True},
    )
    assert res.status_code == 403

    headers = _hdr(make_user, mint_token, role="admin")
    bad = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": "yes"},
    )
    assert bad.status_code == 400


def test_env_override_runtime_and_restart_keys(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="super_admin")
    mgr = _hdr(make_user, mint_token, role="manager")
    had_turn = 'TURN_URLS' in os.environ
    prev_turn = os.environ.get('TURN_URLS')
    had_jwt = 'JWT_SECRET' in os.environ
    prev_jwt = os.environ.get('JWT_SECRET')
    try:
        # Manager may read masked presence but never write.
        assert client.get("/api/chat/admin/env-overrides", headers=mgr).status_code == 200
        assert client.post(
            "/api/chat/admin/env-overrides", headers=mgr,
            json={"key": "TURN_URLS", "value": "turn:example.com:3478"},
        ).status_code == 403

        # Runtime key: applies immediately via os.environ.
        saved = client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "TURN_URLS", "value": "turn:example.com:3478"},
        )
        assert saved.status_code == 200, saved.get_json()
        assert saved.get_json()["data"]["restart_required"] is False
        assert os.environ.get('TURN_URLS') == "turn:example.com:3478"

        # Restart key: stored + flagged, value never echoed back in full.
        secret = "panel-test-jwt-secret-value"
        saved_jwt = client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "JWT_SECRET", "value": secret},
        )
        assert saved_jwt.status_code == 200, saved_jwt.get_json()
        assert saved_jwt.get_json()["data"]["restart_required"] is True
        assert secret not in str(saved_jwt.get_json())

        listed = client.get("/api/chat/admin/env-overrides", headers=headers).get_json()["data"]["items"]
        by_key = {item["key"]: item for item in listed}
        assert by_key["TURN_URLS"]["source"] == "panel"
        assert by_key["JWT_SECRET"]["masked_value"].endswith(secret[-4:])
        assert secret not in str(listed)

        # Validation
        assert client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "NOPE_KEY", "value": "x"},
        ).status_code == 400
        assert client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "TURN_TTL", "value": "10"},
        ).status_code == 400

        # Delete restores the pre-override environment exactly.
        deleted = client.delete("/api/chat/admin/env-overrides/TURN_URLS", headers=headers)
        assert deleted.status_code == 200
        if had_turn:
            assert os.environ.get('TURN_URLS') == prev_turn
        else:
            assert 'TURN_URLS' not in os.environ
    finally:
        client.delete("/api/chat/admin/env-overrides/TURN_URLS", headers=headers)
        client.delete("/api/chat/admin/env-overrides/JWT_SECRET", headers=headers)
        if had_turn:
            os.environ['TURN_URLS'] = prev_turn
        else:
            os.environ.pop('TURN_URLS', None)
        if had_jwt:
            os.environ['JWT_SECRET'] = prev_jwt
        else:
            os.environ.pop('JWT_SECRET', None)


def test_ads_placements_and_apk_overrides_round_trip(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="super_admin")

    assert client.get("/api/chat/apk-release").get_json() == {}

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "ads_smartlink_url": "https://uplcm.com/4/99887766",
            "ads_inpage_zone": "11223344",
            "apk_version_name": "9.9.9",
            "apk_version_code": 99,
            "apk_min_version_code": 90,
            "apk_force_update": True,
            "apk_download_url": "https://jdlx-chat.vercel.app/downloads/official-chat.apk",
            "support_email": "help@jdlxmobile.in",
        },
    )
    assert saved.status_code == 200, saved.get_json()

    ads = client.get("/api/chat/ads-config").get_json()["data"]
    assert ads["smartlink_url"] == "https://uplcm.com/4/99887766"
    assert ads["inpage_zone"] == "11223344"

    apk = client.get("/api/chat/apk-release")
    assert apk.headers.get("Cache-Control") == "no-store"
    assert apk.get_json() == {
        "versionName": "9.9.9",
        "versionCode": 99,
        "minSupportedVersionCode": 90,
        "forceUpdate": True,
        "downloadUrl": "https://jdlx-chat.vercel.app/downloads/official-chat.apk",
    }

    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["support_email"] == "help@jdlxmobile.in"

    # Invalid placements are rejected and never written.
    bad = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"ads_smartlink_url": "https://evil.example.com/4/1"},
    )
    assert bad.status_code == 400
    bad_zone = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"ads_inpage_zone": "12a34"},
    )
    assert bad_zone.status_code == 400
    assert client.get("/api/chat/ads-config").get_json()["data"]["inpage_zone"] == "11223344"


def test_session_media_and_ratelimit_controls(client, make_user, mint_token):
    import chat_routes

    headers = _hdr(make_user, mint_token, role="super_admin")
    mgr = _hdr(make_user, mint_token, role="manager")

    # Defaults are the historical constants.
    assert chat_routes._access_token_ttl_seconds() == 24 * 3600
    assert chat_routes._media_limit_bytes('image') == 32 * 1024 * 1024
    assert chat_routes._rate_limits_disabled() is False

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "session_access_ttl_hours": 2,
            "session_refresh_ttl_days": 30,
            "media_image_max_mb": 5,
            "rate_limits_disabled": True,
        },
    )
    assert saved.status_code == 200, saved.get_json()
    assert chat_routes._access_token_ttl_seconds() == 2 * 3600
    assert chat_routes._refresh_token_ttl_seconds() == 30 * 86400
    assert chat_routes._media_limit_bytes('image') == 5 * 1024 * 1024
    assert chat_routes._rate_limits_disabled() is True

    # With limits disabled the DB-backed limiter allows everything.
    for _ in range(5):
        assert chat_routes.check_chat_rate_limit("panel_ctrl_probe", "user_1") is True

    # A manager (config-admin) may not disable rate limits.
    denied = client.post(
        "/api/chat/admin/settings", headers=mgr,
        json={"rate_limits_disabled": True},
    )
    assert denied.status_code == 403

    # Out-of-range values rejected, previous values untouched.
    bad = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"media_image_max_mb": 99},
    )
    assert bad.status_code == 400
    assert chat_routes._media_limit_bytes('image') == 5 * 1024 * 1024

    # Restore defaults so later module-level readers see historical values.
    client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "session_access_ttl_hours": 24,
            "session_refresh_ttl_days": 90,
            "media_image_max_mb": 32,
            "rate_limits_disabled": False,
        },
    )
