"""Admin panel runtime controls: env overrides, maintenance mode,
registration toggle, ads placements, APK overrides, session/media limits.

Every control must default to the exact pre-existing behaviour when unset,
and writes must stay behind the established guards (config-admin for
settings, super-admin for env overrides and rate-limit disabling).
"""

import json
import multiprocessing
import os
import secrets
import stat
import uuid
from urllib.parse import parse_qs, urlparse

import pytest
from utils import env_vault


@pytest.fixture(autouse=True)
def _isolate_panel_files(tmp_path, monkeypatch):
    import admin_control_routes
    import panel_sync

    monkeypatch.setenv('APP_VAULT_KEY', secrets.token_urlsafe(32))
    monkeypatch.setattr(panel_sync, '_prefix', str(tmp_path / 'signal-'))
    monkeypatch.setattr(admin_control_routes, '_env_boot_file_path', lambda: str(tmp_path / 'boot.json'))


def _hdr(make_user, mint_token, role="super_admin", email=None):
    uid = make_user(email=email or f"pc_{uuid.uuid4().hex[:8]}@example.com", role=role, name="Panel Controls Admin")
    return {"Authorization": f"Bearer {mint_token(uid, role=role, type='admin')}"}


def _reset_maintenance_cache():
    import chat_app

    chat_app._MAINTENANCE_CACHE.update({'enabled': False, 'message': '', 'expires_at': 0.0})


def test_registration_toggle_blocks_new_signups_only(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin")

    # Default (no DB row): gate open, validation proceeds as before.
    open_res = client.post("/api/chat/auth/register", json={})
    assert open_res.status_code == 400

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"registration_enabled": False},
    )
    assert saved.status_code == 200, saved.get_json()

    closed = client.post("/api/chat/auth/register", json={})
    assert closed.status_code == 403
    assert closed.get_json()["success"] is False

    closed_mobile = client.post("/api/chat/auth/login-mobile", json={})
    assert closed_mobile.status_code == 403

    # Branding mirrors the gate for the login UI.
    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["registration_enabled"] is False

    # Re-opening restores the historical flow immediately (uncached read).
    reopened = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"registration_enabled": True},
    )
    assert reopened.status_code == 200
    assert client.post("/api/chat/auth/register", json={}).status_code == 400


def test_maintenance_mode_gates_chat_api_but_not_admin(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="admin")
    _reset_maintenance_cache()

    assert client.get("/api/chat/ads-config").status_code == 200

    saved = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": True, "message": "Back soon"},
    )
    assert saved.status_code == 200, saved.get_json()

    blocked = client.get("/api/chat/ads-config")
    assert blocked.status_code == 503
    body = blocked.get_json()
    assert body["maintenance"] is True
    assert body["message"] == "Back soon"

    # Admin panel, health and branding stay reachable to switch it off again.
    assert client.get("/api/chat/admin/settings", headers=headers).status_code == 200
    assert client.get("/health").status_code == 200
    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["maintenance_enabled"] is True
    assert branding["maintenance_message"] == "Back soon"

    off = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": False},
    )
    assert off.status_code == 200
    assert client.get("/api/chat/ads-config").status_code == 200


def test_maintenance_mode_validation_and_guard(client, make_user, mint_token):
    support = _hdr(make_user, mint_token, role="support_admin")
    res = client.post(
        "/api/chat/admin/maintenance-mode", headers=support,
        json={"enabled": True},
    )
    assert res.status_code == 403

    headers = _hdr(make_user, mint_token, role="admin")
    bad = client.post(
        "/api/chat/admin/maintenance-mode", headers=headers,
        json={"enabled": "yes"},
    )
    assert bad.status_code == 400


