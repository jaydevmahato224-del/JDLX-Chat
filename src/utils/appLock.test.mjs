import assert from 'node:assert/strict'
import test from 'node:test'

// utils/appLock.js guards on `typeof window` and WebCrypto, both present
// in Node 22 — stub a Map-backed localStorage so persistence is testable.
class MemoryStorage {
  constructor() {
    this.map = new Map()
  }

  getItem(key) {
    return this.map.has(key) ? this.map.get(key) : null
  }

  setItem(key, value) {
    this.map.set(key, String(value))
  }

  removeItem(key) {
    this.map.delete(key)
  }

  clear() {
    this.map.clear()
  }
}

globalThis.window = globalThis
globalThis.localStorage = new MemoryStorage()

let caseSeq = 0
async function freshModule() {
  globalThis.localStorage.clear()
  caseSeq += 1
  // Query string busts the ESM cache so each test gets pristine module
  // state (unlock flag + listeners live at module scope).
  return import(`./appLock.js?case=${caseSeq}`)
}

test('PIN is stored as a salted hash, never plaintext', async () => {
  const mod = await freshModule()
  assert.equal(mod.hasAppLockPin(), false)

  await mod.setAppLockPin('1234')

  const hash = globalThis.localStorage.getItem('jdlx_app_lock_pin_hash')
  const salt = globalThis.localStorage.getItem('jdlx_app_lock_salt')
  assert.equal(mod.hasAppLockPin(), true)
  assert.match(hash, /^[0-9a-f]{64}$/)
  assert.match(salt, /^[0-9a-f]{32}$/)
  assert.notEqual(hash, '1234')
  assert.equal(globalThis.localStorage.getItem('jdlx_app_lock_pin'), null)
})

test('verifyAppLockPin accepts only the correct PIN', async () => {
  const mod = await freshModule()
  assert.equal(await mod.verifyAppLockPin('1234'), false)

  await mod.setAppLockPin('1234')
  assert.equal(await mod.verifyAppLockPin('1234'), true)
  assert.equal(await mod.verifyAppLockPin('1235'), false)
  assert.equal(await mod.verifyAppLockPin(''), false)
  assert.equal(await mod.verifyAppLockPin('12345'), false)
})

test('invalid PIN formats are rejected without touching storage', async () => {
  const mod = await freshModule()
  await mod.setAppLockPin('2222')
  const before = globalThis.localStorage.getItem('jdlx_app_lock_pin_hash')

  assert.equal(await mod.setAppLockPin('123'), false)
  assert.equal(await mod.setAppLockPin('1234567'), false)
  assert.equal(await mod.setAppLockPin('12a4'), false)
  assert.equal(await mod.setAppLockPin(''), false)

  assert.equal(globalThis.localStorage.getItem('jdlx_app_lock_pin_hash'), before)
  assert.equal(await mod.verifyAppLockPin('2222'), true)
})

test('re-setting the same PIN changes the hash (fresh salt)', async () => {
  const mod = await freshModule()
  await mod.setAppLockPin('9999')
  const first = globalThis.localStorage.getItem('jdlx_app_lock_pin_hash')
  await mod.setAppLockPin('9999')
  const second = globalThis.localStorage.getItem('jdlx_app_lock_pin_hash')
  assert.notEqual(first, second)
  assert.equal(await mod.verifyAppLockPin('9999'), true)
})

test('clearAppLockPin removes hash, salt and biometric preference', async () => {
  const mod = await freshModule()
  await mod.setAppLockPin('1234')
  mod.setBiometricUnlockEnabled(true)
  assert.equal(mod.isBiometricUnlockEnabled(), true)

  mod.clearAppLockPin()
  assert.equal(mod.hasAppLockPin(), false)
  assert.equal(globalThis.localStorage.getItem('jdlx_app_lock_salt'), null)
  assert.equal(mod.isBiometricUnlockEnabled(), false)
  assert.equal(await mod.verifyAppLockPin('1234'), false)
})

test('legacy plaintext PIN key is ignored', async () => {
  const mod = await freshModule()
  globalThis.localStorage.setItem('jdlx_app_lock_pin', '9999')
  assert.equal(mod.hasAppLockPin(), false)
  assert.equal(await mod.verifyAppLockPin('9999'), false)
})

test('shouldShowAppLock follows enabled + PIN + 30s timeout', async () => {
  const mod = await freshModule()
  assert.equal(mod.shouldShowAppLock(), false)

  await mod.setAppLockPin('1234')
  assert.equal(mod.shouldShowAppLock(), false, 'no last-active yet means fresh: locked check uses timeout')

  mod.setAppLockEnabled(true)
  // No last-active recorded yet: epoch 0 is >30s ago, so lock shows.
  assert.equal(mod.shouldShowAppLock(), true)

  mod.setLastActiveTime(Date.now())
  assert.equal(mod.shouldShowAppLock(), false)

  mod.setLastActiveTime(Date.now() - 31000)
  assert.equal(mod.shouldShowAppLock(), true)

  mod.setAppLockEnabled(false)
  assert.equal(mod.shouldShowAppLock(), false)

  mod.setAppLockEnabled(true)
  mod.clearAppLockPin()
  assert.equal(mod.shouldShowAppLock(), false, 'enabled without PIN never locks')
})

test('resume check locks after timeout and notifies listeners', async () => {
  const mod = await freshModule()
  await mod.setAppLockPin('1234')
  mod.setAppLockEnabled(true)
  mod.unlockAppLock()
  assert.equal(mod.isAppUnlocked(), true)

  const events = []
  const unsubscribe = mod.onAppLockChange((unlocked) => events.push(unlocked))

  mod.setLastActiveTime(Date.now() - 31000)
  assert.equal(mod.checkAppLockOnResume(), true)
  assert.equal(mod.isAppUnlocked(), false)
  assert.deepEqual(events, [false])

  mod.unlockAppLock()
  assert.deepEqual(events, [false, true])

  // Recent activity: resume refreshes last-active instead of locking.
  mod.setLastActiveTime(Date.now() - 5000)
  assert.equal(mod.checkAppLockOnResume(), false)
  assert.equal(mod.isAppUnlocked(), true)

  unsubscribe()
  mod.lockAppLock()
  assert.deepEqual(events, [false, true], 'unsubscribed listener stops receiving')
})

test('biometric preference round-trips', async () => {
  const mod = await freshModule()
  assert.equal(mod.isBiometricUnlockEnabled(), false)
  mod.setBiometricUnlockEnabled(true)
  assert.equal(mod.isBiometricUnlockEnabled(), true)
  mod.setBiometricUnlockEnabled(false)
  assert.equal(mod.isBiometricUnlockEnabled(), false)
})
