"""Phase 9 tests: backend-only YouTube Data API v3 client & admin workflow.

All outbound HTTP calls are mocked; no real API key or network access required.
"""

from __future__ import annotations

import json
import uuid

import pytest
import requests

from vibe import config as vibe_config, db as vibe_db, migrations, rate_limit, youtube_api

FAKE_KEY = "AIzaSy_FAKE_TEST_KEY_DO_NOT_LEAK_98765"
YT_ID = "dQw4w9WgXcQ"
YT_ID_2 = "aB3_-9xYz01"
YT_ID_3 = "Zz987654321"


class _FakeResp:
    def __init__(self, status_code: int, payload=None, json_error: bool = False):
        self.status_code = status_code
        self._payload = payload
        self._json_error = json_error

    def json(self):
        if self._json_error:
            raise ValueError("Invalid JSON")
        return self._payload


class _FakeSession:
    def __init__(self, handler):
        self.handler = handler
        self.calls = []

    def get(self, url, params=None, headers=None, timeout=None):
        self.calls.append({"url": url, "params": params, "headers": headers, "timeout": timeout})
        return self.handler(url, params, headers, timeout)


def _sample_item(
    *,
    video_id: str = YT_ID,
    title: str = "Mock Raga",
    channel: str = "Mock Channel",
    duration: str = "PT3M45S",
    embeddable: bool = True,
    privacy: str = "public",
    upload_status: str = "processed",
    region_restriction=None,
    age_restricted: bool = False,
    live: str = "none",
    yt_license: str = "creativeCommon",
    description: str | None = None,
    tags: list[str] | None = None,
    category_id: str | None = "10",
    default_language: str | None = None,
):
    content_details = {"duration": duration, "licensedContent": False}
    if region_restriction is not None:
        content_details["regionRestriction"] = region_restriction
    if age_restricted:
        content_details["contentRating"] = {"ytRating": "ytAgeRestricted"}
    snippet = {
        "title": title,
        "channelTitle": channel,
        "liveBroadcastContent": live,
        "thumbnails": {
            "default": {"url": f"https://i.ytimg.com/vi/{video_id}/default.jpg"},
            "high": {"url": f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"},
        },
    }
    if description is not None:
        snippet["description"] = description
    if tags is not None:
        snippet["tags"] = tags
    if category_id is not None:
        snippet["categoryId"] = category_id
    if default_language is not None:
        snippet["defaultAudioLanguage"] = default_language
    return {
        "items": [
            {
                "id": video_id,
                "snippet": snippet,
                "contentDetails": content_details,
                "status": {
                    "uploadStatus": upload_status,
                    "privacyStatus": privacy,
                    "embeddable": embeddable,
                    "madeForKids": False,
                    "license": yt_license,
                },
            }
        ]
    }


@pytest.fixture(autouse=True)
def _reset_youtube_api(monkeypatch):
    youtube_api.reset_youtube_api_cache()
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    monkeypatch.delenv("YOUTUBE_API_KEY", raising=False)
    monkeypatch.delenv("VIBE_YOUTUBE_CACHE_TTL_S", raising=False)
    monkeypatch.delenv("VIBE_YOUTUBE_DAILY_LOOKUP_CAP", raising=False)
    yield
    youtube_api.reset_youtube_api_cache()
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()


@pytest.fixture()
def admin_api_env(client, db, make_user, mint_token, tmp_path, monkeypatch):
    path = str(tmp_path / "vibe_yt_api.db")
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
    _grant(support_id)
    _grant(admin_id)
    reg = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": "Listener",
            "username": f"ytapi_{uuid.uuid4().hex[:6]}",
            "phone": f"98666{uuid.uuid4().int % 100000:05d}",
            "password": "ExamplePassword123",
        },
    )
    assert reg.status_code == 201
    return {
        "support": {"Authorization": f"Bearer {mint_token(support_id, role='support_admin')}"},
        "admin": {"Authorization": f"Bearer {mint_token(admin_id, role='admin')}"},
        "user": {"Authorization": f"Bearer {reg.json['data']['chat_token']}"},
        "db": db,
    }


