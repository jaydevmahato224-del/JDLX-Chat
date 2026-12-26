"""Official Chat push delivery: Web Push (VAPID) + native FCM.

The chat service is a standalone deployment with its own ``chat_users``
identity, so pushes are read from the chat-scoped tables only:

  * ``chat_push_subscriptions`` — browser Web Push subscriptions
  * ``chat_push_tokens``        — FCM device tokens from the packaged app

Both senders are best-effort: they never raise to the request handler, and the
callers already run them on daemon threads. A push failure is logged and the
row is removed only when the provider says it is permanently gone (HTTP 404 /
410 for web push, ``UNREGISTERED``/``INVALID_ARGUMENT`` for FCM).

Configuration is read from the environment because Railway/Render inject it at
runtime:

Web Push (VAPID)
  CHAT_VAPID_PUBLIC_KEY / VAPID_PUBLIC_KEY
  CHAT_VAPID_PRIVATE_KEY / VAPID_PRIVATE_KEY   (base64url, PEM or a file path)
  CHAT_VAPID_SUBJECT / VAPID_SUBJECT           (defaults to a mailto claim)

Native push (FCM HTTP v1)
  FCM_SERVICE_ACCOUNT_JSON / FIREBASE_SERVICE_ACCOUNT_JSON /
  GOOGLE_SERVICE_ACCOUNT_JSON (raw or base64 JSON), or
  FCM_SERVICE_ACCOUNT_FILE / GOOGLE_APPLICATION_CREDENTIALS (file path)
  FCM_PROJECT_ID (optional; falls back to the service account's project_id)
"""

import base64
from concurrent.futures import ThreadPoolExecutor
import json
import logging
import os
import threading
import time

import requests
from requests.adapters import HTTPAdapter

try:
    from pywebpush import WebPushException, webpush
    _WEBPUSH_AVAILABLE = True
except ImportError:  # pragma: no cover - dependency is in requirements.txt
    WebPushException = Exception
    webpush = None
    _WEBPUSH_AVAILABLE = False

try:
    from google.auth.transport.requests import Request as GoogleAuthRequest
    from google.oauth2 import service_account as google_service_account
    _GOOGLE_AUTH_AVAILABLE = True
except ImportError:  # pragma: no cover - dependency is in requirements.txt
    GoogleAuthRequest = None
    google_service_account = None
    _GOOGLE_AUTH_AVAILABLE = False

try:
    from cryptography.hazmat.primitives import serialization as crypto_serialization
    from cryptography.hazmat.primitives.asymmetric import ec as crypto_ec
    _CRYPTO_AVAILABLE = True
except ImportError:  # pragma: no cover - pywebpush already depends on it
    crypto_serialization = None
    crypto_ec = None
    _CRYPTO_AVAILABLE = False

logger = logging.getLogger(__name__)

FCM_SCOPE = 'https://www.googleapis.com/auth/firebase.messaging'
FCM_ENDPOINT = 'https://fcm.googleapis.com/v1/projects/{project_id}/messages:send'
DEFAULT_VAPID_SUBJECT = 'mailto:jdlxofficial@gmail.com'
DEFAULT_TAG = 'jdlx-chat'
REQUEST_TIMEOUT_SECONDS = 10


def _env(*names):
    """First non-empty environment value among ``names``."""
    for name in names:
        value = os.environ.get(name)
        if value and value.strip():
            return value.strip()
    return ''


def _normalize_pem(value):
    """Turn an escaped PEM string or a file path into usable key material."""
    if not value:
        return ''
    if os.path.exists(value):
        try:
            with open(value, 'r', encoding='utf-8') as handle:
                return handle.read().strip()
        except OSError:
            return value
    if '\\n' in value and 'BEGIN' in value:
        return value.replace('\\n', '\n')
    return value


VAPID_SUBJECT = (
    _env('CHAT_VAPID_SUBJECT', 'VAPID_SUBJECT', 'VAPID_CLAIMS_SUB') or DEFAULT_VAPID_SUBJECT
)

_vapid_lock = threading.Lock()
_vapid_cache = None  # (public_key, private_key); (None, None) when unavailable


