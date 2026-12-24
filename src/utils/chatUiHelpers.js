/**
 * Pure UI formatting, attachment classification, wallpaper/timer presets, and
 * safe URL helpers extracted from ChatConversation.jsx to keep the page lean
 * and make formatting logic directly unit-testable.
 */

import { sameChatSender } from './messageSender.js'

const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true,
})
const shortDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric',
})
const dividerDateFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
})
const dividerDateWithYearFormatter = new Intl.DateTimeFormat(undefined, {
  weekday: 'short',
  month: 'short',
  day: 'numeric',
  year: 'numeric',
})

export const QUICK_EMOJI_CATEGORIES = [
  {
    name: 'Popular',
    icon: '🔥',
    emojis: ['❤️', '👍', '😂', '🔥', '🙏', '😍', '🎉', '💯', '✨', '👏', '🚀', '⭐', '🥰', '😘', '😎', '🤩'],
  },
  {
    name: 'Smileys',
    icon: '😀',
    emojis: [
      '😀', '😃', '😄', '😁', '😆', '😅', '🤣', '😂', '🙂', '🙃', '😉', '😊',
      '😇', '🥰', '😍', '🤩', '😘', '😗', '😚', '😙', '😋', '😛', '😜', '🤪',
      '😝', '🤑', '🤗', '🤭', '🤫', '🤔', '🤐', '🤨', '😐', '😑', '😶', '😏',
      '😒', '🙄', '😬', '🤥', '😌', '😔', '😪', '🤤', '😴', '😷', '🤒', '🤕',
      '🤢', '🤮', '🤧', '🥵', '🥶', '🥴', '😵', '🤯', '🤠', '🥳', '😎', '🤓',
    ],
  },
  {
    name: 'Gestures',
    icon: '👍',
    emojis: [
      '👍', '👎', '👊', '✊', '🤛', '🤜', '🤞', '✌️', '🤟', '🤘', '👌', '🤏',
      '👈', '👉', '👆', '👇', '☝️', '✋', '🤚', '🖐️', '🖖', '👋', '🤙', '💪',
      '🙏', '🤝', '✍️', '💅', '🤳', '👏', '🙌', '👐',
    ],
  },
  {
    name: 'Hearts & Vibes',
    icon: '❤️',
    emojis: [
      '❤️', '🧡', '💛', '💚', '💙', '💜', '🖤', '🤍', '🤎', '💔', '❣️', '💕',
      '💞', '💓', '💗', '💖', '💘', '💝', '💟', '🔥', '✨', '⭐', '🌟', '💫',
      '💥', '🎉', '🎊', '💯', '✔️', '✅', '⚡', '💎', '👑', '🏆', '🎯', '🚀',
    ],
  },
]

export const isWideChatViewport = () => (
  typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(min-width: 768px)').matches
)

export function formatSafetyFingerprint(roomId, publicKey) {
  const seed = `${roomId || 'room'}-${publicKey || 'e2ee'}`
  let hash = 0
  for (let i = 0; i < seed.length; i++) {
    hash = ((hash << 5) - hash) + seed.charCodeAt(i)
    hash |= 0
  }
  const pos = Math.abs(hash)
  const p1 = String((pos % 9000) + 1000)
  const p2 = String(((pos * 3) % 9000) + 1000)
  const p3 = String(((pos * 7) % 9000) + 1000)
  const p4 = String(((pos * 13) % 9000) + 1000)
  return `${p1}  ${p2}  ${p3}  ${p4}`
}

const VIDEO_EXTENSIONS = new Set(['mp4', 'webm', 'mov', 'm4v', 'avi', 'mkv', '3gp', 'ogv'])
const AUDIO_EXTENSIONS = new Set(['mp3', 'wav', 'ogg', 'm4a', 'aac', 'opus', 'flac'])
const DOCUMENT_EXTENSIONS = new Set([
  'pdf', 'doc', 'docx', 'txt', 'rtf', 'zip', 'rar', '7z',
  'xls', 'xlsx', 'csv', 'ppt', 'pptx', 'odt', 'ods', 'odp',
])

