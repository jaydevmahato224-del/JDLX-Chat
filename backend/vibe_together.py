"""Vibe Together. Direct sessions have fixed participants and explicit handover."""
import json
import re
import uuid
from contextlib import closing

from chat_innovation_routes import _are_friends_unblocked, _load_feature_flags
from chat_routes import get_chat_room_for_user
from listening import (LEASE, LIFETIME, apply_host_action, now_ms, session_access,
                       signal, snapshot)
from social_music import allow_youtube_for_request, integer, licensed, require, track_id
from vibe.permissions import RIGHTS, permitted_sql
from vibe.rate_limit import check_vibe_rate_limit
from vibe.routes import _open_ready_vibe_db, _read_settings, _vibe_unavailable_response

INVITE_MS = 120000
STALE_MS = 15000
START_MS = 1500
OFFER_MS = 30000
# A joined listener may hear the shared track only while it is present in the
# original direct chat, not merely while its music-session sync is alive.
CHAT_STALE_MS = STALE_MS
CHAT_PRESENT_MS = 3000
TRANSPORT = ("play", "pause", "seek", "change", "enqueue", "remove", "next", "finished")
QUALITY_LEVELS = ("auto", "tiny", "small", "medium", "large", "hd720", "hd1080")
EXIT = ("leave", "decline", "end")


def _device(body):
    key = body.get("device")
    require(isinstance(key, str) and re.fullmatch("[a-f0-9]{32}", key))
    return key


def _scope(body, room_id):
    require(body.get("mode") == "together" and integer(body.get("room_id")) == room_id,
            "Open Vibe Together in the original chat.")


def _live(room, members, now):
    require(len(members) == 2, "This chat is unavailable.")
    for member in members.values():
        if member["state"] == "invited":
            require(now - member["invited_ms"] < INVITE_MS, "Invitation expired.", 410)
        else:
            require(now - member["seen_ms"] < LEASE, "Session expired.", 410)


def _lease(state, uid, body):
    require(state["devices"].get(str(uid)) == _device(body),
            "Vibe Together is active on another device.", 403)


def _chat_seen(state, uid):
    seen = state.get("chat_seen")
    value = seen.get(str(uid)) if isinstance(seen, dict) else None
    return value if type(value) is int else None


def _chat_fresh(state, uid, now):
    # Clients that predate chat presence keep the existing seen/hold rules;
    # once a client reports chat presence, only a fresh lease lets it stream
    # or control playback. Presence is recorded per member, so a legacy
    # partner is never locked out by the other side's newer client.
    seen = _chat_seen(state, uid)
    return seen is None or now - seen < CHAT_STALE_MS


def _record_chat_seen(state, uid, now):
    seen = state.get("chat_seen")
    if not isinstance(seen, dict):
        seen = state["chat_seen"] = {}
    previous = seen.get(str(uid))
    if type(previous) is int and now - previous < CHAT_PRESENT_MS:
        return False
    seen[str(uid)] = now
    return True


def check_stream(uid, room, members, flags, context):
    now = now_ms()
    require(flags.get("music_chat_listen"))
    _scope(context, room["direct_room_id"])
    _live(room, members, now)
    state = json.loads(room["together_json"])
    _lease(state, uid, context)
    require(_chat_fresh(state, uid, now),
            "Return to the original chat to listen together.", 403)
    require(not state["hold"] and all(m["state"] == "joined" and now - m["seen_ms"] < STALE_MS
                                     for m in members.values()))


def _lyrics(tid, version):
    with closing(_open_ready_vibe_db()) as conn:
        require(not _vibe_unavailable_response(_read_settings(conn)), "Music unavailable.", 503)
        row = conn.execute(f"""SELECT y.cues_json FROM vibe_track_lyrics y
            JOIN vibe_tracks t ON t.id=y.track_id AND t.audio_object_key=y.recording_key
            JOIN vibe_track_licenses l ON l.track_id=t.id
            WHERE t.id=? AND y.version=? AND t.status='published' AND t.is_active=1
              AND l.license_status='verified' AND (l.usage_mask & {RIGHTS['lyrics']})!=0
              AND {permitted_sql('listen')}""", (tid, version)).fetchone()
        require(row, "Lyrics unavailable.", 404)
        return {"track_id": tid, "version": version, "cues": json.loads(row["cues_json"])}


