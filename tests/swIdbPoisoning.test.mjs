import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  clearIdentity,
  getOrCreateIdentityKeypair,
  readIdentity
} from '../src/utils/chatCrypto.js'
import { syncSwNotificationMeta } from '../src/utils/swNotificationMeta.js'

const swSource = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const chatCryptoSource = readFileSync(new URL('../src/utils/chatCrypto.js', import.meta.url), 'utf8')
const swMetaSource = readFileSync(new URL('../src/utils/swNotificationMeta.js', import.meta.url), 'utf8')
const localVaultSource = readFileSync(new URL('../src/utils/localVault.js', import.meta.url), 'utf8')
const storageManagerSource = readFileSync(new URL('../src/utils/storageManager.js', import.meta.url), 'utf8')

// Minimal version/store-aware IndexedDB fake. `registry` models on-disk DBs:
// opening a missing name creates it (the real IDB semantics behind the
// poisoning bug); opening at a lower version than existing errors.
function installFakeIdb({ withDatabases = true } = {}) {
  const registry = new Map()
  const makeReq = (executor) => {
    const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null }
    queueMicrotask(() => {
      try {
        executor(req)
      } catch (err) {
        req.error = err
        if (req.onerror) req.onerror(err)
      }
    })
    return req
  }
  function facade(entry) {
    return {
      get version() { return entry.version },
      objectStoreNames: { contains: (n) => entry.stores.has(n) },
      createObjectStore: (n, opts) => {
        entry.stores.set(n, { keyPath: opts?.keyPath || null, records: new Map() })
        return {}
      },
      close: () => {},
      transaction(storeNames) {
        const names = [].concat(storeNames)
        for (const n of names) {
          if (!entry.stores.has(n)) throw new Error(`NotFoundError: ${n}`)
        }
        const tx = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore: (n) => {
            const store = entry.stores.get(n)
            const keyOf = (rec) => (store.keyPath ? rec[store.keyPath] : rec.userId ?? rec.vaultKey ?? rec.key)
            const done = (req) => {
              if (req.onsuccess) req.onsuccess()
              if (tx.oncomplete) tx.oncomplete()
            }
            return {
              get: (k) => makeReq((r) => { r.result = store.records.get(k); done(r) }),
              put: (rec) => makeReq((r) => { store.records.set(keyOf(rec), rec); r.result = keyOf(rec); done(r) }),
              delete: (k) => makeReq((r) => { store.records.delete(k); done(r) })
            }
          }
        }
        return tx
      }
    }
  }
  const indexedDB = {
    open(name, version) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null }
      queueMicrotask(() => {
        try {
          let entry = registry.get(name)
          if (!entry) {
            entry = { version: version || 1, stores: new Map() }
            registry.set(name, entry)
            req.result = facade(entry)
            if (req.onupgradeneeded) req.onupgradeneeded()
          } else if (version && version < entry.version) {
            const err = new Error('VersionError')
            req.error = err
            if (req.onerror) req.onerror(err)
            return
          } else if (version && version > entry.version) {
            entry.version = version
            req.result = facade(entry)
            if (req.onupgradeneeded) req.onupgradeneeded()
          } else {
            req.result = facade(entry)
          }
          if (req.onsuccess) req.onsuccess()
        } catch (err) {
          req.error = err
          if (req.onerror) req.onerror(err)
        }
      })
      return req
    }
  }
  if (withDatabases) {
    indexedDB.databases = async () =>
      [...registry.entries()].map(([name, e]) => ({ name, version: e.version }))
  }
  globalThis.indexedDB = indexedDB
  const lsMap = new Map()
  globalThis.localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => { lsMap.set(k, String(v)) },
    removeItem: (k) => { lsMap.delete(k) }
  }
  return { registry, lsMap, indexedDB }
}

