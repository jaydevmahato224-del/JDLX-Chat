import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ACCOUNT_SCOPED_PREF_BASES,
  clearAccountPrefKeys,
  markFullScreenPromptShown,
  readAccountPrefJson,
  readMutedRoomsPref,
  readNotificationPreviewPref,
  readPushPausedPref,
  readDeletedRoomsPref,
  readHiddenRoomsPref,
  shouldShowFullScreenPrompt,
  writeAccountPrefJson,
  writeDeletedRoomsPref,
  writeHiddenRoomsPref,
  writeMutedRoomsPref,
  writeNotificationPreviewPref,
  writePushPausedPref,
} from './accountPrefsStorage.js'

function createMemStorage(initial = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
    dump: () => Object.fromEntries(map.entries()),
  }
}

test('accountPrefsStorage migrates legacy keys into per-user keys and prevents cross-account leakage', () => {
  const storage = createMemStorage({
    jdlx_chat_pinned_rooms: JSON.stringify([11, 22]),
    jdlx_chat_muted_rooms: JSON.stringify([33]),
    jdlx_chat_hidden_rooms: JSON.stringify([99]),
  })

  // Account 1 reads legacy pinned + v1 muted arrays once and migrates them
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 1, []), [11, 22])
  const muted1 = readMutedRoomsPref(storage, 1)
  assert.equal(muted1['33'].until, 'always')

  // Legacy global keys were scrubbed so Account 2 never inherits Account 1 prefs
  assert.equal(storage.getItem('jdlx_chat_pinned_rooms'), null)
  assert.equal(storage.getItem('jdlx_chat_muted_rooms'), null)
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 2, []), [])
  assert.deepEqual(readMutedRoomsPref(storage, 2), {})

  // Writing Account 2 does not affect Account 1
  writeAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 2, [44])
  writeMutedRoomsPref(storage, 2, { 55: { until: 'always' } })
  writePushPausedPref(storage, 1, true)
  writeNotificationPreviewPref(storage, 1, false)
  assert.equal(readPushPausedPref(storage, 1), true)
  assert.equal(readPushPausedPref(storage, 2), false)
  assert.equal(readNotificationPreviewPref(storage, 1), false)
  assert.equal(readNotificationPreviewPref(storage, 2), true)
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 1, []), [11, 22])
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 2, []), [44])

  // Hidden rooms are now account-scoped: legacy global key migrates once per account.
  assert.deepEqual(readHiddenRoomsPref(storage, 1), [99])
  assert.deepEqual(readHiddenRoomsPref(storage, 2), [])
  assert.equal(storage.getItem('jdlx_chat_hidden_rooms'), null)

  // Writing Account 2 hidden rooms does not affect Account 1.
  writeHiddenRoomsPref(storage, 2, [77])
  assert.deepEqual(readHiddenRoomsPref(storage, 2), [77])
  assert.deepEqual(readHiddenRoomsPref(storage, 1), [99])

  // Logout cleanup wipes Account 1 prefs (incl. hidden rooms) without touching Account 2.
  clearAccountPrefKeys(storage, 1)
  assert.equal(readPushPausedPref(storage, 1), false)
  assert.equal(readNotificationPreviewPref(storage, 1), true)
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 1, []), [])
  assert.deepEqual(readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, 2, []), [44])
  assert.equal(storage.getItem('jdlx_chat_hidden_rooms'), null)
  assert.equal(storage.getItem('jdlx_chat_hidden_rooms_1'), null)
  assert.deepEqual(readHiddenRoomsPref(storage, 1), [])
  assert.deepEqual(readHiddenRoomsPref(storage, 2), [77])

  // Full-screen alert prompt cooldown is per-account
  const t0 = 1_700_000_000_000
  assert.equal(shouldShowFullScreenPrompt(storage, 1, t0), true)
  markFullScreenPromptShown(storage, 1, t0)
  assert.equal(shouldShowFullScreenPrompt(storage, 1, t0 + 1000), false)
  assert.equal(shouldShowFullScreenPrompt(storage, 1, t0 + 25 * 3600 * 1000), true)
  assert.equal(shouldShowFullScreenPrompt(storage, 2, t0 + 1000), true)
})

test('deleted rooms pref round-trips per account and rejects non-object shapes', () => {
  const storage = createMemStorage()
  assert.deepEqual(readDeletedRoomsPref(storage, 1), {})

  writeDeletedRoomsPref(storage, 1, { '42': 1700000000000 })
  assert.deepEqual(readDeletedRoomsPref(storage, 1), { '42': 1700000000000 })
  assert.deepEqual(readDeletedRoomsPref(storage, 2), {}, 'account 2 must not see account 1 deletions')

  writeDeletedRoomsPref(storage, 1, [1, 2, 3])
  assert.deepEqual(readDeletedRoomsPref(storage, 1), {}, 'array shapes normalize to empty map')

  writeDeletedRoomsPref(storage, 1, null)
  assert.deepEqual(readDeletedRoomsPref(storage, 1), {})
})
