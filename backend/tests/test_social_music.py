"""End-to-end API checks using disposable Chat + Vibe databases."""
import sqlite3

import pytest

from vibe import migrations, rate_limit
from vibe.permissions import RIGHTS

A = "track_0001"
B = "track_0002"
ROOT = "/api/chat/music"


@pytest.fixture()
def music(client, db, tmp_path, monkeypatch):
    import chat_routes
    import chat_innovation_routes
    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda *_: None)
    monkeypatch.setattr(chat_innovation_routes, "broadcast_supabase_chat_event", lambda *_: None)
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    path = str(tmp_path / "catalog.db")
    monkeypatch.setenv("VIBE_SQLITE_PATH", path)
    monkeypatch.setenv("VIBE_B2_KEY_ID", "test")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "isolated-test")
    migrations.reset_schema_ready_cache()
    rate_limit.reset_vibe_rate_limits()
    migrations.apply_migrations()
    catalogue = sqlite3.connect(path)
    for tid in (A, B):
        catalogue.execute("""INSERT INTO vibe_tracks(id,title,artist_name,mood,audio_object_key,
            audio_mime_type,duration_ms,status,created_at,updated_at)
            VALUES(?,?,'Local artist','fresh',?,'audio/mpeg',180000,'published',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""",
                          (tid, tid, f"tracks/2026/12/{tid}.mp3"))
        catalogue.execute("""INSERT INTO vibe_track_licenses(id,track_id,license_code,license_url,
            license_status,source_provider,source_landing_url,composition_verified,recording_verified,
            usage_mask,created_at,updated_at) VALUES(?,?,'original','','verified','manual','',1,1,?,
            CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)""", (tid, tid, sum(RIGHTS.values())))
    catalogue.commit()
    users = []
    for i in range(3):
        r = client.post("/api/chat/auth/register", json={"full_name": f"Test Listener {i}",
            "username": f"social_test_{i}", "phone": f"984876543{i}", "password": "Example123!"})
        assert r.status_code == 201, r.json
        users.append((r.json["data"]["user"]["id"], {"Authorization": "Bearer "+r.json["data"]["chat_token"]}))
    (a, ha), (b, hb), (c, hc) = users
    assert not db.execute("SELECT 1 FROM chat_feature_flags WHERE flag_key LIKE 'music_%' AND enabled=1").fetchone()
    assert client.post(ROOT+"/sessions", headers=ha, json={"track_id": A}).status_code == 403
    db.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key LIKE 'music_%'")
    db.commit()
    req = client.post("/api/chat/friends/request", headers=ha, json={"target_user_id": b})
    room = client.post("/api/chat/friends/respond", headers=hb,
                       json={"request_id": req.json["data"]["request_id"], "action": "accept"})
    yield a, ha, b, hb, c, hc, room.json["data"]["room_id"], catalogue
    catalogue.close()
    migrations.reset_schema_ready_cache()


def test_private_listening_hints(monkeypatch):
    import chat_routes
    import listening
    import json
    from contextlib import nullcontext

    sent = []
    def intercept(req, **kwargs):
        sent.extend(json.loads(req.data)["messages"])
        return nullcontext()

    class InlineThread:
        def __init__(self, target, args, daemon):
            self.run = lambda: target(*args)

        def start(self):
            self.run()

    monkeypatch.setattr(chat_routes.threading, "Thread", InlineThread)
    monkeypatch.setattr(chat_routes.urllib.request, "urlopen", intercept)
    monkeypatch.setenv("SUPABASE_URL", "https://local.invalid")
    monkeypatch.setenv("SUPABASE_ANON_KEY", "local")
    monkeypatch.delenv("SUPABASE_JWT_SECRET", raising=False)
    listening.signal([99])
    assert not sent
    monkeypatch.setenv("SUPABASE_JWT_SECRET", "temporary-test-only-realtime-signing-secret")
    listening.signal([99])
    assert sent == [{"topic": "chat_user_99", "private": True, "event": "music_changed", "payload": {}}]


