"""Long-poll handlers must not hold a pooled DB connection while they sleep.

Production showed a room event poll at 44s and a send at 76s: every open chat
kept its connection for the whole long-poll, so the pool ran dry and other
requests built new Turso connections (no timeout on the handshake). The poll
loop now releases the connection before sleeping and re-acquires it after.
"""

import uuid

from chat_routes import issue_chat_token


def _chat_user(db, name):
    cursor = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return cursor.lastrowid


def _direct_room(db, user_a, user_b):
    cursor = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type)
           VALUES (?, ?, ?, 'direct')""",
        (user_a, f"direct-{user_a}-{user_b}", user_b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


def test_quiesce_ends_the_transaction_and_drops_a_dead_stream():
    from database import _quiesce_connection

    class Healthy:
        def __init__(self):
            self.commits = 0

        def commit(self):
            self.commits += 1

    healthy = Healthy()
    assert _quiesce_connection(healthy) is True
    assert healthy.commits == 1

    class RolledBack:
        def commit(self):
            raise ValueError(
                "Hrana: SQLite error: interactive transaction was rolled back "
                "because the stream was idle for too long"
            )

        def close(self):
            pass

    assert _quiesce_connection(RolledBack()) is False


def test_room_events_poll_survives_releasing_the_connection(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)

    # after_message_id far in the future: the poll sleeps through at least one
    # cycle, releasing and re-acquiring its connection each time.
    res = client.get(
        f"/api/chat/rooms/{room}/events?after_message_id=999&timeout=1",
        headers=_headers(alice),
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["messages"] == []


def test_social_events_poll_survives_releasing_the_connection(client, db):
    alice = _chat_user(db, "Alice")

    headers = _headers(alice)
    first = client.get("/api/chat/social/events?timeout=1", headers=headers)
    assert first.status_code == 200, first.get_json()
    revision = first.get_json()["data"]["revision"]

    # Nothing changes, so the poll loops (releasing its connection) until the
    # deadline and answers with the same revision.
    res = client.get(f"/api/chat/social/events?timeout=1&since={revision}", headers=headers)
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"]["revision"] == revision


def test_social_poll_omits_only_unchanged_lists_for_opted_in_clients(client, db):
    alice, bob = _chat_user(db, "Alice"), _chat_user(db, "Bob")
    headers = _headers(alice)
    db.execute(
        "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'pending')",
        (bob, alice),
    )
    db.commit()
    endpoint = "/api/chat/social/events"
    legacy = client.get(endpoint, headers=headers).get_json()["data"]
    assert "roster" not in legacy
    assert legacy["incoming_requests"][0]["user_id"] == bob
    first = client.get(endpoint + "?roster=initial", headers=headers).get_json()["data"]
    assert first["incoming_requests"] == legacy["incoming_requests"]
    query = endpoint + "?roster=" + first["roster"]
    compact = client.get(query, headers=headers).get_json()["data"]
    assert compact["roster_unchanged"] and compact["pending_count"] == 1
    assert not {"friends", "incoming_requests", "outgoing_requests"}.intersection(compact)
    assert compact["revision"] == first["revision"]
    assert client.get(query, headers=_headers(bob)).get_json()["data"]["outgoing_requests"]

    db.execute("UPDATE chat_users SET name = 'Bobby' WHERE id = ?", (bob,))
    db.commit()
    renamed = client.get(query, headers=headers).get_json()["data"]
    assert renamed["incoming_requests"][0]["name"] == "Bobby"
    assert renamed["roster"] != first["roster"]
    db.execute("UPDATE official_chat_friend_requests SET status = 'accepted' WHERE sender_id = ?", (bob,))
    room = _direct_room(db, alice, bob)
    accepted = client.get(endpoint + "?roster=" + renamed["roster"], headers=headers).get_json()["data"]
    assert accepted["friends"][0]["friend_id"] == bob
    assert accepted["incoming_requests"] == [] and accepted["pending_count"] == 0

    send = client.post(f"/api/chat/rooms/{room}/messages", headers=_headers(bob), json={"message": "Hi"})
    assert send.get_json()["success"]
    changed = client.get(endpoint + "?roster=" + accepted["roster"], headers=headers).get_json()["data"]
    assert changed["roster_unchanged"]
    assert changed["revision"] != accepted["revision"]
    assert changed["unread_messages"] > accepted["unread_messages"]


def test_warm_pool_once_drains_finite_and_never_loops(monkeypatch):
    import queue
    import time
    import database

    class CleanConn:
        def __init__(self):
            self._discarded = False
            self._released_at = time.monotonic()
            self._needs_quiesce = True
            self.commits = 0

        def commit(self):
            self.commits += 1
            self._needs_quiesce = False

        def close(self):
            pass

    pool = queue.LifoQueue(maxsize=8)
    c1, c2 = CleanConn(), CleanConn()
    pool.put(c1)
    pool.put(c2)

    monkeypatch.setattr(database, "_POOL", pool)
    monkeypatch.setattr(database, "_POOL_WARM_MIN", 2)
    monkeypatch.setattr(database, "_create_turso_connection", lambda: CleanConn())

    database._warm_pool_once()
    assert c1.commits == 1
    assert c2.commits == 1
    assert pool.qsize() == 2

    # Second pass: idle already-quiesced connections must not re-commit.
    database._warm_pool_once()
    assert c1.commits == 1
    assert c2.commits == 1
    assert pool.qsize() == 2


def test_chat_schema_is_current_tracks_chat_tables(monkeypatch, tmp_path):
    import sqlite3
    import database

    path = str(tmp_path / "schema_probe.db")
    monkeypatch.setattr(database, "DATABASE_PATH", path)
    monkeypatch.setattr(database, "USE_TURSO", False)

    # Empty DB: probe reports False.
    conn = sqlite3.connect(path)
    conn.close()
    assert database.chat_schema_is_current() is False

    # After init_db(): probe reports True.
    database.init_db()
    assert database.chat_schema_is_current() is True


def test_boot_migration_repairs_missing_broadcast_columns(db):
    import database
    import migrations_boot

    notice = db.execute(
        "INSERT INTO official_chat_notifications(user_id, title, message) VALUES (1, 'Earlier', 'Keep this notice')"
    ).lastrowid
    db.commit()
    for column in ("sender_id", "broadcast_type"):
        db.execute(f"ALTER TABLE official_chat_notifications DROP COLUMN {column}")
        db.commit()
        assert database.chat_schema_is_current() is False
        assert migrations_boot.main() == 0
        assert database.chat_schema_is_current() is True
    row = db.execute(
        "SELECT message, sender_id, broadcast_type FROM official_chat_notifications WHERE id = ?", (notice,)
    ).fetchone()
    assert tuple(row) == ("Keep this notice", None, "direct")


def test_checkin_upgrade_avoids_full_init_and_preserves_data(db, monkeypatch):
    import database
    import migrations_boot

    def unexpected_init():
        raise AssertionError("A check-in upgrade must not run the full database setup")

    monkeypatch.setattr(database, "init_db", unexpected_init)
    user_id = _chat_user(db, "Before upgrade")
    db.execute("DROP TABLE chat_mood_checkins")
    db.commit()
    assert not database.chat_schema_is_current()
    assert migrations_boot.main() == 0
    assert database.chat_schema_is_current()
    assert db.execute("SELECT name FROM chat_users WHERE id = ?", (user_id,)).fetchone()[0] == "Before upgrade"

    db.execute("INSERT INTO chat_mood_checkins(user_id, timezone) VALUES (?, 'Asia/Kolkata')", (user_id,))
    db.execute("DROP INDEX idx_chat_mood_zone")
    db.commit()
    assert not database.chat_schema_is_current()
    assert migrations_boot.main() == 0
    assert database.chat_schema_is_current()
    assert db.execute("SELECT timezone FROM chat_mood_checkins WHERE user_id = ?", (user_id,)).fetchone()[0] == "Asia/Kolkata"


def test_boot_probe_timeout_does_not_trigger_full_init(db, monkeypatch):
    import database
    import migrations_boot
    import pytest

    class TimedOutProbe:
        def cursor(self):
            raise TimeoutError("metadata unavailable")

        def close(self):
            pass

    monkeypatch.setattr(database, "_open_connection", TimedOutProbe)
    monkeypatch.setattr(database, "init_db", lambda: pytest.fail("unexpected full migration"))
    with pytest.raises(TimeoutError, match="metadata unavailable"):
        migrations_boot.main()


def test_deploy_readiness_requires_healthy_db(client, monkeypatch):
    import chat_app

    for state in ("timeout", "busy", "unreachable", "ok"):
        monkeypatch.setattr(chat_app, "_probe_health_db", lambda: state)
        assert client.get("/api/health").status_code == 200
        ready = client.get("/api/health/ready")
        assert ready.status_code == (200 if state == "ok" else 503)
        assert ready.get_json()["database"] == state


def test_health_returns_degraded_without_hanging_on_db_timeout(monkeypatch):
    import threading
    import chat_app

    chat_app.app.config.update(TESTING=True)
    monkeypatch.setattr(chat_app, "USE_TURSO", True)
    monkeypatch.setattr(chat_app, "_HEALTH_PROBE_TIMEOUT_S", 0.05)
    monkeypatch.setattr(chat_app, "_HEALTH_PROBE_SEM", threading.Semaphore(2))

    unblock = threading.Event()

    def slow_open():
        unblock.wait(timeout=1.0)
        raise RuntimeError("timed out")

    monkeypatch.setattr(chat_app, "_open_connection", slow_open)
    try:
        with chat_app.app.test_client() as client:
            res = client.get("/api/health")
            assert res.status_code == 200
            data = res.get_json()
            assert data["service"] == "jdlx-chat"
            assert data["status"] == "degraded"
            assert data["database"] == "timeout"
    finally:
        unblock.set()


def test_chat_token_required_retries_transient_db_error(client, db, monkeypatch):
    import chat_routes

    alice = _chat_user(db, "Alice")
    headers = _headers(alice)
    real_get_db = chat_routes.get_db
    calls = {"count": 0}

    class FlakyAuthConn:
        def __init__(self, inner):
            self._inner = inner

        def __getattr__(self, name):
            return getattr(self._inner, name)

        def execute(self, sql, params=()):
            if "SELECT role, is_active, min_token_iat" in sql and calls["count"] == 0:
                calls["count"] += 1
                raise ValueError(
                    "Hrana: `stream error: interactive transaction was rolled back "
                    "because the stream was idle for too long`"
                )
            return self._inner.execute(sql, params)

    monkeypatch.setattr(chat_routes, "get_db", lambda: FlakyAuthConn(real_get_db()))
    res = client.get("/api/chat/conversations", headers=headers)
    assert res.status_code == 200, res.get_json()
    assert calls["count"] == 1
