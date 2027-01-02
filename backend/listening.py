"""Private listening rooms. State is authoritative in Chat, never in broadcasts."""
import json
import os
import re
import time
import uuid

from chat_routes import (broadcast_supabase_chat_event, get_chat_room_for_user,
                         _group_member_ids, _group_member_is_admin)
from chat_innovation_routes import _are_friends_unblocked, _load_feature_flags
from media_signing import refresh_media_url
from social_music import (music_bp, endpoint, enabled, integer, require, track_id,
                          licensed, checked_track, allow_youtube_for_request)
from vibe.rate_limit import check_vibe_rate_limit

LEASE = 90_000
IDLE = 300_000
LIFETIME = 6 * 3600_000
MAX_MEMBERS = 64
MAX_QUEUE = 30


def now_ms():
    return int(time.time() * 1000)


def signal(ids):
    # Never publish even a room identifier to fallback public channels.
    if os.getenv("SUPABASE_JWT_SECRET", "").strip():
        broadcast_supabase_chat_event([(f"chat_user_{i}", "music_changed", {}) for i in ids],
                                      private_only=True)


def session_access(db, uid, sid):
    require(isinstance(sid, str) and re.fullmatch("[0-9a-f]{32}", sid))
    room = db.execute("""SELECT s.* FROM chat_music_sessions s JOIN chat_music_members m
        ON m.session_id=s.id AND m.user_id=? WHERE s.id=? AND m.state IN ('invited','joined')
        AND s.ended=0 AND s.expires_ms>?
        AND (s.direct_room_id IS NULL OR EXISTS (
            SELECT 1 FROM official_chat_rooms r WHERE r.id=s.direct_room_id
            AND r.room_type='direct' AND r.status!='deleted'
            AND m.room_id=r.id AND m.user_id IN (r.user_id,r.user_two_id)
            AND s.host_id IN (r.user_id,r.user_two_id)))""", (uid, sid, now_ms())).fetchone()
    require(room, "This invitation or room is no longer available.", 404)
    # Re-check the original invitation path, including both sides of a group
    # membership. Check blocks between joined listeners before filtering the
    # viewer's roster, so a blocked guest cannot keep streaming or take over.
    # Keep SELECT outermost so the existing Turso driver recognizes a read.
    rows = db.execute("""SELECT * FROM (
        WITH eligible AS (
        SELECT m.*, u.name, u.profile_image FROM chat_music_members m
        JOIN chat_users u ON u.id=m.user_id AND u.is_active=1
        LEFT JOIN official_chat_rooms r ON r.id=m.room_id
        WHERE m.session_id=? AND m.state IN ('invited','joined')
          AND (m.invited_by IS NULL OR (r.status!='deleted' AND (
            (r.room_type='group' AND EXISTS(SELECT 1 FROM official_chat_group_members g
              WHERE g.room_id=r.id AND g.user_id=m.user_id)
              AND EXISTS(SELECT 1 FROM official_chat_group_members g
              WHERE g.room_id=r.id AND g.user_id=m.invited_by))
            OR (r.room_type='direct' AND EXISTS(SELECT 1 FROM official_chat_friend_requests f
              WHERE f.status='accepted' AND ((f.sender_id=m.user_id AND f.receiver_id=m.invited_by)
                 OR (f.receiver_id=m.user_id AND f.sender_id=m.invited_by)))))))
          AND NOT EXISTS(SELECT 1 FROM chat_blocks b WHERE
              (b.blocker_id=m.user_id AND b.blocked_id IN (m.invited_by,?)) OR
              (b.blocked_id=m.user_id AND b.blocker_id IN (m.invited_by,?)))
        )
        SELECT m.* FROM eligible m
        WHERE NOT EXISTS (
            SELECT 1 FROM chat_blocks b JOIN eligible other ON other.user_id=b.blocker_id
            WHERE b.blocked_id=m.user_id AND other.state='joined'
        ) AND NOT EXISTS (
            SELECT 1 FROM chat_blocks b WHERE
              (b.blocker_id=m.user_id AND b.blocked_id=?) OR
              (b.blocked_id=m.user_id AND b.blocker_id=?))
        ) ORDER BY invited_ms,user_id""", (sid, room["host_id"], room["host_id"], uid, uid)).fetchall()
    members = {r["user_id"]: dict(r) for r in rows}
    host = members.get(room["host_id"])
    require(uid in members and host and host["state"] == "joined")
    require(any(m["state"] == "joined" and now_ms()-m["seen_ms"] < IDLE for m in rows),
            "Listening room expired.", 410)
    return dict(room), members[uid], members


def visible(members, now):
    return [i for i, m in members.items() if m["state"] == "joined" and now-m["seen_ms"] < LEASE]


