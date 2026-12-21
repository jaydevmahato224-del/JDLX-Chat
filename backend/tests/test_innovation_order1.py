"""Tests for Phase 0 Foundation and Order 1 Innovation features.

Covers Feature Flags, Privacy-Safe Analytics, Mood Connect, Privacy Shield
Baseline, and JDLX Reconnect (eligibility, cooldown, idempotency, quiet hours,
block/mute/snooze exclusions, lock-screen privacy, and activity reset).
"""

import datetime
import sqlite3
import uuid


def _register_chat_user(client, suffix, phone):
    res = client.post(
        "/api/chat/auth/login-mobile",
        json={
            "phone": phone,
            "full_name": f"User {suffix}",
            "username": f"innov_{suffix}_{uuid.uuid4().hex[:6]}",
        },
    )
    assert res.status_code == 200
    data = res.get_json()["data"]
    return data["chat_token"], data["user"]


def _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b):
    req_res = client.post(
        "/api/chat/friends/request",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"target_user_id": user_b["id"]},
    )
    assert req_res.status_code == 200
    req_id = req_res.get_json()["data"]["request_id"]

    acc_res = client.post(
        "/api/chat/friends/respond",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"request_id": req_id, "action": "accept"},
    )
    assert acc_res.status_code == 200

    room_res = client.post(
        f"/api/chat/direct-chat/{user_b['id']}",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert room_res.status_code == 200
    return room_res.get_json()["data"]["room"]["id"]


def test_feature_flags_and_privacy_safe_analytics(client, db):
    import database

    assert database.chat_schema_is_current() is True

    res = client.get("/api/chat/features")
    assert res.status_code == 200
    flags = res.get_json()["data"]["flags"]
    assert flags["reconnect_mvp"] is True
    assert flags["mood_connect"] is True
    assert flags["privacy_shield"] is True

    tok_a, _ = _register_chat_user(client, "flag", "9811110001")
    ana = client.post(
        "/api/chat/analytics/event",
        headers={"Authorization": f"Bearer {tok_a}", "X-JDLX-Platform": "apk"},
        json={"feature_key": "platform_gate", "event_name": "app_only_prompt_shown"},
    )
    assert ana.status_code == 200

    row = db.execute(
        "SELECT count FROM chat_feature_analytics WHERE feature_key = 'platform_gate' AND platform = 'apk'"
    ).fetchone()
    assert row is not None and row["count"] == 1

    # Disabling a feature flag blocks that feature cleanly without breaking chat.
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'mood_connect'")
    db.commit()
    disabled_res = client.get(
        "/api/chat/mood",
        headers={"Authorization": f"Bearer {tok_a}"},
    )
    assert disabled_res.status_code == 403


def test_mood_connect_visibility_quick_reply_and_blocks(client, db):
    tok_a, user_a = _register_chat_user(client, "ma", "9811110011")
    tok_b, user_b = _register_chat_user(client, "mb", "9811110012")
    tok_c, user_c = _register_chat_user(client, "mc", "9811110013")

    _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    # A sets mood visible only to selected friend B (C is not a friend).
    up = client.put(
        "/api/chat/mood",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "mood_key": "need_to_talk",
            "note": "Free after 8 PM",
            "visibility": "selected",
            "audience_ids": [user_b["id"], user_c["id"]],
            "expiry_hours": 4,
        },
    )
    assert up.status_code == 200
    assert up.get_json()["data"]["mood"]["audience_ids"] == [user_b["id"]]

    # B sees A's mood; C does not.
    b_moods = client.get("/api/chat/friends/moods", headers={"Authorization": f"Bearer {tok_b}"})
    assert b_moods.status_code == 200
    assert len(b_moods.get_json()["data"]["friend_moods"]) == 1

    c_moods = client.get("/api/chat/friends/moods", headers={"Authorization": f"Bearer {tok_c}"})
    assert c_moods.status_code == 200
    assert len(c_moods.get_json()["data"]["friend_moods"]) == 0

    # B sends optional supportive quick reply.
    qr = client.post(
        f"/api/chat/mood/{user_a['id']}/quick-reply",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"response_key": "here_for_you"},
    )
    assert qr.status_code == 200

    # Blocking hides mood and denies quick replies.
    client.post(f"/api/chat/users/{user_b['id']}/block", headers={"Authorization": f"Bearer {tok_a}"})
    b_moods_after = client.get("/api/chat/friends/moods", headers={"Authorization": f"Bearer {tok_b}"})
    assert b_moods_after.get_json()["data"]["friend_moods"] == []
    qr_blocked = client.post(
        f"/api/chat/mood/{user_a['id']}/quick-reply",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"response_key": "sending_hug"},
    )
    assert qr_blocked.status_code == 403

    # Clear mood works anytime.
    clr = client.delete("/api/chat/mood", headers={"Authorization": f"Bearer {tok_a}"})
    assert clr.status_code == 200
    assert client.get("/api/chat/mood", headers={"Authorization": f"Bearer {tok_a}"}).get_json()["data"]["mood"] is None


