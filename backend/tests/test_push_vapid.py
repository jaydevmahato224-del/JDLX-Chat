"""A VAPID key rotation must not leave dead push subscriptions behind.

Production logs showed `400 VapidPkHashMismatch` and `403 ... VAPID credentials
do not correspond to the credentials used to create the subscriptions`. Only
404/410 were pruned, so those rows were retried forever and the device never
received another push — including incoming-call notifications.
"""


def _web_push_error(status_code, body):
    from notifications import notification_service as ns

    class Response:
        def __init__(self):
            self.status_code = status_code
            self.text = body

    class Error(ns.WebPushException):
        # pywebpush's WebPushException carries the HTTP response; the fallback
        # (when the package is absent) is plain Exception, so attach it here
        # instead of relying on a constructor kwarg.
        def __init__(self, message):
            super().__init__(message)
            self.response = Response()

    return Error(f"Push failed: {status_code}")


def _patch_push(monkeypatch, error):
    from notifications import notification_service as ns

    deleted = []
    monkeypatch.setattr(ns, "_WEBPUSH_AVAILABLE", True)
    monkeypatch.setattr(ns, "_resolve_vapid_keys", lambda: ("public", "private"))
    monkeypatch.setattr(
        ns,
        "_load_push_subscriptions",
        lambda user_id, limit=10: [
            {
                "id": 7,
                "endpoint": "https://push.example/abc",
                "p256dh": "key",
                "auth": "auth",
            }
        ],
    )
    monkeypatch.setattr(ns, "_delete_push_subscription", lambda sub_id: deleted.append(sub_id))

    def reject(**kwargs):
        raise error

    monkeypatch.setattr(ns, "webpush", reject)
    return ns, deleted


def test_vapid_key_mismatch_is_detected():
    from notifications import notification_service as ns

    assert ns._is_vapid_key_mismatch(
        _web_push_error(400, '{"reason":"VapidPkHashMismatch"}')
    ) is True
    assert ns._is_vapid_key_mismatch(
        _web_push_error(
            403,
            "the VAPID credentials in the authorization header do not correspond "
            "to the credentials used to create the subscriptions.",
        )
    ) is True
    assert ns._is_vapid_key_mismatch(_web_push_error(500, "internal error")) is False


def test_vapid_key_mismatch_prunes_the_subscription(monkeypatch):
    ns, deleted = _patch_push(
        monkeypatch, _web_push_error(400, '{"reason":"VapidPkHashMismatch"}')
    )

    assert ns.send_chat_push(1, "Incoming call", "Someone is calling…") == 0
    assert deleted == [7]


def test_other_push_errors_keep_the_subscription(monkeypatch):
    ns, deleted = _patch_push(monkeypatch, _web_push_error(500, "internal error"))

    assert ns.send_chat_push(1, "Incoming call", "Someone is calling…") == 0
    assert deleted == []


def test_ordinary_push_sends_no_urgency_header(monkeypatch):
    """Only call pushes ask for high urgency; chat pushes keep the exact
    pywebpush call they have always made. pywebpush 2.x has no `urgency`
    parameter, so urgency must travel as the RFC 8030 Urgency header —
    never as a kwarg (that would TypeError in production)."""
    from notifications import notification_service as ns

    monkeypatch.setattr(ns, "_WEBPUSH_AVAILABLE", True)
    monkeypatch.setattr(ns, "_resolve_vapid_keys", lambda: ("public", "private"))
    monkeypatch.setattr(
        ns,
        "_load_push_subscriptions",
        lambda user_id, limit=10: [
            {"id": 7, "endpoint": "https://push.example/abc", "p256dh": "k", "auth": "a"}
        ],
    )
    captured = []

    def capture(**kwargs):
        captured.append(kwargs)

    monkeypatch.setattr(ns, "webpush", capture)
    assert ns.send_chat_push(1, "Jaydev", "Sent you a chat") == 1
    assert "headers" not in captured[0]
    assert "urgency" not in captured[0]

    captured.clear()
    assert ns.send_chat_push(1, "Incoming call", "Someone is calling…", urgency="high") == 1
    assert captured[0]["headers"] == {"Urgency": "high"}
    assert "urgency" not in captured[0]


