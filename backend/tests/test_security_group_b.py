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


def test_recovery_pin_attempt_server_lockout_blocks_backup_fetch(client, db):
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

    # A bare "succeeded" claim (no proof) must NOT clear the lockout — that
    # was the online brute-force bypass (reset counter after every guess).
    fake_unlock = client.post("/api/chat/keys/backup/attempt", json={"status": "succeeded"}, headers=auth)
    assert fake_unlock.status_code == 200
    assert fake_unlock.get_json()["data"]["attempts"] == 3
    assert client.get("/api/chat/keys/backup", headers=auth).status_code == 429

    # Wrong verifier also does not clear it.
    uid = reg["user"]["id"]
    stored_verifier = "a" * 64
    db.execute("UPDATE chat_users SET identity_backup_verifier = ? WHERE id = ?", (stored_verifier, uid))
    db.commit()
    wrong_unlock = client.post(
        "/api/chat/keys/backup/attempt", json={"status": "succeeded", "verifier": "b" * 64}, headers=auth
    )
    assert wrong_unlock.get_json()["data"]["attempts"] == 3
    assert client.get("/api/chat/keys/backup", headers=auth).status_code == 429

    # Correct proof (HMAC verifier of the PIN-derived key) clears lockout.
    ok_unlock = client.post(
        "/api/chat/keys/backup/attempt", json={"status": "succeeded", "verifier": stored_verifier}, headers=auth
    )
    assert ok_unlock.status_code == 200
    assert ok_unlock.get_json()["data"]["attempts"] == 0

    restored_get = client.get("/api/chat/keys/backup", headers=auth)
    assert restored_get.status_code == 200


def test_key_publish_stores_and_clears_backup_verifier(client, db):
    """POST /keys stores the unlock verifier with a new backup, clears a
    stale verifier when a backup arrives without one, and rejects malformed
    verifier values."""
    import base64

    from cryptography.hazmat.primitives import serialization
    from cryptography.hazmat.primitives.asymmetric import ec

    def _spki():
        key = ec.generate_private_key(ec.SECP256R1())
        der = key.public_key().public_bytes(
            serialization.Encoding.DER, serialization.PublicFormat.SubjectPublicKeyInfo
        )
        return base64.b64encode(der).decode()

    reg = _register(client, "Verifier Pub", f"vpub_{uuid.uuid4().hex[:6]}", "9867100033")
    auth = {"Authorization": f"Bearer {reg['chat_token']}"}
    uid = reg["user"]["id"]

    published = client.post("/api/chat/keys", headers=auth, json={
        "public_key": _spki(),
        "identity_backup": "jdlx:e2ee-backup:v1:probe",
        "identity_backup_verifier": "c" * 64,
    })
    assert published.status_code == 200, published.get_json()
    row = db.execute("SELECT identity_backup_verifier FROM chat_users WHERE id = ?", (uid,)).fetchone()
    assert row[0] == "c" * 64

    # New backup without a verifier clears the stale one.
    republished = client.post("/api/chat/keys", headers=auth, json={
        "public_key": _spki(),
        "identity_backup": "jdlx:e2ee-backup:v1:probe2",
    })
    assert republished.status_code == 200, republished.get_json()
    row = db.execute("SELECT identity_backup_verifier FROM chat_users WHERE id = ?", (uid,)).fetchone()
    assert row[0] is None

    # Malformed verifier rejected.
    bad = client.post("/api/chat/keys", headers=auth, json={
        "public_key": _spki(),
        "identity_backup": "jdlx:e2ee-backup:v1:probe3",
        "identity_backup_verifier": "not-hex",
    })
    assert bad.status_code == 400


def test_session_persists_within_3_months_and_expires_after_3_months_inactivity(client, db):
    import chat_routes

    reg = _register(client, "Long Session", f"long_{uuid.uuid4().hex[:6]}", "9867100041")
    r1 = reg["refresh_token"]
    claims = jwt.decode(r1, get_jwt_secret(), algorithms=["HS256"])

    # Active at 89 days -> refresh succeeds and issues fresh 90-day session.
    now = int(time.time())
    db.execute(
        "UPDATE chat_refresh_tokens SET created_at = ?, last_active_at = ? WHERE jti = ?",
        (now - 89 * 86400, now - 89 * 86400, claims["jti"]),
    )
    db.commit()

    ok_ref = client.post("/api/chat/auth/refresh", json={"refresh_token": r1})
    assert ok_ref.status_code == 200, ok_ref.get_json()
    r2 = ok_ref.get_json()["data"]["refresh_token"]
    r2_claims = jwt.decode(r2, get_jwt_secret(), algorithms=["HS256"])
    row2 = db.execute(
        "SELECT last_active_at, expires_at FROM chat_refresh_tokens WHERE jti = ?",
        (r2_claims["jti"],),
    ).fetchone()
    assert row2["last_active_at"] >= now
    assert row2["expires_at"] >= now + chat_routes.CHAT_INACTIVITY_LOGOUT_SECONDS - 5

    # Inactive for >= 90 days (3 months) -> refresh rejects cleanly and revokes family.
    db.execute(
        "UPDATE chat_refresh_tokens SET created_at = ?, last_active_at = ? WHERE jti = ?",
        (now - 91 * 86400, now - 90 * 86400, r2_claims["jti"]),
    )
    db.commit()
    expired_ref = client.post("/api/chat/auth/refresh", json={"refresh_token": r2})
    assert expired_ref.status_code == 401
    assert "3 months" in (expired_ref.get_json().get("error") or "")


