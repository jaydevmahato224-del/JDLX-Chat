// Unlike the small first-paint cache, this archive never trims older pages.
// Only the account/room/message index is cleartext. File names, URLs, captions,
// messages and file contents are authenticated and encrypted on this device.
import { readStoredIdentity } from './chatCrypto.js'
import { getChatAttachmentKind } from './chatUiHelpers.js'
import { sniffChatFileHeader } from './uploadHelpers.js'
import {
  MEDIA_OVERHEAD_BYTES,
  decryptMediaBytes,
  hasEncryptedMediaMagic,
  isEncryptedMediaUrl,
} from './encryptedMedia.js'

const DB = 'jdlx-chat-history'
const CONTENT = ['messages', 'files']
const STORES = [...CONTENT, 'keys']
const encoder = new TextEncoder()
const decoder = new TextDecoder()
const MAX_FILE_BYTES = 32 * 1024 * 1024
const indexKey = (uid, room, id) => [String(uid), String(room), Number(id)]
const context = (key) => 'history:' + JSON.stringify(key)
const fileContext = (key, row) => context(key) + ':' + row.archive_version
let persistenceRequested = false

function openHistory() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB, 2)
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        if (!request.result.objectStoreNames.contains(name)) request.result.createObjectStore(name)
      }
    }
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('History DB blocked by another tab'))
    request.onsuccess = () => resolve(request.result)
  })
}

// Resolve only on transaction completion. A successful put can still be
// followed by a quota failure or an abort when the app is backgrounded.
async function transaction(names, mode, run) {
  const db = await openHistory()
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(names, mode, mode === 'readwrite' ? { durability: 'strict' } : {})
      tx.onabort = tx.onerror = () => reject(tx.error || new Error('History unavailable'))
      try {
        const result = run(tx)
        tx.oncomplete = () => resolve(result?.())
      } catch (error) {
        tx.abort()
        reject(error)
      }
    })
  } finally {
    db.close()
  }
}

function readRecord(store, key) {
  return transaction([store], 'readonly', (tx) => {
    const request = tx.objectStore(store).get(key)
    return () => request.result
  })
}

// First-time recovery PIN setup can rotate the ECDH identity. Keep a separate
// non-exportable device key per account so that transition doesn't lose history.
async function deviceKey(uid, identity, create = false) {
  const owner = String(uid)
  if (!uid || !identity?.privateKey || identity.userId !== owner) return null
  const existing = await readRecord('keys', owner)
  if (existing || !create) return existing
  const candidate = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  // Another tab or the media queue may have won the race. Never replace its key.
  await transaction(['keys'], 'readwrite', (tx) => {
    const store = tx.objectStore('keys')
    const req = store.get(owner)
    req.onsuccess = () => { if (!req.result) store.put(candidate, owner) }
  })
  return readRecord('keys', owner)
}

async function seal(secret, label, bytes) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const params = { name: 'AES-GCM', iv, additionalData: encoder.encode(label) }
  return { iv, ciphertext: await crypto.subtle.encrypt(params, secret, bytes) }
}

function unseal(secret, label, record) {
  const params = { name: 'AES-GCM', iv: record.iv, additionalData: encoder.encode(label) }
  return crypto.subtle.decrypt(params, secret, record.ciphertext)
}

async function decode(key, encrypted, secret) {
  if (!encrypted || !secret) return null
  try {
    const bytes = await unseal(secret, context(key), encrypted)
    const row = JSON.parse(decoder.decode(bytes))
    if (!row || row.id !== key[2] || String(row.room_id) !== key[1]) return null
    return { ...row, _fromHistory: true }
  } catch {
    // One damaged record shouldn't make an entire page unreadable.
    return null
  }
}

export async function readHistoryMessage(uid, room, id, identity, knownSecret = null) {
  try {
    const key = indexKey(uid, room, id)
    const secret = knownSecret || await deviceKey(uid, identity)
    return await decode(key, await readRecord('messages', key), secret)
  } catch {
    return null
  }
}

