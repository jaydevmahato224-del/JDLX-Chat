/**
 * REST client wrappers for server-authoritative on-chat Ludo matches.
 * Uses the app's existing `apiFetch` (auth, cookie refresh, timeout handling).
 */

import { apiFetch } from '../../utils/apiFetch'

async function callJson(path, options = {}) {
  const res = await apiFetch(path, options)
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success === false) {
    const err = new Error(json?.message || json?.error || `Request failed (${res.status})`)
    err.status = res.status
    throw err
  }
  return json?.data ?? json
}

export function fetchRoomLudo(roomId) {
  return callJson(`/chat/rooms/${roomId}/ludo`, { method: 'GET', timeoutMs: 12000 })
}

export function createRoomLudo(roomId, { withBot = false, rules = {} } = {}) {
  return callJson(`/chat/rooms/${roomId}/ludo/create`, {
    method: 'POST',
    body: JSON.stringify({ with_bot: Boolean(withBot), rules }),
    timeoutMs: 15000,
  })
}

export function joinRoomLudo(roomId) {
  return callJson(`/chat/rooms/${roomId}/ludo/join`, {
    method: 'POST',
    body: JSON.stringify({}),
    timeoutMs: 15000,
  })
}

export function updateRoomLudoBot(roomId, action = 'add') {
  return callJson(`/chat/rooms/${roomId}/ludo/bot`, {
    method: 'POST',
    body: JSON.stringify({ action }),
    timeoutMs: 15000,
  })
}

export function startRoomLudo(roomId, rules = null) {
  return callJson(`/chat/rooms/${roomId}/ludo/start`, {
    method: 'POST',
    body: JSON.stringify(rules ? { rules } : {}),
    timeoutMs: 15000,
  })
}

export function rollRoomLudoDice(roomId, matchId) {
  return callJson(`/chat/rooms/${roomId}/ludo/roll`, {
    method: 'POST',
    body: JSON.stringify({ match_id: matchId }),
    timeoutMs: 15000,
  })
}

export function moveRoomLudoToken(roomId, matchId, tokenIndex) {
  return callJson(`/chat/rooms/${roomId}/ludo/move`, {
    method: 'POST',
    body: JSON.stringify({ match_id: matchId, token_index: tokenIndex }),
    timeoutMs: 15000,
  })
}

export function stepRoomLudoBot(roomId, expectedVersion) {
  return callJson(`/chat/rooms/${roomId}/ludo/bot-step`, {
    method: 'POST',
    body: JSON.stringify({ expected_version: expectedVersion }),
    timeoutMs: 15000,
  })
}

export function skipRoomLudoTurn(roomId) {
  return callJson(`/chat/rooms/${roomId}/ludo/skip`, {
    method: 'POST',
    body: JSON.stringify({}),
    timeoutMs: 15000,
  })
}

export function sendRoomLudoReaction(roomId, emoji) {
  return callJson(`/chat/rooms/${roomId}/ludo/reaction`, {
    method: 'POST',
    body: JSON.stringify({ emoji }),
    timeoutMs: 10000,
  })
}

export function endRoomLudo(roomId) {
  return callJson(`/chat/rooms/${roomId}/ludo/end`, {
    method: 'POST',
    body: JSON.stringify({}),
    timeoutMs: 12000,
  })
}
