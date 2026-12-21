/**
 * Message encryption for Official Chat.
 *
 * v2 (current, TRUE end-to-end encryption for direct chats):
 *   Each device generates a P-256 ECDH identity keypair. The private key stays
 *   in local storage/IndexedDB; only the public key is uploaded. For recovery
 *   on another device, the key may be uploaded as a PIN-encrypted blob that
 *   the server cannot decrypt.
 *   Both participants derive the same AES-256-GCM room key from
 *   ECDH(my private, peer public) -> HKDF-SHA256. The server only ever sees
 *   public keys and ciphertext, so it cannot read DM contents.
 *   Envelope: enc:v2:<iv_hex>:<ciphertext_hex>
 *
 * v1 (legacy, NOT end-to-end): the server generates the room secret and hands
 *   it to both participants, so the server can decrypt. Old messages stay
 *   readable through decryptChatMessage(); new direct messages use v2.
 *
 * Limitation worth knowing: the server distributes public keys, so without an
 * out-of-band fingerprint comparison a malicious server could substitute a
 * key (MITM). The Security & Data tab provides the safety-number comparison
 * (verifiedContacts) and warns when a peer's key changes, but users must
 * actually compare fingerprints out of band to close that gap.
 */

const KEY_CACHE = new Map()
const MAX_KEY_CACHE_SIZE = 128
let V2_KEY_CACHE = new WeakMap()
const IDENTITY_DB = 'jdlx-chat-e2ee'
const IDENTITY_STORE = 'identity'
const LOCAL_STORAGE_KEY_PREFIX = 'jdlx_chat_e2ee_jwk_'
const inMemoryIdentities = new Map()

/**
 * Web Crypto across browser and non-browser (tests) environments.
 */
function getCrypto() {
  if (typeof window !== 'undefined' && window.crypto?.subtle) return window.crypto
  if (typeof globalThis !== 'undefined' && globalThis.crypto?.subtle) return globalThis.crypto
  return null
}

/**
 * Convert a hex string to Uint8Array
 */
function hexToBytes(hex) {
  if (!hex || hex.length % 2 !== 0) return new Uint8Array(0)
  const bytes = new Uint8Array(hex.length / 2)
  for (let i = 0; i < hex.length; i += 2) {
    bytes[i / 2] = parseInt(hex.substr(i, 2), 16)
  }
  return bytes
}

/**
 * Convert Uint8Array to a hex string
 */
function bytesToHex(bytes) {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

function bytesToBase64(bytes) {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i])
  if (typeof btoa === 'function') return btoa(binary)
  return Buffer.from(bytes).toString('base64')
}

function base64ToBytes(value) {
  if (typeof atob === 'function') {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return bytes
  }
  return new Uint8Array(Buffer.from(value, 'base64'))
}

function cryptoError(message, code = null) {
  const err = new Error(message)
  err.nonRetryable = true
  if (code) err.code = code
  return err
}

function buildRoomAad(protocolVersion, roomId) {
  return new TextEncoder().encode(`JDLX-CHAT|${protocolVersion}|room:${String(roomId ?? '')}`)
}

/**
 * Derives a deterministic 256-bit AES-GCM CryptoKey for the specific room.
 * Combines roomSecret and roomId with SHA-256 HKDF/Digest. LEGACY (v1) only:
 * the server knows roomSecret, so this is not end-to-end encryption.
 */
export async function getRoomKey(roomSecret, roomId) {
  const cryptoObj = getCrypto()
  if (!cryptoObj) {
    return null
  }
  // No predictable fallback key: without the room secret we must not pretend
  // to encrypt - a `room_<id>` seed is guessable by anyone.
  if (!roomSecret) return null
  const effectiveSecret = roomSecret
  const cacheKey = `${roomId}:${effectiveSecret}`
  if (KEY_CACHE.has(cacheKey)) {
    return KEY_CACHE.get(cacheKey)
  }

  try {
    const rawSeed = `JDLX-E2EE-v1:${roomId}:${effectiveSecret}`
    const enc = new TextEncoder()
    const hashBuffer = await cryptoObj.subtle.digest('SHA-256', enc.encode(rawSeed))
    const cryptoKey = await cryptoObj.subtle.importKey(
      'raw',
      hashBuffer,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
    KEY_CACHE.set(cacheKey, cryptoKey)
    if (KEY_CACHE.size > MAX_KEY_CACHE_SIZE) {
      const firstKey = KEY_CACHE.keys().next().value
      KEY_CACHE.delete(firstKey)
    }
    return cryptoKey
  } catch (err) {
    console.warn('E2EE key derivation error:', err)
    return null
  }
}

/**
 * Encrypts a message string with 256-bit AES-GCM (legacy v1) using protocol+room AAD.
 * Output format: enc:v1:aad:<iv_hex>:<ciphertext_hex>
 * Never silently returns plaintext when roomSecret is missing.
 */
export async function encryptChatMessage(plaintext, roomSecret, roomId) {
  if (!plaintext || typeof plaintext !== 'string') return plaintext
  if (!roomSecret) {
    throw cryptoError('Room encryption key is missing', 'MISSING_ROOM_SECRET')
  }
  const cryptoObj = getCrypto()
  if (!cryptoObj) {
    throw cryptoError('Encryption is not supported in this environment')
  }

  const key = await getRoomKey(roomSecret, roomId)
  if (!key) {
    throw cryptoError('Could not initialize room encryption key')
  }

  try {
    // 12-byte cryptographically secure random IV
    const iv = cryptoObj.getRandomValues(new Uint8Array(12))
    const enc = new TextEncoder()
    const encoded = enc.encode(plaintext)

    const cipherBuffer = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: buildRoomAad('v1', roomId) },
      key,
      encoded
    )

    const ivHex = bytesToHex(iv)
    const cipherHex = bytesToHex(new Uint8Array(cipherBuffer))
    return `enc:v1:aad:${ivHex}:${cipherHex}`
  } catch (err) {
    console.warn('E2EE encryption error:', err)
    throw cryptoError('Could not encrypt message')
  }
}

/**
 * Decrypts an encrypted message string with 256-bit AES-GCM (legacy v1).
 * Fails closed to a locked placeholder whenever crypto or key is missing or auth fails.
 */
