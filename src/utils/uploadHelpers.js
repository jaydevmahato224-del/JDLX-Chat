const MIME_EXT_MAP = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heic',
  'video/mp4': 'mp4',
  'video/webm': 'webm',
  'video/quicktime': 'mov',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/m4a': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'application/pdf': 'pdf',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-zip': 'zip',
  'application/zip-compressed': 'zip',
  'multipart/x-zip': 'zip',
}

const KIND_DEFAULT_EXT = {
  image: 'jpg',
  avatar: 'jpg',
  video: 'mp4',
  audio: 'm4a',
  document: 'pdf',
}

// Count-based send limits: how many files of a kind one message may carry.
// Per-file sizes stay as high safety ceilings only (see CHAT_UPLOAD_LIMITS_MB
// and the backend caps) so normal photos/videos are never size-rejected.
export const MAX_IMAGE_BATCH_COUNT = 30
export const MAX_VIDEO_BATCH_COUNT = 5

export const CHAT_UPLOAD_LIMITS_MB = {
  image: 32,
  avatar: 15,
  audio: 15,
  video: 32,
  document: 20,
}

const VALID_UPLOAD_EXTENSIONS = new Set([
  'jpg', 'jpeg', 'png', 'webp', 'gif', 'avif', 'heic', 'heif',
  'mp4', 'webm', 'mov', 'm4a', 'mp3', 'ogg', 'aac',
  'pdf', 'zip',
])

const HEIC_FTYP_BRANDS = new Set([
  'heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'hevm', 'hevs', 'mif1', 'msf1',
])

const EXT_KIND_MAP = {
  jpg: 'image',
  jpeg: 'image',
  png: 'image',
  webp: 'image',
  gif: 'image',
  avif: 'image',
  heic: 'image',
  heif: 'image',
  mp3: 'audio',
  m4a: 'audio',
  ogg: 'audio',
  aac: 'audio',
  wav: 'audio',
  mp4: 'video',
  m4v: 'video',
  mov: 'video',
  webm: 'video',
  pdf: 'document',
  zip: 'document',
}

const MIME_KIND_MAP = {
  'image/jpeg': 'image',
  'image/jpg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'image/gif': 'image',
  'image/avif': 'image',
  'image/heic': 'image',
  'image/heif': 'image',
  'audio/mpeg': 'audio',
  'audio/mp3': 'audio',
  'audio/mp4': 'audio',
  'audio/m4a': 'audio',
  'audio/x-m4a': 'audio',
  'audio/aac': 'audio',
  'audio/ogg': 'audio',
  'audio/wav': 'audio',
  'audio/x-wav': 'audio',
  'audio/webm': 'audio',
  'video/mp4': 'video',
  'video/quicktime': 'video',
  'video/x-m4v': 'video',
  'video/webm': 'video',
  'application/pdf': 'document',
  'application/zip': 'document',
  'application/x-zip-compressed': 'document',
  'application/x-zip': 'document',
  'application/zip-compressed': 'document',
  'multipart/x-zip': 'document',
}

function bytesMatch(bytes, sig, offset = 0) {
  if (!bytes || bytes.length < offset + sig.length) return false
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false
  }
  return true
}

function asciiAt(bytes, offset, len) {
  if (!bytes || bytes.length < offset + len) return ''
  let out = ''
  for (let i = 0; i < len; i += 1) out += String.fromCharCode(bytes[offset + i])
  return out
}

function isZipMagicHeader(bytes) {
  if (!bytes || bytes.length < 4) return false
  return (
    bytesMatch(bytes, [0x50, 0x4b, 0x03, 0x04]) || // local file header
    bytesMatch(bytes, [0x50, 0x4b, 0x05, 0x06]) || // empty archive EOCD
    bytesMatch(bytes, [0x50, 0x4b, 0x07, 0x08])    // spanned archive descriptor
  )
}

function isPdfMagicHeader(bytes) {
  return asciiAt(bytes, 0, 5) === '%PDF-'
}

