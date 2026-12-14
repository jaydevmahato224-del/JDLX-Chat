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
    # Runtime-gate defaults preserve the historical behaviour exactly.
    assert body['data']['registration_enabled'] is True
    assert body['data']['maintenance_enabled'] is False
    assert body['data']['support_email'] == 'support@jdlxmobile.in'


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
