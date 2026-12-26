"""Tests for H10 Vibe DB pooling, async stream close, and atomic multi-step writes."""

import sqlite3
from unittest.mock import MagicMock

import pytest

from vibe import b2_storage, db as vibe_db, migrations, routes as vibe_routes


def test_vibe_turso_pool_reuses_healthy_handle_and_closes_discarded_async(monkeypatch):
    monkeypatch.setattr(vibe_db, "_VIBE_POOL", {})
    monkeypatch.setattr(vibe_db, "_VIBE_ACTIVE_SEM", __import__("threading").BoundedSemaphore(2))
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "0")
    monkeypatch.setenv("VIBE_TURSO_DATABASE_URL", "libsql://vibe-h10.turso.io")
    monkeypatch.setenv("VIBE_TURSO_AUTH_TOKEN", "tok-h10")

    async_closes = []
    monkeypatch.setattr(
        vibe_db,
        "_destroy_vibe_stream_async",
        lambda base_url, token, baton: async_closes.append((base_url, baton)),
    )

    c1 = vibe_db.open_vibe_connection()
    c1._baton = "baton-1"
    c1.close()
    # Clean healthy connection is returned to pool (zero close HTTP call).
    assert async_closes == []

    c2 = vibe_db.open_vibe_connection()
    assert c2 is c1
    # Unhealthy connection is discarded and closed asynchronously.
    c2._healthy = False
    c2.close()
    assert len(async_closes) == 1
    assert async_closes[0][1] == "baton-1"


def test_vibe_turso_execute_transaction_rolls_back_on_error(monkeypatch):
    conn = vibe_db.VibeTursoConnection("libsql://vibe-h10.turso.io", "tok-h10")
    conn._fk_applied = True
    seen_pipelines = []

    def fake_post(reqs):
        seen_pipelines.append([r["stmt"]["sql"] for r in reqs])
        if len(seen_pipelines) == 1:
            return [{"type": "ok"}, {"type": "ok"}, {"type": "error", "error": {"message": "UNIQUE constraint failed"}}]
        return [{"type": "ok"}]

    monkeypatch.setattr(conn, "_post_pipeline", fake_post)
    with pytest.raises(sqlite3.IntegrityError):
        conn.execute_transaction([
            ("UPDATE vibe_tracks SET title = ? WHERE id = ?", ("A", "t1")),
            ("UPDATE vibe_tracks SET title = ? WHERE id = ?", ("B", "t2")),
        ])
    assert seen_pipelines[0][0] == "BEGIN"
    assert seen_pipelines[1] == ["ROLLBACK"]
    assert conn._in_tx is False


def test_vibe_turso_execute_transaction_retries_once_on_expired_stream_404(monkeypatch):
    conn = vibe_db.VibeTursoConnection("libsql://vibe-h10.turso.io", "tok-h10")
    conn._baton = "stale-baton"
    conn._fk_applied = True
    attempts = []

    def fake_post(reqs):
        attempts.append((conn._baton, [r["stmt"]["sql"] for r in reqs]))
        if len(attempts) == 1:
            conn._baton = None
            conn._fk_applied = False
            raise vibe_db.VibeDatabaseUnavailable("Vibe Turso stream expired (HTTP 404)")
        conn._baton = "fresh-baton"
        return [{"type": "ok"} for _ in reqs]

    monkeypatch.setattr(conn, "_post_pipeline", fake_post)
    conn.execute_transaction([("UPDATE vibe_tracks SET title = ? WHERE id = ?", ("Fresh", "t1"))])
    assert len(attempts) == 3  # 404 on stale -> fresh BEGIN+FK+stmt -> COMMIT
    assert attempts[0][0] == "stale-baton"
    assert attempts[1][0] is None
    assert attempts[1][1][0] == "PRAGMA foreign_keys = ON"
    assert attempts[2][1] == ["COMMIT"]
    assert conn._fk_applied is True
    assert conn._in_tx is False


def test_vibe_turso_invalid_json_marks_unhealthy(monkeypatch):
    conn = vibe_db.VibeTursoConnection("libsql://vibe-h10.turso.io", "tok-h10")

    class BadJsonResp:
        status_code = 200
        def json(self):
            raise ValueError("not json")

    monkeypatch.setattr(vibe_db, "_http_session", lambda: type("S", (), {"post": staticmethod(lambda *a, **kw: BadJsonResp())})())
    with pytest.raises(vibe_db.VibeDatabaseUnavailable, match="invalid JSON"):
        conn._post_pipeline([{"type": "execute", "stmt": {"sql": "SELECT 1"}}])
    assert conn._healthy is False
    assert vibe_db._VIBE_POOL_IDLE_TTL_S == 25.0


def test_admin_delete_track_deletes_db_before_b2_object(client, db, make_user, mint_token, tmp_path, monkeypatch):
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", str(tmp_path / "vibe_h10_del.db"))
    monkeypatch.setenv("VIBE_B2_KEY_ID", "k")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "s")
    monkeypatch.setenv("VIBE_B2_BUCKET", "b")
    monkeypatch.setenv("VIBE_B2_REGION", "eu-central-003")
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://s3.eu-central-003.backblazeb2.com")
    migrations.apply_migrations()

    admin_id = make_user(role="admin")
    db.execute("INSERT OR IGNORE INTO admin_permissions (admin_id, permission) VALUES (?, 'vibe.delete')", (admin_id,))
    db.commit()
    hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    vconn = vibe_db.open_vibe_connection()
    vconn.execute(
        """INSERT INTO vibe_tracks (
               id, title, duration_ms, audio_object_key, audio_mime_type, audio_size_bytes,
               audio_sha256, source_provider, source_track_id, status, is_active, created_at, updated_at
           ) VALUES ('track_h10_del', 'Del Me', 1000, 'tracks/2026/12/del.mp3', 'audio/mpeg', 100,
                     'abc', 'manual_upload', 's1', 'pending_review', 1, '2026-01-01', '2026-01-01')"""
    )
    vconn.execute(
        """INSERT INTO vibe_track_licenses (
               id, track_id, license_code, license_url, license_status,
               source_provider, source_landing_url, created_at, updated_at
           ) VALUES ('lic_h10_del', 'track_h10_del', 'cc0', 'https://creativecommons.org/publicdomain/zero/1.0/',
                     'unverified', 'manual_upload', 'https://jdlxmobile.in', '2026-01-01', '2026-01-01')"""
    )
    vconn.commit()
    vconn.close()

    events = []
    orig_exec_atomic = vibe_routes.execute_atomic

    def spy_atomic(conn, stmts):
        events.append("db_atomic_delete")
        return orig_exec_atomic(conn, stmts)

    def spy_b2_delete(_self, key):
        events.append(("b2_delete", key))
        return True

    monkeypatch.setattr(vibe_routes, "execute_atomic", spy_atomic)
    monkeypatch.setattr(b2_storage.BackblazeB2Client, "delete_object", spy_b2_delete)

    res = client.delete("/api/vibe/admin/tracks/track_h10_del", headers=hdr, json={"confirm": True})
    assert res.status_code == 200, res.get_json()
    assert events == ["db_atomic_delete", ("b2_delete", "tracks/2026/12/del.mp3")]