export function getMediaPath(value) {
  if (!value || typeof value !== 'string') return ''
  return value.split('#')[0].split('?')[0]
}

export function getMediaExtension(value) {
  const path = getMediaPath(value)
  if (/^(blob|data):/i.test(path)) return ''
  const name = path.slice(path.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > -1 ? name.slice(dot + 1).toLowerCase() : ''
}

export function getMediaFileName(value, fallback = '') {
  const path = getMediaPath(value)
  const name = path.slice(path.lastIndexOf('/') + 1)
  return name || fallback
}

export function getChatAttachmentKind(m) {
  if (!m || !m.media_url) return 'text'
  const declared = String(m.message_type || '').toLowerCase()
  if (declared === 'deleted') return 'deleted'
  if (declared === 'audio' || declared === 'voice') return 'audio'
  if (declared === 'video') return 'video'
  if (declared === 'document' || declared === 'file') return 'document'
  if (declared === 'image' || declared === 'photo' || declared === 'sticker') return 'image'
  const ext = getMediaExtension(m.media_url)
  if (VIDEO_EXTENSIONS.has(ext)) return 'video'
  if (AUDIO_EXTENSIONS.has(ext)) return 'audio'
  if (DOCUMENT_EXTENSIONS.has(ext)) return 'document'
  return 'image'
}

export function isChatImageMessage(m) {
  return Boolean(m?.media_url && !m.deleted && !m._locked && m.message !== '🔒 [Encrypted Message]' &&
    getChatAttachmentKind(m) === 'image')
}

// Consecutive photos form an album only within one author's reply thread.
// The window applies to each pair of adjacent photos. It is deliberately
// short: photos sent together from the preview sheet commit back-to-back
// (a few seconds apart), while photos sent as separate messages — each with
// its own caption after attaching/previewing — land well outside it and must
// stay separate bubbles instead of merging into one album with joined
// captions.
export const ALBUM_GROUP_WINDOW_MS = 15_000

export function groupChatMessages(items = []) {
  const groups = []
  if (!items?.length) return groups
  for (let i = 0; i < items.length;) {
    const first = items[i++]
    const messages = [first]
    if (isChatImageMessage(first) && !first.view_once) {
      while (i < items.length) {
        const next = items[i]
        if (!isChatImageMessage(next) || next.view_once || !sameChatSender(first, next) ||
            (next.reply_to_id ?? null) !== (first.reply_to_id ?? null)) break
        const gap = Math.abs(new Date(next.created_at) - new Date(items[i - 1].created_at))
        if (gap > ALBUM_GROUP_WINDOW_MS) break
        messages.push(next)
        i++
      }
    }
    groups.push(messages.length > 1
      ? { type: 'album', id: `album-${first.id}`, message: first, lastMessage: messages.at(-1), messages }
      : { type: 'single', id: first.id, message: first, messages })
  }
  return groups
}

export const ATTACHMENT_PLACEHOLDER_CAPTIONS = new Set([
  'Sent an attachment',
  'Sent an image attachment',
  'Sent an audio attachment',
  'Sent a video attachment',
  'Sent a document attachment',
  'Attachment',
])

export function getMeaningfulMessageText(m) {
  if (!m || m.deleted || m.message_type === 'deleted') return ''
  // Location payloads are JSON coordinates, never display text: previews,
  // quotes and search use the Location label instead. Locked copies keep
  // their raw text so the existing decrypt/lock UI still renders.
  if ((m.message_type === 'location' || m.message_type === 'live_location') && !m._locked) return ''
  const raw = typeof m.message === 'string' ? m.message : ''
  if (!raw) return ''
  if ((m.media_url || m.view_once) && ATTACHMENT_PLACEHOLDER_CAPTIONS.has(raw.trim())) {
    return ''
  }
  return raw
}

/**
 * Instant (after-viewing) auto-delete partition: split a room's seen
 * messages into own vs peer ids for deletion when the room is left.
 * Eligibility mirrors the timer engine: confirmed (id > 0), not deleted,
 * created at/after the mode baseline, and present in the seen set.
 * `seenIds` may be a Set or a Map (the engine's seen-timestamps map works).
 */
export function partitionInstantDeleteIds(messages, seenIds, baselineMs, isOwnMessage) {
  const ownIds = []
  const peerIds = []
  if (!Array.isArray(messages) || !seenIds || typeof seenIds.has !== 'function') {
    return { ownIds, peerIds }
  }
  for (const m of messages) {
    if (!m || typeof m.id !== 'number' || m.id <= 0 || m.deleted || m.message_type === 'deleted' || !m.created_at) continue
    if (!seenIds.has(m.id)) continue
    const createdMs = new Date(m.created_at).getTime()
    if (!createdMs || (baselineMs > 0 && createdMs < baselineMs)) continue
    if (isOwnMessage(m)) ownIds.push(m.id)
    else peerIds.push(m.id)
  }
  return { ownIds, peerIds }
}

export function findChatSearchMatches(messages, query) {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  return messages
    .filter((message) => !message?._locked && getMeaningfulMessageText(message).toLowerCase().includes(needle))
    .map((message) => message.id)
}

export function getMessageMediaFallbackLabel(m) {
  if (!m) return ''
  if (m.message_type === 'live_location') return 'Live location'
  if (m.message_type === 'location') return 'Location'
  if (!m.media_url) return ''
  const kind = getChatAttachmentKind(m)
  if (kind === 'image') return 'Photo'
  if (kind === 'audio') return 'Voice note'
  if (kind === 'video') return 'Video'
  if (kind === 'document') return 'Document'
  return 'Attachment'
}

export function sanitizeSafeUrl(url, fallback = '#') {
  if (!url || typeof url !== 'string') return fallback
  const trimmed = url.trim()
  if (/^(https?:\/\/|blob:|\/(?!\/))/i.test(trimmed)) {
    return trimmed
  }
  return fallback
}

export const DISAPPEARING_OPTIONS = [
  { id: 'instant', label: 'Instant — after viewing', subtitle: 'Seen messages disappear the next time you leave and reopen this chat', icon: 'zap' },
  { id: '5m', label: '5 Minutes', subtitle: 'Disappears 5 minutes after sending (great for testing)', icon: 'timer', ms: 5 * 60 * 1000 },
  { id: '1h', label: '1 Hour', subtitle: 'Disappears 1 hour after sending', icon: 'timer', ms: 60 * 60 * 1000 },
  { id: '24h', label: '24 Hours', subtitle: 'Disappears 24 hours after sending', icon: 'timer', ms: 24 * 60 * 60 * 1000 },
  { id: '7d', label: '7 Days', subtitle: 'Disappears 7 days after sending', icon: 'timer', ms: 7 * 24 * 60 * 60 * 1000 },
  { id: '90d', label: '90 Days', subtitle: 'Disappears 90 days after sending', icon: 'timer', ms: 90 * 24 * 60 * 60 * 1000 },
  { id: 'off', label: 'Off', subtitle: 'Messages do not automatically disappear', icon: 'off' },
]

export const MUTE_DURATIONS = [
  { id: '8h', label: '8 Hours', subtitle: 'Silence notifications for work or sleep', durationMs: 8 * 60 * 60 * 1000 },
  { id: '1w', label: '1 Week', subtitle: 'Silence notifications for 7 days', durationMs: 7 * 24 * 60 * 60 * 1000 },
  { id: 'always', label: 'Always', subtitle: 'Silence notifications indefinitely until unmuted', durationMs: null },
]

export function animateReactionTap(button) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
  button.firstElementChild?.animate?.(
    [{ transform: 'scale(1)' }, { transform: 'scale(1.22)' }, { transform: 'scale(1)' }],
    { duration: 200, easing: 'ease-out' }
  )
}