def test_privacy_shield_checks_shorteners_and_community_reports(client, db):
    tok_a, _ = _register_chat_user(client, "psa", "9811110021")
    tok_b, _ = _register_chat_user(client, "psb", "9811110022")

    # Rejects full chat text or multi-word payloads.
    bad = client.post(
        "/api/chat/safety/check-url",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": "hello check https://example.com please"},
    )
    assert bad.status_code == 400

    # Flags shortened links with cautious notice (never promises "safe").
    short = client.post(
        "/api/chat/safety/check-url",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": "https://bit.ly/3xTest"},
    )
    assert short.status_code == 200
    short_data = short.get_json()["data"]
    assert short_data["is_shortened"] is True
    assert short_data["risk_level"] in ("caution", "high")
    assert "100% safe" in short_data["caution_notice"]

    official = client.post(
        "/api/chat/safety/check-url",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": "https://jdlx-chat.vercel.app/chat/login"},
    )
    assert official.get_json()["data"]["risk_level"] == "unverified"

    # Flags lookalike/lure URLs as high risk.
    lure = client.post(
        "/api/chat/safety/check-url",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": "http://jdlx-kyc-verify.xyz/login"},
    )
    assert lure.status_code == 200
    assert lure.get_json()["data"]["risk_level"] == "high"

    # Two distinct community reporters elevate an unverified domain to high risk.
    target_url = "https://unknown-promo-check.org/offer"
    r1 = client.post(
        "/api/chat/safety/report-link",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": target_url, "reason": "phishing"},
    )
    r2 = client.post(
        "/api/chat/safety/report-link",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"url": target_url, "reason": "scam"},
    )
    assert r1.status_code == 200 and r2.status_code == 200

    checked = client.post(
        "/api/chat/safety/check-url",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"url": target_url},
    ).get_json()["data"]
    assert checked["community_reports"] == 2
    assert checked["risk_level"] == "high"


