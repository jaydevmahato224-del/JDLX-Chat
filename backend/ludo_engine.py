"""Pure, server-authoritative Ludo state machine (1v1 DM & up to 6-player groups).

Supports two mathematically exact board layouts:
- `classic4`: 2-4 players on the classic 15x15 square board (52 track cells,
  8 safe squares, 5 home-lane cells, finish step 56).
- `hex6`: 5-6 players on the symmetric 6-arm hexagonal board (54 track cells,
  12 safe squares, 3 home-lane cells, finish step 56).
"""

from __future__ import annotations

import secrets
import time
from typing import Any

TOKENS_PER_PLAYER = 4
ALLOWED_TIMER_SECS = (0, 15, 25)
QUICK_REACTIONS = ("👏", "😂", "🔥", "😮", "😅", "🎲")

BOARD_CONFIGS: dict[str, dict[str, Any]] = {
    "classic4": {
        "trackLength": 52,
        "maxOuterStep": 50,
        "homeLaneLength": 5,
        "homeStep": 56,
        "startIndexByColor": {
            "red": 0,
            "green": 13,
            "yellow": 26,
            "blue": 39,
        },
        "safeIndices": frozenset((0, 8, 13, 21, 26, 34, 39, 47)),
    },
    "hex6": {
        "trackLength": 54,
        "maxOuterStep": 52,
        "homeLaneLength": 3,
        "homeStep": 56,
        "startIndexByColor": {
            "red": 0,
            "green": 9,
            "yellow": 18,
            "blue": 27,
            "purple": 36,
            "orange": 45,
        },
        "safeIndices": frozenset((0, 5, 9, 14, 18, 23, 27, 32, 36, 41, 45, 50)),
    },
}

COLOR_NAMES = {
    "red": "Red",
    "green": "Green",
    "yellow": "Yellow",
    "blue": "Blue",
    "purple": "Purple",
    "orange": "Orange",
}


def board_mode_for_count(count: int) -> str:
    return "hex6" if int(count) >= 5 else "classic4"


def get_board_cfg(state: dict[str, Any] | None = None, board_mode: str | None = None) -> dict[str, Any]:
    mode = board_mode or (state or {}).get("boardMode") or "classic4"
    return BOARD_CONFIGS.get(mode, BOARD_CONFIGS["classic4"])


def seats_for_count(count: int) -> list[str]:
    n = int(count)
    if n <= 2:
        return ["red", "yellow"]
    if n == 3:
        return ["red", "green", "yellow"]
    if n == 4:
        return ["red", "green", "yellow", "blue"]
    if n == 5:
        return ["red", "green", "yellow", "blue", "purple"]
    return ["red", "green", "yellow", "blue", "purple", "orange"]


def get_track_index(color: str, step: int, board_mode: str = "classic4") -> int | None:
    cfg = get_board_cfg(board_mode=board_mode)
    if step < 0 or step > cfg["maxOuterStep"]:
        return None
    start = cfg["startIndexByColor"].get(color)
    if start is None:
        return None
    return (start + step) % cfg["trackLength"]


def is_safe_track(track_idx: int | None, board_mode: str = "classic4") -> bool:
    cfg = get_board_cfg(board_mode=board_mode)
    return track_idx is not None and track_idx in cfg["safeIndices"]


def normalize_rules(raw: dict[str, Any] | None) -> dict[str, Any]:
    raw = raw if isinstance(raw, dict) else {}
    timer = raw.get("turnTimerSec", 0)
    try:
        timer_int = int(timer)
    except (TypeError, ValueError):
        timer_int = 0
    if timer_int not in ALLOWED_TIMER_SECS:
        timer_int = 0
    return {
        "quickStart": bool(raw.get("quickStart", False)),
        "tripleSixForfeit": raw.get("tripleSixForfeit", True) is not False,
        "turnTimerSec": timer_int,
        "playForRanks": bool(raw.get("playForRanks", False)),
    }


