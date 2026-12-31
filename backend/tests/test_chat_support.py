"""Help & Support tickets: user flow, public grievances, admin workflow."""


def _register(client, name, username, phone, password='SupportPass123'):
    res = client.post('/api/chat/auth/register', json={
        'full_name': name,
        'username': username,
        'phone': phone,
        'password': password,
    })
    assert res.status_code == 201, res.get_json()
    return res.get_json()['data']


def _create_ticket(client, auth, **overrides):
    payload = {
        'category': 'security',
        'subject': 'Harassment in a group chat',
        'description': 'A member keeps sending abusive messages after being asked to stop.',
    }
    payload.update(overrides)
    res = client.post('/api/chat/support/tickets', headers=auth, json=payload)
    assert res.status_code == 200, res.get_json()
    return res.get_json()['data']


def test_authenticated_support_ticket_lifecycle(client, db, make_user, mint_token):
    alice = _register(client, 'Support Alice', 'support_alice', '9865000301')
    auth = {'Authorization': f"Bearer {alice['chat_token']}"}

    ticket = _create_ticket(
        client, auth,
        evidence_url='/static/uploads/chat_evidence123.png',
    )
    assert ticket['ticket_number'].startswith('JDLX-')
    assert ticket['status'] == 'open'
    assert ticket['priority'] == 'normal'
    assert ticket['escalated'] is False
    assert ticket['evidence_url'].startswith('/static/uploads/chat_evidence123.png?m=')
    ticket_id = ticket['id']

    listed = client.get('/api/chat/support/tickets', headers=auth)
    assert listed.status_code == 200
    assert [t['id'] for t in listed.get_json()['data']] == [ticket_id]

    detail = client.get(f'/api/chat/support/tickets/{ticket_id}', headers=auth)
    assert detail.status_code == 200
    detail_data = detail.get_json()['data']
    assert len(detail_data['messages']) == 1
    assert detail_data['messages'][0]['sender_type'] == 'user'

    replied = client.post(
        f'/api/chat/support/tickets/{ticket_id}/messages',
        headers=auth,
        json={'message': 'Adding more context: this happens every night.'},
    )
    assert replied.status_code == 200, replied.get_json()
    assert len(replied.get_json()['data']) == 2
    assert db.execute(
        "SELECT status FROM chat_support_tickets WHERE id = ?", (ticket_id,)
    ).fetchone()['status'] == 'in_progress'

    escalated = client.post(f'/api/chat/support/tickets/{ticket_id}/escalate', headers=auth)
    assert escalated.status_code == 200, escalated.get_json()
    assert escalated.get_json()['data']['priority'] == 'urgent'
    assert escalated.get_json()['data']['escalated'] is True

    admin_id = make_user(email='support_admin@example.com', role='super_admin', name='Support Admin')
    admin_auth = {
        'Authorization': f"Bearer {mint_token(admin_id, role='super_admin', type='admin')}"
    }

    admin_list = client.get('/api/chat/admin/support/tickets', headers=admin_auth)
    assert admin_list.status_code == 200, admin_list.get_json()
    listed_data = admin_list.get_json()['data']
    assert listed_data['urgent_open'] == 1
    assert listed_data['tickets'][0]['id'] == ticket_id

    reply = client.post(
        f'/api/chat/admin/support/tickets/{ticket_id}/reply',
        headers=admin_auth,
        json={'message': 'We are reviewing the reported account now.'},
    )
    assert reply.status_code == 200, reply.get_json()
    assert reply.get_json()['data'][-1]['sender_type'] == 'support'
    notif = db.execute(
        "SELECT title FROM official_chat_notifications WHERE user_id = ? ORDER BY id DESC LIMIT 1",
        (alice['user']['id'],),
    ).fetchone()
    assert notif is not None and 'Support reply' in notif['title']

    resolved = client.patch(
        f'/api/chat/admin/support/tickets/{ticket_id}',
        headers=admin_auth,
        json={'status': 'resolved', 'resolution_note': 'Reported member was warned.'},
    )
    assert resolved.status_code == 200, resolved.get_json()
    assert resolved.get_json()['data']['status'] == 'resolved'
    assert resolved.get_json()['data']['resolution_note'] == 'Reported member was warned.'

    # A resolved ticket rejects normal replies until the user appeals.
    blocked_reply = client.post(
        f'/api/chat/support/tickets/{ticket_id}/messages',
        headers=auth,
        json={'message': 'Please look again.'},
    )
    assert blocked_reply.status_code == 400

    appeal = client.post(
        f'/api/chat/support/tickets/{ticket_id}/appeal',
        headers=auth,
        json={'message': 'The warning did not stop the abuse. Please re-review.'},
    )
    assert appeal.status_code == 200, appeal.get_json()
    assert appeal.get_json()['data']['status'] == 'open'
    assert appeal.get_json()['data']['appeal_status'] == 'pending'

    duplicate_appeal = client.post(
        f'/api/chat/support/tickets/{ticket_id}/appeal',
        headers=auth,
        json={'message': 'Second appeal attempt with enough characters.'},
    )
    assert duplicate_appeal.status_code == 400

    accepted = client.patch(
        f'/api/chat/admin/support/tickets/{ticket_id}',
        headers=admin_auth,
        json={'appeal_decision': 'accepted'},
    )
    assert accepted.status_code == 200, accepted.get_json()
    assert accepted.get_json()['data']['appeal_status'] == 'accepted'
    assert accepted.get_json()['data']['status'] == 'open'

    closed = client.patch(
        f'/api/chat/admin/support/tickets/{ticket_id}',
        headers=admin_auth,
        json={'status': 'closed'},
    )
    assert closed.status_code == 200, closed.get_json()
    assert closed.get_json()['data']['status'] == 'closed'

    final_reply = client.post(
        f'/api/chat/support/tickets/{ticket_id}/messages',
        headers=auth,
        json={'message': 'This should not be accepted.'},
    )
    assert final_reply.status_code == 400