// Evaluate sw.js in the host realm with injected SW globals (the node:test
// runner's vm globals do not reliably reflect the sandbox object).
function loadSw(indexedDB) {
  const selfStub = {
    addEventListener: () => {},
    location: { origin: 'https://example.test' },
    registration: {},
    clients: {},
    skipWaiting: async () => {}
  }
  const cachesStub = {
    open: async () => ({ match: async () => null, put: async () => {} }),
    keys: async () => [],
    delete: async () => {}
  }
  const factory = new Function(
    'self',
    'indexedDB',
    'caches',
    'atob',
    'btoa',
    `${swSource}\nreturn { openSwDb, readSwIdentity, readSwNotificationMeta }`
  )
  return factory(
    selfStub,
    indexedDB,
    cachesStub,
    (v) => Buffer.from(v, 'base64').toString('binary'),
    (v) => Buffer.from(v, 'binary').toString('base64')
  )
}

test('SW read-only open never creates the identity/meta databases (poisoning regression)', async () => {
  const { indexedDB, registry } = installFakeIdb({ withDatabases: true })
  const sw = loadSw(indexedDB)

  // No app DB exists yet: SW reads must return null WITHOUT creating anything.
  assert.equal(await sw.openSwDb('jdlx-chat-e2ee', 'identity', 'userId'), null)
  assert.equal(await sw.openSwDb('jdlx-chat-sw-meta', 'meta', 'key'), null)
  assert.equal(registry.has('jdlx-chat-e2ee'), false)
  assert.equal(registry.has('jdlx-chat-sw-meta'), false)
  assert.equal(await sw.readSwIdentity('user-1'), null)
  assert.equal(registry.has('jdlx-chat-e2ee'), false)

  // Once the app has really created the DB, SW reads through at its version.
  const pair = await globalThis.crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits']
  )
  registry.set('jdlx-chat-e2ee', {
    version: 1,
    stores: new Map([['identity', {
      keyPath: 'userId',
      records: new Map([['user-1', { userId: 'user-1', privateKey: pair.privateKey }]])
    }]])
  })
  const record = await sw.readSwIdentity('user-1')
  assert.equal(record?.userId, 'user-1')
  assert.ok(record?.privateKey)
})

test('SW fallback open (no databases()) creates the exact expected store', async () => {
  const { indexedDB, registry } = installFakeIdb({ withDatabases: false })
  const sw = loadSw(indexedDB)
  const db = await sw.openSwDb('jdlx-chat-e2ee', 'identity', 'userId')
  assert.ok(db)
  assert.equal(registry.get('jdlx-chat-e2ee').stores.has('identity'), true)
})

test('app openers heal poisoned empty databases and persist identity into the real store', async () => {
  const { registry } = installFakeIdb({ withDatabases: true })
  // Poisoned exactly like the old SW bug left it: v1 DB, zero stores.
  registry.set('jdlx-chat-e2ee', { version: 1, stores: new Map() })
  registry.set('jdlx-chat-sw-meta', { version: 1, stores: new Map() })

  const created = await getOrCreateIdentityKeypair('poison_user')
  assert.ok(created?.publicKeyB64)
  const entry = registry.get('jdlx-chat-e2ee')
  assert.equal(entry.version, 2)
  assert.equal(entry.stores.has('identity'), true)
  const persisted = entry.stores.get('identity').records.get('poison_user')
  assert.equal(persisted?.publicKeyB64, created.publicKeyB64)

  // Same key comes back (no per-reload rotation).
  const reread = await readIdentity('poison_user')
  assert.equal(reread?.publicKeyB64, created.publicKeyB64)

  // SW-meta writer heals its poisoned DB the same way.
  const synced = await syncSwNotificationMeta({ userId: 'poison_user', showPreview: true })
  assert.equal(synced, true)
  const metaEntry = registry.get('jdlx-chat-sw-meta')
  assert.equal(metaEntry.version, 2)
  assert.equal(metaEntry.stores.get('meta')?.records.get('current')?.userId, 'poison_user')

  await clearIdentity('poison_user')
})

test('no store-less upgrade handlers remain in SW or inspection paths', () => {
  assert.equal(swSource.includes('req.onupgradeneeded = () => {};'), false)
  assert.match(swSource, /indexedDB\.databases/)
  assert.match(storageManagerSource, /indexedDB\.databases/)
  assert.equal(storageManagerSource.includes('Do not create stores just for inspection'), false)
  for (const src of [chatCryptoSource, swMetaSource, localVaultSource]) {
    assert.match(src, /attempt\(\(Number\(db\.version\) \|\| 1\) \+ 1, true\)/)
  }
})