export async function decryptChatMessage(rawMessage, roomSecret, roomId) {
  if (!rawMessage || typeof rawMessage !== 'string') return rawMessage
  if (!rawMessage.startsWith('enc:v1:')) return rawMessage
  const cryptoObj = getCrypto()
  if (!cryptoObj || !roomSecret) return '🔒 [Encrypted Message]'

  try {
    const parts = rawMessage.split(':')
    let ivHex = ''
    let cipherHex = ''
    let aad = null
    if (parts.length === 5 && parts[2] === 'aad') {
      ivHex = parts[3]
      cipherHex = parts[4]
      aad = buildRoomAad('v1', roomId)
    } else if (parts.length === 4) {
      ivHex = parts[2]
      cipherHex = parts[3]
    } else {
      return '🔒 [Encrypted Message]'
    }

    const iv = hexToBytes(ivHex)
    const ciphertext = hexToBytes(cipherHex)
    if (!iv.length || !ciphertext.length) return '🔒 [Encrypted Message]'

    const key = await getRoomKey(roomSecret, roomId)
    if (!key) return '🔒 [Encrypted Message]'

    const algo = aad ? { name: 'AES-GCM', iv, additionalData: aad } : { name: 'AES-GCM', iv }
    const decryptedBuffer = await cryptoObj.subtle.decrypt(
      algo,
      key,
      ciphertext
    )

    const dec = new TextDecoder()
    return dec.decode(decryptedBuffer)
  } catch (err) {
    console.warn('E2EE decryption error:', err)
    return '🔒 [Encrypted Message]'
  }
}

/* ------------------------------------------------------------------ */
/* v2 - true end-to-end encryption (ECDH identity keys)                */
/* ------------------------------------------------------------------ */

// Open a database guaranteed to contain `storeName`. Self-heals databases
// previously poisoned by a store-less open (empty DB at the right version):
// the store can only be created during a version upgrade, so when an
// existing DB lacks it we bump the version once. VersionError (DB already
// healed concurrently to a higher version) is retried at the real version
// via indexedDB.databases() when available.
function openDbEnsuringStore(name, storeName, keyPath) {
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
        const request = version ? indexedDB.open(name, version) : indexedDB.open(name)
        request.onupgradeneeded = () => {
          try {
            const db = request.result
            if (!db.objectStoreNames.contains(storeName)) {
              db.createObjectStore(storeName, { keyPath })
            }
          } catch {
            /* ignore */
          }
        }
        request.onsuccess = () => {
          const db = request.result
          let hasStore = false
          try {
            hasStore = db.objectStoreNames.contains(storeName)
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
                const found = (dbs || []).find((d) => d.name === name)
                if (found?.version) attempt(found.version, true)
                else done(null)
              })
              .catch(() => done(null))
          } else {
            done(null)
          }
        }
        request.onblocked = () => done(null)
      } catch {
        done(null)
      }
    }
    attempt(undefined, false)
  })
}

function openIdentityDb() {
  return openDbEnsuringStore(IDENTITY_DB, IDENTITY_STORE, 'userId')
}

function hasRecoveryPinFlag(key) {
  if (typeof localStorage === 'undefined') return false
  try {
    return localStorage.getItem(`jdlx_chat_recovery_pin_set_${key}`) === 'true'
  } catch {
    return false
  }
}

function clearLegacyLocalStorageKey(key) {
  if (typeof localStorage === 'undefined') return
  try {
    localStorage.removeItem(`${LOCAL_STORAGE_KEY_PREFIX}${key}`)
  } catch {
    /* ignore */
  }
}

async function importIdentityPairFromJwk(cryptoObj, jwkPrivate, jwkPublic, extractable) {
  const privateKey = await cryptoObj.subtle.importKey(
    'jwk',
    jwkPrivate,
    { name: 'ECDH', namedCurve: 'P-256' },
    Boolean(extractable),
    ['deriveBits']
  )
  const publicKey = await cryptoObj.subtle.importKey(
    'jwk',
    jwkPublic,
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    []
  )
  return { privateKey, publicKey }
}

function buildCleanIdentityRecord(userId, privateKey, publicKey, publicKeyB64) {
  return {
    userId: String(userId),
    privateKey,
    publicKey,
    publicKeyB64
  }
}

export async function readIdentity(userId) {
  const key = String(userId)
  if (inMemoryIdentities.has(key)) return inMemoryIdentities.get(key)

  const cryptoObj = getCrypto()
  if (!cryptoObj) return null

  const pinSet = hasRecoveryPinFlag(key)

  // 1. Primary storage: IndexedDB holding CryptoKey objects only (never plaintext jwkPrivate in localStorage).
  const db = await openIdentityDb()
  if (db) {
    try {
      const stored = await new Promise((resolve) => {
        const tx = db.transaction(IDENTITY_STORE, 'readonly')
        const request = tx.objectStore(IDENTITY_STORE).get(key)
        request.onsuccess = () => resolve(request.result || null)
        request.onerror = () => resolve(null)
      })
      if (stored?.privateKey && stored?.publicKeyB64) {
        let clean = buildCleanIdentityRecord(key, stored.privateKey, stored.publicKey, stored.publicKeyB64)
        if (stored.jwkPrivate) {
          // Scrub raw jwkPrivate from older IndexedDB records and harden if backed up.
          if (pinSet && stored.jwkPublic) {
            const pair = await importIdentityPairFromJwk(cryptoObj, stored.jwkPrivate, stored.jwkPublic, false)
            clean = buildCleanIdentityRecord(key, pair.privateKey, pair.publicKey, stored.publicKeyB64)
          }
          await writeIdentity(clean)
        } else if (pinSet && stored.privateKey.extractable && stored.publicKey) {
          try {
            const jwkPriv = await cryptoObj.subtle.exportKey('jwk', stored.privateKey)
            const jwkPub = await cryptoObj.subtle.exportKey('jwk', stored.publicKey)
            const pair = await importIdentityPairFromJwk(cryptoObj, jwkPriv, jwkPub, false)
            clean = buildCleanIdentityRecord(key, pair.privateKey, pair.publicKey, stored.publicKeyB64)
            await writeIdentity(clean)
          } catch {
            /* keep existing usable key */
          }
        }
        clearLegacyLocalStorageKey(key)
        inMemoryIdentities.set(key, clean)
        return clean
      }
    } catch {
      /* fall through to legacy localStorage migration */
    } finally {
      try { db.close() } catch { /* ignore */ }
    }
  }

  // 2. One-time migration from legacy localStorage JWK JSON -> IndexedDB, then scrub localStorage.
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(`${LOCAL_STORAGE_KEY_PREFIX}${key}`)
      if (raw) {
        const parsed = JSON.parse(raw)
        if (parsed?.jwkPrivate && parsed?.jwkPublic && parsed?.publicKeyB64) {
          const { privateKey, publicKey } = await importIdentityPairFromJwk(
            cryptoObj,
            parsed.jwkPrivate,
            parsed.jwkPublic,
            !pinSet
          )
          const record = buildCleanIdentityRecord(key, privateKey, publicKey, parsed.publicKeyB64)
          const persistedToIdb = await writeIdentity(record)
          if (persistedToIdb) {
            clearLegacyLocalStorageKey(key)
          }
          return record
        }
      }
    } catch (err) {
      console.warn('E2EE identity migration error:', err)
    }
  }

  return null
}

