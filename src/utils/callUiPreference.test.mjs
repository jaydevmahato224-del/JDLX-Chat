import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FULLSCREEN_CALL_UI_KEY,
  FULLSCREEN_CALL_UI_EVENT,
  getFullScreenCallUiPlatformHint,
  getNativeFullScreenSettingsAction,
  isFullScreenCallUiEnabled,
  nativeFullScreenAlertMode,
  setFullScreenCallUiEnabled,
  subscribeFullScreenCallUi,
} from './callUiPreference.js'

test('an APK update never needs setup again when Android still grants access', () => {
  for (const fullScreenSetupCompleted of [undefined, false, true]) {
    const status = { fullScreenIntent: true, fullScreenSetupCompleted }
    assert.equal(nativeFullScreenAlertMode(status, true), null)
    assert.equal(nativeFullScreenAlertMode(status, false), 'fullscreen_off')
  }
})

test('a revoked grant offers settings without treating prior setup as current access', () => {
  const denied = { fullScreenIntent: false }
  assert.equal(nativeFullScreenAlertMode(denied, true), 'native_fullscreen')
  assert.equal(nativeFullScreenAlertMode(denied, false), 'fullscreen_off')
  const revoked = { ...denied, fullScreenSetupCompleted: true }
  assert.equal(nativeFullScreenAlertMode(revoked, true), 'native_fullscreen_revoked')
  assert.equal(nativeFullScreenAlertMode(revoked, false), 'fullscreen_off')
  assert.equal(nativeFullScreenAlertMode({ ...revoked, fullScreenIntent: true }, true), null)
})

test('an unavailable permission check does not trigger the Android setup prompt', () => {
  for (const status of [null, {}, { fullScreenIntent: null }]) {
    assert.equal(nativeFullScreenAlertMode(status, true), null)
    assert.equal(getNativeFullScreenSettingsAction(status), null)
  }
})

test('getNativeFullScreenSettingsAction distinguishes initial setup from post-update revocation', () => {
  assert.equal(getNativeFullScreenSettingsAction({ fullScreenIntent: true, fullScreenSetupCompleted: true }), null)

  const initial = getNativeFullScreenSettingsAction({ fullScreenIntent: false, fullScreenSetupCompleted: false })
  assert.equal(initial?.isRevoked, false)
  assert.equal(initial?.cta, 'Allow')

  const revoked = getNativeFullScreenSettingsAction({ fullScreenIntent: false, fullScreenSetupCompleted: true })
  assert.equal(revoked?.isRevoked, true)
  assert.equal(revoked?.cta, 'Settings')
})

function createMemoryStorage() {
  const map = new Map()
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  }
}

test('full-screen incoming call UI defaults to enabled and persists toggles', () => {
  const storage = createMemoryStorage()
  assert.equal(isFullScreenCallUiEnabled(storage), true)

  assert.equal(setFullScreenCallUiEnabled(false, { storage, win: null }), false)
  assert.equal(storage.getItem(FULLSCREEN_CALL_UI_KEY), 'false')
  assert.equal(isFullScreenCallUiEnabled(storage), false)

  assert.equal(setFullScreenCallUiEnabled(true, { storage, win: null }), true)
  assert.equal(storage.getItem(FULLSCREEN_CALL_UI_KEY), 'true')
  assert.equal(isFullScreenCallUiEnabled(storage), true)
})

test('setFullScreenCallUiEnabled broadcasts change event and notifies subscribers', () => {
  const storage = createMemoryStorage()
  const listeners = new Map()
  const fakeWindow = {
    addEventListener: (name, fn) => {
      const set = listeners.get(name) || new Set()
      set.add(fn)
      listeners.set(name, set)
    },
    removeEventListener: (name, fn) => {
      listeners.get(name)?.delete(fn)
    },
    dispatchEvent: (ev) => {
      for (const fn of listeners.get(ev.type) || []) fn(ev)
      return true
    },
  }

  const received = []
  const unsub = subscribeFullScreenCallUi((val) => received.push(val), fakeWindow)
  setFullScreenCallUiEnabled(false, { storage, win: fakeWindow })
  setFullScreenCallUiEnabled(true, { storage, win: fakeWindow })
  unsub()
  setFullScreenCallUiEnabled(false, { storage, win: fakeWindow })

  assert.deepEqual(received, [false, true])
  assert.ok(FULLSCREEN_CALL_UI_EVENT)
})

test('platform hints differentiate APK, iOS PWA, Web/PWA, and OFF state', () => {
  const offHint = getFullScreenCallUiPlatformHint({ enabled: false, isNative: true })
  assert.match(offHint, /notification-only/i)

  const apkHint = getFullScreenCallUiPlatformHint({ enabled: true, isNative: true })
  assert.match(apkHint, /lock screen/i)

  const iosHint = getFullScreenCallUiPlatformHint({ enabled: true, isNative: false, isIOS: true })
  assert.match(iosHint, /iOS Safari\/PWA/i)

  const webHint = getFullScreenCallUiPlatformHint({ enabled: true, isNative: false, isIOS: false })
  assert.match(webHint, /PWA/i)
})
