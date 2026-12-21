"""Account-local daily check-ins and a push-only reminder, independent of chat unread state."""
import datetime
import logging
import time
from concurrent.futures import ThreadPoolExecutor
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from database import get_db

logger = logging.getLogger(__name__)


TIMEZONE_ALIASES = {
    "asia/calcutta": "Asia/Kolkata",
    "calcutta": "Asia/Kolkata",
    "asia/katmandu": "Asia/Kathmandu",
    "asia/rangoon": "Asia/Yangon",
    "asia/saigon": "Asia/Ho_Chi_Minh",
    "europe/kiev": "Europe/Kyiv",
    "us/eastern": "America/New_York",
    "us/central": "America/Chicago",
    "us/mountain": "America/Denver",
    "us/pacific": "America/Los_Angeles",
    "gmt": "UTC",
    "etc/utc": "UTC",
    "etc/gmt": "UTC",
}


def canonicalize_timezone(value):
    if not isinstance(value, str):
        return ""
    trimmed = value.strip()
    if not trimmed:
        return ""
    return TIMEZONE_ALIASES.get(trimmed.lower(), trimmed)


def mood_zone(value):
    if not isinstance(value, str) or len(value) > 80:
        return None
    canonical = canonicalize_timezone(value)
    if not canonical or len(canonical) > 80:
        return None
    try:
        return ZoneInfo(canonical)
    except (ValueError, ZoneInfoNotFoundError):
        return None


def record_checkin(cursor, user_id, zone, now, *, handled):
    day = now.astimezone(zone).date().isoformat() if handled else ""
    cursor.execute(
        """INSERT INTO chat_mood_checkins (user_id, timezone, handled_day) VALUES (?, ?, ?)
           ON CONFLICT(user_id) DO UPDATE SET timezone = excluded.timezone,
               handled_day = CASE WHEN excluded.handled_day != '' THEN excluded.handled_day
                                  ELSE chat_mood_checkins.handled_day END""",
        (user_id, zone.key, day),
    )


def _claim_reminders(now):
    """One atomic claim per local day, including when several WSGI workers tick."""
    conn = get_db()
    try:
        cursor = conn.cursor()
        cursor.execute("SELECT DISTINCT timezone FROM chat_mood_checkins")
        recipients = []
        for row in cursor.fetchall():
            raw_tz = row["timezone"]
            zone = mood_zone(raw_tz)
            if not zone or now.astimezone(zone).hour != 8:
                continue
            day = now.astimezone(zone).date().isoformat()
            cursor.execute(
                """UPDATE chat_mood_checkins SET reminded_day = ?
                   WHERE timezone = ? AND handled_day != ? AND reminded_day != ?
                     AND EXISTS (SELECT 1 FROM chat_feature_flags WHERE flag_key = 'mood_connect' AND enabled = 1)
                     AND user_id IN (
                         SELECT c.user_id FROM chat_mood_checkins c JOIN chat_users u ON u.id = c.user_id
                         WHERE c.timezone = ? AND c.handled_day != ? AND c.reminded_day != ?
                           AND u.is_active = 1 AND COALESCE(u.role, '') != 'team_system'
                           AND NOT EXISTS (SELECT 1 FROM chat_user_moods m WHERE m.user_id = u.id
                                           AND (m.expires_at IS NULL OR m.expires_at > ?))
                           AND (EXISTS (SELECT 1 FROM chat_push_subscriptions WHERE chat_user_id = u.id)
                             OR EXISTS (SELECT 1 FROM chat_push_tokens WHERE chat_user_id = u.id))
                         LIMIT 100)
                   RETURNING user_id""",
                (day, raw_tz, day, day, raw_tz, day, day, now.strftime("%Y-%m-%d %H:%M:%S")),
            )
            ids = [r["user_id"] for r in cursor.fetchall()]
            conn.commit()
            if ids:
                placeholders = ",".join("?" for _ in ids)
                cursor.execute(f"SELECT id, name FROM chat_users WHERE id IN ({placeholders})", ids)
                recipients.extend((r["id"], r["name"]) for r in cursor.fetchall())
        return recipients
    finally:
        conn.close()


def _send_reminder(recipient):
    from notifications.notification_service import send_chat_device_push, send_chat_push

    user_id, name = recipient
    first = (str(name or "").split() or ["there"])[0][:40]
    title = f"Good morning, {first}!"
    body = "How are you feeling? Tap to set your mood for today."
    meta = {"type": "mood_checkin"}
    for sender, options in (
        (send_chat_push, {"extra": meta, "ttl": 1800}),
        (send_chat_device_push, {"data": meta, "ttl": "1800s", "notification_visibility": "PRIVATE"}),
    ):
        try:
            sender(user_id, title, body, url="/chat?open=mood", tag="mood-checkin", **options)
        except Exception:
            logger.warning("Could not dispatch a morning mood reminder")


def run_mood_reminders(now_utc=None):
    recipients = _claim_reminders(now_utc or datetime.datetime.now(datetime.timezone.utc))
    if recipients:
        with ThreadPoolExecutor(max_workers=4) as pool:
            list(pool.map(_send_reminder, recipients))


def mood_reminder_loop():
    # Slow providers must never hold up capsule unlocks or Reconnect sweeps.
    time.sleep(20)
    while True:
        try:
            run_mood_reminders()
        except Exception:
            logger.warning("Morning mood reminder sweep failed")
        time.sleep(60)
