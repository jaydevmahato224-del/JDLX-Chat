/**
 * End-to-end encrypted image & video helpers for JDLX Chat (v2_ready direct rooms).
 *
 * Wire format (binary ciphertext uploaded as chat_<hex>_<kind>.enc):
 *   "JDLXEM01" (8B) || AES-GCM IV (12B) || AES-256-GCM(fileKey, iv, aad, rawBytes) (incl. 16B tag)
 *
 * Associated Data (AAD):
 *   "JDLX-MEDIA-v1|room:<roomId>|<kind>"
 *   Binds ciphertext to both its room and media kind so files cannot be
 *   transplanted across rooms or reinterpreted as a different kind.
 *
 * Key & metadata envelope (JSON encrypted inside the existing ECDH v2 message field):
 *   { "__jdlx_em": 1, "k": "<b64 32B key>", "m": "<safe mime>", "n": "<filename>", "s": <bytes>, "t": "image"|"video", "c"?: "<caption>" }
 *
 * Server stores only opaque `enc:v2:aad:...` text and opaque `JDLXEM01...` bytes.
 */

import { classifyCandidateStatuses, createMediaError } from './mediaAvailability.js'

const textEncoder = new TextEncoder()

export const MEDIA_MAGIC_STR = 'JDLXEM01'
export const MEDIA_MAGIC_BYTES = textEncoder.encode(MEDIA_MAGIC_STR)
export const MEDIA_IV_LEN = 12
export const MEDIA_TAG_LEN = 16
export const MEDIA_OVERHEAD_BYTES = MEDIA_MAGIC_BYTES.length + MEDIA_IV_LEN + MEDIA_TAG_LEN
export const MEDIA_ENVELOPE_TAG = '__jdlx_em'
export const MAX_ENCRYPTED_MEDIA_BYTES = 32 * 1024 * 1024 + MEDIA_OVERHEAD_BYTES

export const ENCRYPTED_MEDIA_KINDS = new Set(['image', 'video'])

const SAFE_IMAGE_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/heic',
  'image/heif',
])

const SAFE_VIDEO_MIMES = new Set([
  'video/mp4',
  'video/webm',
  'video/quicktime',
])

const EXT_TO_MIME = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  heic: 'image/heic',
  heif: 'image/heif',
  mp4: 'video/mp4',
  m4v: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
}

function bytesToBase64(bytes) {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < arr.length; i += chunk) {
    binary += String.fromCharCode(...arr.subarray(i, i + chunk))
  }
  return btoa(binary)
}