def test_reconnect_mvp_milestones_cooldown_quiet_hours_and_reset(client, db):
    import chat_innovation_routes

    tok_a, user_a = _register_chat_user(client, "ra", "9811110031")
    tok_b, user_b = _register_chat_user(client, "rb", "9811110032")
    room_id = _make_friends_and_dm(client, tok_a, user_a, tok_b, user_b)

    # Reconnect is active by default for every account until the user disables it.
    init_sugg = client.get("/api/chat/reconnect/suggestions", headers={"Authorization": f"Bearer {tok_a}"})
    assert init_sugg.status_code == 200
    assert init_sugg.get_json()["data"]["settings"]["enabled"] is True

    # User can opt out cleanly, clearing active suggestions.
    disable_cfg = client.put(
        "/api/chat/reconnect/settings",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"enabled": False},
    )
    assert disable_cfg.status_code == 200
    assert disable_cfg.get_json()["data"]["settings"]["enabled"] is False
    paused_sugg = client.get("/api/chat/reconnect/suggestions", headers={"Authorization": f"Bearer {tok_a}"})
    assert paused_sugg.status_code == 200
    assert paused_sugg.get_json()["data"]["suggestions"] == []

    # Send a message so there is real chat history, then backdate it by 8 days.
    send_res = client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"message": "Hey, long time!", "client_message_id": "msg-reconnect-1"},
    )
    assert send_res.status_code == 200
    msg_id = send_res.get_json()["data"][0]["id"]

    eight_days_ago = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=8)).strftime(
        "%Y-%m-%d %H:%M:%S"
    )
    db.execute("UPDATE official_chat_messages SET created_at = ? WHERE id = ?", (eight_days_ago, msg_id))
    # Typing without sending must NOT affect inactivity.
    db.execute(
        "INSERT OR REPLACE INTO chat_typing (room_id, user_id, updated_at) VALUES (?, ?, ?)",
        (room_id, user_a["id"], int(datetime.datetime.now(datetime.timezone.utc).timestamp())),
    )
    db.commit()

    # Enable opt-in Reconnect with 7 & 15 day milestones + quiet hours 22:00-08:00 UTC.
    cfg = client.put(
        "/api/chat/reconnect/settings",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={
            "enabled": True,
            "milestones": [7, 15],
            "quiet_start": "22:00",
            "quiet_end": "08:00",
            "lock_screen_privacy": True,
            "timezone": "UTC",
        },
    )
    assert cfg.status_code == 200

    # Quiet hours (23:30 UTC) blocks push dispatch.
    quiet_now = datetime.datetime.now(datetime.timezone.utc).replace(hour=23, minute=30, second=0, microsecond=0)
    cursor = db.cursor()
    delivered_quiet = chat_innovation_routes.dispatch_reconnect_reminders_for_user(
        cursor, user_a["id"], now_utc=quiet_now, send_push=False
    )
    assert delivered_quiet == []

    # Active hours (14:00 UTC) dispatches exactly 1 nudge with lock-screen privacy.
    active_now = datetime.datetime.now(datetime.timezone.utc).replace(hour=14, minute=0, second=0, microsecond=0)
    delivered = chat_innovation_routes.dispatch_reconnect_reminders_for_user(
        cursor, user_a["id"], now_utc=active_now, send_push=False
    )
    db.commit()
    assert len(delivered) == 1
    assert delivered[0]["milestone_days"] == 7
    assert delivered[0]["push_title"] == "JDLX Chat • Gentle Reconnect"
    assert user_b["name"] not in delivered[0]["push_body"]

    # Immediate second call is blocked by both idempotency and 7-day cooldown.
    dup = chat_innovation_routes.dispatch_reconnect_reminders_for_user(
        cursor, user_a["id"], now_utc=active_now + datetime.timedelta(days=2), send_push=False
    )
    assert dup == []

    # 8 days later (16 days inactive total), 15-day milestone triggers.
    later_now = active_now + datetime.timedelta(days=8)
    second = chat_innovation_routes.dispatch_reconnect_reminders_for_user(
        cursor, user_a["id"], now_utc=later_now, send_push=False
    )
    db.commit()
    assert len(second) == 1
    assert second[0]["milestone_days"] == 15

    # Sending a fresh message resets inactivity so 7-day reminder does not fire right away.
    client.post(
        f"/api/chat/rooms/{room_id}/messages",
        headers={"Authorization": f"Bearer {tok_b}"},
        json={"message": "Hey back!", "client_message_id": "msg-reconnect-2"},
    )
    after_chat = client.get("/api/chat/reconnect/suggestions", headers={"Authorization": f"Bearer {tok_a}"})
    assert after_chat.get_json()["data"]["suggestions"] == []

    # Snooze & mute APIs work cleanly on direct rooms.
    snz = client.post(
        f"/api/chat/reconnect/rooms/{room_id}/snooze",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"days": 1},
    )
    assert snz.status_code == 200
    mt = client.post(
        f"/api/chat/reconnect/rooms/{room_id}/mute",
        headers={"Authorization": f"Bearer {tok_a}"},
        json={"muted": True},
    )
    assert mt.status_code == 200


def _quiet_direct_room(db, owner, days, *, both=False):
    peer = db.execute("INSERT INTO chat_users (name) VALUES ('Sample friend')").lastrowid
    room = db.execute(
        "INSERT INTO official_chat_rooms (room_key, user_id, user_two_id) VALUES (?, ?, ?)",
        (uuid.uuid4().hex, owner, peer),
    ).lastrowid
    db.execute(
        "INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?, ?, 'accepted')",
        (peer, owner),
    )
    for sender in ([owner, peer] if both else [owner]):
        message = db.execute(
            """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, created_at)
               VALUES (?, ?, 'user', 'Test', 'private fixture', datetime('now', ?))""",
            (room, sender, f"-{days} days"),
        ).lastrowid
    db.commit()
    return room, peer, message


