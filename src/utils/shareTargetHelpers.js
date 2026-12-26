/**
 * Pure, dependency-free helpers for incoming device Share Sheet payloads
 * (Android native Share Intent & PWA Web Share Target).
 */

export const SHARE_TARGET_MAX_FILES = 10
export const SHARE_TARGET_MAX_FILE_BYTES = 60 * 1024 * 1024
export const SHARE_TARGET_MAX_TOTAL_BYTES = 100 * 1024 * 1024

/**
 * Combine optional share title, text, and URL without duplicating text that
 * already contains the URL/title. Safe plain-text only.
 */
export function buildSharedText({ title = '', text = '', url = '' } = {}) {
  const cleanTitle = typeof title === 'string' ? title.trim() : ''
  const cleanText = typeof text === 'string' ? text.trim() : ''
  const cleanUrl = typeof url === 'string' ? url.trim() : ''
  const parts = []
  if (cleanText) {
    parts.push(cleanText)
  } else if (cleanTitle) {
    parts.push(cleanTitle)
  }
  if (cleanUrl) {
    const joined = parts.join(' ')
    if (!joined.includes(cleanUrl)) {
      parts.push(cleanUrl)
    }
  }
  return parts.join('\n').trim()
}

/**
 * Human-readable summary of a shared payload for the recipient picker sheet.
 */
export function summarizeSharedPayload({ files = [], text = '' } = {}) {
  const list = Array.isArray(files) ? files : []
  if (list.length === 0) {
    return text ? 'Shared text or link' : 'Shared item'
  }
  const images = list.filter((f) => String(f?.type || '').startsWith('image/')).length
  const videos = list.filter((f) => String(f?.type || '').startsWith('video/')).length
  const audios = list.filter((f) => String(f?.type || '').startsWith('audio/')).length
  const others = list.length - images - videos - audios
  const segments = []
  if (images > 0) segments.push(`${images} ${images === 1 ? 'photo' : 'photos'}`)
  if (videos > 0) segments.push(`${videos} ${videos === 1 ? 'video' : 'videos'}`)
  if (audios > 0) segments.push(`${audios} ${audios === 1 ? 'audio' : 'audio files'}`)
  if (others > 0) segments.push(`${others} ${others === 1 ? 'file' : 'files'}`)
  return segments.join(' · ')
}

/**
 * Filter & sort picker conversations, keeping out deleted/system/blocked entries.
 */
export function filterShareConversations(conversations = [], query = '', { isSystem, isDeleted } = {}) {
  const needle = String(query || '').trim().toLowerCase()
  const list = Array.isArray(conversations) ? conversations : []
  return list
    .filter((conv) => {
      if (!conv || conv.id == null) return false
      if (isSystem?.(conv)) return false
      if (isDeleted?.(conv)) return false
      if (conv.blocked_by_me || conv.blocked_me) return false
      if (!needle) return true
      const name = String(conv.title || conv.contact_name || conv.other_user?.name || '').toLowerCase()
      const username = String(conv.contact_username || conv.other_user?.username || '').toLowerCase()
      return name.includes(needle) || username.includes(needle)
    })
    .slice()
    .sort((a, b) => {
      const ta = new Date(a?.last_message_time || a?.updated_at || a?.created_at || 0).getTime() || 0
      const tb = new Date(b?.last_message_time || b?.updated_at || b?.created_at || 0).getTime() || 0
      return tb - ta
    })
}
