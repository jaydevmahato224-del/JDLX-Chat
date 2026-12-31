import { ACCOUNT_SCOPED_PREF_BASES, buildAccountPrefKey } from './accountPrefsStorage.js'
import { readDefaultHomePref, resolveDefaultHomeRoute, subscribeDefaultHomePref } from '../vibe/vibeNavHelpers.js'

const TAP_CHANGED = 'jdlx:notification-tap-changed'

function tapKey(userId) {
  return String(userId ?? '').trim() ? buildAccountPrefKey(ACCOUNT_SCOPED_PREF_BASES.notificationTap, userId) : ''
}

// Keep the previous launch behavior until the account makes an explicit choice.
// Once set, changing the launch page does not override the tap preference.
export function readNotificationTap(userId, storage) {
  const key = tapKey(userId)
  if (!key) return 'home'
  try {
    const store = storage ?? globalThis.localStorage
    if (!store) return 'home'
    const saved = store.getItem(key)
    if (saved === 'direct') return 'direct'
    if (saved != null) return 'home'
    return readDefaultHomePref(userId, store) === 'vibe' ? 'home' : 'direct'
  } catch {
    return 'home'
  }
}

export function writeNotificationTap(userId, value, storage) {
  const key = tapKey(userId)
  if (!key || !['direct', 'home'].includes(value)) return false
  try {
    (storage ?? globalThis.localStorage).setItem(key, value)
  } catch {
    return false
  }
  if (typeof window !== 'undefined' && window.dispatchEvent && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(TAP_CHANGED, { detail: key }))
  }
  return true
}

export function subscribeNotificationTap(userId, notify, target = window) {
  const key = tapKey(userId)
  if (!key || !target?.addEventListener) return () => {}
  const local = event => { if (event.detail === key) notify() }
  const remote = event => { if (event.key == null || event.key === key) notify() }
  const stop = subscribeDefaultHomePref(userId, notify, target)
  target.addEventListener(TAP_CHANGED, local)
  target.addEventListener('storage', remote)
  return () => {
    stop()
    target.removeEventListener(TAP_CHANGED, local)
    target.removeEventListener('storage', remote)
  }
}

export function notificationDataUrl(data) {
  const url = typeof data?.url === 'string' ? data.url.trim() : ''
  if (url && url !== '/chat') return url
  const params = new URLSearchParams()
  if (data?.room_id != null) params.set('room', data.room_id)
  if (data?.open) params.set('open', data.open)
  if (data?.type === 'incoming_call' && data.call_id) params.set('incoming_call', data.call_id)
  if (data?.group_call_id) params.set('group_call', '1')
  const query = params.toString()
  return query ? '/chat?' + query : '/chat'
}

// Accept native actions only from the app URL listener. A web push must
// never turn a custom scheme or a foreign URL into a call action.
export function parseNotificationTap(raw, origin, source = 'push') {
  if (typeof raw !== 'string' || !raw.trim()) return null
  try {
    const url = new URL(raw, origin)
    if (source === 'native') {
      if (url.protocol !== 'jdlxchat:' || !/^\/[^/]+$/.test(url.pathname)) return null
      const id = decodeURIComponent(url.pathname.slice(1)).trim()
      if (!id || id.includes('/')) return null
      if (url.hostname === 'call') {
        const action = url.searchParams.get('action')
        const kind = url.searchParams.get('kind')
        const call = { callId: id, action: ['decline', 'answer'].includes(action) ? action : 'ring' }
        if (kind === 'group' || kind === 'direct') call.callKind = kind
        return call
      }
      if (!['room', 'reconnect', 'capsule'].includes(url.hostname)) return null
      return { roomId: id, reconnect: url.hostname === 'reconnect', capsule: url.hostname === 'capsule' }
    }
    if (url.origin !== origin || !['https:', 'http:'].includes(url.protocol)) return null
    const params = url.searchParams
    const roomId = params.get('room')?.trim()
    const open = params.get('open')
    const callId = params.get('incoming_call')?.trim()
    if (source === 'launch' && !['/chat', '/vibe', '/'].includes(url.pathname)) return null
    if (callId) return { callId, action: 'ring', roomId, ...(params.get('group_call') === '1' ? { callKind: 'group' } : {}) }
    if (['team', 'requests', 'suggestions'].includes(open)) return { open }
    if (roomId) return { roomId, reconnect: params.get('reconnect') === '1', capsule: params.has('capsule') }
    if (open === 'mood') return { open }
    if (source === 'push' || open === 'notifications') return { open: 'notifications' }
  } catch { /* Ignore malformed notification targets. */ }
  return null
}

export function resolveNotificationTap(target, userId, storage) {
  if (!target || !userId) return null
  if (readNotificationTap(userId, storage) === 'direct') return target
  const home = resolveDefaultHomeRoute(userId, storage)
  // Show the incoming call above the chosen home without opening the caller's
  // room. Explicit Answer and Decline buttons only perform their call action.
  if (target.callId) {
    const call = { callId: target.callId, action: target.action }
    if (target.callKind) call.callKind = target.callKind
    return target.action === 'ring' ? { ...call, home } : call
  }
  return { home }
}