def _generate_vapid_keypair():
    """Create a P-256 keypair in the raw base64url format pywebpush expects."""
    if not (_CRYPTO_AVAILABLE and _WEBPUSH_AVAILABLE):
        return None
    private_key = crypto_ec.generate_private_key(crypto_ec.SECP256R1())
    raw_private = base64.urlsafe_b64encode(
        private_key.private_numbers().private_value.to_bytes(32, 'big')
    ).rstrip(b'=').decode('ascii')
    raw_public = base64.urlsafe_b64encode(
        private_key.public_key().public_bytes(
            crypto_serialization.Encoding.X962,
            crypto_serialization.PublicFormat.UncompressedPoint,
        )
    ).rstrip(b'=').decode('ascii')
    return raw_public, raw_private


def _load_stored_vapid_keys():
    """Read the shared keypair persisted in the chat database, if any."""
    try:
        from database import get_db

        conn = get_db()
        try:
            row = conn.cursor().execute(
                'SELECT public_key, private_key FROM chat_vapid_keys WHERE id = 1'
            ).fetchone()
            if row:
                return row['public_key'], row['private_key']
        finally:
            conn.close()
    except Exception as exc:
        logger.warning('Chat VAPID: could not read stored keys: %s', exc)
    return None, None


def _store_vapid_keys(public_key, private_key):
    try:
        from database import get_db

        conn = get_db()
        try:
            conn.cursor().execute(
                'INSERT OR IGNORE INTO chat_vapid_keys (id, public_key, private_key) VALUES (1, ?, ?)',
                (public_key, private_key),
            )
            conn.commit()
        finally:
            conn.close()
    except Exception as exc:
        logger.warning('Chat VAPID: could not persist generated keys: %s', exc)


def _resolve_vapid_keys():
    """Return (public, private), preferring env then DB, else generate once.

    Railway deployments previously required manually setting VAPID env vars;
    without them the app showed "push notifications are not configured on the
    server". Persisting an auto-generated pair removes that setup step while
    still letting env vars override the stored key.
    """
    global _vapid_cache
    if _vapid_cache is not None:
        return _vapid_cache

    with _vapid_lock:
        if _vapid_cache is not None:
            return _vapid_cache

        public_key = _env('CHAT_VAPID_PUBLIC_KEY', 'VAPID_PUBLIC_KEY', 'WEB_PUSH_VAPID_PUBLIC_KEY')
        private_key = _normalize_pem(
            _env('CHAT_VAPID_PRIVATE_KEY', 'VAPID_PRIVATE_KEY', 'WEB_PUSH_VAPID_PRIVATE_KEY')
        )
        if not (public_key and private_key):
            public_key, private_key = _load_stored_vapid_keys()

        if not (public_key and private_key):
            generated = _generate_vapid_keypair()
            if generated:
                _store_vapid_keys(*generated)
                # Another worker may have won the insert race; read it back so
                # every process signs with the same key.
                stored_public, stored_private = _load_stored_vapid_keys()
                public_key, private_key = (
                    (stored_public, stored_private)
                    if stored_public and stored_private
                    else generated
                )

        _vapid_cache = (public_key or None, private_key or None)
        return _vapid_cache


def is_chat_vapid_enabled():
    public_key, private_key = _resolve_vapid_keys()
    return bool(_WEBPUSH_AVAILABLE and public_key and private_key)


def get_chat_vapid_public_key():
    """Browser subscribe key; ``None`` when Web Push is not configured."""
    public_key, _ = _resolve_vapid_keys()
    return public_key or None


# ─────────────────────────────── Web Push (VAPID) ───────────────────────────────

