"""Safe, non-destructive, idempotent schema migrations for JDLX Vibe.

Run explicitly:
    python -m vibe.migrations
    python -m vibe.migrations --check

Never runs DROP TABLE, DELETE, or touches the JDLX Chat database.
"""

from __future__ import annotations

import argparse
import datetime
import json
import logging
import os
import sys
import threading

from vibe.config import VibeConfigError
from vibe.db import check_vibe_db_connectivity, open_vibe_connection

logger = logging.getLogger("jdlx_vibe.migrations")

_SCHEMA_LOCK = threading.Lock()
_SCHEMA_READY_FOR_KEY: str | None = None


def _utc_now_iso() -> str:
    return datetime.datetime.now(datetime.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


# Each migration is append-only, non-destructive, and idempotent (IF NOT EXISTS).
MIGRATIONS: list[tuple[int, str, tuple[str, ...]]] = [
    (
        1,
        "initial_vibe_catalogue_and_licensing",
        (
            """
            CREATE TABLE IF NOT EXISTS vibe_schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_tracks (
                id TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                artist_name TEXT,
                album_title TEXT,
                genre TEXT,
                mood TEXT,
                language TEXT,
                region_tag TEXT,
                duration_ms INTEGER CHECK (duration_ms IS NULL OR duration_ms >= 0),
                audio_object_key TEXT UNIQUE,
                audio_mime_type TEXT,
                audio_size_bytes INTEGER CHECK (audio_size_bytes IS NULL OR audio_size_bytes >= 0),
                audio_sha256 TEXT,
                audio_etag TEXT,
                cover_url TEXT,
                source_provider TEXT NOT NULL DEFAULT 'manual',
                source_track_id TEXT,
                source_url TEXT,
                source_landing_url TEXT,
                status TEXT NOT NULL DEFAULT 'pending_review'
                    CHECK (status IN ('pending_review', 'approved', 'published', 'rejected', 'archived')),
                is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
                submitted_by_admin_id INTEGER,
                approved_by_admin_id INTEGER,
                approved_at TEXT,
                published_at TEXT,
                rejection_reason TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """,
            """
            CREATE UNIQUE INDEX IF NOT EXISTS idx_vibe_tracks_provider_source
                ON vibe_tracks(source_provider, source_track_id)
                WHERE source_track_id IS NOT NULL
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_tracks_published
                ON vibe_tracks(status, is_active, published_at DESC)
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_tracks_region_mood
                ON vibe_tracks(region_tag, mood, status)
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_track_licenses (
                id TEXT PRIMARY KEY,
                track_id TEXT NOT NULL REFERENCES vibe_tracks(id) ON DELETE RESTRICT,
                license_code TEXT NOT NULL,
                license_version TEXT,
                license_url TEXT NOT NULL,
                license_status TEXT NOT NULL DEFAULT 'unverified'
                    CHECK (license_status IN ('unverified', 'verified', 'revoked', 'rejected')),
                source_provider TEXT NOT NULL,
                source_name TEXT,
                source_landing_url TEXT NOT NULL,
                source_audio_url_host TEXT,
                creator_name TEXT,
                creator_url TEXT,
                attribution_text TEXT,
                verified_by_admin_id INTEGER,
                verified_at TEXT,
                verification_notes TEXT,
                raw_metadata_json TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_licenses_track
                ON vibe_track_licenses(track_id, license_status)
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_import_jobs (
                id TEXT PRIMARY KEY,
                provider TEXT NOT NULL,
                provider_track_id TEXT NOT NULL,
                track_id TEXT REFERENCES vibe_tracks(id) ON DELETE SET NULL,
                requested_by_admin_id INTEGER,
                state TEXT NOT NULL
                    CHECK (state IN ('pending', 'verifying', 'importing', 'awaiting_approval', 'failed', 'rejected')),
                bytes_downloaded INTEGER NOT NULL DEFAULT 0 CHECK (bytes_downloaded >= 0),
                error_message TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_import_jobs_provider_track
                ON vibe_import_jobs(provider, provider_track_id, created_at DESC)
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_openverse_cache (
                cache_key TEXT PRIMARY KEY,
                query_json TEXT NOT NULL,
                response_json TEXT NOT NULL,
                fetched_at INTEGER NOT NULL,
                expires_at INTEGER NOT NULL
            )
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_openverse_cache_expires
                ON vibe_openverse_cache(expires_at)
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_admin_audit_logs (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                admin_id INTEGER NOT NULL,
                action_type TEXT NOT NULL,
                target_entity TEXT NOT NULL,
                target_id TEXT,
                description TEXT,
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_audit_created
                ON vibe_admin_audit_logs(created_at DESC)
            """,
            """
            CREATE TABLE IF NOT EXISTS vibe_stream_events (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                track_id TEXT REFERENCES vibe_tracks(id) ON DELETE SET NULL,
                day_utc TEXT NOT NULL,
                event_type TEXT NOT NULL,
                estimated_bytes INTEGER NOT NULL DEFAULT 0 CHECK (estimated_bytes >= 0),
                created_at TEXT NOT NULL
            )
            """,
            """
            CREATE INDEX IF NOT EXISTS idx_vibe_stream_events_day
                ON vibe_stream_events(day_utc, event_type)
            """,
        ),
    ),
]


INITIAL_CATEGORIES = (
    ("indian-chill", "Indian Chill", "indian-chill", "indian_independent", "Laid-back Indian independent and chill vibes", 1),
    ("desi-instrumental", "Desi Instrumental", "desi-instrumental", "instrumental", "Flute, sitar, tanpura, tabla and acoustic Indian pieces", 2),
    ("indian-indie", "Indian Indie", "indian-indie", "indian_independent", "Original independent Indian music", 3),
    ("regional-folk", "Regional Folk", "regional-folk", "indian_folk", "Traditional and folk recordings", 4),
    ("lofi", "Lo-Fi", "lofi", "lofi", "Calm lo-fi beats and mellow instrumentals", 5),
    ("relaxing", "Relaxing", "relaxing", "relaxing", "Ambient, meditation and soothing soundscapes", 6),
    ("electronic", "Electronic", "electronic", "electronic", "Open-licensed electronic and synth instrumentals", 7),
    ("classical", "Classical", "classical", "classical", "Classical piano, strings and acoustic compositions", 8),
)

DEFAULT_VIBE_SETTINGS = (
    ("vibe_enabled", "true"),
    ("imports_enabled", "true"),
    ("catalogue_visibility", "authenticated"),
    ("maintenance_mode", "false"),
    ("maintenance_message", ""),
    ("stream_rate_per_min", "20"),
    ("stream_rate_per_hour", "120"),
    ("daily_egress_cap_mb", "900"),
    ("max_import_mb", "50"),
)


def _column_exists(conn, table: str, column: str) -> bool:
    rows = conn.execute(f"PRAGMA table_info({table})").fetchall()
    return any(str(r[1]).lower() == column.lower() for r in rows)


def _apply_v2_admin_extensions(conn, now: str) -> None:
    """Idempotent non-destructive migration 2 for Vibe Admin Panel."""
    stmts = (
        """
        CREATE TABLE IF NOT EXISTS vibe_categories (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            slug TEXT NOT NULL UNIQUE,
            region_tag TEXT,
            description TEXT,
            sort_order INTEGER NOT NULL DEFAULT 0,
            is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
            is_featured INTEGER NOT NULL DEFAULT 0 CHECK (is_featured IN (0, 1)),
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        )
        """,
        """
        CREATE INDEX IF NOT EXISTS idx_vibe_categories_order
            ON vibe_categories(is_enabled, sort_order ASC)
        """,
        """
        CREATE TABLE IF NOT EXISTS vibe_settings (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL,
            updated_by_admin_id INTEGER,
            updated_at TEXT NOT NULL
        )
        """,
    )
    for stmt in stmts:
        conn.execute(stmt.strip())

    # Safely add optional columns to existing tables without destructive rebuilds.
    track_cols = (
        ("is_featured", "INTEGER NOT NULL DEFAULT 0"),
        ("rights_holder", "TEXT"),
        ("composition_verified", "INTEGER NOT NULL DEFAULT 0"),
        ("recording_verified", "INTEGER NOT NULL DEFAULT 0"),
        ("category_slug", "TEXT"),
    )
    for col_name, col_def in track_cols:
        if not _column_exists(conn, "vibe_tracks", col_name):
            conn.execute(f"ALTER TABLE vibe_tracks ADD COLUMN {col_name} {col_def}")

    if not _column_exists(conn, "vibe_track_licenses", "composition_verified"):
        conn.execute("ALTER TABLE vibe_track_licenses ADD COLUMN composition_verified INTEGER NOT NULL DEFAULT 0")
    if not _column_exists(conn, "vibe_track_licenses", "recording_verified"):
        conn.execute("ALTER TABLE vibe_track_licenses ADD COLUMN recording_verified INTEGER NOT NULL DEFAULT 0")
    if not _column_exists(conn, "vibe_track_licenses", "rights_holder"):
        conn.execute("ALTER TABLE vibe_track_licenses ADD COLUMN rights_holder TEXT")
    if not _column_exists(conn, "vibe_admin_audit_logs", "status"):
        conn.execute("ALTER TABLE vibe_admin_audit_logs ADD COLUMN status TEXT NOT NULL DEFAULT 'ok'")

    for cid, name, slug, region_tag, desc, sort_order in INITIAL_CATEGORIES:
        conn.execute(
            """
            INSERT OR IGNORE INTO vibe_categories
                (id, name, slug, region_tag, description, sort_order, is_enabled, is_featured, created_at, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
            """,
            (cid, name, slug, region_tag, desc, sort_order, now, now),
        )

    for key, value in DEFAULT_VIBE_SETTINGS:
        conn.execute(
            """
            INSERT OR IGNORE INTO vibe_settings (key, value, updated_by_admin_id, updated_at)
            VALUES (?, ?, NULL, ?)
            """,
            (key, value, now),
        )


def apply_migrations(conn=None) -> list[str]:
    """Apply any unapplied non-destructive Vibe schema migrations."""
    owns_conn = conn is None
    if owns_conn:
        conn = open_vibe_connection()
    applied_names: list[str] = []
    try:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS vibe_schema_migrations (
                version INTEGER PRIMARY KEY,
                name TEXT NOT NULL,
                applied_at TEXT NOT NULL
            )
            """
        )
        rows = conn.execute("SELECT version FROM vibe_schema_migrations").fetchall()
        done = {int(r[0]) for r in rows}
        now = _utc_now_iso()
        for version, name, statements in MIGRATIONS:
            if version in done:
                continue
            for stmt in statements:
                conn.execute(stmt.strip())
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (version, name, now),
            )
            conn.commit()
            applied_names.append(f"{version}:{name}")
            logger.info("Applied JDLX Vibe migration %d (%s)", version, name)

        if 2 not in done:
            _apply_v2_admin_extensions(conn, now)
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version, name, applied_at) VALUES (?, ?, ?)",
                (2, "vibe_admin_categories_settings_and_dual_rights", now),
            )
            conn.commit()
            applied_names.append("2:vibe_admin_categories_settings_and_dual_rights")
            logger.info("Applied JDLX Vibe migration 2 (vibe_admin_categories_settings_and_dual_rights)")
        if 3 not in done:
            # Existing verification permits catalogue streaming only. New uses
            # require an explicit grant, even on a previously verified track.
            if not _column_exists(conn, "vibe_track_licenses", "usage_mask"):
                conn.execute("ALTER TABLE vibe_track_licenses ADD COLUMN usage_mask INTEGER NOT NULL DEFAULT 1")
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version,name,applied_at) VALUES (3,?,?)",
                ("vibe_usage_permissions", now),
            )
            conn.commit()
            applied_names.append("3:vibe_usage_permissions")
        if 4 not in done:
            conn.execute("""CREATE TABLE IF NOT EXISTS vibe_track_lyrics (
                track_id TEXT PRIMARY KEY REFERENCES vibe_tracks(id) ON DELETE CASCADE,
                recording_key TEXT NOT NULL, version TEXT NOT NULL, cues_json TEXT NOT NULL
            )""")
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version,name,applied_at) VALUES (4,?,?)",
                ("vibe_timed_lyrics", now),
            )
            conn.commit()
            applied_names.append("4:vibe_timed_lyrics")
        if 5 not in done:
            # Raise the default per-file import cap from 25 MB to 50 MB.
            # Only rows still holding the old default are bumped; a value an
            # admin deliberately set in Vibe Settings is preserved.
            conn.execute(
                "UPDATE vibe_settings SET value = '50', updated_at = ? WHERE key = 'max_import_mb' AND value = '25'",
                (now,),
            )
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version,name,applied_at) VALUES (5,?,?)",
                ("vibe_max_import_50mb_default", now),
            )
            conn.commit()
            applied_names.append("5:vibe_max_import_50mb_default")
        if 6 not in done:
            # Additive search metadata columns (populated from YouTube Data API
            # snippet or admin forms). Never exposed uncurated in card lists.
            if not _column_exists(conn, "vibe_tracks", "description"):
                conn.execute("ALTER TABLE vibe_tracks ADD COLUMN description TEXT")
            if not _column_exists(conn, "vibe_tracks", "search_tags"):
                conn.execute("ALTER TABLE vibe_tracks ADD COLUMN search_tags TEXT")
            conn.execute(
                "INSERT OR IGNORE INTO vibe_schema_migrations (version,name,applied_at) VALUES (6,?,?)",
                ("vibe_search_metadata", now),
            )
            conn.commit()
            applied_names.append("6:vibe_search_metadata")
        return applied_names
    finally:
        if owns_conn:
            conn.close()


def ensure_vibe_schema_once() -> None:
    """Lazy, thread-safe schema ensure called only when Vibe routes hit Vibe DB."""
    global _SCHEMA_READY_FOR_KEY
    from vibe.config import get_vibe_db_config

    cfg = get_vibe_db_config()
    if not cfg.is_configured:
        raise VibeConfigError("JDLX Vibe database is not configured.")
    key = cfg.turso_url if cfg.uses_turso else f"sqlite:{cfg.sqlite_path}"
    if _SCHEMA_READY_FOR_KEY == key:
        return
    with _SCHEMA_LOCK:
        if _SCHEMA_READY_FOR_KEY == key:
            return
        apply_migrations()
        _SCHEMA_READY_FOR_KEY = key


def reset_schema_ready_cache() -> None:
    """Test helper so isolated test DBs re-verify schema cleanly."""
    global _SCHEMA_READY_FOR_KEY
    with _SCHEMA_LOCK:
        _SCHEMA_READY_FOR_KEY = None


def _load_cli_dotenv() -> None:
    """Load backend/.env for standalone CLI runs without overriding shell env."""
    if os.environ.get("RENDER", "").lower() == "true":
        return
    if "pytest" in sys.modules or os.environ.get("PYTEST_CURRENT_TEST"):
        return
    try:
        from dotenv import load_dotenv

        env_path = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), ".env")
        load_dotenv(env_path, override=False)
    except Exception:
        pass


def main(argv: list[str] | None = None) -> int:
    _load_cli_dotenv()
    parser = argparse.ArgumentParser(description="JDLX Vibe isolated database migrations")
    parser.add_argument("--check", action="store_true", help="Only verify connectivity without applying DDL")
    args = parser.parse_args(argv)

    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    if args.check:
        status = check_vibe_db_connectivity()
        print(json.dumps(status, indent=2))
        return 0 if status.get("reachable") else 1

    try:
        applied = apply_migrations()
    except VibeConfigError as exc:
        print(json.dumps({"ok": False, "error": str(exc)}, indent=2))
        return 1
    print(json.dumps({"ok": True, "applied": applied}, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
