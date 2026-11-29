"""JDLX Chat Innovation Routes (Phase 0 Foundation + Order 1 MVPs).

Strictly isolated to ``chat_users`` and ``official_chat_*`` tables — never reads
or modifies storefront ``users`` / ``orders`` / ``wallet`` data.

Order 1 Features:
  - Feature Flags & Privacy-Preserving Aggregate Analytics (Phase 0)
  - 11. JDLX Reconnect (7-day MVP + configurable 15/30d, quiet hours, snooze)
  - 2. Mood Connect (manual mood, audience visibility, expiry, quick reply)
  - 3. Privacy Shield Baseline (local rules + community/optional URL checks)
"""

import datetime
import hashlib
import ipaddress
import json
import logging
import os
import re
import sys
import threading
import time
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import requests
from flask import Blueprint, request

from chat_routes import (
    _notify_user_social_event,
    _require_chat_config_admin,
    admin_token_required,
    chat_token_required,
    check_chat_rate_limit,
    format_utc_iso,
    get_chat_room_for_user,
)
from database import get_db
from utils.response_utils import error_response, success_response

logger = logging.getLogger(__name__)

chat_innovation_bp = Blueprint("chat_innovation", __name__, url_prefix="/api/chat")

# ---------------------------------------------------------------------------
# Feature Flags & Privacy-Preserving Aggregate Analytics
# ---------------------------------------------------------------------------
DEFAULT_FEATURE_FLAGS = {
    "reconnect_mvp": True,
    "mood_connect": True,
    "privacy_shield": True,
}

ALLOWED_ANALYTICS_FEATURES = frozenset({
    "reconnect_mvp",
    "mood_connect",
    "privacy_shield",
    "platform_gate",
})

ALLOWED_ANALYTICS_EVENTS = frozenset({
    "delivered",
    "opened",
    "reconnected",
    "snoozed",
    "dismissed",
    "muted",
    "opt_out",
    "mood_shared",
    "mood_cleared",
    "mood_quick_reply",
    "link_checked",
    "link_warned",
    "link_cancelled",
    "link_continued",
    "link_reported",
    "app_only_prompt_shown",
})


def _load_feature_flags(cursor):
    flags = dict(DEFAULT_FEATURE_FLAGS)
    try:
        cursor.execute("SELECT flag_key, enabled FROM chat_feature_flags")
        for row in cursor.fetchall():
            key = str(row["flag_key"] or "").strip()
            if key:
                flags[key] = bool(row["enabled"])
    except Exception as exc:
        logger.warning("Could not load chat_feature_flags: %s", exc)
    return flags


def _is_feature_enabled(cursor, flag_key):
    flags = _load_feature_flags(cursor)
    return bool(flags.get(flag_key, False))


def _require_feature_enabled(cursor, flag_key, label="This feature"):
    if not _is_feature_enabled(cursor, flag_key):
        return error_response(f"{label} is currently unavailable.", 403)
    return None


def record_feature_analytics(cursor, feature_key, event_name, platform="web"):
    """Increment an anonymized aggregate counter (no user ID or message text)."""
    if feature_key not in ALLOWED_ANALYTICS_FEATURES:
        return
    if event_name not in ALLOWED_ANALYTICS_EVENTS:
        return
    clean_platform = "apk" if str(platform or "").lower() == "apk" else "web"
    bucket_date = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d")
    cursor.execute(
        """INSERT INTO chat_feature_analytics (feature_key, event_name, platform, bucket_date, count)
           VALUES (?, ?, ?, ?, 1)
           ON CONFLICT(feature_key, event_name, platform, bucket_date)
           DO UPDATE SET count = count + 1, updated_at = CURRENT_TIMESTAMP""",
        (feature_key, event_name, clean_platform, bucket_date),
    )


def _request_platform():
    header = str(request.headers.get("X-JDLX-Platform") or "").strip().lower()
    if header == "apk":
        return "apk"
    body = request.get_json(silent=True)
    if isinstance(body, dict) and str(body.get("platform") or "").strip().lower() == "apk":
        return "apk"
    return "web"


@chat_innovation_bp.route("/features", methods=["GET"])
def get_innovation_features():
    """Return active feature flags for staged rollout and client gating."""
    conn = get_db()
    try:
        flags = _load_feature_flags(conn.cursor())
        return success_response({"flags": flags}, "Feature flags retrieved")
    finally:
        conn.close()


@chat_innovation_bp.route("/admin/features", methods=["POST"])
@admin_token_required
def update_innovation_feature():
    """Toggle a feature flag for staged rollout or instant rollback."""
    if denied := _require_chat_config_admin():
        return denied
    data = request.get_json(silent=True) or {}
    flag_key = str(data.get("flag_key") or "").strip()
    if flag_key not in DEFAULT_FEATURE_FLAGS:
        return error_response("Unknown feature flag", 400)
    enabled = 1 if bool(data.get("enabled")) else 0

    conn = get_db()
    try:
        conn.cursor().execute(
            """INSERT INTO chat_feature_flags (flag_key, enabled, updated_at)
               VALUES (?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(flag_key) DO UPDATE SET enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP""",
            (flag_key, enabled),
        )
        conn.commit()
        return success_response({"flag_key": flag_key, "enabled": bool(enabled)}, "Feature flag updated")
    finally:
        conn.close()


