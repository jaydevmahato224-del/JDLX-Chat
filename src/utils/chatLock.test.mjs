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
