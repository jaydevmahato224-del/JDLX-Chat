import assert from 'node:assert/strict'
import test from 'node:test'

// chatLock guards on `typeof window` like appLock — stub storage first
// (same pattern as appLock.test.mjs), then import fresh per case.
class MemoryStorage {
  constructor() { this.map = new Map() }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null }
  setItem(key, value) { this.map.set(key, String(value)) }
  removeItem(key) { this.map.delete(key) }
  clear() { this.map.clear() }
}

globalThis.window = globalThis
globalThis.localStorage = new MemoryStorage()

let caseSeq = 0
async function freshModule() {
  globalThis.localStorage.clear()
  caseSeq += 1
  return import(`./chatLock.js?case=${caseSeq}`)
}

test('lock state is per-user, persisted, and session unlocks are separate', async () => {
  const chatLock = await freshModule()

  assert.equal(chatLock.isChatLocked('u1', 42), false)
  assert.equal(chatLock.setChatLocked('u1', 42, true), true)
  assert.equal(chatLock.isChatLocked('u1', '42'), true)
  assert.equal(chatLock.isChatLocked('u2', 42), false)
  assert.equal(chatLock.isChatUnlockedInSession(42), false)

  chatLock.unlockChatInSession(42)
  assert.equal(chatLock.isChatUnlockedInSession(42), true)
  // Still locked on disk, just unlocked for this session.
  assert.equal(chatLock.isChatLocked('u1', 42), true)

  chatLock.relockAllChats()
  assert.equal(chatLock.isChatUnlockedInSession(42), false)
  assert.equal(chatLock.isChatLocked('u1', 42), true)

  assert.equal(chatLock.setChatLocked('u1', 42, false), true)
  assert.equal(chatLock.isChatLocked('u1', 42), false)
})

test('locking a room drops its session unlock; invalid storage reads empty', async () => {
  const chatLock = await freshModule()
  chatLock.unlockChatInSession(7)
  chatLock.setChatLocked('u1', 7, true)
  assert.equal(chatLock.isChatUnlockedInSession(7), false)

  assert.equal(chatLock.setChatLocked(null, 7, true), false)
  assert.equal(chatLock.setChatLocked('u1', null, true), false)
  assert.equal(chatLock.isChatLocked(null, 7), false)

  globalThis.localStorage.setItem('jdlx_chat_locks_u9', 'not-json')
  assert.deepEqual([...chatLock.getLockedRoomIds('u9')], [])
})

test('engaging the app lock re-locks every chat', async () => {
  const chatLock = await freshModule()
  const appLock = await import('./appLock.js')
  chatLock.setChatLocked('u1', 5, true)
  chatLock.unlockChatInSession(5)
  assert.equal(chatLock.isChatUnlockedInSession(5), true)
  appLock.lockAppLock()
  assert.equal(chatLock.isChatUnlockedInSession(5), false)
})

