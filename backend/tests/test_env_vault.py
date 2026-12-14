"""Offline migration and restart checks using disposable panel data."""

import json
import os
import secrets
import stat
import subprocess
import sys

import pytest

import database
import migrations_boot
from utils import env_vault


@pytest.fixture(autouse=True)
def _isolate_vault(monkeypatch, tmp_path):
    monkeypatch.setenv('APP_VAULT_KEY', secrets.token_urlsafe(32))
    monkeypatch.setattr(database, 'ENV_BOOT_FILE', str(tmp_path / 'boot.json'))


def test_pre_worker_migration_is_idempotent_with_current_schema(db, tmp_path, monkeypatch):
    assert database.chat_schema_is_current()
    jwt = secrets.token_urlsafe(32)
    previous = secrets.token_urlsafe(32)
    values = {'JWT_SECRET': jwt, 'ICE_SERVERS_JSON': json.dumps([{'credential': secrets.token_urlsafe(32)}])}
    db.executemany(
        "INSERT INTO admin_env_overrides (env_key, env_value, previous_value, had_previous) VALUES (?, ?, ?, ?)",
        [('JWT_SECRET', jwt, previous, 1), ('ICE_SERVERS_JSON', values['ICE_SERVERS_JSON'], None, 0)],
    )
    db.commit()
    boot = tmp_path / 'boot.json'
    assert migrations_boot.main() == 0
    assert env_vault.read_values(db) == values
    assert env_vault.load_boot_file(boot) == values
    assert stat.S_IMODE(boot.stat().st_mode) == 0o600
    rows = [dict(row) for row in db.execute('SELECT * FROM admin_env_overrides ORDER BY env_key')]
    assert rows[0]['previous_value'] is None
    assert env_vault.decrypt('previous_value/JWT_SECRET', rows[1]['previous_value']) == previous
    for secret in (jwt, previous, values['ICE_SERVERS_JSON'], os.environ['APP_VAULT_KEY']):
        assert secret not in str(rows)
        assert secret not in boot.read_text()

    # The encrypted JWT can itself change without changing the vault key.
    monkeypatch.setenv('JWT_SECRET', jwt)
    assert migrations_boot.main() == 0
    assert rows == [dict(row) for row in db.execute('SELECT * FROM admin_env_overrides ORDER BY env_key')]
    assert env_vault.load_boot_file(boot) == values


def test_legacy_boot_file_converts_atomically_and_rejects_wrong_key(tmp_path, monkeypatch):
    path = tmp_path / 'boot.json'
    token = secrets.token_urlsafe(32)
    values = {'TURSO_AUTH_TOKEN': token, 'TURN_TTL': '600'}
    path.write_text(json.dumps(values))
    assert env_vault.load_boot_file(path) == values
    migrated = path.read_bytes()
    assert token.encode() not in migrated
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert env_vault.load_boot_file(path) == values
    assert path.read_bytes() == migrated
    monkeypatch.setenv('APP_VAULT_KEY', secrets.token_urlsafe(32))
    with pytest.raises(env_vault.VaultError):
        env_vault.load_boot_file(path)
    assert path.read_bytes() == migrated


def test_row_column_binding_and_damaged_tokens():
    secret = secrets.token_urlsafe(32)
    scope = 'env_value/TURN_SECRET'
    token = env_vault.encrypt(scope, secret)
    assert token != env_vault.encrypt(scope, secret)
    assert env_vault.decrypt(scope, token) == secret
    for target, value in [('env_value/JWT_SECRET', token), ('previous_value/TURN_SECRET', token),
                          ('boot', token), (scope, token[:-10]), (scope, secret)]:
        with pytest.raises(env_vault.VaultError) as err:
            env_vault.decrypt(target, value)
        assert secret not in str(err.value)


@pytest.mark.parametrize('invalid_value', ['enc:env:v1:damaged', '', 'invalid\x00setting'])
def test_migration_validates_all_rows_before_writing(db, invalid_value):
    rows = [('TURN_TTL', '450'), ('TURN_SECRET', invalid_value)]
    db.executemany('INSERT INTO admin_env_overrides (env_key, env_value) VALUES (?, ?)', rows)
    db.commit()
    with pytest.raises(env_vault.VaultError):
        env_vault.migrate_overrides(db)
    assert dict(db.execute('SELECT env_key, env_value FROM admin_env_overrides')) == dict(rows)


def test_migration_requires_independent_host_key(db, tmp_path, monkeypatch):
    monkeypatch.setenv('JWT_SECRET', secrets.token_urlsafe(32))
    jwt = secrets.token_urlsafe(32)
    db.execute("INSERT INTO admin_env_overrides (env_key, env_value) VALUES ('JWT_SECRET', ?)", (jwt,))
    db.commit()
    path = tmp_path / 'boot.json'
    original = json.dumps({'JWT_SECRET': jwt})
    path.write_text(original)
    for key in ('', 'too-short', jwt, os.environ['JWT_SECRET']):
        monkeypatch.setenv('APP_VAULT_KEY', key)
        with pytest.raises(env_vault.VaultError):
            env_vault.migrate_overrides(db)
        with pytest.raises(env_vault.VaultError):
            env_vault.load_boot_file(path)
        assert db.execute('SELECT env_value FROM admin_env_overrides').fetchone()[0] == jwt
        assert path.read_text() == original


