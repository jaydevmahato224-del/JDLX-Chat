/**
 * Lightweight shared state holding which chat room (if any) is currently live
 * in the visible foreground viewport so native/foreground notifications for that
 * active conversation stay suppressed without circular store dependencies.
 */

import { readMutedRoomsPref } from './accountPrefsStorage.js'

let liveTarget = {
  isVisible: false,
  activeChatRoomId: null,
  isViewingTeamUpdates: false,
  activeUserId: null,
}

export function setLiveNotificationTarget({
  isVisible = false,
  activeChatRoomId = null,
  isViewingTeamUpdates = false,
  userId = undefined,
} = {}) {
  const normalizedRoom =
    isVisible && !isViewingTeamUpdates && activeChatRoomId != null && String(activeChatRoomId).trim() !== ''
      ? String(activeChatRoomId).trim()
      : null

  const nextUserId = userId !== undefined ? (userId ?? null) : liveTarget.activeUserId

  liveTarget = {
    isVisible: Boolean(isVisible),
    activeChatRoomId: normalizedRoom,
    isViewingTeamUpdates: Boolean(isVisible && isViewingTeamUpdates && !normalizedRoom),
    activeUserId: nextUserId,
  }
  return liveTarget
}

export function getLiveNotificationTarget() {
  return liveTarget
}

export function readMutedRoomsFromStorage(userId = undefined) {
  if (typeof window === 'undefined' || typeof window.localStorage === 'undefined') return {}
  const targetUid = userId !== undefined ? userId : liveTarget.activeUserId
  return readMutedRoomsPref(window.localStorage, targetUid)
}
