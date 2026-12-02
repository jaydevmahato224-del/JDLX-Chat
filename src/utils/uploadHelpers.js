const MIME_EXT_MAP = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'application/pdf': 'pdf',
}

const KIND_DEFAULT_EXT = {
  image: 'jpg',
  avatar: 'jpg',
  video: 'mp4',
  audio: 'm4a',
  document: 'pdf',
}

const VALID_UPLOAD_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif',
  'mp4', 'webm', 'm4a', 'mp3', 'ogg', 'aac',
  'pdf',
])

/**
 * Guarantee an ASCII stem + valid extension so Werkzeug's `secure_filename()`
 * never strips Unicode/emoji names down to a dotless extension (e.g. "jpg")
 * or empty string and triggers HTTP 400 "Invalid file name".
 */
export function normalizeUploadFilename(file, kind = 'image') {
  const rawName = String(file?.name || '').trim()
  const mimeType = String(file?.type || '').split(';')[0].trim().toLowerCase()

  let rawStem = ''
  let rawExt = ''
  const dotIdx = rawName.lastIndexOf('.')
  if (dotIdx > 0 && dotIdx < rawName.length - 1) {
    rawStem = rawName.slice(0, dotIdx)
    rawExt = rawName.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, '')
  } else {
    rawStem = rawName
  }

  let ext = rawExt && VALID_UPLOAD_EXTENSIONS.has(rawExt) ? rawExt : ''
  if (!ext && MIME_EXT_MAP[mimeType]) {
    ext = MIME_EXT_MAP[mimeType]
  }
  if (!ext) {
    ext = KIND_DEFAULT_EXT[kind] || 'jpg'
  }

  const cleanStem = rawStem
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64)

  const stem = cleanStem || `chat_${kind || 'file'}`
  return `${stem}.${ext}`
}

/**
 * Determine whether retrying a failed message needs a file re-upload ('upload')
 * or only re-submitting the chat message payload ('message').
 */
export function classifyRetryStrategy(msg) {
  if (!msg) return 'none'
  const mediaUrl = typeof msg.media_url === 'string' ? msg.media_url : ''
  const hasUploadedUrl = Boolean(mediaUrl && !mediaUrl.startsWith('blob:'))
  if (msg._uploadFailed || (msg._rawFile && !hasUploadedUrl)) {
    return 'upload'
  }
  return 'message'
}
