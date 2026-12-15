/**
 * Pure formatting, classification, and safety helpers for WhatsApp-style
 * Manage Storage across both Android APK and Web/PWA builds.
 */

export const LARGE_FILE_THRESHOLD_BYTES = 1024 * 1024 // 1 MB

export const PROTECTED_IDB_DATABASES = Object.freeze([
  'jdlx-chat-e2ee',
  'jdlx-chat-sw-meta',
  'jdlx-chat-local-vault',
])

export function formatStorageBytes(rawBytes) {
  const bytes = Number(rawBytes)
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb < 10 ? kb.toFixed(1) : Math.round(kb)} KB`
  const mb = kb / 1024
  if (mb < 1024) return `${mb < 100 ? mb.toFixed(1) : Math.round(mb)} MB`
  const gb = mb / 1024
  return `${gb.toFixed(2)} GB`
}

/**
 * Only disposable warm-start localStorage caches may ever be cleared by cache cleanup.
 * Auth hints, E2EE pin markers, delivery watermarks, app lock, and settings stay intact.
 */
export function isDisposableChatCacheKey(key, uid) {
  if (!key || !uid) return false
  const idStr = String(uid)
  return (
    key === `jdlx_chat_cache_convs_${idStr}` ||
    key === `jdlx_chat_cache_friends_${idStr}` ||
    key.startsWith(`jdlx_chat_cache_msgs_${idStr}_`)
  )
}

export function isProtectedIndexedDbName(dbName) {
  return PROTECTED_IDB_DATABASES.includes(String(dbName || ''))
}

export function computeStorageSegments({
  mediaFilesBytes = 0,
  messagesBytes = 0,
  appCacheBytes = 0,
  protectedVaultBytes = 0,
} = {}) {
  const media = Math.max(0, Number(mediaFilesBytes) || 0)
  const messages = Math.max(0, Number(messagesBytes) || 0)
  const cache = Math.max(0, Number(appCacheBytes) || 0)
  const vault = Math.max(0, Number(protectedVaultBytes) || 0)
  const total = media + messages + cache + vault

  const pct = (val) => {
    if (total <= 0 || val <= 0) return 0
    return Math.max(2, Math.round((val / total) * 1000) / 10)
  }

  return {
    totalBytes: total,
    segments: [
      { id: 'media', label: 'Media & Files', bytes: media, percent: pct(media) },
      { id: 'messages', label: 'Chat Archive', bytes: messages, percent: pct(messages) },
      { id: 'cache', label: 'App Cache', bytes: cache, percent: pct(cache) },
      { id: 'vault', label: 'Protected Vault', bytes: vault, percent: pct(vault) },
    ],
  }
}

export function buildChatStorageList({
  conversations = [],
  byRoom = {},
  resolveName = null,
} = {}) {
  const seen = new Set()
  const rows = []

  for (const conv of Array.isArray(conversations) ? conversations : []) {
    if (!conv || conv.id == null) continue
    if (conv.id === 'jdlx-team' || conv.room_type === 'team_updates') continue
    const roomId = String(conv.id)
    if (seen.has(roomId)) continue
    seen.add(roomId)

    const stats = byRoom[roomId] || {}
    const title = (typeof resolveName === 'function' ? resolveName(conv) : '') ||
      conv.contact_name ||
      conv.name ||
      (conv.contact_username ? `@${conv.contact_username}` : `Chat #${roomId}`)

    rows.push({
      roomId,
      conversation: conv,
      title,
      avatar: conv.contact_avatar || conv.other_user?.profile_image || null,
      isGroup: Boolean(conv.is_group || conv.room_type === 'group'),
      messageCount: Number(stats.messageCount) || 0,
      messageBytes: Number(stats.messageBytes) || 0,
      fileCount: Number(stats.fileCount) || 0,
      fileBytes: Number(stats.fileBytes) || 0,
      totalBytes: Number(stats.totalBytes) || 0,
      lastMessageAt: conv.last_message_at || '',
    })
  }

  for (const [roomId, stats] of Object.entries(byRoom || {})) {
    if (seen.has(roomId) || !stats || !(Number(stats.totalBytes) > 0)) continue
    rows.push({
      roomId,
      conversation: null,
      title: `Archived Chat #${roomId}`,
      avatar: null,
      isGroup: false,
      messageCount: Number(stats.messageCount) || 0,
      messageBytes: Number(stats.messageBytes) || 0,
      fileCount: Number(stats.fileCount) || 0,
      fileBytes: Number(stats.fileBytes) || 0,
      totalBytes: Number(stats.totalBytes) || 0,
      lastMessageAt: '',
    })
  }

  rows.sort((a, b) => {
    if (b.totalBytes !== a.totalBytes) return b.totalBytes - a.totalBytes
    if (b.fileCount !== a.fileCount) return b.fileCount - a.fileCount
    if (b.messageCount !== a.messageCount) return b.messageCount - a.messageCount
    return String(b.lastMessageAt || '').localeCompare(String(a.lastMessageAt || ''))
  })
  return rows
}

export function filterStorageMediaItems(
  items = [],
  { filter = 'all', search = '', thresholdBytes = LARGE_FILE_THRESHOLD_BYTES } = {}
) {
  const query = String(search || '').trim().toLowerCase()
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (!item) return false
    if (filter === 'large' && (Number(item.bytes) || 0) < thresholdBytes) return false
    if (filter === 'apk_private' && item.source !== 'apk_private') return false
    if (filter === 'archive' && item.source !== 'archive') return false
    if (!query) return true
    const haystack = [item.fileName, item.chatTitle, item.senderName, item.messageType]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
    return haystack.includes(query)
  })
}