def test_env_override_runtime_and_restart_keys(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="super_admin")
    mgr = _hdr(make_user, mint_token, role="manager")
    had_turn = 'TURN_URLS' in os.environ
    prev_turn = os.environ.get('TURN_URLS')
    had_jwt = 'JWT_SECRET' in os.environ
    prev_jwt = os.environ.get('JWT_SECRET')
    try:
        # Manager may read masked presence but never write.
        assert client.get("/api/chat/admin/env-overrides", headers=mgr).status_code == 200
        assert client.post(
            "/api/chat/admin/env-overrides", headers=mgr,
            json={"key": "TURN_URLS", "value": "turn:example.com:3478"},
        ).status_code == 403

        # Runtime key: applies immediately via os.environ.
        saved = client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "TURN_URLS", "value": "turn:example.com:3478"},
        )
        assert saved.status_code == 200, saved.get_json()
        assert saved.get_json()["data"]["restart_required"] is False
        assert os.environ.get('TURN_URLS') == "turn:example.com:3478"

        # Restart key: stored + flagged, value never echoed back in full.
        secret = "panel-test-jwt-secret-value"
        saved_jwt = client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "JWT_SECRET", "value": secret},
        )
        assert saved_jwt.status_code == 200, saved_jwt.get_json()
        assert saved_jwt.get_json()["data"]["restart_required"] is True
        assert secret not in str(saved_jwt.get_json())
        assert os.environ.get('JWT_SECRET') == prev_jwt

        listed = client.get("/api/chat/admin/env-overrides", headers=headers).get_json()["data"]["items"]
        by_key = {item["key"]: item for item in listed}
        assert by_key["TURN_URLS"]["source"] == "panel"
        assert by_key["JWT_SECRET"]["masked_value"].endswith(secret[-4:])
        assert secret not in str(listed)

        # Validation
        assert client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "NOPE_KEY", "value": "x"},
        ).status_code == 400
        assert client.post(
            "/api/chat/admin/env-overrides", headers=headers,
            json={"key": "TURN_TTL", "value": "10"},
        ).status_code == 400

        # Delete restores the pre-override environment exactly.
        deleted = client.delete("/api/chat/admin/env-overrides/TURN_URLS", headers=headers)
        assert deleted.status_code == 200
        if had_turn:
            assert os.environ.get('TURN_URLS') == prev_turn
        else:
            assert 'TURN_URLS' not in os.environ
    finally:
        client.delete("/api/chat/admin/env-overrides/TURN_URLS", headers=headers)
        client.delete("/api/chat/admin/env-overrides/JWT_SECRET", headers=headers)
        if had_turn:
            os.environ['TURN_URLS'] = prev_turn
        else:
            os.environ.pop('TURN_URLS', None)
        if had_jwt:
            os.environ['JWT_SECRET'] = prev_jwt
        else:
            os.environ.pop('JWT_SECRET', None)


def test_ads_placements_and_apk_overrides_round_trip(client, make_user, mint_token):
    headers = _hdr(make_user, mint_token, role="super_admin")

    assert client.get("/api/chat/apk-release").get_json() == {}

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "ads_smartlink_url": "https://uplcm.com/4/99887766",
            "ads_inpage_zone": "11223344",
            "apk_version_name": "9.9.9",
            "apk_version_code": 99,
            "apk_min_version_code": 90,
            "apk_force_update": True,
            "apk_download_url": "https://jdlx-chat.vercel.app/downloads/official-chat.apk",
            "support_email": "help@jdlxmobile.in",
        },
    )
    assert saved.status_code == 200, saved.get_json()

    ads = client.get("/api/chat/ads-config").get_json()["data"]
    assert ads["smartlink_url"] == "https://uplcm.com/4/99887766"
    assert ads["inpage_zone"] == "11223344"

    apk = client.get("/api/chat/apk-release")
    assert apk.headers.get("Cache-Control") == "no-store"
    assert apk.get_json() == {
        "versionName": "9.9.9",
        "versionCode": 99,
        "minSupportedVersionCode": 90,
        "forceUpdate": True,
        "downloadUrl": "https://jdlx-chat.vercel.app/downloads/official-chat.apk",
    }

    branding = client.get("/api/chat/branding").get_json()["data"]
    assert branding["support_email"] == "help@jdlxmobile.in"

    # Invalid placements are rejected and never written.
    bad = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"ads_smartlink_url": "https://evil.example.com/4/1"},
    )
    assert bad.status_code == 400
    bad_zone = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"ads_inpage_zone": "12a34"},
    )
    assert bad_zone.status_code == 400
    assert client.get("/api/chat/ads-config").get_json()["data"]["inpage_zone"] == "11223344"


