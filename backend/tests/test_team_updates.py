"""An official update is an authenticated, read-only inbox entry per recipient."""


def add_user(db, name):
    uid = db.execute("INSERT INTO chat_users(name, username) VALUES (?, ?)", (name, name)).lastrowid
    db.commit()
    return uid


def auth(mint_token, uid):
    return {"Authorization": "Bearer " + mint_token(uid, role="customer", type="official_chat")}


def test_official_updates_delivery_and_history(client, db, mint_token, make_user, monkeypatch):
    import chat_routes
    a, b = add_user(db, 'reader_a'), add_user(db, 'reader_b')
    alice, bob = auth(mint_token, a), auth(mint_token, b)
    admin = {"Authorization": "Bearer " + mint_token(make_user(), type='admin')}
    pushes, events = [], []
    def push(uid, title, body, url, tag):
        pushes.append((uid, url))
        return 1
    monkeypatch.setattr(chat_routes, 'send_chat_device_push', push)
    monkeypatch.setattr(chat_routes, 'send_chat_push', push)
    monkeypatch.setattr(chat_routes, 'broadcast_supabase_chat_event', events.extend)
    team = db.execute("SELECT id FROM chat_users WHERE role='team_system'").fetchone()[0]
    db.executemany("""INSERT INTO official_chat_notifications(user_id, title, message, sender_id, broadcast_type)
                      VALUES (?, 'Earlier', ?, ?, 'broadcast')""", [(a, str(i), team) for i in range(41)])
    ordinary = db.execute("INSERT INTO official_chat_notifications(user_id,title,message) VALUES (?, 'Other','Hi')", (a,)).lastrowid
    db.execute("""INSERT INTO official_chat_notifications(user_id,room_id,title,message,sender_id,broadcast_type)
                  VALUES (?,99,'Support','Room notice',?,'broadcast')""", (a, team))
    db.execute("INSERT INTO chat_push_subscriptions(chat_user_id,endpoint,p256dh,auth) VALUES (?, 'fixture', 'key', 'auth')", (a,))
    db.execute("INSERT INTO chat_push_tokens(chat_user_id,fcm_token) VALUES (?, 'fixture')", (a,))
    db.commit()

    def get(path, headers):
        result = client.get('/api/chat/' + path, headers=headers)
        assert result.status_code == 200, result.get_json()
        return result.get_json()['data']

    assert get('conversations?include_team_updates=1', bob) == []
    assert get('conversations', alice) == []
    notice = dict(title='Team news', message='Hello from the team', mode='selected', user_ids=[a, a, team])
    sent = client.post('/api/chat/admin/broadcast', headers=admin, json=notice)
    assert sent.get_json()['data']['delivered'] == 1
    assert pushes == [(a, '/chat?open=team')] * 2
    assert [topic for topic, _, _ in events] == [f'chat_user_{a}']
    assert get('team-updates', bob)['updates'] == []
    assert client.get('/api/chat/team-updates').status_code == 401
    [summary] = get('conversations?include_team_updates=1', alice)
    assert (summary['contact_name'], summary['last_message'], summary['unread_count']) == ('JDLX Chat Team', notice['message'], 42)
    assert summary['contact_avatar'] == '/logo192.png'
    assert summary['last_message_title'] == 'Team news'
    assert summary['is_system'] is True
    first = get('team-updates', alice)
    assert first['has_more'] and len(first['updates']) == 40
    second = get('team-updates?before_id=' + str(first['updates'][-1]['id']), alice)
    assert not second['has_more'] and len(second['updates']) == 2
    assert len({u['id'] for u in first['updates'] + second['updates']}) == 42
    newest = first['updates'][0]['id']
    assert newest == summary['last_message_id']
    drawer = get('notifications', alice)
    assert next(n for n in drawer if n['id'] == newest)['is_team_update'] == 1
    assert not next(n for n in drawer if n['title'] == 'Support')['is_team_update']
    assert client.post('/api/chat/team-updates/read', headers=bob, json={'through_id': newest}).status_code == 200
    assert get('conversations?include_team_updates=1', alice)[0]['unread_count'] == 42
    assert client.post('/api/chat/team-updates/read', headers=alice, json={'through_id': newest - 1}).status_code == 200
    assert get('conversations?include_team_updates=1', alice)[0]['unread_count'] == 1
    assert client.post('/api/chat/team-updates/read', headers=alice, json={'through_id': newest}).status_code == 200
    assert get('conversations?include_team_updates=1', alice)[0]['unread_count'] == 0
    assert client.delete(f'/api/chat/notifications/{newest}', headers=alice).status_code == 403
    assert client.delete(f'/api/chat/notifications/{ordinary}', headers=alice).status_code == 200
    assert get('team-updates', alice)['updates'][0]['id'] == newest
    # Clearing the legacy support chat must not wipe official team updates.
    assert client.post('/api/chat/clear', headers=alice).status_code == 200
    assert get('team-updates', alice)['updates'][0]['id'] == newest
    assert db.execute('SELECT COUNT(*) FROM official_chat_friend_requests').fetchone()[0] == 0