def test_reconnect_priorities_privacy_and_delivery_cap(client, db, monkeypatch):
    import chat_innovation_routes as routes

    token, owner = _register_chat_user(client, "priority", "9811110041")
    uid = owner["id"]
    headers = {"Authorization": f"Bearer {token}"}
    oldest, _, _ = _quiet_direct_room(db, uid, 90)
    mutual, peer, _ = _quiet_direct_room(db, uid, 18, both=True)
    later, _, _ = _quiet_direct_room(db, uid, 8)
    other, _, _ = _quiet_direct_room(db, uid, 32)
    blocked, blocked_peer, _ = _quiet_direct_room(db, uid, 31, both=True)
    cleared, _, watermark = _quiet_direct_room(db, uid, 28, both=True)
    hidden, _, hidden_msg = _quiet_direct_room(db, uid, 9)
    db.execute("INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)", (blocked_peer, uid))
    db.execute("INSERT INTO official_chat_room_clears (room_id, user_id, cleared_upto_id) VALUES (?,?,?)",
               (cleared, uid, watermark))
    db.execute("INSERT INTO chat_message_hides (message_id, user_id) VALUES (?,?)", (hidden_msg, uid))
    db.execute("INSERT INTO chat_reconnect_room_state (user_id, room_id, snoozed_until) VALUES (?,?,datetime('now','-1 hour'))",
               (uid, later))
    # Reciprocal accepted records must still yield one card and one delivery.
    db.execute("INSERT INTO official_chat_friend_requests (sender_id, receiver_id, status) VALUES (?,?,'accepted')",
               (uid, peer))
    db.commit()
    settings = {"enabled": True, "milestones": [7, 15, 30], "reminder_language": "hinglish",
                "quiet_start": "00:00", "quiet_end": "00:00"}
    assert client.put("/api/chat/reconnect/settings", headers=headers, json=settings).status_code == 200

    def deny_message_content(action, table, column, _database, _trigger):
        if action == sqlite3.SQLITE_READ and table == "official_chat_messages" and column in ("message", "media_url"):
            return sqlite3.SQLITE_DENY
        return sqlite3.SQLITE_OK

    db.set_authorizer(deny_message_content)
    data = client.get("/api/chat/reconnect/suggestions", headers=headers).get_json()["data"]
    cards = data["suggestions"]
    assert [s["room_id"] for s in cards] == [later, mutual, oldest, other]
    assert [s["milestone_days"] for s in cards] == [7, 15, 30, 30]
    assert len({s["starters"][0] for s in cards}) == 3
    assert all(len(set(s["starters"])) == 3 for s in cards)
    assert "private fixture" not in str(data)
    assert data["recent_suggestions"] == []

    # Capture the actual web and APK push payloads without contacting a provider.
    pushes = []

    class CaptureThread:
        def __init__(self, *, target, kwargs, daemon):
            self.payload = kwargs

        def start(self):
            pushes.append(self.payload)

    monkeypatch.setattr(routes.threading, "Thread", CaptureThread)
    delivered = routes.dispatch_reconnect_reminders_for_user(db.cursor(), uid)
    assert [s["room_id"] for s in delivered] == [later, mutual, oldest]
    assert len(pushes) == 6
    assert all("Sample friend" not in str(p) and "private fixture" not in str(p) for p in pushes)
    assert all("starters" not in p and "&reconnect=1" in p["url"] for p in pushes)
    assert pushes[0]["extra"]["type"] == "reconnect_nudge"
    assert pushes[1]["data"]["friend_name"] == ""
    assert pushes[1]["include_notification"] is False
    assert pushes[1]["data"]["lock_screen_privacy"] == "1"
    assert db.execute("SELECT count(*) FROM chat_reconnect_deliveries").fetchone()[0] == 3
    assert db.execute("SELECT count(*) FROM official_chat_messages WHERE room_id = ?", (mutual,)).fetchone()[0] == 2


def test_reconnect_delivered_card_and_snooze_do_not_repeat_push(client, db, monkeypatch):
    import chat_innovation_routes as routes

    token, owner = _register_chat_user(client, "later", "9811110042")
    uid = owner["id"]
    room, peer, _ = _quiet_direct_room(db, uid, 10)
    headers = {"Authorization": f"Bearer {token}"}
    url = f"/api/chat/reconnect/rooms/{room}"
    now = datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0)
    monkeypatch.setattr(routes, "_utc_now", lambda: now)

    def cards():
        data = client.get("/api/chat/reconnect/suggestions", headers=headers).get_json()["data"]
        return data["suggestions"], data["recent_suggestions"]

    def send():
        delivered = routes.dispatch_reconnect_reminders_for_user(db.cursor(), uid, send_push=False)
        db.commit()
        return delivered

    settings = {"enabled": True, "quiet_start": "00:00", "quiet_end": "00:00",
                "reminder_language": "english", "lock_screen_privacy": False}
    client.put("/api/chat/reconnect/settings", headers=headers, json=settings)
    before = cards()[0][0]
    assert send()[0]["push_title"] == "Say hi to Sample friend"
    due, recent = cards()
    assert due == [] and recent[0]["eligible"] is False
    assert recent[0]["idempotency_key"] == before["idempotency_key"]
    assert recent[0]["starters"] == before["starters"]
    assert not send()
    client.put("/api/chat/reconnect/settings", headers=headers, json={**settings, "enabled": False})
    assert cards() == ([], [])
    client.put("/api/chat/reconnect/settings", headers=headers, json=settings)
    assert cards()[1]
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'reconnect_mvp'")
    db.commit()
    assert client.get("/api/chat/reconnect/suggestions", headers=headers).status_code == 403
    assert not send()
    db.execute("UPDATE chat_feature_flags SET enabled = 1 WHERE flag_key = 'reconnect_mvp'")
    db.commit()
    now += datetime.timedelta(hours=24)
    assert cards() == ([], [])
    for days in (1, 7):
        assert client.post(url + "/snooze", headers=headers, json={"days": days}).status_code == 200
        now += datetime.timedelta(days=days, seconds=-1)
        assert cards() == ([], [])
        now += datetime.timedelta(seconds=1)
        assert cards()[1][0]["room_id"] == room
        assert not send()
    assert db.execute("SELECT count(*) FROM chat_reconnect_deliveries").fetchone()[0] == 1
    assert client.post(url + "/mute", headers=headers).status_code == 200
    assert cards() == ([], [])
    assert client.post(url + "/mute", headers=headers, json={"muted": False}).status_code == 200
    assert cards()[1]
    db.execute("INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?,?)", (uid, peer))
    db.commit()
    assert cards() == ([], [])
    db.execute("DELETE FROM chat_blocks WHERE blocker_id = ?", (uid,))
    db.commit()
    assert client.post(url + "/dismiss", headers=headers).status_code == 200
    assert cards() == ([], [])
    # A later message starts a new cycle and invalidates the old card.
    db.execute("""INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, created_at)
                  VALUES (?, ?, 'user', 'Test', 'new', ?)""", (room, peer, now.strftime("%Y-%m-%d %H:%M:%S")))
    db.commit()
    assert cards() == ([], [])
    now += datetime.timedelta(days=7)
    assert len(send()) == 1