@chat_innovation_bp.route("/analytics/event", methods=["POST"])
@chat_token_required
def log_innovation_analytics_event():
    """Record a privacy-preserving aggregate UI/feature interaction counter."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("innovation_analytics", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many analytics events", 429)

    data = request.get_json(silent=True) or {}
    feature_key = str(data.get("feature_key") or "").strip()
    event_name = str(data.get("event_name") or "").strip()
    platform = str(data.get("platform") or _request_platform()).strip().lower()
    if feature_key not in ALLOWED_ANALYTICS_FEATURES or event_name not in ALLOWED_ANALYTICS_EVENTS:
        return error_response("Invalid analytics event", 400)

    conn = get_db()
    try:
        record_feature_analytics(conn.cursor(), feature_key, event_name, platform=platform)
        conn.commit()
        return success_response({"recorded": True}, "Recorded")
    finally:
        conn.close()


@chat_innovation_bp.route("/admin/innovation-analytics", methods=["GET"])
@admin_token_required
def get_innovation_analytics_summary():
    """Aggregate-only analytics summary across innovation features."""
    if denied := _require_chat_config_admin():
        return denied
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute(
            """SELECT feature_key, event_name, platform, SUM(count) AS total_count
               FROM chat_feature_analytics
               GROUP BY feature_key, event_name, platform
               ORDER BY feature_key ASC, total_count DESC"""
        )
        rows = [dict(r) for r in cursor.fetchall()]
        return success_response({"metrics": rows}, "Innovation analytics retrieved")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Feature #2: Mood Connect (Manual Mood & Communication Preference)
# ---------------------------------------------------------------------------
MOOD_CATALOG = {
    "happy": {"key": "happy", "label": "Happy", "emoji": "😊", "hint": "Up for chatting"},
    "okay": {"key": "okay", "label": "Doing Okay", "emoji": "🙂", "hint": "Chill & around"},
    "need_to_talk": {"key": "need_to_talk", "label": "Want to Talk", "emoji": "💬", "hint": "Would love company"},
    "low": {"key": "low", "label": "Feeling Low", "emoji": "🌧️", "hint": "Taking things slow"},
    "stressed": {"key": "stressed", "label": "Stressed", "emoji": "😮‍💨", "hint": "Busy or overwhelmed"},
    "need_space": {"key": "need_space", "label": "Need Space", "emoji": "🌙", "hint": "Quiet time right now"},
    "busy": {"key": "busy", "label": "Busy", "emoji": "⚡", "hint": "Replies may be delayed"},
    "celebrating": {"key": "celebrating", "label": "Celebrating", "emoji": "🎉", "hint": "Good news today"},
}

MOOD_QUICK_REPLIES = {
    "sending_hug": {"key": "sending_hug", "label": "Sending a warm hug", "emoji": "🫂"},
    "here_for_you": {"key": "here_for_you", "label": "Here whenever you want to talk", "emoji": "💛"},
    "ping_when_free": {"key": "ping_when_free", "label": "Ping me when you're free", "emoji": "👋"},
    "take_your_time": {"key": "take_your_time", "label": "Take your time, no rush", "emoji": "🌿"},
    "lets_chat": {"key": "lets_chat", "label": "Want to hop on a quick chat?", "emoji": "💬"},
    "happy_for_you": {"key": "happy_for_you", "label": "So happy for you!", "emoji": "🎉"},
}

ALLOWED_MOOD_VISIBILITY = frozenset({"friends", "selected", "hidden"})
ALLOWED_MOOD_EXPIRY_HOURS = frozenset({1, 4, 8, 24, 72})


def _utc_now():
    return datetime.datetime.now(datetime.timezone.utc)


def _parse_utc_dt(raw_val):
    if not raw_val:
        return None
    s = str(raw_val).strip()
    if not s:
        return None
    try:
        dt = datetime.datetime.fromisoformat(s.replace(" ", "T").replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=datetime.timezone.utc)
        return dt.astimezone(datetime.timezone.utc)
    except Exception:
        return None


def _accepted_friend_ids(cursor, user_id):
    cursor.execute(
        """SELECT CASE WHEN fr.sender_id = ? THEN fr.receiver_id ELSE fr.sender_id END AS fid
           FROM official_chat_friend_requests fr
           WHERE (fr.sender_id = ? OR fr.receiver_id = ?)
             AND fr.status = 'accepted'""",
        (user_id, user_id, user_id),
    )
    return {int(row["fid"]) for row in cursor.fetchall()}


def _are_friends_unblocked(cursor, user_a, user_b):
    cursor.execute(
        """SELECT
             EXISTS(SELECT 1 FROM official_chat_friend_requests
                    WHERE ((sender_id = ? AND receiver_id = ?)
                        OR (sender_id = ? AND receiver_id = ?))
                      AND status = 'accepted') AS friends,
             EXISTS(SELECT 1 FROM chat_blocks
                    WHERE (blocker_id = ? AND blocked_id = ?)
                       OR (blocker_id = ? AND blocked_id = ?)) AS blocked""",
        (user_a, user_b, user_b, user_a, user_a, user_b, user_b, user_a),
    )
    row = cursor.fetchone()
    return bool(row and row["friends"] and not row["blocked"])


def _serialize_mood_row(row):
    if not row:
        return None
    expires_dt = _parse_utc_dt(row["expires_at"])
    if expires_dt and expires_dt <= _utc_now():
        return None
    meta = MOOD_CATALOG.get(row["mood_key"])
    if not meta:
        return None
    try:
        audience_ids = [int(x) for x in json.loads(row["audience_ids_json"] or "[]")]
    except Exception:
        audience_ids = []
    return {
        "user_id": row["user_id"],
        "mood_key": row["mood_key"],
        "label": meta["label"],
        "emoji": meta["emoji"],
        "hint": meta["hint"],
        "note": row["note"] or "",
        "visibility": row["visibility"] or "friends",
        "audience_ids": audience_ids,
        "expires_at": format_utc_iso(row["expires_at"]) if row["expires_at"] else None,
        "updated_at": format_utc_iso(row["updated_at"]) if row["updated_at"] else None,
    }


@chat_innovation_bp.route("/mood", methods=["GET"])
@chat_token_required
def get_my_mood():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied
        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ? LIMIT 1", (my_id,))
        row = cursor.fetchone()
        mood = _serialize_mood_row(row)
        if row and mood is None:
            cursor.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (my_id,))
            conn.commit()
        return success_response(
            {
                "mood": mood,
                "catalog": list(MOOD_CATALOG.values()),
                "quick_replies": list(MOOD_QUICK_REPLIES.values()),
            },
            "Mood status retrieved",
        )
    finally:
        conn.close()


@chat_innovation_bp.route("/mood", methods=["PUT"])
@chat_token_required
def upsert_my_mood():
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("mood_update", f"user_{my_id}", max_requests=30, window_seconds=3600):
        return error_response("Too many mood updates. Please wait a moment.", 429)

    data = request.get_json(silent=True) or {}
    mood_key = str(data.get("mood_key") or "").strip().lower()
    if mood_key not in MOOD_CATALOG:
        return error_response("Please select a valid mood option.", 400)

    note = re.sub(r"[\r\n\t]+", " ", str(data.get("note") or "")).strip()[:120]
    visibility = str(data.get("visibility") or "friends").strip().lower()
    if visibility not in ALLOWED_MOOD_VISIBILITY:
        return error_response("Invalid visibility selection.", 400)

    raw_audience = data.get("audience_ids") or []
    if not isinstance(raw_audience, list):
        return error_response("audience_ids must be a list", 400)

    raw_expiry = data.get("expiry_hours", 24)
    expires_at_sql = None
    if raw_expiry is not None and raw_expiry != "" and raw_expiry != 0:
        try:
            expiry_hours = int(raw_expiry)
        except (TypeError, ValueError):
            return error_response("Invalid expiry duration", 400)
        if expiry_hours not in ALLOWED_MOOD_EXPIRY_HOURS:
            return error_response("Expiry must be 1, 4, 8, 24, or 72 hours", 400)
        expires_at_sql = (_utc_now() + datetime.timedelta(hours=expiry_hours)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied

        clean_audience = []
        if visibility == "selected":
            accepted = _accepted_friend_ids(cursor, my_id)
            for item in raw_audience[:100]:
                try:
                    fid = int(item)
                except (TypeError, ValueError):
                    continue
                if fid in accepted and fid not in clean_audience:
                    clean_audience.append(fid)

        cursor.execute(
            """INSERT INTO chat_user_moods
                 (user_id, mood_key, note, visibility, audience_ids_json, expires_at, created_at, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id) DO UPDATE SET
                 mood_key = excluded.mood_key,
                 note = excluded.note,
                 visibility = excluded.visibility,
                 audience_ids_json = excluded.audience_ids_json,
                 expires_at = excluded.expires_at,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, mood_key, note, visibility, json.dumps(clean_audience), expires_at_sql),
        )
        record_feature_analytics(cursor, "mood_connect", "mood_shared", platform=_request_platform())
        conn.commit()

        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ? LIMIT 1", (my_id,))
        saved = _serialize_mood_row(cursor.fetchone())

        # Notify connected friends via social hub so badges refresh promptly.
        for fid in _accepted_friend_ids(cursor, my_id):
            _notify_user_social_event(fid)

        return success_response({"mood": saved}, "Mood updated")
    finally:
        conn.close()