def test_team_contact_actions_and_legacy_room(client, db, mint_token):
    import chat_routes
    uid = add_user(db, 'reader')
    headers = auth(mint_token, uid)
    team = db.execute("SELECT id,profile_image FROM chat_users WHERE role='team_system'").fetchone()
    tid = team['id']
    assert team['profile_image'] == '/logo192.png'
    # Exercise a historical DM/friendship/block/call created before the account was protected.
    db.execute("INSERT INTO official_chat_friend_requests(sender_id,receiver_id,status) VALUES (?,?,'accepted')", (uid, tid))
    db.execute("INSERT INTO chat_blocks(blocker_id,blocked_id) VALUES (?,?)", (uid, tid))
    room = chat_routes.get_or_create_direct_room(db, uid, tid)['id']
    db.execute(
        "INSERT INTO official_chat_calls(room_id,caller_id,callee_id,call_type,state,offer_sdp,started_at) VALUES (?,?,?,'voice','ringing','v=0',strftime('%s','now'))",
        (room, tid, uid),
    )
    db.commit()
    for method, path, body in [
        ('POST', f'users/{tid}/block', {}), ('DELETE', f'users/{tid}/block', None),
        ('POST', 'friends/request', {'username': 'jdlx_team'}), ('DELETE', f'friends/{tid}', None),
        ('POST', f'direct-chat/{tid}', {}), ('POST', 'reports', {'reported_user_id': tid, 'reason': 'spam'}),
        ('POST', 'groups', {'name': 'Test Group', 'member_ids': [tid]}),
        ('POST', f'rooms/{room}/call/offer', {'offer_sdp': 'fixture'}),
        ('POST', f'rooms/{room}/call/answer', {'answer_sdp': 'fixture'}),
        ('POST', f'rooms/{room}/call/ice-candidate', {'candidate': 'candidate:1 1 UDP 1 127.0.0.1 9 typ host'}),
        ('POST', 'team-updates', {'message': 'Reply'}),
    ]:
        result = client.open('/api/chat/'+path, method=method, headers=headers, json=body)
        assert result.status_code in (400, 403, 404, 405), (path, result.get_json())
    assert client.get(f'/api/chat/rooms/{room}/call/state', headers=headers).get_json()['data']['state'] == 'idle'
    assert client.get('/api/chat/calls/incoming', headers=headers).get_json()['data']['state'] == 'idle'
    assert client.get('/api/chat/calls/history', headers=headers).get_json()['data']['calls'] == []
    assert client.get('/api/chat/blocks', headers=headers).get_json()['data'] == []
    social = client.get('/api/chat/social/events', headers=headers).get_json()['data']
    assert social['friends'] == [] and social['incoming_requests'] == [] and social['outgoing_requests'] == []
    assert client.get('/api/chat/users/search?q=jdlx_team', headers=headers).get_json()['data'] == []
    assert client.get('/api/chat/friends', headers=headers).get_json()['data']['friends'] == []
    assert client.get('/api/chat/conversations?include_team_updates=1', headers=headers).get_json()['data'] == []
    assert client.get('/api/chat/team-updates', headers=auth(mint_token, tid)).status_code == 401


def test_team_logo_sync_and_legacy_cleanup(client, db, mint_token, make_user):
    import database
    uid = add_user(db, 'logo_reader')
    headers = auth(mint_token, uid)
    super_auth = {"Authorization": "Bearer " + mint_token(make_user(role='super_admin'), role='super_admin', type='admin')}
    tid = db.execute("SELECT id FROM chat_users WHERE role='team_system'").fetchone()['id']

    # Simulate legacy broken avatar and stale block row; ensure_chat_team_user + init_db repair both.
    db.execute("UPDATE chat_users SET profile_image = '/static/uploads/jdlx-team-logo.png' WHERE id = ?", (tid,))
    db.execute("INSERT OR IGNORE INTO chat_blocks(blocker_id, blocked_id) VALUES (?, ?)", (uid, tid))
    db.commit()
    database.init_db()
    assert db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (tid,)).fetchone()['profile_image'] == '/logo192.png'
    assert db.execute("SELECT COUNT(*) FROM chat_blocks WHERE blocked_id = ?", (tid,)).fetchone()[0] == 0

    custom_logo = '/static/uploads/custom_brand_logo.png'
    res = client.post('/api/chat/admin/settings', headers=super_auth, json={'official_chat_logo': custom_logo})
    assert res.status_code == 200
    assert db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (tid,)).fetchone()['profile_image'] == custom_logo

    db.execute(
        "INSERT INTO official_chat_notifications(user_id, title, message, sender_id, broadcast_type) VALUES (?, 'Logo', 'Updated', ?, 'broadcast')",
        (uid, tid),
    )
    db.commit()
    summary = client.get('/api/chat/conversations?include_team_updates=1', headers=headers).get_json()['data'][0]
    assert summary['contact_avatar'] == custom_logo

    reset = client.post('/api/chat/admin/settings', headers=super_auth, json={'official_chat_logo': ''})
    assert reset.status_code == 200
    assert db.execute("SELECT profile_image FROM chat_users WHERE id = ?", (tid,)).fetchone()['profile_image'] == '/logo192.png'