class _FakeFcmResponse:
    def __init__(self, status_code, payload):
        self.status_code = status_code
        self._payload = payload
        self.text = str(payload)

    def json(self):
        return self._payload


def test_fcm_message_uses_valid_v1_notification_schema(monkeypatch):
    from notifications import notification_service as ns

    captured = []
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")

    def fake_post(url, headers=None, json=None, timeout=None):
        captured.append((url, headers, json))
        return _FakeFcmResponse(200, {"name": "projects/p/messages/1"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    assert ns._send_fcm_message(
        {"project_id": "test-proj"},
        "test-proj",
        "fcm-token-1",
        "New message",
        "Hello",
        url="/chat?room=7",
        channel_id="chat",
        notification_priority="default",
    ) is True

    assert len(captured) == 1
    msg = captured[0][2]["message"]
    android_notif = msg["android"]["notification"]
    assert android_notif["channel_id"] == "chat"
    assert android_notif["notification_priority"] == "PRIORITY_DEFAULT"
    assert android_notif["visibility"] == "PUBLIC"
    assert "priority" not in android_notif
    assert "click_action" not in android_notif
    assert msg["notification"] == {"title": "New message", "body": "Hello"}
    assert msg["data"]["url"] == "/chat?room=7"


def test_fcm_data_never_contains_reserved_keys(monkeypatch):
    """FCM rejects the whole message for a reserved data key.

    Chat pushes used to send `message_type`, so every APK message push failed
    with 400 INVALID_ARGUMENT while the same Web Push payload kept working in
    the PWA. The value must travel under a non-reserved key instead.
    """
    from notifications import notification_service as ns

    captured = []
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")

    def fake_post(url, headers=None, json=None, timeout=None):
        captured.append(json["message"])
        return _FakeFcmResponse(200, {"name": "ok"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    assert ns._send_fcm_message(
        {"project_id": "test-proj"},
        "test-proj",
        "fcm-token-1",
        "Jaydev",
        "Sent you a chat",
        url="/chat?room=42",
        data={
            "type": "chat_message",
            "room_id": "42",
            "message_type": "image",
            "from": "spoofed-sender",
            "google.some_field": "x",
        },
        include_notification=False,
    ) is True

    payload_data = captured[0]["data"]
    assert "message_type" not in payload_data
    assert "from" not in payload_data
    assert "google.some_field" not in payload_data
    assert payload_data["chat_message_type"] == "image"
    assert payload_data["type"] == "chat_message"
    assert payload_data["room_id"] == "42"


def test_fcm_payload_400_does_not_delete_device_token(monkeypatch):
    from notifications import notification_service as ns

    deleted = []
    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [{"id": 99, "fcm_token": "valid-device-token", "device_type": "android"}],
    )
    monkeypatch.setattr(ns, "_delete_chat_push_token", lambda tid: deleted.append(tid))
    monkeypatch.setattr(
        ns,
        "get_fcm_http_session",
        lambda: type("S", (), {"post": staticmethod(lambda *a, **kw: _FakeFcmResponse(
            400,
            {
                "error": {
                    "code": 400,
                    "status": "INVALID_ARGUMENT",
                    "message": "Invalid JSON payload received. Unknown name \"priority\"",
                }
            },
        ))})(),
    )

    assert ns.send_chat_device_push(1, "Hi", "Body") == 0
    assert deleted == []


def test_fcm_unregistered_and_bad_token_delete_device_token(monkeypatch):
    from notifications import notification_service as ns

    deleted = []
    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [
            {"id": 11, "fcm_token": "gone-token", "device_type": "android"},
            {"id": 12, "fcm_token": "malformed-token", "device_type": "android"},
        ],
    )
    monkeypatch.setattr(ns, "_delete_chat_push_token", lambda tid: deleted.append(tid))

    responses = iter([
        _FakeFcmResponse(
            404,
            {
                "error": {
                    "code": 404,
                    "status": "NOT_FOUND",
                    "message": "Requested entity was not found.",
                    "details": [{"errorCode": "UNREGISTERED"}],
                }
            },
        ),
        _FakeFcmResponse(
            400,
            {
                "error": {
                    "code": 400,
                    "status": "INVALID_ARGUMENT",
                    "message": "The registration token is not a valid FCM registration token",
                    "details": [{"errorCode": "INVALID_ARGUMENT"}],
                }
            },
        ),
    ])
    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(lambda *a, **kw: next(responses))})())

    assert ns.send_chat_device_push(1, "Hi", "Body") == 0
    assert deleted == [11, 12]