def test_parse_iso8601_duration_ms():
    assert youtube_api.parse_iso8601_duration_ms("PT3M45S") == 225_000
    assert youtube_api.parse_iso8601_duration_ms("PT1H2M3S") == 3_723_000
    assert youtube_api.parse_iso8601_duration_ms("PT30S") == 30_000
    assert youtube_api.parse_iso8601_duration_ms("P0D") is None
    assert youtube_api.parse_iso8601_duration_ms("PT0S") is None
    assert youtube_api.parse_iso8601_duration_ms("PT7H") is None
    assert youtube_api.parse_iso8601_duration_ms("invalid") is None
    assert youtube_api.parse_iso8601_duration_ms(None) is None


def test_client_sends_header_key_caches_and_respects_daily_cap(monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", FAKE_KEY)
    monkeypatch.setenv("VIBE_YOUTUBE_DAILY_LOOKUP_CAP", "2")
    cfg = vibe_config.get_vibe_youtube_data_config()
    sess = _FakeSession(
        lambda *_args: _FakeResp(
            200,
            _sample_item(
                region_restriction={"blocked": ["us", "XX1"]},
                age_restricted=True,
                live="none",
            ),
        )
    )

    first = youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=sess)
    assert len(sess.calls) == 1
    call = sess.calls[0]
    assert call["url"] == "https://www.googleapis.com/youtube/v3/videos"
    assert "key" not in call["params"]
    assert FAKE_KEY not in json.dumps(call["params"])
    assert call["headers"]["X-Goog-Api-Key"] == FAKE_KEY
    assert call["timeout"] == (4.0, 8.0)

    assert first["title"] == "Mock Raga"
    assert first["channel_title"] == "Mock Channel"
    assert first["duration_ms"] == 225_000
    assert first["thumbnail_url"] == f"https://i.ytimg.com/vi/{YT_ID}/hqdefault.jpg"
    assert first["embeddable"] is True
    assert first["region_restricted"] is True
    assert first["blocked_regions"] == ["US"]
    assert first["age_restricted"] is True
    assert first["cached"] is False
    assert FAKE_KEY not in json.dumps(first)

    # Cache hit skips outbound call and quota consumption.
    second = youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=sess)
    assert second["cached"] is True
    assert len(sess.calls) == 1

    # Second unique video consumes 2nd quota slot; third hits daily cap cleanly.
    youtube_api.fetch_youtube_video_metadata(YT_ID_2, config=cfg, session=sess)
    assert len(sess.calls) == 2
    with pytest.raises(youtube_api.YouTubeQuotaExceededError):
        youtube_api.fetch_youtube_video_metadata(YT_ID_3, config=cfg, session=sess)
    assert len(sess.calls) == 2


