"""Local-first mailbox: server copies are purged once every participant
has fetched them. Devices are the archive; the server only holds
undelivered mail. These tests pin the window-intersection purge rule:
only the fetched range common to all participants may be deleted.
"""

import os
import time
import uuid
from datetime import datetime, timedelta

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


EXPIRED_OFFSET = -172800  # 2 days ago: beyond the 24h retention window


def _insert_message(db, room_id, user_id, media_url=None, offset_seconds=0):
    created = (datetime.utcnow() + timedelta(seconds=offset_seconds)).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    cursor = db.execute(
        """INSERT INTO official_chat_messages
           (room_id, user_id, sender_type, sender_name, message, media_url, created_at)
           VALUES (?, ?, 'user', 'U', ?, ?, ?)""",
        (room_id, user_id, "enc:v2:test", media_url, created),
    )
    db.commit()
    return cursor.lastrowid


def _fetch_ids(client, room_id, headers, params=None):
    res = client.get(
        f"/api/chat/rooms/{room_id}/messages",
        headers=headers,
        query_string=params or {},
    )
    assert res.status_code == 200, res.get_json()
    return [m["id"] for m in res.get_json()["data"]]


def _db_ids(db, room_id):
    rows = db.execute(
        "SELECT id FROM official_chat_messages WHERE room_id = ? ORDER BY id", (room_id,)
    ).fetchall()
    return [r["id"] for r in rows]


def test_dm_messages_purge_after_both_participants_fetch(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ids = [
        _insert_message(db, room, alice if i % 2 == 0 else bob, offset_seconds=EXPIRED_OFFSET + i)
        for i in range(5)
    ]

    # Sender-side fetch alone must not purge (receiver has not got them yet).
    assert _fetch_ids(client, room, _headers(alice)) == ids
    assert _db_ids(db, room) == ids

    # Receiver fetch hands over the same window -> all rows purged.
    assert _fetch_ids(client, room, _headers(bob)) == ids
    assert _db_ids(db, room) == []

    # Fresh messages stay inside the retention window even after both
    # fetch (edit/delete-for-everyone keep working shortly after delivery).
    fresh = _insert_message(db, room, alice, offset_seconds=0)
    assert _fetch_ids(client, room, _headers(alice)) == [fresh]
    assert _fetch_ids(client, room, _headers(bob)) == [fresh]
    assert _db_ids(db, room) == [fresh]


def test_window_intersection_purges_only_common_fetched_range(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    ids = [
        _insert_message(db, room, alice if i % 2 == 0 else bob, offset_seconds=EXPIRED_OFFSET + i)
        for i in range(10)
    ]

    newest = ids[-3:]
    assert _fetch_ids(client, room, _headers(alice), {"limit": 3}) == newest
    assert _db_ids(db, room) == ids, "nothing purged before Bob fetches"

    # Bob fetches the same newest window: only that range is common.
    assert _fetch_ids(client, room, _headers(bob), {"limit": 3}) == newest
    assert _db_ids(db, room) == ids[:-3], "older unfetched history must survive"

    # Bob paginates older, Alice has not: still nothing more purged.
    older = ids[-6:-3]
    assert _fetch_ids(client, room, _headers(bob), {"before_id": newest[0], "limit": 3}) == older
    assert _db_ids(db, room) == ids[:-3]

    # Alice paginates the same older window: intersection extends, purge follows.
    assert _fetch_ids(client, room, _headers(alice), {"before_id": newest[0], "limit": 3}) == older
    assert _db_ids(db, room) == ids[:-6]


def test_group_purges_only_after_every_member_fetched(client, db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    carol = _chat_user(db, "Carol")
    cursor = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type)
           VALUES (?, ?, ?, 'group')""",
        (alice, f"group-mailbox-{alice}-{bob}-{carol}", bob),
    )
    room = cursor.lastrowid
    for uid, role in ((alice, "admin"), (bob, "member"), (carol, "member")):
        db.execute(
            "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)",
            (room, uid, role),
        )
    db.commit()

    ids = [_insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET + i) for i in range(3)]

    assert _fetch_ids(client, room, _headers(alice)) == ids
    assert _fetch_ids(client, room, _headers(bob)) == ids
    assert _db_ids(db, room) == ids, "Carol has not fetched yet: mail must stay"

    assert _fetch_ids(client, room, _headers(carol)) == ids
    assert _db_ids(db, room) == []


def test_purged_media_blob_and_file_are_unlinked(client, db, tmp_path, monkeypatch):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)

    filename = "chat_mailbox_test_media.png"
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data) VALUES (?, ?, ?)",
        (filename, "image/png", b"fake-png-bytes"),
    )
    db.commit()
    (tmp_path / filename).write_bytes(b"fake-png-bytes")

    mid = _insert_message(
        db, room, alice, media_url=f"/static/uploads/{filename}", offset_seconds=EXPIRED_OFFSET
    )

    assert _fetch_ids(client, room, _headers(alice)) == [mid]
    assert _fetch_ids(client, room, _headers(bob)) == [mid]

    assert _db_ids(db, room) == []
    row = db.execute(
        "SELECT filename FROM uploaded_media WHERE filename = ?", (filename,)
    ).fetchone()
    assert row is None, "purged media blob row must be deleted"
    assert not (tmp_path / filename).exists(), "purged media disk file must be unlinked"
