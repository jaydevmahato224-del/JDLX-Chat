"""JDLX Chat Innovation Routes (Phase 0 Foundation + Order 1 & Order 2 MVPs).

Strictly isolated to ``chat_users`` and ``official_chat_*`` tables — never reads
or modifies storefront ``users`` / ``orders`` / ``wallet`` data.

Order 1 Features:
  - Feature Flags & Privacy-Preserving Aggregate Analytics (Phase 0)
  - 11. JDLX Reconnect (configurable milestones, quiet hours, snooze, conversation starters)
  - 2. Mood Connect (manual mood, audience visibility, expiry, quick reply)
  - 3. Privacy Shield Baseline (local rules + community/optional URL checks)

Order 2 Features:
  - 1. Secret Message Capsule (text-only scheduled unlock, E2EE-compatible)
  - 5. Our Memories (private per-user E2EE saves, timeline, notes, cleanup)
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
import uuid
from urllib.parse import urlparse
from zoneinfo import ZoneInfo

import requests
from flask import Blueprint, request

from notifications.dispatch import submit_push_task

from chat_routes import (
    DEFAULT_CHAT_FRONTEND_URL,
    _group_member_ids,
    _insert_group_notifications,
    _is_safe_media_or_avatar_url,
    _log_chat_admin_audit,
    _notify_room_event,
    _notify_user_social_event,
    _require_chat_config_admin,
    _validate_media_ref_ownership,
    admin_token_required,
    broadcast_supabase_chat_event,
    chat_token_required,
    check_chat_rate_limit,
    format_utc_iso,
    get_chat_room_for_user,
)
from music_schema import FLAGS as MUSIC_FLAGS
from database import get_db, get_ghost_settings_for_user
from media_signing import refresh_media_url
from mood_checkins import TIMEZONE_ALIASES, canonicalize_timezone, mood_reminder_loop, mood_zone, record_checkin
from utils.response_utils import error_response, success_response, json_dict_body

logger = logging.getLogger(__name__)

chat_innovation_bp = Blueprint("chat_innovation", __name__, url_prefix="/api/chat")

# ---------------------------------------------------------------------------
# Feature Flags & Privacy-Preserving Aggregate Analytics
# ---------------------------------------------------------------------------
DEFAULT_FEATURE_FLAGS = {
    **dict.fromkeys(MUSIC_FLAGS, False),
    "vibe_youtube_only": False,
    "reconnect_mvp": True,
    "mood_connect": True,
    "privacy_shield": True,
    "secret_capsule": True,
    "our_memories": True,
    "ghost_mode": True,
    "status_stories": True,
    "chat_ludo": True,
}

ALLOWED_ANALYTICS_FEATURES = frozenset({
    "reconnect_mvp",
    "mood_connect",
    "privacy_shield",
    "secret_capsule",
    "our_memories",
    "ghost_mode",
    "status_stories",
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
    "capsule_scheduled",
    "capsule_edited",
    "capsule_cancelled",
    "capsule_unlocked",
    "capsule_expired",
    "memory_saved",
    "memory_unsaved",
    "memory_edited",
    "memory_exported",
    "memory_cleaned",
    "ghost_opened",
    "ghost_saved",
    "status_posted",
    "status_viewed",
    "status_deleted",
    "status_replied",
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
        # Never issue a storage URL when the listener policy cannot be verified.
        flags.update(vibe_youtube_only=True, music_youtube=False)
    if flags["vibe_youtube_only"]:
        # These uses require stored audio. Keep their configured values in
        # the database so they resume automatically when audio is restored.
        flags.update(music_profile=False, music_mood=False, music_status=False)
    return flags


def _is_feature_enabled(cursor, flag_key):
    flags = _load_feature_flags(cursor)
    return bool(flags.get(flag_key, False))


def _require_feature_enabled(cursor, flag_key, label="This feature", *, flags=None):
    if not (flags.get(flag_key) if flags is not None else _is_feature_enabled(cursor, flag_key)):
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
        resp, status = success_response({"flags": flags}, "Feature flags retrieved")
        resp.headers["Cache-Control"] = "no-store"
        return resp, status
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/admin/features", methods=["POST"])
@admin_token_required
def update_innovation_feature():
    """Toggle a feature flag for staged rollout or instant rollback."""
    if denied := _require_chat_config_admin():
        return denied
    data = json_dict_body(request)
    flag_key = str(data.get("flag_key") or "").strip()
    if flag_key not in DEFAULT_FEATURE_FLAGS:
        return error_response("Unknown feature flag", 400)
    if flag_key == "vibe_youtube_only" and type(data.get("enabled")) is not bool:
        return error_response("Choose whether to enable YouTube-only mode.", 400)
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
        _log_chat_admin_audit(
            conn, 'ADMIN_FEATURE_FLAG', 'chat_feature_flags', None,
            f"flag_key={flag_key}, enabled={bool(enabled)}",
        )
        conn.commit()
        return success_response({"flag_key": flag_key, "enabled": bool(enabled)}, "Feature flag updated")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/analytics/event", methods=["POST"])
@chat_token_required
def log_innovation_analytics_event():
    """Record a privacy-preserving aggregate UI/feature interaction counter."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("innovation_analytics", f"user_{my_id}", max_requests=120, window_seconds=60):
        return error_response("Too many analytics events", 429)

    data = json_dict_body(request)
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
        if conn is not None:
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
        if conn is not None:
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
    "fresh": {"key": "fresh", "label": "Fresh", "emoji": "😎", "hint": "Feeling great & energized"},
    "sleepy": {"key": "sleepy", "label": "Sleepy", "emoji": "😴", "hint": "Need coffee ASAP"},
    "chilling": {"key": "chilling", "label": "Chilling", "emoji": "😌", "hint": "Taking it easy"},
    "vibing": {"key": "vibing", "label": "Vibing", "emoji": "🎧", "hint": "In the groove"},
    "energetic": {"key": "energetic", "label": "Energetic", "emoji": "🔥", "hint": "Hyped up & active"},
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
             AND fr.status = 'accepted'
             AND NOT EXISTS (SELECT 1 FROM chat_users WHERE role = 'team_system'
                             AND id IN (fr.sender_id, fr.receiver_id))""",
        (user_id, user_id, user_id),
    )
    return {int(row["fid"]) for row in cursor.fetchall()}


def _are_friends_unblocked(cursor, user_a, user_b):
    cursor.execute(
        """SELECT
             EXISTS(SELECT 1 FROM official_chat_friend_requests
                    WHERE ((sender_id = ? AND receiver_id = ?)
                        OR (sender_id = ? AND receiver_id = ?))
                      AND status = 'accepted'
                      AND NOT EXISTS (SELECT 1 FROM chat_users WHERE role = 'team_system'
                                      AND id IN (sender_id, receiver_id))) AS friends,
             EXISTS(SELECT 1 FROM chat_blocks
                    WHERE (blocker_id = ? AND blocked_id = ?)
                       OR (blocker_id = ? AND blocked_id = ?)) AS blocked""",
        (user_a, user_b, user_b, user_a, user_a, user_b, user_b, user_a),
    )
    row = cursor.fetchone()
    return bool(row and row["friends"] and not row["blocked"])


def _serialize_mood_row(row, *, include_song=True):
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
        "music_track_id": row["music_track_id"] if include_song else None,
        "label": meta["label"],
        "emoji": meta["emoji"],
        "hint": meta["hint"],
        "note": row["note"] or "",
        "visibility": row["visibility"] or "friends",
        "audience_ids": audience_ids,
        "expires_at": format_utc_iso(row["expires_at"]) if row["expires_at"] else None,
        "updated_at": format_utc_iso(row["updated_at"]) if row["updated_at"] else None,
    }


def _notify_mood_change(cursor, user_id, previous, current):
    # Invalidate both audiences after a visibility change. Only the authenticated
    # /friends/moods read supplies content, never the broadcast itself.
    friends = _accepted_friend_ids(cursor, user_id)
    _notify_user_social_event(*friends)
    recipients = {user_id}
    for mood in (previous, current):
        if mood and mood["visibility"] == "friends":
            recipients.update(friends)
        elif mood and mood["visibility"] == "selected":
            recipients.update(friends.intersection(mood["audience_ids"]))
    if len(recipients) > 1:
        cursor.execute(
            """SELECT blocked_id AS uid FROM chat_blocks WHERE blocker_id = ?
               UNION SELECT blocker_id AS uid FROM chat_blocks WHERE blocked_id = ?""",
            (user_id, user_id),
        )
        recipients.difference_update(row["uid"] for row in cursor.fetchall())
    events = [(f"chat_user_{uid}", "mood_event", {}) for uid in recipients]
    for start in range(0, len(events), 100):
        broadcast_supabase_chat_event(events[start:start + 100])


@chat_innovation_bp.route("/mood/check-in", methods=["PUT"])
@chat_token_required
def update_mood_checkin():
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)
    zone = mood_zone(data.get("timezone")) if isinstance(data, dict) else None
    if not zone:
        return error_response("Invalid check-in timezone", 400)
    if not check_chat_rate_limit("mood_checkin", f"user_{my_id}", max_requests=30, window_seconds=60):
        return error_response("Too many check-ins. Please wait a moment.", 429)
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect"):
            return denied
        skipped = data.get("skip") is True
        record_checkin(cursor, my_id, zone, _utc_now(), handled=skipped)
        conn.commit()
        if skipped:
            broadcast_supabase_chat_event([(f"chat_user_{my_id}", "mood_event", {})])
        return success_response({"skipped": skipped}, "Check-in updated")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/mood", methods=["GET"])
@chat_token_required
def get_my_mood():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        flags = _load_feature_flags(cursor)
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect", flags=flags):
            return denied
        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ? LIMIT 1", (my_id,))
        row = cursor.fetchone()
        mood = _serialize_mood_row(row, include_song=flags["music_mood"])
        if row and mood is None:
            # Do not delete a fresh selection made between this read and cleanup.
            cursor.execute(
                "DELETE FROM chat_user_moods WHERE user_id = ? AND mood_key = ? AND expires_at IS ?",
                (my_id, row["mood_key"], row["expires_at"]),
            )
            conn.commit()
        cursor.execute("SELECT timezone, handled_day FROM chat_mood_checkins WHERE user_id = ?", (my_id,))
        checkin = cursor.fetchone()
        return success_response(
            {
                "mood": mood,
                "checkin": dict(checkin) if checkin else {},
                "catalog": list(MOOD_CATALOG.values()),
                "quick_replies": list(MOOD_QUICK_REPLIES.values()),
            },
            "Mood status retrieved",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/mood", methods=["PUT"])
@chat_token_required
def upsert_my_mood():
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("mood_update", f"user_{my_id}", max_requests=30, window_seconds=3600):
        return error_response("Too many mood updates. Please wait a moment.", 429)

    data = json_dict_body(request)
    if not isinstance(data, dict):
        return error_response("Invalid mood selection", 400)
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
    zone = mood_zone(data.get("timezone"))
    for_today = data.get("for_today") is True
    now = _utc_now()
    if for_today:
        if not zone:
            return error_response("Invalid check-in timezone", 400)
        tomorrow = now.astimezone(zone).date() + datetime.timedelta(days=1)
        midnight = datetime.datetime.combine(tomorrow, datetime.time.min, tzinfo=zone)
        expires_at_sql = midnight.astimezone(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M:%S")
    elif raw_expiry is not None and raw_expiry != "" and raw_expiry != 0:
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
        flags = _load_feature_flags(cursor)
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect", flags=flags):
            return denied

        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ?", (my_id,))
        previous = _serialize_mood_row(cursor.fetchone())
        if for_today and previous:
            # A one-tap change must never broaden an existing private audience.
            visibility = previous["visibility"]
            raw_audience = previous["audience_ids"]
            note = previous["note"]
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
                 music_track_id = CASE WHEN chat_user_moods.mood_key = excluded.mood_key
                    AND (chat_user_moods.expires_at IS NULL OR chat_user_moods.expires_at > CURRENT_TIMESTAMP)
                    THEN chat_user_moods.music_track_id END,
                 mood_key = excluded.mood_key,
                 note = excluded.note,
                 visibility = excluded.visibility,
                 audience_ids_json = excluded.audience_ids_json,
                 expires_at = excluded.expires_at,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, mood_key, note, visibility, json.dumps(clean_audience), expires_at_sql),
        )
        if zone:
            record_checkin(cursor, my_id, zone, now, handled=True)
        record_feature_analytics(cursor, "mood_connect", "mood_shared", platform=_request_platform())
        conn.commit()

        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ? LIMIT 1", (my_id,))
        saved = _serialize_mood_row(cursor.fetchone(), include_song=flags["music_mood"])

        _notify_mood_change(cursor, my_id, previous, saved)

        return success_response({"mood": saved}, "Mood updated")
    finally:
        if conn is not None:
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
        cursor.execute("SELECT * FROM chat_user_moods WHERE user_id = ?", (my_id,))
        previous = _serialize_mood_row(cursor.fetchone())
        cursor.execute("DELETE FROM chat_user_moods WHERE user_id = ?", (my_id,))
        data = request.get_json(silent=True)
        zone = mood_zone(data.get("timezone")) if isinstance(data, dict) else None
        if zone:
            record_checkin(cursor, my_id, zone, _utc_now(), handled=True)
        record_feature_analytics(cursor, "mood_connect", "mood_cleared", platform=_request_platform())
        conn.commit()
        _notify_mood_change(cursor, my_id, previous, None)
        return success_response({"cleared": True}, "Mood cleared")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/friends/moods", methods=["GET"])
@chat_token_required
def get_friends_moods():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        flags = _load_feature_flags(cursor)
        if denied := _require_feature_enabled(cursor, "mood_connect", "Mood Connect", flags=flags):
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
                 AND u.is_active = 1 AND COALESCE(u.role, '') != 'team_system'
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
            serialized = _serialize_mood_row(row, include_song=flags["music_mood"])
            if not serialized:
                continue
            if serialized["visibility"] == "selected" and my_id not in serialized["audience_ids"]:
                continue
            serialized.pop("audience_ids", None)
            serialized["name"] = row["name"]
            serialized["username"] = row["username"]
            serialized["profile_image"] = refresh_media_url(row["profile_image"]) if row["profile_image"] else row["profile_image"]
            friend_moods.append(serialized)

        cursor.execute(
            """SELECT r.id, r.sender_id, r.mood_key, r.response_key, r.created_at,
                      u.name AS sender_name, u.username AS sender_username
               FROM chat_user_mood_responses r
               JOIN chat_users u ON u.id = r.sender_id
               WHERE r.target_user_id = ?
                 AND u.is_active = 1 AND COALESCE(u.role, '') != 'team_system'
                 AND NOT EXISTS(
                     SELECT 1 FROM chat_blocks b
                     WHERE (b.blocker_id = ? AND b.blocked_id = r.sender_id)
                        OR (b.blocker_id = r.sender_id AND b.blocked_id = ?)
                 )
                 AND r.created_at >= datetime('now', '-24 hours')
               ORDER BY r.id DESC
               LIMIT 10""",
            (my_id, my_id, my_id),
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
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/mood/<int:target_id>/quick-reply", methods=["POST"])
@chat_token_required
def send_mood_quick_reply(target_id):
    my_id = request.chat_user["user_id"]
    if target_id == my_id:
        return error_response("You cannot send a mood reaction to yourself.", 400)
    if not check_chat_rate_limit("mood_quick_reply", f"user_{my_id}_{target_id}", max_requests=6, window_seconds=3600):
        return error_response("You already sent several supportive quick replies recently.", 429)

    data = json_dict_body(request)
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

            submit_push_task(
                send_chat_push,
                target_id,
                notif_title,
                notif_body,
                "/chat",
                f"mood-reply-{my_id}",
            )
            submit_push_task(
                send_chat_device_push,
                target_id,
                notif_title,
                notif_body,
                "/chat",
            )
        except Exception as push_exc:
            logger.debug("Mood reply push skipped: %s", push_exc)

        return success_response({"sent": True, "response": reply_meta}, "Supportive quick reply sent")
    finally:
        if conn is not None:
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
    known_brand_host = (
        raw_host == urlparse(DEFAULT_CHAT_FRONTEND_URL).hostname
        or domain == "jdlxmobile.in" or domain.endswith(".jdlxmobile.in")
    )
    if has_lure_word and any(sep in domain for sep in ("-", ".")) and not known_brand_host:
        if "jdlx" in domain:
            risk_score += 3
            reasons.append("This website uses the JDLX name on an unrecognized domain.")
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

    data = json_dict_body(request)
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
            # Release DB permit before outbound HTTP so slow reputation checks never starve _ACTIVE_SEM.
            conn.close()
            conn = None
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
            conn = get_db()
            cursor = conn.cursor()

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
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/safety/report-link", methods=["POST"])
@chat_token_required
def report_suspicious_link():
    """Store a domain + URL hash report (never stores chat message text)."""
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("privacy_shield_report", f"user_{my_id}", max_requests=15, window_seconds=3600):
        return error_response("Too many link reports. Please try again later.", 429)

    data = json_dict_body(request)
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
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# Feature #11: JDLX Reconnect
# ---------------------------------------------------------------------------
ALLOWED_RECONNECT_MILESTONES = (7, 15, 30)
RECONNECT_COOLDOWN_DAYS = 7
RECONNECT_CARD_WINDOW = datetime.timedelta(hours=24)
RECONNECT_LANGUAGES = ("mixed", "hinglish", "english")
_HHMM_RE = re.compile(r"^([01]\d|2[0-3]):([0-5]\d)$")

# Copy is chosen from the length of the gap, never from conversation text.
# Even with a private lock screen the body can be shown, so keep names out.
_RECONNECT_COPY = {
    "hinglish": {
        7: ("Dost ka hafta kaisa raha? Pooch ke dekho 😊", "Chhota sa hello? Bas haal-chaal pooch lo 👋"),
        15: ("Thoda waqt ho gaya. Aaj thodi gupshup ho jaaye?", "‘Aur batao, kya naya hai?’ se baat shuru karein?"),
        30: ("Kaafi din ho gaye. Ek simple ‘kaise ho?’ se shuru karo.", "Purane dost se catch up karein? Jab mann ho, hello bol do."),
    },
    "english": {
        7: ("How’s your friend’s week going? Ask them 😊", "Got a minute to say hello? 👋"),
        15: ("It’s been a little while. What’s new with your friend?", "Feel like catching up? A quick hello could get you started."),
        30: ("It’s been a while. A simple “How have you been?” is enough.", "Thinking of an old friend? Say hi when you feel like it."),
    },
}
_RECONNECT_STARTERS = {
    "hinglish": {
        7: ("Hey 👋 Kya haal hai?", "Ye hafta kaisa raha?", "Aaj kuch mazedaar hua?"),
        15: ("Hey, sab kaisa chal raha hai?", "Aur batao, kya naya hai?", "Is weekend thodi gupshup karein?"),
        30: ("Kaafi din ho gaye! Kaise ho?", "Aaj tumhari yaad aayi 😊 Sab badhiya?", "Kabhi time mile toh catch up karein?"),
    },
    "english": {
        7: ("Hey! How’s your week going?", "Hi 👋 How are you?", "Anything fun happen today?"),
        15: ("Hey, what’s new with you?", "How’s everything going?", "Free for a catch-up this weekend?"),
        30: ("It’s been a while! How have you been?", "Hey, I was thinking of you today 😊", "Want to catch up sometime?"),
    },
}


def _reconnect_copy(days_inactive, language, room_id, last_msg_id):
    gap = 30 if days_inactive >= 30 else 15 if days_inactive >= 15 else 7
    # Stable across refreshes, with variety across rooms and new chat cycles.
    seed = hashlib.blake2s(f"{room_id}:{last_msg_id}:{gap}".encode(), digest_size=1).digest()[0]
    primary = ("hinglish", "english")[seed % 2] if language == "mixed" else language
    variants = _RECONNECT_COPY[primary][gap]
    copy = variants[(seed // 2) % len(variants)]
    starters = list(_RECONNECT_STARTERS[primary][gap])
    if language == "mixed":
        other = "english" if primary == "hinglish" else "hinglish"
        starters[1] = _RECONNECT_STARTERS[other][gap][1]
    return copy, starters


def _validate_hhmm(val, default):
    s = str(val or "").strip()
    return s if _HHMM_RE.match(s) else default


_TIMEZONE_ALIASES = TIMEZONE_ALIASES


def _canonicalize_timezone(tz_name):
    return canonicalize_timezone(str(tz_name or "")) or "Asia/Kolkata"


def _validate_timezone(tz_name):
    s = _canonicalize_timezone(tz_name)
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


def _load_admin_reconnect_config(cursor):
    """Read admin-managed global Reconnect policy from system_settings, if set."""
    row = cursor.execute(
        "SELECT value FROM system_settings WHERE key = 'admin_reconnect_config' LIMIT 1"
    ).fetchone()
    if not row or not row["value"]:
        return None
    try:
        raw = json.loads(row["value"])
    except Exception:
        return None
    if not isinstance(raw, dict):
        return None
    language = raw.get("reminder_language")
    return {
        "locked": bool(raw.get("locked", True)),
        "milestones": _parse_milestones(raw.get("milestones", [7, 15, 30])),
        "quiet_start": _validate_hhmm(raw.get("quiet_start"), "22:00"),
        "quiet_end": _validate_hhmm(raw.get("quiet_end"), "08:00"),
        "lock_screen_privacy": bool(raw.get("lock_screen_privacy", True)),
        "timezone": _validate_timezone(raw.get("timezone")),
        "reminder_language": language if language in RECONNECT_LANGUAGES else "mixed",
    }


def get_admin_reconnect_state(cursor):
    """Return full JDLX Reconnect policy & delivery stats for the Admin Panel."""
    admin_cfg = _load_admin_reconnect_config(cursor)
    feature_enabled = _is_feature_enabled(cursor, "reconnect_mvp")
    config = admin_cfg or {
        "locked": True,
        "milestones": [7, 15, 30],
        "quiet_start": "22:00",
        "quiet_end": "08:00",
        "lock_screen_privacy": True,
        "timezone": "Asia/Kolkata",
        "reminder_language": "mixed",
    }
    deliveries_total = cursor.execute("SELECT COUNT(*) FROM chat_reconnect_deliveries").fetchone()[0] or 0
    active_users = cursor.execute(
        "SELECT COUNT(*) FROM chat_users WHERE is_active = 1 AND COALESCE(role, '') != 'team_system'"
    ).fetchone()[0] or 0
    snoozed_rooms = cursor.execute(
        "SELECT COUNT(*) FROM chat_reconnect_room_state WHERE snoozed_until IS NOT NULL AND datetime(snoozed_until) > datetime('now')"
    ).fetchone()[0] or 0
    muted_rooms = cursor.execute(
        "SELECT COUNT(*) FROM chat_reconnect_room_state WHERE COALESCE(muted, 0) = 1"
    ).fetchone()[0] or 0
    return {
        "enabled": feature_enabled,
        "configured": admin_cfg is not None,
        **config,
        "stats": {
            "deliveries_total": int(deliveries_total),
            "active_users": int(active_users),
            "snoozed_rooms": int(snoozed_rooms),
            "muted_rooms": int(muted_rooms),
        },
    }


def save_admin_reconnect_config(cursor, data):
    """Persist admin-managed global JDLX Reconnect configuration & feature flag."""
    payload = data if isinstance(data, dict) else {}
    existing = get_admin_reconnect_state(cursor)

    enabled = bool(payload["enabled"]) if "enabled" in payload else bool(existing["enabled"])
    locked = bool(payload["locked"]) if "locked" in payload else bool(existing.get("locked", True))
    milestones = _parse_milestones(payload.get("milestones", existing["milestones"]))
    quiet_start = _validate_hhmm(payload.get("quiet_start"), existing["quiet_start"])
    quiet_end = _validate_hhmm(payload.get("quiet_end"), existing["quiet_end"])
    lock_screen_privacy = (
        bool(payload["lock_screen_privacy"])
        if "lock_screen_privacy" in payload
        else bool(existing["lock_screen_privacy"])
    )
    timezone_name = _validate_timezone(payload.get("timezone") or existing["timezone"])
    language = payload.get("reminder_language")
    if language is None:
        language = existing["reminder_language"]
    elif language not in RECONNECT_LANGUAGES:
        raise ValueError("Unsupported reminder language")

    stored = {
        "locked": locked,
        "milestones": milestones,
        "quiet_start": quiet_start,
        "quiet_end": quiet_end,
        "lock_screen_privacy": lock_screen_privacy,
        "timezone": timezone_name,
        "reminder_language": language,
    }
    cursor.execute(
        """INSERT INTO system_settings (key, value) VALUES ('admin_reconnect_config', ?)
           ON CONFLICT(key) DO UPDATE SET value = excluded.value""",
        (json.dumps(stored),),
    )
    cursor.execute(
        """INSERT INTO chat_feature_flags (flag_key, enabled, updated_at)
           VALUES ('reconnect_mvp', ?, CURRENT_TIMESTAMP)
           ON CONFLICT(flag_key) DO UPDATE SET enabled = excluded.enabled, updated_at = CURRENT_TIMESTAMP""",
        (1 if enabled else 0,),
    )
    return get_admin_reconnect_state(cursor)


_RECONNECT_SWEEP_CTX = threading.local()
_RECONNECT_CTX_UNSET = object()


def _load_reconnect_settings(cursor, user_id):
    cached_cfg = getattr(_RECONNECT_SWEEP_CTX, "admin_cfg", _RECONNECT_CTX_UNSET)
    admin_cfg = _load_admin_reconnect_config(cursor) if cached_cfg is _RECONNECT_CTX_UNSET else cached_cfg
    if admin_cfg and admin_cfg.get("locked"):
        cached_enabled = getattr(_RECONNECT_SWEEP_CTX, "feature_enabled", _RECONNECT_CTX_UNSET)
        enabled = _is_feature_enabled(cursor, "reconnect_mvp") if cached_enabled is _RECONNECT_CTX_UNSET else bool(cached_enabled)
        return {
            "enabled": enabled,
            "milestones": admin_cfg["milestones"],
            "quiet_start": admin_cfg["quiet_start"],
            "quiet_end": admin_cfg["quiet_end"],
            "lock_screen_privacy": admin_cfg["lock_screen_privacy"],
            "timezone": admin_cfg["timezone"],
            "reminder_language": admin_cfg["reminder_language"],
            "locked": True,
        }
    cursor.execute("SELECT * FROM chat_reconnect_settings WHERE user_id = ? LIMIT 1", (user_id,))
    row = cursor.fetchone()
    if not row:
        return {
            "enabled": True,  # Active by default for every ID; user may disable anytime
            "milestones": [7],
            "quiet_start": "22:00",
            "quiet_end": "08:00",
            "lock_screen_privacy": True,
            "timezone": "Asia/Kolkata",
            "reminder_language": "mixed",
            "locked": False,
        }
    return {
        "enabled": bool(row["enabled"]),
        "milestones": _parse_milestones(row["milestones_json"]),
        "quiet_start": _validate_hhmm(row["quiet_start"], "22:00"),
        "quiet_end": _validate_hhmm(row["quiet_end"], "08:00"),
        "lock_screen_privacy": bool(row["lock_screen_privacy"]),
        "timezone": _validate_timezone(row["timezone"]),
        "reminder_language": row["reminder_language"] if row["reminder_language"] in RECONNECT_LANGUAGES else "mixed",
        "locked": False,
    }


def evaluate_reconnect_candidates(cursor, user_id, *, now_utc=None, include_all_rooms=False, include_recent=False):
    """Metadata-only evaluation of eligible direct friend chats for reconnect.

    - Only message IDs, timestamps and participation metadata are used.
    - Opening a chat or typing without sending never resets inactivity.
    - Excludes blocked, inactive/deleted, muted, or snoozed conversations.
    - Enforces 7-day cooldown and resets automatically after new message activity.
    """
    now_utc = now_utc or _utc_now()
    settings = _load_reconnect_settings(cursor, user_id)
    in_quiet = _is_in_quiet_hours(now_utc, settings["quiet_start"], settings["quiet_end"], settings["timezone"])
    if not settings["enabled"] and not include_all_rooms:
        return [], settings, in_quiet

    # Only inspect participation for chats old enough to be ranked. Eligibility
    # still uses the exact parsed timestamp and the full milestone rules below.
    milestones = sorted(settings["milestones"])
    cutoff = (now_utc - datetime.timedelta(days=milestones[0])).strftime("%Y-%m-%d %H:%M:%S")
    cursor.execute(
        """SELECT
               r.id AS room_id,
               u.id AS friend_id,
               u.name AS friend_name,
               u.username AS friend_username,
               u.profile_image AS friend_avatar,
               last_msg.id AS last_msg_id,
               last_msg.created_at AS last_msg_at,
               CASE WHEN datetime(last_msg.created_at) <= ? AND COALESCE(rs.muted, 0) = 0 THEN
               (SELECT COUNT(DISTINCT recent.user_id) FROM (
                    SELECT m.user_id FROM official_chat_messages m
                    WHERE m.room_id = r.id AND COALESCE(m.deleted, 0) = 0
                      AND m.id > COALESCE(c.cleared_upto_id, 0)
                      AND m.user_id IN (r.user_id, r.user_two_id)
                      AND NOT EXISTS (SELECT 1 FROM chat_message_hides h
                                      WHERE h.user_id = ? AND h.message_id = m.id)
                    ORDER BY m.id DESC LIMIT 10
               ) recent) ELSE 0 END AS participant_count,
               rs.muted,
               rs.snoozed_until,
               rs.dismissed_at,
               rs.last_reminded_at,
               rs.last_milestone_days,
               rs.last_reminded_msg_id
           FROM official_chat_rooms r
           JOIN chat_users u
             ON u.id = CASE WHEN r.user_id = ? THEN r.user_two_id ELSE r.user_id END
           LEFT JOIN official_chat_room_clears c ON c.user_id = ? AND c.room_id = r.id
           JOIN official_chat_messages last_msg ON last_msg.id = (
               SELECT m.id FROM official_chat_messages m
               WHERE m.room_id = r.id AND COALESCE(m.deleted, 0) = 0
                 AND m.id > COALESCE(c.cleared_upto_id, 0)
               ORDER BY m.id DESC LIMIT 1
           )
           LEFT JOIN chat_reconnect_room_state rs
             ON rs.user_id = ? AND rs.room_id = r.id
           WHERE r.user_two_id IS NOT NULL
             AND COALESCE(NULLIF(r.room_type, ''), 'direct') = 'direct'
             AND (r.user_id = ? OR r.user_two_id = ?)
             AND u.is_active = 1 AND COALESCE(u.role, '') != 'team_system'
             AND EXISTS(
                 SELECT 1 FROM official_chat_friend_requests fr
                 WHERE ((fr.sender_id = ? AND fr.receiver_id = u.id)
                     OR (fr.receiver_id = ? AND fr.sender_id = u.id))
                   AND fr.status = 'accepted'
             )
             AND NOT EXISTS(SELECT 1 FROM chat_message_hides h
                            WHERE h.user_id = ? AND h.message_id = last_msg.id)
             AND NOT EXISTS(
                 SELECT 1 FROM chat_blocks b
                 WHERE (b.blocker_id = ? AND b.blocked_id = u.id)
                    OR (b.blocker_id = u.id AND b.blocked_id = ?)
             )""",
        (cutoff,) + (user_id,) * 11,
    )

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
        allowed = (
            settings["enabled"]
            and not muted
            and not snoozed
            and not dismissed_current_cycle
        )
        eligible = allowed and not in_cooldown and matched_milestone is not None

        # A delivered nudge remains actionable in the inbox for one day. "Later"
        # moves that window without bypassing the existing push cooldown or key.
        returning = bool(
            snoozed_until_dt and last_msg_dt < snoozed_until_dt <= now_utc
            and (not reminded_dt or snoozed_until_dt > reminded_dt)
        )
        card_start = snoozed_until_dt if returning else reminded_dt
        recent = bool(
            allowed and not eligible and reminded_dt and last_reminded_msg_id == last_msg_id
            and last_milestone_days in milestones and card_start <= now_utc < card_start + RECONNECT_CARD_WINDOW
        )

        if not eligible and not include_all_rooms and not (include_recent and recent):
            continue

        friend_name = row["friend_name"] or (f"@{row['friend_username']}" if row["friend_username"] else "Friend")
        gentle_copy, starters = _reconnect_copy(
            days_inactive, settings["reminder_language"], row["room_id"], last_msg_id
        )
        milestone = last_milestone_days if recent else matched_milestone
        idempotency_key = f"reconnect:{user_id}:{row['room_id']}:{last_msg_id}:{milestone or 0}"
        candidates.append(
            {
                "room_id": row["room_id"],
                "friend_id": row["friend_id"],
                "friend_name": friend_name,
                "friend_username": row["friend_username"],
                "friend_avatar": refresh_media_url(row["friend_avatar"]) if row["friend_avatar"] else row["friend_avatar"],
                "days_inactive": days_inactive,
                "milestone_days": milestone,
                "last_msg_id": last_msg_id,
                "last_activity_at": format_utc_iso(row["last_msg_at"]),
                "muted": muted,
                "snoozed_until": format_utc_iso(row["snoozed_until"]) if snoozed else None,
                "eligible": eligible,
                "recent": recent,
                "_priority": (not returning, row["participant_count"] < 2),
                "gentle_copy": gentle_copy,
                "starters": starters,
                "idempotency_key": idempotency_key,
            }
        )

    # Prioritize explicit snoozes, then two-way conversations. Keep all eligible
    # rooms and use the previous longest-silence ordering within each group.
    candidates.sort(key=lambda c: (not c["eligible"], c["_priority"], -c["days_inactive"], c["room_id"]))
    for candidate in candidates:
        del candidate["_priority"]
    return candidates, settings, in_quiet


def dispatch_reconnect_reminders_for_user(cursor, user_id, *, now_utc=None, send_push=True):
    """Evaluate and idempotently deliver due reconnect nudges for one user."""
    now_utc = now_utc or _utc_now()
    cached_enabled = getattr(_RECONNECT_SWEEP_CTX, "feature_enabled", _RECONNECT_CTX_UNSET)
    if cached_enabled is _RECONNECT_CTX_UNSET:
        if not _is_feature_enabled(cursor, "reconnect_mvp"):
            return []
    elif not cached_enabled:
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

                web_kwargs = {
                    "chat_user_id": user_id,
                    "title": push_title,
                    "body": push_body,
                    "url": push_url,
                    "tag": f"reconnect-{item['room_id']}",
                    "extra": {"type": "reconnect_nudge", "room_id": item["room_id"]},
                }
                apk_kwargs = {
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
                }
                submit_push_task(send_chat_push, **web_kwargs)
                submit_push_task(send_chat_device_push, **apk_kwargs)
            except Exception as exc:
                logger.warning("Reconnect push delivery error for user=%s: %s", user_id, exc)

    return delivered


RECONNECT_SWEEP_BATCH_SIZE = 100
RECONNECT_RUN_SYNC_WAIT_SECONDS = 1.5
_RECONNECT_SWEEP_LOCK = threading.Lock()
_RECONNECT_SWEEP_META_LOCK = threading.Lock()
_RECONNECT_SWEEP_THREAD = None
_RECONNECT_SWEEP_JOB = {
    "job_id": None,
    "status": "idle",
    "running": False,
    "already_running": False,
    "started_at": None,
    "finished_at": None,
    "processed_users": 0,
    "delivered_count": 0,
    "error": None,
}


def get_reconnect_sweep_status():
    """Return a snapshot of the active or most recent Reconnect sweep job."""
    with _RECONNECT_SWEEP_META_LOCK:
        return dict(_RECONNECT_SWEEP_JOB)


def _run_reconnect_cycle_locked(
    *,
    now_utc=None,
    send_push=True,
    batch_size=RECONNECT_SWEEP_BATCH_SIZE,
    progress_cb=None,
):
    """Run one keyset-paginated sweep across eligible users while lock is held."""
    try:
        batch_limit = max(1, min(int(batch_size or RECONNECT_SWEEP_BATCH_SIZE), 1000))
    except (TypeError, ValueError):
        batch_limit = RECONNECT_SWEEP_BATCH_SIZE

    conn = get_db()
    total_delivered = 0
    processed_users = 0
    try:
        cursor = conn.cursor()
        enabled = _is_feature_enabled(cursor, "reconnect_mvp")
        if not enabled:
            return 0
        admin_cfg = _load_admin_reconnect_config(cursor)
        # Cache sweep-wide flag/config in thread-local storage so per-user
        # evaluation skips redundant DB reads without changing helper signatures.
        _RECONNECT_SWEEP_CTX.feature_enabled = enabled
        _RECONNECT_SWEEP_CTX.admin_cfg = admin_cfg
        locked = bool(admin_cfg and admin_cfg.get("locked"))
        last_user_id = 0
        while True:
            if locked:
                cursor.execute(
                    """SELECT id AS user_id
                       FROM chat_users
                       WHERE is_active = 1
                         AND COALESCE(role, '') != 'team_system'
                         AND id > ?
                       ORDER BY id ASC
                       LIMIT ?""",
                    (last_user_id, batch_limit),
                )
            else:
                cursor.execute(
                    """SELECT u.id AS user_id
                       FROM chat_users u
                       LEFT JOIN chat_reconnect_settings s ON s.user_id = u.id
                       WHERE u.is_active = 1
                         AND COALESCE(u.role, '') != 'team_system'
                         AND COALESCE(s.enabled, 1) = 1
                         AND u.id > ?
                       ORDER BY u.id ASC
                       LIMIT ?""",
                    (last_user_id, batch_limit),
                )
            rows = cursor.fetchall()
            if not rows:
                break
            batch_ids = [int(r["user_id"]) for r in rows]
            last_user_id = batch_ids[-1]
            for uid in batch_ids:
                try:
                    sent = dispatch_reconnect_reminders_for_user(
                        cursor, uid, now_utc=now_utc, send_push=send_push
                    )
                    # Commit after every single user so SQLite/Turso's global
                    # write lock is never held across an entire 100-user batch.
                    conn.commit()
                    total_delivered += len(sent)
                except Exception as user_exc:
                    try:
                        conn.rollback()
                    except Exception:
                        pass
                    logger.warning("Reconnect dispatch failed for user=%s: %s", uid, user_exc)
                processed_users += 1
            if progress_cb is not None:
                try:
                    progress_cb(processed_users, total_delivered)
                except Exception:
                    pass
            if len(batch_ids) < batch_limit:
                break
        return total_delivered
    except Exception as exc:
        logger.warning("Reconnect cycle failed: %s", exc)
        if progress_cb is not None:
            raise
        return total_delivered
    finally:
        for attr in ("feature_enabled", "admin_cfg"):
            if hasattr(_RECONNECT_SWEEP_CTX, attr):
                delattr(_RECONNECT_SWEEP_CTX, attr)
        conn.close()


def _initialize_sweep_job():
    job_id = uuid.uuid4().hex[:12]
    started_at = format_utc_iso(_utc_now())
    with _RECONNECT_SWEEP_META_LOCK:
        _RECONNECT_SWEEP_JOB.update({
            "job_id": job_id,
            "status": "running",
            "running": True,
            "already_running": False,
            "started_at": started_at,
            "finished_at": None,
            "processed_users": 0,
            "delivered_count": 0,
            "error": None,
        })
    return job_id


def _run_tracked_cycle(job_id, *, now_utc=None, send_push=True, batch_size=RECONNECT_SWEEP_BATCH_SIZE, on_complete=None):
    def _progress(processed, delivered):
        with _RECONNECT_SWEEP_META_LOCK:
            if _RECONNECT_SWEEP_JOB.get("job_id") == job_id:
                _RECONNECT_SWEEP_JOB["processed_users"] = int(processed)
                _RECONNECT_SWEEP_JOB["delivered_count"] = int(delivered)

    try:
        delivered = _run_reconnect_cycle_locked(
            now_utc=now_utc,
            send_push=send_push,
            batch_size=batch_size,
            progress_cb=_progress,
        )
        if on_complete is not None:
            try:
                on_complete(int(delivered or 0))
            except Exception as cb_exc:
                logger.warning("Reconnect sweep completion callback failed: %s", cb_exc)
        with _RECONNECT_SWEEP_META_LOCK:
            _RECONNECT_SWEEP_JOB.update({
                "status": "completed",
                "running": False,
                "already_running": False,
                "finished_at": format_utc_iso(_utc_now()),
                "delivered_count": int(delivered or 0),
            })
        return int(delivered or 0)
    except Exception as exc:
        with _RECONNECT_SWEEP_META_LOCK:
            _RECONNECT_SWEEP_JOB.update({
                "status": "failed",
                "running": False,
                "already_running": False,
                "finished_at": format_utc_iso(_utc_now()),
                "error": str(exc),
            })
        raise


def run_reconnect_cycle(*, now_utc=None, send_push=True, batch_size=RECONNECT_SWEEP_BATCH_SIZE):
    """Run one background sweep across all eligible users (deduplicated via lock)."""
    if not _RECONNECT_SWEEP_LOCK.acquire(blocking=False):
        logger.info("Skipping overlapping reconnect cycle while another sweep is active")
        return 0
    job_id = _initialize_sweep_job()
    try:
        return _run_tracked_cycle(
            job_id,
            now_utc=now_utc,
            send_push=send_push,
            batch_size=batch_size,
        )
    finally:
        _RECONNECT_SWEEP_LOCK.release()


def start_reconnect_sweep_async(
    *,
    now_utc=None,
    send_push=True,
    batch_size=RECONNECT_SWEEP_BATCH_SIZE,
    wait_seconds=RECONNECT_RUN_SYNC_WAIT_SECONDS,
    on_complete=None,
):
    """Start a background paginated sweep or return the active sweep job if already running."""
    global _RECONNECT_SWEEP_THREAD
    if not _RECONNECT_SWEEP_LOCK.acquire(blocking=False):
        with _RECONNECT_SWEEP_META_LOCK:
            snapshot = dict(_RECONNECT_SWEEP_JOB)
        snapshot["already_running"] = True
        snapshot["running"] = True
        if snapshot.get("status") != "running":
            snapshot["status"] = "running"
        return snapshot

    job_id = _initialize_sweep_job()
    done_event = threading.Event()

    def _worker():
        try:
            _run_tracked_cycle(
                job_id,
                now_utc=now_utc,
                send_push=send_push,
                batch_size=batch_size,
                on_complete=on_complete,
            )
        finally:
            _RECONNECT_SWEEP_LOCK.release()
            done_event.set()

    worker = threading.Thread(target=_worker, name=f"reconnect-sweep-{job_id}", daemon=True)
    try:
        worker.start()
    except Exception as exc:
        with _RECONNECT_SWEEP_META_LOCK:
            _RECONNECT_SWEEP_JOB.update({
                "status": "failed",
                "running": False,
                "already_running": False,
                "finished_at": format_utc_iso(_utc_now()),
                "error": str(exc),
            })
        _RECONNECT_SWEEP_LOCK.release()
        done_event.set()
        raise

    with _RECONNECT_SWEEP_META_LOCK:
        _RECONNECT_SWEEP_THREAD = worker

    try:
        wait_val = max(0.0, float(wait_seconds or 0.0))
    except (TypeError, ValueError):
        wait_val = 0.0
    if wait_val > 0.0:
        done_event.wait(timeout=wait_val)
    return get_reconnect_sweep_status()


_SCHEDULER_LOCK = threading.Lock()
_SCHEDULER_STARTED = False


def start_reconnect_scheduler_if_needed(app=None):
    """Start the lightweight background scheduler in production WSGI.

    Runs Secret Message Capsule due-unlocks every 60 seconds and the Reconnect
    nudge sweep every 30 minutes (1800s). Morning reminders run independently.
    """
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
        time.sleep(20)
        elapsed_reconnect = 1800
        while True:
            try:
                unlock_due_capsules()
            except Exception as exc:
                logger.warning("Capsule unlock tick failed: %s", exc)
            if elapsed_reconnect >= 1800:
                try:
                    run_reconnect_cycle()
                except Exception as exc:
                    logger.warning("Reconnect cycle tick failed: %s", exc)
                elapsed_reconnect = 0
            time.sleep(60)
            elapsed_reconnect += 60

    threading.Thread(target=_loop, name="jdlx-innovation-scheduler", daemon=True).start()
    threading.Thread(target=mood_reminder_loop, name="jdlx-mood-reminders", daemon=True).start()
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
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/reconnect/settings", methods=["PUT"])
@chat_token_required
def update_reconnect_settings():
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)

    has_enabled = "enabled" in data
    enabled = 1 if bool(data.get("enabled")) else 0
    milestones = _parse_milestones(data.get("milestones", [7]))
    quiet_start = _validate_hhmm(data.get("quiet_start"), "22:00")
    quiet_end = _validate_hhmm(data.get("quiet_end"), "08:00")
    lock_screen_privacy = 1 if data.get("lock_screen_privacy", True) else 0
    timezone_name = _validate_timezone(data.get("timezone"))
    language = data.get("reminder_language")
    if language is not None and language not in RECONNECT_LANGUAGES:
        return error_response("Unsupported reminder language", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        admin_cfg = _load_admin_reconnect_config(cursor)
        if admin_cfg and admin_cfg.get("locked"):
            return error_response("JDLX Reconnect is managed by JDLX Admin.", 403)
        if not has_enabled:
            cur_row = cursor.execute(
                "SELECT enabled FROM chat_reconnect_settings WHERE user_id = ? LIMIT 1",
                (my_id,),
            ).fetchone()
            enabled = int(cur_row["enabled"]) if cur_row is not None else 1

        cursor.execute(
            """INSERT INTO chat_reconnect_settings
                 (user_id, enabled, milestones_json, quiet_start, quiet_end, lock_screen_privacy, timezone, reminder_language, updated_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id) DO UPDATE SET
                 enabled = excluded.enabled,
                 milestones_json = excluded.milestones_json,
                 quiet_start = excluded.quiet_start,
                 quiet_end = excluded.quiet_end,
                 lock_screen_privacy = excluded.lock_screen_privacy,
                 timezone = excluded.timezone,
                 reminder_language = COALESCE(?, chat_reconnect_settings.reminder_language),
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, enabled, json.dumps(milestones), quiet_start, quiet_end, lock_screen_privacy,
             timezone_name, language or "mixed", language),
        )
        if not enabled:
            record_feature_analytics(cursor, "reconnect_mvp", "opt_out", platform=_request_platform())
        conn.commit()
        return success_response(
            {"settings": _load_reconnect_settings(cursor, my_id)},
            "Reconnect preferences saved",
        )
    finally:
        if conn is not None:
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
            cursor, my_id, include_all_rooms=include_all, include_recent=True
        )
        return success_response(
            {
                "suggestions": [c for c in candidates if c["eligible"]],
                "recent_suggestions": [c for c in candidates if c["recent"]],
                "rooms": candidates if include_all else None,
                "settings": settings,
                "in_quiet_hours": in_quiet,
            },
            "Reconnect suggestions retrieved",
        )
    finally:
        if conn is not None:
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
    data = json_dict_body(request)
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
        if conn is not None:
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
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/reconnect/rooms/<int:room_id>/mute", methods=["POST"])
@chat_token_required
def mute_reconnect_room(room_id):
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)
    muted = 1 if data.get("muted", True) else 0

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "reconnect_mvp", "JDLX Reconnect"):
            return denied
        admin_cfg = _load_admin_reconnect_config(cursor)
        if admin_cfg and admin_cfg.get("locked"):
            return error_response("JDLX Reconnect is managed by JDLX Admin.", 403)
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
        if conn is not None:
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
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# 1. Secret Message Capsule (MVP — Text-only Scheduled Unlock)
# ---------------------------------------------------------------------------
CAPSULE_ALLOWED_PRESETS = frozenset({"24h", "birthday", "anniversary", "custom"})
CAPSULE_MAX_PENDING_PER_ROOM = 20
CAPSULE_MAX_LEAD_DAYS = 730