def test_client_handles_unavailable_private_non_embeddable_and_sanitizes_errors(monkeypatch):
    monkeypatch.setenv("YOUTUBE_API_KEY", FAKE_KEY)
    cfg = vibe_config.get_vibe_youtube_data_config()

    # Empty items -> 404 not_found (and negative-cached).
    empty_sess = _FakeSession(lambda *_a: _FakeResp(200, {"items": []}))
    with pytest.raises(youtube_api.YouTubeVideoUnavailableError) as exc:
        youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=empty_sess)
    assert exc.value.code == "not_found" and exc.value.status_code == 404
    with pytest.raises(youtube_api.YouTubeVideoUnavailableError):
        youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=empty_sess)
    assert len(empty_sess.calls) == 1

    # Private / non-embeddable / deleted upload.
    for payload, expected_code in (
        (_sample_item(privacy="private"), "private"),
        (_sample_item(embeddable=False), "not_embeddable"),
        (_sample_item(upload_status="rejected"), "upload_unavailable"),
    ):
        youtube_api.reset_youtube_api_cache()
        sess = _FakeSession(lambda *_a, p=payload: _FakeResp(200, p))
        with pytest.raises(youtube_api.YouTubeVideoUnavailableError) as err:
            youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=sess)
        assert err.value.code == expected_code and err.value.status_code == 422

    # Quota exceeded, rate limit, forbidden key, timeout, request error, bad JSON: never leak key.
    for handler, expected_cls in (
        (lambda *_a: _FakeResp(403, {"error": {"errors": [{"reason": "quotaExceeded", "message": FAKE_KEY}]}}), youtube_api.YouTubeQuotaExceededError),
        (lambda *_a: _FakeResp(403, {"error": {"errors": [{"reason": "keyInvalid", "message": FAKE_KEY}]}}), youtube_api.YouTubeApiError),
        (lambda *_a: _FakeResp(429, {}), youtube_api.YouTubeApiRateLimitError),
        (lambda *_a: _FakeResp(200, json_error=True), youtube_api.YouTubeApiError),
    ):
        youtube_api.reset_youtube_api_cache()
        sess = _FakeSession(handler)
        with pytest.raises(expected_cls) as err:
            youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=sess)
        assert FAKE_KEY not in str(err.value)

    def _timeout(*_a):
        raise requests.exceptions.Timeout(f"timeout {FAKE_KEY}")

    youtube_api.reset_youtube_api_cache()
    with pytest.raises(youtube_api.YouTubeApiError) as err:
        youtube_api.fetch_youtube_video_metadata(YT_ID, config=cfg, session=_FakeSession(_timeout))
    assert err.value.code == "timeout" and FAKE_KEY not in str(err.value)


