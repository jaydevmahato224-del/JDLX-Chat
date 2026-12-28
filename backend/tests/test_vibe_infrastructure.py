"""Tests for the isolated JDLX Vibe Phase 2 backend infrastructure."""

from __future__ import annotations

import datetime
import sqlite3
import uuid
import xml.etree.ElementTree as ET
from unittest.mock import MagicMock

import pytest

from vibe import b2_storage, config, db as vibe_db, migrations, openverse, rate_limit


def _fake_mp3_bytes(size: int = 2048) -> bytes:
    return b"ID3\x04\x00\x00\x00\x00\x00\x00" + (b"\x00" * max(16, size - 10))


@pytest.fixture(autouse=True)
def _reset_vibe_state(monkeypatch):
    migrations.reset_schema_ready_cache()
    openverse.reset_openverse_caches()
    rate_limit.reset_vibe_rate_limits()
    for key in (
        "VIBE_TURSO_DATABASE_URL",
        "VIBE_TURSO_AUTH_TOKEN",
        "VIBE_FORCE_LOCAL_DB",
        "VIBE_SQLITE_PATH",
        "VIBE_B2_KEY_ID",
        "VIBE_B2_APPLICATION_KEY",
        "VIBE_B2_BUCKET",
        "VIBE_B2_REGION",
        "VIBE_B2_ENDPOINT",
        "VIBE_B2_CORS_EXTRA_ORIGINS",
        "VIBE_STREAM_URL_TTL_S",
        "VIBE_MAX_IMPORT_BYTES",
        "VIBE_DAILY_EGRESS_CAP_BYTES",
        "VIBE_OPENVERSE_ACCESS_TOKEN",
        "VIBE_OPENVERSE_ANON_DAILY_SEARCH_CAP",
        "VIBE_ALLOWED_AUDIO_HOSTS",
    ):
        monkeypatch.delenv(key, raising=False)
    yield
    migrations.reset_schema_ready_cache()
    openverse.reset_openverse_caches()
    rate_limit.reset_vibe_rate_limits()


