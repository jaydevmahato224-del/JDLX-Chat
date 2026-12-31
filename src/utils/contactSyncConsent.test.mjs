import test from 'node:test'
import assert from 'node:assert/strict'
import { clearAccountPrefKeys } from './accountPrefsStorage.js'
import { contactSyncEnabled, setContactSyncEnabled } from './contactSyncConsent.js'

test('sync requires consent per account and clears on logout even after an Android upgrade', t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const data = new Map([['jdlx_chat_contact_sync_v1', '1']])
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: k => data.get(k), setItem: (k, v) => data.set(k, v), removeItem: k => data.delete(k),
  } })
  t.after(() => {
    if (old) Object.defineProperty(globalThis, 'localStorage', old)
    else delete globalThis.localStorage
  })
  assert.equal(contactSyncEnabled(10), false)
  assert.equal(setContactSyncEnabled(null, true), false)
  assert.equal(setContactSyncEnabled(10, true), true)
  assert.equal(contactSyncEnabled('10'), true)
  assert.equal(contactSyncEnabled(11), false)
  setContactSyncEnabled(11, true)
  clearAccountPrefKeys(localStorage, 10)
  assert.equal(contactSyncEnabled(10), false)
  assert.equal(contactSyncEnabled(11), true)
  setContactSyncEnabled(11, false)
  assert.equal(contactSyncEnabled(11), false)
  localStorage.getItem = () => { throw new Error('Unavailable') }
  assert.equal(contactSyncEnabled(11), false)
})
