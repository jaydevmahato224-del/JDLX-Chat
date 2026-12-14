const MIME_TO_EXTENSION = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/avif': 'avif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/gif': 'gif',
  'image/svg+xml': 'svg',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/ogg': 'ogg',
  'audio/webm': 'webm',
  'application/json': 'json',
  'text/plain': 'txt',
}

export function extensionFromMimeType(mimeType) {
  const normalized = String(mimeType || '').split(';')[0].trim().toLowerCase()
  return MIME_TO_EXTENSION[normalized] || ''
}

export function sanitizeDownloadFilename(rawName, fallback = 'JDLX_File') {
  const leaf = String(rawName || '')
    .split(/[\\/]/)
    .pop()
    ?.trim() || ''
  const cleaned = leaf
    .replace(/[^A-Za-z0-9._-]+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
  if (!cleaned) return fallback
  if (cleaned.length <= 120) return cleaned
  const dotIdx = cleaned.lastIndexOf('.')
  if (dotIdx > 0 && cleaned.length - dotIdx <= 12) {
    const ext = cleaned.slice(dotIdx)
    return `${cleaned.slice(0, 120 - ext.length)}${ext}`
  }
  return cleaned.slice(0, 120)
}

export function extractRawFilenameFromUrl(rawUrl) {
  const str = String(rawUrl || '').trim()
  if (!str || /^(blob|data):/i.test(str)) return ''
  const [withoutHash] = str.split('#')
  const [pathOnly] = withoutHash.split('?')
  const segment = pathOnly.split('/').filter(Boolean).pop() || ''
  if (!segment) return ''
  try {
    return decodeURIComponent(segment)
  } catch {
    return segment
  }
}

export function inferDownloadFilename({
  url,
  customName = '',
  mimeType = '',
  fallbackPrefix = 'JDLX_Media',
  timestampTag = '',
} = {}) {
  const mimeExt = extensionFromMimeType(mimeType)
  if (customName && String(customName).trim()) {
    const cleanCustom = sanitizeDownloadFilename(customName, fallbackPrefix)
    if (/\.[A-Za-z0-9]{2,8}$/.test(cleanCustom)) return cleanCustom
    const urlLeaf = extractRawFilenameFromUrl(url)
    const urlExtMatch = urlLeaf.match(/\.([A-Za-z0-9]{2,8})$/)
    const ext = mimeExt || (urlExtMatch ? urlExtMatch[1].toLowerCase() : '')
    return ext ? `${cleanCustom}.${ext}` : cleanCustom
  }

  const rawLeaf = extractRawFilenameFromUrl(url)
  const strippedLeaf = rawLeaf.replace(/^chat_[a-f0-9]{8,}_/i, '')
  const urlExtMatch = strippedLeaf.match(/\.([A-Za-z0-9]{2,8})$/)
  const ext = (urlExtMatch ? urlExtMatch[1].toLowerCase() : '') || mimeExt || 'jpg'

  const baseStem = urlExtMatch ? strippedLeaf.slice(0, -urlExtMatch[0].length) : strippedLeaf
  const cleanStem = sanitizeDownloadFilename(baseStem, '')
  const isGenericStem = !cleanStem || /^(image|photo|blob|file|download|media)$/i.test(cleanStem)
  if (!isGenericStem) {
    return sanitizeDownloadFilename(`${cleanStem}.${ext}`)
  }

  const tag = timestampTag || new Date().toISOString().replace(/[-:T.]/g, '').slice(0, 14)
  return sanitizeDownloadFilename(`${fallbackPrefix}_${tag}.${ext}`)
}

export function isBackendMediaPathUrl(rawUrl) {
  const str = String(rawUrl || '').trim()
  if (!str || /^(blob|data):/i.test(str)) return false
  try {
    const parsed = /^https?:\/\//i.test(str) ? new URL(str) : new URL(str, 'https://placeholder.local')
    return (
      parsed.pathname.includes('/static/uploads/') ||
      parsed.pathname.includes('/api/media-proxy/')
    )
  } catch {
    return false
  }
}

/**
 * Adds `?download=1&filename=...` only to first-party backend upload/proxy URLs
 * so third-party pre-signed CDN links keep their query signatures intact.
 */
export function buildForcedDownloadUrl(rawUrl, filename = '') {
  const str = String(rawUrl || '').trim()
  if (!isBackendMediaPathUrl(str)) return str
  try {
    const isAbsolute = /^https?:\/\//i.test(str)
    const parsed = isAbsolute ? new URL(str) : new URL(str, 'https://placeholder.local')
    parsed.searchParams.set('download', '1')
    if (filename) {
      parsed.searchParams.set('filename', sanitizeDownloadFilename(filename))
    }
    if (isAbsolute) return parsed.toString()
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return str
  }
}

function stripMediaSignature(rawUrl) {
  const str = String(rawUrl || '').trim()
  if (!str || !isBackendMediaPathUrl(str)) return ''
  try {
    const isAbsolute = /^https?:\/\//i.test(str)
    const parsed = isAbsolute ? new URL(str) : new URL(str, 'https://placeholder.local')
    if (!parsed.searchParams.has('m')) return ''
    parsed.searchParams.delete('m')
    if (isAbsolute) return parsed.toString()
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return ''
  }
}

export function buildDownloadFetchCandidates(resolvedUrl, proxyUrl = '') {
  const seen = new Set()
  const out = []
  for (const item of [resolvedUrl, stripMediaSignature(resolvedUrl), proxyUrl, stripMediaSignature(proxyUrl)]) {
    const clean = String(item || '').trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

export const DOWNLOAD_DESTINATION_KEY = 'jdlx_download_destination'

function safeLocalStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

/**
 * Downloaded-media destination preference: 'gallery' (default, saved into
 * the system Gallery's JDLX Chat folder on Android) or 'app' (kept inside
 * JDLX Chat's own files). Unknown/missing values read as 'gallery' so the
 * default experience always lands in Gallery.
 */
export function readDownloadDestination(storage = safeLocalStorage()) {
  try {
    return storage?.getItem(DOWNLOAD_DESTINATION_KEY) === 'app' ? 'app' : 'gallery'
  } catch {
    return 'gallery'
  }
}

export function writeDownloadDestination(destination, storage = safeLocalStorage()) {
  const dest = destination === 'app' ? 'app' : 'gallery'
  try {
    storage?.setItem(DOWNLOAD_DESTINATION_KEY, dest)
  } catch {
    /* storage unavailable: caller still gets the normalized value */
  }
  return dest
}

export function isValidDownloadedBlob(blob, contentType = '', expectedExt = '') {
  if (!blob || !(blob.size > 0)) return false
  const normalizedType = String(contentType || blob.type || '').split(';')[0].trim().toLowerCase()
  if (normalizedType === 'text/html' || normalizedType === 'application/xhtml+xml') {
    return String(expectedExt || '').toLowerCase() === 'html'
  }
  return true
}

/**
 * Decode a `data:` URI into a Blob purely in JS (no `fetch()` or CSP needed).
 */
export function dataUrlToBlob(dataUrl) {
  const raw = String(dataUrl || '')
  if (!/^data:/i.test(raw)) return null
  const commaIdx = raw.indexOf(',')
  if (commaIdx < 0) return null
  const header = raw.slice(5, commaIdx)
  const payload = raw.slice(commaIdx + 1)
  const parts = header.split(';').filter(Boolean)
  const mimeType = parts[0] && parts[0].includes('/') ? parts[0].toLowerCase() : 'application/octet-stream'
  const isBase64 = parts.some((p) => p.toLowerCase() === 'base64')
  try {
    if (isBase64) {
      const binary = atob(payload.replace(/\s+/g, ''))
      const bytes = new Uint8Array(binary.length)
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
      return new Blob([bytes], { type: mimeType })
    }
    const decoded = decodeURIComponent(payload)
    return new Blob([decoded], { type: mimeType })
  } catch {
    return null
  }
}
