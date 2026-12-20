"""Regression tests for E2EE (.enc) image and video media upload/serving/cleanup."""

import hashlib
import io
import os
import uuid


VALID_ENC_IMAGE = b"JDLXEM01" + os.urandom(12) + os.urandom(48)
VALID_ENC_VIDEO = b"JDLXEM01" + os.urandom(12) + os.urandom(96)


def _register(client, name, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": f"encmed_{uuid.uuid4().hex[:8]}",
            "phone": phone,
            "password": "EncMediaPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def _befriend_and_room(client, alice, bob):
    auth_a = {"Authorization": f"Bearer {alice['chat_token']}"}
    auth_b = {"Authorization": f"Bearer {bob['chat_token']}"}
    req = client.post(
        "/api/chat/friends/request",
        headers=auth_a,
        json={"target_user_id": bob["user"]["id"]},
    )
    assert req.status_code == 200, req.get_json()
    resp = client.post(
        "/api/chat/friends/respond",
        headers=auth_b,
        json={"request_id": req.get_json()["data"]["request_id"], "action": "accept"},
    )
    assert resp.status_code == 200, resp.get_json()
    return resp.get_json()["data"]["room_id"], auth_a, auth_b


def _upload_raw(client, auth, payload, filename, **fields):
    data = {"file": (io.BytesIO(payload), filename), **fields}
    return client.post(
        "/api/chat/upload",
        headers=auth,
        data=data,
        content_type="multipart/form-data",
    )


def test_encrypted_image_and_video_upload_serve_and_security(client, db, tmp_path, monkeypatch):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    alice = _register(client, "Enc Alice", "9877300001")
    bob = _register(client, "Enc Bob", "9877300002")
    eve = _register(client, "Enc Eve", "9877300003")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)
    auth_e = {"Authorization": f"Bearer {eve['chat_token']}"}

    # Valid encrypted photo & video upload cleanly with inert MIME headers.
    img_res = _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.enc",
        kind="image", room_id=str(room_id), encrypted="1",
    )
    assert img_res.status_code == 200, img_res.get_json()
    img_data = img_res.get_json()["data"]
    assert img_data["encrypted"] is True
    assert img_data["mime_type"] == "application/octet-stream"
    assert img_data["filename"].endswith(".enc")

    vid_res = _upload_raw(
        client, auth_a, VALID_ENC_VIDEO, "video.enc",
        kind="video", room_id=str(room_id), encrypted="1",
    )
    assert vid_res.status_code == 200, vid_res.get_json()
    vid_data = vid_res.get_json()["data"]
    assert vid_data["encrypted"] is True
    assert vid_data["mime_type"] == "application/octet-stream"
    assert vid_data["filename"].endswith(".enc")

    # Serving returns exact ciphertext bytes with attachment + nosniff + sandbox CSP.
    served = client.get(img_data["url"])
    assert served.status_code == 200
    assert served.data == VALID_ENC_IMAGE
    assert served.mimetype == "application/octet-stream"
    assert served.headers.get("X-Content-Type-Options") == "nosniff"
    assert "sandbox" in (served.headers.get("Content-Security-Policy") or "")
    assert "attachment" in (served.headers.get("Content-Disposition") or "")

    # Media proxy serves the encrypted video identically.
    proxy_url = vid_data["url"].replace("/static/uploads/", "/api/media-proxy/")
    proxied = client.get(proxy_url)
    assert proxied.status_code == 200
    assert proxied.data == VALID_ENC_VIDEO

    # Send image message and verify unauthorized user Eve cannot access unsigned file.
    send_res = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "enc:v2:aad:iv:ct", "media_url": img_data["url"], "message_type": "image"},
    )
    assert send_res.status_code == 200, send_res.get_json()
    msg = send_res.get_json()["data"][0]
    assert client.get(f"/static/uploads/{img_data['filename']}").status_code in (401, 403)
    assert client.get(f"/static/uploads/{img_data['filename']}", headers=auth_e).status_code == 403
    assert client.get(f"/static/uploads/{img_data['filename']}", headers=auth_b).status_code == 200

    # Save confirmation matches SHA-256 of stored ciphertext bytes.
    digest = hashlib.sha256(VALID_ENC_IMAGE).hexdigest()
    save_res = client.post(
        f"/api/chat/rooms/{room_id}/saved",
        headers=auth_b,
        json={"saved": [{"id": msg["id"], "version": msg["archive_version"], "media_sha256": digest}]},
    )
    assert save_res.status_code == 200
    assert save_res.get_json()["data"]["saved"] == [msg["id"]]


def test_encrypted_upload_rejects_invalid_payloads_and_scopes(client, tmp_path, monkeypatch):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    alice = _register(client, "EncV Alice", "9877300011")
    bob = _register(client, "EncV Bob", "9877300012")
    room_id, auth_a, _ = _befriend_and_room(client, alice, bob)

    # Missing encrypted=1 rejects .enc extension.
    assert _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.enc",
        kind="image", room_id=str(room_id),
    ).status_code == 400
    # Wrong magic header rejected.
    assert _upload_raw(
        client, auth_a, b"NOTMAGIC" + os.urandom(48), "photo.enc",
        kind="image", room_id=str(room_id), encrypted="1",
    ).status_code == 400
    # Truncated envelope (<36 bytes) rejected.
    assert _upload_raw(
        client, auth_a, b"JDLXEM01" + os.urandom(10), "photo.enc",
        kind="image", room_id=str(room_id), encrypted="1",
    ).status_code == 400
    # Wrong extension with encrypted=1 rejected.
    assert _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.jpg",
        kind="image", room_id=str(room_id), encrypted="1",
    ).status_code == 400
    # Unsupported kinds/scopes rejected.
    assert _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.enc",
        kind="image", scope="status", encrypted="1",
    ).status_code == 400
    assert _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.enc",
        kind="avatar", encrypted="1",
    ).status_code == 400
    assert _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "doc.enc",
        kind="document", room_id=str(room_id), encrypted="1",
    ).status_code == 400


def test_encrypted_view_once_consume_deletes_ciphertext(client, db, tmp_path, monkeypatch):
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))

    alice = _register(client, "EncVO Alice", "9877300021")
    bob = _register(client, "EncVO Bob", "9877300022")
    room_id, auth_a, auth_b = _befriend_and_room(client, alice, bob)

    up = _upload_raw(
        client, auth_a, VALID_ENC_IMAGE, "photo.enc",
        kind="image", room_id=str(room_id), encrypted="1",
    )
    assert up.status_code == 200
    fname = up.json["data"]["filename"]
    url = up.json["data"]["url"]
    assert (tmp_path / fname).is_file()

    send = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers=auth_a,
        json={"message": "enc:v2:aad:iv:ct", "media_url": url, "message_type": "image", "view_once": 1},
    )
    assert send.status_code == 200
    msg_id = send.json["data"][0]["id"]

    consume = client.post(
        f"/api/chat/rooms/{room_id}/messages/{msg_id}/view-once-consume",
        headers=auth_b,
    )
    assert consume.status_code == 200
    assert not (tmp_path / fname).exists()
    row = db.execute("SELECT filename FROM uploaded_media WHERE filename = ?", (fname,)).fetchone()
    assert row is None
