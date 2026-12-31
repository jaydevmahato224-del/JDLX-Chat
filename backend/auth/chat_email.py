"""Chat mailbox comparisons. Keep the entered address for display and delivery."""

from functools import wraps


INDEX = "idx_chat_users_email_key"
LEGACY_INDEX = "idx_chat_users_email_lookup"
GUARDS = ("chat_email_guard_insert", "chat_email_guard_update")
SCHEMA_OBJECTS = (INDEX, LEGACY_INDEX, *GUARDS)
CONFLICT = "An account with this email already exists. Please sign in instead."


def clean_address(email):
    # Optional means missing, null or blank. Other JSON types must still go
    # through email validation rather than silently creating a phone-only user.
    return "" if email is None else str(email).strip().lower()


def mailbox_key(email):
    address = clean_address(email)
    local, _, domain = address.partition("@")
    if domain in ("gmail.com", "googlemail.com"):
        return local.partition("+")[0].replace(".", "") + "@gmail.com"
    return address or None


def _key_sql(column):
    # SQLite and remote libSQL both need built-ins only. Column names are
    # internal constants. Keep this equivalent to mailbox_key for valid input.
    address = f"lower(trim({column}, char(9,10,11,12,13,32)))"
    local = f"substr({address}, 1, instr({address}, '@') - 1)"
    return f"""CASE
        WHEN substr({address}, instr({address}, '@')) IN ('@gmail.com', '@googlemail.com')
        THEN replace(substr({local}, 1, instr({local} || '+', '+') - 1), '.', '') || '@gmail.com'
        ELSE nullif({address}, '')
    END"""


KEY_SQL = _key_sql("email")


def schema_ready(objects):
    return INDEX in objects or (LEGACY_INDEX in objects and all(g in objects for g in GUARDS))


def ensure_schema(cursor):
    """Install on both fresh databases and databases with pre-existing aliases."""
    cursor.execute(
        "SELECT name FROM sqlite_master WHERE type IN ('index', 'trigger') AND name IN (?,?,?,?)",
        SCHEMA_OBJECTS,
    )
    if schema_ready({row[0] for row in cursor.fetchall()}):
        return
    cursor.execute(f"""SELECT 1 FROM chat_users WHERE ({KEY_SQL}) IS NOT NULL
                       GROUP BY {KEY_SQL} HAVING COUNT(*) > 1 LIMIT 1""")
    if cursor.fetchone() is None:
        cursor.execute(f"CREATE UNIQUE INDEX IF NOT EXISTS {INDEX} ON chat_users({KEY_SQL})")
        return

    # Existing aliases belong to distinct accounts. Preserve them, including
    # their original logins. Guard new claims atomically inside the write.
    cursor.execute(f"CREATE INDEX IF NOT EXISTS {LEGACY_INDEX} ON chat_users({KEY_SQL})")
    new_key = _key_sql("NEW.email")
    for name, event, changed in (
        (GUARDS[0], "INSERT", ""),
        (GUARDS[1], "UPDATE OF email", f"AND ({new_key}) IS NOT ({_key_sql('OLD.email')})"),
    ):
        cursor.execute(f"""CREATE TRIGGER IF NOT EXISTS {name} BEFORE {event} ON chat_users
            WHEN NEW.email IS NOT NULL {changed}
             AND EXISTS (SELECT 1 FROM chat_users WHERE ({KEY_SQL}) = ({new_key}))
            BEGIN SELECT RAISE(ABORT, 'chat_email_already_claimed'); END""")


def taken(cursor, email, *, excluding=None):
    key = mailbox_key(email)
    if key is None:
        return False
    cursor.execute(
        f"SELECT 1 FROM chat_users WHERE ({KEY_SQL}) = ? AND id IS NOT ? LIMIT 1",
        (key, excluding),
    )
    return cursor.fetchone() is not None


def password_user(cursor, email):
    """A password always remains mandatory. Never guess between legacy owners."""
    email = clean_address(email)
    cursor.execute(
        f"""SELECT id, google_sub, email, phone, name, username, password_hash,
                   profile_image, gender, date_of_birth, role, is_active
              FROM chat_users WHERE ({KEY_SQL}) = ?
              ORDER BY lower(trim(email, char(9,10,11,12,13,32))) = ? DESC LIMIT 2""",
        (mailbox_key(email), email),
    )
    rows = cursor.fetchall()
    if len(rows) < 2:
        return rows[0] if rows else None
    exact = [row for row in rows if row["email"].strip().lower() == email]
    return exact[0] if len(exact) == 1 else None


def identity_conflict(exc):
    # SQLite, Hrana and native libSQL wrap constraint violations differently.
    detail = str(exc).lower()
    if "chat_email_already_claimed" in detail:
        return True
    return "unique constraint failed" in detail and any(
        field in detail for field in (INDEX, "chat_users.email", "chat_users.google_sub")
    )


def conflict_response(handler):
    """Map a concurrent mailbox claim to the same 409 as a preflight check."""
    @wraps(handler)
    def guarded(*args, **kwargs):
        try:
            return handler(*args, **kwargs)
        except Exception as exc:
            if not identity_conflict(exc):
                raise
            from utils.response_utils import error_response
            return error_response(CONFLICT, 409)

    return guarded
