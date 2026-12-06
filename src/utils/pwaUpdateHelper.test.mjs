import assert from 'node:assert/strict'
import test from 'node:test'
import {
  applySwUpdate,
  bindServiceWorkerLifecycle,
  canHandlePreloadReload,
  canTriggerSwReload,
  dismissSwUpdate,
  getSwUpdateSnapshot,
  registerUpdateSafetyReader,
} from './pwaUpdateHelper.js'

test('canTriggerSwReload blocks initial installs, background updates, active calls, and active sends', () => {
  // Fresh install claiming first controller must never reload
  assert.equal(
    canTriggerSwReload({ hadController: false, userRequestedUpdate: true, hasActiveCall: false, isSending: false }),
    false
  )
  // Unprompted background SW deploy/controllerchange must never reload
  assert.equal(
    canTriggerSwReload({ hadController: true, userRequestedUpdate: false, hasActiveCall: false, isSending: false }),
    false
  )
  // Ongoing call or sending must block reload even if requested
  assert.equal(
    canTriggerSwReload({ hadController: true, userRequestedUpdate: true, hasActiveCall: true, isSending: false }),
    false
  )
  assert.equal(
    canTriggerSwReload({ hadController: true, userRequestedUpdate: true, hasActiveCall: false, isSending: true }),
    false
  )
  // Allowed only when existing session receives explicit user-confirmed update while idle
  assert.equal(
    canTriggerSwReload({ hadController: true, userRequestedUpdate: true, hasActiveCall: false, isSending: false }),
    true
  )
})

test('canHandlePreloadReload respects offline, active call, sending, and reload cooldown', () => {
  const now = 100_000
  assert.equal(canHandlePreloadReload({ isOnline: false, hasActiveCall: false, isSending: false, now }), false)
  assert.equal(canHandlePreloadReload({ isOnline: true, hasActiveCall: true, isSending: false, now }), false)
  assert.equal(canHandlePreloadReload({ isOnline: true, hasActiveCall: false, isSending: true, now }), false)
  assert.equal(canHandlePreloadReload({ isOnline: true, hasActiveCall: false, isSending: false, lastReloadAt: now - 5000, now }), false)
  assert.equal(canHandlePreloadReload({ isOnline: true, hasActiveCall: false, isSending: false, lastReloadAt: now - 20_000, now }), true)
})

test('bindServiceWorkerLifecycle exposes waiting updates without auto-reloading and reloads only on explicit update when idle', async () => {
  const swListeners = {}
  const winListeners = {}
  const docListeners = {}
  const posted = []
  let reloads = 0
  let callActive = true

  const unregisterSafety = registerUpdateSafetyReader(() => ({ hasActiveCall: callActive, isSending: false }))

  const fakeWaiting = {
    scriptURL: 'https://chat.example/sw.js?v=2',
    state: 'installed',
    postMessage: (msg) => posted.push(msg),
    addEventListener: () => {},
  }
  const fakeReg = {
    waiting: fakeWaiting,
    installing: null,
    addEventListener: () => {},
    update: async () => {},
  }

  const navMock = {
    serviceWorker: {
      controller: { scriptURL: 'https://chat.example/sw.js?v=1' },
      addEventListener: (k, fn) => { swListeners[k] = fn },
      removeEventListener: () => {},
      register: async () => fakeReg,
    },
  }
  const winMock = {
    location: { reload: () => { reloads += 1 } },
    addEventListener: (k, fn) => { winListeners[k] = fn },
    removeEventListener: () => {},
    document: {
      visibilityState: 'visible',
      addEventListener: (k, fn) => { docListeners[k] = fn },
      removeEventListener: () => {},
    },
  }

  const cleanup = bindServiceWorkerLifecycle({ navigatorObj: navMock, windowObj: winMock })
  await winListeners.load()
  await new Promise((r) => setTimeout(r, 0))

  // Update is surfaced to UI, but page has NOT reloaded automatically
  assert.equal(getSwUpdateSnapshot().available, true)
  assert.equal(reloads, 0)

  // Random controllerchange without user approval must not reload
  swListeners.controllerchange()
  assert.equal(reloads, 0)

  // Attempting apply while in an active call must refuse cleanly
  assert.deepEqual(applySwUpdate(), { applied: false, reason: 'active_call' })
  assert.equal(posted.length, 0)
  assert.equal(reloads, 0)

  // Dismiss hides banner cleanly
  dismissSwUpdate()
  assert.equal(getSwUpdateSnapshot().available, false)

  // Once call ends and user applies update, SKIP_WAITING is posted and controllerchange reloads
  callActive = false
  const applied = applySwUpdate()
  assert.deepEqual(applied, { applied: true, reason: null })
  assert.deepEqual(posted, [{ type: 'SKIP_WAITING' }])

  swListeners.controllerchange()
  assert.equal(reloads, 1)

  cleanup()
  unregisterSafety()
})
