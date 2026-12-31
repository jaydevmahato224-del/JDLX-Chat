"""Mailbox uniqueness on disposable Chat databases. No live OAuth or email."""
from concurrent.futures import ThreadPoolExecutor
import sqlite3
from threading import Barrier
from urllib.parse import parse_qs, urlparse

import jwt
import pytest

from auth import chat_email
import database
from jwt_config import get_jwt_secret


REGISTER = "/api/chat/auth/register"
GOOGLE = "/api/chat/auth/google/complete"
ADDRESS = "sample.inbox+news@gmail.com"
ALIAS = "sampleinbox@gmail.com"


def signup(number, email):
    return {
        "email": email, "full_name": "Example Member", "username": f"member_{number}",
        "phone": f"976500{number:04}", "password": "ExamplePassword5", "gender": "other",
    }


def google_ticket(sub, email, **extra):
    return jwt.encode({
        "type": "official_chat_google_signup", "google_sub": sub,
        "email": email, **extra,
    }, get_jwt_secret(), algorithm="HS256")


def handoff(client, sub, email):
    import chat_oauth
    with client.application.test_request_context():
        res = chat_oauth._chat_handoff(
            "https://chat.example.test", False, "", sub, email, "Example Member", ""
        )
    return parse_qs(urlparse(res.headers["Location"]).query)


def test_email_key_preserves_provider_boundaries():
    db = sqlite3.connect(":memory:")
    try:
        cases = [
            (None, None), ("  ", None),
            ("\tSample.InBox+events@GMAIL.COM\n", ALIAS),
            ("s.ample.inbox+one+two@googlemail.com", ALIAS),
            ("Example+Two@work.example", "example+two@work.example"),
            ("EX.AMPLE@work.example", "ex.ample@work.example"),
            ("me+one@gmail.com.example", "me+one@gmail.com.example"),
        ]
        for value, expected in cases:
            row = db.execute(f"SELECT {chat_email.KEY_SQL} FROM (SELECT ? AS email)", (value,)).fetchone()
            assert row[0] == chat_email.mailbox_key(value) == expected
    finally:
        db.close()


def test_normal_mobile_google_and_admin_share_the_same_guard(client, db, make_user, mint_token):
    first = client.post(REGISTER, json=signup(1, " Sample.Inbox+News@GMAIL.COM "))
    assert first.status_code == 201
    owner = first.get_json()["data"]["user"]
    assert owner["email"] == ADDRESS
    for i, email in enumerate([ADDRESS.upper(), ALIAS, "sample.inbox+more@googlemail.com"], 2):
        res = client.post(REGISTER, json=signup(i, email))
        assert res.status_code == 409 and "email" in res.get_json()["message"]
        assert owner["username"] not in res.get_data(as_text=True)
    assert client.post("/api/chat/auth/login-mobile", json=signup(5, ALIAS)).status_code == 409
    payload = signup(6, "ignored@example.test")
    payload["ticket"] = google_ticket("new-subject", ALIAS)
    assert client.post(GOOGLE, json=payload).status_code == 409
    admin = make_user(role="super_admin")
    headers = {"Authorization": f"Bearer {mint_token(admin, role='super_admin', type='admin')}"}
    assert client.post("/api/chat/admin/users", headers=headers, json=signup(7, ALIAS)).status_code == 409
    other = client.post(REGISTER, json=signup(8, "other@example.test")).get_json()["data"]["user"]
    res = client.patch(f"/api/chat/admin/users/{other['id']}", headers=headers, json={"email": ALIAS})
    assert res.status_code == 409
    assert db.execute("SELECT email FROM chat_users WHERE id=?", (other["id"],)).fetchone()[0] == other["email"]
    assert db.execute("SELECT COUNT(*) FROM chat_users WHERE role='customer'").fetchone()[0] == 2


def test_password_login_and_deletion_require_password_and_share_key(client, db):
    import chat_routes
    payload = signup(1, ADDRESS)
    assert client.post(REGISTER, json=payload).status_code == 201
    assert chat_routes._parse_chat_login_identifier(ADDRESS)["acct_key"] == "email:" + ALIAS
    login = {"identifier": ALIAS, "password": payload["password"]}
    assert client.post("/api/chat/auth/login", json=login).status_code == 200
    delete = "/api/chat/auth/delete-account"
    assert client.post(delete, json={**login, "password": "Wrong123", "confirm": "DELETE"}).status_code == 401
    assert client.post(delete, json={**login, "confirm": "DELETE"}).status_code == 200
    assert client.post(REGISTER, json=signup(2, ALIAS)).status_code == 201


