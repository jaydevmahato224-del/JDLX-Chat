/**
 * Strict allowlist sanitizers for offline/0ms localStorage caches.
 * Keys and secrets (e2e_secret, room_key, contact_public_key, sender_public_key,
 * recipient_public_key, other_user.public_key) and plaintext messages/previews
 * must NEVER be persisted to disk.
 */

export function isTeamSystemIdentity(entry) {
  if (!entry || typeof entry !== 'object') return false
  const role = String(entry.role || entry.other_user?.role || '').trim().toLowerCase()
  const username = String(entry.contact_username || entry.other_user?.username || entry.username || '')
    .trim()
    .toLowerCase()
    .replace(/^@/, '')
  return (
    entry.id === 'jdlx-team' ||
    entry.room_type === 'team_updates' ||
    role === 'team_system' ||
    username === 'jdlx_team'
  )
}

export function isCachedCiphertext(value) {
  if (typeof value !== 'string') return false
  const text = value.trim()
  return text.startsWith('enc:v1:') || text.startsWith('enc:v2:')
}

export function sanitizeCachedMessage(m) {
  if (!m || typeof m !== 'object' || m.deleted || m.message_type === 'deleted') return null
  // Unsent captions are local plaintext even if they start with a cipher prefix.
  if (Number(m.id) < 0) return null
  const raw = isCachedCiphertext(m.raw_message)
    ? m.raw_message
    : (isCachedCiphertext(m.message) ? m.message : null)
  if (!raw) return null

  const cleanReactions = Array.isArray(m.reactions)
    ? m.reactions
        .filter((r) => r && typeof r === 'object' && typeof r.emoji === 'string')
        .map((r) => ({
          emoji: r.emoji,
          count: Number(r.count) || 0,
          mine: Boolean(r.mine),
        }))
    : []

  const isViewOnce = Boolean(Number(m.view_once) || m.view_once_consumed_at)
  return {
    id: m.id,
    room_id: m.room_id,
    user_id: m.user_id ?? null,
    sender_type: m.sender_type || 'user',
    sender_name: m.sender_name || '',
    username: m.username || '',
    media_url: isViewOnce || m.archive_version || /^(blob|data):/i.test(m.media_url) ? null : (m.media_url || null),
    message_type: m.message_type || 'text',
    view_once: isViewOnce ? 1 : 0,
    view_once_consumed_at: m.view_once_consumed_at || null,
    is_read: Number(m.is_read) ? 1 : 0,
    is_delivered: Number(m.is_delivered) ? 1 : 0,
    receipt_hidden: Number(m.receipt_hidden) ? 1 : 0,
    reply_to_id: m.reply_to_id ?? null,
    deleted: Number(m.deleted) ? 1 : 0,
    edited_at: m.edited_at || null,
    created_at: m.created_at || null,
    updated_at: m.updated_at || null,
    reactions: cleanReactions,
    raw_message: raw,
    message: '🔒 [Encrypted Message]',
    is_e2e_encrypted: true,
    _locked: true,
  }
}

// Only the last 50 eligible encrypted rows are persisted. Stop as soon as
// that window is full, even if thousands of older rows are on screen.
export function recentCachedMessages(messages) {
  const recent = []
  for (let i = messages.length - 1; i >= 0 && recent.length < 50; i--) {
    const row = sanitizeCachedMessage(messages[i])
    if (row) recent.push(row)
  }
  return recent.reverse()
}