// A session can use an in-memory key even if its IndexedDB write failed.
// Only an identity read back from disk may authorize a mailbox confirmation.
export async function readStoredIdentity(userId, identity) {
  if (!userId || !identity?.publicKeyB64) return null
  const db = await openIdentityDb()
  if (!db) return null
  try {
    const record = await new Promise((resolve) => {
      const tx = db.transaction(IDENTITY_STORE, 'readonly')
      const req = tx.objectStore(IDENTITY_STORE).get(String(userId))
      tx.oncomplete = () => resolve(req.result)
      tx.onabort = tx.onerror = () => resolve(null)
    })
    return record?.privateKey && record.publicKeyB64 === identity.publicKeyB64 ? record : null
  } finally {
    db.close()
  }
}

export async function clearIdentity(userId) {
  if (!userId) return
  const key = String(userId)
  inMemoryIdentities.delete(key)
  KEY_CACHE.clear()
  V2_KEY_CACHE = new WeakMap()

  clearLegacyLocalStorageKey(key)

  const db = await openIdentityDb()
  if (!db) return
  try {
    await new Promise((resolve) => {
      const tx = db.transaction(IDENTITY_STORE, 'readwrite')
      tx.objectStore(IDENTITY_STORE).delete(key)
      tx.oncomplete = resolve
      tx.onerror = resolve
      tx.onabort = resolve
    })
  } catch {
    /* ignore IDB delete errors */
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
}

async function writeIdentity(record) {
  const key = String(record.userId)
  const cleanRecord = buildCleanIdentityRecord(
    key,
    record.privateKey,
    record.publicKey,
    record.publicKeyB64
  )
  inMemoryIdentities.set(key, cleanRecord)

  const db = await openIdentityDb()
  if (!db) return false
  try {
    const written = await new Promise((resolve) => {
      const tx = db.transaction(IDENTITY_STORE, 'readwrite')
      tx.objectStore(IDENTITY_STORE).put(cleanRecord)
      tx.oncomplete = () => resolve(true)
      tx.onerror = () => resolve(false)
      tx.onabort = () => resolve(false)
    })
    if (!written) return false
    const verified = await new Promise((resolve) => {
      const tx = db.transaction(IDENTITY_STORE, 'readonly')
      const req = tx.objectStore(IDENTITY_STORE).get(key)
      req.onsuccess = () => resolve(Boolean(req.result?.privateKey && req.result?.publicKeyB64))
      req.onerror = () => resolve(false)
    })
    return verified
  } catch {
    return false
  } finally {
    try { db.close() } catch { /* ignore */ }
  }
}

/**
 * Restore an identity keypair from a JSON string containing exported JWKs.
 * PIN-protected restores default to extractable=false so raw key bytes cannot
 * be read back by script after unlocking.
 */
export async function restoreIdentityFromJwkString(userId, jwkString, { extractable = false } = {}) {
  if (!userId || !jwkString) return null
  const cryptoObj = getCrypto()
  if (!cryptoObj) return null
  try {
    const parsed = typeof jwkString === 'string' ? JSON.parse(jwkString) : jwkString
    if (parsed?.jwkPrivate && parsed?.jwkPublic && parsed?.publicKeyB64) {
      const { privateKey, publicKey } = await importIdentityPairFromJwk(
        cryptoObj,
        parsed.jwkPrivate,
        parsed.jwkPublic,
        extractable
      )
      const record = buildCleanIdentityRecord(userId, privateKey, publicKey, parsed.publicKeyB64)
      const persistedToIdb = await writeIdentity(record)
      if (persistedToIdb) {
        clearLegacyLocalStorageKey(String(userId))
      }
      return record
    }
  } catch (err) {
    console.warn('Failed to restore identity from JWK string:', err)
  }
  return null
}

/**
 * Replace an extractable identity key in IndexedDB/memory with a non-extractable
 * CryptoKey copy once a PIN-encrypted backup has been safely stored on the server.
 */
export async function hardenIdentityNonExtractable(userId, jwkPrivate, jwkPublic, publicKeyB64) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || !userId || !jwkPrivate || !jwkPublic || !publicKeyB64) return null
  try {
    const { privateKey, publicKey } = await importIdentityPairFromJwk(
      cryptoObj,
      jwkPrivate,
      jwkPublic,
      false
    )
    const record = buildCleanIdentityRecord(userId, privateKey, publicKey, publicKeyB64)
    const persisted = await writeIdentity(record)
    if (persisted) {
      clearLegacyLocalStorageKey(String(userId))
    }
    return record
  } catch (err) {
    console.warn('Could not harden identity keypair:', err)
    return null
  }
}

/**
 * Returns (creating + persisting on first use) this device's ECDH identity
 * keypair for a chat user. Defaults to non-extractable (extractable: false) so
 * runtime scripts cannot export the raw private key via exportKey('jwk').
 */
