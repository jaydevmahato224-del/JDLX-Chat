import assert from 'node:assert/strict'
import test, { after } from 'node:test'
import { createServer } from 'vite'

// Resolve the real transport's browser imports without serving the app.
const vite = await createServer({
  configFile: false,
  envFile: false,
  server: { middlewareMode: true, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true, include: [] },
})
after(() => vite.close())
const { apiFetch, getMemoryChatToken, refreshChatAccessToken, setMemoryChatToken } =
  await vite.ssrLoadModule('/src/utils/apiFetch.js')

for (const sameAccount of [true, false]) {
  test(sameAccount ? 'same account retries once after refresh' : 'another account cannot replay a send', async (t) => {
    setMemoryChatToken('original', 1)
    let attempts = 0
    t.mock.method(globalThis, 'fetch', async (url) => {
      if (url.endsWith('/auth/refresh')) {
        return Response.json({ data: { chat_token: 'renewed', user: { id: sameAccount ? '1' : 2 } } })
      }
      attempts++
      return Response.json({}, { status: attempts === 1 ? 401 : 200 })
    })
    const response = await apiFetch('/chat/rooms/3/messages', { method: 'POST', body: '{}' })
    assert.equal(response.ok, sameAccount)
    assert.equal(attempts, sameAccount ? 2 : 1)
  })
}

test('a sign-in during an outstanding request prevents retry under the new account', async (t) => {
  setMemoryChatToken('original', 1)
  const network = t.mock.method(globalThis, 'fetch', async () => {
    setMemoryChatToken('other', 2)
    return Response.json({}, { status: 401 })
  })
  await apiFetch('/chat/rooms/3/messages', { method: 'POST', body: '{}' })
  assert.equal(network.mock.callCount(), 1)
  assert.equal(getMemoryChatToken(), 'other')
})

test('a late refresh cannot overwrite a newer login or log it out', async (t) => {
  for (const status of [200, 401]) {
    setMemoryChatToken('original', 1)
    const network = t.mock.method(globalThis, 'fetch', async () => {
      setMemoryChatToken('other', 2)
      return Response.json({ data: { chat_token: 'late', user: { id: 1 } } }, { status })
    })
    const result = await refreshChatAccessToken()
    assert.equal(result.token, null)
    assert.equal(result.isExplicitAuthFailure, false)
    assert.equal(getMemoryChatToken(), 'other')
    network.mock.restore()
  }
})

test('a stalled tab cannot block refresh forever or cause an unlocked cookie rotation', async (t) => {
  const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks')
  t.after(() => {
    if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks)
    else delete navigator.locks
  })
  let occupied = true
  const locks = {
    async request(name, { signal }, work) {
      assert.equal(name, 'jdlx_chat_refresh_lock')
      if (!occupied) return work()
      return new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
      })
    },
  }
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks })
  const schedule = globalThis.setTimeout
  t.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => schedule(fn, ms === 5000 ? 1 : ms, ...args))
  const network = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: { chat_token: 'renewed', user: { id: 1 } } }))
  setMemoryChatToken('original', 1)
  const unavailable = await refreshChatAccessToken()
  assert.equal(unavailable.token, null)
  assert.equal(unavailable.isExplicitAuthFailure, false)
  assert.equal(getMemoryChatToken(), 'original')
  assert.equal(network.mock.callCount(), 0)
  occupied = false
  assert.equal((await refreshChatAccessToken()).token, 'renewed')
  assert.equal(network.mock.callCount(), 1)
})
