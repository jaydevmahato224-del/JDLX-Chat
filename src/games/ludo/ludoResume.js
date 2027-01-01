// Keep just a pointer to the last joined game. Never restore multiplayer
// positions, names or turn permissions from the browser.
function key(userId) {
  return `jdlx:ludo:recent:v1:${userId}`
}

export function recentGame(userId, storage) {
  if (!userId) return null
  try {
    const saved = JSON.parse((storage ?? globalThis.localStorage).getItem(key(userId)))
    return saved?.roomId && saved?.matchId ? saved : null
  } catch {
    return null
  }
}

export function canResume(userId, match) {
  return Boolean(userId && match?.match_id && ['playing', 'await_move', 'lobby'].includes(match.state?.phase)
    && match.state.players?.some(p => !p.isBot && String(p.userId) === String(userId)))
}

export function rememberGame(userId, roomId, match, storage) {
  if (!userId || !roomId) return
  try {
    const target = storage ?? globalThis.localStorage
    if (canResume(userId, match)) {
      target.setItem(key(userId), JSON.stringify({ roomId, matchId: match.match_id }))
    } else if (String(recentGame(userId, target)?.roomId) === String(roomId)) {
      target.removeItem(key(userId))
    }
  } catch {
    // The room's live bar still works with storage disabled.
  }
}