export async function getOrCreateIdentityKeypair(userId, serverBackupJwk = null, { extractable = false } = {}) {
  const key = String(userId || 'anonymous')
  const stored = await readIdentity(key)
  if (stored?.privateKey && stored?.publicKeyB64) return stored

  if (serverBackupJwk) {
    const restored = await restoreIdentityFromJwkString(key, serverBackupJwk, { extractable: Boolean(extractable) })
    if (restored?.privateKey && restored?.publicKeyB64) return restored
  }

  const cryptoObj = getCrypto()
  if (!cryptoObj) return null

  try {
    const pair = await cryptoObj.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      Boolean(extractable),
      ['deriveBits']
    )
    const spki = new Uint8Array(await cryptoObj.subtle.exportKey('spki', pair.publicKey))
    const record = buildCleanIdentityRecord(key, pair.privateKey, pair.publicKey, bytesToBase64(spki))
    await writeIdentity(record)
    return record
  } catch (err) {
    console.warn('E2EE identity key generation failed:', err)
    return null
  }
}

/**
 * Generates an identity pair cleanly for initial Recovery PIN setup, immediately
 * seals its JWK inside the PBKDF2-600k AES-GCM backup, and persists ONLY the
 * hardened non-extractable CryptoKey copy in IndexedDB/memory.
 */
export async function createBackedUpIdentityKeypair(userId, passphrase, options = {}) {
  const uid = String(userId || 'anonymous')
  const cryptoObj = getCrypto()
  if (!cryptoObj || !passphrase) return null

  try {
    const pair = await cryptoObj.subtle.generateKey(
      { name: 'ECDH', namedCurve: 'P-256' },
      true,
      ['deriveBits']
    )
    const spki = new Uint8Array(await cryptoObj.subtle.exportKey('spki', pair.publicKey))
    const publicKeyB64 = bytesToBase64(spki)
    const jwkPrivate = await cryptoObj.subtle.exportKey('jwk', pair.privateKey)
    const jwkPublic = await cryptoObj.subtle.exportKey('jwk', pair.publicKey)
    const jwkPayload = JSON.stringify({ jwkPrivate, jwkPublic, publicKeyB64 })

    const encryptedBackup = await encryptIdentityBackup(jwkPayload, passphrase)
    if (!encryptedBackup) return null

    if (options?.persist === false) {
      return {
        identity: { publicKeyB64, publicKey: pair.publicKey, privateKey: pair.privateKey },
        jwkPrivate,
        jwkPublic,
        publicKeyB64,
        encryptedBackup,
      }
    }

    const hardened = await hardenIdentityNonExtractable(uid, jwkPrivate, jwkPublic, publicKeyB64)
    if (!hardened) return null
    return { identity: hardened, encryptedBackup }
  } catch (err) {
    console.warn('Could not create PIN-backed identity keypair:', err)
    return null
  }
}

/**
 * Derives the shared AES-256-GCM key for a room:
 * ECDH(myPrivate, peerPublic) -> HKDF-SHA256(room). Both participants compute
 * the same key; the server never has either private key.
 */
export async function deriveRoomKeyV2(privateKey, peerPublicKeyB64, roomId) {
  const cryptoObj = getCrypto()
  const cleanPeerKey = (peerPublicKeyB64 && typeof peerPublicKeyB64 === 'string')
    ? peerPublicKeyB64.trim()
    : null
  if (!cryptoObj || !privateKey || !cleanPeerKey) return null

  let perKey = V2_KEY_CACHE.get(privateKey)
  if (!perKey) {
    perKey = new Map()
    V2_KEY_CACHE.set(privateKey, perKey)
  }
  const cacheKey = `${roomId}:${cleanPeerKey}`
  if (perKey.has(cacheKey)) return perKey.get(cacheKey)

  try {
    const peerKey = await cryptoObj.subtle.importKey(
      'spki',
      base64ToBytes(cleanPeerKey),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const sharedBits = await cryptoObj.subtle.deriveBits(
      { name: 'ECDH', public: peerKey },
      privateKey,
      256
    )
    const hkdfKey = await cryptoObj.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
    const enc = new TextEncoder()
    const aesKey = await cryptoObj.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: enc.encode('JDLX-E2EE-v2'),
        info: enc.encode(`room:${roomId}`)
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
    perKey.set(cacheKey, aesKey)
    return aesKey
  } catch (err) {
    console.warn('E2EE v2 key agreement error:', err)
    return null
  }
}

/**
 * Encrypts a direct-chat message with the ECDH-derived room key and binds
 * protocol version + room id via AES-GCM Additional Authenticated Data (AAD).
 * Output: enc:v2:aad:<iv_hex>:<ciphertext_hex>
 */
export async function encryptRoomMessageV2(plaintext, roomId, identity, peerPublicKeyB64) {
  if (!plaintext || typeof plaintext !== 'string') return plaintext
  if (roomId == null || String(roomId).trim() === '') {
    throw cryptoError('Missing room ID for end-to-end encryption')
  }
  const cryptoObj = getCrypto()
  const key = await deriveRoomKeyV2(identity?.privateKey, peerPublicKeyB64, roomId)
  if (!cryptoObj || !key) {
    throw cryptoError('Could not derive end-to-end encryption key')
  }

  try {
    const iv = cryptoObj.getRandomValues(new Uint8Array(12))
    const cipherBuffer = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: buildRoomAad('v2', roomId) },
      key,
      new TextEncoder().encode(plaintext)
    )
    return `enc:v2:aad:${bytesToHex(iv)}:${bytesToHex(new Uint8Array(cipherBuffer))}`
  } catch (err) {
    console.warn('E2EE v2 encryption error:', err)
    throw cryptoError('End-to-end encryption failed')
  }
}

/**
 * Decrypts a v2 direct-chat message. Returns a lock placeholder when the local
 * identity key or the peer key is missing, or when AAD/auth tag verification fails.
 */
export async function decryptRoomMessageV2(rawMessage, roomId, identity, peerPublicKeyB64) {
  if (!isV2Message(rawMessage)) return rawMessage
  const cryptoObj = getCrypto()
  const key = await deriveRoomKeyV2(identity?.privateKey, peerPublicKeyB64, roomId)
  if (!cryptoObj || !key) return '🔒 [Encrypted Message]'

  try {
    const parts = rawMessage.split(':')
    let ivHex = ''
    let cipherHex = ''
    let aad = null
    if (parts.length === 5 && parts[2] === 'aad') {
      ivHex = parts[3]
      cipherHex = parts[4]
      aad = buildRoomAad('v2', roomId)
    } else if (parts.length === 4) {
      ivHex = parts[2]
      cipherHex = parts[3]
    } else {
      return '🔒 [Encrypted Message]'
    }

    const iv = hexToBytes(ivHex)
    const ciphertext = hexToBytes(cipherHex)
    if (!iv.length || !ciphertext.length) return '🔒 [Encrypted Message]'

    const algo = aad ? { name: 'AES-GCM', iv, additionalData: aad } : { name: 'AES-GCM', iv }
    const plainBuffer = await cryptoObj.subtle.decrypt(
      algo,
      key,
      ciphertext
    )
    return new TextDecoder().decode(plainBuffer)
  } catch (err) {
    console.warn('E2EE v2 decryption error:', err)
    return '🔒 [Encrypted Message]'
  }
}