def _verify_capsule_room_write_access(cursor, room_id, my_id):
    """Verify sender can currently send messages/capsules in direct or group room."""
    room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
    if not room:
        return None, False, None, error_response("Chat room not found", 404)
    if not allowed:
        return None, False, None, error_response("Access denied to this chat room", 403)

    is_group = room.get("room_type") == "group"
    cursor.execute("SELECT id, name, username, is_active FROM chat_users WHERE id = ? LIMIT 1", (my_id,))
    me_row = cursor.fetchone()
    if not me_row or not me_row["is_active"]:
        return None, is_group, None, error_response("Sender account is inactive", 403)

    if is_group:
        if room.get("only_admins_post"):
            mem = cursor.execute(
                "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ? LIMIT 1",
                (room_id, my_id),
            ).fetchone()
            if not mem or (mem["role"] or "").lower() not in ("admin", "creator"):
                return None, True, None, error_response("Only group admins can schedule capsules in this group", 403)
        return room, True, None, None

    recipient_id = room["user_two_id"] if room.get("user_id") == my_id else room.get("user_id")
    if not recipient_id:
        return None, False, None, error_response("Invalid direct chat room", 400)

    cursor.execute(
        """SELECT
             EXISTS(SELECT 1 FROM chat_blocks
                    WHERE (blocker_id = ? AND blocked_id = ?)
                       OR (blocker_id = ? AND blocked_id = ?)) AS blocked,
             EXISTS(SELECT 1 FROM official_chat_friend_requests
                    WHERE ((sender_id = ? AND receiver_id = ?)
                        OR (sender_id = ? AND receiver_id = ?))
                      AND status = 'accepted') AS friends,
             (SELECT is_active FROM chat_users WHERE id = ? LIMIT 1) AS peer_active""",
        (my_id, recipient_id, recipient_id, my_id, my_id, recipient_id, recipient_id, my_id, recipient_id),
    )
    row = cursor.fetchone()
    if not row or not row["peer_active"]:
        return None, False, None, error_response("Recipient account is unavailable", 403)
    if row["blocked"]:
        return None, False, None, error_response("Cannot schedule a capsule while a block is active", 403)
    if not row["friends"]:
        return None, False, None, error_response("Capsules can only be sent to accepted friends", 403)
    return room, False, int(recipient_id), None