def _load_push_subscriptions(chat_user_id, limit=10):
    from database import get_db

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, endpoint, p256dh, auth
               FROM chat_push_subscriptions
               WHERE chat_user_id = ?
               ORDER BY updated_at DESC, id DESC
               LIMIT ?""",
            (chat_user_id, limit)
        )
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


def _delete_push_subscription(subscription_id):
    from database import get_db

    conn = get_db()
    try:
        conn.cursor().execute(
            'DELETE FROM chat_push_subscriptions WHERE id = ?', (subscription_id,)
        )
        conn.commit()
    finally:
        conn.close()


_VAPID_MISMATCH_MARKERS = (
    'vapidpkhashmismatch',  # provider reason: VapidPkHashMismatch
    'vapid credentials do not correspond',
    'do not correspond to the credentials',
)


def _is_vapid_key_mismatch(exc):
    """True when the push provider rejected the VAPID key itself.

    That means the stored subscription was created with a different key (the
    server rotated its keypair, or env vars now disagree with the DB row). It
    can never be delivered to again, so it must be pruned instead of logging a
    warning on every event forever.
    """
    response = getattr(exc, 'response', None)
    body = ''
    try:
        body = getattr(response, 'text', '') or ''
    except Exception:
        body = ''
    text = f"{body} {exc}".lower()
    return any(marker in text for marker in _VAPID_MISMATCH_MARKERS)


def send_chat_push(chat_user_id, title, body, url='/chat', tag=None, extra=None, ttl=None, urgency=None):
    """Send a Web Push to every browser registered by ``chat_user_id``.

    ``extra`` adds fields to the notification payload (e.g. ``requireInteraction``
    for an incoming call) that public/sw.js knows how to read.

    ``ttl`` (seconds) bounds how long the push service may hold the message
    for an unreachable device. ``None`` keeps the pywebpush default (0) so
    ordinary chat messages behave exactly as before; call pushes pass a
    short TTL so a ring can never be delivered long after the call ended.

    ``urgency`` (``"high"``/``"normal"``/``"low"``/``"very-low"``) tells the
    push service to deliver promptly even while the device is idle. ``None``
    (the default) leaves pywebpush's default in place, so ordinary chat
    messages behave exactly as before; only call pushes pass ``"high"``.

    Returns the number of subscriptions the push provider accepted.
    """
    public_key, private_key = _resolve_vapid_keys()
    if not (_WEBPUSH_AVAILABLE and public_key and private_key):
        return 0

    try:
        subscriptions = _load_push_subscriptions(chat_user_id)
    except Exception as exc:
        logger.warning('Chat web push: could not load subscriptions for %s: %s', chat_user_id, exc)
        return 0

    if not subscriptions:
        return 0

    payload_data = {
        'title': title,
        'body': body,
        'url': url,
        'tag': tag or DEFAULT_TAG,
        'icon': '/logo192.png',
    }
    if isinstance(extra, dict):
        for key, value in extra.items():
            if value is not None:
                payload_data[str(key)] = value
    payload = json.dumps(payload_data)

    sent = 0
    for sub in subscriptions:
        try:
            # Built as a dict so the Urgency header is only ever sent when a
            # caller explicitly asked for it — every other push keeps the
            # exact pywebpush call it has always made. pywebpush 2.x has no
            # `urgency` parameter (passing one raises TypeError, which the
            # except below would swallow into a silent no-delivery); RFC
            # 8030 urgency travels as a plain HTTP header instead.
            webpush_kwargs = {
                'subscription_info': {
                    'endpoint': sub['endpoint'],
                    'keys': {'p256dh': sub['p256dh'], 'auth': sub['auth']},
                },
                'data': payload,
                'vapid_private_key': private_key,
                'vapid_claims': {'sub': VAPID_SUBJECT},
                'timeout': REQUEST_TIMEOUT_SECONDS,
                'ttl': ttl or 0,
            }
            if urgency:
                webpush_kwargs['headers'] = {'Urgency': urgency}
            webpush(**webpush_kwargs)
            sent += 1
        except WebPushException as exc:
            status_code = getattr(getattr(exc, 'response', None), 'status_code', None)
            vapid_mismatch = _is_vapid_key_mismatch(exc)
            if status_code in (404, 410) or vapid_mismatch:
                # Gone for good: the browser unsubscribed, the endpoint expired,
                # or the subscription was created with a different VAPID key.
                # Prune it so the client's next subscribe registers the current
                # key instead of failing on every future push.
                try:
                    _delete_push_subscription(sub['id'])
                except Exception as cleanup_err:
                    logger.warning('Chat web push: stale subscription cleanup failed: %s', cleanup_err)
                if vapid_mismatch and status_code not in (404, 410):
                    logger.warning(
                        'Chat web push: pruned subscription %s created with a stale VAPID key (%s)',
                        sub['id'], status_code,
                    )
            else:
                logger.warning('Chat web push failed (%s): %s', status_code, exc)
        except Exception as exc:
            logger.warning('Chat web push error: %s', exc)
    return sent


# ─────────────────────────────── Native push (FCM) ──────────────────────────────

_fcm_credentials = None
_fcm_credentials_key = None
_fcm_sa_cache = None
_fcm_sa_cache_key = None
_fcm_lock = threading.Lock()
_fcm_refresh_lock = threading.Lock()
_fcm_http_session = None
_fcm_session_lock = threading.Lock()
_FCM_OAUTH_TIMEOUT_SECONDS = 5.0
_call_web_push_pool = None
_call_web_push_pool_lock = threading.Lock()


def get_fcm_http_session():
    """Return a shared, pooled ``requests.Session`` for FCM HTTP v1 calls."""
    global _fcm_http_session
    session = _fcm_http_session
    if session is not None:
        return session
    with _fcm_session_lock:
        if _fcm_http_session is None:
            session = requests.Session()
            adapter = HTTPAdapter(pool_connections=4, pool_maxsize=8)
            session.mount('https://', adapter)
            session.mount('http://', adapter)
            _fcm_http_session = session
        return _fcm_http_session


def _get_call_web_push_pool():
    """Isolated pool for call Web Push twins so FCM never waits behind dead web endpoints."""
    global _call_web_push_pool
    pool = _call_web_push_pool
    if pool is not None:
        return pool
    with _call_web_push_pool_lock:
        if _call_web_push_pool is None:
            _call_web_push_pool = ThreadPoolExecutor(
                max_workers=4,
                thread_name_prefix='jdlx-call-webpush',
            )
        return _call_web_push_pool


def _make_fcm_auth_request():
    """Build a google-auth Request wrapper enforcing a short HTTP timeout."""
    base_req = GoogleAuthRequest(session=get_fcm_http_session())

    def _bounded_request(url, method='GET', body=None, headers=None, timeout=None, **kwargs):
        eff_timeout = _FCM_OAUTH_TIMEOUT_SECONDS if timeout is None else min(float(timeout), _FCM_OAUTH_TIMEOUT_SECONDS)
        return base_req(url, method=method, body=body, headers=headers, timeout=eff_timeout, **kwargs)

    return _bounded_request


def _load_fcm_service_account():
    """Parse and cache FCM service-account credentials, invalidating on env or file change."""
    global _fcm_sa_cache, _fcm_sa_cache_key

    env_raw = _env(
        'FCM_SERVICE_ACCOUNT_JSON',
        'FIREBASE_SERVICE_ACCOUNT_JSON',
        'GOOGLE_SERVICE_ACCOUNT_JSON',
        'GOOGLE_SERVICE_ACCOUNT',
    )
    project_override = _env('FCM_PROJECT_ID') or ''
    file_path = ''
    file_mtime_ns = None
    if not env_raw:
        file_path = _env('FCM_SERVICE_ACCOUNT_FILE', 'GOOGLE_APPLICATION_CREDENTIALS') or ''
        if file_path and os.path.exists(file_path):
            try:
                file_mtime_ns = os.stat(file_path).st_mtime_ns
            except OSError:
                file_mtime_ns = None
        else:
            return None

    cache_key = (env_raw or '', file_path, file_mtime_ns, project_override)
    with _fcm_lock:
        if _fcm_sa_cache is not None and _fcm_sa_cache_key == cache_key:
            return dict(_fcm_sa_cache)

    raw = env_raw
    if not raw and file_path:
        try:
            with open(file_path, 'r', encoding='utf-8') as handle:
                raw = handle.read().strip()
        except OSError as exc:
            logger.warning('Chat FCM: could not read service account file: %s', exc)
            return None
    if not raw:
        return None

    try:
        data = json.loads(raw)
    except ValueError:
        # Some hosts only allow a single-line env value: accept base64 JSON.
        try:
            data = json.loads(base64.b64decode(raw))
        except Exception:
            logger.warning('Chat FCM: service account JSON could not be parsed')
            return None

    if not isinstance(data, dict):
        return None
    project_id = str(data.get('project_id') or project_override or '').strip()
    if not project_id:
        logger.warning('Chat FCM: service account is missing project_id')
        return None
    if not data.get('project_id'):
        data['project_id'] = project_id
    with _fcm_lock:
        _fcm_sa_cache = dict(data)
        _fcm_sa_cache_key = cache_key
    return data


def is_chat_fcm_configured():
    """True when this deployment can actually send native (FCM) pushes.

    The Android app has no fallback: without a service account every device
    push is dropped (``send_chat_device_push`` just returns 0). Exposing this
    lets the app report "server push not configured" instead of claiming
    notifications are active while nothing can ever arrive.
    """
    try:
        return bool(_load_fcm_service_account())
    except Exception:
        return False


def get_chat_fcm_project_id():
    """Firebase project the FCM service account belongs to, or None.

    Must match the ``project_id`` baked into the APK's google-services.json:
    a service account from another project returns 404 for every device token,
    so the send loop prunes it and the phone silently stops receiving pushes.
    """
    try:
        account = _load_fcm_service_account()
    except Exception:
        return None
    if not account:
        return None
    project_id = str(account.get('project_id') or '').strip()
    return project_id or None


def _get_fcm_access_token(service_account):
    global _fcm_credentials, _fcm_credentials_key

    if not _GOOGLE_AUTH_AVAILABLE:
        raise RuntimeError('google-auth is not installed')

    key = service_account.get('client_email') or service_account.get('project_id')
    with _fcm_lock:
        if _fcm_credentials is None or _fcm_credentials_key != key:
            _fcm_credentials = google_service_account.Credentials.from_service_account_info(
                service_account, scopes=[FCM_SCOPE]
            )
            _fcm_credentials_key = key
        credentials = _fcm_credentials
        if credentials.valid and not credentials.expired and credentials.token:
            return credentials.token

    # Refresh outside _fcm_lock with a short timeout so a slow OAuth endpoint
    # never stalls threads reading an already-valid token or blocks for 120s.
    with _fcm_refresh_lock:
        # Re-read under _fcm_lock in case another thread rotated or rebuilt
        # _fcm_credentials while we were waiting on _fcm_refresh_lock.
        with _fcm_lock:
            if _fcm_credentials is None or _fcm_credentials_key != key:
                _fcm_credentials = google_service_account.Credentials.from_service_account_info(
                    service_account, scopes=[FCM_SCOPE]
                )
                _fcm_credentials_key = key
            credentials = _fcm_credentials
            if credentials.valid and not credentials.expired and credentials.token:
                return credentials.token
        credentials.refresh(_make_fcm_auth_request())
        return credentials.token


class FcmTokenInvalid(Exception):
    """The provider rejected the device token; it should be deleted."""


_fcm_unconfigured_warned = False

# FCM HTTP v1 rejects the entire message (400 INVALID_ARGUMENT) when the data
# payload uses a reserved key, so a chat push carrying `message_type` never
# reached the APK while the identical Web Push payload (no reserved keys) kept
# working in the PWA. `message_type` is the one reserved key this backend
# genuinely needs (media labels), so it is renamed instead of dropped.
_FCM_RESERVED_DATA_KEYS = frozenset({'from', 'message_type'})
_FCM_RESERVED_DATA_PREFIXES = ('google.', 'gcm.notification.')
_FCM_DATA_KEY_ALIASES = {'message_type': 'chat_message_type'}


def _sanitize_fcm_data_key(key):
    """Return a data key FCM will accept, or None when it must be dropped."""
    normalized = str(key or '').strip()
    if not normalized:
        return None
    alias = _FCM_DATA_KEY_ALIASES.get(normalized)
    if alias:
        return alias
    lowered = normalized.lower()
    if lowered in _FCM_RESERVED_DATA_KEYS:
        return None
    if lowered.startswith(_FCM_RESERVED_DATA_PREFIXES):
        return None
    return normalized


def _normalize_fcm_notification_priority(value):
    """Map shorthand priority labels to FCM HTTP v1 NotificationPriority enums."""
    raw = str(value or '').strip().upper()
    mapping = {
        'MIN': 'PRIORITY_MIN',
        'LOW': 'PRIORITY_LOW',
        'DEFAULT': 'PRIORITY_DEFAULT',
        'HIGH': 'PRIORITY_HIGH',
        'MAX': 'PRIORITY_MAX',
    }
    if raw in mapping:
        return mapping[raw]
    if raw in mapping.values() or raw == 'PRIORITY_UNSPECIFIED':
        return raw
    return 'PRIORITY_HIGH'


def _normalize_fcm_visibility(value):
    """Map visibility strings to FCM HTTP v1 AndroidNotification.Visibility enums."""
    raw = str(value or '').strip().upper()
    if raw in ('PUBLIC', 'PRIVATE', 'SECRET'):
        return raw
    return 'PUBLIC'


def _is_fcm_token_error(status_code, error_payload):
    """True only when FCM says the device registration token itself is gone/bad.

    Never treat request-schema or payload-validation 400 errors as a bad token,
    otherwise a server payload mistake would wipe valid device tokens from DB.
    """
    if status_code == 404:
        return True
    if not isinstance(error_payload, dict):
        return False

    status = str(error_payload.get('status') or '').strip().upper()
    message = str(error_payload.get('message') or '').strip().lower()
    if status == 'NOT_FOUND':
        return True

    fcm_error_codes = []
    for item in error_payload.get('details') or ():
        if isinstance(item, dict) and item.get('errorCode'):
            fcm_error_codes.append(str(item.get('errorCode')).strip().upper())

    if 'UNREGISTERED' in fcm_error_codes:
        return True

    if 'registration token' in message or 'not a valid fcm registration token' in message:
        return True

    if 'INVALID_ARGUMENT' in fcm_error_codes and (
        'token' in message or 'registration' in message
    ) and 'unknown name' not in message:
        return True

    return False


def _send_fcm_message(
    service_account,
    project_id,
    token,
    title,
    body,
    url='/chat',
    channel_id='chat',
    data=None,
    ttl=None,
    notification_priority='high',
    notification_visibility='PUBLIC',
    tag=None,
    include_notification=True,
):
    """POST one FCM HTTP v1 message. Returns True when accepted.

    ``include_notification=False`` sends a data-only message, which the APK's
    native service turns into a full-screen incoming-call notification. If a
    notification payload were present, Android would display it itself while
    the app is backgrounded and the native full-screen UI would never run.
    """
    access_token = _get_fcm_access_token(service_account)

    payload_data = {'url': str(url or '/chat')}
    try:
        from urllib.parse import parse_qs, urlparse
        parsed_url = urlparse(payload_data['url'])
        query_params = parse_qs(parsed_url.query)
        room_vals = query_params.get('room')
        if room_vals and room_vals[0]:
            payload_data['room_id'] = str(room_vals[0]).strip()
        open_vals = query_params.get('open')
        if open_vals and open_vals[0]:
            payload_data['open'] = str(open_vals[0]).strip()
    except Exception:
        pass
    for key, value in (data or {}).items():
        if value is None:
            continue
        safe_key = _sanitize_fcm_data_key(key)
        if not safe_key:
            # Dropping the key keeps the rest of the message deliverable;
            # sending it would make FCM reject the whole push.
            logger.debug('Chat FCM: dropped reserved data key %r', key)
            continue
        payload_data[safe_key] = str(value)

    android = {'priority': 'high'}
    if ttl:
        android['ttl'] = str(ttl)

    message_payload = {
        'token': token,
        'data': payload_data,
        'android': android,
    }
    if include_notification:
        android_notification = {
            'channel_id': channel_id,
            'sound': 'default',
            'notification_priority': _normalize_fcm_notification_priority(notification_priority),
            'visibility': _normalize_fcm_visibility(notification_visibility),
        }
        effective_tag = tag
        if not effective_tag and channel_id == 'chat' and payload_data.get('room_id'):
            effective_tag = f"chat-room-{payload_data['room_id']}"
        elif not effective_tag and channel_id == 'chat' and payload_data.get('open') == 'team':
            effective_tag = 'chat-team-updates'
        if effective_tag:
            android_notification['tag'] = str(effective_tag)
        android['notification'] = android_notification
        message_payload['notification'] = {'title': title, 'body': body}
        message_payload['apns'] = {'payload': {'aps': {'sound': 'default'}}}

    message = {'message': message_payload}
    response = get_fcm_http_session().post(
        FCM_ENDPOINT.format(project_id=project_id),
        headers={
            'Authorization': f'Bearer {access_token}',
            'Content-Type': 'application/json',
        },
        json=message,
        timeout=REQUEST_TIMEOUT_SECONDS,
    )
    if response.status_code == 200:
        return True

    detail = ''
    error_obj = None
    try:
        error_obj = response.json().get('error', {})
        detail = error_obj.get('message') or error_obj.get('status') or ''
    except ValueError:
        detail = response.text[:200]

    if _is_fcm_token_error(response.status_code, error_obj):
        raise FcmTokenInvalid(detail or str(response.status_code))
    raise RuntimeError(f'FCM send failed ({response.status_code}): {detail}')


def _load_chat_push_tokens(chat_user_id, limit=10):
    from database import get_db

    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT id, fcm_token, device_type,
                      COALESCE(supports_rich_chat_push, 0) AS supports_rich_chat_push
               FROM chat_push_tokens
               WHERE chat_user_id = ?
               ORDER BY updated_at DESC, id DESC
               LIMIT ?""",
            (chat_user_id, limit)
        )
        return [dict(row) for row in cursor.fetchall()]
    finally:
        conn.close()