def test_session_media_and_ratelimit_controls(client, make_user, mint_token):
    import chat_routes

    headers = _hdr(make_user, mint_token, role="super_admin")
    mgr = _hdr(make_user, mint_token, role="manager")

    # Defaults are the historical constants.
    assert chat_routes._access_token_ttl_seconds() == 24 * 3600
    assert chat_routes._media_limit_bytes('image') == 32 * 1024 * 1024
    assert chat_routes._rate_limits_disabled() is False

    saved = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "session_access_ttl_hours": 2,
            "session_refresh_ttl_days": 30,
            "media_image_max_mb": 5,
            "rate_limits_disabled": True,
        },
    )
    assert saved.status_code == 200, saved.get_json()
    assert chat_routes._access_token_ttl_seconds() == 2 * 3600
    assert chat_routes._refresh_token_ttl_seconds() == 30 * 86400
    assert chat_routes._media_limit_bytes('image') == 5 * 1024 * 1024
    assert chat_routes._rate_limits_disabled() is True

    # With limits disabled the DB-backed limiter allows everything.
    for _ in range(5):
        assert chat_routes.check_chat_rate_limit("panel_ctrl_probe", "user_1") is True

    # A manager (config-admin) may not disable rate limits.
    denied = client.post(
        "/api/chat/admin/settings", headers=mgr,
        json={"rate_limits_disabled": True},
    )
    assert denied.status_code == 403

    # Out-of-range values rejected, previous values untouched.
    bad = client.post(
        "/api/chat/admin/settings", headers=headers,
        json={"media_image_max_mb": 99},
    )
    assert bad.status_code == 400
    assert chat_routes._media_limit_bytes('image') == 5 * 1024 * 1024

    # Restore defaults so later module-level readers see historical values.
    client.post(
        "/api/chat/admin/settings", headers=headers,
        json={
            "session_access_ttl_hours": 24,
            "session_refresh_ttl_days": 90,
            "media_image_max_mb": 32,
            "rate_limits_disabled": False,
        },
    )


def _panel_reader(pipe, signal_prefix):
    """A second process with independent Flask globals and warm caches."""
    import panel_sync

    panel_sync._prefix = signal_prefix
    from chat_app import app

    reader = app.test_client()
    while path := pipe.recv():
        res = reader.get(path)
        if path == '/login/google':
            result = parse_qs(urlparse(res.location).query)['client_id'][0]
        else:
            result = res.get_json().get('message') if res.status_code == 503 else None
        pipe.send((res.status_code, result, os.environ.get('TURN_TTL'), os.environ.get('FCM_PROJECT_ID')))


def test_changes_reach_another_worker_on_its_next_request(client, make_user, mint_token, monkeypatch, tmp_path):
    import database
    import panel_sync

    headers = _hdr(make_user, mint_token)
    monkeypatch.setenv('WEB_CONCURRENCY', '2')
    monkeypatch.setenv('DATABASE_PATH', database.DATABASE_PATH)
    monkeypatch.setenv('FORCE_LOCAL_DB', '1')
    monkeypatch.setenv('DISABLE_RECONNECT_SCHEDULER', '1')
    monkeypatch.setenv('CHAT_GOOGLE_CLIENT_ID', 'host-client')
    monkeypatch.setenv('FCM_PROJECT_ID', 'host-project')
    monkeypatch.delenv('TURN_TTL', raising=False)

    context = multiprocessing.get_context('spawn')
    parent, child = context.Pipe()
    worker = context.Process(target=_panel_reader, args=(child, panel_sync._prefix))
    worker.start()
    child.close()

    def read(path='/api/chat/ads-config'):
        parent.send(path)
        assert parent.poll(20), 'Second worker did not answer'
        return parent.recv()

    def post(path, **data):
        res = client.post('/api/chat/admin/' + path, headers=headers, json=data)
        assert res.status_code == 200

    def remove(path):
        assert client.delete('/api/chat/admin/' + path, headers=headers).status_code == 200

    try:
        assert read() == (200, None, None, 'host-project')
        assert read('/login/google')[1] == 'host-client'
        post('env-overrides', key='CHAT_GOOGLE_CLIENT_ID', value='panel-client')
        assert read('/login/google')[1] == 'panel-client'
        post('env-overrides', key='CHAT_GOOGLE_CLIENT_ID', value='edited-client')
        assert read('/login/google')[1] == 'edited-client'
        post('env-overrides', key='TURN_TTL', value='450')
        assert read()[2] == '450'
        post('env-overrides', key='FCM_PROJECT_ID', value='next-project')
        assert read()[3] == os.environ['FCM_PROJECT_ID'] == 'host-project'
        boot = tmp_path / 'boot.json'
        assert 'next-project' not in boot.read_text()
        assert env_vault.load_boot_file(boot)['FCM_PROJECT_ID'] == 'next-project'
        assert stat.S_IMODE(boot.stat().st_mode) == 0o600
        remove('env-overrides/CHAT_GOOGLE_CLIENT_ID')
        assert read('/login/google')[1] == 'host-client'
        remove('env-overrides/TURN_TTL')
        assert read()[2] is None
        remove('env-overrides/FCM_PROJECT_ID')
        assert json.loads(boot.read_text()) == {}

        # Neither process drops its cache by hand or waits out the 15s TTL.
        post('maintenance-mode', enabled=True, message='First')
        assert read()[:2] == (503, 'First')
        post('settings', construction_mode_message='Second')
        assert read()[:2] == (503, 'Second')
        post('maintenance-mode', enabled=False)
        assert read()[0] == 200
        post('system-settings', key='construction_mode', value='true')
        assert read()[:2] == (503, 'Second')
        remove('system-settings/construction_mode')
        assert read()[0] == 200
    finally:
        if worker.is_alive():
            parent.send(None)
        parent.close()
        worker.join(5)
        if worker.is_alive():
            worker.terminate()
            worker.join()
    assert worker.exitcode == 0