/**
 * Checks if a string is encrypted with Official Chat E2EE (v1 or v2).
 */
export function isEncryptedMessage(text) {
  return typeof text === 'string' && (text.startsWith('enc:v1:') || text.startsWith('enc:v2:'))
}

export function isV2Message(text) {
  return typeof text === 'string' && text.startsWith('enc:v2:')
}

/**
 * Explicit legacy/group rooms that are permitted to use room-secret v1 encryption.
 * Direct 1-to-1 rooms never use v1 unless explicitly marked as a legacy room.
 */
export function isLegacyV1Room(conv) {
  if (!conv || typeof conv !== 'object') return false
  return Boolean(
    conv.is_group ||
    conv.room_type === 'group' ||
    conv.legacy_room === true ||
    conv.allow_legacy_v1 === true ||
    conv.is_system === true
  )
}

export function getPeerPublicKeyFromConv(conv) {
  if (!conv || typeof conv !== 'object') return null
  const raw = conv.contact_public_key || conv.other_user?.public_key || ''
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed || null
}

export function getRoomSecretFromConv(conv, message = null) {
  const raw = message?.e2e_secret || conv?.e2e_secret || conv?.room_key || ''
  const trimmed = typeof raw === 'string' ? raw.trim() : ''
  return trimmed || null
}

/**
 * Resolves room encryption policy for both send gating and honest UI status badges.
 * Standard direct chats fail closed when peer public key or local private key is missing.
 */
export function resolveRoomEncryptionState(conv, identity, { identityNeedsPassphrase = false } = {}) {
  if (!conv) {
    return {
      mode: 'v2_blocked',
      canSend: false,
      isE2EE: false,
      isGroup: false,
      isLegacyRoom: false,
      peerKey: null,
      roomSecret: null,
      reason: 'no_conversation',
      warning: 'Conversation details are unavailable.',
    }
  }

  const isGroup = Boolean(conv.is_group || conv.room_type === 'group')
  const isLegacy = isLegacyV1Room(conv)
  const peerKey = getPeerPublicKeyFromConv(conv)
  const roomSecret = getRoomSecretFromConv(conv)

  if (isLegacy) {
    if (!roomSecret) {
      return {
        mode: 'legacy_blocked',
        canSend: false,
        isE2EE: false,
        isGroup,
        isLegacyRoom: true,
        peerKey: null,
        roomSecret: null,
        reason: 'missing_room_secret',
        warning: isGroup
          ? 'Group encryption key is unavailable. Refresh chats before sending.'
          : 'Room encryption key is unavailable. Refresh chats before sending.',
      }
    }
    return {
      mode: 'legacy_v1',
      canSend: true,
      isE2EE: false,
      isGroup,
      isLegacyRoom: true,
      peerKey: null,
      roomSecret,
      reason: null,
      warning: null,
    }
  }

  if (identityNeedsPassphrase) {
    return {
      mode: 'v2_blocked',
      canSend: false,
      isE2EE: false,
      isGroup: false,
      isLegacyRoom: false,
      peerKey,
      roomSecret,
      reason: 'pin_required',
      warning: 'Enter your Recovery PIN to unlock end-to-end encrypted messaging on this device.',
    }
  }

  if (!peerKey) {
    const label = conv.contact_name || conv.contact_username || 'This contact'
    return {
      mode: 'v2_blocked',
      canSend: false,
      isE2EE: false,
      isGroup: false,
      isLegacyRoom: false,
      peerKey: null,
      roomSecret,
      reason: 'missing_peer_key',
      warning: `${label}'s encryption key is missing. Sending is blocked so messages cannot be downgraded or sent in plaintext.`,
    }
  }

  if (!identity?.privateKey) {
    return {
      mode: 'v2_blocked',
      canSend: false,
      isE2EE: false,
      isGroup: false,
      isLegacyRoom: false,
      peerKey,
      roomSecret,
      reason: 'missing_identity_key',
      warning: 'Local encryption key is unavailable. Please unlock or refresh keys before sending.',
    }
  }

  return {
    mode: 'v2_ready',
    canSend: true,
    isE2EE: true,
    isGroup: false,
    isLegacyRoom: false,
    peerKey,
    roomSecret,
    reason: null,
    warning: null,
  }
}

/**
 * Encrypts outbound text strictly according to room policy:
 * - Direct chats MUST encrypt with pairwise ECDH v2 (never fall back to v1 or plaintext).
 * - Group / explicit legacy rooms encrypt with v1 room secret (never plaintext).
 */
export async function encryptMessageForRoom(
  plaintext,
  roomId,
  conv,
  identity,
  { identityNeedsPassphrase = false } = {}
) {
  if (!plaintext || typeof plaintext !== 'string') return plaintext
  const policy = resolveRoomEncryptionState(conv, identity, { identityNeedsPassphrase })
  if (policy.mode === 'v2_ready') {
    return encryptRoomMessageV2(plaintext, roomId, identity, policy.peerKey)
  }
  if (policy.mode === 'legacy_v1') {
    return encryptChatMessage(plaintext, policy.roomSecret, roomId)
  }
  throw cryptoError(policy.warning || 'Encryption key unavailable', policy.reason)
}

/**
 * Derives the raw 256-bit AES-GCM key bytes for a room so native APK background
 * notification services (AndroidKeyStore-encrypted) can decrypt previews and
 * encrypt Direct Replies without ever exporting the user's ECDH identity key.
 */
