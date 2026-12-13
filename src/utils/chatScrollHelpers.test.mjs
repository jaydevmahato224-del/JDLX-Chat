import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInitialPinState,
  beginPinForRoom,
  disengagePinOnUserIntent,
  syncPinWithScrollPosition,
  shouldAutoPinOnResize,
  pinOpeningRoomToBottom,
  decideMessageUpdateScroll,
} from './chatScrollHelpers.js'

test('first page after a loading placeholder opens instantly even when the newest message is mine', () => {
  const { nextMeta } = decideMessageUpdateScroll({ nextRoomId: 'room', nextLastId: null })
  for (const isMineMessage of [true, false]) {
    const decision = decideMessageUpdateScroll({
      prevRoomId: nextMeta.roomId,
      prevLastId: nextMeta.lastId,
      nextRoomId: 'room',
      nextLastId: 35,
      isMineMessage,
      distanceToBottom: 1800,
    })
    assert.equal(decision.action, 'instant')
    assert.equal(decision.clearUserInteracted, false)
  }
})

test('reading history takes precedence over initial loading and incoming messages', () => {
  const reading = {
    prevRoomId: 'room',
    nextRoomId: 'room',
    nextLastId: 35,
    userInteracted: true,
    distanceToBottom: 550,
  }
  const initial = decideMessageUpdateScroll({ ...reading, prevLastId: null })
  assert.equal(initial.action, 'none')
  const incoming = decideMessageUpdateScroll({
    ...reading,
    prevLastId: 34,
    showScrollBottomFab: true,
  })
  assert.equal(incoming.action, 'unread')
  assert.equal(incoming.clearUserInteracted, false)
})

test('the mounted tail, late attachments and a shorter viewport stay at the bottom until a gesture', () => {
  const state = beginPinForRoom('room', 1000)
  const el = { scrollTop: 0, scrollHeight: 400, clientHeight: 0 }
  pinOpeningRoomToBottom(state, el, 1001)
  assert.equal(el.scrollTop, 0)
  el.clientHeight = 500
  el.scrollHeight = 2000
  pinOpeningRoomToBottom(state, el, 1002)
  assert.equal(el.scrollTop, 1500)

  el.scrollHeight += 450
  // The browser may deliver the previous scroll before reporting the resize.
  assert.equal(syncPinWithScrollPosition(state, el).isScrolledUp, false)
  assert.equal(state.userInteracted, false)
  pinOpeningRoomToBottom(state, el, 1003)
  assert.equal(el.scrollTop, 1950)
  el.clientHeight = 350
  pinOpeningRoomToBottom(state, el, 1004)
  assert.equal(el.scrollTop, 2100)
  assert.equal(state.expectedTop, 2100)

  disengagePinOnUserIntent(state)
  el.scrollTop = 900
  assert.equal(syncPinWithScrollPosition(state, el).isScrolledUp, true)
  pinOpeningRoomToBottom(state, el, 1005)
  assert.equal(el.scrollTop, 900)
})

test('a shorter layout clamping scrollTop is not a scroll into history', () => {
  const state = beginPinForRoom('room', 1000)
  state.expectedTop = 1400
  const el = { scrollTop: 900, scrollHeight: 1400, clientHeight: 500 }
  syncPinWithScrollPosition(state, el)
  assert.equal(state.active, true)
  el.scrollHeight += 300
  pinOpeningRoomToBottom(state, el, 10000)
  assert.equal(el.scrollTop, 900)
  assert.equal(state.active, false)
})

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