@pytest.fixture()
def vibe_sqlite(tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_isolated.db")
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    migrations.apply_migrations()
    return path


@pytest.fixture()
def vibe_b2_env(monkeypatch):
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key-id-001")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "super-secret-b2-key-value-never-leak")
    monkeypatch.setenv("VIBE_B2_BUCKET", "jdlx-vibe-audio")
    monkeypatch.setenv("VIBE_B2_REGION", "eu-central-003")
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://s3.eu-central-003.backblazeb2.com")


def _register_chat_user(client):
    uname = f"vibe_{uuid.uuid4().hex[:6]}"
    phone = f"98765{uuid.uuid4().int % 100000:05d}"
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "Vibe Listener",
            "username": uname,
            "phone": phone,
            "password": "VibePassword123",
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def _grant_chat_perm(db_conn, admin_id):
    db_conn.execute(
        "INSERT OR IGNORE INTO admin_permissions (admin_id, permission) VALUES (?, 'chat')",
        (admin_id,),
    )
    db_conn.commit()


# ---------------------------------------------------------------------------
# Database isolation & safe migrations
# ---------------------------------------------------------------------------

def test_db_isolation_blocks_chat_turso_and_sqlite(monkeypatch, tmp_path):
    monkeypatch.setenv("TURSO_DATABASE_URL", "libsql://jdlx-chat-prod.turso.io")
    monkeypatch.setenv("VIBE_TURSO_DATABASE_URL", "https://jdlx-chat-prod.turso.io/")
    monkeypatch.setenv("VIBE_TURSO_AUTH_TOKEN", "dummy-token")
    with pytest.raises(config.VibeConfigError):
        config.get_vibe_db_config()

    chat_db = str(tmp_path / "jdlx.db")
    monkeypatch.delenv("VIBE_TURSO_DATABASE_URL")
    monkeypatch.setenv("DATABASE_PATH", chat_db)
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", chat_db)
    with pytest.raises(config.VibeConfigError):
        config.get_vibe_db_config()


def test_migrations_are_idempotent_and_isolated_from_chat_db(db, vibe_sqlite):
    applied_first = migrations.apply_migrations()
    assert applied_first == []  # Fixture already applied version 1.
    applied_second = migrations.apply_migrations()
    assert applied_second == []

    chat_tables = {
        r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
    }
    assert not any(t.startswith("vibe_") for t in chat_tables)

    vconn = sqlite3.connect(vibe_sqlite)
    try:
        vibe_tables = {
            r[0] for r in vconn.execute("SELECT name FROM sqlite_master WHERE type = 'table'").fetchall()
        }
    finally:
        vconn.close()
    assert {
        "vibe_schema_migrations",
        "vibe_tracks",
        "vibe_track_licenses",
        "vibe_import_jobs",
        "vibe_openverse_cache",
        "vibe_admin_audit_logs",
        "vibe_stream_events",
        "vibe_categories",
        "vibe_settings",
    }.issubset(vibe_tables)


def test_turso_http_client_encodes_and_blocks_cross_host_redirect():
    conn = vibe_db.VibeTursoConnection("libsql://vibe-db.turso.io", "fake-token")
    fake_session = MagicMock()
    fake_resp = MagicMock(status_code=200)
    fake_resp.json.return_value = {
        "baton": "b1",
        "base_url": "https://evil.example.com",
        "results": [],
    }
    fake_session.post.return_value = fake_resp
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(vibe_db, "_http_session", lambda: fake_session)
        with pytest.raises(vibe_db.VibeDatabaseUnavailable, match="redirect"):
            conn.execute("SELECT 1")

    fake_ok = MagicMock(status_code=200)
    fake_ok.json.return_value = {
        "baton": None,
        "results": [
            {"type": "ok", "response": {"type": "execute", "result": {}}},
            {
                "type": "ok",
                "response": {
                    "type": "execute",
                    "result": {
                        "cols": [{"name": "ok"}],
                        "rows": [[{"type": "integer", "value": "1"}]],
                    },
                },
            },
        ],
    }
    fake_session.post.return_value = fake_ok
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(vibe_db, "_http_session", lambda: fake_session)
        row = conn.execute("SELECT ?", (1,)).fetchone()
        assert row["ok"] == 1

    # Expired Hrana stream (HTTP 404 with existing baton) replays once cleanly.
    conn._baton = "stale-baton"
    expired_resp = MagicMock(status_code=404)
    fake_session.post.side_effect = [expired_resp, fake_ok]
    with pytest.MonkeyPatch.context() as mp:
        mp.setattr(vibe_db, "_http_session", lambda: fake_session)
        row = conn.execute("SELECT ?", (1,)).fetchone()
        assert row["ok"] == 1
        assert conn._baton is None
    fake_session.post.side_effect = None


# ---------------------------------------------------------------------------
# Backblaze B2 private storage & SigV4
# ---------------------------------------------------------------------------

def test_b2_endpoint_and_object_key_validation(monkeypatch):
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://evil.example.com")
    with pytest.raises(config.VibeConfigError):
        config.get_vibe_b2_config()

    for bad_key in ("", "/tracks/a.mp3", "../secret.mp3", "tracks//a.mp3", "tracks/a.mp3?x=1", "tracks/a.html"):
        with pytest.raises(ValueError):
            b2_storage.validate_object_key(bad_key)

    assert b2_storage.validate_object_key("tracks/2026/12/sample_01.mp3") == "tracks/2026/12/sample_01.mp3"


def test_b2_presigned_url_is_short_lived_inline_no_store_and_secret_free(vibe_b2_env):
    client = b2_storage.BackblazeB2Client()
    fixed_ts = datetime.datetime(2026, 12, 21, 12, 0, 0, tzinfo=datetime.timezone.utc)
    signed = client.generate_presigned_stream_url(
        "tracks/2026/12/test-track.mp3",
        expires_in=9999,  # Must clamp down to 300s
        content_type="audio/mpeg",
        now=fixed_ts,
    )
    assert signed["expires_in_seconds"] == 300
    assert signed["expires_at"] == "2026-12-21T12:05:00Z"
    url = signed["url"]
    assert url.startswith("https://s3.eu-central-003.backblazeb2.com/jdlx-vibe-audio/tracks/2026/12/test-track.mp3?")
    assert "X-Amz-Algorithm=AWS4-HMAC-SHA256" in url
    assert "X-Amz-Expires=300" in url
    assert "response-content-disposition=inline" in url
    assert "response-cache-control=private%2C%20no-store%2C%20max-age%3D0" in url
    assert "response-content-type=audio%2Fmpeg" in url
    assert "super-secret-b2-key-value-never-leak" not in url

    # Deterministic signature check
    signed_again = client.generate_presigned_stream_url(
        "tracks/2026/12/test-track.mp3",
        expires_in=9999,
        content_type="audio/mpeg",
        now=fixed_ts,
    )
    assert signed_again["url"] == url


def test_b2_cors_xml_is_read_only_and_rejects_wildcards():
    with pytest.raises(ValueError):
        b2_storage.build_cors_xml(["*"])
    with pytest.raises(ValueError):
        b2_storage.build_cors_xml(["http://insecure.example.com"])

    xml_bytes = b2_storage.build_cors_xml(config.DEFAULT_APPROVED_STREAM_ORIGINS)
    root = ET.fromstring(xml_bytes)
    ns = {"s3": "http://s3.amazonaws.com/doc/2006-03-01/"}
    methods = [el.text for el in root.findall(".//s3:AllowedMethod", ns)]
    origins = [el.text for el in root.findall(".//s3:AllowedOrigin", ns)]
    expose = [el.text for el in root.findall(".//s3:ExposeHeader", ns)]
    assert methods == ["GET", "HEAD"]
    assert "https://chat.jdlxmobile.in" in origins
    assert "https://localhost" in origins
    assert "Accept-Ranges" in expose
    assert "Content-Range" in expose
    assert "*" not in origins


def test_b2_connectivity_and_upload_limits(vibe_b2_env, monkeypatch):
    monkeypatch.setenv("VIBE_MAX_IMPORT_BYTES", str(1024 * 1024))
    session = MagicMock()
    session.get.return_value = MagicMock(status_code=200)
    session.put.return_value = MagicMock(status_code=200, headers={"ETag": '"etag-123"'})
    client = b2_storage.BackblazeB2Client(session=session)

    conn_res = client.check_connectivity()
    assert conn_res["reachable"] is True
    called_url = session.get.call_args.args[0]
    assert "list-type=2" in called_url and "max-keys=1" in called_url
    assert session.get.call_args.kwargs["allow_redirects"] is False

    with pytest.raises(b2_storage.VibeStorageError):
        client.put_audio_object("tracks/a.mp3", b"<html>nope</html>", "text/html")

    uploaded = client.put_audio_object("tracks/a.mp3", _fake_mp3_bytes(), "audio/mpeg")
    assert uploaded["etag"] == "etag-123"
    assert uploaded["content_type"] == "audio/mpeg"


# ---------------------------------------------------------------------------
# Openverse API licensing, SSRF, sniffing & quota
# ---------------------------------------------------------------------------

def test_openverse_license_and_magic_bytes():
    assert openverse.is_verified_pd_license("cc0", "https://creativecommons.org/publicdomain/zero/1.0/") is True
    assert openverse.is_verified_pd_license("pdm", "https://creativecommons.org/publicdomain/mark/1.0/") is True
    assert openverse.is_verified_pd_license("by", "https://creativecommons.org/licenses/by/4.0/") is False
    assert openverse.is_verified_pd_license("by-nc", "https://creativecommons.org/licenses/by-nc/4.0/") is False
    assert openverse.is_verified_pd_license("cc0", "https://evil-creativecommons.org/publicdomain/zero/1.0/") is False
    assert openverse.is_verified_pd_license("cc0", "http://creativecommons.org/publicdomain/zero/1.0/") is False

    assert openverse.sniff_audio_extension(b"ID3\x04\x00\x00\x00\x00\x00\x00abcdef") == "mp3"
    assert openverse.sniff_audio_extension(b"OggS\x00\x02\x00\x00\x00\x00\x00\x00") == "ogg"
    assert openverse.sniff_audio_extension(b"fLaC\x00\x00\x00\x22\x10\x00\x10\x00") == "flac"
    assert openverse.sniff_audio_extension(b"RIFF\x24\x08\x00\x00WAVEfmt ") == "wav"
    assert openverse.sniff_audio_extension(b"\x00\x00\x00\x20ftypM4A \x00\x00\x00\x00") == "m4a"
    assert openverse.sniff_audio_extension(b"<!DOCTYPE html><html>") is None
    assert openverse.sniff_audio_extension(b"<svg xmlns='http://www.w3.org/2000/svg'>") is None
    assert openverse.sniff_audio_extension(b"\x00\x00\x00\x18ftypavif\x00\x00\x00\x00") is None


def test_openverse_ssrf_blocks_private_and_unlisted_hosts(monkeypatch):
    # Freesound and Jamendo are intentionally excluded from automated imports.
    for bad_url in (
        "http://upload.wikimedia.org/a.mp3",
        "https://cdn.freesound.org/a.mp3",
        "https://prod-1.storage.jamendo.com/a.mp3",
        "https://evil.example.com/a.mp3",
        "https://user:pass@upload.wikimedia.org/a.mp3",
        "https://upload.wikimedia.org:8443/a.mp3",
    ):
        with pytest.raises(openverse.OpenverseSSRFError):
            openverse.validate_safe_remote_audio_url(bad_url, resolve_dns=False)

    monkeypatch.setattr(
        openverse.socket,
        "getaddrinfo",
        lambda *_a, **_kw: [(2, 1, 6, "", ("169.254.169.254", 443))],
    )
    with pytest.raises(openverse.OpenverseSSRFError):
        openverse.validate_safe_remote_audio_url("https://upload.wikimedia.org/a.mp3", resolve_dns=True)

    monkeypatch.setattr(
        openverse.socket,
        "getaddrinfo",
        lambda *_a, **_kw: [(2, 1, 6, "", ("100.64.0.10", 443))],
    )
    with pytest.raises(openverse.OpenverseSSRFError):
        openverse.validate_safe_remote_audio_url("https://archive.org/download/item/a.mp3", resolve_dns=True)

    # RFC 6052 NAT64 well-known prefix (64:ff9b::/96): allow public embedded IPv4,
    # block loopback/link-local/private/CGNAT embedded IPv4.
    monkeypatch.setattr(
        openverse.socket,
        "getaddrinfo",
        lambda *_a, **_kw: [(10, 1, 6, "", ("64:ff9b::cff1:e002", 443, 0, 0))],
    )
    assert (
        openverse.validate_safe_remote_audio_url("https://archive.org/download/item/a.mp3", resolve_dns=True)
        == "https://archive.org/download/item/a.mp3"
    )
    for bad_nat64 in (
        "64:ff9b::7f00:1",     # 127.0.0.1
        "64:ff9b::a9fe:a9fe",  # 169.254.169.254
        "64:ff9b::6440:a",     # 100.64.0.10
        "64:ff9b::a00:1",      # 10.0.0.1
    ):
        monkeypatch.setattr(
            openverse.socket,
            "getaddrinfo",
            lambda *_a, _ip=bad_nat64, **_kw: [(10, 1, 6, "", (_ip, 443, 0, 0))],
        )
        with pytest.raises(openverse.OpenverseSSRFError):
            openverse.validate_safe_remote_audio_url("https://archive.org/download/item/a.mp3", resolve_dns=True)

    # Non-commercial API providers must be rejected even if passed to verify_source_license.
    ov = openverse.OpenverseClient()
    for excluded in ("freesound", "jamendo"):
        with pytest.raises(openverse.OpenverseLicenseError):
            ov.verify_source_license({
                "source": excluded,
                "license": "cc0",
                "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
                "foreign_landing_url": f"https://{excluded}.org/item/1",
            })


def test_openverse_search_caches_and_enforces_daily_cap(monkeypatch):
    monkeypatch.setenv("VIBE_OPENVERSE_ANON_DAILY_SEARCH_CAP", "1")
    session = MagicMock()
    resp = MagicMock(
        status_code=200,
        headers={"x-ratelimit-limit-anon_search": "10/day", "x-ratelimit-available-anon_search": "9"},
    )
    # Mock Openverse discovery result from commercial-friendly Wikimedia source.
    resp.json.return_value = {
        "result_count": 2,
        "results": [
            {
                "id": "26836818-9f74-4e9a-bede-82be33e61e89",
                "title": "Indian Veena",
                "creator": "artist1",
                "source": "wikimedia",
                "license": "cc0",
                "license_version": "1.0",
                "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
                "url": "https://upload.wikimedia.org/wikipedia/commons/1/11/veena.mp3",
                "foreign_landing_url": "https://commons.wikimedia.org/wiki/File:Veena.mp3",
                "duration": 65000,
                "filetype": "mp3",
            },
            {
                "id": "11111111-1111-1111-1111-111111111111",
                "title": "Copyrighted Track",
                "source": "wikimedia",
                "license": "by-nc",
                "license_url": "https://creativecommons.org/licenses/by-nc/4.0/",
                "url": "https://upload.wikimedia.org/wikipedia/commons/2/22/bad.mp3",
            },
        ],
    }
    session.get.return_value = resp
    client = openverse.OpenverseClient(session=session)

    first = client.search_audio(preset="indian_independent", page=1, page_size=5)
    assert first["cached"] is False
    assert len(first["results"]) == 1
    assert first["skipped_unverified"] == 1
    assert "audio_url" not in first["results"][0]

    second = client.search_audio(preset="indian_independent", page=1, page_size=5)
    assert second["cached"] is True
    assert session.get.call_count == 1

    with pytest.raises(openverse.OpenverseRateLimitError):
        client.search_audio(query="different query", page=1, page_size=5)


# ---------------------------------------------------------------------------
# End-to-end API routes, auth, approval workflow & streaming safeguards
# ---------------------------------------------------------------------------

def test_vibe_routes_auth_import_approval_stream_and_revoke(
    client, db, make_user, mint_token, vibe_sqlite, vibe_b2_env, monkeypatch
):
    # Public health returns only non-secret booleans.
    health = client.get("/api/vibe/health")
    assert health.status_code == 200
    hdata = health.get_json()["data"]
    assert hdata["database_configured"] is True
    assert hdata["storage_configured"] is True
    assert "jdlx-vibe-audio" not in str(hdata)
    assert "super-secret-b2-key-value-never-leak" not in str(hdata)

    # Unauthenticated access rejected.
    assert client.get("/api/vibe/tracks").status_code == 401
    assert client.post("/api/vibe/tracks/abc12345/stream").status_code == 401
    assert client.get("/api/vibe/admin/status").status_code == 401

    chat_user = _register_chat_user(client)
    chat_headers = {"Authorization": f"Bearer {chat_user['chat_token']}"}
    # Normal chat user cannot hit admin routes.
    assert client.get("/api/vibe/admin/status", headers=chat_headers).status_code in (401, 403)

    admin_id = make_user(role="admin")
    _grant_chat_perm(db, admin_id)
    admin_headers = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    # Arbitrary remote URL imports are forbidden.
    bad_import = client.post(
        "/api/vibe/admin/openverse/import",
        headers=admin_headers,
        json={"openverse_id": "26836818-9f74-4e9a-bede-82be33e61e89", "url": "https://evil.example/x.mp3"},
    )
    assert bad_import.status_code == 400

    # Mock Openverse + B2 network calls cleanly (no real upload or bulk import).
    oid = "26836818-9f74-4e9a-bede-82be33e61e89"
    fake_meta = {
        "openverse_id": oid,
        "title": "Raga Kiravani",
        "creator": "L Ramakrishnan",
        "creator_url": "https://commons.wikimedia.org/wiki/File:Kiravani-L_Ramakrishnan.ogg",
        "source": "wikimedia",
        "provider": "wikimedia",
        "license": "cc0",
        "license_version": "1.0",
        "license_url": "https://creativecommons.org/publicdomain/zero/1.0/",
        "license_valid_pd": True,
        "filetype": "mp3",
        "duration_ms": 812430,
        "audio_url": "https://archive.org/download/LR_kIravANI/kiravani_64kb.mp3",
        "audio_url_host": "archive.org",
        "foreign_landing_url": "https://archive.org/details/LR_kIravANI",
        "attribution": "CC0 1.0",
        "tags": ["veena", "indian"],
        "mature": False,
    }
    monkeypatch.setattr(openverse.OpenverseClient, "get_track", lambda _self, _oid: fake_meta)
    monkeypatch.setattr(
        openverse.OpenverseClient,
        "verify_source_license",
        lambda _self, _meta: {
            "license_code": "cc0",
            "license_version": "1.0",
            "license_url": fake_meta["license_url"],
            "source_landing_url": fake_meta["foreign_landing_url"],
            "landing_checked": True,
            "landing_mentions_pd": True,
            "license_status": "unverified",
            "verification_notes": "Checked in test; awaiting admin verification.",
        },
    )
    def _fake_download(_self, _url, max_bytes):
        import hashlib, tempfile
        raw = _fake_mp3_bytes(4096)
        tf = tempfile.NamedTemporaryFile(delete=False)
        tf.write(raw)
        tf.close()
        return tf.name, len(raw), hashlib.sha256(raw).hexdigest(), "mp3", "audio/mpeg"

    monkeypatch.setattr(
        openverse.OpenverseClient,
        "download_verified_audio_to_tempfile",
        _fake_download,
    )
    deleted_keys: list[str] = []
    monkeypatch.setattr(
        b2_storage.BackblazeB2Client,
        "put_audio_file",
        lambda _self, key, path, size_bytes, sha256_hex, ct, metadata=None: {
            "object_key": key,
            "size_bytes": size_bytes,
            "sha256": sha256_hex,
            "etag": "etag-test",
            "content_type": ct,
        },
    )
    monkeypatch.setattr(
        b2_storage.BackblazeB2Client,
        "delete_object",
        lambda _self, key: deleted_keys.append(key) or True,
    )

    imported = client.post(
        "/api/vibe/admin/openverse/import",
        headers=admin_headers,
        json={"openverse_id": oid, "region_tag": "relaxing", "mood": "calm"},
    )
    assert imported.status_code == 201, imported.get_json()
    track_id = imported.get_json()["data"]["track_id"]
    assert imported.get_json()["data"]["status"] == "pending_review"
    assert imported.get_json()["data"]["license_status"] == "unverified"

    # Duplicate import is blocked.
    dup = client.post(
        "/api/vibe/admin/openverse/import",
        headers=admin_headers,
        json={"openverse_id": oid},
    )
    assert dup.status_code == 409

    # Listener cannot see or stream pending_review track.
    assert client.get("/api/vibe/tracks", headers=chat_headers).get_json()["data"]["tracks"] == []
    assert client.post(f"/api/vibe/tracks/{track_id}/stream", headers=chat_headers).status_code == 404

    # Cannot approve/publish before admin verifies license.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_headers,
        json={"action": "publish"},
    ).status_code == 409

    # Reject verifying without both composition AND recording checkboxes.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/verify-license",
        headers=admin_headers,
        json={"license_status": "verified", "composition_verified": True, "recording_verified": False, "notes": "Missing rec"},
    ).status_code == 400

    # Verify both rights -> approve -> publish.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/verify-license",
        headers=admin_headers,
        json={
            "license_status": "verified",
            "composition_verified": True,
            "recording_verified": True,
            "rights_holder": "marvman",
            "notes": "Confirmed CC0 composition and recording on Freesound",
        },
    ).status_code == 200
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_headers,
        json={"action": "approve"},
    ).status_code == 200
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_headers,
        json={"action": "publish"},
    ).status_code == 200

    # Listener sees published track without private object key.
    tracks = client.get("/api/vibe/tracks?region_tag=relaxing", headers=chat_headers).get_json()["data"]["tracks"]
    assert len(tracks) == 1
    assert tracks[0]["id"] == track_id
    assert "audio_object_key" not in tracks[0]

    # Listener gets short-lived presigned B2 stream URL.
    stream_res = client.post(f"/api/vibe/tracks/{track_id}/stream", headers=chat_headers)
    assert stream_res.status_code == 200, stream_res.get_json()
    assert "no-store" in stream_res.headers.get("Cache-Control", "")
    sdata = stream_res.get_json()["data"]
    assert sdata["streaming_mode"] == "online_only"
    assert sdata["download_allowed"] is False
    assert sdata["offline_allowed"] is False
    assert sdata["range_supported"] is True
    assert "response-content-disposition=inline" in sdata["stream_url"]
    assert "super-secret-b2-key-value-never-leak" not in sdata["stream_url"]

    # Published tracks cannot be deleted directly.
    assert client.delete(f"/api/vibe/admin/tracks/{track_id}", headers=admin_headers).status_code == 409

    # Revoking license immediately stops public listing & streaming.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/verify-license",
        headers=admin_headers,
        json={"license_status": "revoked", "notes": "Rights disputed"},
    ).status_code == 200
    assert client.post(f"/api/vibe/tracks/{track_id}/stream", headers=chat_headers).status_code == 404

    # Deleting non-published track removes DB rows + calls B2 delete_object.
    assert client.delete(f"/api/vibe/admin/tracks/{track_id}", headers=admin_headers).status_code == 200
    assert len(deleted_keys) == 1