def _parse_capsule_unlock_time(data, now_utc):
    """Validate timezone + target unlock timestamp; return (unlock_dt_utc, tz_name, err)."""
    tz_name = _canonicalize_timezone(data.get("timezone"))
    if len(tz_name) > 64:
        return None, None, error_response("Invalid timezone", 400)
    try:
        tz = ZoneInfo(tz_name)
    except Exception:
        return None, None, error_response("Unsupported timezone", 400)

    preset = str(data.get("preset_type") or "custom").strip().lower()
    if preset not in CAPSULE_ALLOWED_PRESETS:
        return None, None, error_response("Invalid capsule preset type", 400)

    unlock_dt = _parse_utc_dt(data.get("unlock_at_utc"))
    if unlock_dt is None and data.get("local_datetime"):
        raw_local = str(data.get("local_datetime")).strip().replace(" ", "T")
        try:
            naive_local = datetime.datetime.fromisoformat(raw_local)
            if naive_local.tzinfo is not None:
                unlock_dt = naive_local.astimezone(datetime.timezone.utc)
            else:
                unlock_dt = naive_local.replace(tzinfo=tz).astimezone(datetime.timezone.utc)
        except Exception:
            return None, None, error_response("Invalid local unlock date/time format", 400)

    if unlock_dt is None and preset == "24h":
        unlock_dt = now_utc + datetime.timedelta(hours=24)

    if unlock_dt is None:
        return None, None, error_response("Unlock date and time are required", 400)

    min_unlock = now_utc + datetime.timedelta(seconds=50)
    max_unlock = now_utc + datetime.timedelta(days=CAPSULE_MAX_LEAD_DAYS)
    if unlock_dt < min_unlock:
        return None, None, error_response("Unlock time must be at least 1 minute in the future", 400)
    if unlock_dt > max_unlock:
        return None, None, error_response("Unlock time cannot exceed 2 years in the future", 400)

    return unlock_dt, tz_name, None


