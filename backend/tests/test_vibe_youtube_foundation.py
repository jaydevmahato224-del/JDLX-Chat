"""Phase 2 foundation tests for backward-compatible YouTube support in JDLX Vibe."""

from __future__ import annotations

import sqlite3
import uuid

import pytest

from vibe import db as vibe_db, migrations, permissions, rate_limit, youtube

YT_VALID_ID = "dQw4w9WgXcQ"
YT_ALT_ID = "aB3_-9xYz01"
B2_TRACK_ID = "b2_track_0001"
YT_TRACK_ID = "yt_track_0001"
BAD_YT_TRACK_ID = "yt_bad_000001"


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
def foundation_env(client, db, make_user, mint_token, tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_yt.db")
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret")
    migrations.apply_migrations()

    vconn = sqlite3.connect(path)
    now = "2026-12-25T15:00:00Z"
    full_mask = sum(permissions.RIGHTS.values())

    # Valid published B2 track
    vconn.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, category_slug, region_tag,
               audio_object_key, audio_mime_type, audio_size_bytes, duration_ms,
               source_provider, status, is_active, published_at, created_at, updated_at)
           VALUES(?, 'B2 Song', 'Local Artist', 'lofi', 'lofi',
               'tracks/2026/12/b2.mp3', 'audio/mpeg', 1024, 180000,
               'manual', 'published', 1, ?, ?, ?)""",
        (B2_TRACK_ID, now, now, now),
    )
    # Valid published YouTube-only track (audio_object_key is NULL)
    vconn.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, category_slug, region_tag,
               audio_object_key, duration_ms, source_provider, source_track_id,
               status, is_active, published_at, created_at, updated_at)
           VALUES(?, 'YT Song', 'YT Artist', 'classical', 'classical',
               NULL, 210000, 'youtube', ?,
               'published', 1, ?, ?, ?)""",
        (YT_TRACK_ID, YT_VALID_ID, now, now, now),
    )
    # Invalid YouTube-only track (bad video ID)
    vconn.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, category_slug, region_tag,
               audio_object_key, duration_ms, source_provider, source_track_id,
               status, is_active, published_at, created_at, updated_at)
           VALUES(?, 'Bad YT', 'YT Artist', 'classical', 'classical',
               NULL, 210000, 'youtube', 'bad/id?1234',
               'published', 1, ?, ?, ?)""",
        (BAD_YT_TRACK_ID, now, now, now),
    )
    for tid in (B2_TRACK_ID, YT_TRACK_ID, BAD_YT_TRACK_ID):
        vconn.execute(
            """INSERT INTO vibe_track_licenses(id, track_id, license_code, license_url,
                   license_status, source_provider, source_landing_url,
                   composition_verified, recording_verified, usage_mask, created_at, updated_at)
               VALUES(?, ?, 'original', '', 'verified', 'manual', 'https://chat.jdlxmobile.in',
                   1, 1, ?, ?, ?)""",
            (str(uuid.uuid4()), tid, full_mask, now, now),
        )
    vconn.commit()

    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "YT Tester",
            "username": f"yt_{uuid.uuid4().hex[:6]}",
            "phone": f"98888{uuid.uuid4().int % 100000:05d}",
            "password": "ExamplePassword123",
        },
    )
    assert reg.status_code == 201, reg.get_json()
    chat_hdr = {"Authorization": f"Bearer {reg.json['data']['chat_token']}"}

    admin_id = make_user(role="admin")
    db.execute("INSERT OR IGNORE INTO admin_permissions(admin_id, permission) VALUES(?, 'chat')", (admin_id,))
    db.commit()
    admin_hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"}

    yield chat_hdr, admin_hdr, db, vconn
    vconn.close()


def test_youtube_video_id_validation_and_provider_parsing():
    assert youtube.is_valid_youtube_video_id(YT_VALID_ID) is True
    assert youtube.is_valid_youtube_video_id(YT_ALT_ID) is True
    assert youtube.validate_youtube_video_id(f"  {YT_VALID_ID}  ") == YT_VALID_ID

    for invalid in (
        None,
        12345678901,
        "",
        "short123",
        "too_long_1234",
        "https://youtu.be/dQw4w9WgXcQ",
        "dQw4w9WgXc/",
        "dQw4w9WgXc?",
        "dQw4w9WgXc ",
        "dQw4w9WgXc.",
    ):
        assert youtube.is_valid_youtube_video_id(invalid) is False
        with pytest.raises(ValueError):
            youtube.validate_youtube_video_id(invalid)

    assert youtube.parse_requested_providers(None) == frozenset({"b2"})
    assert youtube.parse_requested_providers("") == frozenset({"b2"})
    assert youtube.parse_requested_providers("unknown") == frozenset({"b2"})
    assert youtube.parse_requested_providers(123) == frozenset({"b2"})
    assert youtube.parse_requested_providers("b2,youtube") == frozenset({"b2", "youtube"})
    assert youtube.parse_requested_providers(["youtube"]) == frozenset({"youtube"})


def test_permitted_sql_preserves_legacy_b2_requirement_by_default():
    legacy = permissions.permitted_sql("listen")
    assert legacy.endswith("AND t.audio_object_key IS NOT NULL")
    assert "youtube" not in legacy

    with_yt = permissions.permitted_sql("listen", allow_youtube=True)
    assert "t.audio_object_key IS NOT NULL OR" in with_yt
    assert "source_provider = 'youtube'" in with_yt


def test_sqlite_glob_matches_only_valid_11_char_youtube_ids():
    conn = sqlite3.connect(":memory:")
    conn.execute("CREATE TABLE t (audio_object_key TEXT, source_provider TEXT, source_track_id TEXT)")
    cases = [
        ("ok_b2", "tracks/a.mp3", "manual", "anything"),
        ("bad_b2_null", None, "manual", YT_VALID_ID),
        ("ok_yt", None, "youtube", YT_VALID_ID),
        ("ok_yt_dash_under", None, "youtube", "-_012345678"),
        ("bad_yt_short", None, "youtube", "abc1234567"),
        ("bad_yt_long", None, "youtube", "abc123456789"),
        ("bad_yt_slash", None, "youtube", "abc12/67890"),
        ("bad_yt_space", None, "youtube", "abc12 67890"),
        ("bad_yt_dot", None, "youtube", "abc12.67890"),
        ("bad_yt_null", None, "youtube", None),
    ]
    conn.execute("CREATE TABLE labeled (label TEXT, audio_object_key TEXT, source_provider TEXT, source_track_id TEXT)")
    conn.executemany("INSERT INTO labeled VALUES (?, ?, ?, ?)", cases)
    legacy_sql = youtube.playable_track_sql("labeled", allow_b2=True, allow_youtube=False)
    yt_sql = youtube.playable_track_sql("labeled", allow_b2=True, allow_youtube=True)
    assert {r[0] for r in conn.execute(f"SELECT label FROM labeled WHERE {legacy_sql}")} == {"ok_b2"}
    assert {r[0] for r in conn.execute(f"SELECT label FROM labeled WHERE {yt_sql}")} == {
        "ok_b2",
        "ok_yt",
        "ok_yt_dash_under",
    }
    conn.close()


def test_music_youtube_flag_defaults_off_and_gates_capability(client, foundation_env):
    chat_hdr, _admin_hdr, db, _vconn = foundation_env

    row = db.execute("SELECT enabled FROM chat_feature_flags WHERE flag_key = 'music_youtube'").fetchone()
    assert row is not None and row[0] == 0

    # Legacy client (no providers param) sees only B2 tracks and categories.
    res = client.get("/api/vibe/tracks", headers=chat_hdr)
    assert res.status_code == 200
    tracks = res.json["data"]["tracks"]
    assert [t["id"] for t in tracks] == [B2_TRACK_ID]
    assert tracks[0]["playback_provider"] == "b2"
    assert "youtube_video_id" not in tracks[0]
    assert "audio_object_key" not in tracks[0]

    cats = client.get("/api/vibe/categories", headers=chat_hdr).json["data"]["categories"]
    assert [c["slug"] for c in cats] == ["lofi"]

    # Even with providers=b2,youtube, music_youtube=0 keeps YouTube hidden.
    res_off = client.get("/api/vibe/tracks?providers=b2,youtube", headers=chat_hdr)
    assert [t["id"] for t in res_off.json["data"]["tracks"]] == [B2_TRACK_ID]
    assert client.get(f"/api/vibe/tracks/{YT_TRACK_ID}?providers=b2,youtube", headers=chat_hdr).status_code == 404
    assert client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"]},
    ).status_code == 404

    # Enable music_youtube flag through the real admin feature-flag API and verify no-store.
    feat_off = client.get("/api/chat/features")
    assert feat_off.status_code == 200
    assert feat_off.headers.get("Cache-Control") == "no-store"
    assert feat_off.json["data"]["flags"]["music_youtube"] is False

    toggle_on = client.post(
        "/api/chat/admin/features",
        headers=_admin_hdr,
        json={"flag_key": "music_youtube", "enabled": True},
    )
    assert toggle_on.status_code == 200, toggle_on.get_json()
    assert toggle_on.json["data"]["enabled"] is True

    feat_on = client.get("/api/chat/features")
    assert feat_on.status_code == 200
    assert feat_on.headers.get("Cache-Control") == "no-store"
    assert feat_on.json["data"]["flags"]["music_youtube"] is True

    # Legacy client STILL sees only B2 tracks (no unauthorized YouTube exposure).
    legacy_after = client.get("/api/vibe/tracks", headers=chat_hdr).json["data"]["tracks"]
    assert [t["id"] for t in legacy_after] == [B2_TRACK_ID]
    assert client.get(f"/api/vibe/tracks/{YT_TRACK_ID}", headers=chat_hdr).status_code == 404
    assert client.post(f"/api/vibe/tracks/{YT_TRACK_ID}/stream", headers=chat_hdr).status_code == 404

    # Capable client sees B2 + valid YouTube (never invalid YouTube IDs).
    capable = client.get("/api/vibe/tracks?providers=b2,youtube", headers=chat_hdr).json["data"]["tracks"]
    by_id = {t["id"]: t for t in capable}
    assert set(by_id) == {B2_TRACK_ID, YT_TRACK_ID}
    assert BAD_YT_TRACK_ID not in by_id
    assert by_id[YT_TRACK_ID]["playback_provider"] == "youtube"
    assert by_id[YT_TRACK_ID]["youtube_video_id"] == YT_VALID_ID
    assert by_id[YT_TRACK_ID]["streaming_policy"]["range_supported"] is False
    assert "audio_object_key" not in by_id[YT_TRACK_ID]

    cats_cap = client.get("/api/vibe/categories?providers=b2,youtube", headers=chat_hdr).json["data"]["categories"]
    assert {c["slug"] for c in cats_cap} == {"lofi", "classical"}

    # Stream endpoint returns YouTube descriptor (no B2 URL) only for capable non-social callers.
    stream_yt = client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"]},
    )
    assert stream_yt.status_code == 200, stream_yt.get_json()
    sdata = stream_yt.json["data"]
    assert sdata["playback_provider"] == "youtube"
    assert sdata["youtube_video_id"] == YT_VALID_ID
    assert "stream_url" not in sdata
    assert sdata["download_allowed"] is False

    # Social contexts stay B2-only by default and honor feature flags when opted in (Phase 5).
    import social_music
    assert list(social_music.licensed([B2_TRACK_ID, YT_TRACK_ID], "listen", flags=feat_on.json["data"]["flags"])) == [B2_TRACK_ID]
    assert client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"], "social": {"use": "share"}},
    ).status_code == 403  # music_share is off by default
    db.execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key = 'music_share'")
    db.commit()
    # Legacy social caller (omitting providers) still gets 404 for YouTube tracks.
    assert client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"social": {"use": "share"}},
    ).status_code == 404
    # Capable social caller gets YouTube descriptor when both music_share & music_youtube are ON.
    yt_social = client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"], "social": {"use": "share"}},
    )
    assert yt_social.status_code == 200
    assert yt_social.json["data"]["playback_provider"] == "youtube"
    assert yt_social.json["data"]["youtube_video_id"] == YT_VALID_ID
    assert "stream_url" not in yt_social.json["data"]
    assert client.post(
        f"/api/vibe/tracks/{B2_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"], "social": {"use": "share"}},
    ).status_code == 200

    # Provider-only query returns only YouTube rows.
    yt_only = client.get("/api/vibe/tracks?providers=youtube", headers=chat_hdr).json["data"]["tracks"]
    assert [t["id"] for t in yt_only] == [YT_TRACK_ID]
    assert client.post(
        f"/api/vibe/tracks/{B2_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["youtube"]},
    ).status_code == 404


def test_admin_publish_keeps_b2_requirement_and_allows_valid_youtube_only(client, foundation_env):
    _chat_hdr, admin_hdr, _db, vconn = foundation_env
    now = "2026-12-25T15:00:00Z"

    rows = [
        ("pub_b2_missing", "manual", None),
        ("pub_yt_bad", "youtube", "invalid"),
        ("pub_yt_good", "youtube", YT_ALT_ID),
    ]
    for tid, provider, stid in rows:
        vconn.execute(
            """INSERT INTO vibe_tracks(id, title, audio_object_key, source_provider, source_track_id,
                   status, is_active, created_at, updated_at)
               VALUES(?, ?, NULL, ?, ?, 'approved', 1, ?, ?)""",
            (tid, tid, provider, stid, now, now),
        )
        vconn.execute(
            """INSERT INTO vibe_track_licenses(id, track_id, license_code, license_url,
                   license_status, source_provider, source_landing_url,
                   composition_verified, recording_verified, usage_mask, created_at, updated_at)
               VALUES(?, ?, 'original', '', 'verified', ?, 'https://chat.jdlxmobile.in',
                   1, 1, 1, ?, ?)""",
            (str(uuid.uuid4()), tid, provider, now, now),
        )
    vconn.commit()

    # Non-YouTube track without audio_object_key stays blocked (409).
    assert client.post(
        "/api/vibe/admin/tracks/pub_b2_missing/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 409

    # YouTube track with invalid ID stays blocked (409).
    assert client.post(
        "/api/vibe/admin/tracks/pub_yt_bad/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 409

    # YouTube track with valid 11-char ID + dual verified rights can publish.
    ok = client.post(
        "/api/vibe/admin/tracks/pub_yt_good/review",
        headers=admin_hdr,
        json={"action": "publish"},
    )
    assert ok.status_code == 200, ok.get_json()
    assert ok.json["data"]["status"] == "published"

    # Unverified YouTube track still blocked from publish by dual-rights check.
    vconn.execute(
        """INSERT INTO vibe_tracks(id, title, audio_object_key, source_provider, source_track_id,
               status, is_active, created_at, updated_at)
           VALUES('pub_yt_unver', 'Unverified YT', NULL, 'youtube', 'Zz987654321',
               'pending_review', 1, ?, ?)""",
        (now, now),
    )
    vconn.execute(
        """INSERT INTO vibe_track_licenses(id, track_id, license_code, license_url,
               license_status, source_provider, source_landing_url,
               composition_verified, recording_verified, usage_mask, created_at, updated_at)
           VALUES(?, 'pub_yt_unver', 'original', '', 'unverified', 'youtube', 'https://chat.jdlxmobile.in',
               0, 0, 1, ?, ?)""",
        (str(uuid.uuid4()), now, now),
    )
    vconn.commit()
    assert client.post(
        "/api/vibe/admin/tracks/pub_yt_unver/review",
        headers=admin_hdr,
        json={"action": "publish"},
    ).status_code == 409


def test_youtube_stream_works_without_b2_when_enabled_and_preserves_rate_limit_and_503(
    client, foundation_env, monkeypatch
):
    chat_hdr, _admin_hdr, db, _vconn = foundation_env
    monkeypatch.delenv("VIBE_B2_KEY_ID", raising=False)
    monkeypatch.delenv("VIBE_B2_APPLICATION_KEY", raising=False)

    # Legacy B2 caller still receives 503 when B2 is unconfigured.
    assert client.post(f"/api/vibe/tracks/{B2_TRACK_ID}/stream", headers=chat_hdr).status_code == 503

    # Flag OFF keeps YouTube disabled -> 503/404, never leaks video ID.
    res_off = client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["youtube"]},
    )
    assert res_off.status_code in (404, 503)

    db.execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key = 'music_youtube'")
    db.commit()

    # With flag ON and B2 unconfigured, YouTube still resolves while B2 returns 503.
    res_yt = client.post(
        f"/api/vibe/tracks/{YT_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["youtube"]},
    )
    assert res_yt.status_code == 200
    assert res_yt.json["data"]["youtube_video_id"] == YT_VALID_ID

    res_b2 = client.post(
        f"/api/vibe/tracks/{B2_TRACK_ID}/stream",
        headers=chat_hdr,
        json={"providers": ["b2", "youtube"]},
    )
    assert res_b2.status_code == 503

    # Keep B2 helper untouched check.
    assert vibe_db.check_vibe_db_connectivity()["reachable"] is True


def test_youtube_only_restricts_all_listener_paths_and_restores_audio(client, foundation_env):
    chat, admin, db, catalogue = foundation_env
    flags_url = "/api/chat/admin/features"
    tracks = "/api/vibe/tracks"
    providers = ["b2", "youtube"]
    mixed = "?providers=b2,youtube"
    music = "/api/chat/music"

    def toggle(key, enabled):
        response = client.post(flags_url, headers=admin, json={"flag_key": key, "enabled": enabled})
        assert response.status_code == 200
        assert response.json["data"]["enabled"] is enabled

    def ids(query):
        res = client.get(tracks + query, headers=chat)
        assert res.status_code == 200
        return {t["id"] for t in res.json["data"]["tracks"]}

    key = "vibe_youtube_only"
    assert client.get("/api/chat/features").json["data"]["flags"][key] is False
    assert client.post(flags_url, headers=chat, json={"flag_key": key, "enabled": True}).status_code in (401, 403)
    assert client.post(flags_url, headers=admin, json={"flag_key": key, "enabled": "false"}).status_code == 400
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key LIKE 'music_%'")
    db.commit()
    assert ids(mixed) == {B2_TRACK_ID, YT_TRACK_ID}
    room = client.post(music + "/sessions", headers=chat, json={"track_id": B2_TRACK_ID}).json["data"]
    toggle(key, True)
    flags = client.get("/api/chat/features").json["data"]["flags"]
    assert flags[key] and flags["music_youtube"] and flags["music_share"] and flags["music_listen"]
    assert not any(flags[k] for k in ("music_profile", "music_mood", "music_status"))
    for query in ("", "?providers=unknown", "?providers=b2", mixed + "&ids=" + B2_TRACK_ID):
        assert ids(query) == set()
    assert ids(mixed) == ids("?providers=youtube") == ids(mixed + "&use=listen") == {YT_TRACK_ID}
    cats = client.get("/api/vibe/categories" + mixed, headers=chat).json["data"]["categories"]
    assert [c["slug"] for c in cats] == ["classical"]
    assert client.get(f"{tracks}/{B2_TRACK_ID}{mixed}", headers=chat).status_code == 404
    assert client.get(f"{tracks}/{YT_TRACK_ID}{mixed}", headers=chat).status_code == 200
    for body in ({}, {"providers": ["b2"]}, {"providers": providers},
                 {"providers": providers, "social": {"use": "share"}}):
        assert client.post(f"{tracks}/{B2_TRACK_ID}/stream", headers=chat, json=body).status_code == 404
    stream = client.post(f"{tracks}/{YT_TRACK_ID}/stream", headers=chat, json={"providers": providers})
    assert stream.json["data"]["playback_provider"] == "youtube" and "stream_url" not in stream.json["data"]
    for tid, expected in ((B2_TRACK_ID, 404), (YT_TRACK_ID, 200)):
        body = {"track_id": tid, "providers": providers}
        assert client.post(music + "/resolve", headers=chat, json={**body, "use": "share"}).status_code == expected
        assert client.post(music + "/sessions", headers=chat, json=body).status_code == expected
    # A listener can still leave a room created before the policy changed.
    room_url = f"{music}/sessions/{room['id']}"
    assert client.post(room_url, headers=chat, json={"action": "end", "revision": room["revision"]}).status_code == 200
    admin_rows = client.get("/api/vibe/admin/tracks?source_provider=b2", headers=admin).json["data"]["tracks"]
    assert [t["id"] for t in admin_rows] == [B2_TRACK_ID]
    catalogue.execute("UPDATE vibe_track_licenses SET recording_verified=0 WHERE track_id=?", (YT_TRACK_ID,))
    catalogue.commit()
    assert not ids(mixed)
    assert client.post(f"{tracks}/{YT_TRACK_ID}/stream", headers=chat, json={"providers": providers}).status_code == 404
    catalogue.execute("UPDATE vibe_track_licenses SET recording_verified=1 WHERE track_id=?", (YT_TRACK_ID,))
    catalogue.commit()
    toggle("music_youtube", False)
    assert not ids(mixed)
    toggle(key, False)
    assert ids(mixed) == {B2_TRACK_ID}
    assert client.post(f"{tracks}/{B2_TRACK_ID}/stream", headers=chat, json={}).status_code == 200
    restored = client.get("/api/chat/features").json["data"]["flags"]
    assert all(restored[k] for k in ("music_profile", "music_mood", "music_status"))