def test_send_chat_call_push_and_call_ended_push_are_data_only(monkeypatch):
    from notifications import notification_service as ns

    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [{"id": 5, "fcm_token": "call-token", "device_type": "android"}],
    )
    monkeypatch.setattr(ns, "send_chat_push", lambda *a, **kw: 0)

    sent_payloads = []

    def fake_post(url, headers=None, json=None, timeout=None):
        sent_payloads.append(json["message"])
        return _FakeFcmResponse(200, {"name": "ok"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    assert ns.send_chat_call_push(
        7, 42, 9,
        call_type="video",
        caller_name="Riya",
        caller_avatar="https://cdn.example.com/riya.jpg",
    ) == 1
    assert ns.send_chat_call_ended_push(7, 42, 9) == 1
    assert len(sent_payloads) == 2

    incoming_msg, ended_msg = sent_payloads
    assert "notification" not in incoming_msg
    assert "notification" not in incoming_msg["android"]
    assert incoming_msg["android"]["ttl"] == "60s"
    assert incoming_msg["data"]["type"] == "incoming_call"
    assert incoming_msg["data"]["call_id"] == "42"
    assert incoming_msg["data"]["room_id"] == "9"
    assert incoming_msg["data"]["caller_avatar"] == "https://cdn.example.com/riya.jpg"

    assert "notification" not in ended_msg
    assert ended_msg["android"]["ttl"] == "30s"
    assert ended_msg["data"]["type"] == "call_ended"
    assert ended_msg["data"]["call_id"] == "42"


def test_send_chat_call_push_resolves_caller_avatar_from_caller_id(db, monkeypatch):
    from notifications import notification_service as ns

    db.execute(
        "INSERT INTO chat_users (email, name, username, profile_image) VALUES (?, ?, ?, ?)",
        ("caller@example.com", "Riya", "riya", "/static/uploads/avatar_riya.png"),
    )
    caller_id = db.execute(
        "SELECT id FROM chat_users WHERE email = ?", ("caller@example.com",)
    ).fetchone()[0]
    db.commit()

    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [{"id": 5, "fcm_token": "call-token", "device_type": "android"}],
    )
    monkeypatch.setattr(ns, "send_chat_push", lambda *a, **kw: 0)

    sent_payloads = []

    def fake_post(url, headers=None, json=None, timeout=None):
        sent_payloads.append(json["message"])
        return _FakeFcmResponse(200, {"name": "ok"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    assert ns.send_chat_call_push(7, 42, 9, caller_id=caller_id) == 1
    assert sent_payloads[0]["data"]["caller_avatar"] == "/static/uploads/avatar_riya.png"


def test_send_chat_call_push_includes_expiry_and_web_ttl(monkeypatch):
    import time

    from notifications import notification_service as ns

    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [{"id": 5, "fcm_token": "call-token", "device_type": "android"}],
    )

    web_calls = []

    def fake_send_chat_push(*args, **kwargs):
        web_calls.append((args, kwargs))
        return 0

    monkeypatch.setattr(ns, "send_chat_push", fake_send_chat_push)

    sent_payloads = []

    def fake_post(url, headers=None, json=None, timeout=None):
        sent_payloads.append(json["message"])
        return _FakeFcmResponse(200, {"name": "ok"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    before_ms = int(time.time() * 1000)
    assert ns.send_chat_call_push(7, 42, 9, caller_name="Riya") == 1
    after_ms = int(time.time() * 1000)

    # Web Push (PWA): short TTL so the push service drops the ring instead of
    # delivering it late, plus an expires_at the service worker can enforce.
    assert len(web_calls) == 1
    _, web_kwargs = web_calls[0]
    assert web_kwargs["ttl"] == 60
    # High urgency so an idle PWA device is woken for the ring immediately.
    assert web_kwargs["urgency"] == "high"
    assert web_kwargs["extra"]["type"] == "incoming_call"
    web_expires = web_kwargs["extra"]["expires_at"]
    assert before_ms + 60_000 <= web_expires <= after_ms + 60_000

    # FCM (APK): same expiry instant, as a string data field.
    assert len(sent_payloads) == 1
    assert sent_payloads[0]["data"]["expires_at"] == str(web_expires)


def test_send_chat_call_ended_push_also_sends_web_push(monkeypatch):
    from notifications import notification_service as ns

    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [{"id": 5, "fcm_token": "call-token", "device_type": "android"}],
    )

    web_calls = []

    def fake_send_chat_push(*args, **kwargs):
        web_calls.append((args, kwargs))
        return 0

    monkeypatch.setattr(ns, "send_chat_push", fake_send_chat_push)
    monkeypatch.setattr(
        ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(lambda *a, **kw: _FakeFcmResponse(200, {"name": "ok"}))})()
    )

    # Return value stays the FCM delivery count (existing contract).
    assert ns.send_chat_call_ended_push(7, 42, 9) == 1

    # The PWA twin lets sw.js dismiss the ringing call_{id} notification.
    assert len(web_calls) == 1
    _, web_kwargs = web_calls[0]
    assert web_kwargs["ttl"] == 30
    assert web_kwargs["urgency"] == "high"
    assert web_kwargs["tag"] == "call_42"
    assert web_kwargs["extra"]["type"] == "call_ended"
    assert web_kwargs["extra"]["call_id"] == 42


def test_send_chat_device_push_respects_rich_capability_per_token(monkeypatch):
    from notifications import notification_service as ns

    monkeypatch.setattr(ns, "_load_fcm_service_account", lambda: {"project_id": "test-proj"})
    monkeypatch.setattr(ns, "_get_fcm_access_token", lambda sa: "fake-access-token")
    monkeypatch.setattr(
        ns,
        "_load_chat_push_tokens",
        lambda uid, limit=10: [
            {"id": 1, "fcm_token": "rich-apk-token", "device_type": "android", "supports_rich_chat_push": 1},
            {"id": 2, "fcm_token": "legacy-apk-token", "device_type": "android", "supports_rich_chat_push": 0},
        ],
    )

    sent = []

    def fake_post(url, headers=None, json=None, timeout=None):
        sent.append(json["message"])
        return _FakeFcmResponse(200, {"name": "ok"})

    monkeypatch.setattr(ns, "get_fcm_http_session", lambda: type("S", (), {"post": staticmethod(fake_post)})())

    count = ns.send_chat_device_push(
        7,
        "Jaydev",
        "Sent you a chat",
        url="/chat?room=42",
        data={"type": "chat_message", "room_id": "42", "cipher_message": "enc:v2:aad:abc:def"},
        respect_rich_capability=True,
    )
    assert count == 2
    assert len(sent) == 2

    rich_msg, legacy_msg = sent
    assert rich_msg["token"] == "rich-apk-token"
    assert "notification" not in rich_msg
    assert rich_msg["data"]["cipher_message"] == "enc:v2:aad:abc:def"

    assert legacy_msg["token"] == "legacy-apk-token"
    assert legacy_msg["notification"] == {"title": "Jaydev", "body": "Sent you a chat"}


def test_fcm_readiness_flag_tracks_service_account_config(monkeypatch):
    """The app must be able to see that native pushes cannot be delivered."""
    from notifications import notification_service as ns

    for name in (
        "FCM_SERVICE_ACCOUNT_JSON",
        "FIREBASE_SERVICE_ACCOUNT_JSON",
        "GOOGLE_SERVICE_ACCOUNT_JSON",
        "GOOGLE_SERVICE_ACCOUNT",
        "FCM_SERVICE_ACCOUNT_FILE",
        "GOOGLE_APPLICATION_CREDENTIALS",
    ):
        monkeypatch.delenv(name, raising=False)

    assert ns.is_chat_fcm_configured() is False

    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", '{"project_id": "test-proj"}')
    assert ns.is_chat_fcm_configured() is True

    # A malformed value must read as "not configured", never crash the probe.
    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", "not-json")
    assert ns.is_chat_fcm_configured() is False
