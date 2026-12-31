"""Account deletion: in-app (authenticated) and public website flows."""


def _register(client, name, username, phone, password='DeletePass123'):
    res = client.post('/api/chat/auth/register', json={
        'full_name': name,
        'username': username,
        'phone': phone,
        'password': password,
    })
    assert res.status_code == 201, res.get_json()
    return res.get_json()['data']


def test_authenticated_account_deletion_removes_all_data(client, db):
    alice = _register(client, 'Delete Alice', 'delete_alice', '9865000201')
    bob = _register(client, 'Delete Bob', 'delete_bob', '9865000202')
    alice_id = alice['user']['id']
    bob_id = bob['user']['id']
    auth_a = {'Authorization': f"Bearer {alice['chat_token']}"}

    room = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, title, room_type, username, user_two_id)
           VALUES (?, ?, 'Direct', 'direct', ?, ?)""",
        (alice_id, 'delete-test-room', 'delete_alice', bob_id),
    )
    room_id = room.lastrowid
    db.execute(
        """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message)
           VALUES (?, ?, 'user', 'Delete Alice', 'ciphertext')""",
        (room_id, alice_id),
    )
    db.execute("INSERT INTO chat_blocks (blocker_id, blocked_id) VALUES (?, ?)", (alice_id, bob_id))
    db.execute(
        "INSERT INTO chat_reports (reporter_id, reported_id, room_id, reason) VALUES (?, ?, ?, 'spam')",
        (alice_id, bob_id, room_id),
    )
    db.execute(
        "INSERT INTO chat_push_tokens (chat_user_id, fcm_token) VALUES (?, 'fcm-delete-alice')",
        (alice_id,),
    )
    db.execute(
        """INSERT INTO chat_memories (user_id, room_id, label, encrypted_snapshot, event_date)
           VALUES (?, ?, 'moment', 'encrypted', '2026-01-01')""",
        (alice_id, room_id),
    )
    db.execute(
        "INSERT INTO chat_ghost_settings (user_id, hide_online_status) VALUES (?, 1)",
        (alice_id,),
    )
    db.execute(
        "INSERT INTO chat_reconnect_settings (user_id) VALUES (?)",
        (alice_id,),
    )
    db.execute(
        "INSERT INTO chat_mood_checkins (user_id, timezone) VALUES (?, 'Asia/Kolkata')",
        (alice_id,),
    )
    support_ticket = db.execute(
        """INSERT INTO chat_support_tickets
           (ticket_number, user_id, category, subject, description)
           VALUES ('JDLX-DELETE-0001', ?, 'security', 'Delete me',
                   'Support ticket data must be removed with the account.')""",
        (alice_id,),
    )
    support_ticket_id = support_ticket.lastrowid
    db.execute(
        """INSERT INTO chat_support_ticket_messages (ticket_id, sender_type, message)
           VALUES (?, 'user', 'Please delete this too.')""",
        (support_ticket_id,),
    )
    db.execute(
        "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, 'member')",
        (room_id, bob_id),
    )
    db.commit()

    # Confirmation phrase and password are both required.
    assert client.delete('/api/chat/profile', headers=auth_a, json={
        'confirm': 'nope', 'password': 'DeletePass123'
    }).status_code == 400
    assert client.delete('/api/chat/profile', headers=auth_a, json={
        'confirm': 'DELETE', 'password': 'WrongPassword1'
    }).status_code == 403

    res = client.delete('/api/chat/profile', headers=auth_a, json={
        'confirm': 'DELETE', 'password': 'DeletePass123'
    })
    assert res.status_code == 200, res.get_json()
    assert res.get_json()['success'] is True

    assert db.execute("SELECT 1 FROM chat_users WHERE id = ?", (alice_id,)).fetchone() is None
    assert db.execute("SELECT 1 FROM chat_mood_checkins WHERE user_id = ?", (alice_id,)).fetchone() is None
    assert db.execute("SELECT 1 FROM chat_users WHERE id = ?", (bob_id,)).fetchone() is not None
    assert db.execute("SELECT 1 FROM official_chat_rooms WHERE id = ?", (room_id,)).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM official_chat_messages WHERE room_id = ?", (room_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_blocks WHERE blocker_id = ? OR blocked_id = ?", (alice_id, alice_id)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_reports WHERE reporter_id = ? OR reported_id = ?", (alice_id, alice_id)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_push_tokens WHERE chat_user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_memories WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_ghost_settings WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_reconnect_settings WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_refresh_tokens WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM official_chat_security_events WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_support_tickets WHERE user_id = ?", (alice_id,)
    ).fetchone() is None
    assert db.execute(
        "SELECT 1 FROM chat_support_ticket_messages WHERE ticket_id = ?", (support_ticket_id,)
    ).fetchone() is None


def test_public_website_account_deletion(client, db):
    carol = _register(client, 'Delete Carol', 'delete_carol', '9865000203')

    assert client.post('/api/chat/auth/delete-account', json={
        'identifier': 'delete_carol', 'password': 'WrongPassword1', 'confirm': 'DELETE'
    }).status_code == 401

    assert client.post('/api/chat/auth/delete-account', json={
        'identifier': 'delete_carol', 'password': 'DeletePass123', 'confirm': 'no'
    }).status_code == 400

    res = client.post('/api/chat/auth/delete-account', json={
        'identifier': 'delete_carol', 'password': 'DeletePass123', 'confirm': 'DELETE'
    })
    assert res.status_code == 200, res.get_json()
    assert db.execute(
        "SELECT 1 FROM chat_users WHERE id = ?", (carol['user']['id'],)
    ).fetchone() is None


def test_public_deletion_rejects_google_only_accounts(client, db):
    db.execute(
        """INSERT INTO chat_users (google_sub, email, name, username)
           VALUES ('google-delete-only', 'google-delete@example.com', 'Google User', 'google_delete')"""
    )
    db.commit()

    res = client.post('/api/chat/auth/delete-account', json={
        'identifier': 'google_delete', 'password': 'anything123', 'confirm': 'DELETE'
    })
    assert res.status_code == 401
    assert db.execute(
        "SELECT 1 FROM chat_users WHERE username = 'google_delete'"
    ).fetchone() is not None


def test_group_room_survives_with_promoted_admin(client, db):
    dave = _register(client, 'Delete Dave', 'delete_dave', '9865000204')
    eve = _register(client, 'Delete Eve', 'delete_eve', '9865000205')
    dave_id = dave['user']['id']
    eve_id = eve['user']['id']
    auth_d = {'Authorization': f"Bearer {dave['chat_token']}"}

    room = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, title, room_type, username)
           VALUES (?, 'delete-group-room', 'Group', 'group', 'delete_dave')""",
        (dave_id,),
    )
    room_id = room.lastrowid
    db.execute(
        "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, 'admin')",
        (room_id, dave_id),
    )
    db.execute(
        "INSERT INTO official_chat_group_members (room_id, user_id, role) VALUES (?, ?, 'member')",
        (room_id, eve_id),
    )
    db.commit()

    res = client.delete('/api/chat/profile', headers=auth_d, json={
        'confirm': 'DELETE', 'password': 'DeletePass123'
    })
    assert res.status_code == 200, res.get_json()

    assert db.execute(
        "SELECT user_id FROM official_chat_rooms WHERE id = ?", (room_id,)
    ).fetchone()['user_id'] == eve_id
    membership = db.execute(
        "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
        (room_id, eve_id),
    ).fetchone()
    assert membership is not None and membership['role'] == 'admin'
    assert db.execute(
        "SELECT 1 FROM official_chat_group_members WHERE room_id = ? AND user_id = ?",
        (room_id, dave_id),
    ).fetchone() is None


