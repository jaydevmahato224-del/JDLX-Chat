/**
 * Pure, deterministic Ludo state machine (2-4 classic square & 5-6 hex boards).
 * 1:1 mirror of `backend/ludo_engine.py`. JSON-serializable state.
 */

import {
  HOME_STEP,
  PLAYER_COLORS,
  TOKENS_PER_PLAYER,
  boardModeForCount,
  getBoardMetrics,
  getSeatsForCount,
  getTrackIndexForStep,
  isSafeTrackIndex,
} from './ludoBoard.js'

export const DEFAULT_LUDO_RULES = Object.freeze({
  quickStart: false,
  tripleSixForfeit: true,
  turnTimerSec: 0,
  playForRanks: false,
})

export const QUICK_REACTIONS = Object.freeze(['👏', '😂', '🔥', '😮', '😅', '🎲'])

function normalizePlayers(playersInput = [], playerCount = 4) {
  const validCount = Math.max(2, Math.min(6, Number(playerCount) || 4))
  const defaultSeats = getSeatsForCount(validCount)

  if (Array.isArray(playersInput) && playersInput.length >= 2) {
    return playersInput.slice(0, 6).map((p, idx) => {
      const color = PLAYER_COLORS[p.color] ? p.color : defaultSeats[idx % defaultSeats.length]
      return {
        id: String(p.id || `seat-${color}`),
        color,
        name: String(p.name || PLAYER_COLORS[color].name).trim().slice(0, 20) || PLAYER_COLORS[color].name,
        isBot: Boolean(p.isBot),
        tokens: Array.isArray(p.tokens) && p.tokens.length === TOKENS_PER_PLAYER
          ? p.tokens.map((s) => Number(s))
          : Array(TOKENS_PER_PLAYER).fill(-1),
        captures: Number(p.captures) || 0,
        sixes: Number(p.sixes) || 0,
        finishedRank: p.finishedRank ?? null,
      }
    })
  }

  return defaultSeats.map((color, idx) => ({
    id: `seat-${color}`,
    color,
    name: idx === 0 ? 'You' : `${PLAYER_COLORS[color].name} Bot`,
    isBot: idx !== 0,
    tokens: Array(TOKENS_PER_PLAYER).fill(-1),
    captures: 0,
    sixes: 0,
    finishedRank: null,
  }))
}

export function createGameState({
  roomId = 'local-ludo',
  players = [],
  playerCount = 4,
  rules = {},
  createdAt = Date.now(),
} = {}) {
  const mergedRules = {
    quickStart: Boolean(rules.quickStart),
    tripleSixForfeit: rules.tripleSixForfeit !== false,
    turnTimerSec: Number(rules.turnTimerSec) > 0 ? Number(rules.turnTimerSec) : 0,
    playForRanks: Boolean(rules.playForRanks),
  }

  const seats = normalizePlayers(players, playerCount).map((p) => ({
    ...p,
    tokens: mergedRules.quickStart ? [0, -1, -1, -1] : [-1, -1, -1, -1],
    captures: 0,
    sixes: 0,
    finishedRank: null,
  }))
  const boardMode = boardModeForCount(seats.length)

  return {
    version: 1,
    roomId: String(roomId || 'local-ludo'),
    boardMode,
    maxPlayers: 6,
    phase: 'playing',
    rules: mergedRules,
    players: seats,
    currentTurnIndex: 0,
    dice: null,
    consecutiveSixes: 0,
    movableTokenIndices: [],
    rankings: [],
    turnSeq: 1,
    lastEvent: {
      type: 'game_started',
      playerId: seats[0].id,
      text: `${seats[0].name}'s turn — roll the dice!`,
      at: createdAt,
    },
    history: [],
    createdAt,
  }
}

export function getActivePlayer(state) {
  if (!state || !Array.isArray(state.players)) return null
  return state.players[state.currentTurnIndex] || null
}

export function getMovableTokens(player, diceValue, boardMode = 'classic4') {
  if (!player || !Number.isInteger(diceValue) || diceValue < 1 || diceValue > 6) return []
  const homeStep = getBoardMetrics(boardMode).homeStep
  const movable = []
  for (let i = 0; i < player.tokens.length; i += 1) {
    const step = player.tokens[i]
    if (step === homeStep) continue
    if (step === -1) {
      if (diceValue === 6) movable.push(i)
      continue
    }
    if (step + diceValue <= homeStep) {
      movable.push(i)
    }
  }
  return movable
}