export async function readHistoryPage(uid, room, identity, before = Infinity, limit = 35) {
  if (!uid || !room || !identity?.privateKey) return []
  try {
    const secret = await deviceKey(uid, identity)
    if (!secret) return []
    const range = IDBKeyRange.bound(indexKey(uid, room, 0), indexKey(uid, room, before), true, true)
    const records = await transaction(['messages'], 'readonly', (tx) => {
      const results = []
      const req = tx.objectStore('messages').openCursor(range, 'prev')
      req.onsuccess = () => {
        const cursor = req.result
        if (!cursor) return
        results.push([cursor.key, cursor.value])
        if (results.length < limit) cursor.continue()
      }
      return () => results.reverse()
    })
    const rows = await Promise.all(records.map(([key, data]) => decode(key, data, secret)))
    return rows.filter(Boolean)
  } catch {
    return []
  }
}

export async function readHistoryFile(uid, row, identity, knownSecret = null) {
  const key = indexKey(uid, row.room_id, row.id)
  const encrypted = await readRecord('files', key)
  const secret = knownSecret || await deviceKey(uid, identity)
  const bytes = await unseal(secret, fileContext(key, row), encrypted)
  return new Blob([bytes], { type: row._fileType })
}

export function canArchive(row, room) {
  return Boolean(row && Number.isSafeInteger(row.id) && row.id > 0 &&
    String(row.room_id) === String(room) && !row.deleted && !row.archived &&
    !row.view_once && !row._locked && !row._e2eeTampered && !row._downgraded && !row._failed &&
    !row._uploading && !row._pending && row.message_type !== 'deleted' &&
    /^[a-f0-9]{64}$/.test(row.archive_version) &&
    (row.message || row.media_url) && !/^(data|blob):/i.test(row.media_url || ''))
}

const FIELDS = [
  'id', 'room_id', 'user_id', 'sender_name', 'sender_type', 'username',
  'message', 'raw_message', 'message_type', 'media_url', 'created_at', 'updated_at', 'edited_at',
  'is_read', 'is_delivered', 'reply_to_id', 'reactions', 'archive_version',
  'is_e2e_encrypted', '_unencryptedWarning', '_e2eeVersion',
  '_encMedia', '_serverFileDigest',
]

async function sha256(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (n) => n.toString(16).padStart(2, '0')).join('')
}

export async function downloadHistoryFile(row, candidates, backendOrigin) {
  // Never background-fetch external links, credentials or arbitrary paths.
  const original = new URL(row.media_url, backendOrigin)
  if (original.origin !== backendOrigin || original.username || original.password) return null
  const kind = getChatAttachmentKind(row)
  const isEncrypted = isEncryptedMediaUrl(row.media_url)
  if (isEncrypted && !row._encMedia?.keyB64) return null
  const maxBytes = MAX_FILE_BYTES + (isEncrypted ? MEDIA_OVERHEAD_BYTES : 0)
  for (const candidate of candidates) {
    const url = new URL(candidate, backendOrigin)
    if (url.origin !== backendOrigin || url.username || url.password ||
        !/^\/(static\/uploads|api\/media-proxy)\/chat_[\w.-]+$/i.test(url.pathname)) continue
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 90000)
    try {
      const res = await fetch(url.href, {
        credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: controller.signal, priority: 'low',
      })
      if (res.status !== 200 || Number(res.headers.get('content-length')) > maxBytes) continue
      const blob = await res.blob()
      const size = Number(res.headers.get('content-length'))
      if (!blob.size || blob.size > maxBytes ||
          (size && !res.headers.has('content-encoding') && size !== blob.size)) continue
      const rawBytes = await blob.arrayBuffer()
      if (isEncrypted) {
        if (!hasEncryptedMediaMagic(rawBytes)) continue
        const serverDigest = await sha256(rawBytes)
        const decrypted = await decryptMediaBytes(rawBytes, {
          keyB64: row._encMedia.keyB64,
          roomId: row.room_id,
          kind: row._encMedia.kind || kind,
          mime: row._encMedia.mime,
        })
        const bytes = decrypted.bytes
        const type = decrypted.mime
        if (sniffChatFileHeader(new Uint8Array(bytes, 0, Math.min(32, bytes.byteLength)), kind) !== kind) continue
        if (!/^(image\/(jpeg|png|gif|webp|avif|heic|heif)|audio\/(mpeg|aac|mp4|ogg|webm)|video\/(mp4|webm|quicktime)|application\/(pdf|zip))$/.test(type)) continue
        return { bytes, type, serverDigest }
      }
      const bytes = rawBytes
      if (sniffChatFileHeader(new Uint8Array(bytes, 0, Math.min(32, bytes.byteLength)), kind) !== kind) continue
      const type = blob.type.split(';')[0].toLowerCase()
      if (!/^(image\/(jpeg|png|gif|webp|avif|heic|heif)|audio\/(mpeg|aac|mp4|ogg|webm)|video\/(mp4|webm|quicktime)|application\/(pdf|zip))$/.test(type)) continue
      return { bytes, type }
    } catch {
      // Try the next existing media fallback. Failure never counts as saved.
    } finally {
      clearTimeout(timer)
    }
  }
  return null
}