export const CHAT_WALLPAPER_PRESETS = [
  { id: 'default', label: 'Default Theme', subtitle: 'Standard app wallpaper', className: '', previewClass: 'bg-zinc-800' },
  { id: 'doodle', label: 'Starlight Doodle', subtitle: 'Geometric star pattern', className: 'chat-wallpaper-doodle', previewClass: 'bg-[#09090b]' },
  { id: 'midnight', label: 'Midnight Blue', subtitle: 'Deep galaxy navy gradient', className: 'chat-wallpaper-midnight', previewClass: 'bg-gradient-to-br from-blue-950 to-slate-950' },
  { id: 'emerald', label: 'Emerald Forest', subtitle: 'Dark jade & evergreen tone', className: 'chat-wallpaper-emerald', previewClass: 'bg-gradient-to-br from-emerald-950 to-teal-950' },
  { id: 'cyberpunk', label: 'Cyber Violet', subtitle: 'Neon purple & dark amethyst', className: 'chat-wallpaper-cyber', previewClass: 'bg-gradient-to-br from-purple-950 to-indigo-950' },
  { id: 'sunset', label: 'Amber Sunset', subtitle: 'Warm amber glow & bronze', className: 'chat-wallpaper-sunset', previewClass: 'bg-gradient-to-br from-amber-950 to-stone-950' },
  { id: 'crimson', label: 'Velvet Rose', subtitle: 'Dark ruby & crimson velvet', className: 'chat-wallpaper-crimson', previewClass: 'bg-gradient-to-br from-rose-950 to-zinc-950' },
  { id: 'oled', label: 'OLED Jet Black', subtitle: 'Pure black for contrast', className: 'chat-wallpaper-oled', previewClass: 'bg-black' },
]

