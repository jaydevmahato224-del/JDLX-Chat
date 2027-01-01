"""Super-admin database browse filtering and multi-format custom export tests."""

import io
import json
import zipfile

import pytest


def _hdr(make_user, mint_token, role="super_admin"):
    uid = make_user(role=role)
    return {"Authorization": f"Bearer {mint_token(uid, role=role)}"}


def _seed_users(db):
    db.execute("DELETE FROM chat_users")
    db.executemany(
        "INSERT INTO chat_users (email, name, username, password_hash) VALUES (?, ?, ?, ?)",
        [
            ("aarav@example.com", "Aarav Sharma", "aarav_s", "pbkdf2:SECRET_HASH_1"),
            ("diya@example.com", "Diya Patel", "diya_p", "pbkdf2:SECRET_HASH_2"),
            ("rohan@example.com", "=HYPERLINK(\"evil\")", "rohan_k", "pbkdf2:SECRET_HASH_3"),
            ("", "No Email User", "no_mail", "pbkdf2:SECRET_HASH_4"),
        ],
    )
    db.commit()


def test_db_export_role_guards_and_validation(client, db, make_user, mint_token):
    _seed_users(db)
    for role in ("admin", "manager", "support_admin", "team_admin"):
        r = client.post(
            "/api/chat/admin/db/export",
            headers=_hdr(make_user, mint_token, role=role),
            json={"table": "chat_users", "format": "csv", "columns": ["username"]},
        )
        assert r.status_code == 403

    sh = _hdr(make_user, mint_token, role="super_admin")
    assert client.post("/api/chat/admin/db/export", headers=sh, json={"table": "nope_table", "format": "csv"}).status_code == 404
    assert client.post("/api/chat/admin/db/export", headers=sh, json={"table": "chat_users", "format": "exe"}).status_code == 400
    assert client.post("/api/chat/admin/db/export", headers=sh, json={"table": "chat_users", "format": "csv", "columns": ["id; DROP TABLE chat_users"]}).status_code == 400


def test_db_browse_filter_sort_and_no_secret_oracle(client, db, make_user, mint_token):
    _seed_users(db)
    sh = _hdr(make_user, mint_token)

    res = client.get("/api/chat/admin/db/table/chat_users?q=diya&search_col=username&sort_col=username&sort_dir=asc", headers=sh)
    assert res.status_code == 200
    data = res.get_json()["data"]
    assert data["total"] == 1
    assert data["total_all"] == 4
    assert data["rows"][0]["username"] == "diya_p"
    assert data["rows"][0]["password_hash"] == "[REDACTED]"
    assert "password_hash" in data["sensitive_columns"]
    assert "password_hash" not in data["searchable_columns"]

    # Searching a secret substring returns 0 matches (never acts as a blind oracle).
    oracle = client.get("/api/chat/admin/db/table/chat_users?q=SECRET_HASH_1", headers=sh)
    assert oracle.status_code == 200
    assert oracle.get_json()["data"]["total"] == 0


def test_db_export_custom_columns_all_formats_and_secret_masking(client, db, make_user, mint_token):
    _seed_users(db)
    sh = _hdr(make_user, mint_token)

    # 1. Only Username (TXT, no header)
    r_txt = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "txt", "columns": ["username"], "include_header": False, "sort_col": "username", "sort_dir": "asc"},
    )
    assert r_txt.status_code == 200
    assert r_txt.data.decode("utf-8").splitlines() == ["aarav_s", "diya_p", "no_mail", "rohan_k"]
    assert r_txt.headers["X-Export-Row-Count"] == "4"

    # 2. Name + Username + Email (CSV) — formula neutralized
    r_csv = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "csv", "columns": ["name", "username", "email"], "sort_col": "username", "sort_dir": "asc"},
    )
    assert r_csv.status_code == 200
    csv_text = r_csv.data.decode("utf-8-sig")
    assert csv_text.splitlines()[0] == "name,username,email"
    assert "'=HYPERLINK" in csv_text
    assert "aarav@example.com" in csv_text

    # 3. Only Email with strip_empty skips blank email
    r_email = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "json", "columns": ["email"], "strip_empty": True},
    )
    assert r_email.status_code == 200
    j = json.loads(r_email.data.decode("utf-8"))
    assert j["row_count"] == 3
    assert all(row["email"] for row in j["rows"])

    # 4. Native XLSX zip structure valid
    r_xlsx = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "xlsx", "columns": ["name", "username", "email"]},
    )
    assert r_xlsx.status_code == 200
    with zipfile.ZipFile(io.BytesIO(r_xlsx.data), "r") as zf:
        assert "xl/worksheets/sheet1.xml" in zf.namelist()
        sheet_xml = zf.read("xl/worksheets/sheet1.xml").decode("utf-8")
        assert "aarav@example.com" in sheet_xml

    # 5. PDF valid header and contains no raw secret hash even when password_hash requested
    r_pdf = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={
            "table": "chat_users",
            "format": "pdf",
            "columns": ["name", "username", "email", "password_hash"],
            "title": "JDLX Users Report",
        },
    )
    assert r_pdf.status_code == 200
    assert r_pdf.data.startswith(b"%PDF-")
    assert b"SECRET_HASH_1" not in r_pdf.data

    # 6. JSON full export masks password_hash to [REDACTED]
    r_json = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "json", "columns": ["username", "password_hash"]},
    )
    assert r_json.status_code == 200
    assert "SECRET_HASH_" not in r_json.data.decode("utf-8")
    assert all(row["password_hash"] == "[REDACTED]" for row in json.loads(r_json.data.decode("utf-8"))["rows"])

    # 7. TSV and SQL work and mask secrets
    r_tsv = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "tsv", "columns": ["name", "username"]},
    )
    assert r_tsv.status_code == 200
    assert "name\tusername" in r_tsv.data.decode("utf-8-sig")

    r_sql = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_users", "format": "sql", "columns": ["username", "password_hash"]},
    )
    assert r_sql.status_code == 200
    sql_text = r_sql.data.decode("utf-8")
    assert 'INSERT INTO "chat_users"' in sql_text
    assert "[REDACTED]" in sql_text
    assert "SECRET_HASH_" not in sql_text

    # 8. KV table exporting ONLY `value` still masks secret keys!
    db.execute(
        "INSERT OR REPLACE INTO chat_system_config (key, value) VALUES ('jwt_fallback_secret', 'KV_SUPER_SECRET'), ('probe_visible_key', 'ok_val')"
    )
    db.commit()
    r_kv = client.post(
        "/api/chat/admin/db/export",
        headers=sh,
        json={"table": "chat_system_config", "format": "json", "columns": ["value"]},
    )
    assert r_kv.status_code == 200
    kv_text = r_kv.data.decode("utf-8")
    assert "KV_SUPER_SECRET" not in kv_text
    assert "[REDACTED]" in kv_text
    assert "ok_val" in kv_text