def _assign_colors(players: list[dict[str, Any]], max_players: int = 6) -> tuple[list[dict[str, Any]], str]:
    capped = list(players[:max_players])
    mode = board_mode_for_count(len(capped))
    seat_colors = seats_for_count(max(2, len(capped)))
    out = []
    for idx, p in enumerate(capped):
        color = seat_colors[idx]
        item = dict(p)
        item["color"] = color
        if item.get("isBot") and str(item.get("name", "")).endswith("Bot"):
            item["id"] = f"bot-{color}"
            item["name"] = f"{COLOR_NAMES[color]} Bot"
        out.append(item)
    return out, mode


def create_lobby_state(
    room_id: int,
    match_id: str,
    creator_id: int,
    creator_name: str,
    *,
    peer_id: int | None = None,
    peer_name: str | None = None,
    with_bot: bool = False,
    max_players: int = 6,
    rules: dict[str, Any] | None = None,
    now_ts: int | None = None,
) -> dict[str, Any]:
    now_ts = int(now_ts if now_ts is not None else time.time())
    merged_rules = normalize_rules(rules)
    max_p = 2 if int(max_players) <= 2 else 6
    clean_creator = str(creator_name or "").strip()[:20] or "Player"

    players = [
        {
            "id": str(creator_id),
            "userId": int(creator_id),
            "color": "red",
            "name": clean_creator,
            "isBot": False,
            "tokens": [-1, -1, -1, -1],
            "captures": 0,
            "sixes": 0,
            "finishedRank": None,
        }
    ]
    if with_bot:
        players.append(
            {
                "id": "bot-yellow",
                "userId": None,
                "color": "yellow",
                "name": "Yellow Bot",
                "isBot": True,
                "tokens": [-1, -1, -1, -1],
                "captures": 0,
                "sixes": 0,
                "finishedRank": None,
            }
        )
    elif peer_id is not None:
        players.append(
            {
                "id": str(peer_id),
                "userId": int(peer_id),
                "color": "yellow",
                "name": str(peer_name or "").strip()[:20] or "Friend",
                "isBot": False,
                "tokens": [-1, -1, -1, -1],
                "captures": 0,
                "sixes": 0,
                "finishedRank": None,
            }
        )

    players, mode = _assign_colors(players, max_players=max_p)
    return {
        "version": 1,
        "roomId": str(room_id),
        "matchId": match_id,
        "creatorId": int(creator_id),
        "maxPlayers": max_p,
        "boardMode": mode,
        "phase": "lobby",
        "rules": merged_rules,
        "players": players,
        "currentTurnIndex": 0,
        "dice": None,
        "consecutiveSixes": 0,
        "movableTokenIndices": [],
        "rankings": [],
        "turnSeq": 1,
        "turnStartedAt": now_ts,
        "lastMove": None,
        "lastEvent": {
            "type": "lobby_created",
            "playerId": str(creator_id),
            "text": f"{clean_creator} created a Ludo lobby!",
            "at": now_ts * 1000,
        },
        "history": [],
        "createdAt": now_ts * 1000,
    }


def join_lobby(
    state: dict[str, Any],
    user_id: int,
    user_name: str,
    *,
    now_ts: int | None = None,
) -> tuple[dict[str, Any], str | None]:
    if state.get("phase") != "lobby":
        return state, "Game already started"
    max_p = int(state.get("maxPlayers") or 6)
    players = list(state.get("players") or [])
    if any(not p.get("isBot") and p.get("userId") == int(user_id) for p in players):
        return state, None
    if len(players) >= max_p:
        return state, f"This Ludo lobby is full ({max_p}/{max_p} players)"
    now_ts = int(now_ts if now_ts is not None else time.time())
    clean_name = str(user_name or "").strip()[:20] or "Player"
    players.append(
        {
            "id": str(user_id),
            "userId": int(user_id),
            "color": "blue",
            "name": clean_name,
            "isBot": False,
            "tokens": [-1, -1, -1, -1],
            "captures": 0,
            "sixes": 0,
            "finishedRank": None,
        }
    )
    players, mode = _assign_colors(players, max_players=max_p)
    return (
        {
            **state,
            "boardMode": mode,
            "players": players,
            "lastEvent": {
                "type": "player_joined",
                "playerId": str(user_id),
                "text": f"{clean_name} joined the lobby!",
                "at": now_ts * 1000,
            },
        },
        None,
    )