function nextActiveTurnIndex(players, fromIndex) {
  const n = players.length
  for (let offset = 1; offset <= n; offset += 1) {
    const idx = (fromIndex + offset) % n
    if (players[idx].finishedRank == null) return idx
  }
  return fromIndex
}

function appendHistory(history, entry) {
  const next = [...(history || []), entry]
  return next.length > 24 ? next.slice(next.length - 24) : next
}

function findCapturableOpponents(players, moverIndex, targetTrackIndex, boardMode = 'classic4') {
  if (targetTrackIndex == null || isSafeTrackIndex(targetTrackIndex, boardMode)) return []
  const maxOuter = getBoardMetrics(boardMode).maxOuterStep
  const victims = []
  for (let pIdx = 0; pIdx < players.length; pIdx += 1) {
    if (pIdx === moverIndex) continue
    const other = players[pIdx]
    for (let tIdx = 0; tIdx < other.tokens.length; tIdx += 1) {
      const otherStep = other.tokens[tIdx]
      if (otherStep < 0 || otherStep > maxOuter) continue
      const otherTrack = getTrackIndexForStep(other.color, otherStep, boardMode)
      if (otherTrack === targetTrackIndex) {
        victims.push({
          playerIndex: pIdx,
          playerId: other.id,
          color: other.color,
          tokenIndex: tIdx,
          fromStep: otherStep,
        })
      }
    }
  }
  return victims
}

export function rollDieValue(rand = Math.random) {
  return Math.min(6, Math.max(1, Math.floor(rand() * 6) + 1))
}

export function applyDiceRoll(state, forcedValue = null, { rand = Math.random, now = Date.now() } = {}) {
  if (!state || state.phase !== 'playing') {
    return { state, outcome: 'ignored', dice: state?.dice ?? null }
  }
  const boardMode = state.boardMode || boardModeForCount(state.players.length)
  const activeIdx = state.currentTurnIndex
  const player = state.players[activeIdx]
  if (!player) return { state, outcome: 'ignored', dice: null }

  const dice = Number.isInteger(forcedValue) && forcedValue >= 1 && forcedValue <= 6
    ? forcedValue
    : rollDieValue(rand)

  const players = state.players.map((p, idx) =>
    idx === activeIdx && dice === 6 ? { ...p, sixes: p.sixes + 1 } : p
  )
  const nextConsecutiveSixes = dice === 6 ? state.consecutiveSixes + 1 : 0

  if (state.rules.tripleSixForfeit && nextConsecutiveSixes >= 3) {
    const nextIdx = nextActiveTurnIndex(players, activeIdx)
    const nextPlayer = players[nextIdx]
    const event = {
      type: 'triple_six',
      playerId: player.id,
      color: player.color,
      dice,
      text: `${player.name} rolled three 6s — turn passed to ${nextPlayer.name}!`,
      at: now,
    }
    return {
      outcome: 'triple_six',
      dice,
      state: {
        ...state,
        players,
        phase: 'playing',
        dice,
        consecutiveSixes: 0,
        movableTokenIndices: [],
        currentTurnIndex: nextIdx,
        turnSeq: state.turnSeq + 1,
        lastEvent: event,
        history: appendHistory(state.history, event),
      },
    }
  }

  const movable = getMovableTokens(players[activeIdx], dice, boardMode)
  if (movable.length === 0) {
    const nextIdx = nextActiveTurnIndex(players, activeIdx)
    const nextPlayer = players[nextIdx]
    const event = {
      type: 'no_moves',
      playerId: player.id,
      color: player.color,
      dice,
      text: `${player.name} rolled ${dice} — no moves. ${nextPlayer.name}'s turn!`,
      at: now,
    }
    return {
      outcome: 'no_moves',
      dice,
      state: {
        ...state,
        players,
        phase: 'playing',
        dice,
        consecutiveSixes: 0,
        movableTokenIndices: [],
        currentTurnIndex: nextIdx,
        turnSeq: state.turnSeq + 1,
        lastEvent: event,
        history: appendHistory(state.history, event),
      },
    }
  }

  const event = {
    type: 'dice_rolled',
    playerId: player.id,
    color: player.color,
    dice,
    movableTokenIndices: movable,
    text: dice === 6
      ? 'Nice! You rolled a 6 — pick a token (bonus roll!).'
      : `${player.name} rolled ${dice} — tap a glowing token.`,
    at: now,
  }

  return {
    outcome: 'await_move',
    dice,
    movableTokenIndices: movable,
    state: {
      ...state,
      players,
      phase: 'await_move',
      dice,
      consecutiveSixes: nextConsecutiveSixes,
      movableTokenIndices: movable,
      lastEvent: event,
    },
  }
}

