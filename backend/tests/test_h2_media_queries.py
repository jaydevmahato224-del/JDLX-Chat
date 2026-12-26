"""Tests for H2 batched status-media auth (no N+1) and chunked orphan upload sweep."""

import chat_app
import chat_routes


def _make_user(db, username, phone):
    cur = db.execute(
        """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, role, is_active)
           VALUES (?, ?, ?, ?, 'hash', 'other', 'customer', 1)""",
        (username, username, phone, f"{username}@example.com"),
    )
    db.commit()
    return int(cur.lastrowid)


def test_media_auth_batches_status_blocks_and_friends_without_n_plus_1(db, monkeypatch):
    viewer = _make_user(db, "h2_viewer", "9877300001")
    authors = [_make_user(db, f"h2_auth_{i}", f"987730001{i}") for i in range(6)]
    filename = "chat_h2_status_shared.png"
    media_url = f"/static/uploads/{filename}"

    for author in authors:
        db.execute(
            """INSERT INTO chat_statuses (user_id, status_type, media_url, visibility, audience_ids_json, expires_at)
               VALUES (?, 'image', ?, 'friends', '[]', datetime('now', '+1 day'))""",
            (author, media_url),
        )
    # Viewer is blocked by authors[0..4] and accepted friend with authors[5].
    for blocked_author in authors[:5]:
        db.execute("INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)", (blocked_author, viewer))
        db.execute(
            "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
            (blocked_author, viewer),
        )
    db.execute(
        "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
        (authors[5], viewer),
    )
    db.commit()

    executed_sql = []
    orig_exec = chat_app._execute_ignoring_missing_schema

    def spy_exec(conn, sql, params=()):
        executed_sql.append(sql)
        return orig_exec(conn, sql, params)

    monkeypatch.setattr(chat_app, "_execute_ignoring_missing_schema", spy_exec)
    assert chat_app._is_user_authorized_for_media(db, viewer, filename) is True

    block_queries = [s for s in executed_sql if "FROM chat_blocks" in s]
    friend_queries = [s for s in executed_sql if "FROM official_chat_friend_requests" in s]
    assert len(block_queries) == 1
    assert len(friend_queries) == 1


def test_orphan_sweep_deletes_in_chunks_and_commits_per_chunk(db, monkeypatch, tmp_path):
    stale_names = [f"chat_h2_stale_{i:02d}.png" for i in range(45)]
    for name in stale_names:
        db.execute(
            "INSERT INTO uploaded_media (filename, mime_type, data, created_at) VALUES (?, 'image/png', ?, datetime('now', '-10 days'))",
            (name, b"x"),
        )
        (tmp_path / name).write_bytes(b"x")
    db.commit()

    commits = []

    class TrackingConn:
        def cursor(self):
            return db.cursor()

        def commit(self):
            commits.append(True)
            return db.commit()

        def rollback(self):
            return db.rollback()

        def close(self):
            pass

    monkeypatch.setattr(chat_routes, "get_db", lambda: TrackingConn())
    chat_routes._chat_upload_sweep["running"] = True
    chat_routes._run_orphaned_chat_uploads_sweep(str(tmp_path))

    # 45 stale files in chunks of 20 => 3 chunk commits (20 + 20 + 5), not 1 huge lock.
    assert len(commits) == 3
    remaining = db.execute("SELECT COUNT(*) FROM uploaded_media WHERE filename LIKE 'chat_h2_stale_%'").fetchone()[0]
    assert remaining == 0
    assert not any((tmp_path / name).exists() for name in stale_names)
    assert chat_routes._chat_upload_sweep["running"] is False