def toggle_lobby_bot(
    state: dict[str, Any],
    action: str = "add",
    *,
    now_ts: int | None = None,
) -> tuple[dict[str, Any], str | None]:
    if state.get("phase") != "lobby":
        return state, "Game already started"
    max_p = int(state.get("maxPlayers") or 6)
    now_ts = int(now_ts if now_ts is not None else time.time())
    players = list(state.get("players") or [])
    if action == "remove":
        bot_indices = [i for i, p in enumerate(players) if p.get("isBot")]
        if not bot_indices:
            return state, "No bot to remove"
        players.pop(bot_indices[-1])
        players, mode = _assign_colors(players, max_players=max_p)
        return (
            {
                **state,
                "boardMode": mode,
                "players": players,
                "lastEvent": {
                    "type": "bot_removed",
                    "text": "Removed a bot seat.",
                    "at": now_ts * 1000,
                },
            },
            None,
        )
    if len(players) >= max_p:
        return state, f"Lobby is already full ({max_p}/{max_p})"
    players.append(
        {
            "id": f"bot-slot-{len(players)}",
            "userId": None,
            "color": "blue",
            "name": "Bot",
            "isBot": True,
            "tokens": [-1, -1, -1, -1],
            "captures": 0,
            "sixes": 0,
            "finishedRank": None,
        }
    )
    players, mode = _assign_colors(players, max_players=max_p)
    return (
        {
            **state,
            "boardMode": mode,
            "players": players,
            "lastEvent": {
                "type": "bot_added",
                "text": f"{players[-1]['name']} joined the lobby!",
                "at": now_ts * 1000,
            },
        },
        None,
    )


def start_match(
    state: dict[str, Any],
    rules: dict[str, Any] | None = None,
    *,
    now_ts: int | None = None,
) -> tuple[dict[str, Any], str | None]:
    if state.get("phase") != "lobby":
        return state, "Match already started"
    max_p = int(state.get("maxPlayers") or 6)
    players = list(state.get("players") or [])
    if len(players) < 2:
        return state, "Add at least 2 players or a bot to start"
    now_ts = int(now_ts if now_ts is not None else time.time())
    merged_rules = normalize_rules(rules if rules is not None else state.get("rules"))
    players, mode = _assign_colors(players, max_players=max_p)
    start_tokens = [0, -1, -1, -1] if merged_rules["quickStart"] else [-1, -1, -1, -1]
    for p in players:
        p["tokens"] = list(start_tokens)
        p["captures"] = 0
        p["sixes"] = 0
        p["finishedRank"] = None
    event = {
        "type": "game_started",
        "playerId": players[0]["id"],
        "text": f"{players[0]['name']}'s turn — roll the dice!",
        "at": now_ts * 1000,
    }
    return (
        {
            **state,
            "boardMode": mode,
            "phase": "playing",
            "rules": merged_rules,
            "players": players,
            "currentTurnIndex": 0,
            "dice": None,
            "consecutiveSixes": 0,
            "movableTokenIndices": [],
            "rankings": [],
            "turnSeq": 1,
            "turnStartedAt": now_ts,
            "lastMove": None,
            "lastEvent": event,
            "history": [event],
        },
        None,
    )


def get_movable_tokens(player: dict[str, Any], dice_value: int, board_mode: str = "classic4") -> list[int]:
    if not player or not (1 <= int(dice_value) <= 6):
        return []
    home_step = get_board_cfg(board_mode=board_mode)["homeStep"]
    out = []
    for idx, step in enumerate(player["tokens"]):
        if step == home_step:
            continue
        if step == -1:
            if dice_value == 6:
                out.append(idx)
            continue
        if step + dice_value <= home_step:
            out.append(idx)
    return out