def test_distinct_non_gmail_addresses_and_optional_email_still_work(client, db):
    for i, email in enumerate(("first.last@example.test", "firstlast@example.test",
                               "firstlast+two@example.test", "", None), 1):
        assert client.post(REGISTER, json=signup(i, email)).status_code == 201
    assert client.post(REGISTER, json=signup(6, " FIRST.LAST@EXAMPLE.TEST ")).status_code == 409
    assert client.post(REGISTER, json=signup(7, "+tag@gmail.com")).status_code == 400
    assert client.post(REGISTER, json=signup(8, [])).status_code == 400
    assert client.post("/api/chat/auth/login-mobile", json=signup(9, {"bad": True})).status_code == 400
    assert db.execute("SELECT COUNT(*) FROM chat_users WHERE email IS NULL").fetchone()[0] == 2


def test_simultaneous_signup_claims_commit_once(client, db, monkeypatch):
    # Both requests see the available address before either issues INSERT.
    original = chat_email.taken
    barrier = Barrier(2, timeout=12)

    def simultaneous(*args, **kwargs):
        taken = original(*args, **kwargs)
        barrier.wait()
        return taken

    monkeypatch.setattr(chat_email, "taken", simultaneous)

    def register(pair):
        with client.application.test_client() as request_client:
            res = request_client.post(REGISTER, json=signup(*pair))
            if res.status_code == 409:
                assert "email" in res.get_json()["message"]
            return res.status_code

    with ThreadPoolExecutor(max_workers=2) as pool:
        codes = list(pool.map(register, [(1, ADDRESS), (2, ALIAS)]))
    assert sorted(codes) == [201, 409]
    assert db.execute("SELECT COUNT(*) FROM chat_users WHERE role='customer'").fetchone()[0] == 1


def test_clean_upgrade_and_direct_sql_enforce_one_mailbox(db, monkeypatch):
    db.execute(f"DROP INDEX {chat_email.INDEX}")
    db.execute("INSERT INTO chat_users (name,email,is_active) VALUES ('Inactive',?,0)", (ADDRESS,))
    db.commit()
    assert not database.chat_schema_is_current()
    monkeypatch.setattr(database, "init_db", lambda: pytest.fail("Unexpected full migration"))
    database.ensure_chat_schema()
    assert database.chat_schema_is_current()
    assert chat_email.taken(db.cursor(), ALIAS)
    for sql in ("INSERT INTO chat_users (name,email) VALUES ('New',?)",
                "UPDATE chat_users SET email=? WHERE name='Other'"):
        db.execute("INSERT OR IGNORE INTO chat_users (name,username) VALUES ('Other','other_email')")
        with pytest.raises(sqlite3.IntegrityError) as err:
            db.execute(sql, (ALIAS,))
        assert chat_email.identity_conflict(err.value)
    assert not chat_email.identity_conflict(sqlite3.IntegrityError("UNIQUE constraint failed: chat_users.username"))


def test_existing_aliases_are_preserved_and_new_duplicates_blocked(client, db):
    db.execute(f"DROP INDEX {chat_email.INDEX}")
    for i, email in enumerate((ADDRESS, ALIAS), 1):
        db.execute("INSERT INTO chat_users (email, name, username) VALUES (?, 'Member', ?)", (email, f"legacy_{i}"))
    db.commit()
    database.ensure_chat_schema()
    assert database.chat_schema_is_current()
    assert chat_email.password_user(db.cursor(), ADDRESS)["username"] == "legacy_1"
    assert chat_email.password_user(db.cursor(), ALIAS)["username"] == "legacy_2"
    assert chat_email.password_user(db.cursor(), "sample.inbox@gmail.com") is None
    assert handoff(client, "unknown-subject", ALIAS) == {"error": ["google_account_conflict"]}
    assert db.execute("SELECT COUNT(*) FROM chat_users WHERE google_sub IS NOT NULL").fetchone()[0] == 0
    db.execute("UPDATE chat_users SET name='Renamed',email=email WHERE username='legacy_1'")
    db.execute("INSERT INTO chat_users (name,username) VALUES ('Third','third_member')")
    for sql in ("INSERT INTO chat_users (name,email) VALUES ('Duplicate',?)",
                "UPDATE chat_users SET email=? WHERE username='third_member'"):
        with pytest.raises(sqlite3.IntegrityError) as err:
            db.execute(sql, ("sample.inbox+tag@googlemail.com",))
        assert chat_email.identity_conflict(err.value)
    db.execute(f"DROP TRIGGER {chat_email.GUARDS[0]}")
    db.commit()
    assert not database.chat_schema_is_current()
    database.ensure_chat_schema()
    assert database.chat_schema_is_current()


