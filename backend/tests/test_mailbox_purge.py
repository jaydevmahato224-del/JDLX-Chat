"""Mailbox retention requires exact, versioned, per-session local saves."""

import hashlib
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


def _fetch(client, room, headers, **params):
    res = client.get(f"/api/chat/rooms/{room}/messages", headers=headers, query_string=params)
    assert res.status_code == 200
    return res.get_json()["data"]


def _confirm(client, room, headers, messages, digest=None, status=200):
    saved = [{"id": m["id"], "version": m["archive_version"], "media_sha256": digest}
             for m in messages]
    res = client.post(f"/api/chat/rooms/{room}/saved", headers=headers, json={"saved": saved})
    assert res.status_code == status
    if status == 200:
        return res.get_json()["data"]["saved"]


def _payload_ids(db, room):
    return [r["id"] for r in db.execute(
        "SELECT id FROM official_chat_messages WHERE room_id = ? AND message != '' ORDER BY id", (room,)
    )]


def test_read_and_legacy_fetch_ranges_never_authorize_purge(client, db):
    alice, bob = _chat_user(db, "Alice"), _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    a, b = _headers(alice), _headers(bob)
    mid = _insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET)
    for uid in (alice, bob):
        db.execute("INSERT INTO official_chat_room_deliveries VALUES (?, ?, ?, ?)", (room, uid, mid, mid))
    db.commit()
    first = _fetch(client, room, a)
    res = client.get(f"/api/chat/rooms/{room}/events?timeout=1", headers=b)
    assert res.get_json()["data"]["messages"][0]["id"] == mid
    second = _fetch(client, room, b)
    assert _payload_ids(db, room) == [mid]
    _confirm(client, room, a, first)
    assert _payload_ids(db, room) == [mid]
    _confirm(client, room, b, second)
    assert _payload_ids(db, room) == []
    marker = _fetch(client, room, a)[0]
    assert marker["archived"] == 1 and marker["id"] == mid
    assert not marker["message"] and not marker["media_url"] and "archive_version" not in marker
    assert _confirm(client, room, b, second) == []
    # The lightweight row still supports reactions and explicit deletion.
    assert client.delete(f"/api/chat/messages/{mid}?scope=everyone", headers=a).status_code == 200
    assert _fetch(client, room, b)[0]["deleted"] == 1


def test_only_confirmed_rows_in_overlapping_pages_are_archived(client, db):
    alice, bob = _chat_user(db, "Alice"), _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    a, b = _headers(alice), _headers(bob)
    ids = [_insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET+i) for i in range(8)]
    fresh = _insert_message(db, room, bob)
    newest = _fetch(client, room, a, limit=3)
    previous = _fetch(client, room, a, before_id=newest[0]["id"], limit=3)
    all_rows = _fetch(client, room, b)
    _confirm(client, room, a, newest + previous[::2])
    _confirm(client, room, b, all_rows)
    assert _payload_ids(db, room) == ids[:3] + [ids[4], fresh]
    assert len(_fetch(client, room, a, before_id=newest[0]["id"], limit=3)) == 3
    _confirm(client, room, a, [previous[1]])
    assert _payload_ids(db, room) == ids[:3] + [fresh]


def test_group_waits_for_all_devices_and_rejects_outsiders(client, db):
    alice, bob, carol = [_chat_user(db, n) for n in ("A", "B", "C")]
    room = db.execute("""INSERT INTO official_chat_rooms (user_id, room_key, room_type)
                         VALUES (?, ?, 'group')""", (alice, "group-mailbox")).lastrowid
    for uid in (alice, bob, carol):
        db.execute("INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, 'member')",
                   (room, uid))
    db.commit()
    mid = _insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET)
    devices = [_headers(uid) for uid in (alice, bob, carol, bob)]
    rows = _fetch(client, room, devices[0])
    _confirm(client, room, _headers(_chat_user(db, "Outsider")), rows, status=403)
    for headers in devices[:-1]:
        assert _confirm(client, room, headers, rows) == [mid]
        assert _payload_ids(db, room) == [mid]
    _confirm(client, room, devices[-1], rows)
    assert _payload_ids(db, room) == []


