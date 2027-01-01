/**
 * Transport-agnostic room adapter for Ludo.
 *
 * Today `LocalLudoTransport` executes actions locally for standalone testing
 * at `/ludo`. When integrating into JDLX Chat rooms later, swap in a
 * `ChatRoomLudoTransport` implementing the exact same 4-method contract
 * (`subscribe`, `sendAction`, `sendReaction`, `destroy`) backed by the
 * chat WebSocket / REST room endpoint — zero UI changes needed.
 */

import {
  applyDiceRoll,
  applyTokenMove,
  createGameState,
  skipCurrentTurn,
} from './ludoEngine.js'

export const LUDO_PROTOCOL_EVENTS = Object.freeze({
  ROLL_DICE: 'ludo:roll_dice',
  MOVE_TOKEN: 'ludo:move_token',
  SKIP_TURN: 'ludo:skip_turn',
  NEW_GAME: 'ludo:new_game',
  REACTION: 'ludo:reaction',
  SNAPSHOT: 'ludo:snapshot',
})

export function createLocalLudoTransport(initialConfig = {}) {
  let state = createGameState(initialConfig)
  const listeners = new Set()

  const emit = (payload) => {
    listeners.forEach((fn) => {
      try {
        fn(payload)
      } catch {
        /* isolate subscriber errors */
      }
    })
  }

  return {
    mode: 'local',
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    sendAction(type, payload = {}) {
      if (type === LUDO_PROTOCOL_EVENTS.NEW_GAME) {
        state = createGameState(payload)
        emit({ type: LUDO_PROTOCOL_EVENTS.SNAPSHOT, state })
        return { ok: true, state }
      }
      if (type === LUDO_PROTOCOL_EVENTS.ROLL_DICE) {
        const res = applyDiceRoll(state, payload.forcedValue ?? null)
        state = res.state
        emit({ type: LUDO_PROTOCOL_EVENTS.ROLL_DICE, state, outcome: res.outcome, dice: res.dice })
        return { ok: res.outcome !== 'ignored', ...res }
      }
      if (type === LUDO_PROTOCOL_EVENTS.MOVE_TOKEN) {
        const res = applyTokenMove(state, payload.tokenIndex)
        if (!res.move) return { ok: false, state, move: null }
        state = res.state
        emit({ type: LUDO_PROTOCOL_EVENTS.MOVE_TOKEN, state, move: res.move })
        return { ok: true, ...res }
      }
      if (type === LUDO_PROTOCOL_EVENTS.SKIP_TURN) {
        state = skipCurrentTurn(state, { reason: payload.reason || 'timeout' })
        emit({ type: LUDO_PROTOCOL_EVENTS.SKIP_TURN, state })
        return { ok: true, state }
      }
      return { ok: false, state }
    },
    sendReaction({ playerId, color, emoji }) {
      emit({
        type: LUDO_PROTOCOL_EVENTS.REACTION,
        reaction: {
          id: `${Date.now()}-${Math.floor(Math.random() * 1e6)}`,
          playerId,
          color,
          emoji,
          at: Date.now(),
        },
      })
    },
    destroy() {
      listeners.clear()
    },
  }
}
