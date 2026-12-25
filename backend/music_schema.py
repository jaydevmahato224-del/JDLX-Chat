"""Additive Chat migration. Audio, licences and analytics stay in Vibe."""

FLAGS = ("music_share", "music_profile", "music_mood", "music_listen", "music_status",
         "music_chat_listen", "music_lyrics", "music_youtube")
TABLES = ("chat_music_profiles", "chat_music_sessions", "chat_music_members")
INDEXES = ("idx_music_member_user", "idx_music_session_expiry", "idx_music_invites",
           "idx_music_direct_active")


def migrate_music(cursor):
    for table in ("chat_user_moods", "chat_statuses"):
        cursor.execute(f"PRAGMA table_info({table})")
        if not any(row[1] == "music_track_id" for row in cursor.fetchall()):
            cursor.execute(f"ALTER TABLE {table} ADD COLUMN music_track_id TEXT")

    cursor.execute("""CREATE TABLE IF NOT EXISTS chat_music_profiles (
        user_id INTEGER PRIMARY KEY REFERENCES chat_users(id) ON DELETE CASCADE,
        track_id TEXT, hide_statuses INTEGER NOT NULL DEFAULT 0)""")
    # A bounded ordered array (<=30 opaque catalogue IDs) keeps changes to the
    # timeline and queue atomic under the same compare-and-swap revision.
    cursor.execute("""CREATE TABLE IF NOT EXISTS chat_music_sessions (
        id TEXT PRIMARY KEY, host_id INTEGER NOT NULL REFERENCES chat_users(id) ON DELETE CASCADE,
        track_id TEXT NOT NULL, playing INTEGER NOT NULL DEFAULT 0,
        position_ms INTEGER NOT NULL DEFAULT 0, anchor_ms INTEGER NOT NULL,
        revision INTEGER NOT NULL DEFAULT 1, queue_version INTEGER NOT NULL DEFAULT 0,
        queue_json TEXT NOT NULL DEFAULT '[]', expires_ms INTEGER NOT NULL,
        ended INTEGER NOT NULL DEFAULT 0)""")
    cursor.execute("""CREATE TABLE IF NOT EXISTS chat_music_members (
        session_id TEXT NOT NULL REFERENCES chat_music_sessions(id) ON DELETE CASCADE,
        user_id INTEGER NOT NULL REFERENCES chat_users(id) ON DELETE CASCADE,
        invited_by INTEGER REFERENCES chat_users(id) ON DELETE CASCADE,
        room_id INTEGER REFERENCES official_chat_rooms(id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK(state IN ('invited','joined','left','declined')),
        seen_ms INTEGER NOT NULL, invited_ms INTEGER NOT NULL,
        PRIMARY KEY(session_id,user_id))""")
    cursor.execute("PRAGMA table_info(chat_music_sessions)")
    columns = {row[1] for row in cursor.fetchall()}
    if "direct_room_id" not in columns:
        cursor.execute("ALTER TABLE chat_music_sessions ADD COLUMN direct_room_id INTEGER REFERENCES official_chat_rooms(id) ON DELETE CASCADE")
    if "together_json" not in columns:
        cursor.execute("ALTER TABLE chat_music_sessions ADD COLUMN together_json TEXT")
    cursor.execute("""CREATE UNIQUE INDEX IF NOT EXISTS idx_music_direct_active
        ON chat_music_sessions(direct_room_id) WHERE ended=0 AND direct_room_id IS NOT NULL""")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_music_member_user ON chat_music_members(user_id,state)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_music_invites ON chat_music_members(invited_by,invited_ms)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_music_session_expiry ON chat_music_sessions(expires_ms)")
    cursor.executemany(
        "INSERT OR IGNORE INTO chat_feature_flags(flag_key,enabled,rollout_stage) VALUES (?,0,'pilot')",
        [(key,) for key in FLAGS],
    )