def _serialize_capsule_row(row, my_id, now_utc):
    """Serialize a capsule while preventing recipients from seeing locked content."""
    unlock_dt = _parse_utc_dt(row["unlock_at_utc"])
    is_sender = int(row["sender_id"]) == int(my_id)
    status = str(row["status"] or "scheduled")
    is_unlocked = status == "unlocked"
    seconds_remaining = (
        max(0, int((unlock_dt - now_utc).total_seconds()))
        if status == "scheduled" and unlock_dt
        else 0
    )

    # Strictly withhold ciphertext/payload from recipients until status == 'unlocked'.
    # Only the sender can inspect their own scheduled payload to support editing.
    can_expose_payload = is_unlocked or (is_sender and status == "scheduled")

    exposed_media_url = (row["media_url"] or None) if can_expose_payload else None
    if exposed_media_url:
        exposed_media_url = refresh_media_url(exposed_media_url)
    return {
        "id": int(row["id"]),
        "room_id": int(row["room_id"]),
        "sender_id": int(row["sender_id"]),
        "recipient_id": int(row["recipient_id"]) if row["recipient_id"] is not None else None,
        "sender_name": row["sender_name"] if "sender_name" in row.keys() else None,
        "sender_username": row["sender_username"] if "sender_username" in row.keys() else None,
        "title": row["title"] or "",
        "preset_type": row["preset_type"] or "custom",
        "encrypted_payload": (row["encrypted_payload"] or None) if can_expose_payload else None,
        "media_url": exposed_media_url,
        "unlock_at_utc": format_utc_iso(row["unlock_at_utc"]),
        "timezone": row["timezone"] or "Asia/Kolkata",
        "status": status,
        "is_mine": is_sender,
        "is_locked": status == "scheduled",
        "can_edit": bool(is_sender and status == "scheduled" and seconds_remaining > 0),
        "can_cancel": bool(is_sender and status == "scheduled"),
        "seconds_remaining": seconds_remaining,
        "unlocked_message_id": int(row["unlocked_message_id"]) if row["unlocked_message_id"] is not None else None,
        "created_at": format_utc_iso(row["created_at"]),
        "updated_at": format_utc_iso(row["updated_at"]),
        "unlocked_at": format_utc_iso(row["unlocked_at"]) if row["unlocked_at"] else None,
    }