// Invalidate queued work before an explicit deletion. No download finishing
// after a clear, logout, key reset or membership removal can repopulate it.
const pending = new Set()
export async function removeHistory(uid, room = null, { id, through = Infinity } = {}) {
  if (!uid) return
  for (const task of pending) {
    if (String(uid) !== String(task.uid) || (room != null && String(task.room) !== String(room))) continue
    if (id != null) task.cancelled.add(Number(id))
    else task.through = Math.max(task.through, through)
  }
  try {
    const range = id != null ? indexKey(uid, room, id)
      : room != null
        ? IDBKeyRange.bound(indexKey(uid, room, 0), indexKey(uid, room, through))
        : IDBKeyRange.bound([String(uid)], [String(uid), []])
    await transaction(STORES, 'readwrite', (tx) => {
      for (const store of CONTENT) tx.objectStore(store).delete(range)
      if (room == null) tx.objectStore('keys').delete(String(uid))
    })
  } catch {
    // Storage may be unavailable. Never turn a failed archival write into a save receipt.
  }
}

function encryptedRecordBytes(record) {
  if (!record || typeof record !== 'object') return 0
  const ivLen = record.iv?.byteLength || record.iv?.length || 0
  const cipherLen = record.ciphertext?.byteLength || record.ciphertext?.length || 0
  return ivLen + cipherLen
}

function inferArchiveLeafName(mediaUrl, fileType, id) {
  const raw = String(mediaUrl || '').split('?')[0].split('#')[0].split('/').pop() || ''
  const cleaned = raw.replace(/^chat_[a-f0-9]{8,}_/i, '')
  if (cleaned) return cleaned
  const ext = String(fileType || '').split('/')[1] || ''
  return ext ? `Media_${id}.${ext}` : `Media_${id}`
}

/**
 * Inspect per-room encrypted history and offline media sizes for Manage Storage.
 * Read-only: never modifies keys, receipts, or archival state.
 */