function base64ToBytes(b64) {
  if (typeof b64 !== 'string' || !b64.trim()) {
    throw new Error('Missing encrypted media key')
  }
  const binary = atob(b64.trim())
  const out = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

function sanitizeEnvelopeFilename(rawName, kind = 'image') {
  const leaf = String(rawName || '').replace(/\\/g, '/').split('/').pop() || ''
  let clean = ''
  for (let i = 0; i < leaf.length; i++) {
    const code = leaf.charCodeAt(i)
    if (code >= 0x20 && code !== 0x7f) clean += leaf[i]
  }
  const base = clean.trim()
  if (base) return base.slice(0, 120)
  return kind === 'video' ? 'JDLX_Video.mp4' : 'JDLX_Photo.jpg'
}

export function normalizeSafeMediaMime(rawMime, kind = 'image', fallbackName = '') {
  const normalizedKind = String(kind || '').toLowerCase() === 'video' ? 'video' : 'image'
  const allowed = normalizedKind === 'video' ? SAFE_VIDEO_MIMES : SAFE_IMAGE_MIMES

  let candidate = String(rawMime || '').split(';')[0].trim().toLowerCase()
  if (candidate === 'image/jpg') candidate = 'image/jpeg'
  if (candidate === 'video/x-m4v') candidate = 'video/mp4'
  if (allowed.has(candidate)) return candidate

  if (fallbackName) {
    const ext = String(fallbackName).split('?')[0].split('#')[0].split('.').pop()?.toLowerCase() || ''
    const mapped = EXT_TO_MIME[ext]
    if (mapped && allowed.has(mapped)) return mapped
  }

  return null
}

export function buildEncryptedMediaAad(roomId, kind) {
  const normalizedKind = String(kind || '').toLowerCase() === 'video' ? 'video' : 'image'
  return textEncoder.encode(`JDLX-MEDIA-v1|room:${String(roomId ?? '')}|${normalizedKind}`)
}

export function hasEncryptedMediaMagic(bufferOrBytes) {
  if (!bufferOrBytes) return false
  const bytes = bufferOrBytes instanceof Uint8Array ? bufferOrBytes : new Uint8Array(bufferOrBytes)
  if (bytes.byteLength < MEDIA_MAGIC_BYTES.length) return false
  for (let i = 0; i < MEDIA_MAGIC_BYTES.length; i++) {
    if (bytes[i] !== MEDIA_MAGIC_BYTES[i]) return false
  }
  return true
}

export function isEncryptedMediaUrl(url) {
  if (!url || typeof url !== 'string') return false
  const trimmed = url.trim()
  if (/^(blob|data):/i.test(trimmed)) return false
  const path = trimmed.split('#')[0].split('?')[0]
  return /\.enc$/i.test(path)
}

export function isEncryptedMediaMessage(message) {
  if (!message) return false
  return Boolean(message._encMedia?.keyB64 || isEncryptedMediaUrl(message.media_url))
}

export function buildEncryptedMediaEnvelope({
  keyB64,
  mime,
  name = '',
  size = 0,
  kind = 'image',
  caption = '',
}) {
  const normalizedKind = String(kind || '').toLowerCase() === 'video' ? 'video' : 'image'
  const safeMime = normalizeSafeMediaMime(mime, normalizedKind, name)
  if (!safeMime) {
    throw new Error(`Unsupported ${normalizedKind} format for encryption`)
  }
  const keyBytes = base64ToBytes(keyB64)
  if (keyBytes.byteLength !== 32) {
    throw new Error('Invalid encrypted media key length')
  }
  const payload = {
    [MEDIA_ENVELOPE_TAG]: 1,
    k: keyB64.trim(),
    m: safeMime,
    n: sanitizeEnvelopeFilename(name, normalizedKind),
    s: Math.max(0, Math.floor(Number(size) || 0)),
    t: normalizedKind,
  }
  const trimmedCaption = typeof caption === 'string' ? caption.trim() : ''
  if (trimmedCaption) {
    payload.c = trimmedCaption
  }
  return JSON.stringify(payload)
}

export function parseEncryptedMediaEnvelope(text) {
  if (typeof text !== 'string') return null
  const trimmed = text.trim()
  if (!trimmed.startsWith('{') || !trimmed.includes(`"${MEDIA_ENVELOPE_TAG}"`)) return null
  try {
    const parsed = JSON.parse(trimmed)
    if (!parsed || typeof parsed !== 'object' || parsed[MEDIA_ENVELOPE_TAG] !== 1) return null
    const kind = parsed.t === 'video' ? 'video' : 'image'
    const safeMime = normalizeSafeMediaMime(parsed.m, kind)
    if (!safeMime) return null
    const keyBytes = base64ToBytes(parsed.k)
    if (keyBytes.byteLength !== 32) return null
    return {
      v: 1,
      keyB64: parsed.k.trim(),
      mime: safeMime,
      name: sanitizeEnvelopeFilename(parsed.n, kind),
      size: Math.max(0, Math.floor(Number(parsed.s) || 0)),
      kind,
      caption: typeof parsed.c === 'string' ? parsed.c : '',
    }
  } catch {
    return null
  }
}

export async function encryptMediaBytes(plainBuffer, { roomId, kind, mime, name = '' } = {}) {
  const normalizedKind = String(kind || '').toLowerCase()
  if (!ENCRYPTED_MEDIA_KINDS.has(normalizedKind)) {
    throw new Error('Only photos and videos support media encryption')
  }
  const safeMime = normalizeSafeMediaMime(mime, normalizedKind, name)
  if (!safeMime) {
    throw new Error(`Unsupported ${normalizedKind} format for encryption`)
  }
  if (roomId == null || String(roomId).trim() === '') {
    throw new Error('Room ID is required to encrypt media')
  }

  const rawBytes = plainBuffer instanceof Uint8Array
    ? plainBuffer
    : new Uint8Array(plainBuffer)
  const keyBytes = crypto.getRandomValues(new Uint8Array(32))
  const iv = crypto.getRandomValues(new Uint8Array(MEDIA_IV_LEN))
  const aad = buildEncryptedMediaAad(roomId, normalizedKind)
  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['encrypt']
  )
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, cryptoKey, rawBytes)
  )

  const encryptedBytes = new Uint8Array(MEDIA_MAGIC_BYTES.length + MEDIA_IV_LEN + ciphertext.byteLength)
  encryptedBytes.set(MEDIA_MAGIC_BYTES, 0)
  encryptedBytes.set(iv, MEDIA_MAGIC_BYTES.length)
  encryptedBytes.set(ciphertext, MEDIA_MAGIC_BYTES.length + MEDIA_IV_LEN)

  const keyB64 = bytesToBase64(keyBytes)
  const cleanName = sanitizeEnvelopeFilename(name, normalizedKind)
  return {
    encryptedBytes,
    keyB64,
    mime: safeMime,
    name: cleanName,
    size: rawBytes.byteLength,
    kind: normalizedKind,
    uploadFilename: normalizedKind === 'video' ? 'video.enc' : 'photo.enc',
  }
}

