/** Room Ludo uses the same authenticated requests as chat. */
import { apiFetch } from '../../utils/apiFetch'

async function callRoom(roomId, action = '', body = {}, timeoutMs = 15000) {
  const url = `/chat/rooms/${roomId}/ludo${action ? '/' + action : ''}`
  const res = await apiFetch(url, action
    ? { method: 'POST', body: JSON.stringify(body), timeoutMs }
    : { method: 'GET', timeoutMs: 12000 })
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success !== true || !json.data) {
    const err = new Error(json?.message || json?.error || 'Could not confirm the Ludo update. Please refresh.')
    err.status = res.status
    throw err
  }
  // Refresh the live bar even if the dialog was minimized during the request
  // or the realtime connection has dropped.
  if (action && action !== 'reaction') {
    window.dispatchEvent(new CustomEvent('jdlx:ludo-local-change', { detail: { roomId } }))
  }
  return json.data
}

function snapshot(match) {
  return { match_id: match.match_id, expected_version: match.version }
}

export function fetchRoomLudo(roomId) {
  return callRoom(roomId)
}

export function createRoomLudo(roomId, { withBot = false, rules = {}, previous = null } = {}) {
  return callRoom(roomId, 'create', {
    with_bot: Boolean(withBot), rules, ...(previous ? snapshot(previous) : { match_id: null }),
  })
}

export function joinRoomLudo(roomId, match) {
  return callRoom(roomId, 'join', snapshot(match))
}

export function updateRoomLudoBot(roomId, match, action) {
  return callRoom(roomId, 'bot', { ...snapshot(match), action })
}

export function startRoomLudo(roomId, match) {
  return callRoom(roomId, 'start', snapshot(match))
}

export function rollRoomLudoDice(roomId, match) {
  return callRoom(roomId, 'roll', snapshot(match))
}

export function moveRoomLudoToken(roomId, match, tokenIndex) {
  return callRoom(roomId, 'move', { ...snapshot(match), token_index: tokenIndex })
}

export function stepRoomLudoBot(roomId, match) {
  return callRoom(roomId, 'bot-step', snapshot(match))
}

export function skipRoomLudoTurn(roomId, match) {
  return callRoom(roomId, 'skip', snapshot(match))
}

export function sendRoomLudoReaction(roomId, emoji) {
  return callRoom(roomId, 'reaction', { emoji }, 10000)
}

export function endRoomLudo(roomId, match) {
  return callRoom(roomId, 'end', { match_id: match.match_id }, 12000)
}
