import { Capacitor, registerPlugin } from '@capacitor/core'
import { isCapacitorNative } from '../config'
import { inspectHistoryStorage, removeHistoryFiles } from './chatHistory'
import {
  LARGE_FILE_THRESHOLD_BYTES,
  buildChatStorageList,
  computeStorageSegments,
  formatStorageBytes,
  isDisposableChatCacheKey,
} from './storageManagerHelpers'

const NativeFileDownload = registerPlugin('FileDownload')

const PWA_SHELL_KEEP_PATHS = new Set([
  '/',
  '/index.html',
  '/chat',
  '/login',
  '/manifest.json',
])

function hasNativeStoragePlugin() {
  return (
    isCapacitorNative() &&
    typeof Capacitor?.isPluginAvailable === 'function' &&
    Capacitor.isPluginAvailable('FileDownload')
  )
}

function measureLocalStorageQuickCacheBytes(uid) {
  if (!uid || typeof localStorage === 'undefined') return 0
  let total = 0
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i)
      if (!isDisposableChatCacheKey(key, uid)) continue
      const val = localStorage.getItem(key) || ''
      total += (key.length + val.length) * 2
    }
  } catch {
    return 0
  }
  return total
}

async function measureVaultBytes(uid) {
  if (!uid || typeof indexedDB === 'undefined') return 0
  // Inspection must never CREATE the database: indexedDB.open() on a missing
  // name creates an empty DB, and with no stores created there it poisons
  // the vault (app opens at the same version never fire their upgrade).
  // Existence + real version come from databases() when available.
  let vaultVersion = 1
  try {
    if (typeof indexedDB.databases === 'function') {
      const dbs = await indexedDB.databases()
      const found = (dbs || []).find((d) => d.name === 'jdlx-chat-local-vault')
      if (!found) return 0
      vaultVersion = found.version || 1
    }
  } catch {
    /* fall through to the version-1 open below */
  }
  return new Promise((resolve) => {
    let settled = false
    const finish = (val) => {
      if (!settled) {
        settled = true
        resolve(val)
      }
    }
    try {
      const req = indexedDB.open('jdlx-chat-local-vault', vaultVersion)
      req.onerror = () => finish(0)
      req.onupgradeneeded = () => {
        // Legacy fallback (no databases()): if this open somehow creates
        // the DB, create the real store so it cannot poison the vault.
        try {
          const db = req.result
          if (!db.objectStoreNames.contains('entries')) {
            db.createObjectStore('entries', { keyPath: 'vaultKey' })
          }
        } catch {
          /* ignore */
        }
      }
      req.onsuccess = () => {
        const db = req.result
        try {
          if (!db.objectStoreNames.contains('entries')) {
            db.close()
            return finish(0)
          }
          const tx = db.transaction(['entries'], 'readonly')
          const store = tx.objectStore('entries')
          let bytes = 0
          const cursorReq = store.openCursor()
          cursorReq.onsuccess = () => {
            const cursor = cursorReq.result
            if (!cursor) return
            const val = cursor.value
            if (val && String(val.userId) === String(uid)) {
              const rawCipher = typeof val.ciphertext === 'string'
                ? val.ciphertext
                : JSON.stringify(val.ciphertext || '')
              bytes += rawCipher.length * 2
            }
            cursor.continue()
          }
          tx.oncomplete = () => {
            try { db.close() } catch {}
            finish(bytes)
          }
          tx.onerror = tx.onabort = () => {
            try { db.close() } catch {}
            finish(bytes)
          }
        } catch {
          try { db.close() } catch {}
          finish(0)
        }
      }
    } catch {
      finish(0)
    }
  })
}

async function measureWebCachesBytes() {
  if (typeof caches === 'undefined' || typeof caches.keys !== 'function') {
    return { bytes: 0, count: 0, cacheNames: [] }
  }
  try {
    const cacheNames = await caches.keys()
    let bytes = 0
    let count = 0
    for (const name of cacheNames) {
      try {
        const cache = await caches.open(name)
        const requests = await cache.keys()
        for (const req of requests) {
          count += 1
          try {
            const resp = await cache.match(req)
            if (!resp) continue
            const lenHeader = Number(resp.headers?.get?.('content-length'))
            if (Number.isFinite(lenHeader) && lenHeader > 0) {
              bytes += lenHeader
            } else {
              const buf = await resp.clone().arrayBuffer()
              bytes += buf.byteLength
            }
          } catch {
            /* skip unreadable response */
          }
        }
      } catch {
        /* skip cache */
      }
    }
    return { bytes, count, cacheNames }
  } catch {
    return { bytes: 0, count: 0, cacheNames: [] }
  }
}