def test_admin_lookup_and_ingestion_workflow_with_mocked_api(client, admin_api_env, monkeypatch):
    admin_hdr = admin_api_env["admin"]
    support_hdr = admin_api_env["support"]
    user_hdr = admin_api_env["user"]

    # RBAC enforced even when key is absent.
    assert client.post("/api/vibe/admin/tracks/youtube/lookup", json={"video_id": YT_ID}).status_code in (401, 403)
    assert client.post("/api/vibe/admin/tracks/youtube/lookup", headers=user_hdr, json={"video_id": YT_ID}).status_code in (401, 403)
    assert client.post("/api/vibe/admin/tracks/youtube/lookup", headers=support_hdr, json={"video_id": YT_ID}).status_code == 403

    # Key missing -> 503 sanitized.
    miss = client.post("/api/vibe/admin/tracks/youtube/lookup", headers=admin_hdr, json={"video_id": YT_ID})
    assert miss.status_code == 503
    assert miss.get_json()["data"]["code"] == "not_configured"

    # Configure fake key and mock outbound HTTP.
    monkeypatch.setenv("YOUTUBE_API_KEY", FAKE_KEY)
    state = {"mode": "ok"}

    def _mock_session_get(self, url, params=None, headers=None, timeout=None):
        assert headers.get("X-Goog-Api-Key") == FAKE_KEY
        if state["mode"] == "not_embeddable":
            return _FakeResp(200, _sample_item(video_id=params["id"], embeddable=False))
        if state["mode"] == "quota":
            return _FakeResp(403, {"error": {"errors": [{"reason": "quotaExceeded"}]}})
        return _FakeResp(
            200,
            _sample_item(
                video_id=params["id"],
                title="Verified Mock Track",
                channel="Mock Studio",
                duration="PT2M30S",
                region_restriction={"blocked": ["CA"]},
            ),
        )

    monkeypatch.setattr(requests.Session, "get", _mock_session_get)

    # Lookup succeeds without leaking API key.
    res = client.post(
        "/api/vibe/admin/tracks/youtube/lookup",
        headers=admin_hdr,
        json={"youtube_url": f"https://www.youtube.com/watch?v={YT_ID}"},
    )
    assert res.status_code == 200, res.get_json()
    raw_text = json.dumps(res.get_json())
    assert FAKE_KEY not in raw_text
    assert res.json["data"]["duration_ms"] == 150_000
    assert res.json["data"]["region_restricted"] is True

    # Non-embeddable video rejected on ingestion!
    state["mode"] = "not_embeddable"
    blocked = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={"video_id": YT_ID_2, "title": "Blocked", "artist_name": "Artist"},
    )
    assert blocked.status_code == 422
    assert blocked.get_json()["data"]["code"] == "not_embeddable"

    # Valid video auto-fills duration & thumbnail, keeps pending_review + unverified!
    state["mode"] = "ok"
    created = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={"video_id": YT_ID, "title": "Verified Mock Track", "artist_name": "Mock Studio"},
    )
    assert created.status_code == 201, created.get_json()
    data = created.json["data"]
    assert FAKE_KEY not in json.dumps(data)
    assert data["status"] == "pending_review"
    assert data["license_status"] == "unverified"
    assert data["duration_ms"] == 150_000
    assert data["cover_url"] == f"https://i.ytimg.com/vi/{YT_ID}/hqdefault.jpg"
    assert data["api_verification"]["status"] == "verified"
    assert data["api_verification"]["cached"] is True

    conn = vibe_db.open_vibe_connection()
    row = conn.execute(
        "SELECT composition_verified, recording_verified, verification_notes, raw_metadata_json FROM vibe_track_licenses WHERE track_id = ?",
        (data["track_id"],),
    ).fetchone()
    assert row[0] == 0 and row[1] == 0
    assert "region restrictions" in row[2].lower()
    assert FAKE_KEY not in row[3]
    conn.close()

    # Quota hit during creation falls back cleanly to manual pending_review/unverified entry.
    state["mode"] = "quota"
    fallback = client.post(
        "/api/vibe/admin/tracks/youtube",
        headers=admin_hdr,
        json={"video_id": YT_ID_3, "title": "Manual Fallback", "artist_name": "Artist"},
    )
    assert fallback.status_code == 201, fallback.get_json()
    assert fallback.json["data"]["status"] == "pending_review"
    assert fallback.json["data"]["license_status"] == "unverified"
    assert fallback.json["data"]["api_verification"]["status"] == "skipped_quota"

    # music_youtube flag remains OFF by default.
    flag = admin_api_env["db"].execute(
        "SELECT enabled FROM chat_feature_flags WHERE flag_key = 'music_youtube'"
    ).fetchone()
    assert flag is not None and flag[0] == 0


