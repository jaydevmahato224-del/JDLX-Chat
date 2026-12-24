"""Device sessions, new-device alerts, retention policy, and storage hardening."""

import database
from chat_routes import _describe_chat_device


def _register(client, name, username, phone, ua='JDLXTest/1.0'):
    res = client.post(
        '/api/chat/auth/register',
        json={
            'full_name': name,
            'username': username,
            'phone': phone,
            'password': 'SecurityPass123',
        },
        headers={'User-Agent': ua},
    )
    assert res.status_code == 201, res.get_json()
    return res.get_json()['data']


def _auth(token):
    return {'Authorization': f'Bearer {token}'}


def _login(client, identifier, ua):
    res = client.post(
        '/api/chat/auth/login',
        json={'identifier': identifier, 'password': 'SecurityPass123'},
        headers={'User-Agent': ua},
    )
    assert res.status_code == 200, res.get_json()
    return res.get_json()['data']


def _admin_headers(make_user, mint_token):
    admin_id = make_user(email='security_admin@example.com', role='super_admin', name='Sec Admin')
    return {'Authorization': f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"}


def test_describe_chat_device_labels():
    assert _describe_chat_device(
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36'
    ) == 'Chrome on Android'
    assert _describe_chat_device(
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36 Edg/120'
    ) == 'Edge on Windows'
    assert _describe_chat_device(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1'
    ) == 'Safari on iPhone'
    assert _describe_chat_device('') == 'Unknown device'


def test_device_logout_is_scoped_with_a_different_browser_cookie(client, db):
    phone = _register(client, 'Phone Test', 'phone_test', '9865000481')
    browser = _login(client, 'phone_test', 'Browser fixture')
    route = '/api/chat/auth/logout-device'
    result = client.post(route, json={'refresh_token': phone['refresh_token']},
                         headers=_auth(phone['chat_token']))
    assert result.status_code == 200
    assert not result.headers.getlist('Set-Cookie')
    assert client.get('/api/chat/auth/session', headers=_auth(phone['chat_token'])).status_code == 401
    denied = client.post('/api/chat/auth/refresh', json={'refresh_token': phone['refresh_token']})
    assert denied.status_code == 401
    assert denied.get_json()['data']['auth_error'] == 'session_rejected'
    assert client.get('/api/chat/auth/session', headers=_auth(browser['chat_token'])).status_code == 200
    assert client.post('/api/chat/auth/refresh', json={}).status_code == 200


def test_cookie_device_logout_clears_cookie_and_preserves_another_login(client, db):
    other = _register(client, 'Tablet Test', 'tablet_test', '9865000482')
    browser = _login(client, 'tablet_test', 'Browser fixture')
    route = '/api/chat/auth/logout-device'
    assert client.post(route, headers={'Origin': 'https://untrusted.invalid'}, json={}).status_code == 403
    response = client.post(route, headers={'Origin': 'https://chat.jdlxmobile.in'}, json={})
    assert response.status_code == 200
    assert any('Max-Age=0' in value for value in response.headers.getlist('Set-Cookie'))
    assert client.get('/api/chat/auth/session', headers=_auth(browser['chat_token'])).status_code == 401
    missing = client.post('/api/chat/auth/refresh', json={})
    assert missing.status_code == 400
    assert missing.get_json()['data']['auth_error'] == 'missing_refresh'
    assert client.post('/api/chat/auth/refresh', json={'refresh_token': other['refresh_token']}).status_code == 200


def test_session_list_revoke_others_and_access_token_kill(client, db):
    alice = _register(client, 'Session Alice', 'session_alice', '9865000401')
    auth_one = _auth(alice['chat_token'])

    listed = client.get('/api/chat/auth/sessions', headers=auth_one)
    assert listed.status_code == 200, listed.get_json()
    sessions = listed.get_json()['data']['sessions']
    assert len(sessions) == 1
    assert sessions[0]['current'] is True
    assert sessions[0]['device_label']

    second = _login(
        client, 'session_alice',
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36',
    )
    auth_two = _auth(second['chat_token'])

    listed = client.get('/api/chat/auth/sessions', headers=auth_one)
    sessions = listed.get_json()['data']['sessions']
    assert len(sessions) == 2
    assert sum(1 for s in sessions if s['current']) == 1

    revoked = client.post('/api/chat/auth/sessions/revoke-others', headers=auth_one)
    assert revoked.status_code == 200, revoked.get_json()
    assert revoked.get_json()['data']['revoked_count'] == 1

    # The other device's already-issued 24h access token dies immediately.
    killed = client.get('/api/chat/auth/sessions', headers=auth_two)
    assert killed.status_code == 401

    # Its refresh token cannot mint a new session either.
    refreshed = client.post('/api/chat/auth/refresh', json={'refresh_token': second['refresh_token']})
    assert refreshed.status_code == 401

    # The current device keeps working.
    still_ok = client.get('/api/chat/auth/sessions', headers=auth_one)
    assert still_ok.status_code == 200
    assert len(still_ok.get_json()['data']['sessions']) == 1


def test_revoke_single_session_and_ownership_check(client, db):
    alice = _register(client, 'Revoke Alice', 'revoke_alice', '9865000402')
    bob = _register(client, 'Revoke Bob', 'revoke_bob', '9865000403')
    auth_alice = _auth(alice['chat_token'])
    auth_bob = _auth(bob['chat_token'])

    second = _login(client, 'revoke_alice', 'JDLXTest/2.0 (tablet)')
    sessions = client.get('/api/chat/auth/sessions', headers=auth_alice).get_json()['data']['sessions']
    target = next(s for s in sessions if not s['current'])

    # Another user cannot revoke this session id.
    foreign = client.post(
        f"/api/chat/auth/sessions/{target['session_id']}/revoke", headers=auth_bob
    )
    assert foreign.status_code == 404

    revoked = client.post(
        f"/api/chat/auth/sessions/{target['session_id']}/revoke", headers=auth_alice
    )
    assert revoked.status_code == 200, revoked.get_json()
    assert revoked.get_json()['data']['current'] is False

    killed = client.get('/api/chat/auth/sessions', headers=_auth(second['chat_token']))
    assert killed.status_code == 401

    # The revoked device is gone from the list.
    sessions = client.get('/api/chat/auth/sessions', headers=auth_alice).get_json()['data']['sessions']
    assert [s['session_id'] for s in sessions] != [target['session_id']]
    assert len(sessions) == 1


def test_new_device_login_alerts_without_blocking(client, db):
    alice = _register(
        client, 'Alert Alice', 'alert_alice', '9865000404',
        ua='Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36',
    )

    # Same device fingerprint: no alert.
    _login(
        client, 'alert_alice',
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120 Safari/537.36',
    )
    assert db.execute(
        "SELECT COUNT(*) AS c FROM official_chat_security_events WHERE event_type = 'NEW_DEVICE_LOGIN'"
    ).fetchone()['c'] == 0

    # New device fingerprint: alert + notification, login still succeeds.
    _login(
        client, 'alert_alice',
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1',
    )
    events = db.execute(
        "SELECT details FROM official_chat_security_events WHERE event_type = 'NEW_DEVICE_LOGIN'"
    ).fetchall()
    assert len(events) == 1
    assert 'iPhone' in events[0]['details']
    notification = db.execute(
        "SELECT title FROM official_chat_notifications WHERE user_id = ? AND title = 'New device sign-in'",
        (alice['user']['id'],),
    ).fetchone()
    assert notification is not None


def test_retention_policy_preview_and_forced_cleanup(client, db, make_user, mint_token):
    alice = _register(client, 'Retention Alice', 'retention_alice', '9865000405')
    user_id = alice['user']['id']
    admin_auth = _admin_headers(make_user, mint_token)

    db.execute(
        """INSERT INTO official_chat_security_events
           (user_id, event_type, details, resolved, created_at)
           VALUES (?, 'OLD_RESOLVED', 'old', 1, datetime('now', '-200 days'))""",
        (user_id,),
    )
    db.execute(
        """INSERT INTO official_chat_security_events
           (user_id, event_type, details, resolved, created_at)
           VALUES (?, 'OLD_UNRESOLVED', 'keep me', 0, datetime('now', '-200 days'))""",
        (user_id,),
    )
    db.execute(
        """INSERT INTO official_chat_notifications
           (user_id, title, message, is_read, created_at)
           VALUES (?, 'old read', 'x', 1, datetime('now', '-100 days'))""",
        (user_id,),
    )
    db.execute(
        """INSERT INTO official_chat_notifications
           (user_id, title, message, is_read, created_at)
           VALUES (?, 'old unread', 'x', 0, datetime('now', '-100 days'))""",
        (user_id,),
    )
    closed_ticket = db.execute(
        """INSERT INTO chat_support_tickets
           (ticket_number, user_id, category, subject, description, status, updated_at)
           VALUES ('JDLX-OLD-1', ?, 'other', 'Old closed ticket', 'old', 'closed', datetime('now', '-400 days'))""",
        (user_id,),
    ).lastrowid
    db.execute(
        """INSERT INTO chat_support_ticket_messages
           (ticket_id, sender_type, message, created_at)
           VALUES (?, 'user', 'old message', datetime('now', '-400 days'))""",
        (closed_ticket,),
    )
    appealed_ticket = db.execute(
        """INSERT INTO chat_support_tickets
           (ticket_number, user_id, category, subject, description, status, appeal_status, updated_at)
           VALUES ('JDLX-OLD-2', ?, 'other', 'Appeal pending', 'old', 'resolved', 'pending', datetime('now', '-400 days'))""",
        (user_id,),
    ).lastrowid
    now_ts = int(__import__('time').time())
    db.execute(
        """INSERT INTO chat_refresh_tokens
           (jti, family_id, user_id, revoked, expires_at, created_at, last_active_at)
           VALUES ('oldjti', 'oldfamily', ?, 1, ?, ?, ?)""",
        (user_id, now_ts + 1000, now_ts - 40 * 86400, now_ts - 40 * 86400),
    )
    db.execute(
        "INSERT INTO chat_session_revocations (family_id, user_id, created_at) VALUES ('oldrevoked', ?, ?)",
        (user_id, now_ts - 100 * 86400),
    )
    db.commit()

    preview = client.get('/api/chat/admin/security/retention', headers=admin_auth)
    assert preview.status_code == 200, preview.get_json()
    eligible = preview.get_json()['data']['eligible']
    assert eligible['resolved_security_events'] >= 1
    assert eligible['read_notifications'] >= 1
    assert eligible['closed_support_tickets'] >= 1
    assert eligible['revoked_refresh_tokens'] >= 1
    assert eligible['session_revocations'] >= 1

    ran = client.post('/api/chat/admin/security/retention/run', headers=admin_auth)
    assert ran.status_code == 200, ran.get_json()
    summary = ran.get_json()['data']
    assert summary['security_events'] >= 1
    assert summary['support_tickets'] >= 1

    assert db.execute(
        "SELECT COUNT(*) AS c FROM official_chat_security_events WHERE event_type = 'OLD_RESOLVED'"
    ).fetchone()['c'] == 0
    assert db.execute(
        "SELECT COUNT(*) AS c FROM official_chat_security_events WHERE event_type = 'OLD_UNRESOLVED'"
    ).fetchone()['c'] == 1
    assert db.execute(
        "SELECT COUNT(*) AS c FROM official_chat_notifications WHERE title = 'old read'"
    ).fetchone()['c'] == 0
    assert db.execute(
        "SELECT COUNT(*) AS c FROM official_chat_notifications WHERE title = 'old unread'"
    ).fetchone()['c'] == 1
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_support_tickets WHERE id = ?", (closed_ticket,)
    ).fetchone()['c'] == 0
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_support_ticket_messages WHERE ticket_id = ?", (closed_ticket,)
    ).fetchone()['c'] == 0
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_support_tickets WHERE id = ?", (appealed_ticket,)
    ).fetchone()['c'] == 1
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_refresh_tokens WHERE jti = 'oldjti'"
    ).fetchone()['c'] == 0
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_session_revocations WHERE family_id = 'oldrevoked'"
    ).fetchone()['c'] == 0

    # The active session created at registration survives.
    assert db.execute(
        "SELECT COUNT(*) AS c FROM chat_refresh_tokens WHERE user_id = ? AND revoked = 0",
        (user_id,),
    ).fetchone()['c'] >= 1

    stored = db.execute(
        "SELECT value FROM chat_system_config WHERE key = 'chat_retention_last_run'"
    ).fetchone()
    assert stored is not None and stored['value']

    again = client.get('/api/chat/admin/security/retention', headers=admin_auth)
    assert again.get_json()['data']['last_run'] is not None


def test_retention_endpoints_require_admin(client):
    alice = _register(client, 'Retention Bob', 'retention_bob', '9865000406')
    auth = _auth(alice['chat_token'])
    assert client.get('/api/chat/admin/security/retention', headers=auth).status_code in (401, 403)
    assert client.post('/api/chat/admin/security/retention/run', headers=auth).status_code in (401, 403)


def test_security_stats_include_sessions_and_e2ee(client, db, make_user, mint_token):
    alice = _register(client, 'Stats Alice', 'stats_alice', '9865000407')
    db.execute(
        "UPDATE chat_users SET public_key = 'pk', identity_backup = 'enc' WHERE id = ?",
        (alice['user']['id'],),
    )
    db.commit()
    admin_auth = _admin_headers(make_user, mint_token)
    stats = client.get('/api/chat/admin/security/stats', headers=admin_auth)
    assert stats.status_code == 200, stats.get_json()
    data = stats.get_json()['data']
    assert data['active_sessions'] >= 1
    assert data['e2ee_enabled_users'] >= 1
    assert data['e2ee_backed_up_identities'] >= 1
    assert 'new_device_logins_30d' in data


def test_schema_probe_includes_session_tables(db):
    assert database.chat_schema_is_current() is True