def test_grants_and_catalogue(client, music, make_user, mint_token, db):
    a, ha, b, hb, c, hc, rid, cat = music
    endpoint = f"/api/vibe/admin/tracks/{A}/verify-license"
    assert client.post(endpoint, headers=ha, json={}).status_code in (401, 403)
    admin = make_user()
    db.execute("INSERT OR IGNORE INTO admin_permissions(admin_id,permission) VALUES(?,'chat')", (admin,))
    db.commit()
    headers = {"Authorization": "Bearer "+mint_token(admin)}
    payload = dict(license_status="verified", composition_verified=True, recording_verified=True,
                   notes="Local rights test", permissions={"stream": True})
    r = client.post(endpoint, headers=headers, json=payload)
    assert r.status_code == 200, r.json
    resolve = lambda: client.post(ROOT+"/resolve", headers=hb, json=dict(track_id=A, use="share"))
    assert resolve().status_code == 404
    assert client.post(f"/api/vibe/tracks/{A}/stream", headers=ha).status_code == 200
    social = {"social": {"use": "share"}}
    assert client.post(f"/api/vibe/tracks/{A}/stream", headers=ha, json=social).status_code == 404
    r = client.get("/api/vibe/tracks?use=share&recommend=fresh", headers=ha)
    assert [t["id"] for t in r.json["data"]["tracks"]] == [B]
    payload["permissions"]["reference"] = True
    assert client.post(endpoint, headers=headers, json=payload).status_code == 200
    assert "audio_object_key" not in resolve().json["data"]
    assert client.post(f"/api/vibe/tracks/{A}/stream", headers=hb, json=social).status_code == 200
    assert client.post(ROOT+"/sessions", headers=ha, json={"track_id": A}).status_code == 404
    assert client.post(endpoint, headers=headers, json={"license_status": "revoked"}).status_code == 200
    assert resolve().status_code == 404
    assert not {"user_id", "room_id", "session_id", "message"} & {r[1] for r in cat.execute("PRAGMA table_info(vibe_stream_events)")}


def test_mood_profile_story_acl(client, db, music):
    a, ha, b, hb, c, hc, rid, cat = music
    def set_song(use, tid=A, **kw):
        return client.put(ROOT+"/profile", headers=ha, json=dict(use=use, track_id=tid, **kw))
    def read(h):
        return client.get(ROOT+f"/profiles/{a}", headers=h)
    assert set_song("profile").status_code == 200
    assert read(hc).status_code == 403
    assert read(hb).json["data"]["profile"] == A
    assert set_song("mood", mood_key="happy").status_code == 409
    for visibility in ("hidden", "selected"):
        r = client.put("/api/chat/mood", headers=ha, json=dict(mood_key="happy", visibility=visibility, audience_ids=[b]))
        assert r.status_code == 200, r.json
        assert set_song("mood", mood_key="happy").status_code == 200
        assert read(hb).json["data"]["mood"] == (A if visibility == "selected" else None)
    assert set_song("mood", None, mood_key="happy").status_code == 200
    assert not read(hb).json["data"]["mood"]
    assert set_song("mood", mood_key="happy").status_code == 200
    db.execute("UPDATE chat_user_moods SET expires_at=datetime('now','-1 hour')")
    db.commit()
    assert not read(hb).json["data"]["mood"] and read(hb).json["data"]["profile"] == A
    def publish(visibility):
        r = client.post("/api/chat/statuses", headers=ha, json=dict(music_track_id=A,
                        visibility=visibility, audience_ids=[b], text_content="🎶"))
        assert r.status_code == 200, r.json
        return r.json["data"]["status"]["id"]
    def listen(h, sid):
        return client.post(f"/api/vibe/tracks/{A}/stream", headers=h, json={"social":{"use":"status","subject":sid}})
    excluded = publish("except")
    assert listen(hb, excluded).status_code == 403
    assert client.post(f"/api/chat/statuses/{excluded}/view", headers=hb).status_code == 403
    sid = publish("only")
    assert listen(hb, sid).status_code == 200
    assert client.post(f"/api/chat/statuses/{sid}/view", headers=hb).status_code == 200
    assert listen(hc, sid).status_code == 403
    assert client.put(ROOT+"/profile", headers=hb, json=dict(use="status",hide_statuses=True)).status_code == 200
    assert listen(hb, sid).status_code == 403
    assert client.post(f"/api/chat/statuses/{sid}/view", headers=hb).status_code == 403
    client.put(ROOT+"/profile", headers=hb, json=dict(use="status",hide_statuses=False))
    db.execute("INSERT INTO chat_blocks(blocker_id,blocked_id) VALUES(?,?)", (b,a))
    db.commit()
    assert read(hb).status_code == listen(hb, sid).status_code == 403
    db.execute("UPDATE chat_statuses SET expires_at=datetime('now','-1 hour') WHERE id=?", (sid,))
    db.commit()
    assert listen(ha, sid).status_code == 403
    assert client.delete(f"/api/chat/statuses/{excluded}", headers=ha).status_code == 200
    assert set_song("profile", None).status_code == 200


