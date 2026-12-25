import { buildAccountPrefKey } from '../utils/accountPrefsStorage'
import { parseUtcDate } from '../utils/chatUiHelpers'
import { musicReference } from './socialCore'

export function recentTogetherInvite(messages, roomId, uid, now = Date.now()) {
  if (!roomId || !uid || !messages?.length) return null
  // Only a recent, decrypted, incoming message can suggest a preview.
  // The server still verifies the room and both participants before display.
  for (let i = messages.length - 1; i >= Math.max(0, messages.length - 100); i--) {
    const m = messages[i]
    if (!m?.user_id || String(m.user_id) === String(uid) || String(m.room_id) !== String(roomId) ||
        m.message_type !== 'text' || m.media_url || m._unencryptedWarning || m.is_deleted || m.deleted_at) continue
    const ref = musicReference(m.message)
    if (ref?.kind !== 'together') continue
    const sent = parseUtcDate(m.created_at)?.getTime()
    if (!sent || sent + 120000 <= now) return null
    return { sid: ref.id, until: Math.min(sent, now) + 120000 }
  }
  return null
}

let device
export function pairContext(id) {
  if (!device) {
    const bytes = crypto.getRandomValues(new Uint8Array(16))
    device = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('')
  }
  return { mode: 'together', room_id: Number(id), device }
}

const preferences = new Map()
export function entryPlayback(uid, id, enabled) {
  const key = buildAccountPrefKey('vibe_together_entry_' + id, uid)
  if (enabled !== undefined) {
    preferences.set(key, enabled)
    try { localStorage.setItem(key, String(enabled)) } catch { /* memory fallback */ }
    return enabled
  }
  if (preferences.has(key)) return preferences.get(key)
  try { return localStorage.getItem(key) !== 'false' } catch { return true }
}