@chat_innovation_bp.route("/mood", methods=["DELETE"])
@chat_token_required
def clear_my_mood():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied
        cursor.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (my_id,))
        record_feature_analytics(cursor, "mood_connect", "mood_cleared", platform=_request_platform())
        conn.commit()
        for fid in _accepted_friend_ids(cursor, my_id):
            _notify_user_social_event(fid)
        return success_response({"cleared": True}, "Mood cleared")
    finally:
        conn.close()


@chat_innovation_bp.route("/friends/moods", methods=["GET"])
@chat_token_required
def get_friends_moods():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied

        cursor.execute(
            """SELECT m.*, u.name, u.username, u.profile_image
               FROM chat_user_moods m
               JOIN chat_users u ON u.id = m.user_id
               JOIN official_chat_friend_requests fr
                 ON ((fr.sender_id = ? AND fr.receiver_id = m.user_id)
                  OR (fr.receiver_id = ? AND fr.sender_id = m.user_id))
                AND fr.status = 'accepted'
               WHERE m.user_id != ?
                 AND u.is_active = 1
                 AND m.visibility != 'hidden'
                 AND NOT EXISTS(
                     SELECT 1 FROM chat_blocks b
                     WHERE (b.blocker_id = ? AND b.blocked_id = m.user_id)
                        OR (b.blocker_id = m.user_id AND b.blocked_id = ?)
                 )""",
            (my_id, my_id, my_id, my_id, my_id),
        )
        friend_moods = []
        for row in cursor.fetchall():
            serialized = _serialize_mood_row(row)
            if not serialized:
                continue
            if serialized["visibility"] == "selected" and my_id not in serialized["audience_ids"]:
                continue
            serialized.pop("audience_ids", None)
            serialized["name"] = row["name"]
            serialized["username"] = row["username"]
            serialized["profile_image"] = row["profile_image"]
            friend_moods.append(serialized)

        cursor.execute(
            """SELECT r.id, r.sender_id, r.mood_key, r.response_key, r.created_at,
                      u.name AS sender_name, u.username AS sender_username
               FROM chat_user_mood_responses r
               JOIN chat_users u ON u.id = r.sender_id
               WHERE r.target_user_id = ?
                 AND r.created_at >= datetime('now', '-24 hours')
               ORDER BY r.id DESC
               LIMIT 10""",
            (my_id,),
        )
        recent_responses = []
        for resp in cursor.fetchall():
            reply_meta = MOOD_QUICK_REPLIES.get(resp["response_key"]) or {}
            recent_responses.append(
                {
                    "id": resp["id"],
                    "sender_id": resp["sender_id"],
                    "sender_name": resp["sender_name"],
                    "sender_username": resp["sender_username"],
                    "mood_key": resp["mood_key"],
                    "response_key": resp["response_key"],
                    "response_label": reply_meta.get("label", resp["response_key"]),
                    "response_emoji": reply_meta.get("emoji", "💛"),
                    "created_at": format_utc_iso(resp["created_at"]),
                }
            )

        return success_response(
            {
                "friend_moods": friend_moods,
                "recent_responses": recent_responses,
                "quick_replies": list(MOOD_QUICK_REPLIES.values()),
            },
            "Friends moods retrieved",
        )
    finally:
        conn.close()