def _preview(room, me, tracks):
    return {"id": room["id"], "state": me["state"], "mode": "together",
            "room_id": room["direct_room_id"], "revision": room["revision"],
            "track": tracks.get(room["track_id"])}


def _result(room, uid, members, state, tracks):
    result = snapshot(room, members[uid], members, tracks)
    pending = state.get("pending")
    waiting = any(m["state"] == "invited" for m in members.values())
    now = now_ms()
    peer = next((i for i in members if i != uid), None)
    result.update(mode="together", room_id=room["direct_room_id"], waiting=waiting,
                  held=bool(state["hold"]), needs_ready=uid in state["hold"],
                  in_chat=_chat_fresh(state, uid, now),
                  peer_in_chat=_chat_fresh(state, peer, now) if peer is not None else False,
                  pending=pending if pending and pending["until"] > now_ms() else None,
                  control_version=state["control_version"],
                  video_quality=state.get("quality", "auto"))
    return result


def create_pair(db, uid, body, tid):
    flags = _load_feature_flags(db.cursor())
    require(flags.get("music_chat_listen"))
    rid = integer(body.get("room_id"))
    _scope(body, rid)
    device = _device(body)
    chat, allowed = get_chat_room_for_user(db.cursor(), rid, uid)
    require(allowed and chat["room_type"] == "direct" and chat["status"] != "deleted")
    peer = chat["user_two_id"] if chat["user_id"] == uid else chat["user_id"]
    require(peer and peer != uid and _are_friends_unblocked(db.cursor(), uid, peer))
    require(db.execute("SELECT 1 FROM chat_users WHERE id=? AND is_active=1", (peer,)).fetchone())
    now = now_ms()
    # Expiry releases the partial unique index without ever changing the scope.
    db.execute("""UPDATE chat_music_sessions SET ended=1,playing=0,together_json=NULL,revision=revision+1
        WHERE direct_room_id=? AND ended=0 AND (expires_ms<=? OR EXISTS (
        SELECT 1 FROM chat_music_members m WHERE m.session_id=chat_music_sessions.id AND (
        (m.state='joined' AND m.seen_ms<=?) OR (m.state='invited' AND m.invited_ms<=?))))""",
        (rid, now, now-LEASE, now-INVITE_MS))
    active = db.execute("SELECT id FROM chat_music_sessions WHERE direct_room_id=? AND ended=0", (rid,)).fetchone()
    allow_youtube = allow_youtube_for_request(flags, body.get("providers"))
    if active:
        room, me, members = session_access(db, uid, active["id"])
        _live(room, members, now)
        return dict(_preview(room, me, licensed([room["track_id"]], "listen", flags=flags, allow_youtube=allow_youtube)), existing=True)
    require(check_vibe_rate_limit("together_invite", f"{uid}:{rid}", 2, 120),
            "Wait before inviting again.", 429)
    tracks = licensed([tid], "listen", flags=flags, lyrics=flags.get("music_lyrics"), allow_youtube=allow_youtube)
    require(tid in tracks, "Song unavailable.", 404)
    duration = tracks[tid].get("duration_ms") or 21600_000
    position = integer(body.get("position_ms", 0), duration - 1, 0)
    sid = uuid.uuid4().hex
    state = {"devices": {str(uid): device}, "hold": [], "control_version": 1, "chat_seen": {}}
    if body.get("chat_present") is True:
        state["chat_seen"][str(uid)] = now
    created = db.execute("""INSERT OR IGNORE INTO chat_music_sessions
        (id,host_id,track_id,position_ms,anchor_ms,expires_ms,direct_room_id,together_json)
        VALUES (?,?,?,?,?,?,?,?) RETURNING id""",
        (sid, uid, tid, position, now, now+LIFETIME, rid, json.dumps(state))).fetchone()
    require(created, "An invitation already exists. Open it in this chat.", 409)
    db.execute("""INSERT INTO chat_music_members(session_id,user_id,invited_by,room_id,state,seen_ms,invited_ms)
        VALUES(?,?,NULL,?,'joined',?,?),(?,?,?,?,'invited',0,?)""",
        (sid, uid, rid, now, now, sid, peer, uid, rid, now))
    room, _, members = session_access(db, uid, sid)
    return _result(room, uid, members, state, tracks)


