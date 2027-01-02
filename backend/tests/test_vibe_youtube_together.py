"""Phase 5 end-to-end tests: YouTube inside existing Vibe Together & Listen Together."""

from __future__ import annotations

import json as _json
import sqlite3
import uuid

import pytest

from vibe import migrations, rate_limit
from vibe.permissions import RIGHTS

B2_ID = "b2_phase5_01"
YT_ID = "yt_phase5_01"
YT_VID = "dQw4w9WgXcQ"
ROOT = "/api/chat/music"


@pytest.fixture()
def yt_social_env(client, db, tmp_path, monkeypatch):
    import chat_innovation_routes
    import chat_routes

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda *_: None)
    monkeypatch.setattr(chat_innovation_routes, "broadcast_supabase_chat_event", lambda *_: None)
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    path = str(tmp_path / "catalog_p5.db")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "isolated-test")
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    migrations.apply_migrations()

    cat = sqlite3.connect(path)
    full_mask = sum(RIGHTS.values())
    cat.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, mood, audio_object_key,
               audio_mime_type, duration_ms, source_provider, status, is_active, created_at, updated_at)
           VALUES(?, 'B2 Track', 'Local', 'calm', 'tracks/2026/12/b2p5.mp3',
               'audio/mpeg', 180000, 'manual', 'published', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
        (B2_ID,),
    )
    cat.execute(
        """INSERT INTO vibe_tracks(id, title, artist_name, mood, audio_object_key,
               duration_ms, source_provider, source_track_id, status, is_active, created_at, updated_at)
           VALUES(?, 'YT Track', 'YT Artist', 'calm', NULL,
               210000, 'youtube', ?, 'published', 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
        (YT_ID, YT_VID),
    )
    for tid, provider in ((B2_ID, "manual"), (YT_ID, "youtube")):
        cat.execute(
            """INSERT INTO vibe_track_licenses(id, track_id, license_code, license_url,
                   license_status, source_provider, source_landing_url,
                   composition_verified, recording_verified, usage_mask, created_at, updated_at)
               VALUES(?, ?, 'original', '', 'verified', ?, 'https://chat.jdlxmobile.in',
                   1, 1, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
            (str(uuid.uuid4()), tid, provider, full_mask),
        )
    cat.commit()

    users = []
    for i in range(3):
        res = client.post(
            "/api/chat/auth/register",
            json={
                "full_name": f"P5 User {i}",
                "username": f"p5_user_{i}_{uuid.uuid4().hex[:4]}",
                "phone": f"98499{i}{uuid.uuid4().int % 10000:04d}",
                "password": "ExamplePassword123",
            },
        )
        assert res.status_code == 201, res.get_json()
        users.append((res.json["data"]["user"]["id"], {"Authorization": "Bearer " + res.json["data"]["chat_token"]}))

    (a, ha), (b, hb), (c, hc) = users
    # Enable existing music flags, keeping music_youtube OFF first to verify gating.
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key LIKE 'music_%' AND flag_key != 'music_youtube'")
    db.commit()
    req = client.post("/api/chat/friends/request", headers=ha, json={"target_user_id": b})
    room = client.post(
        "/api/chat/friends/respond",
        headers=hb,
        json={"request_id": req.json["data"]["request_id"], "action": "accept"},
    )
    yield a, ha, b, hb, c, hc, room.json["data"]["room_id"], cat, db
    cat.close()
    migrations.reset_schema_ready_cache()


def test_youtube_vibe_together_full_lifecycle_permissions_presence_and_legacy_safety(client, yt_social_env):
    a, ha, b, hb, c, hc, rid, cat, db = yt_social_env
    cap = {"providers": ["b2", "youtube"]}
    ctx_a = {"mode": "together", "room_id": rid, "device": "a" * 32, "chat_present": True}
    ctx_b = {"mode": "together", "room_id": rid, "device": "b" * 32, "chat_present": True}

    # Feature flag OFF blocks creating a YouTube Vibe Together room even for capable clients.
    assert client.post(ROOT + "/sessions", headers=ha, json={**ctx_a, **cap, "track_id": YT_ID}).status_code == 404

    # Enable music_youtube.
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_youtube'")
    db.commit()

    # Legacy client (no providers) cannot create a YouTube Vibe Together room.
    assert client.post(ROOT + "/sessions", headers=ha, json={**ctx_a, "track_id": YT_ID}).status_code == 404

    # Reset invite throttle bucket after the two rejected negative checks above
    # (verifying together_invite rate limiting itself stayed active).
    rate_limit.reset_vibe_rate_limits()

    # Capable host creates YouTube Vibe Together room.
    created = client.post(ROOT + "/sessions", headers=ha, json={**ctx_a, **cap, "track_id": YT_ID})
    assert created.status_code == 200, created.get_json()
    room = created.json["data"]
    sid = room["id"]
    path = ROOT + "/sessions/" + sid
    assert room["waiting"] and not room["playing"]
    assert room["track"]["playback_provider"] == "youtube"
    assert room["track"]["youtube_video_id"] == YT_VID
    assert "audio_object_key" not in room["track"]

    # Legacy peer preview never leaks youtube_video_id and cannot join.
    legacy_prev = client.post(path, headers=hb, json={**ctx_b, "action": "preview"}).json["data"]
    assert legacy_prev["track"] is None
    assert client.post(path, headers=hb, json={**ctx_b, "action": "join", "revision": room["revision"]}).status_code == 409

    # Non-member cannot preview or join.
    assert client.post(path, headers=hc, json={**ctx_b, **cap, "action": "preview"}).status_code == 404

    # Capable peer joins -> starts playing both with lead-in anchor_ms > server_ms.
    joined = client.post(
        path,
        headers=hb,
        json={**ctx_b, **cap, "action": "join", "revision": room["revision"]},
    ).json["data"]
    assert joined["playing"] and joined["anchor_ms"] > joined["server_ms"]

    # Both can authorize YouTube stream descriptor under same-chat + device lease checks.
    def stream(hdr, ctx, providers=cap["providers"]):
        body = {"social": {"use": "listen", "subject": sid, **ctx}}
        if providers is not None:
            body["providers"] = providers
        return client.post(f"/api/vibe/tracks/{YT_ID}/stream", headers=hdr, json=body)

    s_b = stream(hb, ctx_b)
    assert s_b.status_code == 200, s_b.get_json()
    assert s_b.json["data"]["playback_provider"] == "youtube"
    assert s_b.json["data"]["youtube_video_id"] == YT_VID
    assert "stream_url" not in s_b.json["data"]

    # Legacy stream call omitting providers gets 404 (no leak).
    assert stream(hb, ctx_b, providers=None).status_code == 404

    # Legacy client sync gets 409 and MUST NOT pause or reset the playing YouTube session.
    assert client.post(path, headers=hb, json={**ctx_b, "action": "sync"}).status_code == 409
    check = client.post(path, headers=ha, json={**ctx_a, **cap, "action": "sync"}).json["data"]
    assert check["playing"] and check["track_id"] == YT_ID

    # Lyrics cleanly return 404 for YouTube tracks.
    assert client.post(
        path,
        headers=hb,
        json={**ctx_b, **cap, "action": "lyrics", "track_id": YT_ID, "version": "a" * 32},
    ).status_code == 404

    # Non-host cannot seek/pause/enqueue; host can enqueue B2 track and switch next.
    assert client.post(
        path, headers=hb, json={**ctx_b, **cap, "action": "pause", "revision": check["revision"], "control_version": 1}
    ).status_code == 403
    enq = client.post(
        path,
        headers=ha,
        json={**ctx_a, **cap, "action": "enqueue", "track_id": B2_ID, "revision": check["revision"], "control_version": 1},
    ).json["data"]
    assert enq["queue"][0]["id"] == B2_ID and enq["queue"][0]["playback_provider"] == "b2"

    # Control handover works identically.
    req_ctrl = client.post(path, headers=hb, json={**ctx_b, **cap, "action": "request", "revision": enq["revision"]}).json["data"]
    moved = client.post(path, headers=ha, json={**ctx_a, **cap, "action": "accept", "revision": req_ctrl["revision"]}).json["data"]
    assert moved["host_id"] == b and moved["control_version"] == 2

    # Same-chat presence stale blocks YouTube stream and holds room on sync.
    state = _json.loads(db.execute("SELECT together_json FROM chat_music_sessions WHERE id=?", (sid,)).fetchone()[0])
    state["chat_seen"][str(a)] -= 20000
    db.execute("UPDATE chat_music_sessions SET together_json=? WHERE id=?", (_json.dumps(state), sid))
    db.commit()
    assert stream(ha, ctx_a).status_code == 403
    held = client.post(path, headers=hb, json={**ctx_b, **cap, "action": "sync"}).json["data"]
    assert held["held"] and not held["playing"]

    # Ready resumes with presence refreshed.
    resumed = client.post(path, headers=ha, json={**ctx_a, **cap, "action": "ready", "revision": held["revision"]}).json["data"]
    assert resumed["playing"] and stream(ha, ctx_a).status_code == 200

    # Late device claim triggers hold.
    claimed = client.post(
        path, headers=ha, json={**ctx_a, **cap, "device": "d" * 32, "action": "claim", "revision": resumed["revision"]}
    ).json["data"]
    assert claimed["held"] and not claimed["playing"]
    assert stream(ha, ctx_a).status_code == 403  # old device lease revoked

    # New host can switch to B2 track via next.
    ready2 = client.post(
        path, headers=ha, json={**ctx_a, **cap, "device": "d" * 32, "action": "ready", "revision": claimed["revision"]}
    ).json["data"]
    switched = client.post(
        path,
        headers=hb,
        json={**ctx_b, **cap, "action": "next", "revision": ready2["revision"], "control_version": 2},
    ).json["data"]
    assert switched["track_id"] == B2_ID and switched["track"]["playback_provider"] == "b2"

    # Unlicensed / missing listen grant rejects YouTube track.
    cat.execute("UPDATE vibe_track_licenses SET usage_mask=1 WHERE track_id=?", (YT_ID,))
    cat.commit()
    assert client.post(
        path,
        headers=hb,
        json={**ctx_b, **cap, "action": "change", "track_id": YT_ID, "revision": switched["revision"], "control_version": 2},
    ).status_code == 404

    # Block between listeners immediately terminates access.
    db.execute("INSERT INTO chat_blocks(blocker_id, blocked_id) VALUES(?, ?)", (a, b))
    db.commit()
    assert client.post(path, headers=hb, json={**ctx_b, **cap, "action": "sync"}).status_code == 403


def test_youtube_group_listen_together_and_legacy_guard(client, yt_social_env):
    a, ha, b, hb, _c, _hc, rid, _cat, db = yt_social_env
    cap = {"providers": ["b2", "youtube"]}
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_youtube'")
    db.commit()

    room = client.post(ROOT + "/sessions", headers=ha, json={**cap, "track_id": YT_ID}).json["data"]
    sid = room["id"]
    path = ROOT + "/sessions/" + sid
    assert room["track"]["playback_provider"] == "youtube"
    assert client.post(path, headers=ha, json={**cap, "action": "invite", "room_id": rid, "revision": 1}).status_code == 200
    assert client.post(path, headers=hb, json={"action": "join", "revision": 2}).status_code == 409
    assert client.post(path, headers=hb, json={**cap, "action": "join", "revision": 2}).status_code == 200
    assert client.post(path, headers=ha, json={**cap, "action": "play", "revision": 3}).status_code == 200

    # Legacy sync gets 409 without stopping playback.
    assert client.post(path, headers=hb, json={"action": "sync"}).status_code == 409
    assert client.post(
        f"/api/vibe/tracks/{YT_ID}/stream",
        headers=hb,
        json={"social": {"use": "listen", "subject": sid}, "providers": ["b2", "youtube"]},
    ).status_code == 200
    assert client.post(path, headers=ha, json={**cap, "action": "leave", "revision": 4}).json["data"]["state"] == "left"


def test_youtube_vibe_together_admin_quality_action(client, yt_social_env):
    a, ha, _b, hb, _c, _hc, rid, _cat, db = yt_social_env
    cap = {"providers": ["b2", "youtube"]}
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_youtube'")
    db.commit()
    ctx_a = {"mode": "together", "room_id": rid, "device": "a" * 32, "chat_present": True}
    ctx_b = {"mode": "together", "room_id": rid, "device": "b" * 32, "chat_present": True}
    created = client.post(ROOT + "/sessions", headers=ha, json={**ctx_a, **cap, "track_id": YT_ID}).json["data"]
    path = ROOT + "/sessions/" + created["id"]
    joined = client.post(path, headers=hb, json={**ctx_b, **cap, "action": "join", "revision": created["revision"]}).json["data"]
    assert joined["video_quality"] == "auto"

    # Non-admin cannot change room quality.
    assert client.post(
        path, headers=hb, json={**ctx_b, **cap, "action": "quality", "quality": "small", "revision": joined["revision"], "control_version": 1}
    ).status_code == 403

    # Invalid quality value is rejected.
    assert client.post(
        path, headers=ha, json={**ctx_a, **cap, "action": "quality", "quality": "4k", "revision": joined["revision"], "control_version": 1}
    ).status_code == 400

    # Admin updates quality and peer sees it on sync.
    updated = client.post(
        path, headers=ha, json={**ctx_a, **cap, "action": "quality", "quality": "medium", "revision": joined["revision"], "control_version": 1}
    ).json["data"]
    assert updated["video_quality"] == "medium"
    peer_sync = client.post(path, headers=hb, json={**ctx_b, **cap, "action": "sync"}).json["data"]
    assert peer_sync["video_quality"] == "medium"


def test_interleaved_chat_heartbeats_survive_sync_and_quality(client, yt_social_env, monkeypatch):
    import vibe_together

    a, ha, b, hb, _, _, rid, _, db = yt_social_env
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_youtube'")
    db.commit()
    ctx = dict(mode="together", room_id=rid, chat_present=True, providers=["b2", "youtube"])
    host = dict(ctx, device="a" * 32)
    peer = dict(ctx, device="b" * 32)
    created = client.post(ROOT + "/sessions", headers=ha, json=dict(host, track_id=YT_ID)).json["data"]
    sid = created["id"]
    path = ROOT + "/sessions/" + sid
    joined = client.post(path, headers=hb, json=dict(peer, action="join", revision=created["revision"])).json["data"]

    def stored():
        return _json.loads(db.execute("SELECT together_json FROM chat_music_sessions WHERE id=?", (sid,)).fetchone()[0])

    record = vibe_together._record_chat_seen
    peer_seen = []

    def concurrent_heartbeat(state, uid, now):
        # The peer committed after the host read this revision, before its write.
        other = stored()
        peer_seen.append(now + 1)
        other["chat_seen"][str(b)] = peer_seen[-1]
        db.execute("UPDATE chat_music_sessions SET together_json=? WHERE id=?", (_json.dumps(other), sid))
        db.commit()
        return record(state, uid, now)

    monkeypatch.setattr(vibe_together, "_record_chat_seen", concurrent_heartbeat)
    for action in ("sync", "quality"):
        state = stored()
        state["chat_seen"][str(a)] -= 5000
        db.execute("UPDATE chat_music_sessions SET together_json=? WHERE id=?", (_json.dumps(state), sid))
        db.commit()
        response = client.post(path, headers=ha, json=dict(host, action=action, revision=joined["revision"],
                               quality="medium", control_version=joined["control_version"]))
        assert response.status_code == 200, response.get_json()
        data = response.json["data"]
        assert data["playing"] and not data["held"]
        assert data["revision"] == joined["revision"] + int(action == "quality")
        saved = stored()
        assert saved["chat_seen"][str(b)] == peer_seen[-1]
        assert saved["chat_seen"][str(a)] > state["chat_seen"][str(a)]
    assert saved["quality"] == "medium"


def test_youtube_only_hides_an_active_recording_without_breaking_room_exit(client, yt_social_env):
    _, ha, _, hb, _, _, rid, _, db = yt_social_env
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_youtube'")
    db.commit()
    ctx = dict(mode="together", room_id=rid, chat_present=True, providers=["b2", "youtube"])
    host = dict(ctx, device="a" * 32)
    peer = dict(ctx, device="b" * 32)
    created = client.post(ROOT + "/sessions", headers=ha, json=dict(host, track_id=B2_ID)).json["data"]
    path = ROOT + "/sessions/" + created["id"]
    joined = client.post(path, headers=hb, json=dict(peer, action="join", revision=created["revision"])).json["data"]
    assert joined["track"]["id"] == B2_ID
    db.execute("INSERT INTO chat_feature_flags(flag_key, enabled) VALUES('vibe_youtube_only', 1)")
    db.commit()
    for headers, listener in ((ha, host), (hb, peer)):
        state = client.post(path, headers=headers, json=dict(listener, action="sync")).json["data"]
        assert state["track"] is None and not state["playing"]
    ended = client.post(path, headers=ha, json=dict(host, action="end", revision=state["revision"]))
    assert ended.status_code == 200
    assert client.post(ROOT + "/sessions", headers=ha, json=dict(host, track_id=B2_ID)).status_code == 404
    rate_limit.reset_vibe_rate_limits()
    created = client.post(ROOT + "/sessions", headers=ha,
                          json=dict(host, providers=["youtube"], track_id=YT_ID))
    assert created.status_code == 200
    assert created.json["data"]["track"]["playback_provider"] == "youtube"