def test_delete_large_direct_chat_and_owned_uploads(client, db, tmp_path, monkeypatch):
    import sqlite3
    import chat_routes

    a = _register(client, 'Account One', 'delete_first', '9865000301')['user']['id']
    b = _register(client, 'Account Two', 'delete_second', '9865000302')['user']['id']
    room = db.execute(
        """INSERT INTO official_chat_rooms (user_id, room_key, title, room_type, user_two_id)
           VALUES (?, 'delete-long', 'Direct', 'direct', ?)""", (a, b),
    ).lastrowid
    db.executemany(
        """INSERT INTO official_chat_messages (room_id, user_id, sender_type, sender_name, message)
           VALUES (?, ?, 'user', 'Sender', 'sample')""", [(room, b)] * 1100,
    )
    mid = db.execute("SELECT id FROM official_chat_messages WHERE room_id=? LIMIT 1", (room,)).fetchone()[0]
    db.execute("INSERT INTO official_chat_room_deliveries(room_id,user_id) VALUES (?,?)", (room, b))
    db.execute("INSERT INTO official_chat_message_saves VALUES (?,?,?,'family','v')", (room, mid, b))
    db.execute("INSERT INTO chat_message_hides(message_id, user_id) VALUES (?,?)", (mid, a))
    for filename, owner in [('avatar_private.jpg', a), ('chat_shared.jpg', a), ('chat_other.jpg', b)]:
        db.execute("INSERT INTO uploaded_media(filename,mime_type,data,uploader_id) VALUES (?,'image/jpeg',?,?)",
                   (filename, b'sample', owner))
        (tmp_path / filename).write_bytes(b'sample')
    db.execute("UPDATE chat_users SET profile_image='/static/uploads/chat_shared.jpg' WHERE id=?", (b,))
    db.commit()
    db.setlimit(sqlite3.SQLITE_LIMIT_VARIABLE_NUMBER, 999)
    names = []
    chat_routes.delete_chat_account_data(db.cursor(), a, removed_uploads=names)
    assert names == ['avatar_private.jpg']
    assert (tmp_path / names[0]).exists()
    db.commit()
    monkeypatch.setitem(client.application.config, 'UPLOAD_FOLDER', str(tmp_path))
    with client.application.app_context():
        chat_routes.clear_deleted_upload_cache(names)
    assert not (tmp_path / names[0]).exists()
    for table in ('official_chat_room_deliveries', 'official_chat_message_saves', 'official_chat_messages'):
        assert db.execute(f"SELECT 1 FROM {table} WHERE room_id=?", (room,)).fetchone() is None
    assert not db.execute("SELECT 1 FROM chat_message_hides WHERE message_id=?", (mid,)).fetchone()
    assert {row[0] for row in db.execute("SELECT filename FROM uploaded_media")} == {'chat_shared.jpg', 'chat_other.jpg'}
