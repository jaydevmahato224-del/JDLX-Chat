/**
 * Per-chat lock — device-local lock for individual conversations, using
 * the SAME credential as App Lock (the salted app PIN in utils/appLock,
 * optionally with biometric unlock). Locked rooms live in a per-user
 * localStorage list on this device only; "unlocked in this session" is
 * memory-only and is wiped when the app lock engages, on logout, and on
 * cold start.
 *
 * This is a device-privacy gate, not encryption: chat ciphertext at rest
 * is already E2EE in the local history store. The lock keeps a specific
 * conversation out of casual browsing and out of notification previews
 * (foreground toasts and service-worker pushes render generic text for
 * locked rooms; the locked id set is mirrored into the SW meta store).
 */
import { useSyncExternalStore } from 'react'
import { onAppLockChange } from './appLock.js'
import { patchSwNotificationMeta } from './swNotificationMeta.js'

const LOCKED_KEY_PREFIX = 'jdlx_chat_locks_'

function storageGet(key) {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key, value) {
  if (typeof window === 'undefined') return
  try {
    if (value == null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, String(value))
  } catch {}
}

const sessionUnlocked = new Set()
let listeners = []
let version = 0
let cachedParse = { key: '', value: new Set() }

function notifyChatLocksChanged() {
  version += 1
  listeners.forEach((cb) => {
    try { cb() } catch { /* ignore */ }
  })
}

export function subscribeChatLocks(cb) {
  listeners.push(cb)
  return () => {
    listeners = listeners.filter((l) => l !== cb)
  }
}

export function getChatLocksVersion() {
  return version
}

function locksKey(userId) {
  return `${LOCKED_KEY_PREFIX}${userId}`
}

export function getLockedRoomIds(userId) {
  if (userId == null || userId === '') return new Set()
  const cacheKey = `${locksKey(userId)}:${version}`
  if (cachedParse.key === cacheKey) return cachedParse.value
  let parsed = new Set()
  try {
    const raw = JSON.parse(storageGet(locksKey(userId)) || '[]')
    if (Array.isArray(raw)) parsed = new Set(raw.map(String))
  } catch {
    parsed = new Set()
  }
  cachedParse = { key: cacheKey, value: parsed }
  return parsed
}

export function isChatLocked(userId, roomId) {
  if (userId == null || roomId == null) return false
  return getLockedRoomIds(userId).has(String(roomId))
}

export function isChatUnlockedInSession(roomId) {
  return roomId != null && sessionUnlocked.has(String(roomId))
}

export function unlockChatInSession(roomId) {
  if (roomId == null) return
  sessionUnlocked.add(String(roomId))
  notifyChatLocksChanged()
}

/** Re-lock every chat (app lock engaged / logout / explicit relock). */
export function relockAllChats() {
  if (!sessionUnlocked.size) return
  sessionUnlocked.clear()
  notifyChatLocksChanged()
}

export function setChatLocked(userId, roomId, locked) {
  if (userId == null || userId === '' || roomId == null) return false
  const next = new Set(getLockedRoomIds(userId))
  if (locked) {
    next.add(String(roomId))
    sessionUnlocked.delete(String(roomId))
  } else {
    next.delete(String(roomId))
  }
  storageSet(locksKey(userId), JSON.stringify([...next]))
  cachedParse = { key: '', value: new Set() }
  notifyChatLocksChanged()
  // Keep background notifications honest: locked rooms render generic text.
  patchSwNotificationMeta(userId, { lockedRoomIds: [...next] }).catch(() => {})
  return true
}

/** Reactive locked-room set for components (re-renders on any lock change). */
export function useChatLockedRoomIds(userId) {
  useSyncExternalStore(subscribeChatLocks, getChatLocksVersion)
  return getLockedRoomIds(userId)
}

// Engaging the app lock re-locks every chat immediately.
try {
  onAppLockChange((unlocked) => {
    if (!unlocked) relockAllChats()
  })
} catch {
  /* app lock unavailable in this context */
}

// Keep locked-room state synchronized across open browser tabs.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (event) => {
    if (event?.key && event.key.startsWith(LOCKED_KEY_PREFIX)) {
      cachedParse = { key: '', value: new Set() }
      notifyChatLocksChanged()
    }
  })
}
