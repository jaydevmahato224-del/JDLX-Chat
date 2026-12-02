import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearIdentity,
  decryptPersonalMemory,
  decryptRoomMessageV2,
  encryptChatMessage,
  encryptPersonalMemory,
  encryptRoomMessageV2,
  fingerprintPublicKey,
  getOrCreateIdentityKeypair,
  hardenIdentityNonExtractable,
  isEncryptedMemory,
  readIdentity,
  restoreIdentityFromJwkString,
  validateRecoveryPinStrength
} from './chatCrypto.js'

function installMockStorageAndIdb() {
  const lsMap = new Map()
  const idbStore = new Map()

  globalThis.localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => { lsMap.set(k, String(v)) },
    removeItem: (k) => { lsMap.delete(k) }
  }

  function makeReq(executor) {
    const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null }
    queueMicrotask(() => {
      try {
        executor(req)
      } catch (err) {
        if (req.onerror) req.onerror(err)
      }
    })
    return req
  }

  globalThis.indexedDB = {
    open() {
      const req = {
        result: {
          objectStoreNames: { contains: () => true },
          createObjectStore: () => {},
          close: () => {},
          transaction() {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore() {
                return {
                  get: (k) => makeReq((r) => {
                    r.result = idbStore.has(k) ? idbStore.get(k) : undefined
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  }),
                  put: (val) => makeReq((r) => {
                    idbStore.set(val.userId, val)
                    r.result = val.userId
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  }),
                  delete: (k) => makeReq((r) => {
                    idbStore.delete(k)
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  })
                }
              }
            }
            return tx
          }
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null
      }
      queueMicrotask(() => {
        if (req.onupgradeneeded) req.onupgradeneeded()
        if (req.onsuccess) req.onsuccess()
      })
      return req
    }
  }

  return { lsMap, idbStore }
}

test('Group C: localStorage JWK migrates to IndexedDB cleanly and scrubs plaintext key', async () => {
  const { lsMap, idbStore } = installMockStorageAndIdb()
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  const spki = new Uint8Array(await globalThis.crypto.subtle.exportKey('spki', pair.publicKey))
  const pubB64 = Buffer.from(spki).toString('base64')
  const jwkPrivate = await globalThis.crypto.subtle.exportKey('jwk', pair.privateKey)
  const jwkPublic = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey)

  const uid = 'mig_101'
  lsMap.set(`jdlx_chat_recovery_pin_set_${uid}`, 'true')
  lsMap.set(`jdlx_chat_e2ee_jwk_${uid}`, JSON.stringify({ jwkPrivate, jwkPublic, publicKeyB64: pubB64 }))

  const migrated = await readIdentity(uid)
  assert.ok(migrated?.privateKey)
  assert.equal(migrated.publicKeyB64, pubB64)
  assert.equal(migrated.privateKey.extractable, false)
  assert.equal('jwkPrivate' in migrated, false)
  assert.equal(lsMap.has(`jdlx_chat_e2ee_jwk_${uid}`), false)
  assert.equal('jwkPrivate' in idbStore.get(uid), false)
  await assert.rejects(() => globalThis.crypto.subtle.exportKey('jwk', migrated.privateKey))
  await clearIdentity(uid)
})

test('Group C: new keypair never writes jwkPrivate to localStorage and hardens cleanly', async () => {
  const { lsMap, idbStore } = installMockStorageAndIdb()
  const uid = 'new_202'
  const created = await getOrCreateIdentityKeypair(uid)
  assert.ok(created?.privateKey)
  assert.equal(lsMap.has(`jdlx_chat_e2ee_jwk_${uid}`), false)
  assert.equal('jwkPrivate' in idbStore.get(uid), false)

  const jwkPrivate = await globalThis.crypto.subtle.exportKey('jwk', created.privateKey)
  const jwkPublic = await globalThis.crypto.subtle.exportKey('jwk', created.publicKey)
  const hardened = await hardenIdentityNonExtractable(uid, jwkPrivate, jwkPublic, created.publicKeyB64)
  assert.equal(hardened.privateKey.extractable, false)

  // Non-extractable restored key can still perform ECDH + AES-GCM v2 round-trip.
  const peer = await getOrCreateIdentityKeypair('peer_202')
  const ct = await encryptRoomMessageV2('Secret hello', 'room_99', hardened, peer.publicKeyB64)
  assert.ok(ct.startsWith('enc:v2:'))
  const pt = await decryptRoomMessageV2(ct, 'room_99', peer, hardened.publicKeyB64)
  assert.equal(pt, 'Secret hello')

  const restored = await restoreIdentityFromJwkString('restored_202', JSON.stringify({
    jwkPrivate, jwkPublic, publicKeyB64: created.publicKeyB64
  }))
  assert.equal(restored.privateKey.extractable, false)
  await clearIdentity(uid)
  await clearIdentity('peer_202')
  await clearIdentity('restored_202')
})