export async function exportRoomAesKeyBytes(
  roomId,
  conv,
  identity,
  { identityNeedsPassphrase = false } = {}
) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || roomId == null || !conv) return null
  const policy = resolveRoomEncryptionState(conv, identity, { identityNeedsPassphrase })
  if (!policy.canSend) return null

  try {
    if (policy.mode === 'v2_ready') {
      const peerCryptoKey = await cryptoObj.subtle.importKey(
        'spki',
        base64ToBytes(policy.peerKey),
        { name: 'ECDH', namedCurve: 'P-256' },
        false,
        []
      )
      const sharedBits = await cryptoObj.subtle.deriveBits(
        { name: 'ECDH', public: peerCryptoKey },
        identity.privateKey,
        256
      )
      const hkdfKey = await cryptoObj.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveBits'])
      const enc = new TextEncoder()
      const aesBits = await cryptoObj.subtle.deriveBits(
        {
          name: 'HKDF',
          hash: 'SHA-256',
          salt: enc.encode('JDLX-E2EE-v2'),
          info: enc.encode(`room:${roomId}`),
        },
        hkdfKey,
        256
      )
      return { m: 'v2', k: bytesToBase64(new Uint8Array(aesBits)) }
    }
    if (policy.mode === 'legacy_v1') {
      const rawSeed = `JDLX-E2EE-v1:${roomId}:${policy.roomSecret}`
      const hashBuffer = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(rawSeed))
      return { m: 'v1', k: bytesToBase64(new Uint8Array(hashBuffer)) }
    }
  } catch (err) {
    console.warn('Could not derive native room AES key:', err)
  }
  return null
}

/**
 * Decrypts inbound/stored payloads strictly according to envelope version:
 * - `enc:v2:` ONLY attempts ECDH v2 (NEVER coerces/downgrades to v1 room secret).
 * - `enc:v1:` ONLY decrypts when `allowLegacyV1` or `isLegacyV1Room(conv)` is true;
 *   otherwise blocks silent v1 injection with `_downgraded: true`.
 * - Plaintext in a non-legacy direct chat is surfaced with `_unencryptedWarning: true`.
 */
export async function decryptMessageForRoom(
  raw,
  {
    roomId,
    conv = null,
    identity = null,
    peerKeys = [],
    roomSecret = null,
    allowLegacyV1 = false,
    isSystemOrNonText = false,
  } = {}
) {
  if (!raw || typeof raw !== 'string') {
    return {
      text: raw,
      isEncrypted: false,
      locked: false,
      downgraded: false,
      tampered: false,
      unencryptedWarning: false,
      e2eeVersion: null,
    }
  }

  const explicitLegacy = Boolean(allowLegacyV1 || isLegacyV1Room(conv))
  const effectiveSecret = roomSecret || getRoomSecretFromConv(conv)
  const effectivePeerKeys = peerKeys.length
    ? peerKeys
    : (getPeerPublicKeyFromConv(conv) ? [getPeerPublicKeyFromConv(conv)] : [])

  if (isV2Message(raw)) {
    for (const pKey of effectivePeerKeys) {
      const v2Text = await decryptRoomMessageV2(raw, roomId, identity, pKey)
      if (v2Text && v2Text !== '🔒 [Encrypted Message]') {
        return {
          text: v2Text,
          isEncrypted: true,
          locked: false,
          downgraded: false,
          tampered: false,
          unencryptedWarning: false,
          e2eeVersion: 'v2',
        }
      }
    }
    return {
      text: '🔒 [Encrypted Message]',
      isEncrypted: true,
      locked: true,
      downgraded: false,
      tampered: true,
      unencryptedWarning: false,
      e2eeVersion: 'v2',
    }
  }

  if (raw.startsWith('enc:v1:')) {
    if (!explicitLegacy) {
      return {
        text: '🔒 [Downgraded Message Blocked]',
        isEncrypted: true,
        locked: true,
        downgraded: true,
        tampered: false,
        unencryptedWarning: false,
        e2eeVersion: 'v1',
      }
    }
    const v1Text = await decryptChatMessage(raw, effectiveSecret, roomId)
    const isLocked = !v1Text || v1Text === '🔒 [Encrypted Message]' || v1Text.startsWith('enc:v1:')
    return {
      text: isLocked ? '🔒 [Encrypted Message]' : v1Text,
      isEncrypted: true,
      locked: isLocked,
      downgraded: false,
      tampered: isLocked,
      unencryptedWarning: false,
      e2eeVersion: 'v1',
    }
  }

  return {
    text: raw,
    isEncrypted: false,
    locked: false,
    downgraded: false,
    tampered: false,
    unencryptedWarning: !explicitLegacy && !isSystemOrNonText,
    e2eeVersion: 'none',
  }
}

// -----------------------------------------------------------------------------
// Recovery backup: the identity JWK is encrypted with a user-chosen recovery
// PIN before it leaves the device. The PIN is never sent to the server, so a
// stored backup cannot be decrypted server-side.
// -----------------------------------------------------------------------------
const IDENTITY_BACKUP_PREFIX = 'jdlx:e2ee-backup:v1:'
// New backups use 1.2M PBKDF2 iterations (stored per-blob, so older blobs
// at lower counts still decrypt — see decryptIdentityBackup's accepted range).
const IDENTITY_BACKUP_ITERATIONS = 1200000

export function isEncryptedIdentityBackup(value) {
  return typeof value === 'string' && value.startsWith(IDENTITY_BACKUP_PREFIX)
}

async function deriveIdentityBackupKey(cryptoObj, passphrase, salt, iterations, extractable = false) {
  const material = await cryptoObj.subtle.importKey(
    'raw',
    new TextEncoder().encode(passphrase),
    'PBKDF2',
    false,
    ['deriveKey']
  )
  return cryptoObj.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    Boolean(extractable),
    ['encrypt', 'decrypt']
  )
}

/**
 * Encrypts the identity JWK JSON with a recovery PIN. Returns an opaque string
 * safe to store on the server, or null when crypto is unavailable.
 */
export async function encryptIdentityBackup(jwkString, passphrase) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || !jwkString || !passphrase) return null
  try {
    const salt = cryptoObj.getRandomValues(new Uint8Array(32))
    const iv = cryptoObj.getRandomValues(new Uint8Array(12))
    const key = await deriveIdentityBackupKey(cryptoObj, passphrase, salt, IDENTITY_BACKUP_ITERATIONS)
    const cipherBuffer = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(jwkString)
    )
    const payload = {
      v: 1,
      iterations: IDENTITY_BACKUP_ITERATIONS,
      salt: bytesToBase64(salt),
      iv: bytesToBase64(iv),
      ciphertext: bytesToBase64(new Uint8Array(cipherBuffer))
    }
    return IDENTITY_BACKUP_PREFIX + bytesToBase64(new TextEncoder().encode(JSON.stringify(payload)))
  } catch (err) {
    console.warn('E2EE backup encryption failed:', err)
    return null
  }
}