def test_env_refresh_keeps_last_snapshot_and_reconciles_missed_signals(client, db, monkeypatch, caplog):
    import admin_control_routes as controls
    import panel_sync

    monkeypatch.setenv('TURN_TTL', '')
    monkeypatch.setattr(controls, '_runtime_previous', {})
    monkeypatch.setattr(controls, '_env_refresh_at', 0)
    monkeypatch.setattr(controls, '_env_revision', None)
    db.execute("INSERT INTO admin_env_overrides (env_key, env_value) VALUES ('TURN_TTL', ?)",
               (env_vault.encrypt('env_value/TURN_TTL', '600'),))
    db.commit()
    controls.refresh_env_overrides()
    assert os.environ['TURN_TTL'] == '600'

    damaged = 'enc:env:v1:' + secrets.token_urlsafe(32)
    db.execute("UPDATE admin_env_overrides SET env_value=? WHERE env_key='TURN_TTL'", (damaged,))
    db.commit()
    panel_sync.invalidate('env')
    controls.refresh_env_overrides()
    assert os.environ['TURN_TTL'] == '600'
    assert 'Could not authenticate' in caplog.text
    assert damaged not in caplog.text

    calls = []
    with monkeypatch.context() as patch:
        def unavailable():
            calls.append(True)
            raise RuntimeError('database unavailable')

        patch.setattr(controls, 'get_db', unavailable)
        controls.refresh_env_overrides()
        assert not calls  # The unchanged warm path makes no DB round trip.
        panel_sync.invalidate('env')
        controls.refresh_env_overrides()
        assert len(calls) == 1
        assert os.environ['TURN_TTL'] == '600'

    db.execute("DELETE FROM admin_env_overrides WHERE env_key = 'TURN_TTL'")
    db.commit()
    # No notification. Simulate the retry deadline without sleeping.
    monkeypatch.setattr(controls, '_env_refresh_at', 0)
    controls.refresh_env_overrides()
    assert os.environ['TURN_TTL'] == ''


def test_overlapping_worker_edits_keep_latest_boot_snapshot(client, db, monkeypatch, tmp_path):
    import admin_control_routes as controls
    import panel_sync

    monkeypatch.setenv('TURN_TTL', '300')
    monkeypatch.setattr(controls, '_runtime_previous', {})
    db.execute("INSERT INTO admin_env_overrides (env_key, env_value) VALUES ('TURN_TTL', ?)",
               (env_vault.encrypt('env_value/TURN_TTL', '450'),))
    db.commit()
    boot = tmp_path / 'boot.json'
    write = panel_sync.atomic_write

    def delayed_write(path, data):
        if path == str(boot) and not boot.exists():
            # A second commit overtakes this worker after SELECT but before replace.
            db.execute("UPDATE admin_env_overrides SET env_value=? WHERE env_key='TURN_TTL'",
                       (env_vault.encrypt('env_value/TURN_TTL', '600'),))
            db.commit()
            panel_sync.invalidate('env')
        write(path, data)

    monkeypatch.setattr(panel_sync, 'atomic_write', delayed_write)
    controls._publish_env_change(db, 'TURN_TTL', '450')
    assert env_vault.load_boot_file(boot) == {'TURN_TTL': '600'}
    assert os.environ['TURN_TTL'] == '600'


