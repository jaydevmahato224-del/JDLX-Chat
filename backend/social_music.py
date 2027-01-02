"""Authenticated Chat associations. Vibe only receives opaque catalogue IDs."""
import logging
import re
import time
from contextlib import closing
from functools import wraps

from flask import Blueprint, request

from chat_innovation_routes import (
    _are_friends_unblocked, _can_viewer_see_status, _load_feature_flags,
    _notify_mood_change, _serialize_mood_row,
)
from chat_routes import chat_token_required
from database import get_db
from utils.response_utils import error_response, success_response
from vibe.config import VibeConfigError
from vibe.db import VibeDatabaseUnavailable, row_to_dict
from vibe.permissions import USES, permitted_sql
from vibe.lyrics import VERSION_SQL
from vibe.rate_limit import check_vibe_rate_limit
from vibe.routes import (_open_ready_vibe_db, _public_track_payload, _read_settings,
                         _vibe_unavailable_response)
from vibe.youtube import YOUTUBE_PROVIDER, parse_requested_providers

music_bp = Blueprint("music", __name__, url_prefix="/api/chat/music")
logger = logging.getLogger(__name__)


class MusicError(Exception):
    def __init__(self, message="Music unavailable or access has changed.", code=403):
        super().__init__(message)
        self.code = code


def require(condition, message="Music unavailable or access has changed.", code=403):
    if not condition:
        raise MusicError(message, code)


def integer(value, maximum=2**53-1, minimum=1):
    require(type(value) is int and minimum <= value <= maximum, "Invalid number.", 400)
    return value


def track_id(value):
    require(isinstance(value, str) and re.fullmatch(r"[a-zA-Z0-9_-]{8,64}", value),
            "Invalid track reference.", 400)
    return value


def _make_endpoint(fn, *, open_db=True):
    @wraps(fn)
    @chat_token_required
    def handle(**kwargs):
        uid = int(request.chat_user["user_id"])
        body = request.get_json(silent=True) if request.data else {}
        if not isinstance(body, dict) or len(request.data) > 4096:
            return error_response("Invalid music request.", 400)
        if not check_vibe_rate_limit("music", str(uid), 150, 60):
            return error_response("Please slow down.", 429)
        if not open_db:
            try:
                data = fn(uid, body, **kwargs)
                return success_response(data)
            except MusicError as exc:
                return error_response(str(exc), exc.code)
            except (VibeConfigError, VibeDatabaseUnavailable):
                return error_response("Music service temporarily unavailable.", 503)
        with closing(get_db()) as db:
            try:
                started = time.monotonic()
                data = fn(db, uid, body, **kwargs)
                if "server_ms" in data:
                    data["processing_ms"] = int(1000*(time.monotonic()-started))
                db.commit()
                return success_response(data)
            except MusicError as exc:
                db.rollback()
                return error_response(str(exc), exc.code)
            except (VibeConfigError, VibeDatabaseUnavailable):
                db.rollback()
                return error_response("Music service temporarily unavailable.", 503)
    return handle


def endpoint(fn):
    return _make_endpoint(fn, open_db=True)


def stateless_endpoint(fn):
    """Variant of ``endpoint`` that lets handlers close Chat DB before Vibe HTTP calls."""
    return _make_endpoint(fn, open_db=False)


@music_bp.after_request
def private_response(response):
    response.headers["Cache-Control"] = "private, no-store"
    return response


def enabled(flags, use):
    return (isinstance(use, str) and use in USES and flags.get("music_" + use)
            and (use != "mood" or flags.get("mood_connect"))
            and (use != "status" or flags.get("status_stories")))


def allow_youtube_for_request(flags, raw_providers):
    """Allow YouTube tracks only when `music_youtube` is ON AND caller declares `youtube`."""
    return bool(flags.get("music_youtube")) and (YOUTUBE_PROVIDER in parse_requested_providers(raw_providers))


def licensed(ids, use, *, flags, lyrics=False, allow_youtube=False):
    """One bounded catalogue lookup. Never join identities to stream metrics."""
    if not ids:
        return {}
    allow_b2 = not flags["vibe_youtube_only"]
    with closing(_open_ready_vibe_db()) as conn:
        require(not _vibe_unavailable_response(_read_settings(conn)), "Music is currently unavailable.", 503)
        markers = ",".join("?" for _ in ids)
        rows = conn.execute(f"""
            SELECT t.id,t.title,t.artist_name,t.album_title,t.genre,t.mood,t.language,t.region_tag,
                   {VERSION_SQL if lyrics else 'NULL'} AS lyrics_version,
                   t.category_slug,t.is_featured,t.duration_ms,t.cover_url,t.published_at,
                   t.source_provider,t.source_track_id,t.audio_object_key,
                   l.usage_mask, 1 AS dual_verified, l.license_code, l.license_version,
                   l.license_url, l.attribution_text, l.source_name, l.source_landing_url
            FROM vibe_tracks t JOIN vibe_track_licenses l ON l.track_id=t.id
            WHERE t.id IN ({markers}) AND t.status='published' AND t.is_active=1
              AND l.license_status='verified' AND {permitted_sql(use, allow_b2=allow_b2, allow_youtube=allow_youtube)}""", tuple(ids)).fetchall()
        return {r["id"]: {**_public_track_payload(row_to_dict(r)),
                **({"lyrics_version": r["lyrics_version"]} if lyrics else {})} for r in rows}


def checked_track(tid, use, *, flags, allow_youtube=False):
    track = licensed([track_id(tid)], use, flags=flags, allow_youtube=allow_youtube).get(tid)
    require(track, "This track is no longer available for this use.", 404)
    return track


