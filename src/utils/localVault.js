/**
 * Per-user encrypted IndexedDB vault for sensitive local UI data:
 *   - starred messages (`starred`)
 *   - unsent message drafts (`drafts`)
 *   - custom contact nicknames/notes/wallpapers (`contact_custom`)
 *   - a separate wallpaper photo per room (`wallpaper:<room>`)
 *
 * Replaces global plaintext localStorage keys (`jdlx_chat_starred_messages`,
 * `jdlx_chat_drafts`, `jdlx_chat_contact_custom_data`) so decrypted text never
 * sits unencrypted at rest or leaks across user accounts.
 */

import {
  decryptLocalVaultData,
  encryptLocalVaultData,
} from './chatCrypto.js'

const VAULT_DB_NAME = 'jdlx-chat-local-vault'
const VAULT_STORE_NAME = 'entries'

export const LEGACY_LOCAL_VAULT_KEYS = {
  starred: 'jdlx_chat_starred_messages',
  drafts: 'jdlx_chat_drafts',
  contact_custom: 'jdlx_chat_contact_custom_data',
}

export const LOCAL_VAULT_KINDS = Object.keys(LEGACY_LOCAL_VAULT_KEYS)

function makeVaultKey(userId, kind) {
  return `${String(userId)}:${String(kind)}`
}

function openLocalVaultDb() {
  // Self-healing open (same pattern as chatCrypto): if a store-less open
  // ever poisoned this DB (empty at the right version, upgrade never fires
  // again), bump the version once so the entries store is really created.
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
        const request = version ? indexedDB.open(VAULT_DB_NAME, version) : indexedDB.open(VAULT_DB_NAME)
        request.onupgradeneeded = () => {
          try {
            const db = request.result
            if (!db.objectStoreNames.contains(VAULT_STORE_NAME)) {
              db.createObjectStore(VAULT_STORE_NAME, { keyPath: 'vaultKey' })
            }
          } catch {
            /* ignore */
          }
        }
        request.onsuccess = () => {
          const db = request.result
          let hasStore = false
          try {
            hasStore = db.objectStoreNames.contains(VAULT_STORE_NAME)
          } catch {
            hasStore = false
          }
          if (hasStore) return done(db)
          try { db.close() } catch { /* ignore */ }
          if (retried) return done(null)
          attempt((Number(db.version) || 1) + 1, true)
        }
        request.onerror = () => {
          if (!retried && typeof indexedDB.databases === 'function') {
            indexedDB.databases()
              .then((dbs) => {
                const found = (dbs || []).find((d) => d.name === VAULT_DB_NAME)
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

async function idbGetVaultRecord(vaultKey) {
  const db = await openLocalVaultDb()
  if (!db) return null
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VAULT_STORE_NAME, 'readonly')
      const req = tx.objectStore(VAULT_STORE_NAME).get(vaultKey)
      req.onsuccess = () => resolve(req.result || null)
      req.onerror = () => resolve(null)
      tx.oncomplete = () => { try { db.close() } catch {} }
    } catch {
      try { db.close() } catch {}
      resolve(null)
    }
  })
}

async function idbPutVaultRecord(vaultKey, userId, kind, ciphertext) {
  const db = await openLocalVaultDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VAULT_STORE_NAME, 'readwrite')
      const req = tx.objectStore(VAULT_STORE_NAME).put({
        vaultKey,
        userId: String(userId),
        kind,
        ciphertext,
        updatedAt: Date.now(),
      })
      req.onerror = () => resolve(false)
      // A successful put can still be rolled back at commit (e.g. quota).
      tx.oncomplete = () => { try { db.close() } catch {}; resolve(true) }
      tx.onabort = () => { try { db.close() } catch {}; resolve(false) }
    } catch {
      try { db.close() } catch {}
      resolve(false)
    }
  })
}

async function idbDeleteVaultRecord(vaultKey) {
  const db = await openLocalVaultDb()
  if (!db) return false
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(VAULT_STORE_NAME, 'readwrite')
      tx.objectStore(VAULT_STORE_NAME).delete(vaultKey)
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
 * Removes any legacy plaintext localStorage keys (global and legacy per-user variants).
 */
export function scrubLegacyLocalVaultStorage() {
  if (typeof localStorage === 'undefined') return
  try {
    Object.values(LEGACY_LOCAL_VAULT_KEYS).forEach((legacyKey) => {
      try {
        localStorage.removeItem(legacyKey)
      } catch {
        /* ignore */
      }
    })
  } catch {
    /* ignore */
  }
}

function consumeLegacyLocalStorageJson(kind) {
  const legacyKey = LEGACY_LOCAL_VAULT_KEYS[kind]
  if (!legacyKey || typeof localStorage === 'undefined') return null
  try {
    const raw = localStorage.getItem(legacyKey)
    localStorage.removeItem(legacyKey)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Object.keys(parsed).length > 0) {
      return parsed
    }
    return null
  } catch {
    try { localStorage.removeItem(legacyKey) } catch {}
    return null
  }
}

/**
 * Loads one per-user vault dictionary from IndexedDB, decrypting with the user's
 * non-extractable identity key. If no vault entry exists yet and a legacy global
 * localStorage entry is present, migrates it once into encrypted IndexedDB and
 * removes the plaintext localStorage copy immediately.
 */
export async function readEncryptedVaultEntry(userId, identity, kind) {
  if (!userId || !kind) return {}
  if (!identity?.privateKey) return {}

  const vaultKey = makeVaultKey(userId, kind)
  const record = await idbGetVaultRecord(vaultKey)
  if (record?.ciphertext) {
    // Scrub any remaining legacy plaintext key cleanly.
    consumeLegacyLocalStorageJson(kind)
    const decrypted = await decryptLocalVaultData(record.ciphertext, userId, identity, kind)
    return decrypted || {}
  }

  const migrated = consumeLegacyLocalStorageJson(kind)
  if (migrated) {
    await writeEncryptedVaultEntry(userId, identity, kind, migrated)
    return migrated
  }
  return {}
}

/**
 * Encrypts and stores one per-user dictionary into IndexedDB, deleting the record
 * cleanly when empty and ensuring legacy plaintext localStorage keys stay removed.
 */
export async function writeEncryptedVaultEntry(userId, identity, kind, dataObj) {
  if (!userId || !kind) return false
  const legacyKey = LEGACY_LOCAL_VAULT_KEYS[kind]
  if (legacyKey && typeof localStorage !== 'undefined') {
    try { localStorage.removeItem(legacyKey) } catch {}
  }

  const clean = dataObj && typeof dataObj === 'object' ? dataObj : {}
  const vaultKey = makeVaultKey(userId, kind)
  if (Object.keys(clean).length === 0) {
    return idbDeleteVaultRecord(vaultKey)
  }
  if (!identity?.privateKey) return false

  const ciphertext = await encryptLocalVaultData(clean, userId, identity, kind)
  return idbPutVaultRecord(vaultKey, userId, kind, ciphertext)
}

/**
 * Deletes every encrypted local vault record belonging to `userId`.
 */
export async function clearUserLocalVault(userId) {
  scrubLegacyLocalVaultStorage()
  if (!userId) return
  const keys = LOCAL_VAULT_KINDS.map((kind) => makeVaultKey(userId, kind))
  if (typeof IDBKeyRange !== 'undefined') {
    const prefix = makeVaultKey(userId, 'wallpaper:')
    keys.push(IDBKeyRange.bound(prefix, prefix + '\uffff'))
  }
  await Promise.all(keys.map(idbDeleteVaultRecord))
}