export function buildStepPath(fromStep, toStep) {
  if (fromStep < 0 && toStep === 0) return [0]
  if (toStep <= fromStep) return []
  const path = []
  for (let s = fromStep + 1; s <= toStep; s += 1) {
    path.push(s)
  }
  return path
}

export function applyTokenMove(state, tokenIndex, { now = Date.now() } = {}) {
  if (!state || state.phase !== 'await_move') return { state, move: null }
  if (!state.movableTokenIndices.includes(tokenIndex)) return { state, move: null }

  const boardMode = state.boardMode || boardModeForCount(state.players.length)
  const homeStep = getBoardMetrics(boardMode).homeStep
  const activeIdx = state.currentTurnIndex
  const current = state.players[activeIdx]
  const dice = state.dice
  if (!current || !dice) return { state, move: null }

  const fromStep = current.tokens[tokenIndex]
  const toStep = fromStep === -1 ? 0 : fromStep + dice
  if (toStep > homeStep) return { state, move: null }

  const path = buildStepPath(fromStep, toStep)
  const targetTrackIndex = getTrackIndexForStep(current.color, toStep, boardMode)
  const captures = findCapturableOpponents(state.players, activeIdx, targetTrackIndex, boardMode)
  const reachedHome = toStep === homeStep
  const landedOnSafe = targetTrackIndex != null && isSafeTrackIndex(targetTrackIndex, boardMode)

  const nextPlayers = state.players.map((p, idx) => {
    const copy = { ...p, tokens: [...p.tokens] }
    if (idx === activeIdx) {
      copy.tokens[tokenIndex] = toStep
      if (captures.length > 0) copy.captures += captures.length
    }
    return copy
  })

  for (const v of captures) {
    nextPlayers[v.playerIndex].tokens[v.tokenIndex] = -1
  }

  let rankings = [...state.rankings]
  let playerFinished = false
  let matchFinished = false

  const mover = nextPlayers[activeIdx]
  if (mover.tokens.every((s) => s === HOME_STEP) && mover.finishedRank == null) {
    playerFinished = true
    rankings = [...rankings, mover.id]
    mover.finishedRank = rankings.length
    const remaining = nextPlayers.filter((p) => p.finishedRank == null)
    if (!state.rules.playForRanks || remaining.length <= 1) {
      matchFinished = true
      if (remaining.length === 1) {
        rankings = [...rankings, remaining[0].id]
        remaining[0].finishedRank = rankings.length
      }
    }
  }

  const extraTurn = !matchFinished && !playerFinished && (dice === 6 || captures.length > 0 || reachedHome)
  const nextTurnIndex = matchFinished
    ? activeIdx
    : extraTurn
      ? activeIdx
      : nextActiveTurnIndex(nextPlayers, activeIdx)

  const nextPlayer = nextPlayers[nextTurnIndex]
  let text = `${mover.name} moved ${dice} steps.`
  if (matchFinished) {
    text = `${mover.name} wins the game!`
  } else if (playerFinished) {
    text = `${mover.name} finished #${mover.finishedRank}!`
  } else if (captures.length > 0) {
    text = `${mover.name} captured ${nextPlayers[captures[0].playerIndex].name}! Bonus roll!`
  } else if (reachedHome) {
    text = `${mover.name} reached Home! Bonus roll!`
  } else if (fromStep === -1) {
    text = `${mover.name} entered the board! Roll again.`
  } else if (extraTurn) {
    text = `${mover.name} got a bonus roll!`
  } else {
    text = `${nextPlayer.name}'s turn — roll the dice!`
  }

  const move = {
    type: 'token_moved',
    playerId: mover.id,
    color: mover.color,
    tokenIndex,
    dice,
    fromStep,
    toStep,
    path,
    targetTrackIndex,
    captures,
    reachedHome,
    landedOnSafe,
    extraTurn,
    playerFinished,
    matchFinished,
    at: now,
    text,
  }

  return {
    move,
    state: {
      ...state,
      players: nextPlayers,
      phase: matchFinished ? 'finished' : 'playing',
      currentTurnIndex: nextTurnIndex,
      consecutiveSixes: extraTurn && dice === 6 ? state.consecutiveSixes : 0,
      movableTokenIndices: [],
      rankings,
      turnSeq: state.turnSeq + 1,
      lastEvent: move,
      history: appendHistory(state.history, move),
    },
  }
}