@chat_innovation_bp.route("/mood/<int:target_id>/quick-reply", methods=["POST"])
@chat_token_required
def send_mood_quick_reply(target_id):
    my_id = request.chat_user["user_id"]
    if target_id == my_id:
        return error_response("You cannot send a mood reaction to yourself.", 400)
    if not check_chat_rate_limit("mood_quick_reply", f"user_{my_id}_{target_id}", max_requests=6, window_seconds=3600):
        return error_response("You already sent several supportive quick replies recently.", 429)

    data = request.get_json(silent=True) or {}
    response_key = str(data.get("response_key") or "").strip().lower()
    if response_key not in MOOD_QUICK_REPLIES:
        return error_response("Invalid quick response selection.", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied
        if not _are_friends_unblocked(cursor, my_id, target_id):
            return error_response("Quick responses are only allowed between unblocked friends.", 403)

        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ? LIMIT 1", (target_id,))
        target_mood = _serialize_mood_row(cursor.fetchone())
        if not target_mood or target_mood["visibility"] == "hidden":
            return error_response("This friend does not have an active mood right now.", 404)
        if target_mood["visibility"] == "selected" and my_id not in target_mood["audience_ids"]:
            return error_response("This mood is not shared with you.", 403)

        cursor.execute("SELECT name, username FROM chat_users WHERE id = ?", (my_id,))
        me = cursor.fetchone()
        sender_label = (me["name"] or f"@{me['username']}") if me else "A friend"
        reply_meta = MOOD_QUICK_REPLIES[response_key]

        cursor.execute(
            """INSERT INTO chat_user_mood_responses (sender_id, target_user_id, mood_key, response_key)
               VALUES (?, ?, ?, ?)""",
            (my_id, target_id, target_mood["mood_key"], response_key),
        )
        notif_title = f"Mood Connect • {sender_label}"
        notif_body = f"{reply_meta['emoji']} {reply_meta['label']}"
        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, NULL, ?, ?)""",
            (target_id, notif_title, notif_body),
        )
        record_feature_analytics(cursor, "mood_connect", "mood_quick_reply", platform=_request_platform())
        conn.commit()
        _notify_user_social_event(target_id)

        try:
            from notifications.notification_service import send_chat_device_push, send_chat_push

            threading.Thread(
                target=send_chat_push,
                args=(target_id, notif_title, notif_body, "/chat", f"mood-reply-{my_id}"),
                daemon=True,
            ).start()
            threading.Thread(
                target=send_chat_device_push,
                args=(target_id, notif_title, notif_body, "/chat"),
                daemon=True,
            ).start()
        except Exception as push_exc:
            logger.debug("Mood reply push skipped: %s", push_exc)

        return success_response({"sent": True, "response": reply_meta}, "Supportive quick reply sent")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Feature #3: Privacy Shield Baseline (URL / Domain Safety Inspection)
# ---------------------------------------------------------------------------
SHORTENER_DOMAINS = frozenset({
    "bit.ly", "tinyurl.com", "t.co", "goo.gl", "rb.gy", "cutt.ly",
    "is.gd", "ow.ly", "lnkd.in", "buff.ly", "shorturl.at", "s.id",
    "linktr.ee", "tiny.cc", "v.gd", "t.ly", "rebrand.ly", "short.io",
})

RISKY_TLDS = frozenset({
    "tk", "ml", "ga", "cf", "gq", "zip", "mov", "top", "click", "loan", "work", "xyz",
})

BRAND_LURE_KEYWORDS = (
    "jdlx", "upi", "paytm", "phonepe", "gpay", "bhim", "sbi", "hdfc", "icici",
    "axisbank", "kotak", "rbi", "kyc", "verify", "login", "signin", "wallet",
    "reward", "prize", "lottery", "otp", "bank", "whatsapp", "telegram", "support",
)

KNOWN_RISKY_TEST_DOMAINS = frozenset({
    "phishing-example.invalid",
    "testsafebrowsing.appspot.com",
    "evil-jdlx-verify.example",
})

URL_ONLY_RE = re.compile(r"^https?://[^\s<>{}|\^`\"']{1,2040}$", re.IGNORECASE)


def _normalize_domain(hostname):
    host = str(hostname or "").strip().lower().rstrip(".")
    if host.startswith("www.") and len(host) > 4:
        return host[4:]
    return host


def _evaluate_url_rules(raw_url):
    parsed = urlparse(raw_url)
    scheme = (parsed.scheme or "").lower()
    raw_host = (parsed.hostname or "").strip().lower().rstrip(".")
    domain = _normalize_domain(raw_host)

    reasons = []
    risk_score = 0
    is_shortened = False

    if not domain:
        return {
            "domain": "",
            "is_shortened": False,
            "reasons": ["Could not verify destination domain."],
            "risk_score": 2,
        }

    if domain in KNOWN_RISKY_TEST_DOMAINS:
        risk_score += 3
        reasons.append("Matched a known risky/phishing test domain.")

    if parsed.username or parsed.password or "@" in (parsed.netloc or ""):
        risk_score += 3
        reasons.append("Link embeds '@' userinfo, which can disguise the real destination host.")

    try:
        ipaddress.ip_address(raw_host.strip("[]"))
        risk_score += 2
        reasons.append("Link points directly to a raw IP address instead of a named domain.")
    except ValueError:
        pass

    if "xn--" in raw_host:
        risk_score += 2
        reasons.append("Domain uses Punycode (internationalized characters) which can imitate trusted sites.")

    if domain in SHORTENER_DOMAINS or any(domain.endswith("." + s) for s in SHORTENER_DOMAINS):
        is_shortened = True
        risk_score += 1
        reasons.append("Shortened link hides the final destination URL until visited.")

    tld = domain.rsplit(".", 1)[-1] if "." in domain else ""
    has_lure_word = any(kw in domain or kw in (parsed.path or "").lower() for kw in BRAND_LURE_KEYWORDS)
    if tld in RISKY_TLDS:
        risk_score += 2 if has_lure_word else 1
        reasons.append(f"Domain uses a higher-abuse '.{tld}' top-level domain.")
    if has_lure_word and any(sep in domain for sep in ("-", ".")) and not domain.endswith("jdlxmobile.in"):
        if "jdlx" in domain:
            risk_score += 3
            reasons.append("Domain contains 'jdlx' outside official jdlxmobile.in domains.")
        elif any(w in domain for w in ("kyc", "verify", "otp", "prize", "lottery")):
            risk_score += 2
            reasons.append("Link contains common account-verification or reward lure keywords.")

    if scheme == "http":
        risk_score += 1
        reasons.append("Uses unencrypted HTTP instead of HTTPS; traffic may be intercepted.")

    return {
        "domain": domain,
        "is_shortened": is_shortened,
        "reasons": reasons,
        "risk_score": risk_score,
    }


@chat_innovation_bp.route("/safety/check-url", methods=["POST"])
@chat_token_required
def check_url_safety():
    """Evaluate a single clicked URL using local rules + privacy-reviewed reputation."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("privacy_shield_check", f"user_{my_id}", max_requests=60, window_seconds=60):
        return error_response("Too many link checks. Please wait a moment.", 429)

    data = request.get_json(silent=True) or {}
    raw_url = str(data.get("url") or "").strip()
    external_consented = bool(data.get("external_lookup_consented"))
    if not raw_url or not URL_ONLY_RE.match(raw_url):
        return error_response("Please provide a single valid http/https URL.", 400)

    local = _evaluate_url_rules(raw_url)
    domain = local["domain"]
    reasons = list(local["reasons"])
    risk_score = local["risk_score"]
    external_lookup_used = False

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "privacy_shield", "Privacy Shield"):
            return denied

        cursor.execute(
            """SELECT COUNT(DISTINCT reporter_id) AS reporters
               FROM chat_safety_domain_reports
               WHERE domain = ?""",
            (domain,),
        )
        row = cursor.fetchone()
        community_reports = int(row["reporters"] or 0) if row else 0
        if community_reports >= 2:
            risk_score += 3
            reasons.append(f"Reported as suspicious by {community_reports} JDLX Chat users.")
        elif community_reports == 1:
            risk_score += 1
            reasons.append("Previously flagged once by a JDLX Chat user; verify carefully.")

        # Optional privacy-reviewed external reputation endpoint (explicit user opt-in only).
        lookup_endpoint = (os.environ.get("PRIVACY_SHIELD_LOOKUP_URL") or "").strip()
        if external_consented and lookup_endpoint and domain:
            try:
                url_hash = hashlib.sha256(raw_url.encode("utf-8")).hexdigest()
                resp = requests.post(
                    lookup_endpoint,
                    json={"domain": domain, "url_hash": url_hash},
                    timeout=3.0,
                )
                external_lookup_used = True
                if resp.ok:
                    ext = resp.json() if resp.content else {}
                    if ext.get("flagged"):
                        risk_score += 3
                        reasons.append(str(ext.get("reason") or "Flagged by external link reputation service."))
            except Exception as ext_exc:
                logger.warning("Privacy Shield external lookup skipped: %s", ext_exc)

        if risk_score >= 3:
            risk_level = "high"
        elif risk_score >= 1 or local["is_shortened"]:
            risk_level = "caution"
        else:
            risk_level = "unverified"

        record_feature_analytics(cursor, "privacy_shield", "link_checked", platform=_request_platform())
        if risk_level in ("high", "caution"):
            record_feature_analytics(cursor, "privacy_shield", "link_warned", platform=_request_platform())
        conn.commit()

        return success_response(
            {
                "url": raw_url,
                "domain": domain,
                "risk_level": risk_level,
                "is_shortened": local["is_shortened"],
                "community_reports": community_reports,
                "reasons": reasons,
                "external_lookup_available": bool(lookup_endpoint),
                "external_lookup_used": external_lookup_used,
                "caution_notice": (
                    "No automated check can guarantee a link is 100% safe. "
                    "Only continue if you trust the sender and recognize the destination."
                ),
            },
            "URL safety check complete",
        )
    finally:
        conn.close()