export async function inspectHistoryStorage(uid, identity = null) {
  const empty = {
    totalMessageCount: 0,
    totalMessageBytes: 0,
    totalFileCount: 0,
    totalFileBytes: 0,
    byRoom: {},
    files: [],
    identityLocked: !identity?.privateKey,
  }
  if (!uid || typeof indexedDB === 'undefined') return empty

  try {
    const range = IDBKeyRange.bound([String(uid)], [String(uid), []])
    const snapshot = await transaction(CONTENT, 'readonly', (tx) => {
      const msgEntries = []
      const fileEntries = []
      const msgReq = tx.objectStore('messages').openCursor(range)
      msgReq.onsuccess = () => {
        const cursor = msgReq.result
        if (!cursor) return
        msgEntries.push([cursor.key, cursor.value])
        cursor.continue()
      }
      const fileReq = tx.objectStore('files').openCursor(range)
      fileReq.onsuccess = () => {
        const cursor = fileReq.result
        if (!cursor) return
        fileEntries.push([cursor.key, cursor.value])
        cursor.continue()
      }
      return () => ({ msgEntries, fileEntries })
    })

    const byRoom = {}
    const msgByCompositeKey = new Map()
    let totalMessageCount = 0
    let totalMessageBytes = 0

    const ensureRoomBucket = (roomId) => {
      const key = String(roomId)
      if (!byRoom[key]) {
        byRoom[key] = {
          roomId: key,
          messageCount: 0,
          messageBytes: 0,
          fileCount: 0,
          fileBytes: 0,
          totalBytes: 0,
        }
      }
      return byRoom[key]
    }

    for (const [key, record] of snapshot?.msgEntries || []) {
      const roomId = String(key?.[1] ?? '')
      const msgId = Number(key?.[2])
      if (!roomId || !Number.isFinite(msgId)) continue
      const bytes = encryptedRecordBytes(record)
      totalMessageCount += 1
      totalMessageBytes += bytes
      const bucket = ensureRoomBucket(roomId)
      bucket.messageCount += 1
      bucket.messageBytes += bytes
      bucket.totalBytes += bytes
      msgByCompositeKey.set(`${roomId}:${msgId}`, { key, record })
    }

    const secret = identity?.privateKey ? await deviceKey(uid, identity, false).catch(() => null) : null
    let totalFileCount = 0
    let totalFileBytes = 0
    const files = []

    for (const [key, record] of snapshot?.fileEntries || []) {
      const roomId = String(key?.[1] ?? '')
      const msgId = Number(key?.[2])
      if (!roomId || !Number.isFinite(msgId)) continue
      const bytes = encryptedRecordBytes(record)
      totalFileCount += 1
      totalFileBytes += bytes
      const bucket = ensureRoomBucket(roomId)
      bucket.fileCount += 1
      bucket.fileBytes += bytes
      bucket.totalBytes += bytes

      let decoded = null
      const matchedMsg = msgByCompositeKey.get(`${roomId}:${msgId}`)
      if (secret && matchedMsg) {
        decoded = await decode(matchedMsg.key, matchedMsg.record, secret)
      }
      const fileType = decoded?._fileType || ''
      const messageType = decoded?.message_type || (fileType.startsWith('video/') ? 'video' : fileType.startsWith('audio/') ? 'audio' : (fileType === 'application/pdf' || fileType === 'application/zip' || fileType === 'application/x-zip-compressed') ? 'document' : 'image')
      files.push({
        uid: String(uid),
        roomId,
        id: msgId,
        bytes,
        fileType,
        messageType,
        fileName: decoded ? inferArchiveLeafName(decoded.media_url, fileType, msgId) : `Encrypted media #${msgId}`,
        senderName: decoded?.sender_name || '',
        createdAt: decoded?.created_at || null,
        archived: Boolean(decoded?.archived),
        locked: !decoded,
        source: 'archive',
      })
    }

    files.sort((a, b) => b.bytes - a.bytes)
    return {
      totalMessageCount,
      totalMessageBytes,
      totalFileCount,
      totalFileBytes,
      byRoom,
      files,
      identityLocked: !secret,
    }
  } catch {
    return empty
  }
}

/**
 * Remove only selected encrypted media blobs from `jdlx-chat-history.files`.
 * Keeps chat text rows, keys, and server state intact, and cancels any
 * in-flight archival downloads for those IDs so deleted files are not re-added.
 */
export async function removeHistoryFiles(uid, entries = []) {
  if (!uid || !Array.isArray(entries) || entries.length === 0) return 0
  const validEntries = entries
    .map((entry) => ({
      roomId: entry?.roomId != null ? String(entry.roomId) : '',
      id: Number(entry?.id),
    }))
    .filter((entry) => entry.roomId && Number.isFinite(entry.id) && entry.id > 0)
  if (!validEntries.length) return 0

  for (const entry of validEntries) {
    for (const task of pending) {
      if (String(uid) === String(task.uid) && String(task.room) === entry.roomId) {
        task.cancelled.add(entry.id)
      }
    }
  }

  try {
    await transaction(['files'], 'readwrite', (tx) => {
      const store = tx.objectStore('files')
      for (const entry of validEntries) {
        store.delete(indexKey(uid, entry.roomId, entry.id))
      }
    })
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
      try {
        window.dispatchEvent(new CustomEvent('jdlx:history-files-removed', {
          detail: { uid: String(uid), entries: validEntries },
        }))
      } catch { /* ignore notification errors */ }
    }
    return validEntries.length
  } catch {
    return 0
  }
}

