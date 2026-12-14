"""The login page must be able to read the chat name without a session.

It used to call `/settings`, a storefront route that does not exist on the chat
backend: every login visit paid a 404 preflight and logged "Failed to load chat
branding". The public route serves the display fields used by the login and
policy pages.
"""


def test_branding_is_public_and_only_exposes_display_fields(client):
    res = client.get('/api/chat/branding')
    assert res.status_code == 200
    body = res.get_json()
    assert body['success'] is True
    assert set(body['data']) == {
        'official_chat_name', 'official_chat_logo',
        'official_chat_terms_text', 'official_chat_privacy_text',
        'official_chat_grievance_text', 'official_chat_child_safety_text',
        'official_chat_account_deletion_text', 'official_chat_grievance_officer',
        'registration_enabled', 'maintenance_enabled', 'maintenance_message',
        'support_email',
    }
    assert body['data']['official_chat_name']
    # Runtime-gate defaults preserve the active official support mail and open registration.
    assert body['data']['registration_enabled'] is True
    assert body['data']['maintenance_enabled'] is False
    assert body['data']['support_email'] == 'jdlxofficial@gmail.com'


def test_admin_can_update_and_reset_support_email(client, db, make_user, mint_token):
    import uuid
    import database

    uid = make_user(email=f"brand_{uuid.uuid4().hex[:8]}@example.com", role="admin", name="Brand Admin")
    headers = {"Authorization": f"Bearer {mint_token(uid, role='admin', type='admin')}"}

    # Legacy support@jdlxmobile.in row migrates cleanly via init_db() without clobbering custom values later.
    cur = db.cursor()
    cur.execute(
        "INSERT OR REPLACE INTO system_settings (key, value) VALUES ('support_email', 'support@jdlxmobile.in')"
    )
    db.commit()
    database.init_db()
    assert client.get('/api/chat/branding').get_json()['data']['support_email'] == 'jdlxofficial@gmail.com'

    # Admin can update support email directly (without resending branding name/logo).
    bad = client.post('/api/chat/admin/settings', headers=headers, json={'support_email': 'not-an-email'})
    assert bad.status_code == 400

    updated = client.post('/api/chat/admin/settings', headers=headers, json={'support_email': 'care@jdlxofficial.com'})
    assert updated.status_code == 200, updated.get_json()
    assert client.get('/api/chat/branding').get_json()['data']['support_email'] == 'care@jdlxofficial.com'
    assert client.get('/api/chat/admin/settings', headers=headers).get_json()['data']['support_email'] == 'care@jdlxofficial.com'

    # Running init_db again preserves the custom admin email.
    database.init_db()
    assert client.get('/api/chat/branding').get_json()['data']['support_email'] == 'care@jdlxofficial.com'

    # Clearing restores the default official email.
    cleared = client.post('/api/chat/admin/settings', headers=headers, json={'support_email': ''})
    assert cleared.status_code == 200
    assert client.get('/api/chat/branding').get_json()['data']['support_email'] == 'jdlxofficial@gmail.com'


def test_branding_preflight_is_allowed_from_the_app_origin(client):
    res = client.options(
        '/api/chat/branding',
        headers={
            'Origin': 'https://jdlx-chat.vercel.app',
            'Access-Control-Request-Method': 'GET',
        },
    )
    assert res.status_code < 300
    assert res.headers.get('Access-Control-Allow-Origin') == 'https://jdlx-chat.vercel.app'
