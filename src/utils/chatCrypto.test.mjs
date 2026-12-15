import test from 'node:test'
import assert from 'node:assert/strict'
import {
  clearIdentity,
  createBackedUpIdentityKeypair,
  decryptChatMessage,
  decryptIdentityBackup,
  decryptMessageForRoom,
  decryptPersonalMemory,
  decryptRoomMessageV2,
  encryptChatMessage,
  encryptMessageForRoom,
  encryptPersonalMemory,
  encryptRoomMessageV2,
  exportRoomAesKeyBytes,
  fingerprintPublicKey,
  encryptIdentityBackup,
  identityBackupVerifierForBlob,
  getOrCreateIdentityKeypair,
  hardenIdentityNonExtractable,
  isEncryptedMemory,
  readIdentity,
  resolveRoomEncryptionState,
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

test('Group C: new keypair defaults to extractable:false and backed-up flow encrypts safely', async () => {
  const { lsMap, idbStore } = installMockStorageAndIdb()
  const uid = 'new_202'
  const created = await getOrCreateIdentityKeypair(uid)
  assert.ok(created?.privateKey)
  assert.equal(created.privateKey.extractable, false)
  await assert.rejects(() => globalThis.crypto.subtle.exportKey('jwk', created.privateKey))
  assert.equal(lsMap.has(`jdlx_chat_e2ee_jwk_${uid}`), false)
  assert.equal('jwkPrivate' in idbStore.get(uid), false)

  // createBackedUpIdentityKeypair mints an encrypted PIN backup and persists only extractable:false
  const backedUp = await createBackedUpIdentityKeypair('new_203', 'Jdlx#2026Pin')
  assert.ok(backedUp?.identity?.privateKey)
  assert.ok(backedUp?.encryptedBackup)
  assert.equal(backedUp.identity.privateKey.extractable, false)
  assert.equal('jwkPrivate' in idbStore.get('new_203'), false)

  const decryptedJwk = await decryptIdentityBackup(backedUp.encryptedBackup, 'Jdlx#2026Pin')
  const backedUpRestored = await restoreIdentityFromJwkString('new_203_restored', decryptedJwk)
  assert.equal(backedUpRestored.publicKeyB64, backedUp.identity.publicKeyB64)
  assert.equal(backedUpRestored.privateKey.extractable, false)

  // Explicit opt-in extractable keypair still hardens cleanly to extractable:false
  const legacyFlow = await getOrCreateIdentityKeypair('legacy_204', null, { extractable: true })
  const jwkPrivate = await globalThis.crypto.subtle.exportKey('jwk', legacyFlow.privateKey)
  const jwkPublic = await globalThis.crypto.subtle.exportKey('jwk', legacyFlow.publicKey)
  const hardened = await hardenIdentityNonExtractable('legacy_204', jwkPrivate, jwkPublic, legacyFlow.publicKeyB64)
  assert.equal(hardened.privateKey.extractable, false)

  // Non-extractable restored key can still perform ECDH + AES-GCM v2 round-trip.
  const peer = await getOrCreateIdentityKeypair('peer_202')
  const ct = await encryptRoomMessageV2('Secret hello', 'room_99', hardened, peer.publicKeyB64)
  assert.ok(ct.startsWith('enc:v2:'))
  const pt = await decryptRoomMessageV2(ct, 'room_99', peer, hardened.publicKeyB64)
  assert.equal(pt, 'Secret hello')

  const restored = await restoreIdentityFromJwkString('restored_202', JSON.stringify({
    jwkPrivate, jwkPublic, publicKeyB64: legacyFlow.publicKeyB64
  }))
  assert.equal(restored.privateKey.extractable, false)
  await clearIdentity(uid)
  await clearIdentity('new_203')
  await clearIdentity('new_203_restored')
  await clearIdentity('legacy_204')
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

  // Missing roomSecret must fail closed (never silently emit plaintext), and missing crypto must fail closed too.
  await assert.rejects(
    () => encryptChatMessage('hello', null, 'room_1'),
    (err) => err?.nonRetryable === true && err?.code === 'MISSING_ROOM_SECRET'
  )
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

test('Group C: PIN strength rules require min 6 numeric digits and deterministic key fingerprinting', async () => {
  assert.ok(validateRecoveryPinStrength('12345')) // too short (< 6 digits)
  assert.ok(validateRecoveryPinStrength('123456')) // common weak PIN
  assert.ok(validateRecoveryPinStrength('654321')) // common weak PIN
  assert.ok(validateRecoveryPinStrength('000000')) // repeated digit
  assert.ok(validateRecoveryPinStrength('aaaaaa')) // letters rejected (numbers only)
  assert.ok(validateRecoveryPinStrength('48291a')) // letters rejected (numbers only)
  assert.ok(validateRecoveryPinStrength('12345678')) // common weak PIN
  assert.ok(validateRecoveryPinStrength('abcdefgh')) // letters only rejected
  assert.ok(validateRecoveryPinStrength('jdlx2026')) // letters rejected (numbers only)
  assert.ok(validateRecoveryPinStrength('Jdlx#2026Pin')) // symbols/letters rejected
  assert.ok(validateRecoveryPinStrength('482915')) // 6 digits now too short for NEW pins
  assert.ok(validateRecoveryPinStrength('4829157')) // 7 digits still too short
  assert.equal(validateRecoveryPinStrength('48291573'), null) // 8-digit numeric accepted
  assert.equal(validateRecoveryPinStrength('7392018465'), null) // longer numeric accepted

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

test('Issue 3: AAD binding prevents cross-room replay and prefix/version tampering', async () => {
  installMockStorageAndIdb()
  const alice = await getOrCreateIdentityKeypair('aad_alice')
  const bob = await getOrCreateIdentityKeypair('aad_bob')

  const v2 = await encryptRoomMessageV2('Private note', 'room_A', alice, bob.publicKeyB64)
  assert.ok(v2.startsWith('enc:v2:aad:'))
  assert.equal(await decryptRoomMessageV2(v2, 'room_A', bob, alice.publicKeyB64), 'Private note')

  // Moving ciphertext to another room or stripping `:aad:` must fail authentication
  assert.equal(await decryptRoomMessageV2(v2, 'room_B', bob, alice.publicKeyB64), '🔒 [Encrypted Message]')
  const strippedV2 = v2.replace('enc:v2:aad:', 'enc:v2:')
  assert.equal(await decryptRoomMessageV2(strippedV2, 'room_A', bob, alice.publicKeyB64), '🔒 [Encrypted Message]')

  const v1 = await encryptChatMessage('Group note', 'group-secret-xyz', 'room_G1')
  assert.ok(v1.startsWith('enc:v1:aad:'))
  assert.equal(await decryptChatMessage(v1, 'group-secret-xyz', 'room_G1'), 'Group note')
  assert.equal(await decryptChatMessage(v1, 'group-secret-xyz', 'room_G2'), '🔒 [Encrypted Message]')
  const strippedV1 = v1.replace('enc:v1:aad:', 'enc:v1:')
  assert.equal(await decryptChatMessage(strippedV1, 'group-secret-xyz', 'room_G1'), '🔒 [Encrypted Message]')

  await clearIdentity('aad_alice')
  await clearIdentity('aad_bob')
})

test('Issue 3: blocks missing peer key on send and blocks enc:v2->v1 downgrade on read', async () => {
  installMockStorageAndIdb()
  const alice = await getOrCreateIdentityKeypair('dg_alice')
  const bob = await getOrCreateIdentityKeypair('dg_bob')
  const serverSecret = 'server-known-secret-1234567890'

  // 1. Direct room missing peer public key MUST block sending (even with e2e_secret present)
  const missingPeerConv = {
    id: 77,
    room_type: 'direct',
    is_group: false,
    contact_name: 'Bob',
    contact_public_key: null,
    e2e_secret: serverSecret,
  }
  const missingPolicy = resolveRoomEncryptionState(missingPeerConv, alice)
  assert.equal(missingPolicy.canSend, false)
  assert.equal(missingPolicy.reason, 'missing_peer_key')
  await assert.rejects(
    () => encryptMessageForRoom('Secret text', 77, missingPeerConv, alice),
    (err) => err?.nonRetryable === true && err?.code === 'missing_peer_key'
  )

  // 2. Recovery PIN lock MUST block sending rather than falling back
  const readyDirectConv = {
    id: 77,
    room_type: 'direct',
    is_group: false,
    contact_public_key: bob.publicKeyB64,
    e2e_secret: serverSecret,
  }
  await assert.rejects(
    () => encryptMessageForRoom('Secret text', 77, readyDirectConv, alice, { identityNeedsPassphrase: true }),
    (err) => err?.nonRetryable === true && err?.code === 'pin_required'
  )

  // 3. Explicit group / legacy_room IS allowed to use v1 AAD encryption (and blocks if secret is missing)
  const groupConv = { id: 88, room_type: 'group', is_group: true, e2e_secret: serverSecret }
  const groupCipher = await encryptMessageForRoom('Hello group', 88, groupConv, alice)
  assert.ok(groupCipher.startsWith('enc:v1:aad:'))
  await assert.rejects(
    () => encryptMessageForRoom('Hello group', 88, { id: 88, is_group: true }, alice),
    (err) => err?.nonRetryable === true && err?.code === 'missing_room_secret'
  )

  // 4. Read-side downgrade: crafted enc:v2 forged using server v1 secret MUST NOT coerce to enc:v1
  const craftedV1 = await encryptChatMessage('Forged by server', serverSecret, 77)
  const spoofedAsV2 = craftedV1.replace('enc:v1:', 'enc:v2:')
  const v2Check = await decryptMessageForRoom(spoofedAsV2, {
    roomId: 77,
    conv: readyDirectConv,
    identity: alice,
    peerKeys: [bob.publicKeyB64],
    roomSecret: serverSecret,
  })
  assert.equal(v2Check.locked, true)
  assert.equal(v2Check.tampered, true)
  assert.notEqual(v2Check.text, 'Forged by server')

  // 5. Read-side downgrade: enc:v1 injected into non-legacy direct room MUST be blocked
  const injectedV1 = await decryptMessageForRoom(craftedV1, {
    roomId: 77,
    conv: readyDirectConv,
    identity: alice,
    peerKeys: [bob.publicKeyB64],
    roomSecret: serverSecret,
  })
  assert.equal(injectedV1.locked, true)
  assert.equal(injectedV1.downgraded, true)
  assert.notEqual(injectedV1.text, 'Forged by server')

  // Same enc:v1 IS accepted when room explicitly permits legacy/group v1
  const groupDec = await decryptMessageForRoom(groupCipher, {
    roomId: 88,
    conv: groupConv,
    identity: alice,
    roomSecret: serverSecret,
  })
  assert.equal(groupDec.locked, false)
  assert.equal(groupDec.downgraded, false)
  assert.equal(groupDec.text, 'Hello group')

  // 6. Plaintext injected into a non-legacy direct chat triggers unencryptedWarning (not flagged on system placeholders)
  const plainWarn = await decryptMessageForRoom('Unencrypted server text', {
    roomId: 77,
    conv: readyDirectConv,
    isSystemOrNonText: false,
  })
  assert.equal(plainWarn.unencryptedWarning, true)

  const sysOk = await decryptMessageForRoom('Sent an attachment', {
    roomId: 77,
    conv: readyDirectConv,
    isSystemOrNonText: true,
  })
  assert.equal(sysOk.unencryptedWarning, false)

  await clearIdentity('dg_alice')
  await clearIdentity('dg_bob')
})

test('exportRoomAesKeyBytes derives identical AES-256-GCM room key bytes even with non-extractable identity', async () => {
  installMockStorageAndIdb()
  const alice = await getOrCreateIdentityKeypair('nk_alice', null, { extractable: false })
  const bob = await getOrCreateIdentityKeypair('nk_bob', null, { extractable: false })
  assert.equal(alice.privateKey.extractable, false)

  const convForAlice = { id: 501, room_type: 'direct', is_group: false, contact_public_key: bob.publicKeyB64 }
  const convForBob = { id: 501, room_type: 'direct', is_group: false, contact_public_key: alice.publicKeyB64 }

  const keyA = await exportRoomAesKeyBytes(501, convForAlice, alice)
  const keyB = await exportRoomAesKeyBytes(501, convForBob, bob)
  assert.equal(keyA?.m, 'v2')
  assert.equal(keyA?.k, keyB?.k)

  const ciphertext = await encryptMessageForRoom('Hello from lockscreen!', 501, convForAlice, alice)
  const rawKeyBytes = Uint8Array.from(Buffer.from(keyB.k, 'base64'))
  const aesKey = await globalThis.crypto.subtle.importKey('raw', rawKeyBytes, { name: 'AES-GCM' }, false, ['decrypt'])
  const parts = ciphertext.split(':')
  const iv = Uint8Array.from(Buffer.from(parts[3], 'hex'))
  const data = Uint8Array.from(Buffer.from(parts[4], 'hex'))
  const plainBuf = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('JDLX-CHAT|v2|room:501') },
    aesKey,
    data
  )
  assert.equal(new TextDecoder().decode(plainBuf), 'Hello from lockscreen!')

  const groupKey = await exportRoomAesKeyBytes(901, { id: 901, is_group: true, e2e_secret: 'grp-secret-123' }, alice)
  assert.equal(groupKey?.m, 'v1')
  assert.ok(groupKey?.k)

  await clearIdentity('nk_alice')
  await clearIdentity('nk_bob')
})

test('identity backup: new blobs use hardened KDF params, legacy 600k/16-byte-salt blobs still decrypt', async () => {
  const jwkString = JSON.stringify({ jwkPrivate: { kty: 'EC' }, marker: 'probe' })

  // New blob: 1.2M iterations, 32-byte salt, round-trips with the PIN.
  const blob = await encryptIdentityBackup(jwkString, '48291573')
  assert.ok(blob.startsWith('jdlx:e2ee-backup:v1:'))
  const payload = JSON.parse(Buffer.from(blob.slice('jdlx:e2ee-backup:v1:'.length), 'base64').toString('utf8'))
  assert.equal(payload.iterations, 1200000)
  assert.equal(Buffer.from(payload.salt, 'base64').length, 32)
  assert.equal(await decryptIdentityBackup(blob, '48291573'), jwkString)
  assert.equal(await decryptIdentityBackup(blob, '48291574'), null)

  // Legacy blob crafted with pre-hardening params (600k iterations, 16-byte
  // salt) must still decrypt — existing users' backups keep working.
  const subtle = globalThis.crypto.subtle
  const salt = globalThis.crypto.getRandomValues(new Uint8Array(16))
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12))
  const material = await subtle.importKey('raw', new TextEncoder().encode('482915'), 'PBKDF2', false, ['deriveKey'])
  const legacyKey = await subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 600000, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  )
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, legacyKey, new TextEncoder().encode(jwkString))
  const legacyBlob = 'jdlx:e2ee-backup:v1:' + Buffer.from(JSON.stringify({
    v: 1,
    iterations: 600000,
    salt: Buffer.from(salt).toString('base64'),
    iv: Buffer.from(iv).toString('base64'),
    ciphertext: Buffer.from(new Uint8Array(ct)).toString('base64')
  }), 'utf8').toString('base64')
  assert.equal(await decryptIdentityBackup(legacyBlob, '482915'), jwkString)
  assert.equal(await decryptIdentityBackup(legacyBlob, '482916'), null)
})

test('identity backup verifier proves PIN knowledge without exposing it', async () => {
  const blob = await encryptIdentityBackup('{"probe":1}', '48291573')
  const good = await identityBackupVerifierForBlob(blob, '48291573')
  const again = await identityBackupVerifierForBlob(blob, '48291573')
  const wrong = await identityBackupVerifierForBlob(blob, '48291574')
  assert.match(good, /^[0-9a-f]{64}$/)
  assert.equal(good, again)
  assert.notEqual(good, wrong)
  assert.equal(await identityBackupVerifierForBlob('not-a-blob', '48291573'), null)
})