def test_support_ticket_validation_and_ownership(client, db, make_user, mint_token):
    alice = _register(client, 'Support Owner', 'support_owner', '9865000302')
    bob = _register(client, 'Support Other', 'support_other', '9865000303')
    auth_a = {'Authorization': f"Bearer {alice['chat_token']}"}
    auth_b = {'Authorization': f"Bearer {bob['chat_token']}"}

    assert client.post('/api/chat/support/tickets', headers=auth_a, json={
        'category': 'not-a-category',
        'subject': 'Valid subject',
        'description': 'This description is long enough to pass validation.',
    }).status_code == 400
    assert client.post('/api/chat/support/tickets', headers=auth_a, json={
        'category': 'bug',
        'subject': 'Valid subject',
        'description': 'short',
    }).status_code == 400
    assert client.post('/api/chat/support/tickets', headers=auth_a, json={
        'category': 'bug',
        'subject': 'Valid subject',
        'description': 'This description is long enough to pass validation.',
        'evidence_url': 'https://evil.example.com/file.png',
    }).status_code == 400

    ticket = _create_ticket(client, auth_a, category='bug')
    ticket_id = ticket['id']

    assert client.get(f'/api/chat/support/tickets/{ticket_id}', headers=auth_b).status_code == 404
    assert client.post(
        f'/api/chat/support/tickets/{ticket_id}/messages',
        headers=auth_b,
        json={'message': 'Trying to hijack another ticket.'},
    ).status_code == 404
    assert client.post(f'/api/chat/support/tickets/{ticket_id}/escalate', headers=auth_b).status_code == 404
    assert client.post(
        f'/api/chat/support/tickets/{ticket_id}/appeal',
        headers=auth_b,
        json={'message': 'Trying to appeal another ticket.'},
    ).status_code == 404

    # A regular chat access token is not an admin-panel session.
    assert client.get(
        '/api/chat/admin/support/tickets', headers=auth_a
    ).status_code == 403

    # Storefront users without an admin role are rejected too.
    regular_id = make_user(email='regular_support@example.com', role='customer', name='Regular')
    regular_auth = {
        'Authorization': f"Bearer {mint_token(regular_id, role='customer', type='admin')}"
    }
    assert client.get(
        '/api/chat/admin/support/tickets', headers=regular_auth
    ).status_code == 403


def test_guardian_request_without_login_or_child_data(client):
    created = client.post('/api/chat/support/public-tickets', json={
        'name': 'Example Parent',
        'email': 'guardian@example.com',
        'phone': '',
        'category': 'security',
        'subject': 'Parent or guardian request',
        'description': 'Please review an underage account and explain how to request deletion.',
    })
    assert created.status_code == 200
    number = created.get_json()['data']['ticket_number']
    tracked = client.get(f'/api/chat/support/public-tickets/{number}',
                         query_string={'email': 'guardian@example.com'})
    assert tracked.status_code == 200
    ticket = tracked.get_json()['data']
    assert ticket['category'] == 'security'
    assert ticket['subject'] == 'Parent or guardian request'
    assert 'contact_email' not in ticket