def _send_capsule_unlock_notifications(cursor, cap_row, room, notify_user_ids, sender_username, send_push):
    """Send non-leaking unlock notifications via Web Push and Android APK FCM."""
    if not send_push or not notify_user_ids:
        return
    unique_ids = []
    seen_ids = set()
    for raw_uid in notify_user_ids:
        try:
            uid = int(raw_uid)
        except (TypeError, ValueError):
            continue
        if uid > 0 and uid not in seen_ids:
            seen_ids.add(uid)
            unique_ids.append(uid)
    if not unique_ids:
        return

    room_id = int(cap_row["room_id"])
    capsule_id = int(cap_row["id"])
    push_url = f"/chat?room={room_id}&capsule={capsule_id}"
    is_group = room.get("room_type") == "group"

    # Batch-fetch lock_screen_privacy in chunked IN queries instead of N+1 per recipient.
    privacy_map = {}
    for start in range(0, len(unique_ids), 200):
        chunk = unique_ids[start:start + 200]
        placeholders = ",".join("?" for _ in chunk)
        try:
            rows = cursor.execute(
                f"SELECT user_id, lock_screen_privacy FROM chat_reconnect_settings WHERE user_id IN ({placeholders})",
                tuple(chunk),
            ).fetchall()
            for row in rows:
                privacy_map[int(row["user_id"])] = bool(row["lock_screen_privacy"])
        except Exception:
            break

    try:
        from notifications.notification_service import send_chat_device_push, send_chat_push
    except Exception as exc:
        logger.warning("Capsule unlock push unavailable: %s", exc)
        return

    for uid in unique_ids:
        privacy_hidden = privacy_map.get(uid, True)

        if privacy_hidden:
            push_title = "Secret Capsule Unlocked"
            push_body = "Open JDLX Chat to reveal your scheduled capsule."
        elif is_group:
            push_title = f"Secret Capsule in {room.get('title') or 'Group'}"
            push_body = f"@{sender_username}'s scheduled capsule is now unlocked."
        else:
            push_title = f"Secret Capsule from @{sender_username}"
            push_body = "Tap to reveal your scheduled capsule message."

        try:
            submit_push_task(
                send_chat_push,
                chat_user_id=uid,
                title=push_title,
                body=push_body,
                url=push_url,
                tag=f"capsule-{capsule_id}",
                extra={"type": "capsule_unlock", "room_id": room_id, "capsule_id": capsule_id},
            )
            submit_push_task(
                send_chat_device_push,
                chat_user_id=uid,
                title=push_title,
                body=push_body,
                url=push_url,
                data={
                    "type": "capsule_unlock",
                    "room_id": str(room_id),
                    "capsule_id": str(capsule_id),
                    "sender_username": "" if privacy_hidden else str(sender_username or ""),
                    "lock_screen_privacy": "1" if privacy_hidden else "0",
                    "title": push_title,
                    "body": push_body,
                },
                channel_id="capsule",
                tag=f"capsule-{capsule_id}",
                include_notification=False,
            )
        except Exception as exc:
            logger.warning("Capsule unlock push failed for user=%s: %s", uid, exc)


def _unlock_due_capsules_with_cursor(cursor, conn=None, *, now_utc=None, send_push=True, room_id=None):
    """Atomically claim and unlock/expire due scheduled capsules."""
    now_utc = now_utc or _utc_now()
    if not _is_feature_enabled(cursor, "secret_capsule"):
        return []

    now_sql = now_utc.strftime("%Y-%m-%d %H:%M:%S")
    if room_id is not None:
        cursor.execute(
            """SELECT id FROM chat_message_capsules
               WHERE room_id = ?
                 AND ((status = 'scheduled' AND unlock_at_utc <= ?)
                   OR (status = 'unlocking' AND updated_at <= datetime('now', '-5 minutes')))
               ORDER BY unlock_at_utc ASC, id ASC
               LIMIT 50""",
            (int(room_id), now_sql),
        )
    else:
        cursor.execute(
            """SELECT id FROM chat_message_capsules
               WHERE (status = 'scheduled' AND unlock_at_utc <= ?)
                  OR (status = 'unlocking' AND updated_at <= datetime('now', '-5 minutes'))
               ORDER BY unlock_at_utc ASC, id ASC
               LIMIT 50""",
            (now_sql,),
        )
    due_ids = [int(r["id"]) for r in cursor.fetchall()]
    if not due_ids:
        return []

    results = []
    for capsule_id in due_ids:
        claimed_rows = cursor.execute(
            """UPDATE chat_message_capsules
               SET status = 'unlocking', updated_at = CURRENT_TIMESTAMP
               WHERE id = ?
                 AND ((status = 'scheduled' AND unlock_at_utc <= ?)
                   OR (status = 'unlocking' AND updated_at <= datetime('now', '-5 minutes')))
               RETURNING *""",
            (capsule_id, now_sql),
        ).fetchall()
        if not claimed_rows:
            continue

        cap = dict(claimed_rows[0])
        cap_room_id = int(cap["room_id"])
        sender_id = int(cap["sender_id"])

        room_row = cursor.execute(
            "SELECT * FROM official_chat_rooms WHERE id = ? LIMIT 1",
            (cap_room_id,),
        ).fetchone()
        sender_row = cursor.execute(
            "SELECT id, name, username, is_active FROM chat_users WHERE id = ? LIMIT 1",
            (sender_id,),
        ).fetchone()

        should_expire = False
        notify_ids = []
        recipient_id = None
        is_group = False

        if not room_row or not sender_row or not sender_row["is_active"]:
            should_expire = True
        else:
            room = dict(room_row)
            is_group = room.get("room_type") == "group"
            if is_group:
                is_still_member = cursor.execute(
                    "SELECT role FROM official_chat_group_members WHERE room_id = ? AND user_id = ? LIMIT 1",
                    (cap_room_id, sender_id),
                ).fetchone()
                if not is_still_member or (
                    room.get("only_admins_post")
                    and (is_still_member["role"] or "").lower() not in ("admin", "creator")
                ):
                    should_expire = True
                else:
                    member_rows = cursor.execute(
                        """SELECT gm.user_id FROM official_chat_group_members gm
                           JOIN chat_users u ON u.id = gm.user_id
                           WHERE gm.room_id = ? AND u.is_active = 1 AND gm.user_id != ?""",
                        (cap_room_id, sender_id),
                    ).fetchall()
                    notify_ids = [int(r["user_id"]) for r in member_rows]
            else:
                recipient_id = room["user_two_id"] if room.get("user_id") == sender_id else room.get("user_id")
                if not recipient_id:
                    should_expire = True
                else:
                    safety = cursor.execute(
                        """SELECT
                             EXISTS(SELECT 1 FROM chat_blocks
                                    WHERE (blocker_id = ? AND blocked_id = ?)
                                       OR (blocker_id = ? AND blocked_id = ?)) AS blocked,
                             EXISTS(SELECT 1 FROM official_chat_friend_requests
                                    WHERE ((sender_id = ? AND receiver_id = ?)
                                        OR (sender_id = ? AND receiver_id = ?))
                                      AND status = 'accepted') AS friends,
                             (SELECT is_active FROM chat_users WHERE id = ? LIMIT 1) AS peer_active""",
                        (
                            sender_id, recipient_id, recipient_id, sender_id,
                            sender_id, recipient_id, recipient_id, sender_id,
                            recipient_id,
                        ),
                    ).fetchone()
                    if not safety or not safety["peer_active"] or safety["blocked"] or not safety["friends"]:
                        should_expire = True
                    else:
                        notify_ids = [int(recipient_id)]

        if should_expire:
            cursor.execute(
                """UPDATE chat_message_capsules
                   SET status = 'expired', encrypted_payload = '', media_url = NULL,
                       updated_at = CURRENT_TIMESTAMP
                   WHERE id = ?""",
                (capsule_id,),
            )
            record_feature_analytics(cursor, "secret_capsule", "capsule_expired", platform="web")
            if conn is not None:
                conn.commit()
            _notify_room_event(cap_room_id)
            results.append({"id": capsule_id, "room_id": cap_room_id, "status": "expired"})
            continue

        sender_name = sender_row["name"] or "Friend"
        sender_username = sender_row["username"] or f"user_{sender_id}"
        payload = str(cap["encrypted_payload"] or "").strip()
        client_msg_id = f"capsule-{capsule_id}"
        now_ts = int(now_utc.timestamp())

        msg_rows = cursor.execute(
            """INSERT INTO official_chat_messages
                 (room_id, user_id, sender_type, sender_name, message, media_url,
                  message_type, is_read, username, reply_to_id, updated_at, created_at, client_message_id)
               VALUES (?, ?, 'user', ?, ?, ?, 'capsule', 0, ?, NULL, ?, ?, ?)
               ON CONFLICT(room_id, user_id, client_message_id) DO NOTHING
               RETURNING id""",
            (
                cap_room_id,
                sender_id,
                sender_name,
                payload,
                cap["media_url"],
                sender_username,
                now_ts,
                now_sql,
                client_msg_id,
            ),
        ).fetchall()
        if msg_rows:
            new_msg_id = int(msg_rows[0]["id"])
        else:
            existing_msg = cursor.execute(
                """SELECT id FROM official_chat_messages
                   WHERE room_id = ? AND user_id = ? AND client_message_id = ?
                   LIMIT 1""",
                (cap_room_id, sender_id, client_msg_id),
            ).fetchone()
            new_msg_id = int(existing_msg["id"]) if existing_msg else None

        cursor.execute(
            """UPDATE chat_message_capsules
               SET status = 'unlocked', unlocked_message_id = ?,
                   unlocked_at = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (new_msg_id, now_sql, capsule_id),
        )

        is_encrypted = payload.startswith(("enc:v1:", "enc:v2:"))
        room_preview = payload if is_encrypted else "Secret Capsule Unlocked"
        cursor.execute(
            """UPDATE official_chat_rooms
               SET last_message = ?, last_message_at = CURRENT_TIMESTAMP
               WHERE id = ?""",
            (room_preview, cap_room_id),
        )

        notif_title = "Secret Capsule Unlocked"
        notif_body = "Open chat to reveal your scheduled capsule."
        if is_group and notify_ids:
            _insert_group_notifications(cursor, cap_room_id, notify_ids, notif_title, notif_body)
        elif recipient_id:
            cursor.execute(
                """INSERT INTO official_chat_notifications (user_id, room_id, title, message)
                   VALUES (?, ?, ?, ?)""",
                (recipient_id, cap_room_id, notif_title, notif_body),
            )

        has_apk = cursor.execute(
            "SELECT 1 FROM chat_push_tokens WHERE chat_user_id = ? LIMIT 1",
            (sender_id,),
        ).fetchone()
        record_feature_analytics(
            cursor,
            "secret_capsule",
            "capsule_unlocked",
            platform="apk" if has_apk else "web",
        )
        if conn is not None:
            conn.commit()

        _notify_room_event(cap_room_id)
        if notify_ids:
            _notify_user_social_event(*notify_ids)
        _notify_user_social_event(sender_id)

        _send_capsule_unlock_notifications(cursor, cap, room, notify_ids, sender_username, send_push)
        results.append(
            {
                "id": capsule_id,
                "room_id": cap_room_id,
                "status": "unlocked",
                "unlocked_message_id": new_msg_id,
            }
        )

    return results


def unlock_due_capsules(*, now_utc=None, send_push=True, room_id=None):
    """Run one atomic sweep to unlock or cleanly expire all due message capsules."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        return _unlock_due_capsules_with_cursor(
            cursor,
            conn=conn,
            now_utc=now_utc,
            send_push=send_push,
            room_id=room_id,
        )
    except Exception as exc:
        logger.warning("unlock_due_capsules failed: %s", exc)
        return []
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/rooms/<int:room_id>/capsules", methods=["GET"])
@chat_token_required
def list_room_capsules(room_id):
    my_id = request.chat_user["user_id"]
    now_utc = _utc_now()
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "secret_capsule", "Secret Message Capsule"):
            return denied
        room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not allowed:
            return error_response("Access denied to this chat room", 403)

        # Opportunistically unlock any due capsule for this room on room view/refresh.
        _unlock_due_capsules_with_cursor(cursor, conn=conn, now_utc=now_utc, send_push=True, room_id=room_id)

        cursor.execute(
            """SELECT c.*, u.name AS sender_name, u.username AS sender_username
               FROM chat_message_capsules c
               LEFT JOIN chat_users u ON u.id = c.sender_id
               WHERE c.room_id = ?
                 AND c.status IN ('scheduled', 'unlocked', 'cancelled', 'expired')
               ORDER BY
                 CASE WHEN c.status = 'scheduled' THEN 0 ELSE 1 END,
                 c.unlock_at_utc ASC,
                 c.id DESC
               LIMIT 100""",
            (room_id,),
        )
        capsules = [_serialize_capsule_row(row, my_id, now_utc) for row in cursor.fetchall()]
        scheduled_count = sum(1 for c in capsules if c["status"] == "scheduled")
        return success_response(
            {
                "room_id": room_id,
                "capsules": capsules,
                "scheduled_count": scheduled_count,
                "server_utc": now_utc.isoformat().replace("+00:00", "Z"),
            },
            "Capsules retrieved",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/rooms/<int:room_id>/capsules", methods=["POST"])
@chat_token_required
def create_room_capsule(room_id):
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("capsule_create", f"user_{my_id}", max_requests=20, window_seconds=3600):
        return error_response("Too many capsules scheduled. Please try again later.", 429)

    data = json_dict_body(request)
    payload = str(data.get("encrypted_payload") or "").strip()
    if not payload:
        return error_response("Capsule message cannot be empty", 400)
    if len(payload) > 12000:
        return error_response("Capsule message is too long", 400)

    title = str(data.get("title") or "").strip()[:80]
    preset = str(data.get("preset_type") or "custom").strip().lower()
    media_url = data.get("media_url")
    if media_url is not None and not _is_safe_media_or_avatar_url(media_url):
        return error_response("Invalid media URL", 400)

    now_utc = _utc_now()
    unlock_dt, tz_name, err = _parse_capsule_unlock_time(data, now_utc)
    if err:
        return err

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "secret_capsule", "Secret Message Capsule"):
            return denied

        _room, _is_group, recipient_id, err = _verify_capsule_room_write_access(cursor, room_id, my_id)
        if err:
            return err
        if media_url:
            ok, media_err = _validate_media_ref_ownership(cursor, media_url, my_id)
            if not ok:
                return error_response(media_err or "Invalid media URL", 403)

        pending_row = cursor.execute(
            """SELECT COUNT(*) AS cnt FROM chat_message_capsules
               WHERE room_id = ? AND sender_id = ? AND status = 'scheduled'""",
            (room_id, my_id),
        ).fetchone()
        if pending_row and int(pending_row["cnt"]) >= CAPSULE_MAX_PENDING_PER_ROOM:
            return error_response("Maximum active scheduled capsules reached for this chat", 400)

        unlock_sql = unlock_dt.strftime("%Y-%m-%d %H:%M:%S")
        inserted = cursor.execute(
            """INSERT INTO chat_message_capsules
                 (room_id, sender_id, recipient_id, title, preset_type, encrypted_payload,
                  media_url, unlock_at_utc, timezone, status)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'scheduled')
               RETURNING id""",
            (
                room_id,
                my_id,
                recipient_id,
                title,
                preset,
                payload,
                str(media_url).strip() if media_url else None,
                unlock_sql,
                tz_name,
            ),
        ).fetchall()
        capsule_id = int(inserted[0]["id"])
        record_feature_analytics(cursor, "secret_capsule", "capsule_scheduled", platform=_request_platform())
        conn.commit()

        row = cursor.execute(
            """SELECT c.*, u.name AS sender_name, u.username AS sender_username
               FROM chat_message_capsules c
               LEFT JOIN chat_users u ON u.id = c.sender_id
               WHERE c.id = ? LIMIT 1""",
            (capsule_id,),
        ).fetchone()
        _notify_room_event(room_id)
        return success_response({"capsule": _serialize_capsule_row(row, my_id, now_utc)}, "Secret Capsule scheduled")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/capsules/<int:capsule_id>", methods=["PUT", "PATCH"])
