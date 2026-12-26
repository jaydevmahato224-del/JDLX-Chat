"""Regression tests for Backend Audit MEDIUM fixes #5-#10."""

import threading
import time
from types import SimpleNamespace

import admin_control_routes as acr
import chat_routes
from notifications import dispatch as dispatch_mod
from notifications import notification_service as ns
import social_music
from vibe import b2_storage, db as vibe_db, migrations, routes as vibe_routes


def _make_admin_headers(make_user, mint_token, role="super_admin"):
    admin_id = make_user(role=role)
    return admin_id, {"Authorization": f"Bearer {mint_token(admin_id, role=role, type='admin')}"}


def _seed_chat_user(db, username, phone):
    cur = db.execute(
        """INSERT INTO chat_users (name, username, phone, email, password_hash, gender, role, is_active)
           VALUES (?, ?, ?, ?, 'hash', 'other', 'customer', 1)""",
        (username, username, phone, f"{username}@example.com"),
    )
    db.commit()
    return int(cur.lastrowid)


# ---------------------------------------------------------------------------
# #5: Call web push wait capped at 1.0s
# ---------------------------------------------------------------------------

def test_call_push_and_call_ended_push_cap_web_wait_at_one_second(monkeypatch):
    release = threading.Event()
    started = threading.Event()

    def slow_web_push(*args, **kwargs):
        started.set()
        release.wait(timeout=3.0)
        return 1

    monkeypatch.setattr(ns, "send_chat_push", slow_web_push)
    monkeypatch.setattr(ns, "send_chat_device_push", lambda *a, **kw: 1)

    try:
        t0 = time.monotonic()
        res1 = ns.send_chat_call_push(
            chat_user_id=7,
            call_id="c1",
            room_id="r1",
            caller_name="Alice",
            call_type="voice",
        )
        elapsed1 = time.monotonic() - t0
        assert started.is_set()
        assert res1 == 1
        assert elapsed1 < 1.8

        started.clear()
        t1 = time.monotonic()
        res2 = ns.send_chat_call_ended_push(chat_user_id=7, call_id="c1", room_id="r1")
        elapsed2 = time.monotonic() - t1
        assert started.is_set()
        assert res2 == 1
        assert elapsed2 < 1.8
    finally:
        release.set()


# ---------------------------------------------------------------------------
# #6: Isolated broadcast push pool + no post-commit duplicate retry
# ---------------------------------------------------------------------------

def test_broadcast_push_dispatcher_is_isolated_from_normal_push_pool(monkeypatch):
    normal_disp = dispatch_mod._BoundedDispatcher("t-norm", max_workers=1, max_pending=1)
    bcast_push_disp = dispatch_mod._BoundedDispatcher("t-bcast-push", max_workers=1, max_pending=2)
    monkeypatch.setattr(dispatch_mod, "_PUSH_DISPATCHER", normal_disp)
    monkeypatch.setattr(dispatch_mod, "_BROADCAST_PUSH_DISPATCHER", bcast_push_disp)

    blocker = threading.Event()
    done = threading.Event()
    assert dispatch_mod.submit_push_task(blocker.wait, 2, priority="normal") is True
    assert dispatch_mod.submit_push_task(lambda: None, priority="normal") is False
    # Broadcast push pool stays independent and accepts work.
    assert dispatch_mod.submit_broadcast_push_task(done.set) is True
    assert done.wait(timeout=1.0)
    assert "broadcast_push" in dispatch_mod.get_dispatch_stats()

    blocker.set()
    normal_disp._get_executor().shutdown(wait=True)
    bcast_push_disp._get_executor().shutdown(wait=True)


