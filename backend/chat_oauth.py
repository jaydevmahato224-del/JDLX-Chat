"""Google OAuth for the standalone JDLX Chat service.

The chat frontend is a separate origin from the storefront.  This blueprint
only accepts chat flows, keeps the existing handoff/PKCE format, and reuses the
shared chat identity, DB and JWT secret.  It intentionally lives outside
``app.py`` so the separate service never needs to import the storefront app.
"""

import hashlib
import hmac
import json
import logging
import os
import secrets
import time
from urllib.parse import urlencode, urlparse

import jwt
import requests
from flask import Blueprint, current_app, redirect, request, session

from auth import chat_email
from auth.google_config import google_credentials, google_redirect_uri
from auth.oauth_handoff import issue_handoff_code, normalize_challenge
from chat_routes import (
    CHAT_FRONTEND_URL,
    DEFAULT_CHAT_FRONTEND_URL,
    _is_allowed_chat_origin,
    get_or_create_chat_room,
    issue_chat_token,
    refresh_google_profile_image,
    log_chat_security_event,
)
from database import get_db
from jwt_config import get_jwt_secret

logger = logging.getLogger(__name__)
chat_oauth_bp = Blueprint("chat_oauth", __name__)

_GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
_GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
_GOOGLE_USERINFO_URL = "https://www.googleapis.com/oauth2/v3/userinfo"
_OAUTH_STATE_TTL_S = 900


def _sign_oauth_nonce(raw_nonce, issued_at, frontend_url, ref, challenge):
    msg = f"chat-oauth|{frontend_url}|{ref}|{challenge}|{raw_nonce}|{issued_at}".encode("utf-8")
    return hmac.new(get_jwt_secret().encode("utf-8"), msg, hashlib.sha256).hexdigest()[:24]


def _build_oauth_nonce(frontend_url, ref, challenge):
    raw_nonce = secrets.token_urlsafe(12).replace(".", "")
    issued_at = int(time.time())
    sig = _sign_oauth_nonce(raw_nonce, issued_at, frontend_url, ref, challenge)
    return f"{raw_nonce}.{issued_at}.{sig}"


def _verify_signed_oauth_nonce(nonce_token, frontend_url, ref, challenge):
    parts = str(nonce_token or "").split(".")
    if len(parts) != 3:
        return False
    raw_nonce, issued_raw, sig = parts
    if not raw_nonce or not sig:
        return False
    try:
        issued_at = int(issued_raw)
    except (TypeError, ValueError):
        return False
    now = int(time.time())
    if issued_at > now + 60 or (now - issued_at) > _OAUTH_STATE_TTL_S:
        return False
    expected = _sign_oauth_nonce(raw_nonce, issued_at, frontend_url, ref, challenge)
    return hmac.compare_digest(expected, sig)


def _redirect_uri():
    configured = google_redirect_uri()
    if configured:
        return configured
    fallback = request.url_root.rstrip("/") + "/google/callback"
    if (
        os.environ.get("RENDER", "").lower() == "true"
        or os.environ.get("FORCE_HTTPS", "").lower() == "true"
    ) and fallback.startswith("http://"):
        fallback = "https://" + fallback[len("http://"):]
    return fallback


def _canonical_frontend():
    return (CHAT_FRONTEND_URL or DEFAULT_CHAT_FRONTEND_URL).rstrip("/")


def _safe_frontend(raw):
    """Only return known web origins or the native app auth scheme."""
    raw = (raw or "").strip().rstrip("/")
    if not raw or "|" in raw:
        return _canonical_frontend()
    try:
        parsed = urlparse(raw)
    except Exception:
        return _canonical_frontend()
    if parsed.scheme in ("http", "https") and _is_allowed_chat_origin(raw):
        return raw
    if parsed.scheme == "jdlxchat" and parsed.netloc == "auth":
        return raw
    return _canonical_frontend()


def _is_native(frontend_url, challenge):
    return bool(challenge) and not frontend_url.startswith(("http://", "https://"))


def _login_redirect(frontend_url, native, params):
    target = frontend_url if native else frontend_url + "/login"
    separator = "&" if "?" in target else "?"
    return redirect(f"{target}{separator}{urlencode(params)}")


def _error_redirect(frontend_url, native, error):
    return _login_redirect(frontend_url, native, {"error": error})


def _chat_signup_ticket(email, name, picture, google_sub):
    now = int(time.time())
    payload = {
        "type": "official_chat_google_signup",
        "google_sub": google_sub,
        "email": email,
        "name": name,
        "picture": picture,
        "iat": now,
        "exp": now + 900,
    }
    return jwt.encode(payload, get_jwt_secret(), algorithm="HS256")


