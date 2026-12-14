"""Offline migration and restart checks using disposable panel data."""

import json
import os
import secrets
import stat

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