async function getNavigatorStorageEstimateSafe() {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.estimate) {
      return { quota: 0, usage: 0 }
    }
    const est = await navigator.storage.estimate()
    return {
      quota: Number(est?.quota) || 0,
      usage: Number(est?.usage) || 0,
    }
  } catch {
    return { quota: 0, usage: 0 }
  }
}

async function getNativeStorageBreakdownSafe() {
  if (!hasNativeStoragePlugin()) return null
  try {
    return await NativeFileDownload.getStorageBreakdown()
  } catch {
    return null
  }
}

export function detectStoragePlatform() {
  if (isCapacitorNative()) return 'apk'
  if (typeof window !== 'undefined') {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)')?.matches ||
      Boolean(window.navigator?.standalone)
    if (standalone) return 'pwa'
  }
  return 'web'
}

/**
 * Collect real cross-platform storage stats across IndexedDB archive,
 * localStorage quick-paint caches, PWA CacheStorage, and Android APK private files/cache.
 */
export async function inspectAppStorage({
  uid,
  identity = null,
  conversations = [],
  getContactDisplayName = null,
} = {}) {
  const platform = detectStoragePlatform()
  const [historyStats, vaultBytes, webCache, navEstimate, nativeStats] = await Promise.all([
    inspectHistoryStorage(uid, identity),
    measureVaultBytes(uid),
    measureWebCachesBytes(),
    getNavigatorStorageEstimateSafe(),
    getNativeStorageBreakdownSafe(),
  ])

  const quickCacheBytes = measureLocalStorageQuickCacheBytes(uid)
  const nativePrivateBytes = Number(nativeStats?.privateFilesBytes) || 0
  const nativeCacheBytes = Number(nativeStats?.cacheBytes) || 0

  const chats = buildChatStorageList({
    conversations,
    byRoom: historyStats.byRoom,
    resolveName: getContactDisplayName,
  })
  const chatTitleMap = new Map(chats.map((c) => [String(c.roomId), c.title]))

  const archiveMediaItems = (historyStats.files || []).map((file) => ({
    key: `archive:${file.roomId}:${file.id}`,
    source: 'archive',
    roomId: file.roomId,
    id: file.id,
    fileName: file.fileName,
    fileType: file.fileType,
    messageType: file.messageType,
    senderName: file.senderName,
    chatTitle: chatTitleMap.get(String(file.roomId)) || `Chat #${file.roomId}`,
    createdAt: file.createdAt,
    archived: file.archived,
    locked: file.locked,
    bytes: file.bytes,
  }))

  const apkPrivateItems = (Array.isArray(nativeStats?.privateFiles) ? nativeStats.privateFiles : [])
    .map((file) => ({
      key: `apk:${file.bucket}:${file.name}`,
      source: 'apk_private',
      bucket: file.bucket,
      name: file.name,
      fileName: file.name,
      messageType: file.kind || 'document',
      chatTitle: 'App-Only Downloads',
      lastModified: Number(file.lastModified) || 0,
      bytes: Number(file.bytes) || 0,
    }))
    .sort((a, b) => b.bytes - a.bytes)

  const mediaItems = [...archiveMediaItems, ...apkPrivateItems].sort((a, b) => b.bytes - a.bytes)
  const mediaFilesBytes = (Number(historyStats.totalFileBytes) || 0) + nativePrivateBytes
  const messagesBytes = Number(historyStats.totalMessageBytes) || 0
  const appCacheBytes = quickCacheBytes + webCache.bytes + nativeCacheBytes

  const { totalBytes, segments } = computeStorageSegments({
    mediaFilesBytes,
    messagesBytes,
    appCacheBytes,
    protectedVaultBytes: vaultBytes,
  })

  const deviceTotalBytes = Number(nativeStats?.deviceTotalBytes) || navEstimate.quota || 0
  const deviceFreeBytes = Number(nativeStats?.deviceFreeBytes) ||
    (navEstimate.quota > 0 ? Math.max(0, navEstimate.quota - navEstimate.usage) : 0)

  const largeItemsCount = mediaItems.filter((item) => item.bytes >= LARGE_FILE_THRESHOLD_BYTES).length

  return {
    platform,
    totalBytes,
    formattedTotal: formatStorageBytes(totalBytes),
    mediaFilesBytes,
    messagesBytes,
    appCacheBytes,
    protectedVaultBytes: vaultBytes,
    quickCacheBytes,
    webCacheBytes: webCache.bytes,
    webCacheCount: webCache.count,
    nativeCacheBytes,
    nativePrivateBytes,
    nativePluginReady: Boolean(nativeStats),
    deviceTotalBytes,
    deviceFreeBytes,
    segments,
    chats,
    mediaItems,
    apkPrivateItems,
    largeItemsCount,
    totalMessageCount: Number(historyStats.totalMessageCount) || 0,
    totalMediaCount: mediaItems.length,
    identityLocked: Boolean(historyStats.identityLocked),
  }
}