def test_sync_jwt_secret_with_db_survives_ephemeral_file_loss(db, tmp_path, monkeypatch):
    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.delenv("JWT_SECRET", raising=False)
    secret_file = tmp_path / ".jwt_secret"
    first_secret = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert first_secret and len(first_secret) >= 32
    assert secret_file.read_text().strip() == first_secret

    # Simulate ephemeral container rebuild wiping .jwt_secret on disk.
    secret_file.unlink()
    restored = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert restored == first_secret
    assert secret_file.read_text().strip() == first_secret


def _stored_fallback(db):
    row = db.execute(
        "SELECT value FROM chat_system_config WHERE key = 'jwt_fallback_secret'"
    ).fetchone()
    return row[0] if row else None


def test_jwt_fallback_secret_encrypted_at_rest_and_restores(db, tmp_path, monkeypatch):
    """With APP_VAULT_KEY configured the DB copy must never be plaintext,
    and the ephemeral-rebuild restore flow must return the SAME secret
    (so existing tokens keep verifying)."""
    import secrets as _secrets

    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.setenv("APP_VAULT_KEY", _secrets.token_urlsafe(32))
    secret_file = tmp_path / ".jwt_secret_enc"

    first = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert first and len(first) >= 32
    stored = _stored_fallback(db)
    assert stored and stored != first
    assert first not in stored
    assert stored.startswith("enc:")
    assert secret_file.read_text().strip() == first

    # Token signed with the original secret still verifies after restore.
    token = jwt.encode({"sub": "1"}, first, algorithm="HS256")

    secret_file.unlink()
    restored = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert restored == first
    assert jwt.decode(token, restored, algorithms=["HS256"])["sub"] == "1"


def test_jwt_fallback_legacy_plaintext_migrates_without_rotating(db, tmp_path, monkeypatch):
    """Pre-fix plaintext rows keep working (same secret value) and are
    encrypted in place on first sync — no mass logout."""
    import secrets as _secrets

    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.setenv("APP_VAULT_KEY", _secrets.token_urlsafe(32))
    legacy = _secrets.token_hex(32)
    db.execute(
        "INSERT INTO chat_system_config (key, value) VALUES ('jwt_fallback_secret', ?)",
        (legacy,),
    )
    db.commit()

    secret_file = tmp_path / ".jwt_secret_legacy"
    out = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert out == legacy
    stored = _stored_fallback(db)
    assert stored and stored.startswith("enc:") and legacy not in stored

    secret_file.unlink()
    assert sync_jwt_secret_with_db(db, secret_file=secret_file) == legacy


def test_jwt_fallback_without_vault_key_still_syncs(db, tmp_path, monkeypatch):
    """No APP_VAULT_KEY (local dev shape): sync/restore keeps working via
    the legacy plaintext path instead of breaking boot/auth."""
    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.delenv("JWT_SECRET", raising=False)
    monkeypatch.delenv("APP_VAULT_KEY", raising=False)
    secret_file = tmp_path / ".jwt_secret_novault"

    first = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert first and len(first) >= 32
    secret_file.unlink()
    assert sync_jwt_secret_with_db(db, secret_file=secret_file) == first


def test_jwt_fallback_env_secret_skips_db(db, tmp_path, monkeypatch):
    """JWT_SECRET env set: sync_jwt_secret_with_db is a no-op for the DB."""
    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.setenv("JWT_SECRET", "env-secret-for-test-only-32chars!!")
    out = sync_jwt_secret_with_db(db, secret_file=tmp_path / ".jwt_secret_env")
    assert out == "env-secret-for-test-only-32chars!!"
    assert _stored_fallback(db) is None


def test_jwt_fallback_undecryptable_row_is_never_overwritten(db, tmp_path, monkeypatch):
    """Vault-key rotation/missing + ephemeral file loss must NOT destroy the
    stored ciphertext: overwriting it would permanently invalidate every
    token/media signature issued under the stored secret. The row is
    preserved so restoring the correct vault key recovers the secret."""
    import secrets as _secrets

    from jwt_config import sync_jwt_secret_with_db

    monkeypatch.delenv("JWT_SECRET", raising=False)
    vault_key = _secrets.token_urlsafe(32)
    monkeypatch.setenv("APP_VAULT_KEY", vault_key)
    secret_file = tmp_path / ".jwt_secret_rot"
    first = sync_jwt_secret_with_db(db, secret_file=secret_file)
    stored_before = _stored_fallback(db)
    assert stored_before and stored_before.startswith("enc:")

    # Wrong vault key + local file lost (ephemeral rebuild).
    monkeypatch.setenv("APP_VAULT_KEY", _secrets.token_urlsafe(32))
    secret_file.unlink()
    degraded = sync_jwt_secret_with_db(db, secret_file=secret_file)
    assert degraded and degraded != first
    # Ciphertext row preserved byte-for-byte — never overwritten.
    assert _stored_fallback(db) == stored_before

    # Correct vault key restored + degraded local file lost: original secret
    # is recovered from the preserved row (no mass logout).
    monkeypatch.setenv("APP_VAULT_KEY", vault_key)
    secret_file.unlink()
    assert sync_jwt_secret_with_db(db, secret_file=secret_file) == first


def test_chat_schema_probe_requires_identity_backup_verifier_column(db):
    """chat_schema_is_current must report False when the verifier column is
    missing even if every other probed column exists — otherwise
    migrations_boot skips init_db and key-publish/backup-attempt queries
    fail with 'no such column'."""
    from database import chat_schema_is_current

    assert chat_schema_is_current() is True
    db.execute("ALTER TABLE chat_users DROP COLUMN identity_backup_verifier")
    db.commit()
    assert chat_schema_is_current() is False
