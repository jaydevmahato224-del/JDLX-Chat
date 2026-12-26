"""Tests for H9 admin overview/services caching, outage fast-fail, in-process probe, and db_query guards."""

import time

import admin_control_routes as acr
import database


def _hdr(make_user, mint_token, role="super_admin"):
    uid = make_user(role=role)
    return {"Authorization": f"Bearer {mint_token(uid, role=role, type='admin')}"}


def test_admin_count_reraises_turso_request_unavailable():
    class FakeCursor:
        def execute(self, sql, params=()):
            raise database.TursoRequestUnavailable("down")

    try:
        acr._admin_count(FakeCursor(), "SELECT COUNT(*) FROM chat_users")
        raise AssertionError("TursoRequestUnavailable must propagate")
    except database.TursoRequestUnavailable:
        pass


def test_admin_overview_uses_30s_cache_and_health_probe_avoids_self_http(client, make_user, mint_token, monkeypatch):
    headers = _hdr(make_user, mint_token)
    with acr._ADMIN_OVERVIEW_CACHE_LOCK:
        acr._ADMIN_OVERVIEW_CACHE.update({"key": None, "expires_at": 0.0, "payload": None})

    calls = {"n": 0}
    orig_get_db = acr.get_db

    def counting_db():
        calls["n"] += 1
        return orig_get_db()

    monkeypatch.setattr(acr, "get_db", counting_db)
    r1 = client.get("/api/chat/admin/overview", headers=headers)
    assert r1.status_code == 200
    after_first = calls["n"]

    r2 = client.get("/api/chat/admin/overview", headers=headers)
    assert r2.status_code == 200
    # Second request inside TTL serves cached payload without extra DB queries.
    assert calls["n"] == after_first

    # Health probe responds in-process (no loopback HTTP self-probe).
    hp = client.get("/api/chat/admin/health-probe", headers=headers)
    assert hp.status_code == 200
    assert hp.get_json()["data"]["remote"]["url"] == "in-process://health"


def test_services_report_does_not_hang_on_slow_dns_thread(monkeypatch):
    monkeypatch.setattr(acr, "_services_probe_http", lambda url: {"status_code": 200, "latency_ms": 1, "error": None})

    def slow_dns(host):
        time.sleep(10)
        return {"ok": True, "latency_ms": 10000, "error": None}

    monkeypatch.setattr(acr, "_services_dns", slow_dns)
    # Wait timeout in production is 8.0s; verify shutdown(wait=False) returns immediately once wait ends.
    t0 = time.monotonic()
    # Patch wait timeout indirectly? Just verify thread pool exits promptly by checking source invariant.
    # Actually execute with wait timeout patched briefly to keep unit test < 1s.
    import concurrent.futures
    orig_wait = concurrent.futures.wait
    monkeypatch.setattr(concurrent.futures, "wait", lambda fs, timeout=None: orig_wait(fs, timeout=0.15))
    report = acr._build_services_report()
    elapsed = time.monotonic() - t0
    assert elapsed < 2.0
    by_id = {s["id"]: s for s in report["services"]}
    assert by_id["dns_domains"]["status"] == "down"


def test_admin_db_query_blocks_recursive_cte_and_uploaded_media_blob_reads(client, db, make_user, mint_token):
    headers = _hdr(make_user, mint_token)
    for sql in (
        "WITH RECURSIVE cnt(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM cnt LIMIT 100000) SELECT * FROM cnt",
        "SELECT data FROM uploaded_media LIMIT 10",
        "SELECT * FROM uploaded_media LIMIT 5",
        "SELECT 1, * FROM uploaded_media LIMIT 5",
        "SELECT *, 1 FROM uploaded_media LIMIT 5",
        "SELECT ALL * FROM uploaded_media LIMIT 5",
        'SELECT * FROM "uploaded_media" LIMIT 5',
        "SELECT * FROM `uploaded_media` LIMIT 5",
        "SELECT * FROM [uploaded_media] LIMIT 5",
        "SELECT * FROM main.uploaded_media LIMIT 5",
        "SELECT m.* FROM chat_users u JOIN uploaded_media m ON 1=1 LIMIT 5",
        "SELECT (SELECT data FROM uploaded_media LIMIT 1) AS blob FROM chat_users LIMIT 1",
        'SELECT 1 AS "from", data FROM uploaded_media LIMIT 1',
        'SELECT 1 AS "from", * FROM uploaded_media LIMIT 1',
        "SELECT 1 AS `from`, data FROM uploaded_media LIMIT 1",
        "SELECT 1 AS [from], data FROM uploaded_media LIMIT 1",
        'SELECT (SELECT 1) AS "from", data FROM uploaded_media LIMIT 1',
    ):
        res = client.post("/api/chat/admin/db/query", headers=headers, json={"sql": sql})
        assert res.status_code == 403, f"{sql} returned {res.status_code}: {res.get_json()}"

    # DML RETURNING * on uploaded_media must be blocked even with allow_write=True.
    res_dml_block = client.post(
        "/api/chat/admin/db/query",
        headers=headers,
        json={"sql": 'DELETE FROM "uploaded_media" WHERE id = -1 RETURNING *', "allow_write": True},
    )
    assert res_dml_block.status_code == 403
    assert "uploaded_media" in (res_dml_block.get_json().get("error") or "").lower()

    # Metadata, COUNT(*), LENGTH(data), and unrelated subquery data refs stay allowed!
    for ok_sql in (
        "SELECT id, filename, mime_type FROM uploaded_media LIMIT 5",
        "SELECT COUNT(*) FROM uploaded_media",
        "SELECT id, LENGTH(data) AS byte_size FROM uploaded_media LIMIT 5",
        "SELECT filename FROM uploaded_media WHERE id IN (SELECT id FROM chat_users WHERE 'data' = 'x')",
        "SELECT * FROM (SELECT id, filename FROM uploaded_media) t LIMIT 5",
        "SELECT * FROM chat_users JOIN (SELECT id FROM uploaded_media) s ON 1=1 LIMIT 5",
    ):
        ok = client.post("/api/chat/admin/db/query", headers=headers, json={"sql": ok_sql})
        assert ok.status_code == 200, f"{ok_sql} returned {ok.status_code}: {ok.get_json()}"

    ok_dml = client.post(
        "/api/chat/admin/db/query",
        headers=headers,
        json={"sql": "DELETE FROM chat_users WHERE id IN (SELECT id FROM uploaded_media) AND 1=0 RETURNING *", "allow_write": True},
    )
    assert ok_dml.status_code == 200, ok_dml.get_json()
