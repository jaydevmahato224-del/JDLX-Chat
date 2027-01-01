def test_profile_validation_is_atomic_and_partial_updates_preserve_other_fields(client):
    reg = client.post('/api/chat/auth/register', json={
        'full_name': 'Profile Tester',
        'username': 'profile_edits',
        'phone': '9000023432',
        'password': 'TestPassword123',
        'gender': 'female',
        'date_of_birth': '2000-01-01',
    })
    assert reg.status_code == 201
    auth = {'Authorization': 'Bearer ' + reg.get_json()['data']['chat_token']}

    def edit(fields):
        return client.put('/api/chat/profile', headers=auth, json=fields)

    assert edit({'bio': 'Keep this'}).status_code == 200
    for invalid in ({'username': '  '}, {'username': 123}, {'name': []}, {'name': '  '},
                    {'gender': 'invalid'}, {'gender': {}}, {'profile_image': True}, {'bio': ['invalid']}):
        result = edit({'bio': 'Should not persist', **invalid})
        assert result.status_code == 400
    saved = edit({'name': 'Updated'}).get_json()['data']['user']
    assert saved['name'] == 'Updated'
    assert saved['bio'] == 'Keep this'
    assert saved['username'] == 'profile_edits'
    assert saved['gender'] == 'female'
    assert saved['date_of_birth'] == '2000-01-01'
    assert edit({'bio': ''}).get_json()['data']['user']['bio'] == ''
