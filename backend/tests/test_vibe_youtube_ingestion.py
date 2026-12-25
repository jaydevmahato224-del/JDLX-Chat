"""Phase 3 tests: Admin YouTube track ingestion, validation, RBAC, and isolation."""

from __future__ import annotations

import uuid

import pytest

from vibe import b2_storage, db as vibe_db, migrations, rate_limit, youtube

YT_ID = "dQw4w9WgXcQ"
YT_ID_2 = "aB3_-9xYz01"
YT_ID_3 = "Zz987654321"


@pytest.fixture(autouse=True)
def _reset_vibe(monkeypatch):
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    for key in (
        "VIBE_TURSO_DATABASE_URL",
        "VIBE_TURSO_AUTH_TOKEN",
        "VIBE_FORCE_LOCAL_DB",
        "VIBE_SQLITE_PATH",
        "VIBE_B2_KEY_ID",
        "VIBE_B2_APPLICATION_KEY",
    ):
        monkeypatch.delenv(key, raising=False)
    yield
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()


@pytest.fixture()
def admin_env(client, db, make_user, mint_token, tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_yt_ingest.db")
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret")
    migrations.apply_migrations()

    def _grant(uid):
        db.execute("INSERT OR IGNORE INTO admin_permissions(admin_id, permission) VALUES(?, 'chat')", (uid,))
        db.commit()

    support_id = make_user(role="support_admin")
    manager_id = make_user(role="manager")
    admin_id = make_user(role="admin")
    for uid in (support_id, manager_id, admin_id):
        _grant(uid)

    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "Listener",
            "username": f"yt_u_{uuid.uuid4().hex[:6]}",
            "phone": f"98777{uuid.uuid4().int % 100000:05d}",
            "password": "ExamplePassword123",
        },
    )
    assert reg.status_code == 201, reg.get_json()

    return {
        "support": {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"},
        "manager": {"Authorization": f"Bearer {mint_token(manager_id, role='manager')}"},
        "admin": {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"},
        "user": {"Authorization": f"Bearer {reg.json['data']['chat_token']}"},
        "db": db,
    }


def test_extract_youtube_video_id_accepts_valid_and_rejects_invalid():
    for sample in (
        YT_ID,
        f"  {YT_ID}  ",
        f"https://www.youtube.com/watch?v={YT_ID}",
        f"https://youtube.com/watch?v={YT_ID}&list=PL12345&t=30",
        f"https://m.youtube.com/watch?v={YT_ID}",
        f"https://music.youtube.com/watch?v={YT_ID}",
        f"https://youtu.be/{YT_ID}",
        f"https://youtu.be/{YT_ID}?si=abcdef",
        f"https://www.youtube.com/embed/{YT_ID}",
        f"https://www.youtube-nocookie.com/embed/{YT_ID}?rel=0",
        f"https://www.youtube.com/shorts/{YT_ID}",
        f"https://www.youtube.com/live/{YT_ID}",
    ):
        assert youtube.extract_youtube_video_id(sample) == YT_ID

    for bad in (
        None,
        123,
        "",
        "short123",
        "too_long_1234",
        f"http://www.youtube.com/watch?v={YT_ID}",
        f"https://evil.com/watch?v={YT_ID}",
        f"https://youtube.com.evil.com/watch?v={YT_ID}",
        f"https://user:pass@youtube.com/watch?v={YT_ID}",
        f"https://www.youtube.com:8443/watch?v={YT_ID}",
        f"https://www.youtube.com/watch?v={YT_ID}&v={YT_ID_2}",
        f"https://youtu.be/{YT_ID}/extra",
        f"https://www.youtube.com/embed/{YT_ID}/extra",
        "https://www.youtube.com/playlist?list=PL12345",
        "https://www.youtube.com/@channel",
        "javascript:alert(1)",
    ):
        with pytest.raises(ValueError):
            youtube.extract_youtube_video_id(bad)


def test_admin_auth_and_rbac_for_youtube_ingestion(client, admin_env):
    payload = {"youtube_url": f"https://youtu.be/{YT_ID}", "title": "Track", "artist_name": "Artist"}

    # Unauthenticated and regular chat user blocked.
    assert client.post("/api/vibe/admin/tracks/youtube", json=payload).status_code in (401, 403)
    assert client.post("/api/vibe/admin/tracks/youtube", headers=admin_env["user"], json=payload).status_code in (401, 403)

    # support_admin lacks vibe.import -> 403.
    assert client.post("/api/vibe/admin/tracks/youtube", headers=admin_env["support"], json=payload).status_code == 403

    # manager has vibe.import -> 201.
    ok = client.post("/api/vibe/admin/tracks/youtube", headers=admin_env["manager"], json=payload)
    assert ok.status_code == 201, ok.get_json()
    assert ok.json["data"]["status"] == "pending_review"
    assert ok.json["data"]["license_status"] == "unverified"


def test_youtube_ingestion_metadata_validation_duplicates_and_no_download(client, admin_env, monkeypatch):
    admin_hdr = admin_env["admin"]
    user_hdr = admin_env["user"]

    # Prove B2 upload is never invoked for YouTube tracks.
    def _forbid_b2(*_args, **_kwargs):
        raise AssertionError("B2 storage must not be called for YouTube entries")

    monkeypatch.setattr(b2_storage.BackblazeB2Client, "put_audio_object", _forbid_b2)
    monkeypatch.setattr(b2_storage.BackblazeB2Client, "delete_object", _forbid_b2)

    # Validation errors.
    for bad_body in (
        {"youtube_url": "https://evil.com/video", "title": "T", "artist_name": "A"},
        {"video_id": YT_ID, "youtube_url": f"https://youtu.be/{YT_ID_2}", "title": "T", "artist_name": "A"},
        {"video_id": YT_ID, "audio_url": "https://example.com/a.mp3", "title": "T", "artist_name": "A"},
        {"video_id": YT_ID, "title": "", "artist_name": "A"},
        {"video_id": YT_ID, "title": "T", "artist_name": ""},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "duration_ms": -1},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "duration_ms": True},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "duration_ms": 21600001},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "region_tag": "invalid_region"},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "category_slug": "INVALID SLUG!"},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "cover_url": "http://insecure.example/c.png"},
        {"video_id": YT_ID, "title": "T", "artist_name": "A", "license_code": "gpl"},
    ):
        res = client.post("/api/vibe/admin/tracks/youtube", headers=admin_hdr, json=bad_body)
        assert res.status_code == 400, (bad_body, res.get_json())

    # Valid creation even if composition_confirmed/recording_confirmed are True:
    # must STILL enter as pending_review + unverified!
    res = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={
            "youtube_url": f"https://www.youtube.com/watch?v={YT_ID}&t=12",
            "title": "Evening Raga",
            "artist_name": "Test Ensemble",
            "album_title": "Live Sessions",
            "duration_ms": 245000,
            "category_slug": "classical",
            "region_tag": "classical",
            "genre": "Classical",
            "mood": "Calm",
            "language": "Instrumental",
            "cover_url": "https://example.com/cover.jpg",
            "license_code": "cc-by",
            "composition_confirmed": True,
            "recording_confirmed": True,
            "rights_notes": "Submitted for dual check",
        },
    )
    assert res.status_code == 201, res.get_json()
    created = res.json["data"]
    track_id = created["track_id"]
    assert created["video_id"] == YT_ID
    assert created["source_provider"] == "youtube"
    assert created["embed_url"] == f"https://www.youtube-nocookie.com/embed/{YT_ID}"
    assert created["status"] == "pending_review"
    assert created["license_status"] == "unverified"

    # Verify DB fields strictly match contract.
    conn = vibe_db.open_vibe_connection()
    row = conn.execute(
        "SELECT source_provider, source_track_id, audio_object_key, status, composition_verified, recording_verified FROM vibe_tracks WHERE id = ?",
        (track_id,),
    ).fetchone()
    assert tuple(row) == ("youtube", YT_ID, None, "pending_review", 0, 0)
    lic = conn.execute(
        "SELECT license_status, composition_verified, recording_verified, source_provider FROM vibe_track_licenses WHERE track_id = ?",
        (track_id,),
    ).fetchone()
    assert tuple(lic) == ("unverified", 0, 0, "youtube")
    conn.close()

    # Duplicate rejected (both raw ID and alternate URL form).
    dup = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={"youtube_url": f"https://youtu.be/{YT_ID}", "title": "Dup", "artist_name": "Artist"},
    )
    assert dup.status_code == 409

    # Cannot publish before dual-rights verification.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 409

    # Admin B2 preview endpoint returns 404 (no B2 object key).
    assert client.post(f"/api/vibe/admin/tracks/{track_id}/preview", headers=admin_hdr).status_code == 404

    # Verify dual rights -> approve -> publish.
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/verify-license",
        headers=admin_hdr,
        json={
            "license_status": "verified",
            "composition_verified": True,
            "recording_verified": True,
            "notes": "Confirmed rights and embed permission",
            "permissions": {"stream": True},
        },
    ).status_code == 200
    assert client.post(
        f"/api/vibe/admin/tracks/{track_id}/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 200

    # Feature flag OFF: hidden from BOTH legacy clients AND capable clients!
    assert client.get("/api/vibe/tracks", headers=user_hdr).json["data"]["tracks"] == []
    assert client.get("/api/vibe/tracks?providers=b2,youtube", headers=user_hdr).json["data"]["tracks"] == []
    assert client.get(f"/api/vibe/tracks/{track_id}?providers=b2,youtube", headers=user_hdr).status_code == 404
    assert client.post(
        f"/api/vibe/tracks/{track_id}/stream",
        headers=user_hdr,
        json={"providers": ["b2", "youtube"]},
    ).status_code == 404

    # Feature flag ON: still hidden from legacy clients, visible to capable clients.
    admin_env["db"].execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key = 'music_youtube'")
    admin_env["db"].commit()
    assert client.get("/api/vibe/tracks", headers=user_hdr).json["data"]["tracks"] == []
    capable = client.get("/api/vibe/tracks?providers=b2,youtube", headers=user_hdr).json["data"]["tracks"]
    assert [t["id"] for t in capable] == [track_id]
    assert capable[0]["playback_provider"] == "youtube"
    assert capable[0]["youtube_video_id"] == YT_ID

    # Audit log and import job recorded cleanly without bytes_downloaded.
    logs = client.get("/api/vibe/admin/audit-logs?action_type=vibe_youtube_add", headers=admin_hdr).json["data"]["logs"]
    assert len(logs) == 1
    jobs = client.get("/api/vibe/admin/import-jobs", headers=admin_hdr).json["data"]["jobs"]
    assert jobs[0]["provider"] == "youtube" and jobs[0]["bytes_downloaded"] == 0

    # Unpublish + delete succeeds without calling B2 delete_object.
    assert client.post(f"/api/vibe/admin/tracks/{track_id}/review", headers=admin_hdr, json={"action": "unpublish"}).status_code == 200
    assert client.delete(f"/api/vibe/admin/tracks/{track_id}", headers=admin_hdr).status_code == 200


def test_imports_disabled_blocks_youtube_creation(client, admin_env):
    admin_hdr = admin_env["admin"]
    assert client.patch("/api/vibe/admin/settings", headers=admin_hdr, json={"imports_enabled": False}).status_code == 200
    res = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={"video_id": YT_ID_3, "title": "Paused Test", "artist_name": "Artist"},
    )
    assert res.status_code == 403
