"""View-once photos/videos: send flag, consume burn, idempotency, gating."""

import uuid

import pytest
from chat_routes import issue_chat_token


def _chat_user(db, name):
    cursor = db.execute(
        "INSERT INTO chat_users (email, name, username) VALUES (?, ?, ?)",
        (f"{uuid.uuid4().hex[:10]}@example.com", name, f"u{uuid.uuid4().hex[:10]}"),
    )
    db.commit()
    return cursor.lastrowid


def _direct_room(db, a, b):
    cursor = db.execute(
        "INSERT INTO official_chat_rooms (user_id, room_key, user_two_id, room_type) VALUES (?, ?, ?, 'direct')",
        (a, f"direct-{a}-{b}", b),
    )
    db.commit()
    return cursor.lastrowid


def _headers(user_id):
    token, _refresh = issue_chat_token(
        user_id, f"{user_id}@example.com", f"User {user_id}", f"u{user_id}", "customer"
    )
    return {"Authorization": f"Bearer {token}"}


def _upload(db, filename, uploader_id):
    db.execute(
        "INSERT INTO uploaded_media (filename, mime_type, data, uploader_id) VALUES (?, 'image/jpeg', ?, ?)",
        (filename, b"fake-image-bytes", uploader_id),
    )
    db.commit()


@pytest.fixture(autouse=True)
def _quiet_broadcast(monkeypatch):
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda messages: None, raising=False)


@pytest.fixture()
def pair(db):
    alice = _chat_user(db, "Alice")
    bob = _chat_user(db, "Bob")
    eve = _chat_user(db, "Eve")
    room = _direct_room(db, alice, bob)
    db.execute(
        "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
        (alice, bob),
    )
    db.commit()
    return alice, bob, eve, room


def _send_view_once(client, db, room, sender, filename="chat_vo_test.jpg"):
    _upload(db, filename, sender)
    res = client.post(
        f"/api/chat/rooms/{room}/messages",
        headers=_headers(sender),
        json={
            "message": "enc:v2:fake-caption-cipher",
            "media_url": f"/static/uploads/{filename}",
            "message_type": "image",
            "view_once": 1,
            "client_message_id": f"vo-{filename}",
        },
    )
    assert res.status_code == 200, res.get_json()
    return res.get_json()["data"][0]


def test_send_stores_view_once_flag_only_with_media(client, db, pair):
    alice, bob, _eve, room = pair
    sent = _send_view_once(client, db, room, alice)
    assert sent["view_once"] == 1
    assert sent["view_once_consumed_at"] is None
    assert sent["media_url"]

    # Text-only (no media): flag silently drops to a normal message.
    res = client.post(
        f"/api/chat/rooms/{room}/messages",
        headers=_headers(alice),
        json={
            "message": "enc:v2:fake-text-cipher",
            "message_type": "text",
            "view_once": 1,
            "client_message_id": "vo-text-1",
        },
    )
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"][0]["view_once"] == 0


def test_consume_burns_media_for_everyone(client, db, pair):
    alice, bob, eve, room = pair
    sent = _send_view_once(client, db, room, alice)
    mid = sent["id"]
    bh, ah, eh = _headers(bob), _headers(alice), _headers(eve)

    # Sender and outsider cannot consume.
    assert client.post(f"/api/chat/rooms/{room}/messages/{mid}/view-once-consume", headers=ah).status_code == 403
    assert client.post(f"/api/chat/rooms/{room}/messages/{mid}/view-once-consume", headers=eh).status_code == 403

    # Receiver consumes: media gone, row burned, upload row cleaned up.
    res = client.post(f"/api/chat/rooms/{room}/messages/{mid}/view-once-consume", headers=bh)
    assert res.status_code == 200, res.get_json()
    assert res.get_json()["data"] == {"consumed": True, "message_id": mid}

    row = db.execute(
        "SELECT media_url, view_once_consumed_at FROM official_chat_messages WHERE id = ?",
        (mid,),
    ).fetchone()
    assert row["media_url"] is None
    assert row["view_once_consumed_at"] is not None
    assert db.execute(
        "SELECT 1 FROM uploaded_media WHERE filename = 'chat_vo_test.jpg'"
    ).fetchone() is None

    # Fresh fetch for the sender also carries no media URL anymore.
    msgs = client.get(f"/api/chat/rooms/{room}/messages", headers=ah).get_json()["data"]
    mine = [m for m in msgs if m["id"] == mid][0]
    assert mine["media_url"] is None
    assert mine["view_once"] == 1
    assert mine["view_once_consumed_at"] is not None

    # Idempotent second consume (double close / retry).
    again = client.post(f"/api/chat/rooms/{room}/messages/{mid}/view-once-consume", headers=bh)
    assert again.status_code == 200
    assert again.get_json()["data"]["already_consumed"] is True


def test_consume_rejects_normal_and_missing_messages(client, db, pair):
    alice, bob, _eve, room = pair
    _upload(db, "chat_normal.jpg", alice)
    res = client.post(
        f"/api/chat/rooms/{room}/messages",
        headers=_headers(alice),
        json={
            "message": "enc:v2:fake-caption-cipher",
            "media_url": "/static/uploads/chat_normal.jpg",
            "message_type": "image",
            "client_message_id": "normal-1",
        },
    )
    assert res.status_code == 200, res.get_json()
    normal_id = res.get_json()["data"][0]["id"]

    bh = _headers(bob)
    assert client.post(
        f"/api/chat/rooms/{room}/messages/{normal_id}/view-once-consume", headers=bh
    ).status_code == 400
    assert client.post(
        f"/api/chat/rooms/{room}/messages/999999/view-once-consume", headers=bh
    ).status_code == 404
    # Normal media untouched by the failed consume attempts.
    row = db.execute(
        "SELECT media_url FROM official_chat_messages WHERE id = ?", (normal_id,)
    ).fetchone()
    assert row["media_url"]
