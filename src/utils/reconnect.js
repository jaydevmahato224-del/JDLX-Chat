import { sameId } from './ids.js'

// The inbox and live room can be newer than the last reminder refresh.
// Match only on metadata, including the local clear watermark.
export function currentReconnectCards(suggestions, {
  conversations, hiddenRoomIds, isDeleted, isMuted, activeRoomId, messages, displayName,
}) {
  if (!suggestions.length) return []
  const rooms = new Map(conversations.map((room) => [String(room.id), room]))
  const hidden = new Set(hiddenRoomIds.map(String))
  const cards = []
  for (const item of suggestions) {
    const key = String(item.room_id)
    const room = rooms.get(key)
    if (!room || room.is_group || room.is_system || room.blocked_by_me || room.blocked_me ||
        hidden.has(key) || isDeleted(room) || isMuted(room.id)) continue
    if (item.friend_id && room.other_user?.id && !sameId(item.friend_id, room.other_user.id)) continue
    const baseline = Number(item.last_msg_id)
    if (!baseline || Number(room.cleared_upto_id) >= baseline) continue
    if (room.last_message_type !== 'deleted' && Number(room.last_message_id) > baseline) continue
    if (sameId(activeRoomId, room.id) && messages.some((m) =>
      Number(m.id) > baseline && !m.deleted && m.message_type !== 'deleted' &&
      (m.room_id == null || sameId(m.room_id, room.id))
    )) continue
    cards.push({ ...item, friend_name: displayName(room) || item.friend_name })
  }
  return cards
}