def profile_data(db, uid, owner, flags):
    mine = uid == owner
    if not mine:
        require(_are_friends_unblocked(db.cursor(), uid, owner))
    row = db.execute("""SELECT p.track_id, p.hide_statuses FROM chat_users u
        LEFT JOIN chat_music_profiles p ON p.user_id=u.id WHERE u.id=? AND u.is_active=1""",
                     (owner,)).fetchone()
    require(row)
    data = {"profile": row["track_id"] if enabled(flags, "profile") else None, "mood": None}
    if mine:
        data["hide_statuses"] = bool(row["hide_statuses"])
    if enabled(flags, "mood"):
        mood = _serialize_mood_row(db.execute("SELECT * FROM chat_user_moods WHERE user_id=?", (owner,)).fetchone())
        if mood and (mine or mood["visibility"] == "friends" or
                     (mood["visibility"] == "selected" and uid in mood["audience_ids"])):
            data.update(mood=mood.get("music_track_id"), emoji=mood["emoji"], expires_at=mood["expires_at"])
    return data


def status_visible(cursor, row, uid):
    flags = _load_feature_flags(cursor)
    if not enabled(flags, "status"):
        return False
    if uid == row["user_id"]:
        return True
    cursor.execute("SELECT hide_statuses FROM chat_music_profiles WHERE user_id=?", (uid,))
    pref = cursor.fetchone()
    return (not (pref and pref[0]) and _can_viewer_see_status(row, uid)
            and _are_friends_unblocked(cursor, uid, row["user_id"]))


def authorize_stream(uid, tid, context):
    require(isinstance(context, dict))
    use = context.get("use")
    subject = context.get("subject")
    with closing(get_db()) as db:
        flags = _load_feature_flags(db.cursor())
        require(enabled(flags, use))
        if use in ("mood", "profile"):
            require(profile_data(db, uid, integer(subject), flags)[use] == tid)
        elif use == "status":
            row = db.execute("""SELECT s.* FROM chat_statuses s JOIN chat_users u ON u.id=s.user_id
                WHERE s.id=? AND s.music_track_id=? AND s.expires_at>CURRENT_TIMESTAMP AND u.is_active=1""",
                             (integer(subject), tid)).fetchone()
            require(row and status_visible(db.cursor(), row, uid))
        elif use == "listen":
            from listening import session_access
            room, member, members = session_access(db, uid, subject)
            require(member["state"] == "joined" and room["track_id"] == tid and room["playing"])
            if room.get("direct_room_id") is not None:
                from vibe_together import check_stream
                check_stream(uid, room, members, flags, context)
        # A share is an encrypted, transferable reference to a catalogue track.
        # No recipient, room, ciphertext or caption is sent to Vibe.
    return use, flags


@music_bp.post("/resolve")
@stateless_endpoint
def resolve(uid, body):
    tid = track_id(body.get("track_id"))
    use, flags = authorize_stream(uid, tid, body)
    allow_youtube = allow_youtube_for_request(flags, body.get("providers"))
    # Chat DB is already closed before querying the remote Vibe database.
    return checked_track(tid, use, flags=flags, allow_youtube=allow_youtube)


@music_bp.get("/profiles/<int:owner>")
@endpoint
def profile(db, uid, body, owner):
    return profile_data(db, uid, integer(owner), _load_feature_flags(db.cursor()))


@music_bp.put("/profile")
@stateless_endpoint
def set_song(uid, body):
    use = body.get("use")
    with closing(get_db()) as db:
        flags = _load_feature_flags(db.cursor())
        require(use in ("profile", "mood", "status") and enabled(flags, use))
    require(check_vibe_rate_limit("music_edit", str(uid), 25, 60), "Too many changes.", 429)
    tid = None
    if use != "status":
        require("track_id" in body, "Select a track.", 400)
        tid = body["track_id"]
        if tid is not None:
            # Verify track against remote Vibe DB with zero Chat DB permit held.
            checked_track(tid, use, flags=flags)
    with closing(get_db()) as db:
        committed = False
        try:
            # Re-check feature flags inside the write session in case an admin
            # disabled the feature during the outbound track verification call.
            flags = _load_feature_flags(db.cursor())
            require(enabled(flags, use))
            if use == "status":
                require(type(body.get("hide_statuses")) is bool, "Choose a visibility preference.", 400)
                db.execute("""INSERT INTO chat_music_profiles(user_id,hide_statuses) VALUES (?,?)
                    ON CONFLICT(user_id) DO UPDATE SET hide_statuses=excluded.hide_statuses""",
                           (uid, int(body["hide_statuses"])))
            elif use == "profile":
                db.execute("""INSERT INTO chat_music_profiles(user_id,track_id) VALUES (?,?)
                    ON CONFLICT(user_id) DO UPDATE SET track_id=excluded.track_id""", (uid, tid))
            else:
                key = body.get("mood_key")
                require(isinstance(key, str), "Choose your mood first.", 400)
                row = db.execute("""UPDATE chat_user_moods SET music_track_id=?
                    WHERE user_id=? AND mood_key=? AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP)
                    RETURNING *""", (tid, uid, key)).fetchone()
                require(row, "Your mood changed or expired. Choose it again.", 409)
                db.commit()
                committed = True
                try:
                    _notify_mood_change(db.cursor(), uid, None, _serialize_mood_row(row))
                except Exception:
                    logger.warning("Mood music change notification failed", exc_info=True)
            if not committed:
                db.commit()
                committed = True
            return profile_data(db, uid, uid, flags)
        except Exception:
            if not committed:
                db.rollback()
            raise