@chat_innovation_bp.route("/safety/report-link", methods=["POST"])
@chat_token_required
def report_suspicious_link():
    """Store a domain + URL hash report (never stores chat message text)."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("privacy_shield_report", f"user_{my_id}", max_requests=15, window_seconds=3600):
        return error_response("Too many link reports. Please try again later.", 429)

    data = request.get_json(silent=True) or {}
    raw_url = str(data.get("url") or "").strip()
    if not raw_url or not URL_ONLY_RE.match(raw_url):
        return error_response("Please provide a valid URL to report.", 400)

    parsed = urlparse(raw_url)
    domain = _normalize_domain(parsed.hostname)
    if not domain:
        return error_response("Invalid link domain.", 400)

    reason = str(data.get("reason") or "suspicious_link").strip().lower()
    if reason not in {"phishing", "scam", "malware", "spam", "suspicious_link"}:
        reason = "suspicious_link"

    room_id = data.get("room_id")
    if room_id is not None:
        try:
            room_id = int(room_id)
        except (TypeError, ValueError):
            return error_response("Invalid room_id", 400)

    url_hash = hashlib.sha256(raw_url.encode("utf-8")).hexdigest()
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "privacy_shield", "Privacy Shield"):
            return denied
        if room_id is not None:
            _room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
            if not allowed:
                return error_response("Access denied to room", 403)

        cursor.execute(
            """INSERT INTO chat_safety_domain_reports (reporter_id, room_id, domain, url_hash, reason)
               VALUES (?, ?, ?, ?, ?)""",
            (my_id, room_id, domain, url_hash, reason),
        )
        record_feature_analytics(cursor, "privacy_shield", "link_reported", platform=_request_platform())
        conn.commit()
        return success_response({"reported": True, "domain": domain}, "Suspicious link reported")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Feature #11: JDLX Reconnect (Gentle Inactivity Suggestions & Push MVP)
# ---------------------------------------------------------------------------
ALLOWED_RECONNECT_MILESTONES = (7, 15, 30)
RECONNECT_COOLDOWN_DAYS = 7
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

GENTLE_RECONNECT_COPIES = (
    "Kaafi waqt ho gaya! Agar mann ho, aaj apne dost ka haal pooch sakte hain.",
    "It's been a little while — if you feel like it, drop a quick hello today.",
)


def _validate_hhmm(val, default):
    s = str(val or "").strip()
    return s if _HHMM_RE.match(s) else default


def _validate_timezone(tz_name):
    s = str(tz_name or "").strip() or "Asia/Kolkata"
    try:
        ZoneInfo(s)
        return s
    except Exception:
        return "Asia/Kolkata"


def _parse_milestones(raw_val):
    if isinstance(raw_val, str):
        try:
            raw_val = json.loads(raw_val)
        except Exception:
            raw_val = [7]
    if not isinstance(raw_val, list):
        return [7]
    cleaned = sorted({int(x) for x in raw_val if str(x).isdigit() and int(x) in ALLOWED_RECONNECT_MILESTONES})
    return cleaned or [7]


def _is_in_quiet_hours(now_utc, quiet_start, quiet_end, tz_name):
    if not quiet_start or not quiet_end or quiet_start == quiet_end:
        return False
    try:
        local_dt = now_utc.astimezone(ZoneInfo(_validate_timezone(tz_name)))
        now_mins = local_dt.hour * 60 + local_dt.minute
        sh, sm = map(int, _validate_hhmm(quiet_start, "22:00").split(":"))
        eh, em = map(int, _validate_hhmm(quiet_end, "08:00").split(":"))
        start_mins = sh * 60 + sm
        end_mins = eh * 60 + em
        if start_mins < end_mins:
            return start_mins <= now_mins < end_mins
        return now_mins >= start_mins or now_mins < end_mins
    except Exception:
        return False


def _load_reconnect_settings(cursor, user_id):
    cursor.execute("SELECT * FROM chat_reconnect_settings WHERE user_id = ? LIMIT 1", (user_id,))
    row = cursor.fetchone()
    if not row:
        return {
            "enabled": False,  # MVP: opt-in by default
            "milestones": [7],
            "quiet_start": "22:00",
            "quiet_end": "08:00",
            "lock_screen_privacy": True,
            "timezone": "Asia/Kolkata",
        }
    return {
        "enabled": bool(row["enabled"]),
        "milestones": _parse_milestones(row["milestones_json"]),
        "quiet_start": _validate_hhmm(row["quiet_start"], "22:00"),
        "quiet_end": _validate_hhmm(row["quiet_end"], "08:00"),
        "lock_screen_privacy": bool(row["lock_screen_privacy"]),
        "timezone": _validate_timezone(row["timezone"]),
    }


def evaluate_reconnect_candidates(cursor, user_id, *, now_utc=None, include_all_rooms=False):
    """Metadata-only evaluation of eligible direct friend chats for reconnect.

    - Never reads message content (only last non-deleted message ID + timestamp).
    - Opening a chat or typing without sending never resets inactivity.
    - Excludes blocked, inactive/deleted, muted, or snoozed conversations.
    - Enforces 7-day cooldown and resets automatically after new message activity.
    """
    now_utc = now_utc or _utc_now()
    settings = _load_reconnect_settings(cursor, user_id)
    in_quiet = _is_in_quiet_hours(now_utc, settings["quiet_start"], settings["quiet_end"], settings["timezone"])
    if not settings["enabled"] and not include_all_rooms:
        return [], settings, in_quiet

    cursor.execute(
        """SELECT
               r.id AS room_id,
               u.id AS friend_id,
               u.name AS friend_name,
               u.username AS friend_username,
               u.profile_image AS friend_avatar,
               (SELECT m.id FROM official_chat_messages m
                WHERE m.room_id = r.id AND COALESCE(m.deleted, 0) = 0
                ORDER BY m.id DESC LIMIT 1) AS last_msg_id,
               (SELECT m.created_at FROM official_chat_messages m
                WHERE m.room_id = r.id AND COALESCE(m.deleted, 0) = 0
                ORDER BY m.id DESC LIMIT 1) AS last_msg_at,
               rs.muted,
               rs.snoozed_until,
               rs.dismissed_at,
               rs.last_reminded_at,
               rs.last_milestone_days,
               rs.last_reminded_msg_id
           FROM official_chat_rooms r
           JOIN chat_users u
             ON u.id = CASE WHEN r.user_id = ? THEN r.user_two_id ELSE r.user_id END
           JOIN official_chat_friend_requests fr
             ON ((fr.sender_id = ? AND fr.receiver_id = u.id)
              OR (fr.receiver_id = ? AND fr.sender_id = u.id))
            AND fr.status = 'accepted'
           LEFT JOIN chat_reconnect_room_state rs
             ON rs.user_id = ? AND rs.room_id = r.id
           WHERE r.user_two_id IS NOT NULL
             AND COALESCE(NULLIF(r.room_type, ''), 'direct') = 'direct'
             AND (r.user_id = ? OR r.user_two_id = ?)
             AND u.is_active = 1
             AND NOT EXISTS(
                 SELECT 1 FROM chat_blocks b
                 WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                    OR (b.blocker_id = u.id AND b.blocked_id = ?)
             )""",
        (user_id, user_id, user_id, user_id, user_id, user_id, user_id, user_id),
    )

    milestones = sorted(settings["milestones"])
    candidates = []
    for row in cursor.fetchall():
        last_msg_id = int(row["last_msg_id"] or 0)
        last_msg_dt = _parse_utc_dt(row["last_msg_at"])
        if not last_msg_id or not last_msg_dt:
            # Never chatted yet or missing baseline meaningful message — don't nudge blindly.
            continue

        muted = bool(row["muted"])
        snoozed_until_dt = _parse_utc_dt(row["snoozed_until"])
        snoozed = bool(snoozed_until_dt and snoozed_until_dt > now_utc)
        dismissed_dt = _parse_utc_dt(row["dismissed_at"])
        reminded_dt = _parse_utc_dt(row["last_reminded_at"])
        last_reminded_msg_id = int(row["last_reminded_msg_id"] or 0)
        last_milestone_days = int(row["last_milestone_days"] or 0)

        days_inactive = int((now_utc - last_msg_dt).total_seconds() // 86400)

        # Reset cycle when new meaningful activity occurred after previous reminder.
        new_activity_since_reminder = last_msg_id > last_reminded_msg_id
        effective_last_milestone = 0 if new_activity_since_reminder else last_milestone_days

        # Pick highest configured milestone reached that hasn't been used in this cycle.
        matched_milestone = None
        for m in milestones:
            if days_inactive >= m and m > effective_last_milestone:
                matched_milestone = m

        dismissed_current_cycle = bool(dismissed_dt and dismissed_dt >= last_msg_dt)
        in_cooldown = bool(reminded_dt and (now_utc - reminded_dt).total_seconds() < RECONNECT_COOLDOWN_DAYS * 86400)
        eligible = (
            settings["enabled"]
            and not muted
            and not snoozed
            and not dismissed_current_cycle
            and not in_cooldown
            and matched_milestone is not None
        )

        if not eligible and not include_all_rooms:
            continue

        friend_name = row["friend_name"] or (f"@{row['friend_username']}" if row["friend_username"] else "Friend")
        gentle_copy = GENTLE_RECONNECT_COPIES[row["room_id"] % len(GENTLE_RECONNECT_COPIES)]
        idempotency_key = (
            f"reconnect:{user_id}:{row['room_id']}:{last_msg_id}:{matched_milestone or 0}"
        )
        candidates.append(
            {
                "room_id": row["room_id"],
                "friend_id": row["friend_id"],
                "friend_name": friend_name,
                "friend_username": row["friend_username"],
                "friend_avatar": row["friend_avatar"],
                "days_inactive": days_inactive,
                "milestone_days": matched_milestone,
                "last_msg_id": last_msg_id,
                "last_activity_at": format_utc_iso(row["last_msg_at"]),
                "muted": muted,
                "snoozed_until": format_utc_iso(row["snoozed_until"]) if snoozed else None,
                "eligible": eligible,
                "gentle_copy": gentle_copy,
                "idempotency_key": idempotency_key,
            }
        )

    candidates.sort(key=lambda c: (-int(c["eligible"]), -c["days_inactive"]))
    return candidates, settings, in_quiet


def dispatch_reconnect_reminders_for_user(cursor, user_id, *, now_utc=None, send_push=True):
    """Evaluate and idempotently deliver due reconnect nudges for one user."""
    now_utc = now_utc or _utc_now()
    if not _is_feature_enabled(cursor, "reconnect_mvp"):
        return []

    candidates, settings, in_quiet = evaluate_reconnect_candidates(cursor, user_id, now_utc=now_utc)
    if not settings["enabled"] or in_quiet or not candidates:
        return []

    delivered = []
    # Cap per-sweep notifications per user to avoid notification flood.
    for item in candidates[:3]:
        idem_key = item["idempotency_key"]
        inserted_rows = cursor.execute(
            """INSERT INTO chat_reconnect_deliveries
                 (idempotency_key, user_id, room_id, milestone_days)
               VALUES (?, ?, ?, ?)
               ON CONFLICT(idempotency_key) DO NOTHING
               RETURNING idempotency_key""",
            (idem_key, user_id, item["room_id"], item["milestone_days"]),
        ).fetchall()
        if not inserted_rows:
            continue

        now_sql = now_utc.strftime("%Y-%m-%d %H:%M:%S")
        cursor.execute(
            """INSERT INTO chat_reconnect_room_state
                 (user_id, room_id, muted, last_reminded_at, last_milestone_days, last_reminded_msg_id, updated_at)
               VALUES (?, ?, 0, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, room_id) DO UPDATE SET
                 last_reminded_at = excluded.last_reminded_at,
                 last_milestone_days = excluded.last_milestone_days,
                 last_reminded_msg_id = excluded.last_reminded_msg_id,
                 updated_at = CURRENT_TIMESTAMP""",
            (user_id, item["room_id"], now_sql, item["milestone_days"], item["last_msg_id"]),
        )

        # Lock-screen privacy: keep OS push generic when enabled.
        privacy_hidden = bool(settings["lock_screen_privacy"])
        push_title = "JDLX Chat • Gentle Reconnect" if privacy_hidden else f"Say hi to {item['friend_name']}"
        push_body = item["gentle_copy"]
        push_url = f"/chat?room={item['room_id']}&reconnect=1"

        cursor.execute(
            """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
               VALUES (?, ?, ?, ?)""",
            (user_id, item["room_id"], f"Say hi to {item['friend_name']}", push_body),
        )
        has_apk = cursor.execute(
            "SELECT 1 FROM chat_push_tokens WHERE chat_user_id = ? LIMIT 1",
            (user_id,),
        ).fetchone()
        record_feature_analytics(
            cursor,
            "reconnect_mvp",
            "delivered",
            platform="apk" if has_apk else "web",
        )
        delivered.append({**item, "push_title": push_title, "push_body": push_body, "push_url": push_url})

        if send_push:
            try:
                from notifications.notification_service import send_chat_device_push, send_chat_push

                threading.Thread(
                    target=send_chat_push,
                    kwargs={
                        "chat_user_id": user_id,
                        "title": push_title,
                        "body": push_body,
                        "url": push_url,
                        "tag": f"reconnect-{item['room_id']}",
                        "extra": {"type": "reconnect_nudge", "room_id": item["room_id"]},
                    },
                    daemon=True,
                ).start()
                # Send data-only payload for APK so native CallMessagingService renders
                # interactive Message / Later / Dismiss actions & respects lock-screen privacy.
                threading.Thread(
                    target=send_chat_device_push,
                    kwargs={
                        "chat_user_id": user_id,
                        "title": push_title,
                        "body": push_body,
                        "url": push_url,
                        "data": {
                            "type": "reconnect_nudge",
                            "room_id": str(item["room_id"]),
                            "friend_name": "" if privacy_hidden else item["friend_name"],
                            "lock_screen_privacy": "1" if privacy_hidden else "0",
                            "title": push_title,
                            "body": push_body,
                        },
                        "channel_id": "reconnect",
                        "tag": f"reconnect-{item['room_id']}",
                        "include_notification": False,
                    },
                    daemon=True,
                ).start()
            except Exception as exc:
                logger.warning("Reconnect push delivery error for user=%s: %s", user_id, exc)

    return delivered


def run_reconnect_cycle(*, now_utc=None, send_push=True):
    """Run one background sweep across all users who opted in to Reconnect."""
    conn = get_db()
    total_delivered = 0
    try:
        cursor = conn.cursor()
        if not _is_feature_enabled(cursor, "reconnect_mvp"):
            return 0
        cursor.execute(
            """SELECT s.user_id
               FROM chat_reconnect_settings s
               JOIN chat_users u ON u.id = s.user_id
               WHERE s.enabled = 1 AND u.is_active = 1"""
        )
        user_ids = [int(r["user_id"]) for r in cursor.fetchall()]
        for uid in user_ids:
            sent = dispatch_reconnect_reminders_for_user(cursor, uid, now_utc=now_utc, send_push=send_push)
            total_delivered += len(sent)
        conn.commit()
        return total_delivered
    except Exception as exc:
        logger.warning("Reconnect cycle failed: %s", exc)
        return total_delivered
    finally:
        conn.close()


_SCHEDULER_LOCK = threading.Lock()
_SCHEDULER_STARTED = False


def start_reconnect_scheduler_if_needed(app=None):
    """Start a lightweight daemon sweep every 30 minutes in production WSGI."""
    global _SCHEDULER_STARTED
    if "pytest" in sys.modules or os.environ.get("PYTEST_CURRENT_TEST"):
        return False
    if app is not None and app.config.get("TESTING"):
        return False
    if os.environ.get("DISABLE_RECONNECT_SCHEDULER") == "1":
        return False
    with _SCHEDULER_LOCK:
        if _SCHEDULER_STARTED:
            return False
        _SCHEDULER_STARTED = True

    def _loop():
        # Wait briefly after boot so health probes and DB migrations finish first.
        time.sleep(45)
        while True:
            run_reconnect_cycle()
            time.sleep(1800)

    threading.Thread(target=_loop, name="jdlx-reconnect-scheduler", daemon=True).start()
    return True


@chat_innovation_bp.route("/reconnect/settings", methods=["GET"])
@chat_token_required
def get_reconnect_settings():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        settings = _load_reconnect_settings(cursor, my_id)
        return success_response({"settings": settings}, "Reconnect settings retrieved")
    finally:
        conn.close()


@chat_innovation_bp.route("/reconnect/settings", methods=["PUT"])
@chat_token_required
def update_reconnect_settings():
    my_id = request.chat_user["user_id"]
    data = request.get_json(silent=True) or {}

    enabled = 1 if bool(data.get("enabled")) else 0
    milestones = _parse_milestones(data.get("milestones", [7]))
    quiet_start = _validate_hhmm(data.get("quiet_start"), "22:00")
    quiet_end = _validate_hhmm(data.get("quiet_end"), "08:00")
    lock_screen_privacy = 1 if data.get("lock_screen_privacy", True) else 0
    timezone_name = _validate_timezone(data.get("timezone"))

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied

        cursor.execute(
            """INSERT INTO chat_reconnect_settings
                 (user_id, enabled, milestones_json, quiet_start, quiet_end, lock_screen_privacy, timezone, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id) DO UPDATE SET
                 enabled = excluded.enabled,
                 milestones_json = excluded.milestones_json,
                 quiet_start = excluded.quiet_start,
                 quiet_end = excluded.quiet_end,
                 lock_screen_privacy = excluded.lock_screen_privacy,
                 timezone = excluded.timezone,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, enabled, json.dumps(milestones), quiet_start, quiet_end, lock_screen_privacy, timezone_name),
        )
        if not enabled:
            record_feature_analytics(cursor, "reconnect_mvp", "opt_out", platform=_request_platform())
        conn.commit()
        return success_response(
            {"settings": _load_reconnect_settings(cursor, my_id)},
            "Reconnect preferences saved",
        )
    finally:
        conn.close()