def test_room_revisions_queue_lease_and_revocation(client, db, music, monkeypatch):
    a, ha, b, hb, c, hc, rid, cat = music
    r = client.post(ROOT+"/sessions", headers=ha, json={"track_id": A})
    assert r.status_code == 200, r.json
    state = r.json["data"]
    path = ROOT+"/sessions/"+state["id"]
    def send(h, action="sync", expected=200, **params):
        r = client.post(path, headers=h, json={"action":action, "revision":state["revision"], **params})
        assert r.status_code == expected, r.json
        if expected == 200:
            state.update(r.json["data"])
        return r.json.get("data")
    send(hc, expected=404)
    send(ha, "invite", room_id=rid)
    send(ha, "invite", room_id=rid, expected=409)
    send(ha, "play")
    send(ha, "seek", position_ms=25000)
    send(ha, "pause", revision=2, expected=409)
    assert "members" not in send(hb)
    assert send(hb, "join")["position_ms"] == 25000
    assert len(state["members"]) == 2
    send(hb, "play", expected=403)
    send(hb, "end", expected=403)
    send(ha, "enqueue", track_id=B)
    assert state["queue_version"] == 1
    send(ha, "remove", track_id=B)
    send(ha, "enqueue", track_id=B)
    assert send(ha, "next")["track_id"] == B
    send(ha, "pause")
    send(ha, "transfer", user_id=b)
    send(ha, "play", expected=403)
    db.execute("UPDATE chat_music_members SET seen_ms=seen_ms-97000 WHERE user_id=?", (b,))
    db.commit()
    assert send(ha)["host_id"] == a
    assert len(send(hb)["members"]) == 2
    send(ha, "play")
    cat.execute("UPDATE vibe_track_licenses SET usage_mask=1 WHERE track_id=?", (B,))
    cat.commit()
    assert not send(hb)["playing"] and state["track"] is None
    send(ha, "change", track_id=A)
    send(hb, "leave")
    send(hb, expected=404)
    send(ha, "end", expected=409)
    send(ha)
    send(ha, "end")
    send(ha, expected=404)


def test_group_access_and_decline(client, db, music):
    a, ha, b, hb, c, hc, rid, cat = music
    group = client.post("/api/chat/groups", headers=ha, json=dict(name="Song club",member_ids=[b])).json["data"]["group"]["id"]
    db.execute("UPDATE official_chat_rooms SET only_admins_post=1 WHERE id=?", (group,))
    db.commit()
    guest_room = client.post(ROOT+"/sessions", headers=hb, json={"track_id": A}).json["data"]
    denied = client.post(ROOT+"/sessions/"+guest_room["id"], headers=hb,
                         json=dict(action="invite", room_id=group, revision=1))
    assert denied.status_code == 403
    for action in ("decline", "join"):
        state = client.post(ROOT+"/sessions", headers=ha, json={"track_id": A}).json["data"]
        path = ROOT+"/sessions/"+state["id"]
        assert client.post(path, headers=ha, json=dict(action="invite",room_id=group,revision=1)).status_code == 200
        assert client.post(path, headers=hb, json=dict(action=action,revision=2)).status_code == 200
        if action == "join":
            db.execute("INSERT INTO chat_blocks(blocker_id,blocked_id) VALUES(?,?)", (a,b))
            db.commit()
            assert client.post(path, headers=hb).status_code == 403
            db.execute("DELETE FROM chat_blocks WHERE blocker_id=?", (a,))
            db.execute("DELETE FROM official_chat_group_members WHERE user_id=?", (b,))
            db.commit()
        assert client.post(path, headers=hb).status_code in (403,404)
        db.execute("UPDATE chat_music_sessions SET expires_ms=0")
        db.commit()
        assert client.post(path, headers=ha).status_code == 404


