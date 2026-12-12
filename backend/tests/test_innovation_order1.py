"""Tests for Phase 0 Foundation and Order 1 Innovation features.

Covers Feature Flags, Privacy-Safe Analytics, Mood Connect, Privacy Shield
Baseline, and JDLX Reconnect (eligibility, cooldown, idempotency, quiet hours,
block/mute/snooze exclusions, lock-screen privacy, and activity reset).
"""

import datetime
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
