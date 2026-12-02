"""Regression tests for Group B authentication, rotation, lockout, and rate limits."""

import os
import time
import uuid

import jwt
from jwt_config import get_jwt_secret


def _register(client, name, username, phone, password="GroupBPass123"):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": name,
            "username": username,
            "phone": phone,
            "password": password,
        },
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()["data"]


def test_refresh_token_jti_rotation_grace_window_and_reuse_revocation(client, db):
    reg = _register(client, "Rot User", f"rot_{uuid.uuid4().hex[:6]}", "9867100001")
    user_id = reg["user"]["id"]
    r1 = reg["refresh_token"]

    claims = jwt.decode(r1, get_jwt_secret(), algorithms=["HS256"])
    assert claims.get("jti") and claims.get("fid")
    access_claims = jwt.decode(reg["chat_token"], get_jwt_secret(), algorithms=["HS256"])
    assert (access_claims["exp"] - access_claims["iat"]) == 24 * 3600

    # First rotation issues r2 and marks r1 rotated.
    res1 = client.post("/api/chat/auth/refresh", json={"refresh_token": r1})
    assert res1.status_code == 200
    r2 = res1.get_json()["data"]["refresh_token"]
    assert r2 != r1

    # Replay within the 30s multi-tab grace window is tolerated cleanly.
    grace_res = client.post("/api/chat/auth/refresh", json={"refresh_token": r1})
    assert grace_res.status_code == 200
    r3 = grace_res.get_json()["data"]["refresh_token"]

    # Simulate expiry of grace window by aging rotated_at -> triggers reuse detection + family revocation.
    db.execute(
        "UPDATE chat_refresh_tokens SET rotated_at = ? WHERE jti = ?",
        (int(time.time()) - 120, claims["jti"]),
    )
    db.commit()

    replay = client.post("/api/chat/auth/refresh", json={"refresh_token": r1})
    assert replay.status_code == 401

    # Entire token family is now revoked, so r2/r3 also fail.
    assert client.post("/api/chat/auth/refresh", json={"refresh_token": r2}).status_code == 401
    assert client.post("/api/chat/auth/refresh", json={"refresh_token": r3}).status_code == 401

    ev = db.execute(
        "SELECT event_type FROM official_chat_security_events WHERE user_id = ? ORDER BY id DESC LIMIT 1",
        (user_id,),
    ).fetchone()
    assert ev and ev["event_type"] == "TOKEN_REUSE_DETECTED"


def test_legacy_refresh_token_without_jti_migrates_safely_then_blocks_reuse(client, db):
    reg = _register(client, "Legacy User", f"leg_{uuid.uuid4().hex[:6]}", "9867100011")
    uid = reg["user"]["id"]
    now = int(time.time())
    legacy_refresh = jwt.encode(
        {
            "user_id": uid,
            "email": None,
            "type": "official_chat_refresh",
            "iat": now,
            "exp": now + 3600,
        },
        get_jwt_secret(),
        algorithm="HS256",
    )

    first = client.post("/api/chat/auth/refresh", json={"refresh_token": legacy_refresh})
    assert first.status_code == 200
    assert first.get_json()["data"]["refresh_token"] != legacy_refresh

    # Force surrogate legacy entry past grace window -> subsequent replay rejected.
    db.execute("UPDATE chat_refresh_tokens SET rotated_at = ? WHERE user_id = ? AND jti LIKE 'legacy_%'", (now - 120, uid))
    db.commit()
    replay = client.post("/api/chat/auth/refresh", json={"refresh_token": legacy_refresh})
    assert replay.status_code == 401