def snapshot(room, me, members, tracks):
    now = now_ms()
    result = {"id": room["id"], "state": me["state"], "revision": room["revision"],
              "track": tracks.get(room["track_id"]), "server_ms": now,
              "host_id": room["host_id"], "expires_ms": room["expires_ms"]}
    if me["state"] == "joined":
        result.update(track_id=room["track_id"], playing=bool(room["playing"] and result["track"]),
                      position_ms=room["position_ms"], anchor_ms=room["anchor_ms"],
                      queue_version=room["queue_version"],
                      queue=[tracks.get(tid) or {"id": tid, "unavailable": True}
                             for tid in json.loads(room["queue_json"])],
                      members=[{"id": i, "name": members[i]["name"],
                                "avatar": refresh_media_url(members[i]["profile_image"])
                                if members[i]["profile_image"] else None}
                               for i in visible(members, now)])
    return result


@music_bp.post("/sessions")
@endpoint
def create(db, uid, body):
    flags = _load_feature_flags(db.cursor())
    require(enabled(flags, "listen"))
    require(check_vibe_rate_limit("listen_create", str(uid), 6, 600), "Too many new rooms.", 429)
    tid = track_id(body.get("track_id"))
    if "mode" in body:
        from vibe_together import create_pair
        return create_pair(db, uid, body, tid)
    allow_youtube = allow_youtube_for_request(flags, body.get("providers"))
    track = checked_track(tid, "listen", flags=flags, allow_youtube=allow_youtube)
    sid = uuid.uuid4().hex
    now = now_ms()
    db.execute("""INSERT INTO chat_music_sessions(id,host_id,track_id,anchor_ms,expires_ms)
                  VALUES(?,?,?,?,?)""", (sid, uid, tid, now, now+LIFETIME))
    db.execute("""INSERT INTO chat_music_members(session_id,user_id,state,seen_ms,invited_ms)
                  VALUES(?,?,'joined',?,?)""", (sid, uid, now, now))
    db.commit()
    return snapshot(*session_access(db, uid, sid), {tid: track})


def invite_targets(db, uid, sid, room_id):
    require(check_vibe_rate_limit("listen_invite", str(uid), 12, 600), "Invitation limit reached.", 429)
    room, allowed = get_chat_room_for_user(db.cursor(), integer(room_id), uid)
    require(allowed and room["status"] != "deleted")
    if room["room_type"] == "group":
        require(not room.get("only_admins_post") or _group_member_is_admin(db.cursor(), room_id, uid))
        targets = set(_group_member_ids(db.cursor(), room_id)) - {uid}
    else:
        peer = room["user_id"] if uid == room["user_two_id"] else room["user_two_id"]
        require(peer and _are_friends_unblocked(db.cursor(), uid, peer))
        targets = {peer}
    existing = {r[0] for r in db.execute("SELECT user_id FROM chat_music_members WHERE session_id=?", (sid,)).fetchall()}
    require(len(targets | existing) <= MAX_MEMBERS, "Listening rooms support up to 64 people.", 400)
    new = targets - existing
    require(new, "These listeners were already invited.", 409)
    markers = ",".join("?" for _ in targets)
    blocked = db.execute(f"""SELECT 1 FROM chat_blocks WHERE
        (blocker_id=? AND blocked_id IN ({markers})) OR (blocked_id=? AND blocker_id IN ({markers})) LIMIT 1""",
                         (uid, *targets, uid, *targets)).fetchone()
    require(not blocked, "This chat isn't eligible for invitations.")
    recent = db.execute("""SELECT COUNT(*) FROM chat_music_members WHERE invited_by=?
                        AND invited_ms>?""", (uid, now_ms()-3600_000)).fetchone()
    require(recent[0]+len(new) <= 100, "Hourly invitation limit reached.", 429)
    return sorted(new)


def apply_host_action(room, body, members, tracks, now):
    action = body.get("action")
    queue = json.loads(room["queue_json"])
    tid = room["track_id"]
    current = tracks.get(tid)
    duration = (current or {}).get("duration_ms") or 21600_000
    if action in ("play", "pause", "seek"):
        require(current, "Choose another track.", 409)
        elapsed = max(0, now-room["anchor_ms"]) if room["playing"] else 0
        position = min(duration, room["position_ms"]+elapsed)
        if action == "seek":
            position = integer(body.get("position_ms"), duration, 0)
        else:
            room["playing"] = int(action == "play")
            if action == "play" and position >= duration:
                position = 0
        room.update(position_ms=position, anchor_ms=now)
    elif action in ("change", "enqueue", "remove", "next", "finished"):
        if action in ("finished", "next"):
            while queue and queue[0] not in tracks:
                queue.pop(0)
            if not queue:
                room.update(playing=0, position_ms=0, anchor_ms=now)
            else:
                room.update(track_id=queue.pop(0), position_ms=0, anchor_ms=now)
        else:
            target = track_id(body.get("track_id"))
            if action != "remove":
                require(target in tracks, "This track is unavailable for listening together.", 404)
            if action == "enqueue":
                require(len(queue) < MAX_QUEUE and target not in queue, "Queue full or already queued.", 409)
                queue.append(target)
            elif action == "remove":
                require(target in queue, "Queue changed.", 409)
                queue.remove(target)
            else:
                room.update(track_id=target, position_ms=0, anchor_ms=now)
                if target in queue:
                    queue.remove(target)
        if queue != json.loads(room["queue_json"]):
            room["queue_version"] += 1
            room["queue_json"] = json.dumps(queue)
    elif action == "transfer":
        target = integer(body.get("user_id"))
        require(target in visible(members, now) and target != room["host_id"])
        room["host_id"] = target
    elif action == "end":
        room["ended"] = 1
    else:
        require(False, "Invalid command.", 400)