@chat_token_required
def update_capsule(capsule_id):
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)
    now_utc = _utc_now()

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "secret_capsule", "Secret Message Capsule"):
            return denied

        existing = cursor.execute(
            "SELECT * FROM chat_message_capsules WHERE id = ? LIMIT 1",
            (capsule_id,),
        ).fetchone()
        if not existing:
            return error_response("Capsule not found", 404)
        if int(existing["sender_id"]) != int(my_id):
            return error_response("Only the capsule sender can edit it", 403)
        if existing["status"] != "scheduled":
            return error_response("Only scheduled capsules can be edited", 400)

        unlock_existing = _parse_utc_dt(existing["unlock_at_utc"])
        if unlock_existing and unlock_existing <= now_utc:
            return error_response("Capsule unlock time has already passed", 400)

        room_id = int(existing["room_id"])
        _room, _is_group, _recipient_id, err = _verify_capsule_room_write_access(cursor, room_id, my_id)
        if err:
            return err

        new_payload = existing["encrypted_payload"]
        if "encrypted_payload" in data:
            candidate = str(data.get("encrypted_payload") or "").strip()
            if not candidate:
                return error_response("Capsule message cannot be empty", 400)
            if len(candidate) > 12000:
                return error_response("Capsule message is too long", 400)
            new_payload = candidate

        new_title = str(data.get("title") if "title" in data else (existing["title"] or "")).strip()[:80]
        new_preset = str(data.get("preset_type") or existing["preset_type"] or "custom").strip().lower()
        if new_preset not in CAPSULE_ALLOWED_PRESETS:
            return error_response("Invalid capsule preset type", 400)

        new_tz = str(data.get("timezone") or existing["timezone"] or "Asia/Kolkata").strip()
        new_unlock_sql = existing["unlock_at_utc"]
        if any(k in data for k in ("unlock_at_utc", "local_datetime", "timezone")):
            merged = {
                "unlock_at_utc": data.get("unlock_at_utc"),
                "local_datetime": data.get("local_datetime"),
                "timezone": new_tz,
                "preset_type": new_preset,
            }
            if not merged["unlock_at_utc"] and not merged["local_datetime"]:
                merged["unlock_at_utc"] = format_utc_iso(existing["unlock_at_utc"])
            unlock_dt, tz_name, parse_err = _parse_capsule_unlock_time(merged, now_utc)
            if parse_err:
                return parse_err
            new_tz = tz_name
            new_unlock_sql = unlock_dt.strftime("%Y-%m-%d %H:%M:%S")

        cursor.execute(
            """UPDATE chat_message_capsules
               SET title = ?, preset_type = ?, encrypted_payload = ?,
                   unlock_at_utc = ?, timezone = ?, updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND sender_id = ? AND status = 'scheduled'""",
            (new_title, new_preset, new_payload, new_unlock_sql, new_tz, capsule_id, my_id),
        )
        if (cursor.rowcount or 0) != 1:
            conn.rollback()
            return error_response("Capsule has already started unlocking or completed", 409)
        record_feature_analytics(cursor, "secret_capsule", "capsule_edited", platform=_request_platform())
        conn.commit()

        row = cursor.execute(
            """SELECT c.*, u.name AS sender_name, u.username AS sender_username
               FROM chat_message_capsules c
               LEFT JOIN chat_users u ON u.id = c.sender_id
               WHERE c.id = ? LIMIT 1""",
            (capsule_id,),
        ).fetchone()
        _notify_room_event(room_id)
        return success_response({"capsule": _serialize_capsule_row(row, my_id, now_utc)}, "Capsule updated")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/capsules/<int:capsule_id>", methods=["DELETE"])
@chat_innovation_bp.route("/capsules/<int:capsule_id>/cancel", methods=["POST"])
@chat_token_required
def cancel_capsule(capsule_id):
    my_id = request.chat_user["user_id"]
    now_utc = _utc_now()
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "secret_capsule", "Secret Message Capsule"):
            return denied

        existing = cursor.execute(
            "SELECT * FROM chat_message_capsules WHERE id = ? LIMIT 1",
            (capsule_id,),
        ).fetchone()
        if not existing:
            return error_response("Capsule not found", 404)
        if int(existing["sender_id"]) != int(my_id):
            return error_response("Only the capsule sender can cancel it", 403)
        if existing["status"] != "scheduled":
            return error_response("Only scheduled capsules can be cancelled", 400)

        unlock_dt = _parse_utc_dt(existing["unlock_at_utc"])
        if unlock_dt and unlock_dt <= now_utc:
            return error_response("Capsule unlock time has already passed", 400)

        cursor.execute(
            """UPDATE chat_message_capsules
               SET status = 'cancelled', encrypted_payload = '', media_url = NULL,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = ? AND sender_id = ? AND status = 'scheduled'""",
            (capsule_id, my_id),
        )
        if (cursor.rowcount or 0) != 1:
            conn.rollback()
            return error_response("Capsule has already started unlocking or completed", 409)
        record_feature_analytics(cursor, "secret_capsule", "capsule_cancelled", platform=_request_platform())
        conn.commit()
        _notify_room_event(int(existing["room_id"]))
        return success_response({"id": capsule_id, "status": "cancelled"}, "Capsule cancelled")
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# 5. Our Memories (MVP — Private Per-User Saves & Timeline)
# ---------------------------------------------------------------------------
MEMORY_ALLOWED_LABELS = frozenset({"moment", "milestone", "photo", "quote", "funny", "important"})


def _validate_event_date(raw_value, fallback_ts=None):
    if raw_value:
        clean = str(raw_value).strip()[:10]
        try:
            datetime.date.fromisoformat(clean)
            return clean, None
        except ValueError:
            return None, error_response("event_date must be YYYY-MM-DD", 400)
    if fallback_ts:
        dt = _parse_utc_dt(fallback_ts)
        if dt:
            return dt.strftime("%Y-%m-%d"), None
    return _utc_now().strftime("%Y-%m-%d"), None


def _serialize_memory_row(row):
    return {
        "id": int(row["id"]),
        "user_id": int(row["user_id"]),
        "room_id": int(row["room_id"]),
        "source_message_id": int(row["source_message_id"]) if row["source_message_id"] is not None else None,
        "sender_name": row["sender_name"] or "",
        "label": row["label"] or "moment",
        "note": row["note"] or "",
        "encrypted_snapshot": row["encrypted_snapshot"],
        "media_url": refresh_media_url(row["media_url"]) if row["media_url"] else None,
        "message_type": row["message_type"] or "text",
        "event_date": row["event_date"],
        "original_created_at": format_utc_iso(row["original_created_at"]) if row["original_created_at"] else None,
        "created_at": format_utc_iso(row["created_at"]),
    }