def test_public_grievance_submission_and_tracking(client, db):
    assert client.post('/api/chat/support/public-tickets', json={
        'name': 'Public User',
        'email': 'not-an-email',
        'category': 'harassment',
        'subject': 'Abusive account',
        'description': 'This account is sending abusive messages to minors.',
    }).status_code == 400

    created = client.post('/api/chat/support/public-tickets', json={
        'name': 'Public User',
        'email': 'public.user@example.com',
        'phone': '+91 98650 00304',
        'category': 'harassment',
        'subject': 'Abusive account',
        'description': 'This account is sending abusive messages to minors.',
    })
    assert created.status_code == 200, created.get_json()
    created_data = created.get_json()['data']
    ticket_number = created_data['ticket_number']
    assert ticket_number.startswith('JDLX-')
    assert 'contact_email' not in created_data['ticket']
    row = db.execute(
        "SELECT user_id, contact_email FROM chat_support_tickets WHERE ticket_number = ?",
        (ticket_number,),
    ).fetchone()
    assert row['user_id'] is None
    assert row['contact_email'] == 'public.user@example.com'

    wrong_email = client.get(
        f'/api/chat/support/public-tickets/{ticket_number}?email=other@example.com'
    )
    assert wrong_email.status_code == 404

    tracked = client.get(
        f'/api/chat/support/public-tickets/{ticket_number}?email=PUBLIC.USER@example.com'
    )
    assert tracked.status_code == 200, tracked.get_json()

    lowercase = client.get(
        f'/api/chat/support/public-tickets/{ticket_number.lower()}?email=public.user@example.com'
    )
    assert lowercase.status_code == 200, lowercase.get_json()
    tracked_data = tracked.get_json()['data']
    assert tracked_data['status'] == 'open'
    assert tracked_data['messages'][0]['sender_type'] == 'user'
    assert 'contact_email' not in tracked_data

    assert client.get(f'/api/chat/support/public-tickets/{ticket_number}').status_code == 400
    assert client.get(
        '/api/chat/support/public-tickets/JDLX-000000-FFFFFF?email=public.user@example.com'
    ).status_code == 404


def test_admin_support_filters_and_appeal_rejection(client, db, make_user, mint_token):
    alice = _register(client, 'Filter Alice', 'filter_alice', '9865000305')
    auth = {'Authorization': f"Bearer {alice['chat_token']}"}

    first = _create_ticket(client, auth, category='security', subject='First issue')
    second = _create_ticket(client, auth, category='bug', subject='Second issue')
    escalated = client.post(f"/api/chat/support/tickets/{first['id']}/escalate", headers=auth)
    assert escalated.status_code == 200

    public = client.post('/api/chat/support/public-tickets', json={
        'name': 'Filter Public',
        'email': 'filter.public@example.com',
        'category': 'other',
        'subject': 'Public issue',
        'description': 'A public grievance that is long enough to be valid.',
    })
    assert public.status_code == 200

    admin_id = make_user(email='filter_admin@example.com', role='manager', name='Filter Admin')
    admin_auth = {
        'Authorization': f"Bearer {mint_token(admin_id, role='manager', type='admin')}"
    }

    urgent = client.get(
        '/api/chat/admin/support/tickets?priority=urgent', headers=admin_auth
    )
    assert urgent.status_code == 200, urgent.get_json()
    urgent_ids = [t['id'] for t in urgent.get_json()['data']['tickets']]
    assert urgent_ids == [first['id']]

    search = client.get(
        f"/api/chat/admin/support/tickets?q={second['ticket_number']}", headers=admin_auth
    )
    assert search.status_code == 200, search.get_json()
    search_ids = [t['id'] for t in search.get_json()['data']['tickets']]
    assert search_ids == [second['id']]

    public_search = client.get(
        '/api/chat/admin/support/tickets?q=filter.public@example.com', headers=admin_auth
    )
    assert public_search.status_code == 200, public_search.get_json()
    public_tickets = public_search.get_json()['data']['tickets']
    assert len(public_tickets) == 1
    assert public_tickets[0]['user_id'] is None

    resolved = client.patch(
        f"/api/chat/admin/support/tickets/{second['id']}",
        headers=admin_auth,
        json={'status': 'resolved', 'resolution_note': 'Fixed in the next build.'},
    )
    assert resolved.status_code == 200

    appeal = client.post(
        f"/api/chat/support/tickets/{second['id']}/appeal",
        headers=auth,
        json={'message': 'The bug still happens after the latest update.'},
    )
    assert appeal.status_code == 200

    rejected = client.patch(
        f"/api/chat/admin/support/tickets/{second['id']}",
        headers=admin_auth,
        json={'appeal_decision': 'rejected'},
    )
    assert rejected.status_code == 200, rejected.get_json()
    assert rejected.get_json()['data']['appeal_status'] == 'rejected'
    assert rejected.get_json()['data']['status'] == 'closed'

    no_pending = client.patch(
        f"/api/chat/admin/support/tickets/{second['id']}",
        headers=admin_auth,
        json={'appeal_decision': 'accepted'},
    )
    assert no_pending.status_code == 400

    # Support-admin role is accepted for the ticket inbox.
    support_id = make_user(email='support_role@example.com', role='support_admin', name='Support Role')
    support_auth = {
        'Authorization': f"Bearer {mint_token(support_id, role='support_admin', type='admin')}"
    }
    assert client.get('/api/chat/admin/support/tickets', headers=support_auth).status_code == 200