test('Group C: encryptRoomMessageV2 and encryptChatMessage fail closed when crypto fails', async () => {
  installMockStorageAndIdb()
  const alice = await getOrCreateIdentityKeypair('fail_303')

  // Corrupt peer key must throw non-retryable crypto error instead of leaking plaintext.
  await assert.rejects(
    () => encryptRoomMessageV2('Sensitive message', 'room_1', alice, 'not-a-valid-key'),
    (err) => err?.nonRetryable === true
  )

  // Legacy room without secret keeps returning plaintext, while present secret fails closed without crypto.
  assert.equal(await encryptChatMessage('hello', null, 'room_1'), 'hello')
  const realCrypto = globalThis.crypto
  try {
    Object.defineProperty(globalThis, 'crypto', { value: undefined, configurable: true })
    await assert.rejects(
      () => encryptChatMessage('Sensitive v1', 'secret-123', 'room_1'),
      (err) => err?.nonRetryable === true
    )
  } finally {
    Object.defineProperty(globalThis, 'crypto', { value: realCrypto, configurable: true })
  }
  await clearIdentity('fail_303')
})

test('Group C: PIN strength rules and deterministic key fingerprinting', async () => {
  assert.ok(validateRecoveryPinStrength('12345'))
  assert.ok(validateRecoveryPinStrength('123456'))
  assert.ok(validateRecoveryPinStrength('654321'))
  assert.ok(validateRecoveryPinStrength('000000'))
  assert.ok(validateRecoveryPinStrength('aaaaaa'))
  assert.equal(validateRecoveryPinStrength('482915'), null)
  assert.equal(validateRecoveryPinStrength('Jdlx#2026Pin'), null)

  const h1 = await fingerprintPublicKey('abc-pub-key-1')
  const h2 = await fingerprintPublicKey('abc-pub-key-1')
  const h3 = await fingerprintPublicKey('abc-pub-key-2')
  assert.equal(h1.length, 64)
  assert.equal(h1, h2)
  assert.notEqual(h1, h3)
})

test('Order 2: personal Our Memories encryption keeps data E2EE and isolated per user', async () => {
  installMockStorageAndIdb()
  const alice = await getOrCreateIdentityKeypair('mem_alice_1')
  const bob = await getOrCreateIdentityKeypair('mem_bob_2')

  const blob = await encryptPersonalMemory(
    { text: 'First trip together!', note: 'Unforgettable sunset', room_title: 'Alice' },
    'mem_alice_1',
    alice
  )
  assert.equal(isEncryptedMemory(blob), true)
  assert.equal(blob.includes('First trip'), false)

  const decAlice = await decryptPersonalMemory(blob, 'mem_alice_1', alice)
  assert.equal(decAlice.locked, false)
  assert.equal(decAlice.text, 'First trip together!')
  assert.equal(decAlice.note, 'Unforgettable sunset')

  // Bob cannot decrypt Alice's personal memory snapshot
  const decBob = await decryptPersonalMemory(blob, 'mem_bob_2', bob)
  assert.equal(decBob.locked, true)

  // Missing identity key fails closed on decrypt and fails closed on encrypt
  await assert.rejects(
    () => encryptPersonalMemory({ text: 'secret' }, 'mem_alice_1', null),
    (err) => err?.nonRetryable === true
  )

  await clearIdentity('mem_alice_1')
  await clearIdentity('mem_bob_2')
})
