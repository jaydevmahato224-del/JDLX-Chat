/**
 * Pure scroll-state helpers for chat room hydration and live updates.
 * Ensures initial bottom-pinning waits cleanly on background hydration/resizes
 * without ever fighting user touch/wheel/scroll gestures or smooth-scrolling
 * across room switches.
 */

export const INITIAL_SETTLE_PIN_MS = 8000

const normalizeId = (value) => (value == null ? '' : String(value))
const hasSameId = (a, b) => a != null && b != null && normalizeId(a) === normalizeId(b)

export function createInitialPinState() {
  return {
    active: false,
    roomId: null,
    expectedTop: 0,
    userInteracted: false,
    settleUntil: 0,
  }
}

export function beginPinForRoom(roomId, now = Date.now(), settleMs = INITIAL_SETTLE_PIN_MS) {
  return {
    active: Boolean(roomId),
    roomId: roomId ?? null,
    expectedTop: 0,
    userInteracted: false,
    settleUntil: now + settleMs,
  }
}

export function disengagePinOnUserIntent(state) {
  if (!state) return
  state.active = false
  state.userInteracted = true
}

export function syncPinWithScrollPosition(state, { scrollTop = 0, scrollHeight = 0, clientHeight = 0 } = {}) {
  const maxTop = Math.max(0, scrollHeight - clientHeight)
  const distanceToBottom = Math.max(0, maxTop - scrollTop)
  // A queued scroll event can arrive after the next batch changes the
  // height but before ResizeObserver runs. A growing gap alone isn't a gesture.
  const movedUp = state && scrollTop < Math.min(state.expectedTop, maxTop) - 2
  const isScrolledUp = distanceToBottom > 220 && (!state?.active || movedUp)

  if (state) {
    if (movedUp || isScrolledUp) {
      state.active = false
      state.userInteracted = true
    } else if (distanceToBottom <= 8) {
      // Reaching the true bottom again lets future live messages track cleanly.
      state.userInteracted = false
    }
  }

  return {
    distanceToBottom,
    isScrolledUp,
  }
}

export function shouldAutoPinOnResize(state, now = Date.now()) {
  if (!state || !state.active || state.userInteracted) return false
  if (state.settleUntil > 0 && now > state.settleUntil) {
    state.active = false
    return false
  }
  return true
}

export function pinOpeningRoomToBottom(state, el, now = Date.now()) {
  if (!el?.clientHeight || !shouldAutoPinOnResize(state, now)) return
  const target = Math.max(0, el.scrollHeight - el.clientHeight)
  if (Math.abs(el.scrollTop - target) > 1) el.scrollTop = target
  state.expectedTop = el.scrollTop
}

export function decideMessageUpdateScroll({
  prevRoomId,
  prevLastId,
  nextRoomId,
  nextLastId,
  isMineMessage = false,
  showScrollBottomFab = false,
  userInteracted = false,
  distanceToBottom = 0,
}) {
  if (!nextRoomId || nextLastId == null) {
    return {
      action: 'none',
      clearUserInteracted: false,
      nextMeta: { roomId: nextRoomId ?? null, lastId: null },
    }
  }

  const nextMeta = { roomId: nextRoomId, lastId: nextLastId }
  const sameRoom = hasSameId(prevRoomId, nextRoomId)

  // A loading placeholder can already have recorded this room with no
  // last ID. Its first real page isn't a newly sent outgoing message.
  if (!sameRoom || prevLastId == null) {
    return {
      action: userInteracted ? 'none' : 'instant',
      clearUserInteracted: false,
      nextMeta,
    }
  }

  if (hasSameId(prevLastId, nextLastId)) {
    return {
      action: 'none',
      clearUserInteracted: false,
      nextMeta,
    }
  }

  if (isMineMessage) {
    return {
      action: 'smooth',
      clearUserInteracted: true,
      nextMeta,
    }
  }

  if (showScrollBottomFab) {
    return {
      action: 'unread',
      clearUserInteracted: false,
      nextMeta,
    }
  }

  if (userInteracted && distanceToBottom > 48) {
    return {
      action: 'none',
      clearUserInteracted: false,
      nextMeta,
    }
  }

  return {
    action: 'smooth',
    clearUserInteracted: false,
    nextMeta,
  }
}
