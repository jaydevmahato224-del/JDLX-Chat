import { sameId } from './ids.js'

const hasId = (id) => id != null && String(id).trim() !== ''
const hasHandle = (name) => typeof name === 'string' && name.trim() !== ''

// Support/system rows can carry the customer's user_id. Synthetic call rows
// instead carry the caller's id. Display names never identify an account.
export function isOwnChatMessage(message, viewerId, viewerUsername) {
  if (!message) return false
  const role = message.sender_type || 'user'
  if (role !== 'user' && role !== 'call') return false
  if (hasId(message.user_id) && hasId(viewerId)) return sameId(message.user_id, viewerId)
  return message.sender_type === 'user' && hasHandle(viewerUsername) && message.username === viewerUsername
}

// An album takes its first photo's side and ticks. Never join different
// authors via a stale username, or a legacy row to a row with a known id.
export function sameChatSender(a, b) {
  if (!a || !b || (a.sender_type || 'user') !== (b.sender_type || 'user')) return false
  if (hasId(a.user_id) || hasId(b.user_id)) return sameId(a.user_id, b.user_id)
  return a.sender_type === 'user' && b.sender_type === 'user' &&
    hasHandle(a.username) && a.username === b.username
}

export function matchesChatAccount(id, username, otherId, otherUsername) {
  if (hasId(id) && hasId(otherId)) return sameId(id, otherId)
  return hasHandle(username) && hasHandle(otherUsername) &&
    username.trim().toLowerCase() === otherUsername.trim().toLowerCase()
}

export function directChatTitle(displayName, conversation, viewerName) {
  if (!conversation || conversation.is_group || conversation.room_type === 'group' ||
      !viewerName || displayName?.trim().toLowerCase() !== viewerName.trim().toLowerCase()) return displayName
  const username = conversation.other_user?.username || conversation.contact_username
  return username ? `${displayName} · @${username}` : displayName
}
