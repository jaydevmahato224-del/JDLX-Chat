"""Start.io ads remote toggles: fail-closed public config, admin-only writes.

Ads must stay OFF until a config admin explicitly enables them. The public
route exposes only booleans — no App ID, no user data — and a non-admin (or a
malformed value) can never turn advertising on.
"""


def _super_admin_headers(make_user, mint_token, email="ads_admin@example.com"):
    admin_id = make_user(email=email, role="super_admin", name="Ads Admin")
    return {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin')}"}


def test_ads_config_defaults_fail_closed(client):
    res = client.get("/api/chat/ads-config")
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data == {
        "ads_enabled": False,
        "ads_banner_enabled": False,
        "ads_native_enabled": False,
        "smartlink_url": "",
        "inpage_zone": "",
    }
    # Short shared cache like /branding; kill-switch latency stays bounded.
    assert res.headers.get("Cache-Control") == "public, max-age=300"


def test_ads_config_admin_toggle_round_trip(client, make_user, mint_token):
    headers = _super_admin_headers(make_user, mint_token)

    # Enable everything via the existing admin settings POST.
    res = client.post(
        "/api/chat/admin/settings",
        headers=headers,
        json={"ads_enabled": True, "ads_banner_enabled": "true", "ads_native_enabled": True},
    )
    assert res.status_code == 200

    public = client.get("/api/chat/ads-config").get_json()["data"]
    assert public == {
        "ads_enabled": True,
        "ads_banner_enabled": True,
        "ads_native_enabled": True,
        "smartlink_url": "",
        "inpage_zone": "",
    }

    # Admin GET surfaces the same string values for the panel toggles.
    admin_view = client.get("/api/chat/admin/settings", headers=headers).get_json()["data"]
    assert admin_view["ads_enabled"] == "true"
    assert admin_view["ads_banner_enabled"] == "true"
    assert admin_view["ads_native_enabled"] == "true"

    # Kill-switch: disabling the master flag reads back immediately on the
    # next (uncached) read path and the admin view agrees.
    res = client.post("/api/chat/admin/settings", headers=headers, json={"ads_enabled": False})
    assert res.status_code == 200
    public = client.get("/api/chat/ads-config").get_json()["data"]
    assert public["ads_enabled"] is False
    assert public["ads_banner_enabled"] is True


def test_ads_config_rejects_invalid_values(client, make_user, mint_token):
    headers = _super_admin_headers(make_user, mint_token, email="ads_invalid@example.com")
    for bad in ("yes", 1, None, ["true"], {"on": True}):
        res = client.post(
            "/api/chat/admin/settings",
            headers=headers,
            json={"ads_enabled": bad},
        )
        assert res.status_code == 400, bad
    # Nothing was written by the rejected payloads.
    public = client.get("/api/chat/ads-config").get_json()["data"]
    assert public["ads_enabled"] is False


def test_ads_config_cannot_be_enabled_by_non_admin(client, make_user, mint_token):
    # A plain support admin can read settings but the config-admin guard on
    # POST must reject the write (mirrors the branding protection tests).
    support_id = make_user(email="ads_support@example.com", role="support_admin", name="Support")
    support_headers = {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"}
    res = client.post(
        "/api/chat/admin/settings",
        headers=support_headers,
        json={"ads_enabled": True},
    )
    assert res.status_code == 403
    public = client.get("/api/chat/ads-config").get_json()["data"]
    assert public["ads_enabled"] is False


def test_ads_config_never_exposes_app_id_or_secrets(client, make_user, mint_token):
    headers = _super_admin_headers(make_user, mint_token, email="ads_keys@example.com")
    client.post("/api/chat/admin/settings", headers=headers, json={"ads_enabled": True})
    body = client.get("/api/chat/ads-config").get_json()
    assert set(body["data"].keys()) == {
        "ads_enabled",
        "ads_banner_enabled",
        "ads_native_enabled",
        "smartlink_url",
        "inpage_zone",
    }
    assert "211283103" not in str(body)
