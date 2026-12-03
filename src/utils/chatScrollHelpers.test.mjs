import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInitialPinState,
  beginPinForRoom,
  disengagePinOnUserIntent,
  syncPinWithScrollPosition,
  shouldAutoPinOnResize,
  decideMessageUpdateScroll,
} from './chatScrollHelpers.js'

test('beginPinForRoom starts active untouched pin with settle window', () => {
  const state = beginPinForRoom('room-1', 1000, 8000)
  assert.equal(state.active, true)
  assert.equal(state.userInteracted, false)
  assert.equal(state.settleUntil, 9000)
  assert.equal(shouldAutoPinOnResize(state, 5000), true)
  assert.equal(shouldAutoPinOnResize(state, 9001), false)
  assert.equal(state.active, false)
})

test('user touch or small upward scroll disengages bottom pin immediately', () => {
  const state = beginPinForRoom('room-1', 1000)
  state.expectedTop = 1200

  // Moving up by even 5px must immediately stop auto-pinning instead of fighting a 40px gate.
  const res = syncPinWithScrollPosition(state, {
    scrollTop: 1195,
    scrollHeight: 1900,
    clientHeight: 700,
  })
  assert.equal(res.distanceToBottom, 5)
  assert.equal(res.isScrolledUp, false)
  assert.equal(state.active, false)
  assert.equal(state.userInteracted, true)
  assert.equal(shouldAutoPinOnResize(state, 1100), false)

  // Direct touch intent also permanently stops auto-pinning until back at bottom.
  const fresh = beginPinForRoom('room-2', 2000)
  disengagePinOnUserIntent(fresh)
  assert.equal(fresh.active, false)
  assert.equal(fresh.userInteracted, true)
  assert.equal(shouldAutoPinOnResize(fresh, 2100), false)
})

test('createInitialPinState resets clean defaults', () => {
  const state = createInitialPinState()
  assert.deepEqual(state, {
    active: false,
    roomId: null,
    expectedTop: 0,
    userInteracted: false,
    settleUntil: 0,
  })
})

test('decideMessageUpdateScroll avoids smooth-scrolling across rooms and respects early user scroll', () => {
  // Room A -> Room B must jump instantly, never trigger smooth scroll across rooms.
  const switched = decideMessageUpdateScroll({
    prevRoomId: 'room-a',
    prevLastId: 100,
    nextRoomId: 'room-b',
    nextLastId: 200,
  })
  assert.equal(switched.action, 'instant')
  assert.deepEqual(switched.nextMeta, { roomId: 'room-b', lastId: 200 })

  // Prepending older messages keeps the same lastId -> do nothing.
  const prepended = decideMessageUpdateScroll({
    prevRoomId: 'room-b',
    prevLastId: 200,
    nextRoomId: 'room-b',
    nextLastId: 200,
  })
  assert.equal(prepended.action, 'none')

  // Background fetch adding a newer message while user already started scrolling up must not yank.
  const hydratedAfterScroll = decideMessageUpdateScroll({
    prevRoomId: 'room-b',
    prevLastId: 200,
    nextRoomId: 'room-b',
    nextLastId: 205,
    userInteracted: true,
    distanceToBottom: 90,
  })
  assert.equal(hydratedAfterScroll.action, 'none')

  // Live incoming message when user is near/at bottom scrolls smoothly.
  const liveAtBottom = decideMessageUpdateScroll({
    prevRoomId: 'room-b',
    prevLastId: 200,
    nextRoomId: 'room-b',
    nextLastId: 206,
    userInteracted: false,
    distanceToBottom: 0,
  })
  assert.equal(liveAtBottom.action, 'smooth')

  // Sending our own message always scrolls smoothly and clears userInteracted.
  const sentMine = decideMessageUpdateScroll({
    prevRoomId: 'room-b',
    prevLastId: 206,
    nextRoomId: 'room-b',
    nextLastId: -1,
    isMineMessage: true,
    userInteracted: true,
    distanceToBottom: 150,
  })
  assert.equal(sentMine.action, 'smooth')
  assert.equal(sentMine.clearUserInteracted, true)
})