def test_login_per_account_lockout_and_anti_enumeration_generic_error(client, db, monkeypatch):
    monkeypatch.delenv("DISABLE_RATE_LIMIT", raising=False)
    uname = f"lock_{uuid.uuid4().hex[:6]}"
    phone = "9867100021"
    _register(client, "Lock User", uname, phone, password="CorrectPass1")

    # Wrong password, missing user, and missing phone all share exact generic 401 message.
    r_bad_pw = client.post(
        "/api/chat/auth/login",
        json={"identifier": uname, "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "203.0.113.10"},
    )
    r_no_user = client.post(
        "/api/chat/auth/login",
        json={"identifier": "does_not_exist_user", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "203.0.113.11"},
    )
    r_no_phone = client.post(
        "/api/chat/auth/login",
        json={"identifier": "9999900099", "password": "WrongPassword1"},
        headers={"X-Forwarded-For": "203.0.113.12"},
    )
    assert r_bad_pw.status_code == r_no_user.status_code == r_no_phone.status_code == 401
    assert r_bad_pw.get_json()["message"] == r_no_user.get_json()["message"] == r_no_phone.get_json()["message"]

    # Rotating IPs to bypass IP limit still hits the 8-attempt per-account lockout (429).
    for idx in range(7):
        attempt = client.post(
            "/api/chat/auth/login",
            json={"identifier": uname, "password": "WrongPassword1"},
            headers={"X-Forwarded-For": f"203.0.113.{20 + idx}"},
        )
        assert attempt.status_code == 401

    locked = client.post(
        "/api/chat/auth/login",
        json={"identifier": uname, "password": "CorrectPass1"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert locked.status_code == 429

    # Once lockout expires, a genuine login clears failed attempts cleanly.
    db.execute(
        "UPDATE chat_rate_limits SET window_start = ? WHERE key = ?",
        (int(time.time()) - 1000, f"chat_login_acct:user:{uname}"),
    )
    db.commit()
    unlocked = client.post(
        "/api/chat/auth/login",
        json={"identifier": uname, "password": "CorrectPass1"},
        headers={"X-Forwarded-For": "203.0.113.99"},
    )
    assert unlocked.status_code == 200


def test_security_scopes_fallback_to_memory_when_db_down_and_backup_rate_limited(
    client, db, monkeypatch
):
    import chat_routes

    reg = _register(client, "Rate B", f"rateb_{uuid.uuid4().hex[:6]}", "9867100031")
    auth = {"Authorization": f"Bearer {reg['chat_token']}"}

    monkeypatch.delenv("DISABLE_RATE_LIMIT", raising=False)
    for _ in range(20):
        assert client.get("/api/chat/keys/backup", headers=auth).status_code == 200
    assert client.get("/api/chat/keys/backup", headers=auth).status_code == 429

    # Simulate DB failure during login rate limit check: falls back to in-memory limiter (blocks past max).
    monkeypatch.setattr(chat_routes, "get_db", lambda: (_ for _ in ()).throw(RuntimeError("db down")))
    assert chat_routes.check_chat_rate_limit("chat_login", "198.51.100.77", max_requests=2, window_seconds=60) is True
    assert chat_routes.check_chat_rate_limit("chat_login", "198.51.100.77", max_requests=2, window_seconds=60) is True
    assert chat_routes.check_chat_rate_limit("chat_login", "198.51.100.77", max_requests=2, window_seconds=60) is False


def test_recovery_pin_attempt_server_lockout_blocks_backup_fetch(client):
    reg = _register(client, "Pin Lock", f"pinlock_{uuid.uuid4().hex[:6]}", "9867100032")
    auth = {"Authorization": f"Bearer {reg['chat_token']}"}

    r1 = client.post("/api/chat/keys/backup/attempt", json={"status": "failed"}, headers=auth)
    assert r1.status_code == 200
    assert r1.get_json()["data"]["attempts"] == 1

    r2 = client.post("/api/chat/keys/backup/attempt", json={"status": "failed"}, headers=auth)
    assert r2.status_code == 200
    assert r2.get_json()["data"]["attempts"] == 2

    # 3rd failed attempt triggers a 30s server cooldown and blocks backup retrieval.
    r3 = client.post("/api/chat/keys/backup/attempt", json={"status": "failed"}, headers=auth)
    assert r3.status_code == 429
    assert r3.get_json()["data"]["retry_after"] == 30

    blocked_get = client.get("/api/chat/keys/backup", headers=auth)
    assert blocked_get.status_code == 429
    assert int(blocked_get.headers.get("Retry-After", "0")) > 0

    # Successful unlock clears server lockout and restores backup access.
    ok_unlock = client.post("/api/chat/keys/backup/attempt", json={"status": "succeeded"}, headers=auth)
    assert ok_unlock.status_code == 200
    assert ok_unlock.get_json()["data"]["attempts"] == 0

    restored_get = client.get("/api/chat/keys/backup", headers=auth)
    assert restored_get.status_code == 200