def test_reconnect_language_upgrade_and_legacy_preferences(client, db):
    import database

    token, owner = _register_chat_user(client, "language", "9811110043")
    uid = owner["id"]
    _quiet_direct_room(db, uid, 12)
    db.execute("ALTER TABLE chat_reconnect_settings DROP COLUMN reminder_language")
    db.execute("INSERT INTO chat_reconnect_settings (user_id, enabled, milestones_json) VALUES (?,0,'[15,30]')", (uid,))
    db.commit()
    assert not database.chat_schema_is_current()
    database.init_db()
    assert database.chat_schema_is_current()
    headers = {"Authorization": f"Bearer {token}"}
    url = "/api/chat/reconnect/settings"
    old = client.get(url, headers=headers).get_json()["data"]["settings"]
    assert old["enabled"] is False and old["milestones"] == [15, 30] and old["reminder_language"] == "mixed"
    assert client.put(url, headers=headers, json={"reminder_language": "unknown"}).status_code == 400
    starters = {}
    for language in ["english", "hinglish", "mixed"]:
        res = client.put(url, headers=headers, json={"enabled": True, "reminder_language": language})
        assert res.get_json()["data"]["settings"]["reminder_language"] == language
        res = client.put(url, headers=headers, json={"enabled": True})  # older client
        assert res.get_json()["data"]["settings"]["reminder_language"] == language
        data = client.get("/api/chat/reconnect/suggestions", headers=headers).get_json()["data"]
        starters[language] = set(data["suggestions"][0]["starters"])
    assert starters["english"].isdisjoint(starters["hinglish"])
    assert starters["mixed"] & starters["english"] and starters["mixed"] & starters["hinglish"]


def test_recovery_pin_backup_flag_exposed_on_session_and_profile(client):
    import base64

    token, user = _register_chat_user(client, "backupflag", "9811110051")
    headers = {"Authorization": f"Bearer {token}"}
    assert not user.get("has_key_backup")

    sess_before = client.get("/api/chat/auth/session", headers=headers)
    assert sess_before.status_code == 200
    assert not sess_before.get_json()["data"]["user"].get("has_key_backup")

    prof_before = client.get("/api/chat/profile", headers=headers)
    assert prof_before.status_code == 200
    assert not prof_before.get_json()["data"]["profile"].get("has_key_backup")

    prefix = bytes.fromhex("3059301306072a8648ce3d020106082a8648ce3d030107034200")
    dummy_spki = base64.b64encode(prefix + b"\x04" + (b"\x11" * 64)).decode("ascii")
    pub_res = client.post(
        "/api/chat/keys",
        headers=headers,
        json={"public_key": dummy_spki, "identity_backup": '{"v":1,"cipher":"enc"}'},
    )
    assert pub_res.status_code == 200, pub_res.get_json()

    sess_after = client.get("/api/chat/auth/session", headers=headers).get_json()["data"]["user"]
    prof_after = client.get("/api/chat/profile", headers=headers).get_json()["data"]["profile"]
    assert bool(sess_after.get("has_key_backup")) is True
    assert bool(prof_after.get("has_key_backup")) is True
    assert "identity_backup" not in sess_after
    assert "identity_backup" not in prof_after


