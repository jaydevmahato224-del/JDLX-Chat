"""Tests for C2 disk-first media auth, streamed Vibe downloads/uploads, and DB release."""

import hashlib
import io
import os
from unittest.mock import MagicMock

import pytest

from vibe import b2_storage, openverse


def _mp3_bytes(size=4096):
    return b"ID3\x03\x00\x00\x00\x00\x00\x00" + (b"\x00" * max(0, size - 10))


def test_serve_protected_media_skips_blob_select_when_cached_on_disk(client, db, monkeypatch, tmp_path):
    import chat_app

    uploads = tmp_path / "uploads"
    uploads.mkdir()
    media_file = uploads / "avatar_disk_cached.png"
    png_bytes = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
    media_file.write_bytes(png_bytes)

    monkeypatch.setitem(chat_app.app.config, "UPLOAD_FOLDER", str(uploads))
    monkeypatch.setattr(chat_app, "_is_public_brand_logo", lambda _conn, _name: True)

    seen_fetch_data = []
    orig = chat_app._query_uploaded_media_with_retry

    def spy(rel_path, base_name, *, provided_sig=None, fetch_data=True):
        seen_fetch_data.append(fetch_data)
        return orig(rel_path, base_name, provided_sig=provided_sig, fetch_data=fetch_data)

    monkeypatch.setattr(chat_app, "_query_uploaded_media_with_retry", spy)

    # File is on disk with NO signature -> must authorize, skip DB BLOB fetch, and serve bytes.
    resp = client.get("/api/media-proxy/avatar_disk_cached.png")
    assert resp.status_code == 200
    assert resp.data == png_bytes
    assert seen_fetch_data == [False]

    # Unauthorized non-logo file on disk must STILL return 403 without reading BLOB data.
    secret_file = uploads / "chat_private_on_disk.png"
    secret_file.write_bytes(png_bytes)
    monkeypatch.setattr(chat_app, "_is_public_brand_logo", lambda _conn, _name: False)
    resp_denied = client.get("/api/media-proxy/chat_private_on_disk.png")
    assert resp_denied.status_code == 403
    assert seen_fetch_data == [False, False]


def test_openverse_tempfile_download_streams_hashes_and_cleans_on_error(monkeypatch):
    payload = _mp3_bytes(8192)
    closed = []

    class FakeResp:
        status_code = 200
        headers = {"Content-Type": "audio/mpeg", "Content-Length": str(len(payload))}

        def __init__(self, chunks):
            self._chunks = chunks

        def iter_content(self, chunk_size=65536):
            yield from self._chunks

        def close(self):
            closed.append(True)

    client = openverse.OpenverseClient()
    monkeypatch.setattr(openverse, "validate_safe_remote_audio_url", lambda url, **kw: url)
    monkeypatch.setattr(client._session, "get", lambda *a, **kw: FakeResp([payload[:2048], payload[2048:]]))

    tmp_path, size_bytes, sha_hex, ext, mime = client.download_verified_audio_to_tempfile(
        "https://upload.wikimedia.org/test.mp3",
        max_bytes=16384,
    )
    try:
        assert size_bytes == len(payload)
        assert sha_hex == hashlib.sha256(payload).hexdigest()
        assert ext == "mp3"
        assert mime == "audio/mpeg"
        assert os.path.isfile(tmp_path)
        with open(tmp_path, "rb") as fh:
            assert fh.read() == payload
    finally:
        os.unlink(tmp_path)
    assert closed

    # Oversize stream fails cleanly and leaves no temp file behind.
    monkeypatch.setattr(client._session, "get", lambda *a, **kw: FakeResp([payload]))
    with pytest.raises(openverse.OpenverseError, match="maximum allowed import size"):
        client.download_verified_audio_to_tempfile(
            "https://upload.wikimedia.org/test.mp3",
            max_bytes=1024,
        )


