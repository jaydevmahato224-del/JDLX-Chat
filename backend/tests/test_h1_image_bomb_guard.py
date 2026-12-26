"""Tests for H1 Pillow decompression-bomb guard and DB-before-disk upload ordering."""

import io
import struct
import zlib

import chat_routes


def _png_chunk(tag, data):
    return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)


def _crafted_png_header(width, height):
    """Build a tiny valid PNG header claiming huge dimensions (no huge payload needed)."""
    ihdr = struct.pack(">IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(b"\x00" * 16)
    return b"\x89PNG\r\n\x1a\n" + _png_chunk(b"IHDR", ihdr) + _png_chunk(b"IDAT", idat) + _png_chunk(b"IEND", b"")


def _register_user_with_room(client, db, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": username,
            "username": username,
            "phone": phone,
            "email": f"{username}@example.com",
            "password": "StrongPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    data = res.get_json()["data"]
    uid = int(data["user"]["id"])
    cur = db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES (?, 'H1 Room', 'direct', 'active', ?, ?)""",
        (f"h1-{username}", uid, uid),
    )
    db.commit()
    return {"Authorization": f"Bearer {data['chat_token']}"}, int(cur.lastrowid)


def test_upload_rejects_oversized_image_dimensions_before_decode(client, db):
    headers, room_id = _register_user_with_room(client, db, "h1_bomb", "9877200001")
    # 6000 x 6000 = 36 MP (> 25 MP cap), tiny header-only PNG.
    bomb_png = _crafted_png_header(6000, 6000)
    res = client.post(
        "/api/chat/upload",
        headers=headers,
        data={"file": (io.BytesIO(bomb_png), "bomb.png"), "kind": "image", "room_id": str(room_id)},
        content_type="multipart/form-data",
    )
    assert res.status_code == 400, res.get_json()
    assert "dimensions" in (res.get_json().get("error") or "").lower()

    # Extreme aspect ratio (15000 x 10) exceeds 12000 px side cap.
    skinny_png = _crafted_png_header(15000, 10)
    res_skinny = client.post(
        "/api/chat/upload",
        headers=headers,
        data={"file": (io.BytesIO(skinny_png), "skinny.png"), "kind": "image", "room_id": str(room_id)},
        content_type="multipart/form-data",
    )
    assert res_skinny.status_code == 400, res_skinny.get_json()


def test_upload_persists_db_before_writing_disk(client, db, monkeypatch, tmp_path):
    from PIL import Image

    headers, room_id = _register_user_with_room(client, db, "h1_order", "9877200002")
    monkeypatch.setitem(client.application.config, "UPLOAD_FOLDER", str(tmp_path))

    buf = io.BytesIO()
    Image.new("RGB", (64, 64), (250, 204, 21)).save(buf, format="PNG")
    valid_png = buf.getvalue()

    events = []
    orig_persist = chat_routes._persist_uploaded_media
    orig_save = chat_routes._save_upload_file_to_disk

    def spy_persist(*a, **kw):
        events.append("persist_db")
        return orig_persist(*a, **kw)

    def spy_save(*a, **kw):
        events.append("save_disk")
        return orig_save(*a, **kw)

    monkeypatch.setattr(chat_routes, "_persist_uploaded_media", spy_persist)
    monkeypatch.setattr(chat_routes, "_save_upload_file_to_disk", spy_save)

    res = client.post(
        "/api/chat/upload",
        headers=headers,
        data={"file": (io.BytesIO(valid_png), "ok.png"), "kind": "image", "room_id": str(room_id)},
        content_type="multipart/form-data",
    )
    assert res.status_code == 200, res.get_json()
    assert events == ["persist_db", "save_disk"]

    # If DB persist raises, disk must NOT receive an orphan file.
    def fail_persist(*a, **kw):
        raise RuntimeError("db down")

    monkeypatch.setattr(chat_routes, "_persist_uploaded_media", fail_persist)
    before_files = set(tmp_path.iterdir())
    import pytest
    with pytest.raises(RuntimeError, match="db down"):
        client.post(
            "/api/chat/upload",
            headers=headers,
            data={"file": (io.BytesIO(valid_png), "fail.png"), "kind": "image", "room_id": str(room_id)},
            content_type="multipart/form-data",
        )
    assert set(tmp_path.iterdir()) == before_files