/**
 * Decrypts a recovery backup with the user's PIN. Returns the JWK JSON string,
 * or null for a wrong PIN / malformed backup.
 */
const _COMMON_WEAK_PINS = new Set([
  '123456', '1234567', '12345678', '123456789', '1234567890',
  '654321', '7654321', '87654321', '987654321', '987654',
  '012345', '543210', '112233', '121212', '123123', '111222',
  'abcdef', 'qwerty', 'password', 'pass123', 'jdlx123'
])

/**
 * Validate new recovery PIN strength (setup/change only — never blocks legacy unlocks).
 * Numeric-only PIN of at least 8 digits, so it is easy to remember and type
 * on a phone keypad while giving ~10^8 combinations against offline
 * brute-force of a leaked backup blob (6 digits was only ~10^6). Obvious
 * repeats/sequences are still rejected. Existing shorter/alphanumeric PINs
 * keep working for unlock: this validator is only called when a PIN is
 * saved (setup or change), never when one is verified.
 */
export function validateRecoveryPinStrength(passphrase) {
  const clean = typeof passphrase === 'string' ? passphrase.trim() : ''
  if (!clean) {
    return 'Recovery PIN must be at least 8 digits.'
  }
  if (!/^\d+$/.test(clean)) {
    return 'Recovery PIN must contain only numbers (e.g., 48291573).'
  }
  if (clean.length < 8) {
    return 'Recovery PIN must be at least 8 digits.'
  }
  const lower = clean.toLowerCase()
  if (/^(.)\1+$/.test(lower)) {
    return 'Choose a stronger Recovery PIN (avoid repeated digits).'
  }
  if (_COMMON_WEAK_PINS.has(lower) || /^(?:password|qwerty|12345678|abcd1234)/i.test(lower)) {
    return 'Choose a stronger Recovery PIN (avoid common patterns).'
  }
  return null
}

/**
 * Deterministic SHA-256 hex fingerprint for an SPKI public key string.
 */
export async function fingerprintPublicKey(publicKeyB64) {
  const clean = typeof publicKeyB64 === 'string' ? publicKeyB64.trim() : ''
  const cryptoObj = getCrypto()
  if (!clean || !cryptoObj) return ''
  try {
    const digest = await cryptoObj.subtle.digest('SHA-256', new TextEncoder().encode(clean))
    return bytesToHex(new Uint8Array(digest))
  } catch {
    return ''
  }
}

export async function decryptIdentityBackup(blob, passphrase) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || !isEncryptedIdentityBackup(blob) || !passphrase) return null
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64ToBytes(blob.slice(IDENTITY_BACKUP_PREFIX.length))))
    const iterations = Number(payload?.iterations)
    if (!payload?.salt || !payload?.iv || !payload?.ciphertext) return null
    // Accepted range covers legacy blobs (older, lower counts) through the
    // current 1.2M; the cap stops a hostile blob from hanging the client.
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 3000000) return null
    const key = await deriveIdentityBackupKey(
      cryptoObj,
      passphrase,
      base64ToBytes(payload.salt),
      iterations
    )
    const plainBuffer = await cryptoObj.subtle.decrypt(
      { name: 'AES-GCM', iv: base64ToBytes(payload.iv) },
      key,
      base64ToBytes(payload.ciphertext)
    )
    return new TextDecoder().decode(plainBuffer)
  } catch {
    return null
  }
}

/**
 * Proof-of-unlock verifier for a backup blob + PIN: HMAC-SHA256 over the
 * PIN-derived key, hex-encoded. Stored server-side (never the PIN or key)
 * so POST /keys/backup/attempt only clears the brute-force lockout when
 * the client proves it actually derived the correct key — a bare
 * "succeeded" claim from any session token is ignored. Returns null when
 * crypto is unavailable or the blob is malformed.
 */
export async function identityBackupVerifierForBlob(blob, passphrase) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || !isEncryptedIdentityBackup(blob) || !passphrase) return null
  try {
    const payload = JSON.parse(new TextDecoder().decode(base64ToBytes(blob.slice(IDENTITY_BACKUP_PREFIX.length))))
    const iterations = Number(payload?.iterations)
    if (!payload?.salt || !payload?.iv || !payload?.ciphertext) return null
    if (!Number.isFinite(iterations) || iterations < 10000 || iterations > 3000000) return null
    const derived = await deriveIdentityBackupKey(
      cryptoObj,
      passphrase,
      base64ToBytes(payload.salt),
      iterations,
      true
    )
    const rawKey = await cryptoObj.subtle.exportKey('raw', derived)
    const hmacKey = await cryptoObj.subtle.importKey(
      'raw',
      rawKey,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    )
    const sig = await cryptoObj.subtle.sign(
      'HMAC',
      hmacKey,
      new TextEncoder().encode('jdlx-backup-verify-v1')
    )
    return bytesToHex(new Uint8Array(sig))
  } catch {
    return null
  }
}

// -----------------------------------------------------------------------------
// Personal Our Memories encryption: derives a deterministic AES-256-GCM key
// from the user's own ECDH keypair (privateKey + publicKeyB64 -> HKDF).
// Works with non-extractable keys and survives Recovery PIN restoration.
// -----------------------------------------------------------------------------
const PERSONAL_MEMORY_PREFIX = 'enc:v2mem:'
let PERSONAL_MEMORY_KEY_CACHE = new WeakMap()

export function isEncryptedMemory(text) {
  return typeof text === 'string' && text.startsWith(PERSONAL_MEMORY_PREFIX)
}