def _delete_chat_push_token(token_id):
    from database import get_db

    conn = get_db()
    try:
        conn.cursor().execute('DELETE FROM chat_push_tokens WHERE id = ?', (token_id,))
        conn.commit()
    finally:
        conn.close()


def _load_chat_user_avatar(chat_user_id):
    """Best-effort caller avatar for the native full-screen call UI.

    Runs on the push thread (never the request thread) so a slow DB read can
    never delay ringing. Failures simply leave the initial-letter avatar.
    """
    try:
        from database import get_db

        conn = get_db()
        try:
            cursor = conn.cursor()
            cursor.execute(
                "SELECT profile_image FROM chat_users WHERE id = ? LIMIT 1",
                (chat_user_id,)
            )
            row = cursor.fetchone()
            if not row:
                return ''
            try:
                return str(row['profile_image'] or '').strip()
            except (TypeError, IndexError, KeyError):
                return str(row[0] or '').strip()
        finally:
            conn.close()
    except Exception as exc:
        logger.debug('Call push avatar lookup failed for %s: %s', chat_user_id, exc)
        return ''


def send_chat_device_push(
    chat_user_id,
    title,
    body,
    url='/chat',
    data=None,
    channel_id='chat',
    ttl=None,
    notification_priority='high',
    notification_visibility='PUBLIC',
    tag=None,
    include_notification=True,
    respect_rich_capability=False,
):
    """Send an FCM push to every device registered by ``chat_user_id``.

    Returns the number of tokens the FCM API accepted.
    """
    global _fcm_unconfigured_warned
    service_account = _load_fcm_service_account()
    if not service_account:
        if not _fcm_unconfigured_warned:
            _fcm_unconfigured_warned = True
            logger.warning(
                'Chat FCM: service account is not configured; native APK push notifications are disabled'
            )
        return 0
    project_id = str(service_account.get('project_id') or '').strip()
    if not project_id:
        return 0

    try:
        tokens = _load_chat_push_tokens(chat_user_id)
    except Exception as exc:
        logger.warning('Chat FCM: could not load tokens for %s: %s', chat_user_id, exc)
        return 0

    if not tokens:
        return 0

    sent = 0
    for row in tokens:
        use_notification = include_notification
        if respect_rich_capability and int(row.get('supports_rich_chat_push') or 0) == 1:
            use_notification = False
        try:
            if _send_fcm_message(
                service_account,
                project_id,
                row['fcm_token'],
                title,
                body,
                url,
                channel_id=channel_id,
                data=data,
                ttl=ttl,
                notification_priority=notification_priority,
                notification_visibility=notification_visibility,
                tag=tag,
                include_notification=use_notification,
            ):
                sent += 1
        except FcmTokenInvalid:
            try:
                _delete_chat_push_token(row['id'])
            except Exception as cleanup_err:
                logger.warning('Chat FCM: stale token cleanup failed: %s', cleanup_err)
        except Exception as exc:
            logger.warning('Chat FCM push failed: %s', exc)
    return sent


