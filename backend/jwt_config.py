"""Central JWT secret loader.

Resolution order (first non-empty wins):
1. JWT_SECRET environment variable (explicit deploy-time configuration).
2. Persisted secret file (backend/.jwt_secret) — auto-generated once and reused
   on every process start, so storefront user sessions survive backend restarts
   even when the env var is not configured.

Never silently rotate: a fresh random secret on every restart invalidates every
user's token at once (mass auto-logout on all devices), so the final fallback
persists the generated secret to disk instead of rotating per process.
"""
import logging
import os
import secrets
from pathlib import Path

logger = logging.getLogger(__name__)

_SECRET_FILE = Path(__file__).resolve().parent / ".jwt_secret"

# At-rest encryption for the DB copy of the fallback secret. The secret used
# for signing NEVER changes (encrypt/decrypt round-trips to the identical
# value), so existing tokens keep verifying after migration. Encryption uses
# the existing panel vault (APP_VAULT_KEY, scope-separated Fernet) — the same
# crypto that protects admin_env_overrides. Legacy plaintext rows are decoded
# as-is and migrated in place on first sync. If APP_VAULT_KEY is not
# configured we degrade to the previous plaintext storage (with a loud
# warning) instead of breaking boot/auth: migrations_boot treats any
# exception here as a fatal boot failure, and JWT_SECRET being unset is
# exactly the deployment shape that needs this fallback to keep working.
_FALLBACK_SCOPE = "jwt_fallback_secret"
_ENCRYPTED_PREFIX = "enc:"


def _is_encrypted_value(stored) -> bool:
    return isinstance(stored, str) and stored.startswith(_ENCRYPTED_PREFIX)


def _encode_fallback_value(secret: str) -> str:
    try:
        from utils.env_vault import encrypt as _vault_encrypt

        return _vault_encrypt(_FALLBACK_SCOPE, secret)
    except Exception:
        logger.warning(
            "APP_VAULT_KEY unavailable; storing the JWT fallback secret in the DB "
            "without vault encryption (set a stable APP_VAULT_KEY of at least 32 "
            "random bytes, distinct from JWT_SECRET, to encrypt it at rest). "
            "Admin browser/SQL APIs mask this value regardless."
        )
        return secret


def _decode_fallback_value(stored):
    """Return the plaintext secret, or None if `stored` is encrypted but
    cannot be decrypted here (vault key missing/rotated). Legacy plaintext
    values decode to themselves."""
    if stored is None:
        return None
    text = str(stored).strip()
    if not text:
        return None
    if _is_encrypted_value(text):
        try:
            from utils.env_vault import decrypt as _vault_decrypt

            return _vault_decrypt(_FALLBACK_SCOPE, text)
        except Exception:
            return None
    return text


def _write_secret_file(target_file: Path, secret: str) -> None:
    try:
        target_file.write_text(secret)
        try:
            target_file.chmod(0o600)
        except OSError:
            pass
    except OSError:
        pass


def _try_migrate_legacy_value(conn, raw_stored: str, decoded: str) -> None:
    """Best-effort in-place encryption of a legacy plaintext DB row.

    The decoded secret is unchanged, so signing/verification is unaffected.
    Compare-and-swap on the old value so a concurrent worker's row is never
    clobbered. Any failure is logged and ignored — auth must not break.
    """
    encoded = _encode_fallback_value(decoded)
    if encoded == raw_stored:
        return
    try:
        conn.execute(
            "UPDATE chat_system_config SET value = ? WHERE key = 'jwt_fallback_secret' AND value = ?",
            (encoded, raw_stored),
        )
        conn.commit()
        logger.info("Encrypted legacy plaintext JWT fallback secret at rest")
    except Exception:
        try:
            conn.rollback()
        except Exception:
            pass
        logger.warning("Could not encrypt legacy JWT fallback secret in DB; will retry on next boot", exc_info=True)