async function derivePersonalMemoryKey(identity, userId) {
  const cryptoObj = getCrypto()
  if (!cryptoObj || !identity?.privateKey || !identity?.publicKeyB64) return null
  const uid = String(userId || 'self')
  let byUser = PERSONAL_MEMORY_KEY_CACHE.get(identity.privateKey)
  if (!byUser) {
    byUser = new Map()
    PERSONAL_MEMORY_KEY_CACHE.set(identity.privateKey, byUser)
  }
  if (byUser.has(uid)) return byUser.get(uid)

  try {
    const selfPub = await cryptoObj.subtle.importKey(
      'spki',
      base64ToBytes(identity.publicKeyB64),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      []
    )
    const sharedBits = await cryptoObj.subtle.deriveBits(
      { name: 'ECDH', public: selfPub },
      identity.privateKey,
      256
    )
    const hkdfKey = await cryptoObj.subtle.importKey('raw', sharedBits, 'HKDF', false, ['deriveKey'])
    const enc = new TextEncoder()
    const aesKey = await cryptoObj.subtle.deriveKey(
      {
        name: 'HKDF',
        hash: 'SHA-256',
        salt: enc.encode('JDLX-MEMORIES-v1'),
        info: enc.encode(`user:${uid}`)
      },
      hkdfKey,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
    byUser.set(uid, aesKey)
    return aesKey
  } catch (err) {
    console.warn('Personal memory key derivation error:', err)
    return null
  }
}

/**
 * Encrypts a personal Memory snapshot JSON payload client-side.
 * Output: enc:v2mem:<iv_hex>:<ciphertext_hex>
 */
export async function encryptPersonalMemory(payloadObjOrText, userId, identity) {
  const cryptoObj = getCrypto()
  const key = await derivePersonalMemoryKey(identity, userId)
  if (!cryptoObj || !key) {
    throw cryptoError('Could not derive personal encryption key for Our Memories')
  }
  const serialized = typeof payloadObjOrText === 'string'
    ? payloadObjOrText
    : JSON.stringify(payloadObjOrText || {})
  try {
    const iv = cryptoObj.getRandomValues(new Uint8Array(12))
    const cipherBuffer = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      new TextEncoder().encode(serialized)
    )
    return `${PERSONAL_MEMORY_PREFIX}${bytesToHex(iv)}:${bytesToHex(new Uint8Array(cipherBuffer))}`
  } catch (err) {
    console.warn('Personal memory encryption error:', err)
    throw cryptoError('Memory encryption failed')
  }
}

/**
 * Decrypts a personal Memory snapshot. Returns { text, note, locked: false, ... }
 * or { text: lock placeholder, note: '', locked: true } if key is unavailable.
 */
export async function decryptPersonalMemory(rawSnapshot, userId, identity) {
  if (!rawSnapshot || typeof rawSnapshot !== 'string') {
    return { text: '', note: '', locked: false }
  }
  if (!isEncryptedMemory(rawSnapshot)) {
    try {
      const parsed = JSON.parse(rawSnapshot)
      if (parsed && typeof parsed === 'object') {
        return { text: parsed.text || '', note: parsed.note || '', ...parsed, locked: false }
      }
    } catch {
      /* treat as plain text fallback */
    }
    return { text: rawSnapshot, note: '', locked: false }
  }

  const cryptoObj = getCrypto()
  const key = await derivePersonalMemoryKey(identity, userId)
  if (!cryptoObj || !key) {
    return { text: '🔒 [Locked Memory — unlock E2EE key to view]', note: '', locked: true }
  }

  try {
    const parts = rawSnapshot.split(':')
    if (parts.length !== 4) {
      return { text: '🔒 [Locked Memory]', note: '', locked: true }
    }
    const plainBuffer = await cryptoObj.subtle.decrypt(
      { name: 'AES-GCM', iv: hexToBytes(parts[2]) },
      key,
      hexToBytes(parts[3])
    )
    const decoded = new TextDecoder().decode(plainBuffer)
    try {
      const parsed = JSON.parse(decoded)
      if (parsed && typeof parsed === 'object') {
        return { text: parsed.text || '', note: parsed.note || '', ...parsed, locked: false }
      }
    } catch {
      /* non-json payload */
    }
    return { text: decoded, note: '', locked: false }
  } catch {
    return { text: '🔒 [Locked Memory — key mismatch]', note: '', locked: true }
  }
}

const LOCAL_VAULT_PREFIX = 'enc:v2vault:'

function buildVaultAad(userId, kind) {
  return new TextEncoder().encode(`JDLX-VAULT-v1|user:${String(userId ?? '')}|kind:${String(kind || 'default')}`)
}

export function isEncryptedVaultPayload(value) {
  return typeof value === 'string' && value.startsWith(LOCAL_VAULT_PREFIX)
}

/**
 * Encrypts per-user local data (starred messages, drafts, contact notes) using
 * a key derived from the non-extractable IndexedDB ECDH identity key and bound
 * to both userId and data kind via AES-GCM AAD.
 */
export async function encryptLocalVaultData(payloadObj, userId, identity, kind = 'default') {
  const cryptoObj = getCrypto()
  const key = await derivePersonalMemoryKey(identity, userId)
  if (!cryptoObj || !key) {
    throw cryptoError('Could not derive personal local vault encryption key')
  }
  const serialized = JSON.stringify(payloadObj ?? {})
  try {
    const iv = cryptoObj.getRandomValues(new Uint8Array(12))
    const cipherBuffer = await cryptoObj.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: buildVaultAad(userId, kind) },
      key,
      new TextEncoder().encode(serialized)
    )
    return `${LOCAL_VAULT_PREFIX}${bytesToHex(iv)}:${bytesToHex(new Uint8Array(cipherBuffer))}`
  } catch (err) {
    console.warn('Local vault encryption error:', err)
    throw cryptoError('Local vault encryption failed')
  }
}

/**
 * Decrypts a local vault ciphertext payload for the specific user + kind.
 * Returns null if missing, corrupt, wrong user, or wrong key.
 */
export async function decryptLocalVaultData(rawCiphertext, userId, identity, kind = 'default') {
  if (!isEncryptedVaultPayload(rawCiphertext)) return null
  const cryptoObj = getCrypto()
  const key = await derivePersonalMemoryKey(identity, userId)
  if (!cryptoObj || !key) return null

  try {
    const parts = rawCiphertext.split(':')
    if (parts.length !== 4) return null
    const iv = hexToBytes(parts[2])
    const ciphertext = hexToBytes(parts[3])
    if (!iv.length || !ciphertext.length) return null

    const plainBuffer = await cryptoObj.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: buildVaultAad(userId, kind) },
      key,
      ciphertext
    )
    const decoded = new TextDecoder().decode(plainBuffer)
    const parsed = JSON.parse(decoded)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}