@chat_innovation_bp.route("/reconnect/suggestions", methods=["GET"])
@chat_token_required
def get_reconnect_suggestions():
    my_id = request.chat_user["user_id"]
    include_all = request.args.get("include_all") == "1"
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        candidates, settings, in_quiet = evaluate_reconnect_candidates(
            cursor, my_id, include_all_rooms=include_all
        )
        return success_response(
            {
                "suggestions": [c for c in candidates if c["eligible"]],
                "rooms": candidates if include_all else None,
                "settings": settings,
                "in_quiet_hours": in_quiet,
            },
            "Reconnect suggestions retrieved",
        )
    finally:
        conn.close()


def _verify_direct_room_access(cursor, room_id, my_id):
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not room:
        return None, error_response("Chat room not found", 404)
    if not allowed or not room.get("user_two_id") or room.get("room_type") == "group":
        return None, error_response("Reconnect applies to direct friend chats only", 403)
    return room, None


@chat_innovation_bp.route("/reconnect/rooms/<int:room_id>/snooze", methods=["POST"])
@chat_token_required
def snooze_reconnect_room(room_id):
    my_id = request.chat_user["user_id"]
    data = request.get_json(silent=True) or {}
    try:
        days = int(data.get("days", 1))
    except (TypeError, ValueError):
        days = 1
    if days not in (1, 7):
        return error_response("Snooze must be 1 day or 7 days", 400)

    snoozed_until = (_utc_now() + datetime.timedelta(days=days)).strftime("%Y-%m-%d %H:%M:%S")
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        _room, err = _verify_direct_room_access(cursor, room_id, my_id)
        if err:
            return err

        cursor.execute(
            """INSERT INTO chat_reconnect_room_state (user_id, room_id, snoozed_until, updated_at)
               VALUES (?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, room_id) DO UPDATE SET
                 snoozed_until = excluded.snoozed_until,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, room_id, snoozed_until),
        )
        record_feature_analytics(cursor, "reconnect_mvp", "snoozed", platform=_request_platform())
        conn.commit()
        return success_response({"room_id": room_id, "snoozed_until": format_utc_iso(snoozed_until)}, "Snoozed")
    finally:
        conn.close()


@chat_innovation_bp.route("/reconnect/rooms/<int:room_id>/dismiss", methods=["POST"])
@chat_token_required
def dismiss_reconnect_room(room_id):
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        _room, err = _verify_direct_room_access(cursor, room_id, my_id)
        if err:
            return err

        cursor.execute(
            """INSERT INTO chat_reconnect_room_state (user_id, room_id, dismissed_at, updated_at)
               VALUES (?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, room_id) DO UPDATE SET
                 dismissed_at = CURRENT_TIMESTAMP,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, room_id),
        )
        record_feature_analytics(cursor, "reconnect_mvp", "dismissed", platform=_request_platform())
        conn.commit()
        return success_response({"room_id": room_id, "dismissed": True}, "Reconnect suggestion dismissed")
    finally:
        conn.close()