@music_bp.post("/sessions/<sid>")
@endpoint
def session(db, uid, body, sid):
    action = body.get("action", "sync")
    require(isinstance(action, str), "Invalid command.", 400)
    flags = _load_feature_flags(db.cursor())
    if action not in ("leave", "end", "decline"):
        require(enabled(flags, "listen"))
    room, me, members = session_access(db, uid, sid)
    if room.get("direct_room_id") is not None:
        from vibe_together import pair_action
        return pair_action(db, uid, body, room, me, members, action, flags)
    require("mode" not in body)
    if action != "sync":
        require(integer(body.get("revision")) == room["revision"], "Room changed. Please retry.", 409)
        require(check_vibe_rate_limit("listen_action", str(uid), 60, 60), "Too many room actions.", 429)
    if action in ("join", "decline"):
        require(me["state"] == "invited")
    elif action != "sync":
        require(me["state"] == "joined")
        if action != "leave":
            require(uid == room["host_id"], "Only the host can do that.")
    invited = []
    if action == "invite":
        invited = invite_targets(db, uid, sid, body.get("room_id"))

    ids = {room["track_id"]}
    if me["state"] == "joined" or action == "join":
        ids.update(json.loads(room["queue_json"]))
    if action in ("change", "enqueue"):
        ids.add(track_id(body.get("track_id")))
    exiting = action in ("leave", "decline", "end")
    allow_youtube = allow_youtube_for_request(flags, body.get("providers"))
    tracks = {} if exiting else licensed(ids, "listen", flags=flags, allow_youtube=allow_youtube)
    if (not exiting and not allow_youtube and flags.get("music_youtube")
            and room["track_id"] not in tracks
            and room["track_id"] in licensed([room["track_id"]], "listen", flags=flags, allow_youtube=True)):
        require(False, "Update the app to play YouTube tracks in Listen Together.", 409)
    if action in ("join", "invite"):
        require(room["track_id"] in tracks, "Track no longer available.", 404)
    now = now_ms()
    present = visible(members, now)
    change = action != "sync"
    if action == "join":
        # A group invite cannot override a block between two guests either.
        blocked = db.execute("""SELECT 1 FROM chat_blocks b JOIN chat_music_members m
            ON (b.blocker_id=? AND m.user_id=b.blocked_id) OR (b.blocked_id=? AND m.user_id=b.blocker_id)
            WHERE m.session_id=? AND m.state='joined' LIMIT 1""", (uid,uid,sid)).fetchone()
        require(not blocked, "This room isn't available.")
    # Returning hosts cannot reclaim ownership once a listener took over.
    if action == "sync" and me["state"] == "joined" and room["host_id"] not in present and present:
        room["host_id"] = present[0]
        change = True
    if action in ("join", "decline", "leave"):
        me["state"] = {"join": "joined", "decline": "declined", "leave": "left"}[action]
        if action == "leave" and room["host_id"] == uid:
            others = visible(members, now)
            if others:
                room["host_id"] = others[0]
            else:
                room["ended"] = 1
    elif action not in ("invite", "sync"):
        apply_host_action(room, body, members, tracks, now)
    if not exiting and me["state"] == "joined" and room["playing"] and room["track_id"] not in tracks:
        room.update(playing=0, position_ms=0, anchor_ms=now)
        change = True

    if change:
        # CAS serializes membership, controls and queue writes across workers.
        changed = db.execute("""UPDATE chat_music_sessions SET host_id=?,track_id=?,playing=?,
            position_ms=?,anchor_ms=?,revision=revision+1,queue_json=?,queue_version=?,ended=?
            WHERE id=? AND revision=? AND ended=0 AND expires_ms>? RETURNING revision""",
            (room["host_id"], room["track_id"], room["playing"], room["position_ms"], room["anchor_ms"],
             room["queue_json"], room["queue_version"], room["ended"], sid, room["revision"], now)).fetchall()
        require(changed, "Room changed. Please retry.", 409)
        room["revision"] += 1
        if invited:
            db.cursor().executemany("""INSERT INTO chat_music_members
                (session_id,user_id,invited_by,room_id,state,seen_ms,invited_ms)
                VALUES(?,?,?,?,'invited',0,?)""", [(sid, i, uid, body["room_id"], now) for i in invited])
    if action in ("join", "decline", "leave") or (me["state"] == "joined" and now-me["seen_ms"] >= 30000):
        me["seen_ms"] = now
        db.execute("""UPDATE chat_music_members SET state=?,seen_ms=? WHERE session_id=? AND user_id=?
                      AND state IN ('joined','invited')""", (me["state"], now, sid, uid))
    db.commit()
    if change:
        signal(i for i in members if i != uid and members[i]["state"] == "joined")
    if exiting:
        return {"state": "ended" if room["ended"] else me["state"]}
    return snapshot(room, me, members, tracks)