@chat_innovation_bp.route("/memories", methods=["GET"])
@chat_token_required
def list_memories():
    my_id = request.chat_user["user_id"]
    room_id_arg = request.args.get("room_id")
    label_arg = str(request.args.get("label") or "").strip().lower()
    from_date = str(request.args.get("from_date") or "").strip()[:10]
    to_date = str(request.args.get("to_date") or "").strip()[:10]
    try:
        limit = max(1, min(int(request.args.get("limit", 200)), 500))
    except (TypeError, ValueError):
        limit = 200
    try:
        offset = max(0, int(request.args.get("offset", 0)))
    except (TypeError, ValueError):
        offset = 0

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        where = ["user_id = ?"]
        params = [my_id]
        if room_id_arg:
            try:
                where.append("room_id = ?")
                params.append(int(room_id_arg))
            except (TypeError, ValueError):
                return error_response("Invalid room_id filter", 400)
        if label_arg and label_arg != "all":
            if label_arg not in MEMORY_ALLOWED_LABELS:
                return error_response("Invalid label filter", 400)
            where.append("label = ?")
            params.append(label_arg)
        if from_date:
            where.append("event_date >= ?")
            params.append(from_date)
        if to_date:
            where.append("event_date <= ?")
            params.append(to_date)

        where_sql = " AND ".join(where)
        cursor.execute(
            f"""SELECT * FROM chat_memories
                WHERE {where_sql}
                ORDER BY event_date DESC, id DESC
                LIMIT ? OFFSET ?""",
            (*params, limit, offset),
        )
        memories = [_serialize_memory_row(r) for r in cursor.fetchall()]

        saved_rows = cursor.execute(
            """SELECT source_message_id, label, LENGTH(encrypted_snapshot) + LENGTH(COALESCE(note, '')) AS bsize
               FROM chat_memories
               WHERE user_id = ?""",
            (my_id,),
        ).fetchall()
        saved_message_ids = []
        by_label = {}
        approx_bytes = 0
        for r in saved_rows:
            if r["source_message_id"] is not None:
                saved_message_ids.append(int(r["source_message_id"]))
            lbl = r["label"] or "moment"
            by_label[lbl] = by_label.get(lbl, 0) + 1
            approx_bytes += int(r["bsize"] or 0) + 128

        return success_response(
            {
                "memories": memories,
                "saved_message_ids": saved_message_ids,
                "stats": {
                    "total_count": len(saved_rows),
                    "approx_bytes": approx_bytes,
                    "by_label": by_label,
                },
            },
            "Memories retrieved",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/memories", methods=["POST"])
@chat_token_required
def save_memory():
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("memory_save", f"user_{my_id}", max_requests=60, window_seconds=3600):
        return error_response("Too many memories saved in a short time.", 429)

    data = json_dict_body(request)
    try:
        room_id = int(data.get("room_id"))
    except (TypeError, ValueError):
        return error_response("room_id is required", 400)

    encrypted_snapshot = str(data.get("encrypted_snapshot") or "").strip()
    if not encrypted_snapshot:
        return error_response("encrypted_snapshot is required", 400)
    if len(encrypted_snapshot) > 24000:
        return error_response("Saved memory payload is too large", 400)

    label = str(data.get("label") or "moment").strip().lower()
    if label not in MEMORY_ALLOWED_LABELS:
        return error_response("Invalid memory label", 400)

    note = str(data.get("note") or "").strip()[:240]
    sender_name = str(data.get("sender_name") or "").strip()[:100]
    message_type = str(data.get("message_type") or "text").strip()[:30]
    media_url = data.get("media_url")
    if media_url is not None and not _is_safe_media_or_avatar_url(media_url):
        return error_response("Invalid media URL", 400)

    source_message_id = data.get("source_message_id")
    if source_message_id is not None:
        try:
            source_message_id = int(source_message_id)
        except (TypeError, ValueError):
            return error_response("Invalid source_message_id", 400)

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        room, allowed = get_chat_room_for_user(cursor, room_id, my_id)
        if not room:
            return error_response("Chat room not found", 404)
        if not allowed:
            return error_response("Access denied to this chat room", 403)
        if media_url:
            ok, media_err = _validate_media_ref_ownership(cursor, media_url, my_id)
            if not ok:
                return error_response(media_err or "Invalid media URL", 403)

        orig_created = data.get("original_created_at")
        if source_message_id is not None:
            msg_row = cursor.execute(
                """SELECT id, sender_name, message_type, created_at, deleted, COALESCE(view_once, 0) AS view_once
                   FROM official_chat_messages
                   WHERE id = ? AND room_id = ? LIMIT 1""",
                (source_message_id, room_id),
            ).fetchone()
            if not msg_row or msg_row["deleted"] or msg_row["message_type"] == "deleted":
                return error_response("Source message not found in this chat", 404)
            if msg_row["view_once"]:
                return error_response("View-once messages cannot be saved to Memories", 400)
            orig_created = orig_created or msg_row["created_at"]
            if not sender_name:
                sender_name = str(msg_row["sender_name"] or "")[:100]

        event_date, date_err = _validate_event_date(data.get("event_date"), orig_created)
        if date_err:
            return date_err

        inserted = cursor.execute(
            """INSERT INTO chat_memories
                 (user_id, room_id, source_message_id, sender_name, label, note,
                  encrypted_snapshot, media_url, message_type, event_date, original_created_at)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               ON CONFLICT(user_id, source_message_id) WHERE source_message_id IS NOT NULL
               DO NOTHING
               RETURNING id""",
            (
                my_id,
                room_id,
                source_message_id,
                sender_name,
                label,
                note,
                encrypted_snapshot,
                str(media_url).strip() if media_url else None,
                message_type,
                event_date,
                orig_created,
            ),
        ).fetchall()

        already_saved = False
        if inserted:
            memory_id = int(inserted[0]["id"])
            record_feature_analytics(cursor, "our_memories", "memory_saved", platform=_request_platform())
        else:
            already_saved = True
            existing = cursor.execute(
                "SELECT id FROM chat_memories WHERE user_id = ? AND source_message_id = ? LIMIT 1",
                (my_id, source_message_id),
            ).fetchone()
            memory_id = int(existing["id"]) if existing else 0
        conn.commit()

        saved_row = cursor.execute(
            "SELECT * FROM chat_memories WHERE id = ? AND user_id = ? LIMIT 1",
            (memory_id, my_id),
        ).fetchone()
        if not saved_row:
            return error_response("Memory could not be saved; please retry", 409)
        return success_response(
            {"memory": _serialize_memory_row(saved_row), "already_saved": already_saved},
            "Already saved in Our Memories" if already_saved else "Saved privately to Our Memories",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/memories/<int:memory_id>", methods=["PUT", "PATCH"])
@chat_token_required
def update_memory(memory_id):
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        existing = cursor.execute(
            "SELECT * FROM chat_memories WHERE id = ? AND user_id = ? LIMIT 1",
            (memory_id, my_id),
        ).fetchone()
        if not existing:
            return error_response("Saved memory not found", 404)

        label = str(data.get("label") or existing["label"] or "moment").strip().lower()
        if label not in MEMORY_ALLOWED_LABELS:
            return error_response("Invalid memory label", 400)

        event_date = existing["event_date"]
        if "event_date" in data:
            event_date, date_err = _validate_event_date(data.get("event_date"))
            if date_err:
                return date_err

        note = str(data.get("note") if "note" in data else (existing["note"] or "")).strip()[:240]
        snapshot = existing["encrypted_snapshot"]
        if "encrypted_snapshot" in data:
            candidate = str(data.get("encrypted_snapshot") or "").strip()
            if not candidate or len(candidate) > 24000:
                return error_response("Invalid encrypted_snapshot", 400)
            snapshot = candidate

        cursor.execute(
            """UPDATE chat_memories
               SET label = ?, event_date = ?, note = ?, encrypted_snapshot = ?
               WHERE id = ? AND user_id = ?""",
            (label, event_date, note, snapshot, memory_id, my_id),
        )
        record_feature_analytics(cursor, "our_memories", "memory_edited", platform=_request_platform())
        conn.commit()

        updated = cursor.execute(
            "SELECT * FROM chat_memories WHERE id = ? AND user_id = ? LIMIT 1",
            (memory_id, my_id),
        ).fetchone()
        return success_response({"memory": _serialize_memory_row(updated)}, "Memory updated")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/memories/<int:memory_id>", methods=["DELETE"])
@chat_token_required
def delete_memory(memory_id):
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        existing = cursor.execute(
            "SELECT id FROM chat_memories WHERE id = ? AND user_id = ? LIMIT 1",
            (memory_id, my_id),
        ).fetchone()
        if not existing:
            return error_response("Saved memory not found", 404)

        cursor.execute("DELETE FROM chat_memories WHERE id = ? AND user_id = ?", (memory_id, my_id))
        record_feature_analytics(cursor, "our_memories", "memory_unsaved", platform=_request_platform())
        conn.commit()
        return success_response({"id": memory_id, "deleted": True}, "Removed from Our Memories")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/memories/by-message/<int:message_id>", methods=["DELETE"])
@chat_token_required
def unsave_memory_by_message(message_id):
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        existing = cursor.execute(
            "SELECT id FROM chat_memories WHERE user_id = ? AND source_message_id = ? LIMIT 1",
            (my_id, message_id),
        ).fetchone()
        if not existing:
            return error_response("Saved memory not found", 404)

        memory_id = int(existing["id"])
        cursor.execute(
            "DELETE FROM chat_memories WHERE id = ? AND user_id = ?",
            (memory_id, my_id),
        )
        record_feature_analytics(cursor, "our_memories", "memory_unsaved", platform=_request_platform())
        conn.commit()
        return success_response(
            {"id": memory_id, "source_message_id": message_id, "deleted": True},
            "Removed from Our Memories",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/memories/cleanup", methods=["POST"])
@chat_token_required
def cleanup_memories_storage():
    """Manage personal memory storage (prune old entries, keep latest N, or wipe all)."""
    my_id = request.chat_user["user_id"]
    data = json_dict_body(request)
    dry_run = bool(data.get("dry_run", False))
    mode = str(data.get("mode") or "").strip().lower()

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "our_memories", "Our Memories"):
            return denied

        all_rows = cursor.execute(
            """SELECT id, label, event_date, created_at,
                      LENGTH(encrypted_snapshot) + LENGTH(COALESCE(note, '')) + 128 AS bsize
               FROM chat_memories
               WHERE user_id = ?
               ORDER BY event_date DESC, id DESC""",
            (my_id,),
        ).fetchall()

        target_ids = []
        freed_bytes = 0
        if mode == "older_than_days":
            try:
                days = max(1, min(int(data.get("days", 90)), 3650))
            except (TypeError, ValueError):
                return error_response("Invalid days value", 400)
            cutoff = (_utc_now() - datetime.timedelta(days=days)).strftime("%Y-%m-%d")
            for r in all_rows:
                if str(r["event_date"] or "") < cutoff:
                    target_ids.append(int(r["id"]))
                    freed_bytes += int(r["bsize"] or 0)
        elif mode == "keep_latest":
            try:
                keep_count = max(0, min(int(data.get("keep_latest", 50)), 5000))
            except (TypeError, ValueError):
                return error_response("Invalid keep_latest value", 400)
            for r in all_rows[keep_count:]:
                target_ids.append(int(r["id"]))
                freed_bytes += int(r["bsize"] or 0)
        elif mode == "label":
            label = str(data.get("label") or "").strip().lower()
            if label not in MEMORY_ALLOWED_LABELS:
                return error_response("Invalid label", 400)
            for r in all_rows:
                if (r["label"] or "moment") == label:
                    target_ids.append(int(r["id"]))
                    freed_bytes += int(r["bsize"] or 0)
        elif mode == "all":
            if not dry_run and not data.get("confirm"):
                return error_response("Confirmation required to clear all memories", 400)
            for r in all_rows:
                target_ids.append(int(r["id"]))
                freed_bytes += int(r["bsize"] or 0)
        else:
            return error_response("Unsupported cleanup mode", 400)

        if not dry_run and target_ids:
            for i in range(0, len(target_ids), 200):
                chunk = target_ids[i : i + 200]
                placeholders = ",".join("?" for _ in chunk)
                cursor.execute(
                    f"DELETE FROM chat_memories WHERE user_id = ? AND id IN ({placeholders})",
                    (my_id, *chunk),
                )
            record_feature_analytics(cursor, "our_memories", "memory_cleaned", platform=_request_platform())
            conn.commit()

        remaining_count = max(0, len(all_rows) - len(target_ids))
        return success_response(
            {
                "dry_run": dry_run,
                "deleted_count": len(target_ids),
                "remaining_count": remaining_count,
                "freed_approx_bytes": freed_bytes,
            },
            "Cleanup preview ready" if dry_run else "Memories storage updated",
        )
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# 7. Ghost Mode (Presence, Last Seen, Read Receipts & Typing Controls)
# ---------------------------------------------------------------------------
GHOST_RECIPROCITY_RULES = {
    "hide_online_status": "Hiding your Online status also hides others' Online dots from you.",
    "hide_last_seen": "Hiding your Last Seen timestamp also hides others' Last Seen times from you.",
    "hide_read_receipts": "Hiding Read Receipts also hides blue Seen ticks on messages you send.",
    "hide_typing_indicator": "Hiding your Typing indicator also hides others' Typing indicators from you.",
}

GHOST_LIMITS_DISCLOSURE = (
    "Ghost Mode hides your online status, last seen, read receipts, and typing signals, "
    "but cannot prevent screenshots, screen recording, recipient notification previews, "
    "or external network/server connection metadata."
)


def _format_ghost_payload(settings):
    return {
        "hide_online_status": bool(settings.get("hide_online_status")),
        "hide_last_seen": bool(settings.get("hide_last_seen")),
        "hide_read_receipts": bool(settings.get("hide_read_receipts")),
        "hide_typing_indicator": bool(settings.get("hide_typing_indicator")),
        "updated_at": format_utc_iso(settings.get("updated_at")) if settings.get("updated_at") else None,
    }


@chat_innovation_bp.route("/ghost-mode", methods=["GET"])
@chat_token_required
def get_ghost_mode():
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "ghost_mode", "Ghost Mode"):
            return denied
        settings = get_ghost_settings_for_user(cursor, my_id)
        return success_response(
            {
                "settings": _format_ghost_payload(settings),
                "reciprocity_rules": GHOST_RECIPROCITY_RULES,
                "limits_disclosure": GHOST_LIMITS_DISCLOSURE,
            },
            "Ghost Mode settings retrieved",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/ghost-mode", methods=["PUT", "PATCH"])
@chat_token_required
def update_ghost_mode():
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("ghost_save", f"user_{my_id}", max_requests=40, window_seconds=3600):
        return error_response("Too many privacy setting updates.", 429)

    data = json_dict_body(request)
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "ghost_mode", "Ghost Mode"):
            return denied

        current = get_ghost_settings_for_user(cursor, my_id)
        hide_online = bool(data["hide_online_status"]) if "hide_online_status" in data else bool(current["hide_online_status"])
        hide_last_seen = bool(data["hide_last_seen"]) if "hide_last_seen" in data else bool(current["hide_last_seen"])
        hide_receipts = bool(data["hide_read_receipts"]) if "hide_read_receipts" in data else bool(current["hide_read_receipts"])
        hide_typing = bool(data["hide_typing_indicator"]) if "hide_typing_indicator" in data else bool(current["hide_typing_indicator"])

        cursor.execute(
            """INSERT INTO chat_ghost_settings
                 (user_id, hide_online_status, hide_last_seen, hide_read_receipts, hide_typing_indicator, updated_at)
               VALUES (?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(user_id) DO UPDATE SET
                 hide_online_status = excluded.hide_online_status,
                 hide_last_seen = excluded.hide_last_seen,
                 hide_read_receipts = excluded.hide_read_receipts,
                 hide_typing_indicator = excluded.hide_typing_indicator,
                 updated_at = CURRENT_TIMESTAMP""",
            (my_id, int(hide_online), int(hide_last_seen), int(hide_receipts), int(hide_typing)),
        )

        if hide_typing:
            cursor.execute("DELETE FROM chat_typing WHERE user_id = ?", (my_id,))

        record_feature_analytics(cursor, "ghost_mode", "ghost_saved", platform=_request_platform())
        conn.commit()
        _notify_user_social_event(my_id)

        updated = get_ghost_settings_for_user(cursor, my_id)
        return success_response(
            {
                "settings": _format_ghost_payload(updated),
                "reciprocity_rules": GHOST_RECIPROCITY_RULES,
                "limits_disclosure": GHOST_LIMITS_DISCLOSURE,
            },
            "Ghost Mode updated",
        )
    finally:
        if conn is not None:
            conn.close()


# ---------------------------------------------------------------------------
# 8. Chat Status / Stories (24h Text, Photo & Video Statuses for Friends)
# ---------------------------------------------------------------------------
ALLOWED_STATUS_TYPES = frozenset({"text", "image", "video"})
ALLOWED_STATUS_GRADIENTS = frozenset({
    "amber_gold",
    "obsidian",
    "emerald",
    "indigo",
    "sunset",
    "crimson",
})
ALLOWED_STATUS_FONTS = frozenset({"sans", "serif", "bold", "mono"})
ALLOWED_STATUS_VISIBILITY = frozenset({"friends", "except", "only"})


def _parse_status_audience(raw_val):
    if isinstance(raw_val, str):
        try:
            raw_val = json.loads(raw_val)
        except Exception:
            raw_val = []
    if not isinstance(raw_val, list):
        return []
    out = []
    for item in raw_val:
        try:
            val = int(item)
            if val > 0 and val not in out:
                out.append(val)
        except (TypeError, ValueError):
            continue
    return out[:200]


def _can_viewer_see_status(row, viewer_id):
    visibility = str(row["visibility"] or "friends").strip().lower()
    if visibility == "friends":
        return True
    audience_ids = _parse_status_audience(row["audience_ids_json"])
    if visibility == "only":
        return int(viewer_id) in audience_ids
    if visibility == "except":
        return int(viewer_id) not in audience_ids
    return False


def _serialize_status_item(row, *, viewed_by_me=False, viewers=None):
    data = {
        "id": int(row["id"]),
        "user_id": int(row["user_id"]),
        "status_type": row["status_type"] or "text",
        "music_track_id": row["music_track_id"],
        "text_content": row["text_content"] or "",
        "media_url": refresh_media_url(row["media_url"]) if row["media_url"] else None,
        "bg_gradient": row["bg_gradient"] or "amber_gold",
        "font_style": row["font_style"] or "sans",
        "visibility": row["visibility"] or "friends",
        "audience_ids": _parse_status_audience(row["audience_ids_json"]),
        "created_at": format_utc_iso(row["created_at"]) if row["created_at"] else None,
        "expires_at": format_utc_iso(row["expires_at"]) if row["expires_at"] else None,
        "viewed_by_me": bool(viewed_by_me),
    }
    if row["music_track_id"] and viewers is None:
        data.pop("audience_ids", None)
    if viewers is not None:
        data["viewers"] = viewers
        data["views_count"] = len(viewers)
    return data


def _purge_expired_statuses(cursor, now_str):
    # Check before issuing DELETEs so routine GET /statuses reads never open a
    # write transaction (and acquire Turso's global writer lock) when empty.
    has_expired = cursor.execute(
        "SELECT 1 FROM chat_statuses WHERE expires_at <= ? LIMIT 1",
        (now_str,),
    ).fetchone()
    if not has_expired:
        return False
    cursor.execute(
        """DELETE FROM chat_status_views
           WHERE status_id IN (SELECT id FROM chat_statuses WHERE expires_at <= ?)""",
        (now_str,),
    )
    cursor.execute("DELETE FROM chat_statuses WHERE expires_at <= ?", (now_str,))
    return True


@chat_innovation_bp.route("/statuses", methods=["GET"])
@chat_token_required
def list_statuses():
    my_id = request.chat_user["user_id"]
    now_dt = _utc_now()
    now_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db()
    try:
        cursor = conn.cursor()
        flags = _load_feature_flags(cursor)
        if denied := _require_feature_enabled(cursor, "status_stories", "Chat Status", flags=flags):
            return denied

        if _purge_expired_statuses(cursor, now_str):
            # Release the write lock immediately instead of holding it across
            # the five follow-up read queries below.
            conn.commit()

        # 1. My active statuses + viewers (exclude blocked users)
        cursor.execute(
            """SELECT * FROM chat_statuses
               WHERE user_id = ? AND expires_at > ?
               ORDER BY id ASC""",
            (my_id, now_str),
        )
        my_rows = cursor.fetchall()
        music_enabled = flags["music_status"]
        if not music_enabled:
            my_rows = [r for r in my_rows if not r["music_track_id"]]
        else:
            cursor.execute("SELECT hide_statuses FROM chat_music_profiles WHERE user_id=?", (my_id,))
            preference = cursor.fetchone()
            music_enabled = not (preference and preference[0])
        my_ids = [int(r["id"]) for r in my_rows]

        viewers_by_status = {sid: [] for sid in my_ids}
        for start in range(0, len(my_ids), 400):
            id_chunk = my_ids[start:start + 400]
            placeholders = ",".join("?" for _ in id_chunk)
            cursor.execute(
                f"""SELECT v.status_id, v.viewer_id, v.viewed_at,
                           u.name AS viewer_name, u.username AS viewer_username, u.profile_image AS viewer_avatar
                    FROM chat_status_views v
                    JOIN chat_users u ON u.id = v.viewer_id
                    WHERE v.status_id IN ({placeholders})
                      AND u.is_active = 1
                      AND NOT EXISTS (
                          SELECT 1 FROM chat_blocks b
                          WHERE (b.blocker_id = ? AND b.blocked_id = v.viewer_id)
                             OR (b.blocker_id = v.viewer_id AND b.blocked_id = ?)
                      )
                    ORDER BY v.viewed_at DESC""",
                (*id_chunk, my_id, my_id),
            )
            for vrow in cursor.fetchall():
                viewers_by_status.setdefault(int(vrow["status_id"]), []).append({
                    "user_id": int(vrow["viewer_id"]),
                    "name": vrow["viewer_name"] or "",
                    "username": vrow["viewer_username"] or "",
                    "avatar": refresh_media_url(vrow["viewer_avatar"]) if vrow["viewer_avatar"] else "",
                    "viewed_at": format_utc_iso(vrow["viewed_at"]) if vrow["viewed_at"] else None,
                })

        my_statuses = [
            _serialize_status_item(r, viewed_by_me=True, viewers=viewers_by_status.get(int(r["id"]), []))
            for r in my_rows
        ]

        # 2. Friends' active statuses (only unblocked accepted friends)
        friend_ids = _accepted_friend_ids(cursor, my_id)
        friend_ids.discard(int(my_id))

        friend_buckets = {}
        if friend_ids:
            cursor.execute(
                """SELECT blocked_id AS other_id FROM chat_blocks WHERE blocker_id = ?
                   UNION
                   SELECT blocker_id AS other_id FROM chat_blocks WHERE blocked_id = ?""",
                (my_id, my_id),
            )
            blocked_ids = {int(r["other_id"]) for r in cursor.fetchall()}
            eligible_friend_ids = sorted(friend_ids - blocked_ids)

            for start in range(0, len(eligible_friend_ids), 400):
                friend_chunk = eligible_friend_ids[start:start + 400]
                f_placeholders = ",".join("?" for _ in friend_chunk)
                cursor.execute(
                    f"""SELECT s.*, u.name AS author_name, u.username AS author_username, u.profile_image AS author_avatar,
                               EXISTS(
                                   SELECT 1 FROM chat_status_views sv
                                   WHERE sv.status_id = s.id AND sv.viewer_id = ?
                               ) AS is_viewed
                        FROM chat_statuses s
                        JOIN chat_users u ON u.id = s.user_id
                        WHERE s.user_id IN ({f_placeholders})
                          AND s.expires_at > ?
                          AND u.is_active = 1
                        ORDER BY s.id ASC""",
                    (my_id, *friend_chunk, now_str),
                )
                for row in cursor.fetchall():
                    if row["music_track_id"] and not music_enabled:
                        continue
                    if not _can_viewer_see_status(row, my_id):
                        continue
                    uid = int(row["user_id"])
                    if uid not in friend_buckets:
                        friend_buckets[uid] = {
                            "user_id": uid,
                            "name": row["author_name"] or "",
                            "username": row["author_username"] or "",
                            "avatar": refresh_media_url(row["author_avatar"]) if row["author_avatar"] else "",
                            "latest_at": format_utc_iso(row["created_at"]) if row["created_at"] else None,
                            "latest_ts": _parse_utc_dt(row["created_at"]).timestamp() if _parse_utc_dt(row["created_at"]) else 0.0,
                            "unseen_count": 0,
                            "total_count": 0,
                            "statuses": [],
                        }
                    viewed = bool(row["is_viewed"])
                    bucket = friend_buckets[uid]
                    bucket["statuses"].append(_serialize_status_item(row, viewed_by_me=viewed))
                    bucket["total_count"] += 1
                    if not viewed:
                        bucket["unseen_count"] += 1
                    row_dt = _parse_utc_dt(row["created_at"])
                    if row_dt and row_dt.timestamp() >= bucket["latest_ts"]:
                        bucket["latest_ts"] = row_dt.timestamp()
                        bucket["latest_at"] = format_utc_iso(row["created_at"])

        friend_statuses = sorted(
            friend_buckets.values(),
            key=lambda item: (0 if item["unseen_count"] > 0 else 1, -item["latest_ts"]),
        )
        for item in friend_statuses:
            item.pop("latest_ts", None)

        conn.commit()
        return success_response(
            {
                "my_statuses": my_statuses,
                "friend_statuses": friend_statuses,
            },
            "Statuses retrieved",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/statuses", methods=["POST"])
@chat_token_required
def create_status():
    my_id = request.chat_user["user_id"]
    if not check_chat_rate_limit("chat_status_post", f"user_{my_id}", max_requests=25, window_seconds=3600):
        return error_response("Too many status updates in the last hour.", 429)

    data = json_dict_body(request)
    status_type = str(data.get("status_type") or "text").strip().lower()
    if status_type not in ALLOWED_STATUS_TYPES:
        return error_response("Unsupported status type", 400)

    text_content = str(data.get("text_content") or "").strip()
    media_url = str(data.get("media_url") or "").strip() or None
    bg_gradient = str(data.get("bg_gradient") or "amber_gold").strip().lower()
    if bg_gradient not in ALLOWED_STATUS_GRADIENTS:
        bg_gradient = "amber_gold"
    font_style = str(data.get("font_style") or "sans").strip().lower()
    if font_style not in ALLOWED_STATUS_FONTS:
        font_style = "sans"
    visibility = str(data.get("visibility") or "friends").strip().lower()
    if visibility not in ALLOWED_STATUS_VISIBILITY:
        visibility = "friends"
    audience_ids = _parse_status_audience(data.get("audience_ids"))

    music_id = data.get("music_track_id")
    if music_id is not None:
        # Text fallback keeps existing status clients readable. Audio is never
        # mixed into user images, footage or generated clips.
        if status_type != "text" or media_url or str(data.get("visibility", "friends")) not in ALLOWED_STATUS_VISIBILITY:
            return error_response("Choose a text-only music status and valid audience.", 400)
        raw = data.get("audience_ids", [])
        if (not isinstance(raw, list) or len(raw) > 200 or any(type(x) is not int or x < 1 or x >= 2**53 for x in raw)
                or (visibility == "only" and not audience_ids)):
            return error_response("Choose a valid audience.", 400)
        text_content = text_content or "♫ JDLX Vibe"
    if status_type == "text":
        if not text_content:
            return error_response("Please enter status text", 400)
        if len(text_content) > 700:
            return error_response("Text status must be 700 characters or fewer", 400)
        media_url = None
    else:
        if not media_url or not _is_safe_media_or_avatar_url(media_url):
            return error_response("Valid status media is required", 400)
        if len(text_content) > 300:
            text_content = text_content[:300]

    now_dt = _utc_now()
    created_str = now_dt.strftime("%Y-%m-%d %H:%M:%S")
    expires_str = (now_dt + datetime.timedelta(hours=24)).strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "status_stories", "Chat Status"):
            return denied
        if music_id is not None:
            flags = _load_feature_flags(cursor)
            if denied := _require_feature_enabled(cursor, "music_status", "Music status", flags=flags):
                return denied
            # Release Chat DB permit before calling the remote Vibe database over HTTP.
            conn.close()
            conn = None
            from social_music import checked_track, MusicError, VibeConfigError, VibeDatabaseUnavailable
            try:
                checked_track(music_id, "status", flags=flags)
            except MusicError as exc:
                return error_response(str(exc), exc.code)
            except (VibeConfigError, VibeDatabaseUnavailable):
                return error_response("Music service temporarily unavailable.", 503)
            conn = get_db()
            cursor = conn.cursor()
        if media_url:
            ok, media_err = _validate_media_ref_ownership(cursor, media_url, my_id)
            if not ok:
                return error_response(media_err or "Invalid status media", 403)

        rows = cursor.execute(
            """INSERT INTO chat_statuses
                 (user_id, status_type, text_content, media_url, bg_gradient, font_style, visibility, audience_ids_json, created_at, expires_at, music_track_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
               RETURNING *""",
            (
                my_id,
                status_type,
                text_content,
                media_url,
                bg_gradient,
                font_style,
                visibility,
                json.dumps(audience_ids),
                created_str,
                expires_str,
                music_id,
            ),
        ).fetchall()
        row = rows[0] if rows else None
        if not row:
            return error_response("Could not publish status", 500)

        record_feature_analytics(cursor, "status_stories", "status_posted", platform=_request_platform())
        raw_friend_ids = sorted(_accepted_friend_ids(cursor, my_id) - {int(my_id)})
        blocked_rows = cursor.execute(
            "SELECT blocker_id, blocked_id FROM chat_blocks WHERE blocker_id = ? OR blocked_id = ?",
            (my_id, my_id),
        ).fetchall()
        blocked_ids = {
            int(b["blocked_id"] if int(b["blocker_id"]) == int(my_id) else b["blocker_id"])
            for b in blocked_rows
        }
        friend_ids = [
            fid for fid in raw_friend_ids
            if fid not in blocked_ids and _can_viewer_see_status(row, fid)
        ]
        conn.commit()

        # Notify friends asynchronously/lightweight so their Status strip updates live
        try:
            _notify_user_social_event(*friend_ids)
            if friend_ids:
                for i in range(0, len(friend_ids), 100):
                    broadcast_supabase_chat_event([
                        (f"chat_user_{fid}", "status_event", {"user_id": my_id, "action": "posted"})
                        for fid in friend_ids[i:i + 100]
                    ])
        except Exception:
            pass

        return success_response(
            {"status": _serialize_status_item(row, viewed_by_me=True, viewers=[])},
            "Status posted for 24 hours",
        )
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/statuses/<int:status_id>/view", methods=["POST"])
@chat_token_required
def mark_status_viewed(status_id):
    my_id = request.chat_user["user_id"]
    now_str = _utc_now().strftime("%Y-%m-%d %H:%M:%S")

    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "status_stories", "Chat Status"):
            return denied

        cursor.execute(
            "SELECT * FROM chat_statuses WHERE id = ? AND expires_at > ? LIMIT 1",
            (status_id, now_str),
        )
        row = cursor.fetchone()
        if not row:
            return error_response("Status not found or expired", 404)

        if row["music_track_id"]:
            from social_music import status_visible
            if not status_visible(cursor, row, my_id):
                return error_response("Music status unavailable.", 403)
        owner_id = int(row["user_id"])
        if owner_id == int(my_id):
            return success_response({"viewed": True}, "Own status")

        if not _are_friends_unblocked(cursor, my_id, owner_id) or not _can_viewer_see_status(row, my_id):
            return error_response("You do not have permission to view this status", 403)

        cursor.execute(
            """INSERT INTO chat_status_views (status_id, viewer_id, viewed_at)
               VALUES (?, ?, CURRENT_TIMESTAMP)
               ON CONFLICT(status_id, viewer_id) DO NOTHING""",
            (status_id, my_id),
        )
        record_feature_analytics(cursor, "status_stories", "status_viewed", platform=_request_platform())
        conn.commit()

        try:
            _notify_user_social_event(owner_id)
            broadcast_supabase_chat_event([
                (f"chat_user_{owner_id}", "status_event", {"status_id": status_id, "action": "viewed"})
            ])
        except Exception:
            pass

        return success_response({"viewed": True}, "Status view recorded")
    finally:
        if conn is not None:
            conn.close()


