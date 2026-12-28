import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import {
  clearIdentity,
  encryptMessageForRoom,
  getOrCreateIdentityKeypair,
} from './chatCrypto.js'

function loadServiceWorkerHarness(origin = 'https://jdlx-chat.vercel.app', idbTables = {}) {
  const swSource = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  const handlers = new Map()
  const shownNotifications = []
  const openedWindows = []
  const postedMessages = []
  let existingClients = []

  const indexedDBMock = {
    open: (dbName) => {
      const req = {}
      queueMicrotask(() => {
        const dbData = idbTables[dbName] || {}
        const db = {
          objectStoreNames: {
            contains: (storeName) => Object.prototype.hasOwnProperty.call(dbData, storeName),
          },
          close: () => {},
          transaction: (storeName) => {
            const tx = {
              oncomplete: null,
              onabort: null,
              objectStore: () => ({
                get: (key) => {
                  const getReq = {}
                  queueMicrotask(() => {
                    const storeMap = dbData[storeName] || {}
                    getReq.result = storeMap[String(key)] || null
                    getReq.onsuccess?.()
                    tx.oncomplete?.()
                  })
                  return getReq
                },
              }),
            }
            return tx
          },
        }
        req.result = db
        req.onsuccess?.()
      })
      return req
    },
  }

  const selfMock = {
    location: { origin },
    addEventListener: (name, fn) => handlers.set(name, fn),
    registration: {
      showNotification: async (title, options) => {
        shownNotifications.push({ title, options })
      },
    },
    clients: {
      matchAll: async () => existingClients,
      openWindow: async (url) => {
        openedWindows.push(url)
        return null
      },
    },
  }

  const sandbox = {
    self: selfMock,
    URL,
    console,
    setTimeout,
    clearTimeout,
    AbortController,
    Response,
    TextEncoder,
    TextDecoder,
    atob,
    crypto: globalThis.crypto,
    indexedDB: indexedDBMock,
    fetch: async () => new Response('ok'),
    caches: { open: async () => ({ match: async () => null, put: async () => {} }), keys: async () => [], delete: async () => {} },
  }
  vm.runInNewContext(swSource, sandbox)

  const dispatch = async (type, eventObj) => {
    const waitPromises = []
    const ev = {
      ...eventObj,
      waitUntil: (p) => waitPromises.push(Promise.resolve(p)),
    }
    handlers.get(type)(ev)
    await Promise.all(waitPromises)
  }

  return {
    shownNotifications,
    openedWindows,
    postedMessages,
    setClients: (list) => { existingClients = list },
    dispatchPush: (payload) => dispatch('push', { data: { json: () => payload } }),
    dispatchNotificationClick: (url, details = {}) => dispatch('notificationclick', {
      notification: { data: { url, ...details }, close() {} },
    }),
  }
}

test('Issue 7: sw.js notificationclick rejects external/arbitrary URLs and allows same-origin only', async () => {
  const origin = 'https://jdlx-chat.vercel.app'
  const sw = loadServiceWorkerHarness(origin)

  // 1. External phishing URL in push payload must be clamped to /chat
  await sw.dispatchPush({ title: 'Alert', body: 'msg', url: 'https://evil-phish.example/login' })
  assert.equal(sw.shownNotifications.length, 1)
  assert.equal(sw.shownNotifications[0].options.data.url, `${origin}/chat`)

  // 2. Direct click with forged cross-origin or protocol-relative/javascript/data URL opens /chat ONLY
  for (const dangerousUrl of [
    'https://attacker.example/steal',
    'http://jdlx-chat.vercel.app/downgrade',
    '//evil.example/redirect',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
  ]) {
    await sw.dispatchNotificationClick(dangerousUrl)
    assert.equal(sw.openedWindows.at(-1), `${origin}/chat`, `Expected /chat fallback for ${dangerousUrl}`)
  }

  // 3. Valid same-origin URLs (relative path or matching origin HTTPS URL) pass through safely
  await sw.dispatchNotificationClick('/chat?room=42')
  assert.equal(sw.openedWindows.at(-1), `${origin}/chat?room=42`)

  await sw.dispatchNotificationClick(`${origin}/chat?open=requests`)
  assert.equal(sw.openedWindows.at(-1), `${origin}/chat?open=requests`)

  // 4. Existing focused client path also only receives sanitized same-origin URL
  const clientMessages = []
  sw.setClients([{
    focus: async () => {},
    postMessage: (msg) => clientMessages.push(msg),
  }])
  await sw.dispatchNotificationClick('https://evil.example/phish')
  assert.equal(clientMessages.at(-1).url, `${origin}/chat`)
})