def test_vibe_stream_enforces_daily_egress_cap(
    client, db, make_user, mint_token, vibe_sqlite, vibe_b2_env, monkeypatch
):
    monkeypatch.setenv("VIBE_DAILY_EGRESS_CAP_BYTES", str(10 * 1024 * 1024))
    chat_user = _register_chat_user(client)
    chat_headers = {"Authorization": f"Bearer {chat_user['chat_token']}"}
    track_id = str(uuid.uuid4())
    now = "2026-12-21T12:00:00Z"
    day = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")

    conn = vibe_db.open_vibe_connection()
    conn.execute(
        """
        INSERT INTO vibe_tracks (
            id, title, audio_object_key, audio_mime_type, audio_size_bytes,
            source_provider, status, is_active, published_at, created_at, updated_at
        ) VALUES (?, 'Cap Test', 'tracks/2026/12/cap.mp3', 'audio/mpeg', 6000000, 'manual', 'published', 1, ?, ?, ?)
        """,
        (track_id, now, now, now),
    )
    conn.execute(
        """
        INSERT INTO vibe_track_licenses (
            id, track_id, license_code, license_url, license_status,
            source_provider, source_landing_url, composition_verified, recording_verified,
            created_at, updated_at
        ) VALUES (?, ?, 'cc0', 'https://creativecommons.org/publicdomain/zero/1.0/', 'verified', 'manual', 'https://freesound.org/s/1', 1, 1, ?, ?)
        """,
        (str(uuid.uuid4()), track_id, now, now),
    )
    conn.execute(
        """
        INSERT INTO vibe_stream_events (track_id, day_utc, event_type, estimated_bytes, created_at)
        VALUES (?, ?, 'stream_url_issued', 6000000, ?)
        """,
        (track_id, day, now),
    )
    conn.commit()
    conn.close()

    res = client.post(f"/api/vibe/tracks/{track_id}/stream", headers=chat_headers)
    assert res.status_code == 429


