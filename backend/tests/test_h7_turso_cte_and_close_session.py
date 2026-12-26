"""Tests for H7 read-only WITH CTE classification and shared Turso close HTTP session."""

import threading

import database


def test_is_read_only_sql_classifies_with_ctes_safely():
    # Pure read CTEs (including write keywords inside quotes or comments) stay read-only.
    assert database._is_read_only_sql("WITH c AS (SELECT 1) SELECT * FROM c") is True
    assert database._is_read_only_sql("WITH c AS (SELECT 'DELETE FROM x' AS s) /* INSERT */ SELECT * FROM c") is True
    assert database._is_read_only_sql("-- UPDATE foo\nWITH c AS (VALUES (1, 2)) SELECT * FROM c") is True

    # Mutating CTEs MUST stay classified as writes (open tx & mark dirty).
    assert database._is_read_only_sql("WITH c AS (SELECT id FROM t) DELETE FROM t WHERE id IN (SELECT id FROM c)") is False
    assert database._is_read_only_sql("WITH c AS (SELECT 1) UPDATE t SET a = 1") is False
    assert database._is_read_only_sql("WITH c AS (SELECT 1) INSERT INTO t SELECT * FROM c") is False


def test_turso_close_reuses_shared_http_session_across_threads(monkeypatch):
    seen_sessions = []

    class FakeResp:
        status_code = 200
        def json(self):
            return {"results": []}

    shared = database._get_turso_close_session()
    assert shared is database._get_turso_close_session()

    orig_post = shared.post
    def spy_post(url, json=None, headers=None, timeout=None):
        seen_sessions.append(shared)
        return FakeResp()

    monkeypatch.setattr(shared, "post", spy_post)
    monkeypatch.setattr(
        database,
        "_get_turso_http_session",
        lambda: (_ for _ in ()).throw(AssertionError("close() must not allocate thread-local session")),
    )

    conn = object.__new__(database.TursoHttpConnection)
    conn._base_url = "https://turso.invalid"
    conn._initial_base_url = "https://turso.invalid"
    conn._auth_token = "tok"
    conn._baton = "baton-123"
    conn._in_tx = True
    conn._closed = False
    conn._timeout = (5, 12)

    t = threading.Thread(target=conn.close)
    t.start()
    t.join(timeout=2)
    assert seen_sessions == [shared]
    assert conn._closed is True
    assert orig_post is not None
