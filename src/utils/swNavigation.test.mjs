import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'

function loadServiceWorkerHarness(origin = 'https://jdlx-chat.vercel.app') {
  const swSource = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  const handlers = new Map()
  const shownNotifications = []
  const openedWindows = []
  const postedMessages = []
  let existingClients = []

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
    dispatchNotificationClick: (url) => dispatch('notificationclick', {
      notification: { data: { url }, close() {} },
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
