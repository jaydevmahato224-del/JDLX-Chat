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


def test_scanner_probe_rate_limits_globally_lru_caps_and_avoids_sync_db(client, monkeypatch):
    from collections import OrderedDict
    import chat_app

    enqueued = []

    class FakeDisp:
        def submit(self, fn, *args, **kwargs):
            enqueued.append((fn, args))
            return True

    monkeypatch.setattr(chat_app, "_probe_log_state", OrderedDict())
    monkeypatch.setattr(chat_app, "_probe_global_window", [0, 0])
    monkeypatch.setattr(chat_app, "_PROBE_LOG_MAX_IPS", 12)
    monkeypatch.setattr(chat_app, "_PROBE_GLOBAL_MAX", 6)
    monkeypatch.setattr(chat_app, "_PROBE_PER_IP_MAX", 2)
    monkeypatch.setattr(chat_app, "_get_probe_db_dispatcher", lambda: FakeDisp())
    monkeypatch.setattr(
        chat_app,
        "get_db",
        lambda: (_ for _ in ()).throw(AssertionError("before_request must not open DB synchronously")),
    )

    # 20 distinct rotating IPs probing /.env: all get 403, map stays capped at 12,
    # and DB enqueue stops strictly at the global cap of 6 (never floods writer lock).
    for i in range(20):
        res = client.get(
            "/.env",
            headers={"User-Agent": "sqlmap/1.8"},
            environ_base={"REMOTE_ADDR": f"10.0.0.{i}"},
        )
        assert res.status_code == 403
        assert len(chat_app._probe_log_state) <= 12

    assert len(enqueued) == 6
    assert "10.0.0.0" not in chat_app._probe_log_state
    assert "10.0.0.19" in chat_app._probe_log_state