def test_legacy_unverified_dual_rights_tracks_hidden_from_public_catalogue_and_stream(
    client, vibe_sqlite, vibe_b2_env
):
    chat_user = _register_chat_user(client)
    chat_headers = {"Authorization": f"Bearer {chat_user['chat_token']}"}
    now = "2026-12-21T12:00:00Z"
    legacy_id = "legacy_track_01"
    dual_id = "dual_track_0001"

    conn = vibe_db.open_vibe_connection()
    try:
        rows = (
            (legacy_id, "Legacy Track", "lofi", "lofi", 0),
            (dual_id, "Dual Verified Track", "relaxing", "relaxing", 1),
        )
        for tid, title, slug, region, dual in rows:
            conn.execute(
                """INSERT INTO vibe_tracks (
                       id, title, audio_object_key, audio_mime_type, audio_size_bytes,
                       duration_ms, category_slug, region_tag, source_provider,
                       status, is_active, published_at, created_at, updated_at
                   ) VALUES (?, ?, ?, 'audio/mpeg', 2048, 180000, ?, ?, 'manual',
                       'published', 1, ?, ?, ?)""",
                (tid, title, f"tracks/2026/12/{tid}.mp3", slug, region, now, now, now),
            )
            conn.execute(
                """INSERT INTO vibe_track_licenses (
                       id, track_id, license_code, license_url, license_status,
                       source_provider, source_landing_url,
                       composition_verified, recording_verified, usage_mask,
                       created_at, updated_at
                   ) VALUES (?, ?, 'original', '', 'verified', 'manual',
                       'https://chat.jdlxmobile.in', ?, ?, 1, ?, ?)""",
                (str(uuid.uuid4()), tid, dual, dual, now, now),
            )
        conn.commit()
    finally:
        conn.close()

    listed = client.get("/api/vibe/tracks", headers=chat_headers).get_json()["data"]["tracks"]
    assert [t["id"] for t in listed] == [dual_id]

    by_id = client.get(f"/api/vibe/tracks?ids={legacy_id}", headers=chat_headers).get_json()["data"]["tracks"]
    assert by_id == []

    assert client.get(f"/api/vibe/tracks/{legacy_id}", headers=chat_headers).status_code == 404
    assert client.get(f"/api/vibe/tracks/{dual_id}", headers=chat_headers).status_code == 200

    categories = client.get("/api/vibe/categories", headers=chat_headers).get_json()["data"]["categories"]
    assert {c["slug"] for c in categories} == {"relaxing"}
    assert categories[0]["published_count"] == 1

    assert client.post(f"/api/vibe/tracks/{legacy_id}/stream", headers=chat_headers).status_code == 404
    assert client.post(f"/api/vibe/tracks/{dual_id}/stream", headers=chat_headers).status_code == 200