export function sanitizeCachedConversation(c) {
  if (!c || typeof c !== 'object' || c.id == null || isTeamSystemIdentity(c)) return null

  const cleanOtherUser = c.other_user && typeof c.other_user === 'object'
    ? {
        id: c.other_user.id ?? null,
        name: c.other_user.name ?? null,
        username: c.other_user.username ?? null,
        profile_image: c.other_user.profile_image ?? null,
        bio: c.other_user.bio ?? null,
        is_online: Boolean(c.other_user.is_online),
        last_seen_at: c.other_user.last_seen_at ?? null,
      }
    : null

  const safe = {
    id: c.id,
    room_type: c.room_type || (c.is_group ? 'group' : 'direct'),
    is_group: Boolean(c.is_group || c.room_type === 'group'),
    is_direct: Boolean(c.is_direct ?? (!c.is_group && c.room_type !== 'group')),
    is_system: Boolean(c.is_system),
    other_user: cleanOtherUser,
    contact_name: c.contact_name || '',
    contact_username: c.contact_username || '',
    contact_avatar: c.contact_avatar || null,
    contact_bio: c.contact_bio || '',
    contact_online: Boolean(c.contact_online),
    contact_last_seen: c.contact_last_seen || null,
    contact_joined_at: c.contact_joined_at || null,
    last_message: '',
    last_message_at: c.last_message_at || null,
    last_message_user_id: c.last_message_user_id ?? null,
    last_message_sender_type: c.last_message_sender_type || null,
    last_message_sender_name: c.last_message_sender_name || null,
    last_message_type: c.last_message_type || 'text',
    last_message_is_read: Boolean(c.last_message_is_read),
    unread_count: Number(c.unread_count) || 0,
    cleared_upto_id: Number(c.cleared_upto_id) > 0 ? Number(c.cleared_upto_id) : 0,
    blocked_by_me: Boolean(c.blocked_by_me),
    blocked_me: Boolean(c.blocked_me),
  }

  if (c.legacy_room === true) safe.legacy_room = true
  if (c.allow_legacy_v1 === true) safe.allow_legacy_v1 = true

  if (safe.is_group) {
    safe.member_count = Number(c.member_count) || 0
    if (Array.isArray(c.member_ids)) {
      safe.member_ids = c.member_ids.filter((id) => id != null)
    }
    if (c.creator_id !== undefined) safe.creator_id = c.creator_id
    if (c.is_creator !== undefined) safe.is_creator = Boolean(c.is_creator)
    if (c.my_role !== undefined) safe.my_role = c.my_role || 'member'
    if (c.last_read_id !== undefined) safe.last_read_id = c.last_read_id ?? null
  }

  return safe
}

export function sanitizeCachedFriend(f) {
  if (!f || typeof f !== 'object' || isTeamSystemIdentity(f)) return null
  return {
    request_id: f.request_id ?? null,
    friend_id: f.friend_id ?? null,
    name: f.name ?? '',
    username: f.username ?? '',
    profile_image: f.profile_image ?? null,
    is_online: Number(f.is_online) ? 1 : 0,
  }
}

/**
 * Strict allowlist for the offline display profile snapshot so the app can
 * open saved chats without mobile data (WhatsApp-style). Tokens, secrets,
 * keys, emails, and phone numbers are NEVER persisted here.
 */
export function sanitizeCachedUser(u) {
  if (!u || typeof u !== 'object' || u.id == null) return null
  return {
    id: u.id,
    name: typeof u.name === 'string' ? u.name : '',
    username: typeof u.username === 'string' ? u.username : '',
    profile_image: typeof u.profile_image === 'string' ? u.profile_image : null,
    bio: typeof u.bio === 'string' ? u.bio : '',
    gender: typeof u.gender === 'string' ? u.gender : '',
    role: typeof u.role === 'string' ? u.role : 'user',
    has_key_backup: Boolean(u.has_key_backup),
  }
}

export function parseClearWatermarkHeader(headersOrValue) {
  if (headersOrValue == null) return 0
  const raw = typeof headersOrValue?.get === 'function'
    ? headersOrValue.get('X-Chat-Cleared-Upto')
    : headersOrValue
  const parsed = Number.parseInt(String(raw ?? ''), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
}

export function pruneMessagesByClearWatermark(messages, clearedUptoId) {
  if (!Array.isArray(messages)) return []
  const limit = Number(clearedUptoId) || 0
  if (limit <= 0) return messages
  return messages.filter((m) => {
    if (!m || typeof m !== 'object') return false
    const idNum = Number(m.id)
    // Preserve optimistic / unsent local bubbles (`id <= 0` or non-numeric)
    if (!Number.isFinite(idNum) || idNum <= 0) return true
    return idNum > limit
  })
}