def test_block_between_listeners_during_a_session(client, db, music):
    a, ha, b, hb, c, hc, _, _ = music
    req = client.post("/api/chat/friends/request", headers=ha, json={"target_user_id": c})
    client.post("/api/chat/friends/respond", headers=hc,
                json={"request_id": req.json["data"]["request_id"], "action": "accept"})
    group = client.post("/api/chat/groups", headers=ha, json=dict(name="Friday", member_ids=[b, c]))
    sid = client.post(ROOT+"/sessions", headers=ha, json={"track_id": A}).json["data"]["id"]
    path = ROOT+"/sessions/"+sid
    gid = group.json["data"]["group"]["id"]
    assert client.post(path, headers=ha, json=dict(action="invite", room_id=gid, revision=1)).status_code == 200
    for rev, headers in enumerate((hb, hc), start=2):
        assert client.post(path, headers=headers, json=dict(action="join", revision=rev)).status_code == 200
    assert client.post(path, headers=ha, json=dict(action="play", revision=4)).status_code == 200
    def stream():
        return client.post(f"/api/vibe/tracks/{A}/stream", headers=hc,
                           json={"social": {"use": "listen", "subject": sid}})
    assert stream().status_code == 200
    db.execute("INSERT INTO chat_blocks(blocker_id,blocked_id) VALUES(?,?)", (b, c))
    db.commit()
    assert stream().status_code == 403
    assert client.post(path, headers=hc).status_code == 403
    for headers in (ha, hb):
        current = client.post(path, headers=headers).json["data"]
        assert {m["id"] for m in current["members"]} == {a, b}
        assert current["playing"]


def test_additive_music_upgrade_and_repeat():
    import music_schema
    with sqlite3.connect(":memory:") as conn:
        for name in ("chat_statuses", "chat_user_moods"):
            conn.execute(f"CREATE TABLE {name} (user_id INTEGER, original TEXT)")
            conn.execute(f"INSERT INTO {name} VALUES(1,'keep me')")
        conn.execute("CREATE TABLE chat_feature_flags(flag_key TEXT PRIMARY KEY, enabled INTEGER, rollout_stage TEXT)")
        music_schema.migrate_music(conn.cursor())
        conn.execute("UPDATE chat_feature_flags SET enabled=1 WHERE flag_key='music_mood'")
        music_schema.migrate_music(conn.cursor())
        assert conn.execute("SELECT sum(enabled), count(*) FROM chat_feature_flags").fetchone() == (1,5)
        for name in ("chat_statuses", "chat_user_moods"):
            assert conn.execute(f"SELECT original,music_track_id FROM {name}").fetchone() == ("keep me", None)


def test_authorized_stream_and_kill_switch(client, music, db):
    a, ha, b, hb, c, hc, rid, cat = music
    assert client.post(ROOT+"/sessions", json={"track_id":A}).status_code in (401, 403)
    r = client.post(ROOT+"/sessions", headers=ha, json={"track_id":A}).json["data"]
    sid = r["id"]
    path = ROOT+"/sessions/"+sid
    def stream(h):
        return client.post(f"/api/vibe/tracks/{A}/stream", headers=h,
                           json={"social":{"use":"listen","subject":sid}})
    assert stream(ha).status_code == 403
    assert client.post(path, headers=ha, json=dict(action="play",revision=1)).status_code == 200
    assert stream(ha).status_code == 200
    assert stream(hc).status_code in (403,404)
    assert client.post(path, headers=ha, json=dict(action="invite", room_id=rid, revision=2)).status_code == 200
    assert stream(hb).status_code == 403
    assert client.post(path, headers=hb, json=dict(action="join", revision=3)).status_code == 200
    assert stream(hb).status_code == 200
    db.execute("UPDATE chat_feature_flags SET enabled=0 WHERE flag_key='music_listen'")
    db.commit()
    assert stream(hb).status_code == 403
    assert client.post(f"/api/vibe/tracks/{A}/stream", headers=hb).status_code == 200
    assert client.post(path, headers=hb, json=dict(action="leave",revision=4)).status_code == 200
