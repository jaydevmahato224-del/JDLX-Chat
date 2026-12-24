import { buildAccountPrefKey } from '../utils/accountPrefsStorage'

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