def _next_active_turn_index(players: list[dict[str, Any]], from_idx: int) -> int:
    n = len(players)
    for offset in range(1, n + 1):
        idx = (from_idx + offset) % n
        if players[idx].get("finishedRank") is None:
            return idx
    return from_idx


def _find_capturable(
    players: list[dict[str, Any]],
    mover_idx: int,
    target_track: int | None,
    board_mode: str = "classic4",
) -> list[dict[str, Any]]:
    if target_track is None or is_safe_track(target_track, board_mode):
        return []
    max_outer = get_board_cfg(board_mode=board_mode)["maxOuterStep"]
    victims = []
    for p_idx, other in enumerate(players):
        if p_idx == mover_idx:
            continue
        for t_idx, other_step in enumerate(other["tokens"]):
            if other_step < 0 or other_step > max_outer:
                continue
            if get_track_index(other["color"], other_step, board_mode) == target_track:
                victims.append(
                    {
                        "playerIndex": p_idx,
                        "playerId": other["id"],
                        "color": other["color"],
                        "tokenIndex": t_idx,
                        "fromStep": other_step,
                    }
                )
    return victims


def _append_history(history: list[dict[str, Any]], entry: dict[str, Any]) -> list[dict[str, Any]]:
    out = [*history, entry]
    return out[-24:]


def roll_dice(
    state: dict[str, Any],
    *,
    forced_value: int | None = None,
    now_ts: int | None = None,
) -> tuple[dict[str, Any], str, int | None]:
    if state.get("phase") != "playing":
        return state, "ignored", state.get("dice")
    now_ts = int(now_ts if now_ts is not None else time.time())
    mode = state.get("boardMode") or board_mode_for_count(len(state["players"]))
    active_idx = int(state["currentTurnIndex"])
    players = [dict(p, tokens=list(p["tokens"])) for p in state["players"]]
    player = players[active_idx]
    dice = int(forced_value) if isinstance(forced_value, int) and 1 <= forced_value <= 6 else (secrets.randbelow(6) + 1)
    if dice == 6:
        player["sixes"] = int(player.get("sixes", 0)) + 1
    next_sixes = int(state.get("consecutiveSixes", 0)) + 1 if dice == 6 else 0

    if state["rules"]["tripleSixForfeit"] and next_sixes >= 3:
        next_idx = _next_active_turn_index(players, active_idx)
        next_player = players[next_idx]
        event = {
            "type": "triple_six",
            "playerId": player["id"],
            "color": player["color"],
            "dice": dice,
            "text": f"{player['name']} rolled three 6s — turn passed to {next_player['name']}!",
            "at": now_ts * 1000,
        }
        return (
            {
                **state,
                "players": players,
                "phase": "playing",
                "dice": dice,
                "consecutiveSixes": 0,
                "movableTokenIndices": [],
                "currentTurnIndex": next_idx,
                "turnSeq": int(state["turnSeq"]) + 1,
                "turnStartedAt": now_ts,
                "lastMove": None,
                "lastEvent": event,
                "history": _append_history(state.get("history") or [], event),
            },
            "triple_six",
            dice,
        )

    movable = get_movable_tokens(player, dice, mode)
    if not movable:
        next_idx = _next_active_turn_index(players, active_idx)
        next_player = players[next_idx]
        event = {
            "type": "no_moves",
            "playerId": player["id"],
            "color": player["color"],
            "dice": dice,
            "text": f"{player['name']} rolled {dice} — no moves. {next_player['name']}'s turn!",
            "at": now_ts * 1000,
        }
        return (
            {
                **state,
                "players": players,
                "phase": "playing",
                "dice": dice,
                "consecutiveSixes": 0,
                "movableTokenIndices": [],
                "currentTurnIndex": next_idx,
                "turnSeq": int(state["turnSeq"]) + 1,
                "turnStartedAt": now_ts,
                "lastMove": None,
                "lastEvent": event,
                "history": _append_history(state.get("history") or [], event),
            },
            "no_moves",
            dice,
        )

    event = {
        "type": "dice_rolled",
        "playerId": player["id"],
        "color": player["color"],
        "dice": dice,
        "movableTokenIndices": movable,
        "text": (
            "Nice! You rolled a 6 — pick a token (bonus roll!)."
            if dice == 6
            else f"{player['name']} rolled {dice} — tap a glowing token."
        ),
        "at": now_ts * 1000,
    }
    return (
        {
            **state,
            "players": players,
            "phase": "await_move",
            "dice": dice,
            "consecutiveSixes": next_sixes,
            "movableTokenIndices": movable,
            "lastMove": None,
            "lastEvent": event,
        },
        "await_move",
        dice,
    )


