"""The per-file Vibe import cap defaults to 50 MiB everywhere it matters."""

from __future__ import annotations

import sqlite3

from vibe import config, migrations


def _setting(conn, key="max_import_mb"):
    row = conn.execute("SELECT value FROM vibe_settings WHERE key = ?", (key,)).fetchone()
    return row[0] if row else None


def test_default_max_import_bytes_is_50_mib():
    assert config.DEFAULT_MAX_IMPORT_BYTES == 50 * 1024 * 1024


def test_fresh_db_seeds_50mb_max_import():
    conn = sqlite3.connect(":memory:")
    try:
        migrations.apply_migrations(conn)
        assert _setting(conn) == "50"
    finally:
        conn.close()


def test_migration_bumps_old_default_but_preserves_admin_value():
    conn = sqlite3.connect(":memory:")
    try:
        migrations.apply_migrations(conn)

        # An existing deployment still holding the old 25 MB default is
        # bumped to 50 MB by migration 5.
        conn.execute("UPDATE vibe_settings SET value = '25' WHERE key = 'max_import_mb'")
        conn.execute("DELETE FROM vibe_schema_migrations WHERE version = 5")
        conn.commit()
        migrations.apply_migrations(conn)
        assert _setting(conn) == "50"

        # A value an admin deliberately chose is never overwritten.
        conn.execute("UPDATE vibe_settings SET value = '30' WHERE key = 'max_import_mb'")
        conn.execute("DELETE FROM vibe_schema_migrations WHERE version = 5")
        conn.commit()
        migrations.apply_migrations(conn)
        assert _setting(conn) == "30"
    finally:
        conn.close()