export async function encryptMediaFile(file, roomId, kind) {
  if (!file) throw new Error('No file provided for encryption')
  const buffer = await file.arrayBuffer()
  const result = await encryptMediaBytes(buffer, {
    roomId,
    kind,
    mime: file.type,
    name: file.name || '',
  })
  return {
    ...result,
    encryptedBlob: new Blob([result.encryptedBytes], { type: 'application/octet-stream' }),
  }
}

export async function decryptMediaBytes(cipherBuffer, { keyB64, roomId, kind, mime } = {}) {
  const normalizedKind = String(kind || '').toLowerCase() === 'video' ? 'video' : 'image'
  const safeMime = normalizeSafeMediaMime(mime, normalizedKind)
  if (!safeMime) {
    throw new Error('Blocked unsafe or unsupported encrypted media type')
  }
  if (roomId == null || String(roomId).trim() === '') {
    throw new Error('Room ID is required to decrypt media')
  }

  const cipherBytes = cipherBuffer instanceof Uint8Array
    ? cipherBuffer
    : new Uint8Array(cipherBuffer)
  if (cipherBytes.byteLength < MEDIA_OVERHEAD_BYTES || !hasEncryptedMediaMagic(cipherBytes)) {
    throw new Error('Invalid encrypted media envelope')
  }

  const keyBytes = base64ToBytes(keyB64)
  if (keyBytes.byteLength !== 32) {
    throw new Error('Invalid encrypted media key')
  }

  const ivStart = MEDIA_MAGIC_BYTES.length
  const ctStart = ivStart + MEDIA_IV_LEN
  const iv = cipherBytes.subarray(ivStart, ctStart)
  const ciphertext = cipherBytes.subarray(ctStart)
  const aad = buildEncryptedMediaAad(roomId, normalizedKind)

  const cryptoKey = await crypto.subtle.importKey(
    'raw',
    keyBytes,
    { name: 'AES-GCM' },
    false,
    ['decrypt']
  )
  let plainBuffer
  try {
    plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      cryptoKey,
      ciphertext
    )
  } catch {
    throw createMediaError('decrypt_failed', 'Could not decrypt media')
  }
  return { bytes: plainBuffer, mime: safeMime }
}

// ── Bounded in-memory LRU cache & single-flight decryption ──────────────────

const MAX_CACHE_ENTRIES = 48
const MAX_CACHE_BYTES = 96 * 1024 * 1024

let cacheGeneration = 0
let cacheTotalBytes = 0
const mediaCache = new Map() // key -> { blob, url, bytes, refs, pendingRevoke }
const inFlight = new Map()   // key -> Promise<Blob>

function canonicalMediaCacheKey(mediaUrl, keyB64) {
  if (!mediaUrl || !keyB64) return ''
  let pathKey = String(mediaUrl).trim()
  try {
    const base = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'https://jdlx.local'
    pathKey = new URL(pathKey, base).pathname
  } catch {
    pathKey = pathKey.split('#')[0].split('?')[0]
  }
  return `${pathKey}|${String(keyB64).trim()}`
}

function revokeEntryUrl(entry) {
  if (!entry?.url || typeof URL === 'undefined' || typeof URL.revokeObjectURL !== 'function') return
  try {
    URL.revokeObjectURL(entry.url)
  } catch { /* ignore */ }
  entry.url = null
}

