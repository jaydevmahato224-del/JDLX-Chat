"""Tests for C5 DB release before outbound HTTP/Vibe calls and poll rate limits."""

from unittest.mock import MagicMock

import chat_innovation_routes as cir
import chat_routes
import social_music


def _register_user(client, username, phone):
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
    return {"Authorization": f"Bearer {data['chat_token']}"}, int(data["user"]["id"])


def test_poll_and_call_state_endpoints_rate_limit_before_db(client, monkeypatch):
    headers, _uid = _register_user(client, "c5_poll_rl", "9877100001")
    scopes = []

    def deny_rl(scope, key, max_requests=120, window_seconds=60):
        scopes.append(scope)
        return False

    monkeypatch.setattr(chat_routes, "_check_memory_rate_limit", deny_rl)
    monkeypatch.setattr(
        chat_routes._ROOM_EVENT_HUB,
        "acquire",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("room event hub should not acquire when rate-limited")),
    )
    monkeypatch.setattr(
        chat_routes,
        "get_chat_room_for_user",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("room query should not run when rate-limited")),
    )
    monkeypatch.setattr(
        chat_routes,
        "_group_call_room",
        lambda *a, **kw: (_ for _ in ()).throw(AssertionError("group call query should not run when rate-limited")),
    )

    for path in (
        "/api/chat/rooms/1/events",
        "/api/chat/calls/incoming",
        "/api/chat/rooms/1/call/state",
        "/api/chat/rooms/1/group-call/1/state",
    ):
        res = client.get(path, headers=headers)
        assert res.status_code == 429, f"{path} returned {res.status_code}"

    assert scopes == ["room_events", "call_incoming", "call_state", "group_call_state"]


def test_check_url_safety_releases_db_before_external_http(client, monkeypatch):
    headers, _uid = _register_user(client, "c5_url_db", "9877100002")
    monkeypatch.setenv("PRIVACY_SHIELD_LOOKUP_URL", "https://reputation.invalid/check")

    events = []
    real_get_db = chat_routes.get_db

    def tracked_get_db():
        conn = real_get_db()

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(conn, name)

            def close(self):
                events.append("db_close")
                return conn.close()

        events.append("db_open")
        return TrackedConn()

    def fake_post(url, json=None, timeout=None):
        events.append("external_post")
        resp = MagicMock(ok=True, content=b"{}")
        resp.json.return_value = {"flagged": False}
        return resp

    monkeypatch.setattr(cir, "get_db", tracked_get_db)
    monkeypatch.setattr(cir.requests, "post", fake_post)

    res = client.post(
        "/api/chat/safety/check-url",
        headers=headers,
        json={"url": "https://example.org/hello", "external_lookup_consented": True},
    )
    assert res.status_code == 200, res.get_json()
    idx = events.index("external_post")
    assert events[:idx] == ["db_open", "db_close"]
    assert events[idx + 1:] == ["db_open", "db_close"]


def test_social_music_resolve_and_set_song_release_chat_db_before_vibe_call(client, db, monkeypatch):
    headers, _uid = _register_user(client, "c5_music_db", "9877100003")
    db.execute(
        "INSERT OR REPLACE INTO chat_feature_flags (flag_key, enabled) VALUES ('music_profile', 1)"
    )
    db.execute(
        "INSERT OR REPLACE INTO chat_feature_flags (flag_key, enabled) VALUES ('music_share', 1)"
    )
    db.commit()

    open_count = {"n": 0}
    real_get_db = social_music.get_db

    def tracked_get_db():
        conn = real_get_db()
        open_count["n"] += 1

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(conn, name)

            def close(self):
                open_count["n"] -= 1
                return conn.close()

        return TrackedConn()

    def fake_checked(tid, use, *, flags, allow_youtube=False):
        assert open_count["n"] == 0, f"Chat DB still open ({open_count['n']}) during Vibe lookup!"
        return {"id": tid, "title": "Song"}

    monkeypatch.setattr(social_music, "get_db", tracked_get_db)
    monkeypatch.setattr(social_music, "checked_track", fake_checked)

    res_resolve = client.post(
        "/api/chat/music/resolve",
        headers=headers,
        json={"track_id": "track_12345678", "use": "share"},
    )
    assert res_resolve.status_code == 200, res_resolve.get_json()

    res_profile = client.put(
        "/api/chat/music/profile",
        headers=headers,
        json={"use": "profile", "track_id": "track_12345678"},
    )
    assert res_profile.status_code == 200, res_profile.get_json()
    assert open_count["n"] == 0


def test_create_status_handles_checked_track_errors_without_none_close_500(client, db, monkeypatch):
    headers, _uid = _register_user(client, "c5_status_err", "9877100009")
    db.execute("INSERT OR REPLACE INTO chat_feature_flags (flag_key, enabled) VALUES ('status_stories', 1)")
    db.execute("INSERT OR REPLACE INTO chat_feature_flags (flag_key, enabled) VALUES ('music_status', 1)")
    db.commit()

    def raise_music_error(tid, use, *, flags):
        raise social_music.MusicError("Track removed", 404)

    monkeypatch.setattr(social_music, "checked_track", raise_music_error)
    res_404 = client.post(
        "/api/chat/statuses",
        headers=headers,
        json={"status_type": "text", "text_content": "Listening", "music_track_id": "track_12345678"},
    )
    assert res_404.status_code == 404, res_404.get_json()

    def raise_vibe_down(tid, use, *, flags):
        raise social_music.VibeDatabaseUnavailable("vibe down")

    monkeypatch.setattr(social_music, "checked_track", raise_vibe_down)
    res_503 = client.post(
        "/api/chat/statuses",
        headers=headers,
        json={"status_type": "text", "text_content": "Listening", "music_track_id": "track_12345678"},
    )
    assert res_503.status_code == 503, res_503.get_json()