export function parseUtcDate(isoString) {
  if (!isoString) return null
  let str = String(isoString).trim()
  if (!str) return null
  if (!str.endsWith('Z') && !str.includes('+') && !str.includes('-', 10)) {
    if (/^\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}/.test(str)) {
      str = str.replace(' ', 'T') + 'Z'
    }
  }
  const d = new Date(str)
  return isNaN(d.getTime()) ? null : d
}

export function formatMessageTime(isoString) {
  const d = parseUtcDate(isoString)
  if (!d) return ''
  try {
    return timeFormatter.format(d)
  } catch {
    return ''
  }
}

export function formatTime(isoString) {
  const d = parseUtcDate(isoString)
  if (!d) return ''
  try {
    const now = new Date()
    if (d.toDateString() === now.toDateString()) {
      return timeFormatter.format(d)
    }
    const yesterday = new Date(now)
    yesterday.setDate(now.getDate() - 1)
    if (d.toDateString() === yesterday.toDateString()) {
      return 'Yesterday'
    }
    return shortDateFormatter.format(d)
  } catch {
    return ''
  }
}

export function formatMessageDateDivider(isoString) {
  const d = parseUtcDate(isoString)
  if (!d) return 'Today'
  try {
    const now = new Date()
    if (d.toDateString() === now.toDateString()) {
      return 'Today'
    }
    const yesterday = new Date(now)
    yesterday.setDate(now.getDate() - 1)
    if (d.toDateString() === yesterday.toDateString()) {
      return 'Yesterday'
    }
    const isSameYear = d.getFullYear() === now.getFullYear()
    return (isSameYear ? dividerDateFormatter : dividerDateWithYearFormatter).format(d)
  } catch {
    return 'Today'
  }
}

/**
 * Filter blocked users list by name or @username without mutating source order.
 */
export function filterBlockedUsers(users = [], query = '') {
  const list = Array.isArray(users) ? users.filter((u) => u && u.id != null) : []
  const q = String(query || '').trim().toLowerCase().replace(/^@+/, '')
  if (!q) return list
  return list.filter((u) => {
    const name = String(u.name || '').toLowerCase()
    const username = String(u.username || '').toLowerCase().replace(/^@+/, '')
    return name.includes(q) || username.includes(q)
  })
}
