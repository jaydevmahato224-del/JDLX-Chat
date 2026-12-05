function getContactUserId(contact) {
  return contact?.other_user?.id || contact?.other_user_id || contact?.contact_id || contact?.friend_id
}

function contactUsername(contact) {
  return String(contact?.contact_username || contact?.username || '').toLowerCase().replace(/^@/, '').trim()
}

export function getContactKeys(contact) {
  if (!contact) return []
  const keys = []
  const userId = getContactUserId(contact)
  if (userId) keys.push(String(userId))
  const username = contactUsername(contact)
  if (username) keys.push(username, `@${username}`)
  if (contact.id) keys.push(String(contact.id))
  return keys
}

// Nickname edits use their own key so renaming or resetting a friend cannot
// overwrite another contact's private note or wallpaper through a legacy ID.
export function getNicknameKeys(contact) {
  const keys = []
  const peerId = getContactUserId(contact)
  if (peerId != null) keys.push(`nickname:user:${peerId}`)
  const username = contactUsername(contact)
  if (username) keys.push(`nickname:username:${username}`)
  if (contact?.id != null) keys.push(`nickname:room:${contact.id}`)
  return keys
}

// Older vaults wrote copies of one edit under the username, user ID and room
// ID. Those two numeric ID spaces can overlap. Attribute legacy copies using
// their username record, including after IndexedDB has deserialised them.
export function createNicknameLookup(data, contacts) {
  const knownPeerIds = new Set()
  const legacyOwners = new Map()
  for (const contact of contacts) {
    const peerId = getContactUserId(contact)
    if (peerId == null) continue
    knownPeerIds.add(String(peerId))
    const entry = data[`@${contactUsername(contact)}`]
    if (entry?.nickname && entry.updatedAt) {
      legacyOwners.set(JSON.stringify([entry.updatedAt, entry.nickname]), String(peerId))
    }
  }
  return (contact) => {
    if (!contact) return ''
    for (const key of getNicknameKeys(contact)) {
      if (Object.hasOwn(data, key)) return data[key]?.nickname?.trim() || ''
    }
    const peerId = getContactUserId(contact)
    const usernameKey = `@${contactUsername(contact)}`
    for (const key of [usernameKey, ...getContactKeys(contact)]) {
      const entry = data[key]
      if (!entry?.nickname?.trim()) continue
      const owner = legacyOwners.get(JSON.stringify([entry.updatedAt, entry.nickname]))
      if (owner != null) {
        if (peerId == null ? key !== usernameKey : String(owner) !== String(peerId)) continue
      } else if (key === String(contact.id) && key !== String(peerId) && knownPeerIds.has(key)) {
        continue
      }
      return entry.nickname.trim()
    }
    return ''
  }
}

// The native incoming-call payload identifies the room. Only its display
// nickname needs to leave the WebView, even when the vault also holds notes.
export function nicknamesByCallRoom(conversations, activeConversation, getNickname) {
  const byRoom = Object.create(null)
  for (const room of [...conversations, activeConversation]) {
    if (!room?.id || room.is_group || room.room_type === 'group' || room.is_system) continue
    const nickname = getNickname(room)
    if (nickname) byRoom[room.id] = nickname
  }
  return byRoom
}