test('notification clicks keep a target when a push only includes a room or a type', async () => {
  const origin = 'https://jdlx-chat.vercel.app'
  const sw = loadServiceWorkerHarness(origin)
  await sw.dispatchNotificationClick('/chat', { type: 'chat_message', roomId: '51' })
  assert.equal(sw.openedWindows.at(-1), origin + '/chat?room=51')
  await sw.dispatchNotificationClick('/chat', { type: 'chat' })
  assert.equal(sw.openedWindows.at(-1), origin + '/chat?open=notifications')
  await sw.dispatchNotificationClick('/chat?open=team', { type: 'chat' })
  assert.equal(sw.openedWindows.at(-1), origin + '/chat?open=team')
})

test('sw.js resolves saved nickname, hides preview when OFF ("Sent you a chat"), and decrypts E2EE message when ON', async () => {
  const store = new Map()
  globalThis.localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  }
  const idbMem = new Map()
  globalThis.indexedDB = {
    open: () => {
      const req = {}
      queueMicrotask(() => {
        req.result = {
          objectStoreNames: { contains: () => true },
          close: () => {},
          transaction: () => {
            const tx = {
              oncomplete: null,
              onerror: null,
              onabort: null,
              objectStore: () => ({
                get: (k) => {
                  const r = {}
                  queueMicrotask(() => {
                    r.result = idbMem.get(String(k)) || null
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  })
                  return r
                },
                put: (val) => {
                  const r = {}
                  queueMicrotask(() => {
                    idbMem.set(String(val.userId), val)
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  })
                  return r
                },
                delete: (k) => {
                  const r = {}
                  queueMicrotask(() => {
                    idbMem.delete(String(k))
                    r.onsuccess?.()
                    tx.oncomplete?.()
                  })
                  return r
                },
              }),
            }
            return tx
          },
        }
        req.onupgradeneeded?.()
        req.onsuccess?.()
      })
      return req
    },
  }

  const alice = await getOrCreateIdentityKeypair('sw_alice_1')
  const bob = await getOrCreateIdentityKeypair('sw_bob_2')
  const cipher = await encryptMessageForRoom(
    'Meet me at 6 PM!',
    303,
    { id: 303, room_type: 'direct', is_group: false, contact_public_key: bob.publicKeyB64 },
    alice
  )

  const idbTables = {
    'jdlx-chat-e2ee': {
      identity: {
        sw_bob_2: bob,
      },
    },
    'jdlx-chat-sw-meta': {
      meta: {
        current: {
          key: 'current',
          userId: 'sw_bob_2',
          showPreview: true,
          nicknamesByRoom: { 303: 'Jaydev Bhai' },
          nicknamesByUser: {},
          roomSecretsByRoom: {},
        },
      },
    },
  }

  // 1. Preview ON: uses saved custom nickname ("Jaydev Bhai") + decrypted plaintext
  const swOn = loadServiceWorkerHarness('https://jdlx-chat.vercel.app', idbTables)
  await swOn.dispatchPush({
    type: 'chat_message',
    title: 'Jaydev Kumar',
    body: 'Sent you a chat',
    sender_name: 'Jaydev Kumar',
    sender_id: 'sw_alice_1',
    recipient_id: 'sw_bob_2',
    room_id: '303',
    cipher_message: cipher,
    sender_public_key: alice.publicKeyB64,
    url: '/chat?room=303',
  })
  assert.equal(swOn.shownNotifications.at(-1).title, 'Jaydev Bhai')
  assert.equal(swOn.shownNotifications.at(-1).options.body, 'Meet me at 6 PM!')

  // 2. Preview OFF: keeps custom nickname ("Jaydev Bhai") and shows "Sent you a chat"
  idbTables['jdlx-chat-sw-meta'].meta.current.showPreview = false
  await swOn.dispatchPush({
    type: 'chat_message',
    title: 'Jaydev Kumar',
    body: 'Sent you a chat',
    sender_name: 'Jaydev Kumar',
    sender_id: 'sw_alice_1',
    recipient_id: 'sw_bob_2',
    room_id: '303',
    cipher_message: cipher,
    sender_public_key: alice.publicKeyB64,
    url: '/chat?room=303',
  })
  assert.equal(swOn.shownNotifications.at(-1).title, 'Jaydev Bhai')
  assert.equal(swOn.shownNotifications.at(-1).options.body, 'Sent you a chat')

  // 3. Stale meta belonging to a different recipient_id must not leak nicknames
  await swOn.dispatchPush({
    type: 'chat_message',
    title: 'Jaydev Kumar',
    body: 'Sent you a chat',
    sender_name: 'Jaydev Kumar',
    sender_id: 'sw_alice_1',
    recipient_id: 'different_user_99',
    room_id: '303',
    cipher_message: cipher,
    sender_public_key: alice.publicKeyB64,
    url: '/chat?room=303',
  })
  assert.equal(swOn.shownNotifications.at(-1).title, 'Jaydev Kumar')
  assert.equal(swOn.shownNotifications.at(-1).options.body, 'Sent you a chat')

  await clearIdentity('sw_alice_1')
  await clearIdentity('sw_bob_2')
})
