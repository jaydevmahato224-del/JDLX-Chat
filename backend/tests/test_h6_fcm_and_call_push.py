"""Tests for H6 parallel call push, FCM SA caching, pooled session, and short OAuth timeout."""

import json
import threading
import time

from notifications import notification_service as ns


def test_fcm_service_account_cached_and_invalidates_on_env_change(monkeypatch):
    parse_calls = []
    orig_loads = json.loads

    def spy_loads(raw):
        parse_calls.append(raw)
        return orig_loads(raw)

    monkeypatch.setattr(ns.json, "loads", spy_loads)
    monkeypatch.setattr(ns, "_fcm_sa_cache", None)
    monkeypatch.setattr(ns, "_fcm_sa_cache_key", None)
    sa_a = json.dumps({"project_id": "proj-a", "client_email": "a@example.com"})
    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", sa_a)

    assert ns._load_fcm_service_account()["project_id"] == "proj-a"
    assert ns._load_fcm_service_account()["project_id"] == "proj-a"
    assert len(parse_calls) == 1

    # Rotating the env value must invalidate the cache cleanly.
    sa_b = json.dumps({"project_id": "proj-b", "client_email": "b@example.com"})
    monkeypatch.setenv("FCM_SERVICE_ACCOUNT_JSON", sa_b)
    assert ns._load_fcm_service_account()["project_id"] == "proj-b"
    assert len(parse_calls) == 2


def test_fcm_access_token_refresh_releases_main_lock_and_enforces_5s_timeout(monkeypatch):
    seen_timeouts = []

    class FakeAuthReq:
        def __call__(self, url, method="GET", body=None, headers=None, timeout=None, **kwargs):
            seen_timeouts.append(timeout)
            return None

    class FakeCreds:
        valid = False
        expired = True
        token = None

        def refresh(self, req):
            # Must NOT hold _fcm_lock during network token refresh.
            assert ns._fcm_lock.acquire(blocking=False) is True
            ns._fcm_lock.release()
            req("https://oauth2.googleapis.com/token", method="POST")
            self.valid = True
            self.expired = False
            self.token = "fresh-tok"

    monkeypatch.setattr(ns, "_fcm_credentials", FakeCreds())
    monkeypatch.setattr(ns, "_fcm_credentials_key", "sa@example.com")
    monkeypatch.setattr(ns, "GoogleAuthRequest", lambda session=None: FakeAuthReq())

    tok = ns._get_fcm_access_token({"client_email": "sa@example.com", "project_id": "p"})
    assert tok == "fresh-tok"
    assert seen_timeouts == [5.0]


def test_send_chat_call_push_dispatches_fcm_without_waiting_for_slow_web_push(monkeypatch):
    web_release = threading.Event()
    order = []

    def slow_web_push(*a, **kw):
        order.append("web_start")
        web_release.wait(timeout=1.5)
        order.append("web_end")
        return 0

    def fast_fcm_push(*a, **kw):
        order.append("fcm_start")
        # Release web push ONLY after FCM already started -> proves parallel execution!
        web_release.set()
        return 1

    monkeypatch.setattr(ns, "send_chat_push", slow_web_push)
    monkeypatch.setattr(ns, "send_chat_device_push", fast_fcm_push)

    t0 = time.monotonic()
    sent = ns.send_chat_call_push(7, 99, 5, caller_name="Riya")
    elapsed = time.monotonic() - t0
    assert sent == 1
    assert elapsed < 1.0
    assert "fcm_start" in order


def test_fcm_http_session_is_reused():
    assert ns.get_fcm_http_session() is ns.get_fcm_http_session()