def test_admin_reconnect_management_and_user_lock(client, db, make_user, mint_token):
    user_token, user = _register_chat_user(client, "reclock", "9811110052")
    user_headers = {"Authorization": f"Bearer {user_token}"}

    # Regular chat token cannot access admin reconnect management
    assert client.get("/api/chat/admin/reconnect/config", headers=user_headers).status_code in (401, 403)

    admin_uid = make_user(email=f"rc_{uuid.uuid4().hex[:8]}@example.com", role="admin", name="Reconnect Admin")
    admin_headers = {"Authorization": f"Bearer {mint_token(admin_uid, role='admin', type='admin')}"}

    initial = client.get("/api/chat/admin/reconnect/config", headers=admin_headers)
    assert initial.status_code == 200, initial.get_json()
    init_data = initial.get_json()["data"]
    assert init_data["enabled"] is True
    assert init_data["configured"] is False
    assert "stats" in init_data

    saved = client.put(
        "/api/chat/admin/reconnect/config",
        headers=admin_headers,
        json={
            "enabled": True,
            "locked": True,
            "milestones": [7, 15],
            "reminder_language": "english",
            "quiet_start": "23:00",
            "quiet_end": "07:00",
            "lock_screen_privacy": True,
            "timezone": "Asia/Kolkata",
        },
    )
    assert saved.status_code == 200, saved.get_json()
    saved_data = saved.get_json()["data"]
    assert saved_data["configured"] is True
    assert saved_data["locked"] is True
    assert saved_data["milestones"] == [7, 15]
    assert saved_data["reminder_language"] == "english"

    # User sees the admin-managed policy and cannot modify settings
    user_get = client.get("/api/chat/reconnect/settings", headers=user_headers)
    assert user_get.status_code == 200
    user_settings = user_get.get_json()["data"]["settings"]
    assert user_settings["locked"] is True
    assert user_settings["milestones"] == [7, 15]
    assert user_settings["reminder_language"] == "english"

    user_put = client.put(
        "/api/chat/reconnect/settings",
        headers=user_headers,
        json={"enabled": False, "milestones": [30]},
    )
    assert user_put.status_code == 403

    # Manual sweep endpoint works for admin
    sweep = client.post("/api/chat/admin/reconnect/run", headers=admin_headers)
    assert sweep.status_code == 200, sweep.get_json()
    assert "delivered_count" in sweep.get_json()["data"]

    # Admin can turn off Reconnect globally
    disabled = client.put(
        "/api/chat/admin/reconnect/config",
        headers=admin_headers,
        json={"enabled": False, "locked": True},
    )
    assert disabled.status_code == 200
    assert disabled.get_json()["data"]["enabled"] is False
    flags = client.get("/api/chat/features", headers=user_headers).get_json()["data"]["flags"]
    assert flags["reconnect_mvp"] is False