def test_google_identity_conflict_cannot_issue_session_or_overwrite_owner(client, db):
    assert client.post(REGISTER, json=signup(1, ADDRESS)).status_code == 201
    assert handoff(client, "alias-subject", ALIAS) == {"error": ["google_account_conflict"]}
    assert "code" in handoff(client, "linked-subject", ADDRESS)
    assert "code" in handoff(client, "linked-subject", ALIAS)
    assert handoff(client, "different-subject", ADDRESS) == {"error": ["google_account_conflict"]}
    owner = db.execute("SELECT id,google_sub FROM chat_users WHERE email=?", (ADDRESS,)).fetchone()
    assert owner["google_sub"] == "linked-subject"
    db.execute("UPDATE chat_users SET is_active=0 WHERE id=?", (owner["id"],))
    db.commit()
    assert handoff(client, "linked-subject", ADDRESS) == {"error": ["account_locked"]}
    ticket = google_ticket("linked-subject", ADDRESS, existing_user_id=owner["id"])
    assert client.post(GOOGLE, json={**signup(2, ADDRESS), "ticket": ticket}).status_code == 403
    assert db.execute("SELECT is_active FROM chat_users WHERE id=?", (owner["id"],)).fetchone()[0] == 0


def test_google_ticket_cannot_reuse_a_linked_subject_or_claim_another_mailbox(client, db):
    ticket = google_ticket("original-subject", ADDRESS)
    first = client.post(GOOGLE, json={**signup(1, ADDRESS), "ticket": ticket})
    assert first.status_code == 201
    replay = google_ticket("original-subject", "changed@example.test")
    assert client.post(GOOGLE, json={**signup(2, None), "ticket": replay}).status_code == 409

    target = client.post(REGISTER, json=signup(3, None)).get_json()["data"]["user"]
    link = google_ticket("different-subject", ALIAS, existing_user_id=target["id"])
    assert client.post(GOOGLE, json={**signup(3, None), "ticket": link}).status_code == 409
    assert tuple(db.execute("SELECT email,google_sub FROM chat_users WHERE id=?",
                            (target["id"],)).fetchone()) == (None, None)
    assert db.execute("SELECT COUNT(*) FROM chat_users WHERE role='customer'").fetchone()[0] == 2


def test_unlinked_google_email_cannot_switch_owner_during_handoff(client, db, monkeypatch):
    import chat_oauth
    assert client.post(REGISTER, json=signup(1, ALIAS)).status_code == 201

    class RacingCursor(sqlite3.Cursor):
        def execute(self, sql, parameters=()):
            if sql.strip().startswith("UPDATE chat_users SET google_sub"):
                # Another callback wins after the lookup and before the write.
                db.execute("UPDATE chat_users SET google_sub='earlier-link' WHERE email=?", (ALIAS,))
                db.commit()
            return super().execute(sql, parameters)

    class RacingConnection(sqlite3.Connection):
        def cursor(self):
            return super().cursor(factory=RacingCursor)

    conn = sqlite3.connect(database.DATABASE_PATH, factory=RacingConnection)
    conn.row_factory = sqlite3.Row
    monkeypatch.setattr(chat_oauth, "get_db", lambda: conn)
    assert handoff(client, "later-link", ALIAS) == {"error": ["google_account_conflict"]}
    assert db.execute("SELECT google_sub FROM chat_users WHERE email=?", (ALIAS,)).fetchone()[0] == "earlier-link"


@pytest.mark.parametrize("legacy", [False, True])
def test_libsql_mailbox_guards_and_conflict_mapping(legacy):
    import libsql_experimental

    conn = libsql_experimental.connect(":memory:")
    try:
        c = database.LibsqlCursorWrapper(conn.cursor(), row_factory=database.LibsqlRow)
        c.execute("CREATE TABLE chat_users (id INTEGER PRIMARY KEY, email TEXT UNIQUE)")
        c.execute("INSERT INTO chat_users(email) VALUES (?)", (ADDRESS,))
        if legacy:
            c.execute("INSERT INTO chat_users(email) VALUES (?)", (ALIAS,))
        conn.commit()
        chat_email.ensure_schema(c)
        conn.commit()
        assert chat_email.taken(c, "sampleinbox@googlemail.com")
        with pytest.raises((ValueError, sqlite3.IntegrityError)) as err:
            c.execute("INSERT INTO chat_users(email) VALUES ('sampleinbox+extra@gmail.com')")
        assert chat_email.identity_conflict(err.value)
    finally:
        conn.close()