def test_youtube_search_metadata_autofill_edit_and_ranking(client, admin_api_env, monkeypatch):
    admin_hdr = admin_api_env["admin"]
    user_hdr = admin_api_env["user"]
    monkeypatch.setenv("YOUTUBE_API_KEY", FAKE_KEY)

    # Enable music_youtube only for this test's search ranking verification.
    admin_api_env["db"].execute(
        "INSERT OR REPLACE INTO chat_feature_flags(flag_key, enabled) VALUES('music_youtube', 1)"
    )
    admin_api_env["db"].commit()

    def _mock_get(self, url, params=None, headers=None, timeout=None):
        vid = params["id"]
        if vid == YT_ID:
            return _FakeResp(
                200,
                _sample_item(
                    video_id=vid,
                    title="Deedaar (Lyrics)",
                    channel="7Alfaaz",
                    description="Midnight   acoustic\x07\n\n\nballad about monsoon rain.",
                    tags=["lofi", "Lofi", "monsoon", "  Hindi   Indie  ", "rain"],
                    default_language="hi-IN",
                ),
            )
        if vid == YT_ID_2:
            return _FakeResp(
                200,
                _sample_item(
                    video_id=vid,
                    title="Rainy Night Echoes",
                    channel="Studio Two",
                    description="Calm piano instrumental",
                    tags=["piano", "chill"],
                ),
            )
        return _FakeResp(
            200,
            _sample_item(
                video_id=vid,
                title="Evening Sitar",
                channel="Studio Three",
                description="Live concert recorded during a rain storm in Jaipur.",
                tags=["sitar", "classical"],
            ),
        )

    monkeypatch.setattr(requests.Session, "get", _mock_get)

    # Lookup exposes sanitized description, deduplicated tags, category_id, default_language.
    lookup = client.post("/api/vibe/admin/tracks/youtube/lookup", headers=admin_hdr, json={"video_id": YT_ID})
    assert lookup.status_code == 200, lookup.get_json()
    meta = lookup.json["data"]
    assert meta["description"] == "Midnight   acoustic\n\nballad about monsoon rain."
    assert meta["tags"] == ["lofi", "monsoon", "Hindi Indie", "rain"]
    assert meta["category_id"] == "10"
    assert meta["default_language"] == "hi-IN"
    assert FAKE_KEY not in json.dumps(meta)

    # Create three tracks (auto-filling description, search_tags, and language from YouTube API).
    track_ids = {}
    for vid, title, artist in (
        (YT_ID, "Deedaar (Lyrics)", "7Alfaaz"),
        (YT_ID_2, "Rainy Night Echoes", "Studio Two"),
        (YT_ID_3, "Evening Sitar", "Studio Three"),
    ):
        res = client.post(
            "/api/vibe/admin/tracks/youtube",
            headers=admin_hdr,
            json={"video_id": vid, "title": title, "artist_name": artist},
        )
        assert res.status_code == 201, res.get_json()
        data = res.json["data"]
        assert data["status"] == "pending_review"
        assert data["license_status"] == "unverified"
        track_ids[vid] = data["track_id"]

    # Auto-filled values saved cleanly on YT_ID.
    admin_list = client.get("/api/vibe/admin/tracks?q=monsoon", headers=admin_hdr)
    assert admin_list.status_code == 200
    matches = admin_list.json["data"]["tracks"]
    assert len(matches) == 1 and matches[0]["id"] == track_ids[YT_ID]
    assert matches[0]["language"] == "Hindi"
    assert matches[0]["search_tags"] == "lofi, monsoon, Hindi Indie, rain"
    assert "ballad about monsoon rain." in matches[0]["description"]

    # Edit search metadata via PATCH.
    patch_res = client.patch(
        f"/api/vibe/admin/tracks/{track_ids[YT_ID]}",
        headers=admin_hdr,
        json={"search_tags": ["lofi", "rain", "acoustic", "RAIN"], "description": "Edited search desc rain"},
    )
    assert patch_res.status_code == 200

    # Verify and publish all 3 tracks so public search ranking can be tested.
    for tid in track_ids.values():
        assert client.post(
            f"/api/vibe/admin/tracks/{tid}/verify-license",
            headers=admin_hdr,
            json={
                "license_status": "verified",
                "composition_verified": True,
                "recording_verified": True,
                "notes": "Confirmed rights for test",
                "permissions": {"stream": True},
            },
        ).status_code == 200
        assert client.post(
            f"/api/vibe/admin/tracks/{tid}/review",
            headers=admin_hdr,
            json={"action": "publish"},
        ).status_code == 200

    # Public search for "rain": title match -> tag match -> description-only match.
    pub = client.get("/api/vibe/tracks?providers=b2,youtube&q=rain", headers=user_hdr)
    assert pub.status_code == 200, pub.get_json()
    items = pub.json["data"]["tracks"]
    assert [it["id"] for it in items] == [track_ids[YT_ID_2], track_ids[YT_ID], track_ids[YT_ID_3]]
    # Raw YouTube description is not dumped into public list cards.
    assert "description" not in items[0]
    assert "search_tags" not in items[0]