def test_vibe_admin_rbac_settings_categories_analytics_and_isolation(
    client, db, make_user, mint_token, vibe_sqlite, vibe_b2_env
):
    support_id = make_user(role="support_admin")
    manager_id = make_user(role="manager")
    admin_id = make_user(role="admin")
    for uid in (support_id, manager_id, admin_id):
        _grant_chat_perm(db, uid)

    support_hdr = {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"}
    manager_hdr = {"Authorization": f"Bearer {mint_token(manager_id, role='manager')}"}
    admin_hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    # support_admin can view overview/analytics/storage/logs/categories/settings (read-only)
    assert client.get("/api/vibe/admin/overview", headers=support_hdr).status_code == 200
    assert client.get("/api/vibe/admin/analytics", headers=support_hdr).status_code == 200
    assert client.get("/api/vibe/admin/storage-usage", headers=support_hdr).status_code == 200
    assert client.get("/api/vibe/admin/audit-logs", headers=support_hdr).status_code == 200
    assert client.get("/api/vibe/admin/categories", headers=support_hdr).status_code == 200
    st = client.get("/api/vibe/admin/settings", headers=support_hdr)
    assert st.status_code == 200 and st.get_json()["data"]["can_edit"] is False

    # support_admin blocked from import/verify/publish/delete/settings writes
    assert client.get("/api/vibe/admin/openverse/search?preset=indian_independent", headers=support_hdr).status_code == 403
    assert client.patch("/api/vibe/admin/settings", headers=support_hdr, json={"vibe_enabled": False}).status_code == 403
    assert client.post("/api/vibe/admin/categories", headers=support_hdr, json={"name": "Nope"}).status_code == 403

    # manager can create category, cannot change settings or delete
    assert client.post("/api/vibe/admin/categories", headers=manager_hdr, json={"name": "Fusion", "region_tag": "indian_independent"}).status_code == 201
    assert client.patch("/api/vibe/admin/settings", headers=manager_hdr, json={"vibe_enabled": False}).status_code == 403
    assert client.delete("/api/vibe/admin/tracks/nonexistent1", headers=manager_hdr).status_code == 403

    # Public categories hides empty categories
    chat_user = _register_chat_user(client)
    chat_hdr = {"Authorization": f"Bearer {chat_user['chat_token']}"}
    assert client.get("/api/vibe/categories", headers=chat_hdr).get_json()["data"]["categories"] == []

    # Disabling Vibe pauses listener Vibe endpoints ONLY; JDLX Chat health stays 200 OK
    assert client.patch("/api/vibe/admin/settings", headers=admin_hdr, json={"vibe_enabled": False}).status_code == 200
    assert client.get("/api/vibe/tracks", headers=chat_hdr).status_code == 503
    assert client.get("/api/health").status_code == 200
    assert client.get("/api/health").get_json()["status"] == "ok"

    # Re-enable Vibe and confirm audit logs captured mutations
    assert client.patch("/api/vibe/admin/settings", headers=admin_hdr, json={"vibe_enabled": True}).status_code == 200
    assert client.get("/api/vibe/tracks", headers=chat_hdr).status_code == 200
    logs = client.get("/api/vibe/admin/audit-logs", headers=admin_hdr).get_json()["data"]["logs"]
    assert len(logs) >= 3


def test_wikimedia_and_archive_commercial_license_filters():
    from vibe import wikimedia

    assert wikimedia.is_commons_pd_license("CC0") is True
    assert wikimedia.is_commons_pd_license("Public domain") is True
    assert wikimedia.is_commons_pd_license("CC BY-SA 4.0") is False
    assert wikimedia.is_commons_pd_license("CC BY-NC 4.0") is False

    assert wikimedia.is_archive_pd_license_url("http://creativecommons.org/publicdomain/zero/1.0/") is True
    assert wikimedia.is_archive_pd_license_url("http://creativecommons.org/licenses/publicdomain/") is True
    assert wikimedia.is_archive_pd_license_url("http://creativecommons.org/licenses/by-nc-nd/2.5/") is False
    assert wikimedia.is_archive_pd_license_url("") is False


def test_incompetech_cc_by_attribution_and_filename_validation():
    from vibe import incompetech

    attr = incompetech.build_incompetech_attribution("Vadodora Chill Mix")
    assert "Kevin MacLeod (incompetech.com)" in attr
    assert "https://creativecommons.org/licenses/by/4.0/" in attr
    assert incompetech._parse_length_ms("00:03:43") == 223000

    with pytest.raises(openverse.OpenverseError):
        incompetech.IncompetechClient().get_track_by_filename("../evil.mp3")
    with pytest.raises(openverse.OpenverseError):
        incompetech.IncompetechClient().get_track_by_filename("track.exe")


def test_b2_upload_uses_single_float_timeout(vibe_b2_env):
    session = MagicMock()
    session.put.return_value = MagicMock(status_code=200, headers={"ETag": '"etag-single"'})
    client = b2_storage.BackblazeB2Client(session=session)
    client.put_audio_object("tracks/2026/12/timeout_test.mp3", _fake_mp3_bytes(), "audio/mpeg")
    timeout_arg = session.put.call_args.kwargs["timeout"]
    assert isinstance(timeout_arg, (int, float))
    assert timeout_arg >= 60.0


def test_admin_manual_audio_upload_security_dedup_and_approval(
    client, db, make_user, mint_token, vibe_sqlite, vibe_b2_env, monkeypatch
):
    import io

    support_id = make_user(role="support_admin")
    admin_id = make_user(role="admin")
    _grant_chat_perm(db, support_id)
    _grant_chat_perm(db, admin_id)
    support_hdr = {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"}
    admin_hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    chat_user = _register_chat_user(client)
    chat_hdr = {"Authorization": f"Bearer {chat_user['chat_token']}"}

    monkeypatch.setattr(
        b2_storage.BackblazeB2Client,
        "put_audio_file",
        lambda _self, key, path, size_bytes, sha256_hex, ct, metadata=None: {
            "object_key": key,
            "size_bytes": size_bytes,
            "sha256": sha256_hex,
            "etag": "etag-manual",
            "content_type": ct,
        },
    )

    # RBAC: chat user and support_admin cannot upload.
    assert client.post(
        "/api/vibe/admin/tracks/upload",
        headers=chat_hdr,
        data={"file": (io.BytesIO(_fake_mp3_bytes()), "song.mp3"), "title": "Song", "artist_name": "Art", "license_code": "cc0"},
        content_type="multipart/form-data",
    ).status_code in (401, 403)
    assert client.post(
        "/api/vibe/admin/tracks/upload",
        headers=support_hdr,
        data={"file": (io.BytesIO(_fake_mp3_bytes()), "song.mp3"), "title": "Song", "artist_name": "Art", "license_code": "cc0"},
        content_type="multipart/form-data",
    ).status_code == 403

    # Spoofed HTML disguised as .mp3 is rejected via magic-byte sniffing.
    bad_file = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=admin_hdr,
        data={
            "file": (io.BytesIO(b"<!DOCTYPE html><html>fake</html>"), "fake.mp3"),
            "title": "Fake",
            "artist_name": "Art",
            "license_code": "cc0",
        },
        content_type="multipart/form-data",
    )
    assert bad_file.status_code == 400

    # Invalid license_code rejected.
    bad_lic = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=admin_hdr,
        data={
            "file": (io.BytesIO(_fake_mp3_bytes()), "song.mp3"),
            "title": "Song",
            "artist_name": "Art",
            "license_code": "copyrighted-bollywood",
        },
        content_type="multipart/form-data",
    )
    assert bad_lic.status_code == 400

    # Oversized upload rejected with 413.
    monkeypatch.setenv("VIBE_MAX_IMPORT_BYTES", str(1024 * 1024))
    too_big = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=admin_hdr,
        data={
            "file": (io.BytesIO(_fake_mp3_bytes(1024 * 1024 + 128)), "big.mp3"),
            "title": "Big",
            "artist_name": "Art",
            "license_code": "cc0",
        },
        content_type="multipart/form-data",
    )
    assert too_big.status_code == 413
    monkeypatch.delenv("VIBE_MAX_IMPORT_BYTES", raising=False)

    # Valid CC BY 4.0 upload enters strictly as pending_review / unverified.
    audio_payload = _fake_mp3_bytes(4096)
    res = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=admin_hdr,
        data={
            "file": (io.BytesIO(audio_payload), "my_indie_song.mp3"),
            "title": "Evening Flute",
            "artist_name": "Indie Artist",
            "license_code": "cc-by",
            "region_tag": "instrumental",
            "category_slug": "desi-instrumental",
            "duration_ms": "185000",
            "composition_confirmed": "true",
            "recording_confirmed": "true",
        },
        content_type="multipart/form-data",
    )
    assert res.status_code == 201, res.get_json()
    data = res.get_json()["data"]
    track_id = data["track_id"]
    assert data["status"] == "pending_review"
    assert data["license_status"] == "unverified"
    assert data["duration_ms"] == 185000

    # Duplicate SHA-256 upload is blocked with 409.
    dup = client.post(
        "/api/vibe/admin/tracks/upload",
        headers=admin_hdr,
        data={
            "file": (io.BytesIO(audio_payload), "copy.mp3"),
            "title": "Copy",
            "artist_name": "Indie Artist",
            "license_code": "cc-by",
        },
        content_type="multipart/form-data",
    )
    assert dup.status_code == 409

    # Not visible to listeners until dual-rights verified + published.
    assert client.get("/api/vibe/tracks", headers=chat_hdr).get_json()["data"]["tracks"] == []

    # Verify both rights -> publish -> listener sees auto-generated CC BY attribution + streams.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/verify-license",
        headers=admin_hdr,
        json={
            "license_status": "verified",
            "composition_verified": True,
            "recording_verified": True,
            "rights_holder": "Indie Artist",
            "notes": "Verified original recording & CC BY 4.0 release",
        },
    ).status_code == 200
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 200

    listed = client.get("/api/vibe/tracks?category=desi-instrumental", headers=chat_hdr).get_json()["data"]["tracks"]
    assert len(listed) == 1
    assert listed[0]["id"] == track_id
    assert "CC BY 4.0" in (listed[0]["license"]["attribution"] or "")
    assert "audio_object_key" not in listed[0]

    stream_res = client.post(f"/api/vibe/tracks/{track_id}/stream", headers=chat_hdr)
    assert stream_res.status_code == 200
    assert stream_res.get_json()["data"]["download_allowed"] is False

    # Audit log & import jobs recorded manual_upload.
    jobs = client.get("/api/vibe/admin/import-jobs", headers=admin_hdr).get_json()["data"]["jobs"]
    assert any(j["provider"] == "manual_upload" and j["state"] == "awaiting_approval" for j in jobs)
    logs = client.get("/api/vibe/admin/audit-logs", headers=admin_hdr).get_json()["data"]["logs"]
    assert any(log["action_type"] == "vibe_track_upload" for log in logs)

