/**
 * Pure helpers for foreground notification suppression and delivered-tray cleanup
 * when the user is actively viewing a live chat room.
 */

const SAFE_URL_BASE = 'https://jdlx.invalid'

export function extractPushTarget(notification) {
  const data = (notification && typeof notification === 'object' && notification.data)
    ? notification.data
    : (notification && typeof notification === 'object' ? notification : {})

  const rawType = String(data.type || '').trim()
  const rawUrl = String(data.url || data.link || notification?.link || '').trim()

  let roomId = data.room_id != null && String(data.room_id).trim() !== ''
    ? String(data.room_id).trim()
    : null
  let openParam = data.open != null ? String(data.open).trim() : ''
  let incomingCallId = data.call_id != null && rawType === 'incoming_call'
    ? String(data.call_id).trim()
    : ''

  if (rawUrl) {
    // Handle native custom-scheme deep links like jdlxchat://room/42, jdlxchat://reconnect/42 or jdlxchat://capsule/42
    const schemeMatch = rawUrl.match(/^jdlxchat:\/\/(?:room|reconnect|capsule)\/([^/?#]+)/i)
    try {
      if (!roomId && schemeMatch?.[1]) {
        roomId = decodeURIComponent(schemeMatch[1]).trim() || null
      }
      const parsed = new URL(rawUrl, SAFE_URL_BASE)
      if (!roomId) {
        const paramRoom = parsed.searchParams.get('room')
        if (paramRoom && paramRoom.trim()) roomId = paramRoom.trim()
      }
      if (!openParam) {
        const paramOpen = parsed.searchParams.get('open')
        if (paramOpen && paramOpen.trim()) openParam = paramOpen.trim()
      }
      if (!incomingCallId) {
        const paramCall = parsed.searchParams.get('incoming_call')
        if (paramCall && paramCall.trim()) incomingCallId = paramCall.trim()
      }
    } catch {
      /* ignore malformed URL strings */
    }
  }

  const isCall = rawType === 'incoming_call' || rawType === 'call_ended' || Boolean(incomingCallId)
  const isTeamUpdate = openParam === 'team'

  return {
    type: rawType,
    roomId,
    isTeamUpdate,
    openParam,
    isCall,
    senderId: data.sender_id != null && String(data.sender_id).trim() !== ''
      ? String(data.sender_id).trim()
      : null,
  }
}

// Background workers cannot read the app's localStorage. Mirror only the
// expiry, so timed mutes end even if the app has not been reopened.
export function mutedRoomDeadlines(mutedRooms, nowMs = Date.now()) {
  return Object.fromEntries(Object.entries(mutedRooms || {})
    .filter(([id]) => isRoomMutedInMap(mutedRooms, id, nowMs))
    .map(([id, entry]) => [id, typeof entry.until === 'number' ? entry.until : 'always']))
}

export function isRoomMutedInMap(mutedRooms, roomId, nowMs = Date.now()) {
  if (roomId == null || !mutedRooms || typeof mutedRooms !== 'object') return false
  const key = String(roomId).trim()
  if (!key) return false
  const entry = mutedRooms[key] ?? mutedRooms[Number(key)]
  if (!entry) return false
  if (entry.until === 'always') return true
  if (typeof entry.until === 'number') {
    return nowMs < entry.until
  }
  return Boolean(entry)
}

export function shouldSuppressForegroundPushNotification(
  notification,
  liveState = {},
  mutedRooms = null,
  nowMs = Date.now()
) {
  const target = extractPushTarget(notification)
  if (target.isCall) return false

  if (target.roomId != null && isRoomMutedInMap(mutedRooms, target.roomId, nowMs)) {
    return true
  }

  if (!liveState || !liveState.isVisible) return false

  if (target.isTeamUpdate && liveState.isViewingTeamUpdates) {
    return true
  }

  if (
    target.roomId != null &&
    liveState.activeChatRoomId != null &&
    String(liveState.activeChatRoomId).trim() !== '' &&
    String(target.roomId) === String(liveState.activeChatRoomId).trim()
  ) {
    return true
  }

  return false
}

export function filterDeliveredNotificationsForTarget(
  deliveredNotifications,
  { roomId = null, isTeamUpdates = false } = {}
) {
  if (!Array.isArray(deliveredNotifications) || !deliveredNotifications.length) return []
  const normalizedRoom = roomId != null && String(roomId).trim() !== '' ? String(roomId).trim() : null
  if (!normalizedRoom && !isTeamUpdates) return []

  return deliveredNotifications.filter((item) => {
    const target = extractPushTarget(item)
    if (target.isCall) return false
    const tag = String(item?.tag || '').trim()
    if (isTeamUpdates && (target.isTeamUpdate || tag === 'chat-team-updates')) return true
    if (normalizedRoom) {
      if (target.roomId != null && String(target.roomId) === normalizedRoom) {
        return true
      }
      if (
        tag === `chat-room-${normalizedRoom}` ||
        tag === `jdlx_reconnect_${normalizedRoom}` ||
        tag === `jdlx_capsule_${normalizedRoom}`
      ) {
        return true
      }
    }
    return false
  })
}
