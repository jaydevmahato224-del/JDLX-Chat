import { sameId } from './ids.js'

/**
 * True when a conversation object represents a multi-member group room.
 */
export function isGroupConversation(conv) {
  return Boolean(conv && (conv.is_group || conv.room_type === 'group'))
}

/**
 * Resolve the single peer user ID for a 1:1 conversation.
 * Group conversations have multiple recipients and therefore have no single peer ID.
 */
export function resolveConversationPeerId(conv, myId) {
  if (!conv || !myId || isGroupConversation(conv)) return null
  if (conv.other_user?.id != null) return conv.other_user.id
  const userOne = conv.user_id ?? conv.user_one_id
  const userTwo = conv.user_two_id
  if (userOne == null && userTwo == null) return null
  return sameId(userOne, myId) ? userTwo : userOne
}

/**
 * Validate whether a room broadcast's claimed sender belongs to the conversation.
 * Groups check explicit membership (`member_ids`); direct rooms check participant IDs.
 */
export function isAuthorizedRoomBroadcastSender(conv, myId, senderUserId) {
  if (!conv || senderUserId == null) return false
  if (myId != null && sameId(senderUserId, myId)) return true
  if (isGroupConversation(conv)) {
    return Array.isArray(conv.member_ids) && conv.member_ids.some((id) => sameId(id, senderUserId))
  }
  const peerId = resolveConversationPeerId(conv, myId)
  return Boolean(peerId && sameId(senderUserId, peerId))
}

/**
 * Merge a realtime reaction broadcast while preserving the viewer's own `mine`
 * state when the broadcast originated from another participant.
 */
export function mergeIncomingReactionBroadcast(existingReactions, broadcastReactions, isFromSelf = false) {
  if (!Array.isArray(broadcastReactions)) return Array.isArray(existingReactions) ? existingReactions : []
  if (isFromSelf) return broadcastReactions
  const mineSet = new Set(
    (Array.isArray(existingReactions) ? existingReactions : [])
      .filter((r) => r && r.mine && typeof r.emoji === 'string')
      .map((r) => r.emoji)
  )
  return broadcastReactions
    .filter((r) => r && typeof r === 'object' && typeof r.emoji === 'string')
    .map((r) => ({ ...r, mine: mineSet.has(r.emoji) }))
}

/**
 * Track per-member read receipts inside a group so a message turns "Seen" (✓✓)
 * only once every other group member has read up to that message ID.
 */
export function resolveGroupReadBroadcastHorizon(conv, myId, roomReadWatermarks, readerId, lastReadId) {
  const safeReadId = Number(lastReadId) || 0
  if (!safeReadId || !isGroupConversation(conv)) {
    return { deliveredHorizon: safeReadId, readHorizon: safeReadId }
  }
  if (roomReadWatermarks && readerId != null) {
    const key = String(readerId)
    const prev = roomReadWatermarks.get(key) || 0
    if (safeReadId > prev) roomReadWatermarks.set(key, safeReadId)
  }
  const otherIds = Array.isArray(conv.member_ids)
    ? conv.member_ids.filter((id) => id != null && !sameId(id, myId))
    : []
  if (otherIds.length === 0) {
    return { deliveredHorizon: safeReadId, readHorizon: 0 }
  }
  if (otherIds.length === 1) {
    const matchesOnlyPeer = readerId != null && sameId(otherIds[0], readerId)
    return {
      deliveredHorizon: safeReadId,
      readHorizon: matchesOnlyPeer ? safeReadId : (roomReadWatermarks?.get(String(otherIds[0])) || 0),
    }
  }
  const minRead = Math.min(...otherIds.map((id) => roomReadWatermarks?.get(String(id)) || 0))
  return {
    deliveredHorizon: safeReadId,
    readHorizon: minRead,
  }
}

/**
 * Resolve a typing indicator author name without ever falling back to the group
 * title when a non-friend member is typing inside a group conversation.
 */
export function resolveTypingDisplayName({
  isGroup = false,
  peerId = null,
  hintName = '',
  activeConv = null,
  messages = [],
  friends = [],
} = {}) {
  const cleanedHint = typeof hintName === 'string' ? hintName.trim().slice(0, 32) : ''
  const knownMsg = peerId != null
    ? (messages || []).find((m) => m && sameId(m.user_id, peerId) && m.sender_name)
    : null
  const knownFriend = peerId != null
    ? (friends || []).find((f) => f && sameId(f.friend_id ?? f.id, peerId))
    : null

  if (isGroup) {
    return cleanedHint || knownMsg?.sender_name || knownFriend?.name || ''
  }
  return cleanedHint || knownFriend?.name || activeConv?.contact_name || activeConv?.other_user?.name || ''
}

/**
 * Extract a short display prefix for group inbox previews (first word, capped).
 */
export function formatGroupSenderPrefix(senderName) {
  const trimmed = typeof senderName === 'string' ? senderName.trim() : ''
  if (!trimmed) return ''
  const first = trimmed.split(/\s+/)[0] || trimmed
  return first.length > 18 ? `${first.slice(0, 17)}…` : first
}

/**
 * Filter selectable friends for group creation (valid numeric IDs, deduped, never self).
 */
export function filterSelectableGroupFriends(friends = [], myId = null) {
  const seen = new Set()
  const out = []
  for (const friend of Array.isArray(friends) ? friends : []) {
    if (!friend || typeof friend !== 'object') continue
    const id = Number(friend.friend_id ?? friend.id)
    if (!Number.isFinite(id) || id <= 0) continue
    if (myId != null && sameId(id, myId)) continue
    if (seen.has(id)) continue
    seen.add(id)
    out.push(friend)
  }
  return out
}

/**
 * Validate group creation input before submitting to POST /api/chat/groups.
 */
export function validateCreateGroupInput({ name = '', memberIds = [], myId = null } = {}) {
  const trimmedName = String(name || '').trim()
  const seen = new Set()
  const cleanIds = []
  for (const rawId of Array.isArray(memberIds) ? memberIds : []) {
    const id = Number(rawId)
    if (!Number.isFinite(id) || id <= 0) continue
    if (myId != null && sameId(id, myId)) continue
    if (seen.has(id)) continue
    seen.add(id)
    cleanIds.push(id)
  }

  if (trimmedName.length < 2) {
    return {
      valid: false,
      field: 'name',
      error: 'Enter a group name (at least 2 characters)',
      name: trimmedName,
      memberIds: cleanIds,
    }
  }
  if (cleanIds.length > 49) {
    return {
      valid: false, field: 'members', error: 'Choose up to 49 friends',
      name: trimmedName, memberIds: cleanIds,
    }
  }
  if (!cleanIds.length) {
    return {
      valid: false,
      field: 'members',
      error: 'Select at least 1 friend to create a group',
      name: trimmedName,
      memberIds: cleanIds,
    }
  }
  return {
    valid: true,
    field: null,
    error: null,
    name: trimmedName,
    memberIds: cleanIds,
  }
}