export function skipCurrentTurn(state, { now = Date.now(), reason = 'timeout' } = {}) {
  if (!state || state.phase === 'finished') return state
  const current = state.players[state.currentTurnIndex]
  const nextIdx = nextActiveTurnIndex(state.players, state.currentTurnIndex)
  const nextPlayer = state.players[nextIdx]
  const event = {
    type: 'turn_skipped',
    playerId: current.id,
    color: current.color,
    reason,
    text: `${current.name}'s time ran out — ${nextPlayer.name}'s turn.`,
    at: now,
  }
  return {
    ...state,
    phase: 'playing',
    currentTurnIndex: nextIdx,
    consecutiveSixes: 0,
    movableTokenIndices: [],
    turnSeq: state.turnSeq + 1,
    lastEvent: event,
    history: appendHistory(state.history, event),
  }
}

export function chooseBotMove(state) {
  if (!state || state.phase !== 'await_move') return null
  const boardMode = state.boardMode || boardModeForCount(state.players.length)
  const m = getBoardMetrics(boardMode)
  const activeIdx = state.currentTurnIndex
  const player = state.players[activeIdx]
  const dice = state.dice
  const movable = state.movableTokenIndices
  if (!player || !movable.length) return null
  if (movable.length === 1) return movable[0]

  const isInDanger = (trackIdx) => {
    if (trackIdx == null || isSafeTrackIndex(trackIdx, boardMode)) return false
    for (let pIdx = 0; pIdx < state.players.length; pIdx += 1) {
      if (pIdx === activeIdx) continue
      const opp = state.players[pIdx]
      for (const s of opp.tokens) {
        if (s < 0 || s > m.maxOuterStep) continue
        const oppTrack = getTrackIndexForStep(opp.color, s, boardMode)
        const dist = (trackIdx - oppTrack + m.trackLength) % m.trackLength
        if (dist >= 1 && dist <= 6) return true
      }
    }
    return false
  }

  let bestToken = movable[0]
  let bestScore = -Infinity

  for (const tIdx of movable) {
    const from = player.tokens[tIdx]
    const to = from === -1 ? 0 : from + dice
    let score = to * 0.6

    if (to === m.homeStep) score += 120
    if (from === -1) score += 65

    const fromTrack = getTrackIndexForStep(player.color, from, boardMode)
    const toTrack = getTrackIndexForStep(player.color, to, boardMode)

    if (toTrack != null) {
      const caps = findCapturableOpponents(state.players, activeIdx, toTrack, boardMode)
      if (caps.length > 0) score += 95 + caps.length * 10
      if (isSafeTrackIndex(toTrack, boardMode)) score += 40
      else if (isInDanger(toTrack)) score -= 24
    }

    if (fromTrack != null && isInDanger(fromTrack)) {
      score += 32
    }

    if (to > m.maxOuterStep && from <= m.maxOuterStep) {
      score += 50
    }

    if (score > bestScore) {
      bestScore = score
      bestToken = tIdx
    }
  }

  return bestToken
}

export function serializeGameState(state) {
  return JSON.stringify(state)
}

export function restoreGameState(raw) {
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.players) || parsed.players.length < 2) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}
