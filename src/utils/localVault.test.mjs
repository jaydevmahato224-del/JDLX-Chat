import assert from 'node:assert/strict'
import test from 'node:test'
import { clearIdentity, getOrCreateIdentityKeypair } from './chatCrypto.js'
import {
  LEGACY_LOCAL_VAULT_KEYS,
  clearUserLocalVault,
  readEncryptedVaultEntry,
  scrubLegacyLocalVaultStorage,
  writeEncryptedVaultEntry,
} from './localVault.js'

function installMockStorageAndVaultIdb() {
  const lsMap = new Map()
  const stores = new Map()

  globalThis.localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => { lsMap.set(k, String(v)) },
    removeItem: (k) => { lsMap.delete(k) },
  }

  function makeReq(exec) {
    const req = { result: null, onsuccess: null, onerror: null, onupgradeneeded: null }
    queueMicrotask(() => {
      try {
        exec(req)
      } catch (err) {
        if (req.onerror) req.onerror(err)
      }
    })
    return req
  }

  globalThis.indexedDB = {
    open(dbName) {
      if (!stores.has(dbName)) stores.set(dbName, new Map())
      const map = stores.get(dbName)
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
                    r.result = map.has(k) ? map.get(k) : undefined
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  }),
                  put: (val) => makeReq((r) => {
                    const key = val.vaultKey ?? val.userId
                    map.set(key, val)
                    r.result = key
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  }),
                  delete: (k) => makeReq((r) => {
                    map.delete(k)
                    if (r.onsuccess) r.onsuccess()
                    if (tx.oncomplete) tx.oncomplete()
                  }),
                }
              },
            }
            return tx
          },
        },
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      }
      queueMicrotask(() => {
        if (req.onupgradeneeded) req.onupgradeneeded()
        if (req.onsuccess) req.onsuccess()
      })
      return req
    },
  }

  return { lsMap, stores }
}

test('Issue 6: localVault encrypts starred/drafts/custom data per user with non-extractable key and scrubs legacy localStorage', async () => {
  const { lsMap, stores } = installMockStorageAndVaultIdb()
  const alice = await getOrCreateIdentityKeypair('vault_alice')
  const bob = await getOrCreateIdentityKeypair('vault_bob')

  // Seed legacy plaintext localStorage keys (simulating pre-fix build)
  lsMap.set(
    LEGACY_LOCAL_VAULT_KEYS.starred,
    JSON.stringify({ 101: { id: 101, roomId: 9, message: 'Top secret OTP 994422' } })
  )
  lsMap.set(LEGACY_LOCAL_VAULT_KEYS.drafts, JSON.stringify({ 9: 'Unsent private draft' }))
  lsMap.set(LEGACY_LOCAL_VAULT_KEYS.contact_custom, JSON.stringify({ 9: { nickname: 'Secret Alias' } }))

  // Reading migrates Alice's legacy plaintext into encrypted IndexedDB and immediately deletes localStorage copies
  const starred = await readEncryptedVaultEntry('vault_alice', alice, 'starred')
  const drafts = await readEncryptedVaultEntry('vault_alice', alice, 'drafts')
  const custom = await readEncryptedVaultEntry('vault_alice', alice, 'contact_custom')

  assert.equal(starred[101].message, 'Top secret OTP 994422')
  assert.equal(drafts[9], 'Unsent private draft')
  assert.equal(custom[9].nickname, 'Secret Alias')

  assert.equal(lsMap.has(LEGACY_LOCAL_VAULT_KEYS.starred), false)
  assert.equal(lsMap.has(LEGACY_LOCAL_VAULT_KEYS.drafts), false)
  assert.equal(lsMap.has(LEGACY_LOCAL_VAULT_KEYS.contact_custom), false)

  // Verify IndexedDB holds ciphertext ONLY, no plaintext substrings
  const vaultMap = stores.get('jdlx-chat-local-vault')
  const rawStarredRec = vaultMap.get('vault_alice:starred')
  assert.ok(rawStarredRec.ciphertext.startsWith('enc:v2vault:'))
  assert.equal(JSON.stringify(rawStarredRec).includes('Top secret OTP'), false)

  // Per-user isolation + AAD check: Bob cannot decrypt Alice's ciphertext even if copied under Bob's key
  assert.deepEqual(await readEncryptedVaultEntry('vault_bob', bob, 'starred'), {})
  vaultMap.set('vault_bob:starred', { ...rawStarredRec, vaultKey: 'vault_bob:starred' })
  assert.deepEqual(await readEncryptedVaultEntry('vault_bob', bob, 'starred'), {})
  // Swapping `starred` ciphertext into `drafts` for same user also fails kind-AAD check
  vaultMap.set('vault_alice:drafts', { ...rawStarredRec, vaultKey: 'vault_alice:drafts' })
  assert.deepEqual(await readEncryptedVaultEntry('vault_alice', alice, 'drafts'), {})

  // Writing and clearing deletes IndexedDB record cleanly
  await writeEncryptedVaultEntry('vault_alice', alice, 'drafts', { 9: 'Updated draft' })
  assert.deepEqual(await readEncryptedVaultEntry('vault_alice', alice, 'drafts'), { 9: 'Updated draft' })

  await clearUserLocalVault('vault_alice')
  assert.deepEqual(await readEncryptedVaultEntry('vault_alice', alice, 'starred'), {})
  assert.deepEqual(await readEncryptedVaultEntry('vault_alice', alice, 'drafts'), {})

  lsMap.set(LEGACY_LOCAL_VAULT_KEYS.drafts, JSON.stringify({ 1: 'stale' }))
  scrubLegacyLocalVaultStorage()
  assert.equal(lsMap.has(LEGACY_LOCAL_VAULT_KEYS.drafts), false)

  await clearIdentity('vault_alice')
  await clearIdentity('vault_bob')
})