function evictCacheIfNeeded() {
  for (const [key, entry] of mediaCache) {
    if (mediaCache.size <= MAX_CACHE_ENTRIES && cacheTotalBytes <= MAX_CACHE_BYTES) break
    if (entry.refs > 0) continue
    mediaCache.delete(key)
    cacheTotalBytes = Math.max(0, cacheTotalBytes - entry.bytes)
    revokeEntryUrl(entry)
  }
}

function storeCacheEntry(key, blob) {
  if (!key || !blob) return null
  const existing = mediaCache.get(key)
  if (existing) {
    mediaCache.delete(key)
    mediaCache.set(key, existing)
    return existing
  }
  const entry = {
    blob,
    url: null,
    bytes: Number(blob.size) || 0,
    refs: 0,
    pendingRevoke: false,
  }
  mediaCache.set(key, entry)
  cacheTotalBytes += entry.bytes
  evictCacheIfNeeded()
  return entry
}

function ensureEntryUrl(entry) {
  if (!entry) return ''
  if (!entry.url && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    entry.url = URL.createObjectURL(entry.blob)
  }
  return entry.url || ''
}

export function seedEncryptedMediaCache({ url, keyB64, blob }) {
  const key = canonicalMediaCacheKey(url, keyB64)
  if (!key || !blob) return
  storeCacheEntry(key, blob)
}

export function clearEncryptedMediaCache() {
  cacheGeneration += 1
  inFlight.clear()
  for (const entry of mediaCache.values()) {
    revokeEntryUrl(entry)
  }
  mediaCache.clear()
  cacheTotalBytes = 0
}

export function retainEncryptedMediaUrl(url, keyB64) {
  const key = canonicalMediaCacheKey(url, keyB64)
  const entry = key ? mediaCache.get(key) : null
  if (!entry) return () => {}
  entry.refs += 1
  let released = false
  return () => {
    if (released) return
    released = true
    entry.refs = Math.max(0, entry.refs - 1)
    if (entry.refs === 0 && (entry.pendingRevoke || !mediaCache.has(key))) {
      revokeEntryUrl(entry)
    }
  }
}

export async function fetchEncryptedMediaBytes(
  candidates,
  { timeoutMs = 90000, maxBytes = MAX_ENCRYPTED_MEDIA_BYTES } = {}
) {
  const list = Array.isArray(candidates) ? candidates.filter(Boolean) : []
  const isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false
  if (!isOnline) {
    throw createMediaError('offline', 'You are offline')
  }
  if (list.length === 0) {
    throw createMediaError('not_found', 'Media URL is unavailable')
  }

  let lastError = null
  const statuses = []
  let hadNetworkError = false
  let hadTimeout = false
  let hadInvalidPayload = false

  for (const candidate of list) {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
    try {
      const res = await fetch(candidate, {
        mode: 'cors',
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        ...(controller ? { signal: controller.signal } : {}),
      })
      if (!res.ok) {
        statuses.push(res.status)
        lastError = createMediaError(
          res.status === 404 || res.status === 410 ? 'not_found' : (res.status === 401 || res.status === 403 ? 'forbidden' : (res.status >= 500 ? 'server_error' : 'network')),
          `Encrypted media fetch failed (${res.status})`,
          { status: res.status, statuses: [...statuses] },
        )
        continue
      }
      const lenHeader = Number(res.headers?.get?.('content-length'))
      if (Number.isFinite(lenHeader) && lenHeader > maxBytes) {
        hadInvalidPayload = true
        lastError = createMediaError('invalid_payload', 'Encrypted media exceeds size limit', { status: res.status })
        continue
      }
      let buffer
      if (res.body?.getReader) {
        const reader = res.body.getReader()
        const chunks = []
        let total = 0
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          const chunk = value instanceof Uint8Array ? value : new Uint8Array(value)
          total += chunk.byteLength
          if (total > maxBytes) {
            try { await reader.cancel() } catch {}
            total = -1
            break
          }
          chunks.push(chunk)
        }
        if (total < 0) {
          hadInvalidPayload = true
          lastError = createMediaError('invalid_payload', 'Encrypted media exceeds size limit', { status: res.status })
          continue
        }
        const merged = new Uint8Array(total)
        let offset = 0
        for (const chunk of chunks) {
          merged.set(chunk, offset)
          offset += chunk.byteLength
        }
        buffer = merged.buffer
      } else {
        buffer = await res.arrayBuffer()
      }
      if (!buffer.byteLength || buffer.byteLength > maxBytes) {
        hadInvalidPayload = true
        statuses.push(res.status)
        lastError = createMediaError('invalid_payload', 'Encrypted media payload invalid', { status: res.status })
        continue
      }
      if (!hasEncryptedMediaMagic(buffer)) {
        hadInvalidPayload = true
        statuses.push(res.status)
        lastError = createMediaError('invalid_payload', 'Invalid encrypted media header', { status: res.status })
        continue
      }
      return buffer
    } catch (err) {
      if (err?.name === 'AbortError') hadTimeout = true
      else hadNetworkError = true
      lastError = err
    } finally {
      if (timer) clearTimeout(timer)
    }
  }

  const code = classifyCandidateStatuses(statuses, {
    isOnline: typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    hadNetworkError,
    hadTimeout,
    hadInvalidPayload,
  })
  throw createMediaError(
    code,
    lastError?.message || 'Could not fetch encrypted media',
    { status: statuses[statuses.length - 1] ?? null, statuses },
  )
}

