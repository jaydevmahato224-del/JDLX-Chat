"""Connected-services inventory endpoint (Admin Panel → Services).

The panel must show every connected provider (Vercel, Railway, database,
Supabase, Monetag, Start.io, TURN, push, Google OAuth, GitHub, DNS,
Sentry) with live reachability where a credential-free probe exists.
Hard requirements: admin auth, booleans/status only — a secret value set
in the environment must never appear in the response.
"""

import admin_control_routes


def _super_admin_headers(make_user, mint_token, email="services_admin@example.com"):
    admin_id = make_user(email=email, role="super_admin", name="Services Admin")
    return {"Authorization": f"Bearer {mint_token(admin_id, role='super_admin')}"}


EXPECTED_IDS = {
    "vercel_frontend", "railway_backend", "database", "supabase", "monetag_web",
    "startio_android", "turn_relay", "web_push", "fcm_push", "google_oauth",
    "github", "dns_domains", "sentry_frontend",
}


def _patch_probes(monkeypatch, *, http_code=200, dns_ok=True):
    def fake_http(url, timeout=5):
        code = 401 if "supabase.co" in url else http_code
        return {"status_code": code, "latency_ms": 12, "error": None if code else "URLError"}

    def fake_dns(host, timeout=3):
        return {"ok": dns_ok, "latency_ms": 3, "error": None if dns_ok else "gaierror"}

    monkeypatch.setattr(admin_control_routes, "_services_probe_http", fake_http)
    monkeypatch.setattr(admin_control_routes, "_services_dns", fake_dns)


def test_services_status_requires_admin(client):
    res = client.get("/api/chat/admin/services-status")
    assert res.status_code == 401


def test_services_status_shape_and_probe_mapping(client, make_user, mint_token, monkeypatch):
    _patch_probes(monkeypatch)
    headers = _super_admin_headers(make_user, mint_token)
    res = client.get("/api/chat/admin/services-status", headers=headers)
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["checkedAt"]
    ids = {s["id"] for s in data["services"]}
    assert EXPECTED_IDS <= ids
    by_id = {s["id"]: s for s in data["services"]}
    # 401 from Supabase REST means reachable-and-up (no anon key needed to answer).
    assert by_id["supabase"]["status"] == "up"
    assert by_id["vercel_frontend"]["status"] == "up"
    assert by_id["vercel_frontend"]["latencyMs"] == 12
    assert by_id["dns_domains"]["status"] == "up"
    # Test DB is a fresh current SQLite schema.
    assert by_id["database"]["status"] == "up"
    # SDK-side services cannot be probed from the server.
    assert by_id["startio_android"]["status"] == "unknown"
    assert by_id["sentry_frontend"]["status"] == "unknown"
    summary = data["summary"]
    assert summary["total"] == len(data["services"])
    assert summary["up"] + summary["down"] + summary["warning"] + summary["unknown"] == summary["total"]
    for entry in data["services"]:
        assert entry["name"] and entry["purpose"] and entry["limits"] and entry["upgrade"]
        assert entry["status"] in {"up", "down", "warning", "unknown"}


def test_services_status_down_when_probes_fail(client, make_user, mint_token, monkeypatch):
    _patch_probes(monkeypatch, http_code=None, dns_ok=False)
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_ID", "<google-oauth-client-id>")
    monkeypatch.setenv("CHAT_GOOGLE_CLIENT_SECRET", "<google-oauth-client-secret>")
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    monkeypatch.delenv("GOOGLE_CLIENT_SECRET", raising=False)
    headers = _super_admin_headers(make_user, mint_token, email="services_down@example.com")
    data = client.get("/api/chat/admin/services-status", headers=headers).get_json()["data"]
    by_id = {s["id"]: s for s in data["services"]}
    assert by_id["vercel_frontend"]["status"] == "down"
    assert by_id["railway_backend"]["status"] == "down"
    assert by_id["dns_domains"]["status"] == "down"
    assert by_id["google_oauth"]["status"] == "warning"


def test_services_status_never_leaks_secret_values(client, make_user, mint_token, monkeypatch):
    _patch_probes(monkeypatch)
    sentinels = {
        "SUPABASE_JWT_SECRET": "sentinel-supabase-secret",
        "TURN_SECRET": "sentinel-turn-secret",
        "FCM_SERVICE_ACCOUNT_JSON": "sentinel-fcm-json",
        "GOOGLE_CLIENT_SECRET": "sentinel-google-secret",
        "TURSO_AUTH_TOKEN": "sentinel-turso-token",
    }
    for key, value in sentinels.items():
        monkeypatch.setenv(key, value)
    headers = _super_admin_headers(make_user, mint_token, email="services_secrets@example.com")
    res = client.get("/api/chat/admin/services-status", headers=headers)
    assert res.status_code == 200
    body = res.get_data(as_text=True)
    for value in sentinels.values():
        assert value not in body