def send_chat_call_push(chat_user_id, call_id, room_id, call_type='voice', caller_name='Someone', caller_avatar=None, caller_id=None, group_call_id=None, group_name=None):
    """Wake the callee's phone for a ringing call.

    The push carries only identifiers; the app fetches the SDP offer from
    /chat/calls/incoming after the user taps (or when it comes to the
    foreground). High priority + a short TTL keeps a stale ring from arriving
    long after the call already ended.
    """
    if not caller_avatar and caller_id is not None:
        caller_avatar = _load_chat_user_avatar(caller_id)
    is_video = str(call_type).lower() == 'video'
    title = 'Incoming video call' if is_video else 'Incoming voice call'
    body = f"{caller_name or 'Someone'} is calling…"
    url = f'/chat?room={room_id}&incoming_call={call_id}'
    is_group = group_call_id is not None
    if is_group:
        title = group_name or 'Group call'
        body = f"{caller_name or 'Someone'} started a group call…"
        url = f'/chat?room={room_id}&incoming_call={group_call_id}&group_call=1'
    # Ring window shared with the FCM TTL (60s) and the caller's own ring
    # timeout. Clients drop an incoming_call push that arrives after this
    # instant (e.g. delivered late when mobile data comes back on), so a
    # finished call can never start ringing again on reconnect.
    expires_at = int(time.time() * 1000) + 60_000

    # Browsers/PWAs have no FCM service: dispatch Web Push concurrently on an
    # isolated pool so a dead Web Push subscription never delays Android FCM ringing.
    def _send_web_ring():
        try:
            send_chat_push(
                chat_user_id,
                title,
                body,
                url=url,
                tag=f'call_{call_id}',
                extra={
                    'type': 'incoming_call',
                    'call_id': call_id,
                    'room_id': room_id,
                    'expires_at': expires_at,
                    'requireInteraction': True,
                    'vibrate': [800, 600, 800, 600, 800],
                    **({'group': '1', 'group_call_id': str(group_call_id)} if is_group else {}),
                },
                ttl=60,
                # A ring must cut through idle/doze instead of waiting for the
                # push service's normal-delivery window.
                urgency='high',
            )
        except Exception as exc:
            logger.warning('Call web push failed for %s: %s', chat_user_id, exc)

    web_future = _get_call_web_push_pool().submit(_send_web_ring)
    fcm_sent = send_chat_device_push(
        chat_user_id,
        title,
        body,
        url=url,
        data={
            'type': 'incoming_call',
            'call_id': call_id,
            'room_id': room_id,
            'call_type': 'video' if is_video else 'voice',
            'caller_name': caller_name or 'Someone',
            'caller_avatar': caller_avatar or '',
            'title': title,
            'body': body,
            'expires_at': str(expires_at),
            **({'group': '1', 'group_call_id': str(group_call_id)} if is_group else {}),
        },
        channel_id='incoming_call',
        ttl='60s',
        notification_priority='max',
        tag=f'call_{call_id}',
        include_notification=False,
    )
    try:
        web_future.result(timeout=1.0)
    except Exception as exc:
        logger.debug('Call web push wait ended early for %s: %s', chat_user_id, exc)
    return fcm_sent


