/**
 * Lightweight IndexedDB metadata store shared between the main web app and
 * public/sw.js so background Web Push / iOS PWA notifications can:
 *   1. Resolve the recipient's saved custom contact nickname (or display name).
 *   2. Respect the "Message Preview & Quick Reply" toggle when closed.
 *   3. Decrypt E2EE v1 group messages locally (v2 DMs use jdlx-chat-e2ee IDB).
 *
 * No ECDH private key ever enters this store. Cleared immediately on logout.
 */

const SW_META_DB = 'jdlx-chat-sw-meta'
const SW_META_STORE = 'meta'
const SW_META_KEY = 'current'

function openSwMetaDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    try {
      const req = indexedDB.open(SW_META_DB, 1)
      req.onupgradeneeded = () => {
        try {
          const db = req.result
          if (!db.objectStoreNames.contains(SW_META_STORE)) {
            db.createObjectStore(SW_META_STORE, { keyPath: 'key' })
          }
        } catch {
          /* ignore */
        }
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => resolve(null)
    } catch {
      resolve(null)
    }
  })
}

export async function syncSwNotificationMeta({
  userId,
  showPreview = true,
  nicknamesByRoom = {},
  nicknamesByUser = {},
  roomSecretsByRoom = {},
} = {}) {
  if (!userId) return false
  const db = await openSwMetaDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SW_META_STORE, 'readwrite')
      tx.objectStore(SW_META_STORE).put({
        key: SW_META_KEY,
        userId: String(userId),
        showPreview: Boolean(showPreview),
        nicknamesByRoom: nicknamesByRoom && typeof nicknamesByRoom === 'object' ? nicknamesByRoom : {},
        nicknamesByUser: nicknamesByUser && typeof nicknamesByUser === 'object' ? nicknamesByUser : {},
        roomSecretsByRoom: roomSecretsByRoom && typeof roomSecretsByRoom === 'object' ? roomSecretsByRoom : {},
        updatedAt: Date.now(),
      })
      tx.oncomplete = () => { try { db.close() } catch {}; resolve(true) }
      tx.onerror = () => { try { db.close() } catch {}; resolve(false) }
      tx.onabort = () => { try { db.close() } catch {}; resolve(false) }
    } catch {
      try { db.close() } catch {}
      resolve(false)
    }
  })
}

export async function clearSwNotificationMeta() {
  const db = await openSwMetaDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SW_META_STORE, 'readwrite')
      tx.objectStore(SW_META_STORE).delete(SW_META_KEY)
      tx.oncomplete = () => { try { db.close() } catch {}; resolve(true) }
      tx.onerror = () => { try { db.close() } catch {}; resolve(false) }
      tx.onabort = () => { try { db.close() } catch {}; resolve(false) }
    } catch {
      try { db.close() } catch {}
      resolve(false)
    }
  })
}