def test_openverse_tempfile_download_enforces_total_wall_clock_deadline(monkeypatch):
    client = openverse.OpenverseClient()
    monkeypatch.setattr(openverse, "validate_safe_remote_audio_url", lambda url, **kw: url)

    ticks = iter([0.0, 0.1, 10.0, 10.0])
    monkeypatch.setattr(openverse.time, "monotonic", lambda: next(ticks, 10.0))

    class SlowResp:
        status_code = 200
        headers = {"Content-Type": "audio/mpeg"}

        def iter_content(self, chunk_size=65536):
            yield _mp3_bytes(512)
            yield _mp3_bytes(512)

        def close(self):
            pass

    monkeypatch.setattr(client._session, "get", lambda *a, **kw: SlowResp())
    with pytest.raises(openverse.OpenverseError, match="maximum allowed time"):
        client.download_verified_audio_to_tempfile(
            "https://upload.wikimedia.org/slow.mp3",
            max_bytes=65536,
            deadline_seconds=5.0,
        )


def test_b2_put_audio_file_streams_with_bounded_retry_and_timeout(tmp_path, monkeypatch):
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret-never-leak")
    monkeypatch.setenv("VIBE_B2_BUCKET", "jdlx-vibe-audio")
    monkeypatch.setenv("VIBE_B2_REGION", "eu-central-003")
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://s3.eu-central-003.backblazeb2.com")

    raw = _mp3_bytes(4096)
    sha = hashlib.sha256(raw).hexdigest()
    f = tmp_path / "sample.mp3"
    f.write_bytes(raw)

    captured = {}

    def fake_put(url, headers=None, data=None, timeout=None, allow_redirects=False):
        captured["timeout"] = timeout
        captured["content_length"] = headers.get("content-length")
        captured["body"] = data.read()
        return MagicMock(status_code=200, headers={"ETag": '"etag-file"'})

    session = MagicMock()
    session.put.side_effect = fake_put
    client = b2_storage.BackblazeB2Client(session=session)
    res = client.put_audio_file("tracks/2026/12/stream.mp3", str(f), len(raw), sha, "audio/mpeg")
    assert res["size_bytes"] == len(raw)
    assert res["sha256"] == sha
    assert captured["body"] == raw
    assert captured["content_length"] == str(len(raw))
    assert captured["timeout"] == 60.0
    assert b2_storage._UPLOAD_MAX_ATTEMPTS == 2


def test_admin_manual_upload_closes_db_before_b2_stream(client, db, make_user, mint_token, tmp_path, monkeypatch):
    from vibe import migrations, routes as vibe_routes

    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", str(tmp_path / "vibe_c2.db"))
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret-never-leak")
    monkeypatch.setenv("VIBE_B2_BUCKET", "jdlx-vibe-audio")
    monkeypatch.setenv("VIBE_B2_REGION", "eu-central-003")
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://s3.eu-central-003.backblazeb2.com")
    migrations.apply_migrations()

    admin_id = make_user(role="admin")
    db.execute("INSERT OR IGNORE INTO admin_permissions (admin_id, permission) VALUES (?, 'vibe.import')", (admin_id,))
    db.commit()
    hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    events = []
    orig_open = vibe_routes._open_ready_vibe_db

    def tracked_open():
        real = orig_open()

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(real, name)

            def close(self):
                events.append("db_close")
                return real.close()

        events.append("db_open")
        return TrackedConn()

    def fake_upload(_self, key, path, size_bytes, sha256_hex, ct, metadata=None):
        events.append("b2_upload")
        assert os.path.isfile(path)
        return {
            "object_key": key,
            "size_bytes": size_bytes,
            "sha256": sha256_hex,
            "etag": "etag-c2",
            "content_type": ct,
        }

    monkeypatch.setattr(vibe_routes, "_open_ready_vibe_db", tracked_open)
    monkeypatch.setattr(b2_storage.BackblazeB2Client, "put_audio_file", fake_upload)

    resp = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=hdr,
        data={
            "file": (io.BytesIO(_mp3_bytes(4096)), "streamed.mp3"),
            "title": "Streamed Track",
            "artist_name": "Tester",
            "license_code": "cc0",
        },
        content_type="multipart/form-data",
    )
    assert resp.status_code == 201, resp.get_json()
    # Confirm DB was explicitly closed BEFORE b2_upload began and reopened after.
    b2_idx = events.index("b2_upload")
    assert events[:b2_idx] == ["db_open", "db_close"]
    assert events[b2_idx + 1:] == ["db_open", "db_close"]