function hasDangerousMagicHeader(bytes) {
  if (!bytes || bytes.length < 2) return false
  // Windows PE / .exe / .dll ("MZ")
  if (bytes[0] === 0x4d && bytes[1] === 0x5a) return true
  // ELF executable ("\x7FELF")
  if (bytesMatch(bytes, [0x7f, 0x45, 0x4c, 0x46])) return true
  // Mach-O executables / fat binaries
  if (
    bytesMatch(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    bytesMatch(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    bytesMatch(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    bytesMatch(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    bytesMatch(bytes, [0xca, 0xfe, 0xba, 0xbe])
  ) {
    return true
  }
  // Scripts / markup (`<!doctype`, `<html`, `<svg`, `<?php`, shebang `#!`)
  if (bytes[0] === 0x23 && bytes[1] === 0x21) return true
  const headText = asciiAt(bytes, 0, Math.min(bytes.length, 32)).trimStart().toLowerCase()
  if (
    headText.startsWith('<!doctype') ||
    headText.startsWith('<html') ||
    headText.startsWith('<svg') ||
    headText.startsWith('<?xml') ||
    headText.startsWith('<?php') ||
    headText.startsWith('<script')
  ) {
    return true
  }
  return false
}

export async function readFileHeaderBytes(file, maxBytes = 32) {
  if (!file) return new Uint8Array(0)
  try {
    if (typeof file.slice === 'function') {
      const sliced = file.slice(0, maxBytes)
      if (typeof sliced.arrayBuffer === 'function') {
        return new Uint8Array(await sliced.arrayBuffer())
      }
    }
    if (typeof file.arrayBuffer === 'function') {
      const buf = await file.arrayBuffer()
      return new Uint8Array(buf.slice(0, maxBytes))
    }
  } catch {
    return new Uint8Array(0)
  }
  return new Uint8Array(0)
}

export function sniffChatFileHeader(bytes, expectedKind = null) {
  if (!bytes || bytes.length < 3 || hasDangerousMagicHeader(bytes)) return null

  // Images
  if (bytesMatch(bytes, [0xff, 0xd8, 0xff])) return 'image' // JPEG
  if (bytesMatch(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image' // PNG
  if (asciiAt(bytes, 0, 6) === 'GIF87a' || asciiAt(bytes, 0, 6) === 'GIF89a') return 'image' // GIF
  if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WEBP') return 'image' // WEBP

  // PDF Document (`%PDF-`)
  if (isPdfMagicHeader(bytes)) return 'document'

  // ZIP Archive (`PK\x03\x04`, empty `PK\x05\x06`, spanned `PK\x07\x08`) — only
  // accepted when the caller explicitly expects a document attachment so
  // archives can never disguise themselves as images, videos, or audio.
  if (isZipMagicHeader(bytes)) {
    return expectedKind === 'document' ? 'document' : null
  }

  // RIFF WAVE audio
  if (asciiAt(bytes, 0, 4) === 'RIFF' && asciiAt(bytes, 8, 4) === 'WAVE') return 'audio'
  // Ogg audio/video
  if (asciiAt(bytes, 0, 4) === 'OggS') return 'audio'
  // MP3 ID3 tag or MPEG frame sync
  if (asciiAt(bytes, 0, 3) === 'ID3') return 'audio'
  if (bytes[0] === 0xff && (bytes[1] === 0xfb || bytes[1] === 0xf3 || bytes[1] === 0xf2 || bytes[1] === 0xe3)) return 'audio'
  // ADTS AAC (`FF F1` / `FF F9`)
  if (bytes[0] === 0xff && (bytes[1] === 0xf1 || bytes[1] === 0xf9)) return 'audio'

  // WebM / Matroska EBML (`1A 45 DF A3`) — shared by WebM audio & video
  if (bytesMatch(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    return expectedKind === 'audio' ? 'audio' : 'video'
  }

  // ISO Base Media File still images first: AVIF and HEIC/HEIF share the
  // ftyp box with MP4/MOV, so the major brand must be checked before the
  // generic video branch below would claim them.
  if (asciiAt(bytes, 4, 4) === 'ftyp') {
    const brand = asciiAt(bytes, 8, 4)
    if (brand === 'avif' || brand === 'avis' || HEIC_FTYP_BRANDS.has(brand)) return 'image'
    if (brand === 'qt  ') return 'video'
  }

  // ISO Base Media File (`ftyp` at offset 4) — MP4 / M4V / MOV / M4A
  if (asciiAt(bytes, 4, 4) === 'ftyp' || asciiAt(bytes, 4, 4) === 'moov' || asciiAt(bytes, 4, 4) === 'wide') {
    const majorBrand = asciiAt(bytes, 8, 4)
    if (majorBrand === 'M4A ' || expectedKind === 'audio') return 'audio'
    return 'video'
  }

  return null
}

/**
 * Validates file type (strict extension + MIME + magic-byte header) and size limit
 * before client compression, previewing, or uploading to the server.
 */
export async function validateChatUploadFile(file, { allowedKinds = null } = {}) {
  if (!file || (typeof file.size === 'number' && file.size <= 0)) {
    return { ok: false, error: 'Selected file is empty or unreadable.' }
  }

  const rawName = String(file.name || '').trim()
  const dotIdx = rawName.lastIndexOf('.')
  const ext = dotIdx > 0 ? rawName.slice(dotIdx + 1).toLowerCase() : ''
  const mime = String(file.type || '').split(';')[0].trim().toLowerCase()

  // Android/Linux/some browsers label .zip files as application/octet-stream.
  // Allow that generic MIME strictly for .zip; magic-byte validation below
  // still verifies a real ZIP header.
  const isGenericZipMime = ext === 'zip' && mime === 'application/octet-stream'
  const kindFromMime = mime ? (isGenericZipMime ? 'document' : (MIME_KIND_MAP[mime] || null)) : null
  const kindFromExt = ext ? EXT_KIND_MAP[ext] || null : null

  if (mime && !kindFromMime) {
    return { ok: false, error: `Unsupported file type (${mime}).` }
  }
  if (ext && !kindFromExt) {
    return { ok: false, error: `Unsupported file extension (.${ext}).` }
  }

  const declaredKind = (ext === 'webm' && kindFromMime === 'audio')
    ? 'audio'
    : (kindFromExt || kindFromMime)

  if (!declaredKind) {
    return { ok: false, error: 'Only JPG, PNG, WebP, GIF, AVIF, HEIC, MP4, MOV, WebM, audio, PDF, or ZIP files are allowed.' }
  }
  if (kindFromMime && kindFromExt && kindFromMime !== kindFromExt && !(ext === 'webm' && (kindFromMime === 'audio' || kindFromMime === 'video'))) {
    return { ok: false, error: 'File type does not match its filename extension.' }
  }
  if (Array.isArray(allowedKinds) && allowedKinds.length > 0 && !allowedKinds.includes(declaredKind)) {
    return { ok: false, error: `Expected ${allowedKinds.join('/')} file, got ${declaredKind}.` }
  }

  const headerBytes = await readFileHeaderBytes(file, 32)
  const sniffedKind = sniffChatFileHeader(headerBytes, declaredKind)
  if (!sniffedKind || sniffedKind !== declaredKind) {
    return {
      ok: false,
      error: `File contents of "${rawName || 'attachment'}" do not match a valid ${declaredKind} file.`,
    }
  }
  if (declaredKind === 'document') {
    const expectsZip = ext === 'zip' || (!ext && MIME_EXT_MAP[mime] === 'zip')
    const expectsPdf = ext === 'pdf' || (!ext && mime === 'application/pdf')
    if (expectsZip && !isZipMagicHeader(headerBytes)) {
      return {
        ok: false,
        error: `File contents of "${rawName || 'attachment'}" do not match a valid ZIP archive.`,
      }
    }
    if (expectsPdf && !isPdfMagicHeader(headerBytes)) {
      return {
        ok: false,
        error: `File contents of "${rawName || 'attachment'}" do not match a valid PDF document.`,
      }
    }
  }

  const limitMb = CHAT_UPLOAD_LIMITS_MB[declaredKind] || 15
  if (typeof file.size === 'number' && file.size > limitMb * 1024 * 1024) {
    const label = declaredKind.charAt(0).toUpperCase() + declaredKind.slice(1)
    const sizeMb = Math.max(limitMb + 1, Math.round(file.size / (1024 * 1024)))
    const hint = declaredKind === 'image'
      ? `This photo is ${sizeMb} MB — photos up to ${limitMb} MB can be sent. Tap Compress to shrink it and send.`
      : declaredKind === 'video'
        ? `This video is ${sizeMb} MB — videos up to ${limitMb} MB can be sent. Choose a smaller video, or trim this one.`
        : `This ${label.toLowerCase()} is ${sizeMb} MB — please choose a file up to ${limitMb} MB.`
    return { ok: false, error: hint, oversized: true, kind: declaredKind }
  }

  return { ok: true, kind: declaredKind }
}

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
 * Extracts pasted File objects from a ClipboardEvent's DataTransfer across
 * browsers and OS file managers. Prefers `clipboardData.files` (which reliably
 * preserves real filenames like `notes.zip` on Linux/Windows/macOS) and falls
 * back to `clipboardData.items` for screenshot blobs. Returns `[]` for text-only
 * clipboard payloads so normal text pasting is never intercepted.
 */
export function extractPastedFiles(clipboardData, now = Date.now()) {
  if (!clipboardData) return []
  const rawFiles = []

  if (clipboardData.files && clipboardData.files.length > 0) {
    for (let i = 0; i < clipboardData.files.length; i += 1) {
      const f = clipboardData.files[i]
      if (f) rawFiles.push(f)
    }
  } else if (clipboardData.items && clipboardData.items.length > 0) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i]
      if (item?.kind === 'file' && typeof item.getAsFile === 'function') {
        const f = item.getAsFile()
        if (f) rawFiles.push(f)
      }
    }
  }

  return rawFiles.map((file, idx) => {
    const type = String(file.type || '')
    const name = String(file.name || '').trim()
    if (type.startsWith('image/') && !name && typeof File === 'function') {
      const ext = MIME_EXT_MAP[type.split(';')[0].trim().toLowerCase()] || 'png'
      const suffix = idx > 0 ? `_${idx}` : ''
      return new File([file], `screenshot_${now}${suffix}.${ext}`, { type })
    }
    return file
  })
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