def apply_move(
    state: dict[str, Any],
    token_index: int,
    *,
    now_ts: int | None = None,
) -> tuple[dict[str, Any], dict[str, Any] | None]:
    if state.get("phase") != "await_move":
        return state, None
    movable = state.get("movableTokenIndices") or []
    if token_index not in movable:
        return state, None
    mode = state.get("boardMode") or board_mode_for_count(len(state["players"]))
    home_step = get_board_cfg(board_mode=mode)["homeStep"]
    now_ts = int(now_ts if now_ts is not None else time.time())
    active_idx = int(state["currentTurnIndex"])
    dice = int(state["dice"] or 0)
    players = [dict(p, tokens=list(p["tokens"])) for p in state["players"]]
    mover = players[active_idx]
    from_step = int(mover["tokens"][token_index])
    to_step = 0 if from_step == -1 else from_step + dice
    if to_step > home_step:
        return state, None

    path = [0] if from_step < 0 else list(range(from_step + 1, to_step + 1))
    target_track = get_track_index(mover["color"], to_step, mode)
    captures = _find_capturable(players, active_idx, target_track, mode)
    reached_home = to_step == home_step
    landed_on_safe = is_safe_track(target_track, mode)

    mover["tokens"][token_index] = to_step
    if captures:
        mover["captures"] = int(mover.get("captures", 0)) + len(captures)
    for victim in captures:
        players[victim["playerIndex"]]["tokens"][victim["tokenIndex"]] = -1

    rankings = list(state.get("rankings") or [])
    player_finished = False
    match_finished = False
    if all(s == home_step for s in mover["tokens"]) and mover.get("finishedRank") is None:
        player_finished = True
        rankings.append(mover["id"])
        mover["finishedRank"] = len(rankings)
        remaining = [p for p in players if p.get("finishedRank") is None]
        if not state["rules"]["playForRanks"] or len(remaining) <= 1:
            match_finished = True
            if len(remaining) == 1:
                rankings.append(remaining[0]["id"])
                remaining[0]["finishedRank"] = len(rankings)

    extra_turn = not match_finished and not player_finished and (dice == 6 or bool(captures) or reached_home)
    next_idx = active_idx if (match_finished or extra_turn) else _next_active_turn_index(players, active_idx)
    next_player = players[next_idx]

    if match_finished:
        text = f"{mover['name']} wins the game!"
    elif player_finished:
        text = f"{mover['name']} finished #{mover['finishedRank']}!"
    elif captures:
        text = f"{mover['name']} captured {players[captures[0]['playerIndex']]['name']}! Bonus roll!"
    elif reached_home:
        text = f"{mover['name']} reached Home! Bonus roll!"
    elif from_step == -1:
        text = f"{mover['name']} entered the board! Roll again."
    elif extra_turn:
        text = f"{mover['name']} got a bonus roll!"
    else:
        text = f"{next_player['name']}'s turn — roll the dice!"

    move_seq = int(state["turnSeq"]) + 1
    move = {
        "type": "token_moved",
        "moveSeq": move_seq,
        "playerId": mover["id"],
        "color": mover["color"],
        "tokenIndex": int(token_index),
        "dice": dice,
        "fromStep": from_step,
        "toStep": to_step,
        "path": path,
        "targetTrackIndex": target_track,
        "captures": captures,
        "reachedHome": reached_home,
        "landedOnSafe": landed_on_safe,
        "extraTurn": extra_turn,
        "playerFinished": player_finished,
        "matchFinished": match_finished,
        "at": now_ts * 1000,
        "text": text,
    }
    return (
        {
            **state,
            "players": players,
            "phase": "finished" if match_finished else "playing",
            "currentTurnIndex": next_idx,
            "consecutiveSixes": int(state["consecutiveSixes"]) if (extra_turn and dice == 6) else 0,
            "movableTokenIndices": [],
            "rankings": rankings,
            "turnSeq": move_seq,
            "turnStartedAt": now_ts,
            "lastMove": move,
            "lastEvent": move,
            "history": _append_history(state.get("history") or [], move),
        },
        move,
    )