export async function getOrDecryptMediaBlob(
  message,
  candidates,
  { roomId, force = false } = {}
) {
  const meta = message?._encMedia
  if (!meta?.keyB64 || !message?.media_url) {
    throw new Error('Encrypted media key is unavailable')
  }
  const effectiveRoomId = roomId ?? message.room_id
  const kind = meta.kind || (message.message_type === 'video' ? 'video' : 'image')
  const key = canonicalMediaCacheKey(message.media_url, meta.keyB64)

  if (!force && key && mediaCache.has(key)) {
    const cached = mediaCache.get(key)
    mediaCache.delete(key)
    mediaCache.set(key, cached)
    return cached.blob
  }

  if (force && key && mediaCache.has(key)) {
    const old = mediaCache.get(key)
    mediaCache.delete(key)
    cacheTotalBytes = Math.max(0, cacheTotalBytes - old.bytes)
    if (old.refs === 0) revokeEntryUrl(old)
    else old.pendingRevoke = true
  }

  if (!force && key && inFlight.has(key)) {
    return inFlight.get(key)
  }

  const genAtStart = cacheGeneration
  const task = (async () => {
    const cipherBuffer = await fetchEncryptedMediaBytes(candidates)
    const { bytes, mime } = await decryptMediaBytes(cipherBuffer, {
      keyB64: meta.keyB64,
      roomId: effectiveRoomId,
      kind,
      mime: meta.mime,
    })
    const blob = new Blob([bytes], { type: mime })
    if (genAtStart === cacheGeneration && key) {
      storeCacheEntry(key, blob)
    }
    return blob
  })()

  if (key) {
    inFlight.set(key, task)
    task.finally(() => {
      if (inFlight.get(key) === task) inFlight.delete(key)
    }).catch(() => {})
  }
  return task
}

export async function getOrDecryptMediaUrl(
  message,
  candidates,
  { roomId, force = false } = {}
) {
  const genAtStart = cacheGeneration
  await getOrDecryptMediaBlob(message, candidates, { roomId, force })
  if (genAtStart !== cacheGeneration) return ''
  const meta = message?._encMedia
  const key = canonicalMediaCacheKey(message?.media_url, meta?.keyB64)
  if (key && mediaCache.has(key)) {
    return ensureEntryUrl(mediaCache.get(key))
  }
  return ''
}

export function evictEncryptedMedia(url, keyB64) {
  const key = canonicalMediaCacheKey(url, keyB64)
  if (!key) return
  inFlight.delete(key)
  const entry = mediaCache.get(key)
  if (!entry) return
  mediaCache.delete(key)
  cacheTotalBytes = Math.max(0, cacheTotalBytes - entry.bytes)
  if (entry.refs === 0) revokeEntryUrl(entry)
  else entry.pendingRevoke = true
}

export function getCachedEncryptedMediaUrl(message) {
  const key = canonicalMediaCacheKey(message?.media_url, message?._encMedia?.keyB64)
  if (!key || !mediaCache.has(key)) return ''
  return ensureEntryUrl(mediaCache.get(key))
}
