"""Tests for H4 bounded SQL IN parameter lists in account deletion and statuses."""

import chat_innovation_routes as cir
import chat_routes


def _make_user(client, username, phone):
    res = client.post(
        "/api/chat/auth/register",
        json={
            "full_name": username,
            "username": username,
            "phone": phone,
            "email": f"{username}@example.com",
            "password": "StrongPass123",
        },
    )
    assert res.status_code == 201, res.get_json()
    data = res.get_json()["data"]
    return {"Authorization": f"Bearer {data['chat_token']}"}, int(data["user"]["id"])


def test_delete_chat_account_data_uses_subqueries_for_many_messages(client, db):
    _hdr_a, uid_a = _make_user(client, "h4_del_a", "9877400001")
    _hdr_b, uid_b = _make_user(client, "h4_del_b", "9877400002")

    cur = db.execute(
        """INSERT INTO official_chat_rooms (room_key, title, room_type, status, user_id, user_two_id)
           VALUES ('h4-group', 'H4 Group', 'group', 'active', ?, NULL)""",
        (uid_a,),
    )
    room_id = int(cur.lastrowid)
    db.executemany(
        "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, ?)",
        [(room_id, uid_a, "admin"), (room_id, uid_b, "member")],
    )
    db.executemany(
        "INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message, message_type) VALUES (?, ?, 'user', 'A', ?, 'text')",
        [(room_id, uid_a, f"m{i}") for i in range(1200)],
    )
    first_mid = int(
        db.execute("SELECT id FROM official_chat_messages WHERE user_id = ? LIMIT 1", (uid_a,)).fetchone()[0]
    )
    db.execute("INSERT INTO chat_message_hides (message_id, user_id) VALUES (?, ?)", (first_mid, uid_b))
    db.execute("INSERT INTO chat_message_reactions (message_id, user_id, emoji) VALUES (?, ?, '👍')", (first_mid, uid_b))
    db.commit()

    chat_routes.delete_chat_account_data(db.cursor(), uid_a)
    db.commit()

    assert db.execute("SELECT COUNT(*) FROM official_chat_messages WHERE user_id = ?", (uid_a,)).fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM chat_message_hides WHERE message_id = ?", (first_mid,)).fetchone()[0] == 0
    assert db.execute("SELECT COUNT(*) FROM chat_message_reactions WHERE message_id = ?", (first_mid,)).fetchone()[0] == 0


def test_list_statuses_chunks_friend_ids_in_batches_of_400(client, db, monkeypatch):
    headers, uid = _make_user(client, "h4_status", "9877400003")
    db.execute("INSERT OR REPLACE INTO chat_feature_flags (flag_key, enabled) VALUES ('status_stories', 1)")
    db.commit()

    huge_friend_set = set(range(100_000, 101_050))  # 1,050 friend IDs -> 3 chunks (400 + 400 + 250)
    monkeypatch.setattr(cir, "_accepted_friend_ids", lambda _c, _uid: set(huge_friend_set))

    chunk_sizes = []
    real_get_db = cir.get_db

    class SpyCursor:
        def __init__(self, real_cur):
            self._real = real_cur

        def execute(self, sql, params=()):
            if "FROM chat_statuses s" in sql and "s.user_id IN (" in sql:
                # params = (my_id, *friend_chunk, now_str)
                chunk_sizes.append(len(params) - 2)
                assert len(params) - 2 <= 400
            return self._real.execute(sql, params)

        def __getattr__(self, name):
            return getattr(self._real, name)

    class SpyConn:
        def __init__(self, real_conn):
            self._real = real_conn

        def cursor(self):
            return SpyCursor(self._real.cursor())

        def __getattr__(self, name):
            return getattr(self._real, name)

    monkeypatch.setattr(cir, "get_db", lambda: SpyConn(real_get_db()))
    res = client.get("/api/chat/statuses", headers=headers)
    assert res.status_code == 200, res.get_json()
    assert chunk_sizes == [400, 400, 250]