def test_edit_invalidates_earlier_saves(client, db):
    alice, bob = _chat_user(db, "Alice"), _chat_user(db, "Bob")
    room = _direct_room(db, alice, bob)
    a, b = _headers(alice), _headers(bob)
    mid = _insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET)
    old = _fetch(client, room, a)
    _confirm(client, room, a, old)
    db.execute("UPDATE official_chat_messages SET message = 'enc:v2:updated' WHERE id = ?", (mid,))
    db.commit()
    assert _confirm(client, room, b, old) == []
    revised = _fetch(client, room, b)
    _confirm(client, room, b, revised)
    assert _payload_ids(db, room) == [mid]
    _confirm(client, room, a, revised)
    assert _payload_ids(db, room) == []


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

    a, b = _headers(alice), _headers(bob)
    rows = _fetch(client, room, a)
    digest = hashlib.sha256(b"fake-png-bytes").hexdigest()
    assert _confirm(client, room, a, rows, digest) == [mid]
    assert _confirm(client, room, b, _fetch(client, room, b)) == []
    assert _confirm(client, room, b, rows, "0" * 64) == []
    assert client.get(rows[0]["media_url"]).status_code == 200
    assert _payload_ids(db, room) == [mid]
    assert _confirm(client, room, b, rows, digest) == [mid]
    assert _payload_ids(db, room) == []
    row = db.execute(
        "SELECT filename FROM uploaded_media WHERE filename = ?", (filename,)
    ).fetchone()
    assert row is None, "purged media blob row must be deleted"
    assert not (tmp_path / filename).exists(), "purged media disk file must be unlinked"


def test_support_rooms_and_participants_without_sessions_keep_payload(client, db):
    alice, bob = _chat_user(db, "A"), _chat_user(db, "B")
    headers = _headers(alice)
    for other in (None, bob):
        room = _direct_room(db, alice, other)
        mid = _insert_message(db, room, alice, offset_seconds=EXPIRED_OFFSET)
        _confirm(client, room, headers, _fetch(client, room, headers))
        assert _payload_ids(db, room) == [mid]


def test_send_retry_read_save_and_reply_after_cleanup(client, db):
    alice, bob = _chat_user(db, "A"), _chat_user(db, "B")
    room = _direct_room(db, alice, bob)
    db.execute("INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
               (alice, bob))
    db.commit()
    a, b = _headers(alice), _headers(bob)
    url = f"/api/chat/rooms/{room}/messages"
    payload = {"message": "fixture", "client_message_id": "c_original_send"}
    original = client.post(url, headers=a, json=payload).get_json()["data"]
    retry = client.post(url, headers=a, json=payload).get_json()["data"]
    received = _fetch(client, room, b)
    mid = original[0]["id"]
    assert [r["id"] for r in received] == [mid]
    assert original[0]["archive_version"] == retry[0]["archive_version"] == received[0]["archive_version"]
    assert _confirm(client, room, a, original) == [mid]
    assert _confirm(client, room, b, received) == [mid]
    assert _payload_ids(db, room) == [mid]
    db.execute("UPDATE official_chat_messages SET created_at = datetime('now', '-25 hours') WHERE id = ?", (mid,))
    db.commit()
    _confirm(client, room, b, received)
    assert _payload_ids(db, room) == []
    assert not db.execute("SELECT last_message FROM official_chat_rooms WHERE id = ?", (room,)).fetchone()[0]
    marker = client.post(url, headers=a, json=payload).get_json()["data"][0]
    assert marker["archived"] == 1 and marker["id"] == mid
    reply = client.post(url, headers=b, json={"message": "reply", "reply_to_id": mid})
    assert reply.status_code == 200
    assert [m["reply_to_id"] for m in _fetch(client, room, a, after_id=mid)] == [mid]


def test_cleanup_preserves_forwarded_attachment(client, db):
    alice, bob, carol = [_chat_user(db, n) for n in ("A", "B", "C")]
    room = _direct_room(db, alice, bob)
    other = _direct_room(db, alice, carol)
    a, b = _headers(alice), _headers(bob)
    data = b"fixture"
    digest = hashlib.sha256(data).hexdigest()
    filename = "chat_forward_test.png"
    db.execute("INSERT INTO uploaded_media (filename, mime_type, data, content_sha256) VALUES (?, ?, ?, ?)",
               (filename, "image/png", data, digest))
    db.commit()
    path = f"/static/uploads/{filename}"
    _insert_message(db, room, alice, media_url=path, offset_seconds=EXPIRED_OFFSET)
    _insert_message(db, other, alice, media_url=path)
    for headers in (a, b):
        _confirm(client, room, headers, _fetch(client, room, headers), digest)
    assert _payload_ids(db, room) == []
    assert db.execute("SELECT data FROM uploaded_media WHERE filename = ?", (filename,)).fetchone()[0] == data