async function saveOne(uid, identity, secret, message, download, active) {
  const key = indexKey(uid, message.room_id, message.id)
  const row = Object.fromEntries(FIELDS.map((field) => [field, message[field]]))
  const prior = await decode(key, await readRecord('messages', key), secret)
  if (prior?.edited_at && (!row.edited_at || Date.parse(prior.edited_at) > Date.parse(row.edited_at))) return null
  let file = null
  if (row.media_url) {
    if (prior?.archive_version === row.archive_version && prior._fileType && prior._fileDigest) {
      try {
        await readHistoryFile(uid, prior, identity, secret)
        row._fileType = prior._fileType
        row._fileDigest = prior._fileDigest
        if (prior._serverFileDigest) row._serverFileDigest = prior._serverFileDigest
      } catch { /* Repair a missing or corrupt local file while the server still has it. */ }
    }
    if (!row._fileType) {
      const data = await download(row)
      if (!data || !active()) return null
      row._fileType = data.type
      row._fileDigest = await sha256(data.bytes)
      if (data.serverDigest) row._serverFileDigest = data.serverDigest
      file = await seal(secret, fileContext(key, row), data.bytes)
    }
  }
  const encrypted = await seal(secret, context(key), encoder.encode(JSON.stringify(row)))
  await transaction(CONTENT, 'readwrite', (tx) => {
    if (!active()) return
    tx.objectStore('messages').put(encrypted, key)
    if (file) tx.objectStore('files').put(file, key)
    else if (!row.media_url) tx.objectStore('files').delete(key)
  })
  if (!active()) return null
  const stored = await readHistoryMessage(uid, row.room_id, row.id, identity, secret)
  if (!stored || stored.archive_version !== row.archive_version || stored.message !== row.message ||
      stored.media_url !== row.media_url) return null
  const receipt = { id: row.id, version: stored.archive_version }
  if (stored.media_url) {
    const blob = await readHistoryFile(uid, stored, identity, secret)
    const localDigest = await sha256(await blob.arrayBuffer())
    if (localDigest !== stored._fileDigest) return null
    receipt.media_sha256 = stored._serverFileDigest || localDigest
  }
  return { receipt, stored }
}

// Serialize the binary transfers so opening a large album cannot buffer all
// photos/videos in parallel. Text saves run independently of the media queue.
const queues = new Map()
export function archiveMessages({ uid, room, identity, messages, download, active, confirm }) {
  const eligible = messages.filter((m) => canArchive(m, room))
  if (!eligible.length || !uid || !identity?.privateKey) return Promise.resolve()
  const work = { uid, room, through: 0, cancelled: new Set() }
  pending.add(work)
  const valid = (id) => id > work.through && !work.cancelled.has(id) && active()
  if (!persistenceRequested) {
    persistenceRequested = true
    try { globalThis.navigator?.storage?.persist?.().catch(() => {}) } catch { /* optional */ }
  }
  const run = async (batch) => {
    if (!batch.some((m) => valid(m.id))) return
    const diskIdentity = await readStoredIdentity(uid, identity)
    if (!diskIdentity || !active()) return
    const secret = await deviceKey(uid, diskIdentity, true)
    if (!secret) return
    const saved = []
    for (const msg of batch) {
      if (!valid(msg.id)) continue
      try {
        const entry = await saveOne(uid, diskIdentity, secret, msg, download, () => valid(msg.id))
        if (entry) saved.push(entry)
      } catch {
        // A quota failure or missing file must not discard other successful saves.
      }
    }
    return saved.filter(({ receipt }) => valid(receipt.id))
  }
  const tasks = []
  for (const media of [false, true]) {
    const rows = eligible.filter((m) => Boolean(m.media_url) === media)
    const size = media ? 1 : 100
    for (let i = 0; i < rows.length; i += size) {
      const batch = rows.slice(i, i + size)
      const task = (queues.get(media) || Promise.resolve()).then(() => run(batch)).catch(() => {})
      // A slow confirmation must never stall subsequent local writes.
      queues.set(media, task.then(() => {}))
      tasks.push(task.then((ready) => {
        if (ready?.length) return confirm(ready, valid)
      }).catch(() => {}))
    }
  }
  return Promise.all(tasks).finally(() => pending.delete(work))
}