def test_env_storage_encrypts_both_columns_and_boot_cache(client, db, make_user, mint_token, tmp_path, monkeypatch):
    headers = _hdr(make_user, mint_token)
    url = '/api/chat/admin/env-overrides'
    original, first, edited = (secrets.token_urlsafe(32) for _ in range(3))
    monkeypatch.setenv('TURN_SECRET', original)
    boot = tmp_path / 'boot.json'

    def save(value):
        result = client.post(url, headers=headers, json={'key': 'TURN_SECRET', 'value': value})
        assert result.status_code == 200
        assert result.get_json()['data']['masked_value'].endswith(value[-4:])
        assert os.environ['TURN_SECRET'] == value
        row = db.execute("SELECT * FROM admin_env_overrides WHERE env_key='TURN_SECRET'").fetchone()
        assert env_vault.decrypt('env_value/TURN_SECRET', row['env_value']) == value
        assert env_vault.decrypt('previous_value/TURN_SECRET', row['previous_value']) == original
        assert env_vault.load_boot_file(boot) == {'TURN_SECRET': value}
        audit = db.execute("SELECT description FROM admin_audit_logs WHERE action_type='ADMIN_ENV_OVERRIDE_SET'").fetchall()
        assert audit
        listed = client.get(url, headers=headers).get_json()['data']['items']
        item = next(entry for entry in listed if entry['key'] == 'TURN_SECRET')
        assert item['masked_value'].endswith(value[-4:])
        surfaces = [str(dict(row)), boot.read_text(), str(listed), str(result.get_json()), str([r[0] for r in audit])]
        for text in surfaces:
            assert all(secret not in text for secret in (first, edited, original, os.environ['APP_VAULT_KEY']))
        return row

    before = save(first)
    after = save(edited)
    assert after['previous_value'] == before['previous_value']
    assert client.delete(url + '/TURN_SECRET', headers=headers).status_code == 200
    assert os.environ['TURN_SECRET'] == original
    assert env_vault.load_boot_file(boot) == {}


def test_env_writes_fail_closed_when_key_is_unavailable(client, db, make_user, mint_token, tmp_path, monkeypatch):
    headers = _hdr(make_user, mint_token)
    url = '/api/chat/admin/env-overrides'
    value = secrets.token_urlsafe(32)
    payload = {'key': 'VAPID_PRIVATE_KEY', 'value': value}
    boot = tmp_path / 'boot.json'
    with monkeypatch.context() as patch:
        patch.delenv('APP_VAULT_KEY')
        missing = client.post(url, headers=headers, json=payload)
        assert missing.status_code == 503
        assert 'APP_VAULT_KEY' in missing.get_json()['message']
        assert db.execute("SELECT COUNT(*) FROM admin_env_overrides").fetchone()[0] == 0
        assert not boot.exists()

    assert client.post(url, headers=headers, json=payload).status_code == 200
    saved = boot.read_bytes()
    stored = db.execute('SELECT env_value FROM admin_env_overrides').fetchone()[0]
    monkeypatch.setenv('APP_VAULT_KEY', secrets.token_urlsafe(32))
    for res in (client.get(url, headers=headers), client.post(url, headers=headers, json=payload),
                client.delete(url + '/VAPID_PRIVATE_KEY', headers=headers)):
        assert res.status_code == 503
        assert value not in res.get_data(as_text=True)
        assert stored not in res.get_data(as_text=True)
    assert db.execute('SELECT env_value FROM admin_env_overrides').fetchone()[0] == stored
    assert boot.read_bytes() == saved
    with pytest.raises(env_vault.VaultError):
        env_vault.load_boot_file(boot)