def skip_turn(state: dict[str, Any], *, reason: str = "timeout", now_ts: int | None = None) -> dict[str, Any]:
    if state.get("phase") not in ("playing", "await_move"):
        return state
    now_ts = int(now_ts if now_ts is not None else time.time())
    players = state["players"]
    current = players[int(state["currentTurnIndex"])]
    next_idx = _next_active_turn_index(players, int(state["currentTurnIndex"]))
    next_player = players[next_idx]
    event = {
        "type": "turn_skipped",
        "playerId": current["id"],
        "color": current["color"],
        "reason": reason,
        "text": f"{current['name']}'s time ran out — {next_player['name']}'s turn.",
        "at": now_ts * 1000,
    }
    return {
        **state,
        "phase": "playing",
        "currentTurnIndex": next_idx,
        "consecutiveSixes": 0,
        "movableTokenIndices": [],
        "turnSeq": int(state["turnSeq"]) + 1,
        "turnStartedAt": now_ts,
        "lastMove": None,
        "lastEvent": event,
        "history": _append_history(state.get("history") or [], event),
    }


def choose_bot_move(state: dict[str, Any]) -> int | None:
    if state.get("phase") != "await_move":
        return None
    movable = state.get("movableTokenIndices") or []
    if not movable:
        return None
    if len(movable) == 1:
        return int(movable[0])

    mode = state.get("boardMode") or board_mode_for_count(len(state["players"]))
    cfg = get_board_cfg(board_mode=mode)
    track_len = cfg["trackLength"]
    max_outer = cfg["maxOuterStep"]
    home_step = cfg["homeStep"]

    active_idx = int(state["currentTurnIndex"])
    players = state["players"]
    player = players[active_idx]
    dice = int(state["dice"] or 0)

    def in_danger(track_idx: int | None) -> bool:
        if track_idx is None or is_safe_track(track_idx, mode):
            return False
        for p_idx, opp in enumerate(players):
            if p_idx == active_idx:
                continue
            for s in opp["tokens"]:
                if s < 0 or s > max_outer:
                    continue
                opp_track = get_track_index(opp["color"], s, mode)
                dist = (track_idx - opp_track + track_len) % track_len
                if 1 <= dist <= 6:
                    return True
        return False

    best_token = int(movable[0])
    best_score = -1e9
    for t_idx in movable:
        from_step = int(player["tokens"][t_idx])
        to_step = 0 if from_step == -1 else from_step + dice
        score = to_step * 0.6
        if to_step == home_step:
            score += 120
        if from_step == -1:
            score += 65
        from_track = get_track_index(player["color"], from_step, mode)
        to_track = get_track_index(player["color"], to_step, mode)
        if to_track is not None:
            caps = _find_capturable(players, active_idx, to_track, mode)
            if caps:
                score += 95 + len(caps) * 10
            if is_safe_track(to_track, mode):
                score += 40
            elif in_danger(to_track):
                score -= 24
        if from_track is not None and in_danger(from_track):
            score += 32
        if to_step > max_outer and from_step <= max_outer:
            score += 50
        if score > best_score:
            best_score = score
            best_token = int(t_idx)
    return best_token
