"""Boot-time schema migration for the standalone chat service.

``Dockerfile.chat`` / ``Procfile.chat`` run this before gunicorn so the schema
is applied exactly once per boot. ``database.init_db()`` is idempotent, but
running it from every gunicorn worker would race on the same tables, and
booting straight into gunicorn (no init) leaves a fresh database without any
tables. Any failure here must stop the boot so a broken migration is visible
in the deploy logs instead of surfacing as 500s at runtime.
"""

import logging
import os
import sys

logging.basicConfig(
    level=(os.environ.get("LOG_LEVEL") or "INFO").upper(),
    format="%(asctime)s %(levelname)s %(name)s: %(message)s",
)
logger = logging.getLogger("migrations_boot")


def main() -> int:
    # One-shot CLI boot check: never spawn background pool-warmer threads that
    # open extra Turso connections only to exit seconds later.
    os.environ.setdefault("DB_POOL_WARM_MIN", "0")
    from database import ENV_BOOT_FILE, USE_TURSO, _open_connection, chat_schema_is_current, init_db
    from jwt_config import sync_jwt_secret_with_db
    from utils import env_vault

    if chat_schema_is_current():
        logger.info("chat schema is up to date (fast probe)")
    else:
        init_db()
        logger.info("chat schema initialized/updated")

    # Runs once before Gunicorn, including when the schema was already current.
    # Restore the encrypted boot cache after a redeploy so import-time settings
    # are available before the workers create their DB clients and JWT config.
    conn = _open_connection()
    try:
        try:
            migrated = env_vault.migrate_overrides(conn)
            values = env_vault.read_values(conn)
            if values or os.path.exists(ENV_BOOT_FILE):
                env_vault.write_boot_file(ENV_BOOT_FILE, values)
            if migrated:
                logger.info("Encrypted %d existing panel override rows", migrated)
        except env_vault.VaultError as exc:
            logger.error(
                "Skipping panel override boot sync (%s); workers will boot with host environment until APP_VAULT_KEY and stored overrides match.",
                exc,
            )
    finally:
        conn.close()

    if USE_TURSO and not (os.environ.get("JWT_SECRET") or "").strip():
        conn = _open_connection()
        try:
            sync_jwt_secret_with_db(conn)
            logger.info("verified persisted JWT fallback secret in database")
        finally:
            conn.close()
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception:
        logger.exception("migrations_boot failed")
        sys.exit(1)