@chat_innovation_bp.route("/reconnect/rooms/<int:room_id>/mute", methods=["POST"])
@chat_token_required
def mute_reconnect_room(room_id):
    my_id = request.chat_user["user_id"]
    data = request.get_json(silent=True) or {}
    muted = 1 if data.get("muted", True) else 0

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        _room, err = _verify_direct_room_access(cursor, room_id, my_id)
        if err:
            return err

        cursor.execute(
            """INSERT INTO chat_reconnect_room_state (user_id, room_id, muted, updated_at)
               VALUES (?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id, room_id) DO UPDATE SET
                 muted = excluded.muted,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, room_id, muted),
        )
        if muted:
            record_feature_analytics(cursor, "reconnect_mvp", "muted", platform=_request_platform())
        conn.commit()
        return success_response({"room_id": room_id, "muted": bool(muted)}, "Reconnect mute updated")
    finally:
        conn.close()


@chat_innovation_bp.route("/reconnect/run-check", methods=["POST"])
@chat_token_required
def trigger_reconnect_check():
    """Manually evaluate & idempotently dispatch due reconnect nudges for self."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("reconnect_check", f"user_{my_id}", max_requests=10, window_seconds=3600):
        return error_response("Reconnect check limit reached", 429)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        delivered = dispatch_reconnect_reminders_for_user(cursor, my_id)
        conn.commit()
        return success_response(
            {"delivered_count": len(delivered), "delivered": delivered},
            "Reconnect check complete",
        )
    finally:
        conn.close()