def _hold(room, state, uid, now):
    if uid not in state["hold"]:
        state["hold"].append(uid)
    state.pop("pending", None)
    if room["playing"]:
        state["resume"] = True
        room["position_ms"] += max(0, now - room["anchor_ms"])
        room.update(playing=0, anchor_ms=now)


def pair_action(db, uid, body, room, me, members, action, flags):
    require(flags.get("music_chat_listen") or action in EXIT)
    _scope(body, room["direct_room_id"])
    now = now_ms()
    _live(room, members, now)
    sid = room["id"]
    state = json.loads(room["together_json"])
    peer = next(i for i in members if i != uid)
    host = uid == room["host_id"]
    joined = me["state"] == "joined"
    both = joined and members[peer]["state"] == "joined"
    tid = room["track_id"]
    allow_youtube = allow_youtube_for_request(flags, body.get("providers"))
    if action == "preview":
        return _preview(room, me, licensed([tid], "listen", flags=flags, allow_youtube=allow_youtube))
    if action in ("join", "decline"):
        require(not joined)
    else:
        require(joined)
        if action != "claim":
            _lease(state, uid, body)
    if action == "lyrics":
        require(not flags["vibe_youtube_only"] and both and flags.get("music_lyrics") and body.get("track_id") == tid)
        version = body.get("version")
        require(isinstance(version, str) and re.fullmatch("[a-f0-9]{32}", version))
        return _lyrics(tid, version)
    # The client asserts it is viewing the original chat right now (its
    # monitor only syncs there). Record that lease separately from the music
    # sync lease, before stale handling, so returning to the chat can resume
    # in the same request. It is only persisted on the success paths below;
    # exit/hold never claim presence.
    chat_dirty = False
    if (action not in EXIT and action != "hold" and body.get("chat_present") is True
            and (joined or action == "join")):
        chat_dirty = _record_chat_seen(state, uid, now)
    if action != "sync":
        require(integer(body.get("revision")) == room["revision"], "Room changed. Please retry.", 409)
        require(check_vibe_rate_limit("listen_action", str(uid), 60, 60), "Too many room actions.", 429)
    ids = {tid, *json.loads(room["queue_json"])}
    if action in ("change", "enqueue"):
        ids.add(track_id(body.get("track_id")))
    tracks = {} if action in EXIT else licensed(ids, "listen", flags=flags, lyrics=flags.get("music_lyrics"),
                                                 allow_youtube=allow_youtube)
    if (action not in EXIT and not allow_youtube and flags.get("music_youtube")
            and tid not in tracks
            and tid in licensed([tid], "listen", flags=flags, allow_youtube=True)):
        require(False, "Update the app to play YouTube tracks in Vibe Together.", 409)
    change = action != "sync"
    if action in EXIT:
        require(action != "end" or host)
        room.update(ended=1, playing=0)
    else:
        for user, member in members.items():
            chat_seen = _chat_seen(state, user)
            if member["state"] == "joined" and user not in state["hold"] and (
                    now-member["seen_ms"] >= STALE_MS
                    or (chat_seen is not None and now-chat_seen >= CHAT_STALE_MS)):
                _hold(room, state, user, now)
                change = True
        if action in ("join", "claim"):
            require(action != "join" or tid in tracks, "Song unavailable.", 404)
            state["devices"][str(uid)] = _device(body)
            if action == "claim":
                _hold(room, state, uid, now)
            elif not state["hold"]:
                room.update(playing=1, anchor_ms=now+START_MS)
            else:
                state["resume"] = True
            me["state"] = "joined"
        elif action == "hold":
            _hold(room, state, uid, now)
        elif action == "ready":
            require(uid in state["hold"], "Already ready.", 409)
            state["hold"] = [i for i in state["hold"] if i != uid]
            if not state["hold"] and state.pop("resume", False) and both and tid in tracks:
                room.update(playing=1, anchor_ms=now+START_MS)
        elif action in ("offer", "request", "accept", "cancel"):
            require(both and not state["hold"], "Wait for both listeners.", 409)
            pending = state.get("pending")
            valid = pending and pending["until"] > now
            if action in ("offer", "request"):
                require(host == (action == "offer"))
                require(not valid, "A request is already pending.", 409)
                require(check_vibe_rate_limit("together_control", str(uid), 5, 60),
                        "Wait before requesting control again.", 429)
                state["pending"] = {"from": uid, "until": now+OFFER_MS}
            else:
                require(valid, "Request expired.", 409)
                if action == "accept":
                    require(pending["from"] == peer)
                    room["host_id"] = peer if host else uid
                    state["control_version"] += 1
                state.pop("pending")
        elif action == "quality":
            require(host and body.get("control_version") == state["control_version"])
            require(both and not state["hold"], "Wait for both listeners.", 409)
            quality = str(body.get("quality") or "").strip().lower()
            require(quality in QUALITY_LEVELS, "Invalid video quality.", 400)
            state["quality"] = quality
        elif action in TRANSPORT:
            require(host and body.get("control_version") == state["control_version"])
            require(_chat_fresh(state, uid, now),
                    "Return to the original chat to listen together.", 403)
            require(both and not state["hold"], "Wait for both listeners.", 409)
            apply_host_action(room, body, members, tracks, now)
            if room["playing"] and action in ("play", "change", "next", "finished"):
                room["anchor_ms"] = now+START_MS
        else:
            require(action == "sync", "Invalid command.", 400)
        if room["track_id"] not in tracks and room["playing"]:
            room.update(playing=0, position_ms=0, anchor_ms=now)
            change = True

    if change:
        # Polls do not increment revision. Preserve any partner heartbeat
        # committed since our read, including during a seek or quality change.
        presence = {str(uid): now} if chat_dirty else {}
        changed = db.execute("""UPDATE chat_music_sessions SET host_id=?,track_id=?,playing=?,
            position_ms=?,anchor_ms=?,queue_json=?,queue_version=?,ended=?,
            together_json=json_set(?, '$.chat_seen',
                json_patch(COALESCE(json_extract(together_json, '$.chat_seen'), '{}'), ?)),
            revision=revision+1
            WHERE id=? AND revision=? AND ended=0 AND expires_ms>? RETURNING revision""",
            (room["host_id"], room["track_id"], room["playing"], room["position_ms"], room["anchor_ms"],
             room["queue_json"], room["queue_version"], room["ended"], None if room["ended"] else json.dumps(state),
             json.dumps(presence), sid, room["revision"], now)).fetchone()
        require(changed, "Room changed. Please retry.", 409)
        room["revision"] += 1
    if not room["ended"] and (action in ("join", "claim") or now-me["seen_ms"] >= 3000):
        me["seen_ms"] = now
        db.execute("""UPDATE chat_music_members SET state='joined',seen_ms=?
            WHERE session_id=? AND user_id=? AND seen_ms<?""", (now, sid, uid, now))
    if chat_dirty and not change and not room["ended"]:
        # Update just this device's lease. Two polls at the same revision
        # must not overwrite each other's timestamps and trigger a false hold.
        path = f'$.chat_seen."{uid}"'
        db.execute("""UPDATE chat_music_sessions SET together_json=json_set(together_json, ?,
            MAX(COALESCE(json_extract(together_json, ?), 0), ?))
            WHERE id=? AND revision=? AND ended=0 AND expires_ms>?""",
            (path, path, now, sid, room["revision"], now))
    db.commit()
    if change:
        signal([peer, uid] if action == "claim" else [peer])
    if room["ended"]:
        return {"state": "ended"}
    return _result(room, uid, members, state, tracks)