def sync_jwt_secret_with_db(conn, secret_file: Path | None = None) -> str:
    """Persist fallback JWT signing secret in DB across ephemeral container rebuilds.

    Only used when JWT_SECRET env var is unset; if JWT_SECRET is set, returns it
    immediately without reading or writing DB state. The DB copy is stored
    vault-encrypted whenever APP_VAULT_KEY is configured (see _FALLBACK_SCOPE);
    legacy plaintext rows are migrated in place without changing the secret.
    """
    env_secret = os.environ.get("JWT_SECRET")
    if env_secret and env_secret.strip():
        return env_secret

    target_file = secret_file or _SECRET_FILE
    row = conn.execute(
        "SELECT value FROM chat_system_config WHERE key = 'jwt_fallback_secret' LIMIT 1"
    ).fetchone()
    db_secret = (row["value"] if hasattr(row, "keys") else row[0]) if row else None
    stored_undecryptable = False
    if db_secret and str(db_secret).strip():
        raw_stored = str(db_secret).strip()
        decoded = _decode_fallback_value(raw_stored)
        if decoded:
            if not _is_encrypted_value(raw_stored):
                _try_migrate_legacy_value(conn, raw_stored, decoded)
            _write_secret_file(target_file, decoded)
            return decoded
        # Encrypted row but this process cannot decrypt it (APP_VAULT_KEY
        # missing/rotated). Never use the ciphertext as the secret; fall
        # through to the local secret file / generation below.
        stored_undecryptable = True
        logger.error(
            "Stored JWT fallback secret in DB cannot be decrypted (APP_VAULT_KEY "
            "missing or rotated); falling back to the local secret file if present."
        )

    local_secret = None
    try:
        if target_file.exists():
            stored = target_file.read_text().strip()
            if stored:
                local_secret = stored
    except OSError:
        pass

    final_secret = local_secret or secrets.token_hex(32)
    encoded = _encode_fallback_value(final_secret)
    conn.execute(
        """INSERT INTO chat_system_config (key, value) VALUES ('jwt_fallback_secret', ?)
           ON CONFLICT(key) DO NOTHING""",
        (encoded,),
    )
    conn.commit()
    if stored_undecryptable:
        # Never overwrite an undecryptable row. The ciphertext may still be
        # recoverable once the correct APP_VAULT_KEY is restored, whereas
        # replacing it would permanently invalidate every token and media
        # signature issued under the stored secret (and clobber a correctly
        # configured worker's row in multi-process boots). This process
        # keeps signing with the local/generated secret below (persisted to
        # the local secret file); restoring APP_VAULT_KEY and restarting
        # recovers the stored secret. The DO NOTHING insert above finds the
        # existing row and changes nothing.
        logger.error(
            "Preserving undecryptable JWT fallback secret row in DB untouched; "
            "restore APP_VAULT_KEY and restart to recover the stored secret."
        )
    reread = conn.execute(
        "SELECT value FROM chat_system_config WHERE key = 'jwt_fallback_secret' LIMIT 1"
    ).fetchone()
    if reread:
        reread_val = (reread["value"] if hasattr(reread, "keys") else reread[0])
        decoded_reread = _decode_fallback_value(reread_val) if reread_val else None
        if decoded_reread:
            final_secret = decoded_reread
    if final_secret != local_secret:
        _write_secret_file(target_file, final_secret)
    return final_secret


def get_jwt_secret() -> str:
    # 1. Explicit env var wins (most predictable, deploy-time controlled).
    secret = os.environ.get("JWT_SECRET")
    if secret and secret.strip():
        return secret

    # 2. Persisted secret file — stable across restarts.
    try:
        if _SECRET_FILE.exists():
            stored = _SECRET_FILE.read_text().strip()
            if stored:
                logger.warning(
                    "JWT_SECRET env var not set; using persisted secret file %s "
                    "(set JWT_SECRET in the environment for the most stable setup).",
                    _SECRET_FILE,
                )
                return stored
    except OSError:
        pass

    # 3. Generate once and persist so future restarts reuse it.
    generated = secrets.token_hex(32)
    try:
        _SECRET_FILE.write_text(generated)
        try:
            _SECRET_FILE.chmod(0o600)
        except OSError:
            pass
        logger.warning(
            "JWT_SECRET env var not set; generated and persisted a secret to %s "
            "so user sessions survive restarts (set JWT_SECRET in the environment "
            "for the most stable setup).",
            _SECRET_FILE,
        )
        return generated
    except OSError:
        # Cannot persist (read-only filesystem). Fail loudly rather than rotate
        # the secret on every restart, which would log out every user.
        raise RuntimeError(
            "JWT_SECRET environment variable is not set and a persistent "
            "secret file could not be written. Set JWT_SECRET=<a long random "
            "string> in the environment (or backend/.env) to keep user "
            "sessions stable across restarts."
        )