def test_reconnect_sweep_paginates_dedups_and_runs_async(client, db, make_user, mint_token, monkeypatch):
    import threading
    import chat_innovation_routes as innovation

    admin_uid = make_user(email=f"rc_async_{uuid.uuid4().hex[:8]}@example.com", role="admin", name="Async Admin")
    admin_headers = {"Authorization": f"Bearer {mint_token(admin_uid, role='admin', type='admin')}"}

    created_ids = []
    for idx in range(5):
        _, u = _register_chat_user(client, f"pag_{idx}_{uuid.uuid4().hex[:4]}", f"98121100{idx}1")
        created_ids.append(int(u["id"]))

    # 1) Keyset pagination visits every active user across multiple batches cleanly.
    seen = []
    monkeypatch.setattr(
        innovation,
        "dispatch_reconnect_reminders_for_user",
        lambda cursor, uid, now_utc=None, send_push=True: seen.append(int(uid)) or [],
    )
    assert innovation.run_reconnect_cycle(send_push=False, batch_size=2) == 0
    for uid in created_ids:
        assert seen.count(uid) == 1
    assert [u for u in seen if u in created_ids] == sorted(created_ids)

    # 2) Async background execution, non-blocking overlap lock, and status polling.
    entered = threading.Event()
    gate = threading.Event()

    def _blocking_dispatch(cursor, uid, now_utc=None, send_push=True):
        entered.set()
        assert gate.wait(timeout=5)
        return []

    monkeypatch.setattr(innovation, "dispatch_reconnect_reminders_for_user", _blocking_dispatch)

    first = client.post("/api/chat/admin/reconnect/run", headers=admin_headers, json={"async": True})
    assert first.status_code == 200, first.get_json()
    first_data = first.get_json()["data"]
    assert first_data["running"] is True
    assert first_data["status"] == "running"
    assert first_data["already_running"] is False
    assert "delivered_count" in first_data

    assert entered.wait(timeout=5)

    # Overlapping scheduler or repeated admin click must not run a second sweep.
    assert innovation.run_reconnect_cycle(send_push=False) == 0
    second = client.post("/api/chat/admin/reconnect/run", headers=admin_headers)
    assert second.status_code == 200
    second_data = second.get_json()["data"]
    assert second_data["already_running"] is True
    assert second_data["running"] is True
    assert second_data["job_id"] == first_data["job_id"]

    polled_mid = client.get("/api/chat/admin/reconnect/status", headers=admin_headers)
    assert polled_mid.status_code == 200
    assert polled_mid.get_json()["data"]["running"] is True

    gate.set()
    worker = innovation._RECONNECT_SWEEP_THREAD
    assert worker is not None
    worker.join(timeout=5)

    polled_done = client.get("/api/chat/admin/reconnect/run", headers=admin_headers)
    assert polled_done.status_code == 200
    done_data = polled_done.get_json()["data"]
    assert done_data["status"] == "completed"
    assert done_data["running"] is False
    assert done_data["processed_users"] >= 5

    audit = db.execute(
        "SELECT description FROM admin_audit_logs WHERE action_type = 'ADMIN_RECONNECT_SWEEP' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    assert audit is not None
    assert "delivered_count=" in audit["description"]



def test_morning_checkin_expires_at_local_midnight_and_keeps_privacy(client, db, monkeypatch):
    import chat_innovation_routes as routes

    now = datetime.datetime(2026, 3, 8, 6, tzinfo=datetime.timezone.utc)
    monkeypatch.setattr(routes, "_utc_now", lambda: now)
    events = []
    monkeypatch.setattr(routes, "broadcast_supabase_chat_event", events.extend)
    token, user = _register_chat_user(client, "morning", "9811110091")
    peer_token, peer = _register_chat_user(client, "peer", "9811110092")
    _make_friends_and_dm(client, token, user, peer_token, peer)
    headers = {"Authorization": f"Bearer {token}"}
    path = "/api/chat/mood"
    daily = {"timezone": "America/New_York", "for_today": True}
    assert client.put(path, headers=headers, json={"mood_key": "fresh", "for_today": True}).status_code == 400
    for key in ("fresh", "vibing", "chilling", "sleepy", "energetic", "busy"):
        result = client.put(path, headers=headers, json={**daily, "mood_key": key})
        assert result.status_code == 200
        mood = result.get_json()["data"]["mood"]
        assert mood["mood_key"] == key
        # Spring forward occurs during this day. Midnight is 04:00 UTC.
        assert mood["expires_at"] == "2026-03-09T04:00:00Z"
    assert (f"chat_user_{peer['id']}", "mood_event", {}) in events
    assert client.put(path, headers=headers, json={
        "mood_key": "happy", "visibility": "hidden", "note": "private", "expiry_hours": 4,
    }).status_code == 200
    events.clear()
    saved = client.put(path, headers=headers, json={**daily, "mood_key": "fresh"}).get_json()["data"]["mood"]
    assert saved["visibility"] == "hidden" and saved["note"] == "private"
    assert events == [(f"chat_user_{user['id']}", "mood_event", {})]
    assert client.delete(path, headers=headers, json={"timezone": daily["timezone"]}).status_code == 200
    state = client.get(path, headers=headers).get_json()["data"]
    assert state["mood"] is None
    assert state["checkin"]["handled_day"] == "2026-03-08"


def test_mood_skip_and_reminder_are_local_and_do_not_create_unread_items(client, db, monkeypatch):
    import chat_innovation_routes as routes
    import mood_checkins
    from notifications import notification_service

    now = datetime.datetime(2026, 5, 2, 2, 30, tzinfo=datetime.timezone.utc)
    monkeypatch.setattr(routes, "_utc_now", lambda: now)
    monkeypatch.setattr(routes, "broadcast_supabase_chat_event", lambda events: None)
    calls = []
    def capture(*args, **kwargs):
        calls.append((args, kwargs))
    monkeypatch.setattr(notification_service, "send_chat_push", capture)
    monkeypatch.setattr(notification_service, "send_chat_device_push", capture)
    token, user = _register_chat_user(client, "reminder", "9811110093")
    uid = user["id"]
    headers = {"Authorization": f"Bearer {token}"}
    path = "/api/chat/mood/check-in"
    zone = {"timezone": "Asia/Kolkata"}
    assert client.put(path, headers=headers, json={"timezone": "invalid"}).status_code == 400
    assert client.put(path, headers=headers, json={**zone, "skip": True}).status_code == 200
    assert client.put(path, headers=headers, json=zone).status_code == 200
    db.execute("INSERT INTO chat_push_tokens (chat_user_id, fcm_token) VALUES (?, 'test-reminder')", (uid,))
    db.commit()
    unread = "SELECT count(*) FROM official_chat_notifications WHERE user_id = ? AND is_read = 0"
    initial = db.execute(unread, (uid,)).fetchone()[0]
    mood_checkins.run_mood_reminders(now)
    tomorrow = now + datetime.timedelta(days=1)
    mood_checkins.run_mood_reminders(tomorrow - datetime.timedelta(minutes=1))
    assert calls == []
    mood_checkins.run_mood_reminders(tomorrow)
    mood_checkins.run_mood_reminders(tomorrow)
    assert len(calls) == 2
    for args, kwargs in calls:
        assert args[0] == uid and args[1] == "Good morning, User!"
        assert kwargs["url"] == "/chat?open=mood" and "mood" in args[2]
    assert db.execute(unread, (uid,)).fetchone()[0] == initial
    client.put("/api/chat/mood", headers=headers, json={"mood_key": "okay", "expiry_hours": None})
    mood_checkins.run_mood_reminders(now + datetime.timedelta(days=2))
    assert len(calls) == 2
    db.execute("UPDATE chat_feature_flags SET enabled = 0 WHERE flag_key = 'mood_connect'")
    db.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (uid,))
    db.commit()
    mood_checkins.run_mood_reminders(now + datetime.timedelta(days=3))
    assert len(calls) == 2
    assert client.put(path, headers=headers, json=zone).status_code == 403