def test_broadcast_post_commit_target_lookup_failure_does_not_duplicate_rows(
    client, db, make_user, mint_token, monkeypatch
):
    _admin_id, headers = _make_admin_headers(make_user, mint_token)
    uid = _seed_chat_user(db, "m6_user", "9877100001")
    db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES ('m6-room', 'M6 Room', 'support', 'active', ?, NULL)""",
        (uid,),
    )
    db.commit()

    monkeypatch.setattr(chat_routes, "broadcast_supabase_chat_event", lambda msgs: None)
    monkeypatch.setattr(
        chat_routes,
        "_collect_broadcast_push_targets",
        lambda c, ids: (_ for _ in ()).throw(RuntimeError("transient lookup blip")),
    )

    # selected mode
    r_sel = client.post(
        "/api/chat/admin/broadcast",
        headers=headers,
        json={
            "mode": "selected",
            "title": "Notice",
            "message": "No duplicate please",
            "user_ids": [uid],
            "send_push": True,
        },
    )
    assert r_sel.status_code == 200, r_sel.get_json()
    assert r_sel.get_json()["data"]["delivered"] == 1
    assert r_sel.get_json()["data"]["push_queued"] == 0
    cnt_sel = db.execute(
        "SELECT COUNT(*) FROM official_chat_notifications WHERE user_id = ? AND message = 'No duplicate please'",
        (uid,),
    ).fetchone()[0]
    assert cnt_sel == 1

    # rooms mode
    r_rooms = client.post(
        "/api/chat/admin/broadcast",
        headers=headers,
        json={
            "mode": "rooms",
            "title": "Room Notice",
            "message": "Single room message",
            "send_push": True,
        },
    )
    assert r_rooms.status_code == 200, r_rooms.get_json()
    assert r_rooms.get_json()["data"]["delivered"] == 1
    assert r_rooms.get_json()["data"]["push_queued"] == 0
    cnt_rooms = db.execute(
        "SELECT COUNT(*) FROM official_chat_messages WHERE message LIKE '%Single room message%'",
    ).fetchone()[0]
    assert cnt_rooms == 1


# ---------------------------------------------------------------------------
# #7: Shared reusable _SERVICES_PROBE_POOL
# ---------------------------------------------------------------------------

def test_services_report_reuses_shared_probe_pool(monkeypatch):
    monkeypatch.setattr(acr, "_services_probe_http", lambda url: {"status_code": 200, "latency_ms": 5, "error": None, "ok": True})
    monkeypatch.setattr(acr, "_services_dns", lambda host: {"ok": True, "latency_ms": 2, "error": None})
    acr._SERVICES_PROBE_POOL = None

    acr._build_services_report()
    pool1 = acr._SERVICES_PROBE_POOL
    assert pool1 is not None
    assert pool1._shutdown is False

    acr._build_services_report()
    pool2 = acr._SERVICES_PROBE_POOL
    assert pool2 is pool1
    assert pool2._shutdown is False


# ---------------------------------------------------------------------------
# #8: _get_fcm_access_token re-reads rotated credentials under _fcm_refresh_lock
# ---------------------------------------------------------------------------

def test_fcm_access_token_rereads_credentials_after_acquiring_refresh_lock(monkeypatch):
    stale_refreshes = []

    class FakeCreds:
        def __init__(self, token, valid=False, expired=True):
            self.token = token
            self.valid = valid
            self.expired = expired

        def refresh(self, req):
            stale_refreshes.append(self.token)
            self.token = "refreshed-stale"
            self.valid = True
            self.expired = False

    stale = FakeCreds("old-tok", valid=False, expired=True)
    rotated = FakeCreds("rotated-valid-tok", valid=True, expired=False)

    monkeypatch.setattr(ns, "_GOOGLE_AUTH_AVAILABLE", True)
    monkeypatch.setattr(ns, "_fcm_credentials", stale)
    monkeypatch.setattr(ns, "_fcm_credentials_key", "svc@test.iam")

    class RotatingRefreshLock:
        def __enter__(self):
            # Simulate another thread having rotated _fcm_credentials before we acquired the lock.
            ns._fcm_credentials = rotated
            ns._fcm_credentials_key = "svc@test.iam"
            return self

        def __exit__(self, *exc):
            return False

    monkeypatch.setattr(ns, "_fcm_refresh_lock", RotatingRefreshLock())
    tok = ns._get_fcm_access_token({"client_email": "svc@test.iam", "project_id": "p"})
    assert tok == "rotated-valid-tok"
    assert stale_refreshes == []


# ---------------------------------------------------------------------------
# #9: admin_delete_track still deletes B2 object if _audit() fails
# ---------------------------------------------------------------------------

def test_admin_delete_track_deletes_b2_object_even_when_audit_raises(
    client, db, make_user, mint_token, tmp_path, monkeypatch
):
    monkeypatch.setenv("VIBE_FORCE_LOCAL_DB", "1")
    monkeypatch.setenv("VIBE_SQLITE_PATH", str(tmp_path / "vibe_m9.db"))
    monkeypatch.setenv("VIBE_B2_KEY_ID", "k")
    monkeypatch.setenv("VIBE_B2_APPLICATION_KEY", "s")
    monkeypatch.setenv("VIBE_B2_BUCKET", "b")
    monkeypatch.setenv("VIBE_B2_REGION", "eu-central-003")
    monkeypatch.setenv("VIBE_B2_ENDPOINT", "https://s3.eu-central-003.backblazeb2.com")
    migrations.reset_schema_ready_cache()
    migrations.apply_migrations()

    admin_id = make_user(role="admin")
    db.execute("INSERT OR IGNORE INTO admin_permissions (admin_id, permission) VALUES (?, 'vibe.delete')", (admin_id,))
    db.commit()
    hdr = {"Authorization": f"Bearer {mint_token(admin_id, role='admin', type='admin')}"}

    vconn = vibe_db.open_vibe_connection()
    vconn.execute(
        """INSERT INTO vibe_tracks (id, title, artist_name, mood, audio_object_key,
           audio_mime_type, duration_ms, status, created_at, updated_at)
           VALUES ('track_m9_del', 'Draft', 'Artist', 'fresh', 'tracks/2026/12/m9.mp3',
           'audio/mpeg', 120000, 'archived', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)"""
    )
    vconn.commit()
    vconn.close()

    deleted_keys = []
    monkeypatch.setattr(vibe_routes, "_audit", lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("audit down")))
    monkeypatch.setattr(
        b2_storage.BackblazeB2Client,
        "delete_object",
        lambda self, key: deleted_keys.append(key),
    )

    resp = client.delete("/api/vibe/admin/tracks/track_m9_del", headers=hdr, json={"confirm": True})
    assert resp.status_code == 200, resp.get_json()
    assert deleted_keys == ["tracks/2026/12/m9.mp3"]

    vcheck = vibe_db.open_vibe_connection()
    assert vcheck.execute("SELECT 1 FROM vibe_tracks WHERE id = 'track_m9_del'").fetchone() is None
    vcheck.close()
    migrations.reset_schema_ready_cache()


# ---------------------------------------------------------------------------
# #10: set_song re-checks feature flags + single commit on mood notify failure
# ---------------------------------------------------------------------------

def test_set_song_rechecks_flag_and_commits_mood_once_on_notify_error(client, db, monkeypatch):
    reg = client.post("/api/chat/auth/register", json={
        "full_name": "Music User",
        "username": "m10_user",
        "phone": "9877200001",
        "password": "Example123!",
    })
    assert reg.status_code == 201, reg.get_json()
    uid = reg.json["data"]["user"]["id"]
    hdr = {"Authorization": "Bearer " + reg.json["data"]["chat_token"]}

    db.execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key LIKE 'music_%'")
    db.commit()

    # Disable music_profile during outbound checked_track() -> must return 403 and NOT write.
    def disable_mid_flight(tid, use, **kw):
        db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'music_profile'")
        db.commit()
        return {"id": tid}

    monkeypatch.setattr(social_music, "checked_track", disable_mid_flight)
    r_toctou = client.put(
        "/api/chat/music/profile",
        headers=hdr,
        json={"use": "profile", "track_id": "track_m10_1"},
    )
    assert r_toctou.status_code == 403, r_toctou.get_json()
    assert db.execute("SELECT track_id FROM chat_music_profiles WHERE user_id = ?", (uid,)).fetchone() is None

    # Re-enable music_mood and seed an active mood; notification failure must NOT rollback or double-commit.
    db.execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key LIKE 'music_%'")
    db.execute(
        """INSERT INTO chat_user_moods (user_id, mood_key, created_at, updated_at)
           VALUES (?, 'fresh', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)""",
        (uid,),
    )
    db.commit()

    monkeypatch.setattr(social_music, "checked_track", lambda tid, use, **kw: {"id": tid})
    monkeypatch.setattr(social_music, "profile_data", lambda *a, **kw: {"ok": True})
    monkeypatch.setattr(
        social_music,
        "_notify_mood_change",
        lambda *a, **kw: (_ for _ in ()).throw(RuntimeError("notify boom")),
    )

    real_get_db = social_music.get_db
    tx_events = []

    def tracked_get_db():
        conn = real_get_db()

        class TrackedConn:
            def __getattr__(self, name):
                return getattr(conn, name)

            def commit(self):
                tx_events.append("commit")
                return conn.commit()

            def rollback(self):
                tx_events.append("rollback")
                return conn.rollback()

        return TrackedConn()

    monkeypatch.setattr(social_music, "get_db", tracked_get_db)
    r_mood = client.put(
        "/api/chat/music/profile",
        headers=hdr,
        json={"use": "mood", "mood_key": "fresh", "track_id": "track_m10_2"},
    )
    assert r_mood.status_code == 200, r_mood.get_json()
    assert tx_events == ["commit"]
    saved = db.execute("SELECT music_track_id FROM chat_user_moods WHERE user_id = ?", (uid,)).fetchone()
    assert saved["music_track_id"] == "track_m10_2"
