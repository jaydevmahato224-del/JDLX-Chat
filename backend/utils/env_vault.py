"""Encrypted panel overrides. This module also runs before database and JWT setup.

APP_VAULT_KEY must come from the host. The general secret vault's JWT fallback
cannot be used here because JWT_SECRET is itself a panel-managed value.
"""

import base64
import hmac
import json
import os

from cryptography.fernet import Fernet, InvalidToken

import panel_sync

ENV_OVERRIDE_KEYS = {
    'TURN_URLS': {'label': 'TURN URLs (comma-separated)', 'secret': False, 'restart': False},
    'TURN_SECRET': {'label': 'TURN rotating secret (coturn)', 'secret': True, 'restart': False},
    'TURN_STATIC_AUTH_SECRET': {'label': 'TURN static auth secret', 'secret': True, 'restart': False},
    'TURN_USERNAME': {'label': 'TURN username', 'secret': False, 'restart': False},
    'TURN_CREDENTIAL': {'label': 'TURN credential', 'secret': True, 'restart': False},
    'TURN_TTL': {'label': 'TURN credential TTL seconds (300-86400)', 'secret': False, 'restart': False},
    'ICE_SERVERS_JSON': {'label': 'ICE servers JSON override', 'secret': False, 'restart': False},
    'STUN_URLS': {'label': 'STUN URLs (comma-separated)', 'secret': False, 'restart': False},
    'FCM_SERVICE_ACCOUNT_JSON': {'label': 'Firebase service account JSON', 'secret': True, 'restart': True},
    'FCM_PROJECT_ID': {'label': 'Firebase project ID', 'secret': False, 'restart': True},
    'FCM_SERVICE_ACCOUNT_FILE': {'label': 'Firebase service account file path', 'secret': False, 'restart': True},
    'SUPABASE_URL': {'label': 'Supabase project URL', 'secret': False, 'restart': False},
    'SUPABASE_ANON_KEY': {'label': 'Supabase anon/publishable key', 'secret': True, 'restart': False},
    'SUPABASE_JWT_SECRET': {'label': 'Supabase JWT/service secret (enables private realtime)', 'secret': True, 'restart': False},
    'CHAT_GOOGLE_CLIENT_ID': {'label': 'Google OAuth client ID', 'secret': False, 'restart': False},
    'CHAT_GOOGLE_CLIENT_SECRET': {'label': 'Google OAuth client secret', 'secret': True, 'restart': False},
    'CHAT_GOOGLE_REDIRECT_URI': {'label': 'Google OAuth redirect URI', 'secret': False, 'restart': False},
    'VAPID_PUBLIC_KEY': {'label': 'Web Push VAPID public key', 'secret': False, 'restart': True},
    'VAPID_PRIVATE_KEY': {'label': 'Web Push VAPID private key', 'secret': True, 'restart': True},
    'VAPID_SUBJECT': {'label': 'Web Push VAPID subject', 'secret': False, 'restart': True},
    'CHAT_FRONTEND_URL': {'label': 'Canonical chat frontend URL', 'secret': False, 'restart': True},
    'TURSO_DATABASE_URL': {'label': 'Turso/libSQL database URL', 'secret': False, 'restart': True},
    'TURSO_AUTH_TOKEN': {'label': 'Turso auth token', 'secret': True, 'restart': True},
    'JWT_SECRET': {'label': 'JWT signing secret (rotation signs everyone out)', 'secret': True, 'restart': True},
    'DATABASE_PATH': {'label': 'Local SQLite path', 'secret': False, 'restart': True},
    'FORCE_LOCAL_DB': {'label': 'Force local SQLite (1 or 0)', 'secret': False, 'restart': True},
}

_PREFIX = 'enc:env:v1:'


class VaultError(RuntimeError):
    """Messages must be safe for the panel and boot logs."""


