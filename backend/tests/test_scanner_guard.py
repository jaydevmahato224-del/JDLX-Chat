"""Scanner/probe hardening: known scanner UAs and sensitive paths get a
bare 403 before any route runs; normal browser/app traffic is unaffected
and responses never advertise the server stack.
"""


def test_scanner_user_agents_are_blocked(client):
    for ua in (
        "Mozilla/5.0 (compatible; Nmap Scripting Engine; https://nmap.org)",
        "sqlmap/1.8.4#stable",
        "Nikto/2.5.0",
        "masscan/1.3",
    ):
        res = client.get("/api/chat/branding", headers={"User-Agent": ua})
        assert res.status_code == 403, ua


def test_sensitive_probe_paths_are_blocked(client):
    for path in ("/.env", "/.git/config", "/wp-admin/install.php", "/phpmyadmin/", "/actuator/env"):
        res = client.get(path, headers={"User-Agent": "Mozilla/5.0 Chrome"})
        assert res.status_code == 403, path


def test_normal_traffic_unaffected_and_no_server_banner(client):
    res = client.get(
        "/api/chat/branding",
        headers={"User-Agent": "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36"},
    )
    assert res.status_code == 200
    assert "Server" not in res.headers
