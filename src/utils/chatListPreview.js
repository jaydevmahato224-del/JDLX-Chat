/**
 * Pure WhatsApp-style chat list last-status preview helpers.
 * Keeps draft, pending/uploading/failed send, reaction, and media caption
 * priority logic framework-free so Node tests can verify every state directly.
 */

const MEDIA_PLACEHOLDER_LABELS = new Set([
  'photo',
  'sent a photo',
  'image',
  'sent an image',
  'video',
  'sent a video',
  'voice note',
  'sent a voice note',
  'audio',
  'document',
  'sent a document',
  'file',
  'location',
  'live location',
  'attachment',
  'sent an attachment',
])

function isRawEncryptedText(value) {
  const s = String(value || '').trim()
  return (
    s.startsWith('enc:v') ||
    s.startsWith('{"v":') ||
    s.startsWith('{"__jdlx_media":')
  )
}

// Search the same information the row is allowed to expose. A locked
// preview must not be discoverable by trying different search terms.
export function matchesChatRow(conv, query, { nickname = '', locked = false } = {}) {
  const q = String(query ?? '').trim().toLowerCase()
  if (!q) return true
  const includes = (value) => typeof value === 'string' && value.toLowerCase().includes(q)
  if ([nickname, conv.contact_name, conv.name, conv.other_user?.name].some(includes)) return true
  const handle = q.replace(/^@/, '')
  if (handle && [conv.contact_username, conv.other_user?.username].some(
    (value) => typeof value === 'string' && value.toLowerCase().includes(handle)
  )) return true
  if (locked || conv.last_message_type === 'deleted') return false
  return [conv.last_message_title, conv.last_message].some((value) => includes(value) && !isRawEncryptedText(value))
}

function truncateSnippet(text, maxLen = 24) {
  const clean = String(text || '').replace(/\s+/g, ' ').trim()
  if (!clean) return ''
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean
}

export function buildReactionTargetLabel(msg) {
  if (!msg) return 'message'
  const type = String(msg.message_type || 'text').toLowerCase()
  if (type === 'image') return 'Photo'
  if (type === 'video') return 'Video'
  if (type === 'audio') return 'Voice note'
  if (type === 'document') return 'Document'
  if (type === 'live_location') return 'Live location'
  if (type === 'location') return 'Location'
  const raw = String(msg.message || '').trim()
  if (!raw || isRawEncryptedText(raw)) return 'message'
  const snippet = truncateSnippet(raw, 24)
  return snippet || 'message'
}

export function findAddedReactionEmoji(prevReactions, nextReactions) {
  const prevMap = new Map()
  for (const r of Array.isArray(prevReactions) ? prevReactions : []) {
    if (!r?.emoji) continue
    prevMap.set(r.emoji, Number(r.count || 0))
  }
  for (const r of Array.isArray(nextReactions) ? nextReactions : []) {
    if (!r?.emoji) continue
    const prevCount = prevMap.get(r.emoji) || 0
    if (Number(r.count || 0) > prevCount) return r.emoji
  }
  return null
}

export function isOptimisticPreviewMessage(msg) {
  if (!msg) return false
  const idNum = Number(msg.id)
  return (
    (Number.isFinite(idNum) && idNum < 0) ||
    Boolean(msg._pending || msg._uploading || msg._failed)
  )
}

export function pickLocalSendStatus(entries) {
  const list = Array.isArray(entries) ? entries.filter(Boolean) : []
  if (!list.length) return null

  const getAt = (item) => Number(item.at || item._sentAt || Date.parse(item.created_at || '') || 0)
  const failed = list.filter((item) => item.kind === 'failed' || item._failed)
  if (failed.length) {
    failed.sort((a, b) => getAt(b) - getAt(a))
    const latest = failed[0]
    const rawText = String(latest.text ?? latest.message ?? '').trim()
    return {
      kind: 'failed',
      id: latest.id,
      messageType: latest.messageType || latest.message_type || 'text',
      text: isRawEncryptedText(rawText) ? '' : truncateSnippet(rawText, 40),
      isUploading: false,
      at: getAt(latest),
    }
  }

  const sending = list.filter(
    (item) => item.kind === 'sending' || item._pending || item._uploading
  )
  if (sending.length) {
    sending.sort((a, b) => getAt(b) - getAt(a))
    const latest = sending[0]
    const rawText = String(latest.text ?? latest.message ?? '').trim()
    return {
      kind: 'sending',
      id: latest.id,
      messageType: latest.messageType || latest.message_type || 'text',
      text: isRawEncryptedText(rawText) ? '' : truncateSnippet(rawText, 40),
      isUploading: Boolean(latest.isUploading || latest._uploading),
      at: getAt(latest),
    }
  }

  return null
}

