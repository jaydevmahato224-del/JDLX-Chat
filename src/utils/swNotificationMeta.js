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

// Same self-healing open as chatCrypto's identity DB: guarantees the meta
// store exists (bumping the version once to create it if an earlier
// store-less open poisoned the database with an empty v1).
function openSwMetaDb() {
  return new Promise((resolve) => {
    if (typeof indexedDB === 'undefined') return resolve(null)
    let settled = false
    const done = (value) => {
      if (!settled) {
        settled = true
        resolve(value)
      }
    }
    const attempt = (version, retried) => {
      try {
        const req = version ? indexedDB.open(SW_META_DB, version) : indexedDB.open(SW_META_DB)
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
        req.onsuccess = () => {
          const db = req.result
          let hasStore = false
          try {
            hasStore = db.objectStoreNames.contains(SW_META_STORE)
          } catch {
            hasStore = false
          }
          if (hasStore) return done(db)
          try { db.close() } catch { /* ignore */ }
          if (retried) return done(null)
          attempt((Number(db.version) || 1) + 1, true)
        }
        req.onerror = () => {
          if (!retried && typeof indexedDB.databases === 'function') {
            indexedDB.databases()
              .then((dbs) => {
                const found = (dbs || []).find((d) => d.name === SW_META_DB)
                if (found?.version) attempt(found.version, true)
                else done(null)
              })
              .catch(() => done(null))
          } else {
            done(null)
          }
        }
      } catch {
        done(null)
      }
    }
    attempt(undefined, false)
  })
}

export async function syncSwNotificationMeta({
  userId,
  showPreview = true,
  nicknamesByRoom = {},
  nicknamesByUser = {},
  roomSecretsByRoom = {},
  lockedRoomIds = [],
  mutedUntil = {},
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
        lockedRoomIds: Array.isArray(lockedRoomIds) ? lockedRoomIds.map(String) : [],
        mutedUntil,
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

/**
 * Merge a partial patch into the stored meta (used for lockedRoomIds, which
 * changes independently of the nickname/secret sync above). Refuses to
 * touch another account's meta.
 */
export async function patchSwNotificationMeta(userId, patch = {}) {
  if (!userId || !patch || typeof patch !== 'object' || Array.isArray(patch)) return false
  const db = await openSwMetaDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(SW_META_STORE, 'readwrite')
      const store = tx.objectStore(SW_META_STORE)
      const req = store.get(SW_META_KEY)
      req.onsuccess = () => {
        const current = req.result
        if (!current || String(current.userId) !== String(userId)) {
          resolve(false)
          return
        }
        store.put({ ...current, ...patch, key: SW_META_KEY, userId: String(userId), updatedAt: Date.now() })
      }
      tx.oncomplete = () => { try { db.close() } catch {}; resolve(true) }
      tx.onerror = () => { try { db.close() } catch {}; resolve(false) }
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
