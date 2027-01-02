"""Tests for YouTube playlist & multi-link batch preview and pending_review import."""

from __future__ import annotations

import uuid

import pytest

from vibe import config as vibe_config, db as vibe_db, migrations, rate_limit, youtube, youtube_api

FAKE_KEY = "AIzaSy_FAKE_BATCH_KEY_DO_NOT_LEAK"
PLAYLIST_ID = "PL1234567890abcdef"
YT_1 = "dQw4w9WgXcQ"
YT_2 = "aB3_-9xYz01"
YT_3 = "Zz987654321"
YT_4 = "Xy123456789"


class _FakeResp:
    def __init__(self, status_code: int, payload=None):
        self.status_code = status_code
        self._payload = payload

    def json(self):
        return self._payload


class _FakeSession:
    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append({"url": url, "params": params, "headers": headers})
        return self.handler(url, params, headers, timeout)


def _video_item(vid: str, *, title: str = "Song", channel: str = "Artist", embeddable: bool = True, privacy: str = "public"):
    return {
        "id": vid,
        "snippet": {
            "title": f"{title} {vid}",
            "channelTitle": channel,
            "liveBroadcastContent": "none",
            "thumbnails": {"high": {"url": f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"}},
            "defaultAudioLanguage": "hi",
            "tags": ["hindi", "music"],
        },
        "contentDetails": {"duration": "PT3M20S", "licensedContent": False},
        "status": {"uploadStatus": "processed", "privacyStatus": privacy, "embeddable": embeddable, "license": "youtube"},
    }


@pytest.fixture(autouse=True)
def _reset(monkeypatch):
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    youtube_api.reset_youtube_api_cache()
    for key in (
        "VIBE_TURSO_DATABASE_URL",
        "VIBE_TURSO_AUTH_TOKEN",
        "VIBE_FORCE_LOCAL_DB",
        "VIBE_SQLITE_PATH",
        "VIBE_B2_KEY_ID",
        "VIBE_B2_APPLICATION_KEY",
        "YOUTUBE_API_KEY",
        "VIBE_YOUTUBE_DAILY_LOOKUP_CAP",
    ):
        monkeypatch.delenv(key, raising=False)
    yield
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    youtube_api.reset_youtube_api_cache()


@pytest.fixture()
def admin_env(client, db, make_user, mint_token, tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_yt_batch.db")
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test-key")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "test-secret")
    migrations.apply_migrations()

    def _grant(uid):
        db.execute("INSERT OR IGNORE INTO admin_permissions(admin_id, permission) VALUES(?, 'chat')", (uid,))
        db.commit()

    support_id = make_user(role="support_admin")
    admin_id = make_user(role="admin")
    for uid in (support_id, admin_id):
        _grant(uid)

    return {
        "support": {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"},
        "admin": {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"},
    }


def _cfg(cap: int = 100):
    return vibe_config.VibeYouTubeDataConfig(
        api_key=FAKE_KEY,
        cache_ttl_s=3600,
        daily_lookup_cap=cap,
        connect_timeout_s=2.0,
        read_timeout_s=4.0,
    )


def test_extract_youtube_playlist_id_validation():
    for ok in (
        PLAYLIST_ID,
        f"https://www.youtube.com/playlist?list={PLAYLIST_ID}",
        f"https://music.youtube.com/playlist?list={PLAYLIST_ID}",
        f"https://www.youtube.com/watch?v={YT_1}&list={PLAYLIST_ID}",
    ):
        assert youtube.extract_youtube_playlist_id(ok) == PLAYLIST_ID

    for bad in (
        "",
        "short",
        f"http://www.youtube.com/playlist?list={PLAYLIST_ID}",
        f"https://evil.com/playlist?list={PLAYLIST_ID}",
        f"https://user:pass@youtube.com/playlist?list={PLAYLIST_ID}",
        f"https://www.youtube.com:8443/playlist?list={PLAYLIST_ID}",
        f"https://www.youtube.com/playlist?list={PLAYLIST_ID}&list=PLother12345678",
        "https://www.youtube.com/playlist",
    ):
        with pytest.raises(ValueError):
            youtube.extract_youtube_playlist_id(bad)


def test_batch_metadata_chunks_by_50_and_isolates_unavailable():
    ids = [f"vid{idx:08d}" for idx in range(75)]
    ids[2] = YT_2  # non-embeddable
    ids[5] = YT_3  # missing

    def handler(url, params, headers, timeout):
        assert headers["X-Goog-Api-Key"] == FAKE_KEY
        requested = params["id"].split(",")
        assert len(requested) <= 50
        out = []
        for vid in requested:
            if vid == YT_3:
                continue
            out.append(_video_item(vid, embeddable=(vid != YT_2)))
        return _FakeResp(200, {"items": out})

    sess = _FakeSession(handler)
    res = youtube_api.fetch_youtube_videos_metadata_batch(ids, config=_cfg(), session=sess)
    assert res["api_calls"] == 2
    assert len(sess.calls) == 2
    assert len(res["items"]) == 73
    assert res["errors"][YT_2]["code"] == "not_embeddable"
    assert res["errors"][YT_3]["code"] == "not_found"

    # Second pass over cached valid IDs hits cache — zero extra API calls!
    res2 = youtube_api.fetch_youtube_videos_metadata_batch(ids[6:16], config=_cfg(), session=sess)
    assert res2["api_calls"] == 0
    assert res2["items"][ids[6]]["cached"] is True


def test_playlist_pagination_dedupes_and_caps():
    page1_ids = [f"p1x{idx:08d}" for idx in range(50)]
    page2_ids = [page1_ids[0], YT_1, YT_2]

    def handler(url, params, headers, timeout):
        assert headers["X-Goog-Api-Key"] == FAKE_KEY
        token = params.get("pageToken")
        if not token:
            return _FakeResp(200, {
                "pageInfo": {"totalResults": 52},
                "nextPageToken": "PAGE2",
                "items": [{"contentDetails": {"videoId": v}} for v in page1_ids],
            })
        return _FakeResp(200, {
            "pageInfo": {"totalResults": 52},
            "items": [{"contentDetails": {"videoId": v}} for v in page2_ids],
        })

    sess = _FakeSession(handler)
    res = youtube_api.fetch_youtube_playlist_video_ids(PLAYLIST_ID, max_items=60, config=_cfg(), session=sess)
    assert res["api_calls"] == 2
    assert len(res["video_ids"]) == 52
    assert res["truncated"] is False


def test_batch_routes_rbac_lookup_duplicates_and_pending_review_only(client, admin_env, monkeypatch):
    # RBAC enforced on both batch endpoints
    assert client.post("/api/vibe/admin/tracks/youtube/batch/lookup", json={"raw_text": YT_1}).status_code in (401, 403)
    assert client.post("/api/vibe/admin/tracks/youtube/batch/lookup", headers=admin_env["support"], json={"raw_text": YT_1}).status_code == 403
    assert client.post("/api/vibe/admin/tracks/youtube/batch", headers=admin_env["support"], json={"items": []}).status_code == 403

    # Playlist lookup without API key returns 503 clearly
    pl_no_key = client.post(
        "/api/vibe/admin/tracks/youtube/batch/lookup",
        headers=admin_env["admin"],
        json={"playlist_url": f"https://www.youtube.com/playlist?list={PLAYLIST_ID}"},
    )
    assert pl_no_key.status_code == 503

    # Pasted links without API key still return editable manual stubs
    stubs = client.post(
        "/api/vibe/admin/tracks/youtube/batch/lookup",
        headers=admin_env["admin"],
        json={"raw_text": f"https://youtu.be/{YT_1}\n{YT_2}\nbad-link"},
    )
    assert stubs.status_code == 200, stubs.get_json()
    sdata = stubs.get_json()["data"]
    assert sdata["api_configured"] is False
    assert [it["video_id"] for it in sdata["items"]] == [YT_1, YT_2]
    assert len(sdata["skipped"]) == 1

    # Seed one existing track so duplicate detection kicks in
    seed = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_env["admin"],
        json={"video_id": YT_1, "title": "Existing", "artist_name": "Existing Artist"},
    )
    assert seed.status_code == 201

    # Mock API key + batch lookup for playlist containing existing YT_1 + YT_2 + non-embeddable YT_3 + YT_4
    monkeypatch.setenv("YOUTUBE_API_KEY", FAKE_KEY)
    monkeypatch.setattr(
        "vibe.routes.fetch_youtube_playlist_video_ids",
        lambda pid, max_items=500, config=None: {
            "playlist_id": pid,
            "video_ids": [YT_1, YT_2, YT_3, YT_4],
            "total_results": 4,
            "api_calls": 1,
            "truncated": False,
        },
    )
    monkeypatch.setattr(
        "vibe.routes.fetch_youtube_videos_metadata_batch",
        lambda vids, config=None: {
            "items": {
                YT_2: {
                    "video_id": YT_2,
                    "title": "New Song 2",
                    "channel_title": "Ch 2",
                    "duration_ms": 200000,
                    "thumbnail_url": f"https://i.ytimg.com/vi/{YT_2}/hqdefault.jpg",
                    "description": "Nice desc",
                    "tags": ["lofi", "hindi"],
                    "default_language": "hi",
                    "embeddable": True,
                    "privacy_status": "public",
                    "region_restricted": False,
                    "age_restricted": False,
                    "live_broadcast_content": "none",
                    "yt_license": "youtube",
                    "cached": False,
                },
                YT_4: {
                    "video_id": YT_4,
                    "title": "New Song 4",
                    "channel_title": "Ch 4",
                    "duration_ms": 180000,
                    "thumbnail_url": f"https://i.ytimg.com/vi/{YT_4}/hqdefault.jpg",
                    "description": None,
                    "tags": [],
                    "default_language": "pa",
                    "embeddable": True,
                    "privacy_status": "public",
                    "region_restricted": False,
                    "age_restricted": False,
                    "live_broadcast_content": "none",
                    "yt_license": "youtube",
                    "cached": False,
                },
            },
            "errors": {YT_3: {"code": "not_embeddable", "message": "Embedding disabled"}},
            "api_calls": 1,
            "quota_exceeded": False,
        },
    )
    lookup = client.post(
        "/api/vibe/admin/tracks/youtube/batch/lookup",
        headers=admin_env["admin"],
        json={"playlist_url": f"https://www.youtube.com/playlist?list={PLAYLIST_ID}"},
    )
    assert lookup.status_code == 200, lookup.get_json()
    ldata = lookup.get_json()["data"]
    assert ldata["stats"]["ready"] == 2
    assert ldata["stats"]["duplicates"] == 1
    assert ldata["stats"]["skipped"] == 1
    assert ldata["stats"]["api_calls"] == 2

    # Save batch enforces pending_review, unverified, NULL audio_object_key, rejects audio_url, skips dupes
    save = client.post(
        "/api/vibe/admin/tracks/youtube/batch",
        headers=admin_env["admin"],
        json={
            "defaults": {
                "region_tag": "lofi",
                "category_slug": "lofi-beats",
                "genre": "Lo-Fi",
                "mood": "Chill",
                "language": "Hindi",
                "license_code": "original",
            },
            "items": [
                {"video_id": YT_1, "title": "Dupe", "artist_name": "A"},
                {"video_id": YT_2, "title": "New Song 2", "artist_name": "Ch 2", "duration_ms": 200000, "api_status": "verified", "privacy_status": "public", "embeddable": True},
                {"video_id": YT_2, "title": "Dupe In Batch", "artist_name": "Ch 2"},
                {"video_id": YT_4, "title": "Bad", "artist_name": "A", "audio_url": "https://evil.com/a.mp3"},
                {"video_id": YT_4, "title": "New Song 4", "artist_name": "Ch 4", "duration_ms": 180000},
            ],
        },
    )
    assert save.status_code == 201, save.get_json()
    summary = save.get_json()["data"]["summary"]
    assert summary == {"added_count": 2, "duplicate_count": 2, "failed_count": 1}

    # Verify DB strictly keeps both tracks pending_review & unverified with zero audio object key
    conn = vibe_db.open_vibe_connection()
    try:
        rows = conn.execute(
            "SELECT t.source_track_id, t.status, t.composition_verified, t.recording_verified, t.audio_object_key, t.region_tag, l.license_status "
            "FROM vibe_tracks t JOIN vibe_track_licenses l ON l.track_id = t.id "
            "WHERE t.source_track_id IN (?, ?) ORDER BY t.source_track_id",
            (YT_2, YT_4),
        ).fetchall()
    finally:
        conn.close()
    assert len(rows) == 2
    for row in rows:
        assert row[1] == "pending_review"
        assert row[2] == 0
        assert row[3] == 0
        assert row[4] is None
        assert row[5] == "lofi"
        assert row[6] == "unverified"

    # Reject > 500 items cleanly
    too_many = client.post(
        "/api/vibe/admin/tracks/youtube/batch",
        headers=admin_env["admin"],
        json={"items": [{"video_id": YT_1, "title": "T", "artist_name": "A"}] * 501},
    )
    assert too_many.status_code == 400

    # Respect imports_enabled = false
    conn = vibe_db.open_vibe_connection()
    try:
        conn.execute("UPDATE vibe_settings SET value = 'false' WHERE key = 'imports_enabled'")
        conn.commit()
    finally:
        conn.close()
    paused = client.post(
        "/api/vibe/admin/tracks/youtube/batch",
        headers=admin_env["admin"],
        json={"items": [{"video_id": YT_3, "title": "T", "artist_name": "A"}]},
    )
    assert paused.status_code == 403

    # Verify source_provider filter + full verify -> approve -> publish flow on imported YouTube track
    yt_list = client.get(
        "/api/vibe/admin/tracks?license_status=unverified&source_provider=youtube",
        headers=admin_env["admin"],
    )
    assert yt_list.status_code == 200
    yt_tracks = yt_list.get_json()["data"]["tracks"]
    assert len(yt_tracks) == 3
    assert all(t["source_provider"] == "youtube" for t in yt_tracks)
    b2_list = client.get(
        "/api/vibe/admin/tracks?license_status=unverified&source_provider=b2",
        headers=admin_env["admin"],
    )
    assert b2_list.status_code == 200
    assert b2_list.get_json()["data"]["tracks"] == []

    target_id = yt_tracks[0]["id"]
    ver = client.post(
        f"/api/vibe/admin/tracks/{target_id}/verify-license",
        headers=admin_env["admin"],
        json={
            "license_status": "verified",
            "composition_verified": True,
            "recording_verified": True,
            "notes": "Manually reviewed official YouTube embed and rights.",
            "permissions": {"stream": True},
        },
    )
    assert ver.status_code == 200, ver.get_json()
    app_res = client.post(
        f"/api/vibe/admin/tracks/{target_id}/review",
        headers=admin_env["admin"],
        json={"action": "approve"},
    )
    assert app_res.status_code == 200, app_res.get_json()
    pub_res = client.post(
        f"/api/vibe/admin/tracks/{target_id}/review",
        headers=admin_env["admin"],
        json={"action": "publish"},
    )
    assert pub_res.status_code == 200, pub_res.get_json()
    assert pub_res.get_json()["data"]["status"] == "published"

    overview = client.get("/api/vibe/admin/overview", headers=admin_env["admin"])
    assert overview.status_code == 200, overview.get_json()
    counts = overview.get_json()["data"]["tracks"]
    assert counts["unverified"] == 2
    assert counts["unverified_youtube"] == 2
    assert counts["unverified_audio"] == 0
    assert counts["published"] == 1
    assert counts["verified_unpublished"] == 0

    # Verify duration filters separate >15 min Nonstop mixes cleanly on public /tracks
    conn = vibe_db.open_vibe_connection()
    try:
        conn.execute(
            "UPDATE vibe_tracks SET duration_ms = 1200000 WHERE id = ?",
            (target_id,),
        )
        conn.commit()
    finally:
        conn.close()
    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "Listener",
            "username": "nonstop_listener",
            "phone": "9877712345",
            "password": "ExamplePassword123",
        },
    )
    assert reg.status_code == 201, reg.get_json()
    monkeypatch.setattr("vibe.routes.playback_flags", lambda: {"music_youtube": True, "vibe_youtube_only": False})
    chat_hdr = {"Authorization": f"Bearer {reg.json['data']['chat_token']}"}
    nonstop = client.get("/api/vibe/tracks?providers=b2,youtube&min_duration_ms=900001", headers=chat_hdr)
    assert nonstop.status_code == 200, nonstop.get_json()
    assert [t["id"] for t in nonstop.get_json()["data"]["tracks"]] == [target_id]
    regular = client.get("/api/vibe/tracks?providers=b2,youtube&max_duration_ms=900000", headers=chat_hdr)
    assert regular.status_code == 200, regular.get_json()
    assert target_id not in [t["id"] for t in regular.get_json()["data"]["tracks"]]
