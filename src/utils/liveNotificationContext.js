/**
 * Lightweight shared state holding which chat room (if any) is currently live
 * in the visible foreground viewport so native/foreground notifications for that
 * active conversation stay suppressed without circular store dependencies.
 */

let liveTarget = {
  isVisible: false,
  activeChatRoomId: null,
  isViewingTeamUpdates: false,
}

export function setLiveNotificationTarget({
  isVisible = false,
  activeChatRoomId = null,
  isViewingTeamUpdates = false,
} = {}) {
  const normalizedRoom =
    isVisible && !isViewingTeamUpdates && activeChatRoomId != null && String(activeChatRoomId).trim() !== ''
      ? String(activeChatRoomId).trim()
      : null

  liveTarget = {
    isVisible: Boolean(isVisible),
    activeChatRoomId: normalizedRoom,
    isViewingTeamUpdates: Boolean(isVisible && isViewingTeamUpdates && !normalizedRoom),
  }
  return liveTarget
}

export function getLiveNotificationTarget() {
  return liveTarget
}

export function readMutedRoomsFromStorage() {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return {}
  try {
    const savedV2 = window.localStorage.getItem('jdlx_chat_muted_rooms_v2')
    if (savedV2) {
      const parsed = JSON.parse(savedV2)
      return parsed && typeof parsed === 'object' ? parsed : {}
    }
  } catch {
    /* ignore storage / parse failure */
  }
  return {}
}