def send_chat_call_ended_push(chat_user_id, call_id, room_id):
    """Dismiss a ringing incoming-call notification on the peer's APK and PWA.

    Runs Web Push and FCM dismissal concurrently so a slow browser endpoint
    never delays cancelling the native full-screen ring UI.
    """
    def _send_web_end():
        try:
            send_chat_push(
                chat_user_id,
                'Call ended',
                'Call ended',
                url=f'/chat?room={room_id}',
                tag=f'call_{call_id}',
                extra={
                    'type': 'call_ended',
                    'call_id': call_id,
                    'room_id': room_id,
                },
                ttl=30,
                urgency='high',
            )
        except Exception as exc:
            logger.warning('Call-ended web push failed for %s: %s', chat_user_id, exc)

    web_future = _get_call_web_push_pool().submit(_send_web_end)
    fcm_sent = send_chat_device_push(
        chat_user_id,
        'Call ended',
        'Call ended',
        url=f'/chat?room={room_id}',
        data={
            'type': 'call_ended',
            'call_id': call_id,
            'room_id': room_id,
        },
        channel_id='incoming_call',
        ttl='30s',
        notification_priority='high',
        tag=f'call_{call_id}',
        include_notification=False,
    )
    try:
        web_future.result(timeout=1.0)
    except Exception as exc:
        logger.debug('Call-ended web push wait ended early for %s: %s', chat_user_id, exc)
    return fcm_sent
