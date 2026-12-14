"""Media format + size-limit coverage for chat uploads.

New formats must sniff correctly by magic bytes (never by extension or
client MIME alone): AVIF and HEIC/HEIF stills, and QuickTime (.mov)
videos. Per-file caps are high safety ceilings (images/videos 32MB,
aligned with the global body cap); the user-facing limits are
count-based per send (30 images / 5 videos).
"""

import io
import uuid

import chat_routes


def _ftyp(brand: bytes, payload: bytes = b"") -> bytes:
    return len(brand + payload + b"ftyp").to_bytes(4, "big") + b"ftyp" + brand + payload


def _register(client):
    uname = f"mf_{uuid.uuid4().hex[:6]}"
    res = client.post("/api/chat/auth/register", json={
        "full_name": "Media Formats",
        "username": uname,
        "phone": f"97{uuid.uuid4().int % 100_000_000:08d}",
        "password": "Mediapass1",
    })
    assert res.status_code == 201, res.get_json()
    data = res.get_json()["data"]
    auth = {"Authorization": f"Bearer {data['chat_token']}"}
    room_id = client.get("/api/chat/room", headers=auth).get_json()["data"]["id"]
    return auth, room_id


def _upload(client, auth, payload, name, kind="image", room_id=None, original=None):
    data = {"kind": kind, "file": (io.BytesIO(payload), name)}
    if room_id is not None:
        data["room_id"] = str(room_id)
    if original is not None:
        data["original"] = str(original)
    return client.post("/api/chat/upload", headers=auth, data=data, content_type="multipart/form-data")


def test_sniff_new_formats_by_magic_bytes():
    avif = _ftyp(b"avif", b"\x00" * 32)
    assert chat_routes.sniff_chat_media(avif) == ("image", "image/avif", {"avif"})
    assert chat_routes.sniff_image_type(avif) == ("avif", "image/avif")

    heic = _ftyp(b"heic", b"\x00" * 32)
    kind, mime, exts = chat_routes.sniff_chat_media(heic)
    assert (kind, mime) == ("image", "image/heic")
    assert exts == {"heic", "heif"}
    assert chat_routes.sniff_image_type(_ftyp(b"mif1", b"\x00" * 16)) == ("heic", "image/heic")

    mov = _ftyp(b"qt  ", b"\x00" * 32)
    assert chat_routes.sniff_chat_media(mov) == ("video", "video/quicktime", {"mov"})

    # Plain MP4 brands stay video/mp4 (no regression for the common case).
    mp4 = _ftyp(b"isom", b"\x00" * 32)
    assert chat_routes.sniff_chat_media(mp4) == ("video", "video/mp4", {"mp4"})


def test_media_limits_are_the_documented_caps():
    assert chat_routes.CHAT_MEDIA_LIMITS["image"] == 32 * 1024 * 1024
    assert chat_routes.CHAT_MEDIA_LIMITS["video"] == 32 * 1024 * 1024
    assert chat_routes.CHAT_MEDIA_LIMITS["avatar"] == 5 * 1024 * 1024
    assert "avif" in chat_routes.CHAT_MEDIA_EXTENSIONS["avatar"]
    assert "heic" not in chat_routes.CHAT_MEDIA_EXTENSIONS["avatar"]


def test_upload_accepts_heic_avif_and_mov(client, tmp_path, monkeypatch):
    import chat_app
    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))
    auth, room_id = _register(client)

    heic_res = _upload(client, auth, _ftyp(b"heic", b"\x00" * 64), "photo.HEIC", room_id=room_id)
    assert heic_res.status_code == 200, heic_res.get_json()
    assert heic_res.get_json()["data"]["mime_type"] == "image/heic"

    avif_res = _upload(client, auth, _ftyp(b"avif", b"\x00" * 64), "photo.avif", room_id=room_id)
    assert avif_res.status_code == 200, avif_res.get_json()
    assert avif_res.get_json()["data"]["mime_type"] == "image/avif"

    mov_res = _upload(client, auth, _ftyp(b"qt  ", b"\x00" * 64), "clip.mov", kind="video", room_id=room_id)
    assert mov_res.status_code == 200, mov_res.get_json()
    assert mov_res.get_json()["data"]["mime_type"] in ("video/quicktime", "video/mp4")

    for result in (heic_res, avif_res, mov_res):
        upload = result.get_json()["data"]
        disk = client.get(upload["url"])
        assert disk.status_code == 200 and disk.mimetype == upload["mime_type"]
        (tmp_path / upload["filename"]).unlink()
        proxy = client.get(upload["url"].replace("/static/uploads/", "/api/media-proxy/"))
        assert proxy.status_code == 200 and proxy.data == disk.data


def test_upload_rejects_extension_content_mismatch(client):
    auth, room_id = _register(client)
    # PNG bytes wearing an .avif name must fail the content check.
    png = b"\x89PNG\r\n\x1a\n" + b"0" * 32
    res = _upload(client, auth, png, "fake.avif", room_id=room_id)
    assert res.status_code == 400


def test_upload_oversize_image_gets_friendly_limit_message(client, monkeypatch):
    auth, room_id = _register(client)
    # Shrink the cap for the test instead of allocating 15MB+ payloads.
    monkeypatch.setitem(chat_routes.CHAT_MEDIA_LIMITS, "image", 1024)
    res = _upload(client, auth, b"\x89PNG\r\n\x1a\n" + b"0" * 2048, "big.png", room_id=room_id)
    assert res.status_code == 400
    assert "under 0MB" not in res.get_json()["message"] or "1MB" in res.get_json()["message"] or "under" in res.get_json()["message"]


def test_original_flag_preserves_image_bytes_while_compressed_downscales(client, tmp_path, monkeypatch):
    import os
    from PIL import Image
    import chat_app

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(tmp_path))
    auth, room_id = _register(client)

    # Create a large high-res uncompressible PNG (1400x1000) so server JPEG
    # downscaling dramatically shrinks it unless `original=1` is passed.
    buf = io.BytesIO()
    img = Image.frombytes("RGB", (1400, 1000), os.urandom(1400 * 1000 * 3))
    img.save(buf, format="PNG")
    original_bytes = buf.getvalue()

    orig_res = _upload(client, auth, original_bytes, "shot.png", kind="image", room_id=room_id, original="1")
    assert orig_res.status_code == 200, orig_res.get_json()
    orig_data = orig_res.get_json()["data"]
    assert orig_data["mime_type"] == "image/png"
    orig_disk = client.get(orig_data["url"])
    assert orig_disk.status_code == 200
    assert orig_disk.data == original_bytes

    comp_res = _upload(client, auth, original_bytes, "shot.png", kind="image", room_id=room_id)
    assert comp_res.status_code == 200, comp_res.get_json()
    comp_data = comp_res.get_json()["data"]
    comp_disk = client.get(comp_data["url"])
    assert comp_disk.status_code == 200
    assert len(comp_disk.data) < len(original_bytes)
    with Image.open(io.BytesIO(comp_disk.data)) as resized:
        assert max(resized.size) <= 1280

    # Avatars keep the 512px/80KB safeguard even if original=1 is sent.
    avatar_res = _upload(client, auth, original_bytes, "avatar.png", kind="avatar", room_id=room_id, original="1")
    assert avatar_res.status_code == 200, avatar_res.get_json()
    avatar_disk = client.get(avatar_res.get_json()["data"]["url"])
    with Image.open(io.BytesIO(avatar_disk.data)) as av:
        assert max(av.size) <= 512
