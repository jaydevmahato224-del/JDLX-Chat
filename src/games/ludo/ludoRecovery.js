import { HOME_STEP, TOKENS_PER_PLAYER, boardModeForCount, getSeatsForCount } from './ludoBoard.js'
import { getMovableTokens, restoreGameState, serializeGameState } from './ludoEngine.js'

// Only offline practice is restored from disk. Multiplayer always comes from the server.
export function practiceKey(userId, roomId) {
  return userId && roomId ? `jdlx:ludo:practice:v1:${userId}:${roomId}` : null
}

export function readPractice(key, storage) {
  if (!key) return null
  try {
    const state = restoreGameState((storage ?? globalThis.localStorage).getItem(key))
    if (!state || !['playing', 'await_move'].includes(state.phase)) return null
    const { players, currentTurnIndex, rules, boardMode, dice } = state
    if (players.length > 6 || boardMode !== boardModeForCount(players.length)
      || !Number.isInteger(currentTurnIndex) || !players[currentTurnIndex]
      || !Number.isInteger(state.turnSeq) || !Number.isInteger(state.consecutiveSixes)
      || !Array.isArray(state.history) || !Array.isArray(state.rankings)
      || ![0, 15, 25].includes(rules?.turnTimerSec)
      || (dice !== null && (!Number.isInteger(dice) || dice < 1 || dice > 6))) return null
    const colors = getSeatsForCount(players.length)
    if (!players.every((p, i) => p.color === colors[i] && typeof p.name === 'string'
      && typeof p.id === 'string' && typeof p.isBot === 'boolean'
      && Array.isArray(p.tokens) && p.tokens.length === TOKENS_PER_PLAYER
      && p.tokens.every(step => Number.isInteger(step) && step >= -1 && step <= HOME_STEP))) return null
    const movable = state.phase === 'await_move' && dice
      ? getMovableTokens(players[currentTurnIndex], dice, boardMode) : []
    if (state.phase === 'await_move' && !movable.length) return null
    return { ...state, movableTokenIndices: movable }
  } catch {
    return null
  }
}

export function savePractice(key, state, storage) {
  if (!key) return false
  try {
    const target = storage ?? globalThis.localStorage
    if (state.phase === 'finished') target.removeItem(key)
    else target.setItem(key, serializeGameState(state))
    return true
  } catch {
    // Blocked or full browser storage must not interrupt a turn.
    return false
  }
}