@chat_innovation_bp.route("/statuses/<int:status_id>", methods=["DELETE"])
@chat_token_required
def delete_status(status_id):
    my_id = request.chat_user["user_id"]
    conn = get_db()
    try:
        cursor = conn.cursor()
        if denied := _require_feature_enabled(cursor, "status_stories", "Chat Status"):
            return denied

        cursor.execute("SELECT id, user_id, visibility, audience_ids_json FROM chat_statuses WHERE id = ? LIMIT 1", (status_id,))
        row = cursor.fetchone()
        if not row:
            return error_response("Status not found", 404)
        if int(row["user_id"]) != int(my_id):
            return error_response("You can only delete your own status", 403)

        cursor.execute("DELETE FROM chat_status_views WHERE status_id = ?", (status_id,))
        cursor.execute("DELETE FROM chat_statuses WHERE id = ? AND user_id = ?", (status_id, my_id))
        record_feature_analytics(cursor, "status_stories", "status_deleted", platform=_request_platform())
        raw_friend_ids = sorted(_accepted_friend_ids(cursor, my_id) - {int(my_id)})
        blocked_rows = cursor.execute(
            "SELECT blocker_id, blocked_id FROM chat_blocks WHERE blocker_id = ? OR blocked_id = ?",
            (my_id, my_id),
        ).fetchall()
        blocked_ids = {
            int(b["blocked_id"] if int(b["blocker_id"]) == int(my_id) else b["blocker_id"])
            for b in blocked_rows
        }
        friend_ids = [
            fid for fid in raw_friend_ids
            if fid not in blocked_ids and _can_viewer_see_status(row, fid)
        ]
        conn.commit()

        try:
            _notify_user_social_event(*friend_ids)
            if friend_ids:
                for i in range(0, len(friend_ids), 100):
                    broadcast_supabase_chat_event([
                        (f"chat_user_{fid}", "status_event", {"user_id": my_id, "action": "deleted"})
                        for fid in friend_ids[i:i + 100]
                    ])
        except Exception:
            pass

        return success_response({"deleted": True, "id": status_id}, "Status deleted")
    finally:
        if conn is not None:
            conn.close()