def _chat_handoff(frontend_url, native, challenge, google_sub, email, name, picture):
    """Find/create the chat identity and return the frontend to the app."""
    if not challenge and not frontend_url.startswith(("http://", "https://")):
        return _error_redirect(frontend_url, True, "pkce_required")
    email = chat_email.clean_address(email)
    if email == "team@jdlxchat.in":
        return _error_redirect(frontend_url, native, "account_locked")
    if not google_sub or not email:
        return _error_redirect(frontend_url, native, "google_email_missing")
    conn = get_db()
    try:
        cursor = conn.cursor()
        # A linked subject is stable even if Google changes its email address.
        cursor.execute(
            """SELECT id, google_sub, email, profile_image, role, is_active
                 FROM chat_users WHERE google_sub = ?""",
            (google_sub,),
        )
        user = cursor.fetchone()
        if not user:
            cursor.execute(
                f"""SELECT id, google_sub, email, profile_image, role, is_active
                      FROM chat_users WHERE ({chat_email.KEY_SQL}) = ? LIMIT 2""",
                (chat_email.mailbox_key(email),),
            )
            matches = cursor.fetchall()
            if len(matches) > 1:
                return _error_redirect(frontend_url, native, "google_account_conflict")
            user = matches[0] if matches else None

        if not user:
            ticket = _chat_signup_ticket(email, name, picture, google_sub)
            return _login_redirect(
                frontend_url, native, {"google_signup": ticket, "flow": "chat"}
            )

        user = dict(user)
        if user.get("role") == "team_system" or not user.get("is_active", 1):
            return _error_redirect(frontend_url, native, "account_locked")
        if user.get("google_sub") and user["google_sub"] != google_sub:
            return _error_redirect(frontend_url, native, "google_account_conflict")
        if not user.get("google_sub"):
            # Preserve the verified exact-address flow. Never use an alias
            # alone to link Google to an existing password account.
            if user["email"].strip().lower() != email:
                return _error_redirect(frontend_url, native, "google_account_conflict")
            cursor.execute(
                """UPDATE chat_users SET google_sub = ?
                   WHERE id = ? AND email = ? AND google_sub IS ?
                     AND is_active = 1 AND role IS NOT 'team_system'
                   RETURNING id""",
                (google_sub, user["id"], user["email"], user.get("google_sub")),
            )
            # Some libSQL cursors report connection-wide row counts. Consume
            # RETURNING completely before committing the link.
            if not cursor.fetchall():
                return _error_redirect(frontend_url, native, "google_account_conflict")
        refresh_google_profile_image(cursor, user["id"], user.get("profile_image"), picture)
        conn.commit()

        cursor.execute(
            "SELECT id, google_sub, email, phone, name, username, profile_image, gender, date_of_birth, role, is_active FROM chat_users WHERE id = ?",
            (user["id"],),
        )
        current = cursor.fetchone()
        if not current or not current["is_active"] or current["role"] == "team_system":
            return _error_redirect(frontend_url, native, "account_locked")
        if current["google_sub"] != google_sub:
            return _error_redirect(frontend_url, native, "google_account_conflict")
        user = dict(current)

        token, refresh_token = issue_chat_token(
            user["id"],
            user["email"],
            user.get("name"),
            user.get("username"),
            cursor=cursor,
        )
        room = get_or_create_chat_room(
            conn, user["id"], user.get("name") or "Valued Customer", user.get("username")
        )
        log_chat_security_event(conn, user["id"], "google_login", "OAuth login via chat service")

        handoff_user = dict(user)
        handoff_user["refresh_token"] = refresh_token
        if identity_provider := (os.environ.get("CHAT_IDENTITY_PROVIDER") or "google"):
            handoff_user.setdefault("provider", identity_provider)

        if challenge:
            # Both the APK and the web/PWA keep the PKCE verifier locally. Only
            # a one-time code is placed in the redirect URL; the session tokens
            # are released over HTTPS by /api/chat/auth/exchange-handoff.
            code = issue_handoff_code(
                cursor,
                user["id"],
                handoff_user,
                token,
                challenge,
            )
            conn.commit()
            return _login_redirect(
                frontend_url, native, {"code": code, "flow": "chat"}
            )

        # Legacy web clients still receive only a short-lived handoff code.
        code = issue_handoff_code(cursor, user["id"], handoff_user, token, "")
        conn.commit()
        return _login_redirect(frontend_url, False, {"code": code, "flow": "chat"})
    except Exception as exc:
        if chat_email.identity_conflict(exc):
            return _error_redirect(frontend_url, native, "google_account_conflict")
        raise
    finally:
        conn.close()