test('chat lock UI flows, privacy guards, and swipe width stay consistent', async () => {
  const { readFileSync } = await import('node:fs')
  const swipeRow = readFileSync(new URL('../components/SwipeableConversationRow.jsx', import.meta.url), 'utf8')
  const gate = readFileSync(new URL('../components/ChatLockGate.jsx', import.meta.url), 'utf8')
  const conv = readFileSync(new URL('../pages/ChatConversation.jsx', import.meta.url), 'utf8')
  const store = readFileSync(new URL('../store/useChatStore.js', import.meta.url), 'utf8')
  const chatLockSrc = readFileSync(new URL('./chatLock.js', import.meta.url), 'utf8')

  // All 4 swipe buttons (4 * 70px = 280px) must fit inside ACTIONS_PANEL_WIDTH.
  assert.match(swipeRow, /const ACTIONS_PANEL_WIDTH = 280/)
  assert.match(swipeRow, /w-\[280px\]/)
  assert.match(swipeRow, /isPersistedLocked \? 'Re-lock' : 'Lock'/)

  // Gate provides a back button, Escape handler, orphaned-PIN recovery, and lockout biometric guard.
  assert.match(gate, /aria-label="Back to chats"/)
  assert.match(gate, /e\.key === 'Escape'/)
  assert.match(gate, /!pinConfigured/)
  assert.match(gate, /Set a new PIN/)
  assert.match(gate, /Remove lock/)
  assert.match(gate, /disabled=\{busy \|\| lockedOut\}/)
  assert.match(gate, /if \(ok && mountedRef\.current\)/)

  // Keyboard-open viewport shrink must never shrink the lock gate (that
  // exposed the locked chat behind it): gate carries the exemption marker,
  // shifts content via --app-keyboard-inset padding, and index.css exempts it.
  assert.match(gate, /vv-fullscreen-lock/)
  assert.match(gate, /--app-keyboard-inset/)
  const indexCss = readFileSync(new URL('../index.css', import.meta.url), 'utf8')
  assert.match(indexCss, /\[role="dialog"\]\.fixed\.inset-0\.vv-fullscreen-lock/)
  assert.match(indexCss, /\[role="alertdialog"\]\.fixed\.inset-0\.vv-fullscreen-lock/)

  // Setup sheet resets state on close, supports Escape/a11y, and syncs store appLockPin.
  assert.match(gate, /useDialogA11y\(open,/)
  assert.match(gate, /if \(!open\) \{\s*setPin\(''\)\s*setConfirmPin\(''\)\s*setError\(''\)\s*setBusy\(false\)\s*\}/)
  assert.match(gate, /const setAppLockPinInStore = useChatStore\(\(s\) => s\.setAppLockPin\)/)

  // Conversation screen supports Lock, Re-lock, and Remove Chat Lock, and blocks preview leaks.
  assert.match(conv, /setChatLocked\(uid, activeRoomId, false\)/)
  assert.match(conv, /Remove Chat Lock/)
  assert.match(conv, /Re-lock Chat/)
  assert.match(conv, /const isPeerTypingThisRoom = !isRowLocked &&/)
  assert.match(conv, /hasDraft && !isRowLocked/)
  assert.match(conv, /isSentByMe && !isRowLocked/)
  assert.match(conv, /groupSenderPrefix && !isRowLocked/)
  assert.match(conv, /if \(s\.isActiveChatLocked\)/)

  // Store hides cached messages, preserves unread_count, and suppresses read receipts while locked.
  assert.match(store, /if \(isRoomLocked\) return/)
  assert.match(store, /if \(peerMsgs\.length > 0 && !roomStillLocked\)/)
  assert.match(store, /if \(cachedActiveConv && isChatLocked\(uid, cachedActiveConv\.id\) && !isChatUnlockedInSession\(cachedActiveConv\.id\)\)/)

  // Defense in depth: the store itself refuses to hydrate, fetch, subscribe,
  // merge, or emit receipts/typing/presence for a locked room, even if a
  // caller effect bypasses selectConversation's early return.
  assert.match(store, /function isRoomLockedForSession\(get, roomId\) \{[\s\S]{0,220}isChatLocked\(uid, roomId\) && !isChatUnlockedInSession\(roomId\)/)
  assert.match(store, /hydrateCachedMessages: async[\s\S]{0,300}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /fetchRoomMessages: async[\s\S]{0,300}if \(isRoomLockedForSession\(get, targetRoomId\)\) return/)
  assert.match(store, /fetchRoomCalls: async[\s\S]{0,300}if \(isRoomLockedForSession\(get, targetRoomId\)\) return \[\]/)
  assert.match(store, /loadOlderMessages: async[\s\S]{0,400}if \(isRoomLockedForSession\(get, targetRoomId\)\) return/)
  assert.match(store, /startRealtime: \(\) => \{[\s\S]{0,320}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'new_message'[\s\S]{0,400}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'delivery_receipt'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'typing'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'read_receipt'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'reaction'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'message_deleted'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'view_once_consumed'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'sync'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /event: 'leave'[\s\S]{0,160}if \(isRoomLockedForSession\(get, roomId\)\) return/)
  assert.match(store, /status === 'SUBSCRIBED' && myId && !isRoomLockedForSession\(get, roomId\)/)
  assert.match(store, /while \(!controller\.signal\.aborted && sameId\(get\(\)\.activeRoomId, roomId\) && !isRoomLockedForSession\(get, roomId\)\)/)

  // Conversation effects must not fetch/subscribe while the gate is up, and
  // engaging a lock mid-session clears any already-loaded content.
  assert.match(conv, /if \(isActiveChatLocked\) \{\s*\/\/ Do not fetch or hydrate while the lock gate is up/)
  assert.match(conv, /const roomPaneOpen = Boolean\([\s\S]{0,200}!isActiveChatLocked[\s\S]{0,120}\(!appLockEnabled \|\| appLockUnlocked\)\)/)
  assert.match(conv, /if \(!activeRoomId \|\| !roomPaneOpen\) return undefined/)
  assert.match(conv, /if \(!isActiveChatLocked\) return\s+useChatStore\.setState\(\(state\) => \{[\s\S]{0,420}messages: \[\]/)

  // Cross-tab lock changes invalidate the parsed cache.
  assert.match(chatLockSrc, /window\.addEventListener\('storage'/)
})
