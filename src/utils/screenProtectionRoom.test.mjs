import assert from 'node:assert/strict'
import test from 'node:test'

// screenProtection.js is browser/Capacitor-oriented, but the room-forced
// registry itself is pure bookkeeping: forcing a room adds its reason and
// releasing removes it, independent of the global preference. In Node
// there is no window, so syncProtection no-ops while the registry updates.
test('room-forced protection reasons can be added, read and released', async () => {
  const mod = await import('./screenProtection.js?roomforced=1')

  assert.deepEqual(mod.getRoomForcedReasons(), [])

  mod.setRoomProtectionForced('room-42', true)
  assert.deepEqual(mod.getRoomForcedReasons(), ['room-42'])

  mod.setRoomProtectionForced('room-7', true)
  assert.deepEqual(mod.getRoomForcedReasons().sort(), ['room-42', 'room-7'])

  // Re-forcing the same room is idempotent.
  mod.setRoomProtectionForced('room-42', true)
  assert.equal(mod.getRoomForcedReasons().length, 2)

  mod.setRoomProtectionForced('room-42', false)
  assert.deepEqual(mod.getRoomForcedReasons(), ['room-7'])

  // Unknown / empty reasons are ignored, never throw.
  mod.setRoomProtectionForced('', true)
  mod.setRoomProtectionForced(null, true)
  mod.setRoomProtectionForced('room-404', false)
  assert.deepEqual(mod.getRoomForcedReasons(), ['room-7'])
})