def test_boot_cache_vault_error_does_not_crash_startup_or_clobber_cache(tmp_path, monkeypatch):
    boot = tmp_path / 'boot.json'
    monkeypatch.setenv('JWT_SECRET', secrets.token_urlsafe(32))
    monkeypatch.setenv('TURN_TTL', '300')
    monkeypatch.setattr(database, '_boot_vault_error', None)
    monkeypatch.setattr(database, '_env_before_boot_overrides', {})

    env_vault.write_boot_file(boot, {'TURN_TTL': '720'})
    sealed = boot.read_bytes()

    bad_keys = [None, '', 'too-short', os.environ['JWT_SECRET'], secrets.token_urlsafe(32)]
    for bad_key in bad_keys:
        with monkeypatch.context() as mp:
            if bad_key is None:
                mp.delenv('APP_VAULT_KEY', raising=False)
            else:
                mp.setenv('APP_VAULT_KEY', bad_key)
            loaded = database._load_runtime_env_overrides_file(_allow_in_pytest=True)
            assert loaded == {}
            assert database._boot_vault_error
            assert os.environ['TURN_TTL'] == '300'
            assert boot.read_bytes() == sealed

    # Restoring the original APP_VAULT_KEY clears the recorded error and loads normally.
    assert database._load_runtime_env_overrides_file(_allow_in_pytest=True) == {'TURN_TTL': '720'}
    assert database._boot_vault_error is None
    assert os.environ['TURN_TTL'] == '720'


def test_migrations_boot_and_startup_refresh_survive_vault_mismatch(db, tmp_path, monkeypatch):
    import admin_control_routes as controls

    boot = tmp_path / 'boot.json'
    encrypted_ttl = env_vault.encrypt('env_value/TURN_TTL', '720')
    db.execute(
        "INSERT INTO admin_env_overrides (env_key, env_value) VALUES ('TURN_TTL', ?)",
        (encrypted_ttl,),
    )
    db.commit()
    env_vault.write_boot_file(boot, {'TURN_TTL': '720'})
    sealed = boot.read_bytes()
    monkeypatch.delenv('TURN_TTL', raising=False)

    for bad_key in (None, secrets.token_urlsafe(32)):
        if bad_key is None:
            monkeypatch.delenv('APP_VAULT_KEY', raising=False)
        else:
            monkeypatch.setenv('APP_VAULT_KEY', bad_key)
        assert migrations_boot.main() == 0
        controls.refresh_env_overrides(startup=True)
        assert 'TURN_TTL' not in os.environ
        assert boot.read_bytes() == sealed
        assert db.execute("SELECT env_value FROM admin_env_overrides WHERE env_key='TURN_TTL'").fetchone()[0] == encrypted_ttl
        with pytest.raises(env_vault.VaultError):
            env_vault.load_boot_file(boot)
        with pytest.raises(env_vault.VaultError):
            env_vault.read_values(db)


def test_real_non_pytest_import_database_survives_boot_vault_mismatch(tmp_path):
    import sqlite3

    boot = tmp_path / 'boot.json'
    sub_db = tmp_path / 'sub.db'
    env_vault.write_boot_file(boot, {'TURN_TTL': '720'})

    encrypted_ttl = env_vault.encrypt('env_value/TURN_TTL', '720')
    seed = sqlite3.connect(str(sub_db))
    try:
        seed.execute(
            """CREATE TABLE IF NOT EXISTS admin_env_overrides (
                env_key TEXT PRIMARY KEY,
                env_value TEXT NOT NULL,
                previous_value TEXT,
                had_previous INTEGER NOT NULL DEFAULT 0,
                updated_by INTEGER,
                updated_at TEXT
            )"""
        )
        seed.execute(
            "INSERT INTO admin_env_overrides (env_key, env_value) VALUES ('TURN_TTL', ?)",
            (encrypted_ttl,),
        )
        seed.commit()
    finally:
        seed.close()

    child_env = {
        key: val
        for key, val in os.environ.items()
        if key not in ('APP_VAULT_KEY', 'PYTEST_CURRENT_TEST')
    }
    child_env['APP_VAULT_KEY'] = ''
    child_env['ENV_BOOT_FILE'] = str(boot)
    child_env['DATABASE_PATH'] = str(sub_db)
    child_env['FORCE_LOCAL_DB'] = '1'
    child_env['JWT_SECRET'] = secrets.token_urlsafe(32)

    backend_dir = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    proc = subprocess.run(
        [
            sys.executable,
            '-c',
            'import database, migrations_boot, chat_app; assert database._boot_vault_error; assert migrations_boot.main() == 0',
        ],
        cwd=backend_dir,
        env=child_env,
        capture_output=True,
        text=True,
        check=False,
    )
    assert proc.returncode == 0, proc.stderr