export function getMediaPreviewCaption(lastMessage, lastMessageType, placeholders = null) {
  const type = String(lastMessageType || 'text').toLowerCase()
  const raw = String(lastMessage || '').trim()
  const lower = raw.toLowerCase()
  const isPlaceholder =
    !raw ||
    MEDIA_PLACEHOLDER_LABELS.has(lower) ||
    Boolean(placeholders && placeholders.has(raw)) ||
    isRawEncryptedText(raw)

  if (type === 'audio') {
    return { label: isPlaceholder ? 'Voice note' : raw, hasCaption: !isPlaceholder }
  }
  if (type === 'image') {
    return { label: isPlaceholder ? 'Photo' : raw, hasCaption: !isPlaceholder }
  }
  if (type === 'video') {
    return { label: isPlaceholder ? 'Video' : raw, hasCaption: !isPlaceholder }
  }
  if (type === 'document') {
    return { label: isPlaceholder ? 'Document' : raw, hasCaption: !isPlaceholder }
  }
  if (type === 'live_location') {
    return { label: 'Live location', hasCaption: false }
  }
  if (type === 'location') {
    return { label: 'Location', hasCaption: false }
  }
  return { label: raw, hasCaption: !isPlaceholder }
}

/**
 * Resolves the exact WhatsApp-style subtitle state under a contact's name.
 * Strict privacy: locked rooms never expose drafts, send errors, reactions, or captions.
 */
export function resolveChatRowPreview({
  conv,
  isRowLocked = false,
  isPeerTypingThisRoom = false,
  hasDraft = false,
  roomDraft = '',
  localStatus = null,
  lastReaction = null,
  placeholders = null,
} = {}) {
  if (isRowLocked) {
    return { kind: 'locked', label: 'Locked chat' }
  }
  if (isPeerTypingThisRoom) {
    return { kind: 'typing' }
  }
  const cleanDraft = String(roomDraft || '').trim()
  if (hasDraft && cleanDraft) {
    return { kind: 'draft', label: cleanDraft }
  }
  if (localStatus?.kind === 'failed') {
    const type = String(localStatus.messageType || 'text').toLowerCase()
    const fallback = type === 'image'
      ? 'Photo'
      : type === 'video'
        ? 'Video'
        : type === 'audio'
          ? 'Voice note'
          : type === 'document'
            ? 'Document'
            : ''
    const detail = localStatus.text || fallback
    return {
      kind: 'failed',
      label: detail ? `Not sent · ${detail}` : 'Not sent',
    }
  }
  if (localStatus?.kind === 'sending') {
    const type = String(localStatus.messageType || 'text').toLowerCase()
    const mediaLabel = type === 'image'
      ? (localStatus.isUploading ? 'Uploading photo…' : 'Sending photo…')
      : type === 'video'
        ? (localStatus.isUploading ? 'Uploading video…' : 'Sending video…')
        : type === 'audio'
          ? (localStatus.isUploading ? 'Uploading voice note…' : 'Sending voice note…')
          : type === 'document'
            ? (localStatus.isUploading ? 'Uploading document…' : 'Sending document…')
            : ''
    return {
      kind: 'sending',
      isUploading: Boolean(localStatus.isUploading),
      label: mediaLabel || localStatus.text || 'Sending…',
    }
  }

  const lastMsgAtMs = conv?.last_message_at ? Date.parse(conv.last_message_at) : 0
  if (
    lastReaction?.emoji &&
    (!Number.isFinite(lastMsgAtMs) || !lastMsgAtMs || Number(lastReaction.at || 0) >= lastMsgAtMs)
  ) {
    const actor = lastReaction.isMine ? 'You reacted' : 'Reacted'
    const target = lastReaction.targetLabel || 'message'
    return {
      kind: 'reaction',
      emoji: lastReaction.emoji,
      label: `${actor} ${lastReaction.emoji} to "${target}"`,
    }
  }

  const type = String(conv?.last_message_type || 'text').toLowerCase()
  const raw = String(conv?.last_message || '').trim()

  if (type === 'deleted') {
    return { kind: 'deleted', label: 'This message was deleted' }
  }
  if (type === 'audio' || type === 'image' || type === 'video' || type === 'document' || type === 'live_location' || type === 'location') {
    const info = getMediaPreviewCaption(raw, type, placeholders)
    return { kind: type, label: info.label, hasCaption: info.hasCaption }
  }
  if (raw && placeholders && placeholders.has(raw)) {
    return { kind: 'attachment', label: 'Attachment' }
  }
  if (raw) {
    return { kind: 'text', label: conv.last_message }
  }
  return { kind: 'empty', label: 'No messages yet' }
}