def test_mood_timezone_aliases_and_legacy_rows(client, db, monkeypatch):
    import chat_innovation_routes as routes
    import mood_checkins
    from notifications import notification_service

    now = datetime.datetime(2026, 3, 8, 6, tzinfo=datetime.timezone.utc)
    monkeypatch.setattr(routes, "_utc_now", lambda: now)
    monkeypatch.setattr(routes, "broadcast_supabase_chat_event", lambda events: None)
    calls = []
    monkeypatch.setattr(notification_service, "send_chat_push", lambda *args, **kwargs: calls.append((args, kwargs)))
    monkeypatch.setattr(notification_service, "send_chat_device_push", lambda *args, **kwargs: calls.append((args, kwargs)))

    token, user = _register_chat_user(client, "calcutta", "9811110094")
    uid = user["id"]
    headers = {"Authorization": f"Bearer {token}"}

    # Reject empty/whitespace/invalid values strictly.
    assert client.put("/api/chat/mood/check-in", headers=headers, json={"timezone": ""}).status_code == 400
    assert client.put("/api/chat/mood/check-in", headers=headers, json={"timezone": "   "}).status_code == 400
    assert client.put("/api/chat/mood/check-in", headers=headers, json={"timezone": "invalid"}).status_code == 400

    # Accept legacy alias on both check-in and daily mood save, storing canonical IANA key.
    res = client.put("/api/chat/mood/check-in", headers=headers, json={"timezone": "  asia/calcutta  "})
    assert res.status_code == 200
    saved_mood = client.put(
        "/api/chat/mood",
        headers=headers,
        json={"mood_key": "fresh", "for_today": True, "timezone": "Asia/Calcutta"},
    )
    assert saved_mood.status_code == 200
    # 2026-03-08 06:00 UTC is 11:30 IST; IST midnight is 2026-03-08T18:30:00Z.
    assert saved_mood.get_json()["data"]["mood"]["expires_at"] == "2026-03-08T18:30:00Z"
    state = client.get("/api/chat/mood", headers=headers).get_json()["data"]
    assert state["checkin"]["timezone"] == "Asia/Kolkata"
    assert state["checkin"]["handled_day"] == "2026-03-08"

    # Existing DB rows written with a legacy timezone string still trigger 8 AM IST reminders.
    db.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (uid,))
    db.execute(
        "UPDATE chat_mood_checkins SET timezone = 'Asia/Calcutta', handled_day = '', reminded_day = '' WHERE user_id = ?",
        (uid,),
    )
    db.execute("INSERT INTO chat_push_tokens (chat_user_id, fcm_token) VALUES (?, 'legacy-tz-token')", (uid,))
    db.commit()
    mood_checkins.run_mood_reminders(datetime.datetime(2026, 3, 9, 2, 30, tzinfo=datetime.timezone.utc))
    assert len(calls) == 2
    assert all(args[0] == uid for args, _ in calls)