def _cipher(scope):
    master = (os.environ.get('APP_VAULT_KEY') or '').strip()
    if len(master.encode()) < 32 or master == os.environ.get('JWT_SECRET'):
        raise VaultError('Configure a separate, stable APP_VAULT_KEY of at least 32 random bytes on the backend.')
    # Separate the boot cache and each row/column. Copying an authenticated
    # token to another setting or into the other column must fail verification.
    key = hmac.digest(master.encode(), ('jdlx-chat/env/v1/' + scope).encode(), 'sha256')
    return Fernet(base64.urlsafe_b64encode(key))


def encrypt(scope, value):
    if scope == 'env_value/JWT_SECRET' and value == (os.environ.get('APP_VAULT_KEY') or '').strip():
        raise VaultError('JWT_SECRET and APP_VAULT_KEY must be independent.')
    return _PREFIX + _cipher(scope).encrypt(value.encode()).decode('ascii')


def decrypt(scope, token):
    try:
        if not isinstance(token, str) or not token.startswith(_PREFIX):
            raise InvalidToken
        return _cipher(scope).decrypt(token[len(_PREFIX):].encode('ascii')).decode()
    except (InvalidToken, UnicodeError):
        raise VaultError('Cannot authenticate the panel settings. Check APP_VAULT_KEY and the stored data.') from None


def _validate_values(values):
    if not isinstance(values, dict) or any(
        key not in ENV_OVERRIDE_KEYS or not isinstance(value, str) or not value or '\x00' in value
        for key, value in values.items()
    ):
        raise VaultError('Invalid panel settings. Check the stored data.')
    if 'JWT_SECRET' in values and values['JWT_SECRET'] == (os.environ.get('APP_VAULT_KEY') or '').strip():
        raise VaultError('JWT_SECRET and APP_VAULT_KEY must be independent.')
    return values


def write_boot_file(path, values):
    _validate_values(values)
    payload = {'ciphertext': encrypt('boot', json.dumps(values))} if values else {}
    panel_sync.atomic_write(path, json.dumps(payload).encode())


def load_boot_file(path):
    try:
        with open(path, encoding='utf-8') as fh:
            data = json.load(fh)
    except FileNotFoundError:
        return {}
    except (OSError, ValueError):
        raise VaultError('Cannot read the panel boot cache.') from None

    if isinstance(data, dict) and 'ciphertext' in data:
        raw = decrypt('boot', data['ciphertext'])
        try:
            return _validate_values(json.loads(raw))
        except ValueError:
            raise VaultError('Invalid panel boot cache.') from None

    # One-time upgrade of the original flat mapping, before import-time reads.
    values = _validate_values(data)
    if values:
        write_boot_file(path, values)
    return values


def read_values(conn):
    rows = conn.execute('SELECT env_key, env_value FROM admin_env_overrides').fetchall()
    return _validate_values({
        row['env_key']: decrypt('env_value/' + row['env_key'], row['env_value'])
        for row in rows
    })


def migrate_overrides(conn):
    """Verify all tokens before replacing any legacy plaintext. Safe to repeat."""
    rows = conn.execute('SELECT env_key, env_value, previous_value FROM admin_env_overrides').fetchall()
    updates = []
    for row in rows:
        key = row['env_key']
        if key not in ENV_OVERRIDE_KEYS:
            raise VaultError('Unknown setting in the panel override table.')
        fields = []
        for column in ('env_value', 'previous_value'):
            value = row[column]
            scope = column + '/' + key
            if value is None and column == 'previous_value':
                fields.append(None)
            elif isinstance(value, str):
                encrypted = value.startswith('enc:')
                raw = decrypt(scope, value) if encrypted else value
                if column == 'env_value':
                    _validate_values({key: raw})
                fields.append(value if encrypted else encrypt(scope, raw))
            else:
                raise VaultError('Invalid panel settings. Check the stored data.')
        if fields != [row['env_value'], row['previous_value']]:
            updates.append((*fields, key, row['env_value'], row['previous_value']))

    if updates:
        try:
            # Never overwrite a concurrent edit or change the original audit timestamps.
            conn.cursor().executemany(
                """UPDATE admin_env_overrides SET env_value = ?, previous_value = ?
                   WHERE env_key = ? AND env_value = ? AND previous_value IS ?""", updates)
            conn.commit()
        except Exception:
            conn.rollback()
            raise
    return len(updates)