/**
 * Clears ONLY disposable caches (quick-paint localStorage snapshots, APK temp cacheDir,
 * and non-essential/stale Service Worker runtime caches).
 * Never deletes E2EE keys, SW push decryption metadata, Recovery PINs, or encrypted history.
 */
export async function clearDisposableAppCache({ uid, isNative = isCapacitorNative() } = {}) {
  let freedBytes = 0

  if (uid && typeof localStorage !== 'undefined') {
    try {
      const toDelete = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (!isDisposableChatCacheKey(key, uid)) continue
        const val = localStorage.getItem(key) || ''
        freedBytes += (key.length + val.length) * 2
        toDelete.push(key)
      }
      toDelete.forEach((key) => localStorage.removeItem(key))
    } catch {
      /* ignore */
    }
  }

  if (isNative && hasNativeStoragePlugin()) {
    try {
      const res = await NativeFileDownload.clearAppCache()
      freedBytes += Number(res?.freedBytes) || 0
    } catch {
      /* older APK without clearAppCache: ignore gracefully */
    }
  }

  if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
    try {
      const names = await caches.keys()
      for (const name of names) {
        if (!name.startsWith('jdlx-chat-cache-')) {
          await caches.delete(name).catch(() => {})
          continue
        }
        // Keep active PWA offline navigation shell intact when offline or always
        // preserve core shell entries so offline reopen keeps working cleanly.
        try {
          const cache = await caches.open(name)
          const reqs = await cache.keys()
          for (const req of reqs) {
            let pathname = ''
            try {
              pathname = new URL(req.url).pathname
            } catch {
              pathname = ''
            }
            // Keep the lightweight offline HTML shell so installed PWAs never
            // lose instant offline launch; clear heavy runtime cache entries.
            if (PWA_SHELL_KEEP_PATHS.has(pathname)) {
              continue
            }
            try {
              const resp = await cache.match(req)
              const len = Number(resp?.headers?.get?.('content-length'))
              if (Number.isFinite(len) && len > 0) freedBytes += len
              else if (resp) freedBytes += (await resp.clone().arrayBuffer()).byteLength
            } catch { /* ignore */ }
            await cache.delete(req).catch(() => {})
          }
        } catch {
          /* ignore */
        }
      }
    } catch {
      /* ignore */
    }
  }

  return { ok: true, freedBytes }
}

/**
 * Deletes selected local media files from either encrypted archive (`jdlx-chat-history.files`)
 * or Android APK app-private downloads, without deleting message rows or E2EE keys.
 */
export async function deleteStorageMediaItems({ uid, items = [] } = {}) {
  const list = Array.isArray(items) ? items : []
  const archiveEntries = []
  const apkEntries = []
  let estimatedFreed = 0

  for (const item of list) {
    if (!item) continue
    if (item.source === 'archive') {
      archiveEntries.push({ roomId: item.roomId, id: item.id })
      estimatedFreed += Number(item.bytes) || 0
    } else if (item.source === 'apk_private') {
      apkEntries.push({ bucket: item.bucket, name: item.name })
    }
  }

  let removedCount = 0
  let freedBytes = 0

  if (archiveEntries.length > 0 && uid) {
    const count = await removeHistoryFiles(uid, archiveEntries)
    removedCount += count
    if (count > 0) freedBytes += estimatedFreed
  }

  if (apkEntries.length > 0 && hasNativeStoragePlugin()) {
    try {
      const res = await NativeFileDownload.deleteAppPrivateFiles({ items: apkEntries })
      removedCount += Number(res?.deletedCount) || 0
      freedBytes += Number(res?.freedBytes) || 0
    } catch {
      /* ignore if unsupported on older APK */
    }
  }

  return { ok: removedCount > 0, removedCount, freedBytes }
}

export { formatStorageBytes, LARGE_FILE_THRESHOLD_BYTES }