@chat_oauth_bp.route("/login/google", methods=["GET"])
def chat_google_start():
    if (request.args.get("flow") or "chat").strip().lower() != "chat":
        return {"success": False, "message": "This service only handles chat login"}, 400

    frontend_url = _safe_frontend(
        request.args.get("frontend_url") or request.headers.get("Origin")
    )
    challenge = normalize_challenge(request.args.get("state_challenge"))
    if not challenge and not frontend_url.startswith(("http://", "https://")):
        return _error_redirect(frontend_url, True, "pkce_required")
    native = _is_native(frontend_url, challenge)
    credentials = google_credentials()
    if not credentials:
        return _error_redirect(frontend_url, native, "google_not_configured")
    ref = (request.args.get("ref") or "").strip()[:24].replace("|", "")
    nonce = _build_oauth_nonce(frontend_url, ref, challenge)
    session["chat_oauth_csrf_nonce"] = nonce

    state = f"chat|{frontend_url}|{ref}|{nonce}"
    if challenge:
        state += f"|{challenge}"

    params = {
        "client_id": credentials[0],
        "redirect_uri": _redirect_uri(),
        "response_type": "code",
        "scope": "openid email profile",
        "state": state,
        "access_type": "online",
        "prompt": "select_account",
    }
    return redirect(f"{_GOOGLE_AUTH_URL}?{urlencode(params)}")


@chat_oauth_bp.route("/google/callback", methods=["GET"])
def chat_google_callback():
    state = request.args.get("state") or ""
    parts = state.split("|")
    frontend_url = _safe_frontend(parts[1] if len(parts) > 1 else "")
    ref = parts[2] if len(parts) > 2 else ""
    challenge = normalize_challenge(parts[4] if len(parts) > 4 else "")
    native = _is_native(frontend_url, challenge)
    received_nonce = parts[3] if len(parts) > 3 else ""

    stored_nonce = session.pop("chat_oauth_csrf_nonce", None)
    if not received_nonce:
        return _error_redirect(frontend_url, native, "csrf_validation_failed")
    if stored_nonce and not hmac.compare_digest(
        str(stored_nonce), str(received_nonce)
    ):
        return _error_redirect(frontend_url, native, "csrf_validation_failed")
    if not _verify_signed_oauth_nonce(received_nonce, frontend_url, ref, challenge):
        return _error_redirect(frontend_url, native, "csrf_validation_failed")

    error = (request.args.get("error") or "").strip()
    if error:
        return _error_redirect(frontend_url, native, error)
    code = (request.args.get("code") or "").strip()
    if not code:
        return _error_redirect(frontend_url, native, "missing_google_code")

    credentials = google_credentials()
    if not credentials:
        return _error_redirect(frontend_url, native, "google_not_configured")
    client_id, client_secret = credentials

    try:
        token_response = requests.post(
            _GOOGLE_TOKEN_URL,
            data={
                "code": code,
                "client_id": client_id,
                "client_secret": client_secret,
                "redirect_uri": _redirect_uri(),
                "grant_type": "authorization_code",
            },
            timeout=15,
        )
        token_response.raise_for_status()
        access_token = (token_response.json() or {}).get("access_token")
        if not access_token:
            raise ValueError("Google token response did not contain access_token")

        userinfo_response = requests.get(
            _GOOGLE_USERINFO_URL,
            headers={"Authorization": f"Bearer {access_token}"},
            timeout=15,
        )
        userinfo_response.raise_for_status()
        userinfo = userinfo_response.json() or {}
    except Exception as exc:
        logger.error("Chat Google OAuth exchange failed: %s", exc)
        return _error_redirect(frontend_url, native, "google_auth_failed")

    google_sub = str(userinfo.get("sub") or "").strip()
    email = str(userinfo.get("email") or "").strip().lower()
    if not google_sub or not email:
        return _error_redirect(frontend_url, native, "google_email_missing")
    if userinfo.get("email_verified") is not True:
        return _error_redirect(frontend_url, native, "google_email_unverified")

    name = str(userinfo.get("name") or email.split("@")[0]).strip()[:120]
    picture = str(userinfo.get("picture") or "").strip()
    return _chat_handoff(
        frontend_url, native, challenge, google_sub, email, name, picture
    )
