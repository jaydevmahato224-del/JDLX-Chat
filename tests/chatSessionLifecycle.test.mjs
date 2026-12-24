import assert from 'node:assert/strict'
import test from 'node:test'
import { createMemoryStorage, installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'
import { SESSION_HINT_KEY, isAuthSkipRetryEndpoint, isCookieAuthEndpoint } from '../src/utils/authSessionHelpers.js'

test('device logout uses the same credentialed route as the refresh cookie and never refreshes itself', () => {
  assert.ok(isCookieAuthEndpoint('/chat/auth/logout-device'))
  assert.ok(isAuthSkipRetryEndpoint('/api/chat/auth/logout-device'))
})

test('chat session lifecycle with simulated transport and the real application store', async t => {
  const { win, localStorage } = installDomShims(t)
  win.location.pathname = '/'
  win.location.hostname = 'chat.jdlxmobile.in'
  const events = new EventTarget()
  for (const key of ['addEventListener', 'removeEventListener', 'dispatchEvent']) {
    win[key] = events[key].bind(events)
  }
  let expiries = 0
  events.addEventListener('jdlx:chat-session-expired', () => expiries++)
  const user = { id: 42, name: 'Test' }
  const success = () => Response.json({ success: true, data: { chat_token: 'fresh', user } })
  const denied = () => Response.json({ success: false, data: { auth_error: 'session_rejected' } }, { status: 401 })
  const proxyError = () => new Response('<html>temporary proxy error</html>', { status: 404 })
  const logouts = []
  let refresh = success
  let attempts = 0
  let failLogout = false
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    if (url.endsWith('/auth/refresh')) {
      attempts++
      assert.equal(init.credentials, 'include')
      return refresh(init)
    }
    if (url.includes('/auth/logout')) {
      logouts.push(url)
      if (failLogout) throw new TypeError('offline')
    }
    if (url.endsWith('/auth/session')) return denied()
    return Response.json({ success: true, data: {} })
  })
  const { store, api, supabase } = await loadVirtualJsxModule(`
    export {useChatStore as store} from './src/store/useChatStore.js'
    export * as api from './src/utils/apiFetch.js'
    export {supabase} from './src/utils/supabaseClient.js'
  `, 'chat-session-lifecycle')
  t.after(() => supabase?.auth?.stopAutoRefresh?.())
  const state = () => store.getState()
  const reload = () => {
    api.clearMemoryChatToken()
    store.setState({ chatUser: null, chatToken: null, authHydrating: true, sessionReconnectPending: false })
  }
  const signIn = async () => {
    await api.prepareChatSignIn({ chat_token: 'signed-in', user })
    state().setChatAuth('signed-in', user)
  }
  await t.test('PWA launch recovers a valid cookie without a local marker', async () => {
    assert.equal(api.hasStoredChatSessionHint(), false)
    assert.equal(state().authHydrating, true)
    assert.equal(await state().hydrateChatSession(), true)
    assert.equal(attempts, 1)
    assert.equal(state().chatUser.id, user.id)
  })
  await t.test('a timed out rotation retries once on launch before the grace window closes', async sub => {
    reload()
    const before = attempts
    const schedule = globalThis.setTimeout
    sub.mock.method(globalThis, 'setTimeout', (fn, ms, ...args) => {
      if (ms === 30000 || ms === 800) return schedule(fn, 1, ...args).ref()
      return schedule(fn, ms, ...args)
    })
    refresh = ({ signal }) => {
      refresh = success
      return new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
    }
    assert.equal(await state().hydrateChatSession(), true)
    assert.equal(attempts, before + 2)
    assert.equal(expiries, 0)
  })
  await t.test('gateway errors, rate limits and outages preserve a returning session', async () => {
    for (const failure of [proxyError, () => new Response('', { status: 503 }),
      () => new Response('', { status: 429 }), () => { throw new TypeError('offline') }]) {
      reload()
      refresh = failure
      assert.equal(await state().hydrateChatSession(), false)
      assert.equal(state().sessionReconnectPending, true)
      assert.equal(api.hasStoredChatSessionHint(), true)
      assert.equal(expiries, 0)
    }
    refresh = success
    assert.equal(await state().hydrateChatSession(), true)
  })
  await t.test('a proxy 404 during an active API request keeps the current session', async () => {
    refresh = proxyError
    await api.apiFetch('/chat/auth/session')
    assert.ok(api.getMemoryChatToken())
    assert.ok(state().chatUser)
    assert.equal(expiries, 0)
  })
  await t.test('concurrent 401s and a genuine rejection log out the same account exactly once', async () => {
    refresh = denied
    const before = attempts
    await Promise.all([api.apiFetch('/chat/auth/session'), api.apiFetch('/chat/auth/session')])
    assert.equal(expiries, 1)
    assert.equal(attempts, before + 1)
    assert.equal(api.getMemoryChatToken(), null)
    assert.equal(state().chatUser, null)
    assert.equal(state().chatToken, null)
    assert.equal(state().sessionReconnectPending, false)
  })
  await t.test('confirmation during pending restore prevents a late response from signing in', async () => {
    await signIn()
    reload()
    let release
    refresh = () => new Promise(resolve => { release = () => resolve(success()) })
    const hydration = state().hydrateChatSession()
    await new Promise(resolve => setImmediate(resolve))
    state().chatLogout(false, 'device')
    release()
    assert.equal(await hydration, false)
    assert.equal(state().chatUser, null)
    assert.equal(api.getMemoryChatToken(), null)
    assert.equal(api.hasStoredChatSessionHint(), false)
    assert.equal(logouts.at(-1), '/api/chat/auth/logout-device')
  })
  await t.test('offline manual logout survives a new document and explicit sign-in unblocks recovery', async () => {
    await signIn()
    refresh = success
    failLogout = true
    state().chatLogout(true)
    assert.equal(logouts.at(-1), '/api/chat/auth/logout-device')
    assert.equal(localStorage.getItem(SESSION_HINT_KEY), '0')
    win.location.pathname = '/chat'
    const next = await loadVirtualJsxModule("export * from './src/utils/apiFetch.js'", 'fresh-session-transport')
    const before = attempts
    assert.equal((await next.bootstrapChatSession()).token, null)
    assert.equal(attempts, before)
    failLogout = false
    await signIn()
    assert.equal(api.chatRestoreBlocked(), false)
    assert.equal((await next.bootstrapChatSession()).token, 'fresh')
  })
  await t.test('device revoke needs only local teardown, global logout requires an explicit choice', async () => {
    const before = logouts.length
    state().chatLogout(true, 'local')
    assert.equal(logouts.length, before)
    await signIn()
    state().chatLogout(true, 'all')
    assert.equal(logouts.at(-1), '/api/chat/auth/logout')
  })
})

test('Android recovery never resends stale native credentials after a failed save', async t => {
  const localStorage = createMemoryStorage()
  const win = { localStorage, location: { pathname: '/' }, dispatchEvent() {}, Capacitor: { isNativePlatform: () => true } }
  const previousWindow = globalThis.window
  globalThis.window = win
  t.after(() => {
    if (previousWindow === undefined) delete globalThis.window
    else globalThis.window = previousWindow
  })
  const { build } = await import('esbuild')
  const { outputFiles } = await build({
    entryPoints: ['src/utils/apiFetch.js'], write: false, bundle: true,
    format: 'cjs', platform: 'node', external: ['@capacitor/core'], define: { 'import.meta.env': '{}' },
  })
  let locked = true
  let canWrite = false
  let saved = 'old'
  let saves = 0
  const bridge = {
    async getRefreshToken() {
      if (locked) throw new Error('Temporary secure-storage read failure')
      return { token: saved }
    },
    async saveRefreshToken({ token }) {
      saves++
      if (canWrite) saved = token
      return { saved: canWrite }
    },
  }
  const launch = () => {
    const mod = { exports: {} }
    const requireNative = () => ({ Capacitor: win.Capacitor, registerPlugin: () => bridge })
    new Function('require', 'module', 'exports', outputFiles[0].text)(requireNative, mod, mod.exports)
    return mod.exports
  }
  const bodies = []
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    assert.ok(url.endsWith('/auth/refresh'))
    assert.equal(init.credentials, 'include')
    bodies.push(JSON.parse(init.body))
    return Response.json({ success: true, data: {
      chat_token: 'fresh', refresh_token: 'replacement-' + bodies.length, user: { id: 1 },
    } })
  })
  const first = launch()
  first.setChatSessionHint(true)
  assert.equal((await first.bootstrapChatSession()).isExplicitAuthFailure, false)
  assert.equal(bodies.length, 0)
  assert.ok(first.hasStoredChatSessionHint())
  locked = false
  assert.ok((await first.bootstrapChatSession()).token)
  assert.equal(saves, 2)
  assert.equal(saved, 'old')
  assert.ok((await first.refreshChatAccessToken()).token)
  assert.equal(bodies[1].refresh_token, 'replacement-1')
  assert.equal([...localStorage._map.values()].some(v => v.includes('replacement')), false)
  canWrite = true
  assert.ok((await launch().bootstrapChatSession()).token)
  assert.deepEqual(bodies[2], {})
  assert.equal(saved, 'replacement-3')
  assert.ok((await launch().bootstrapChatSession()).token)
  assert.equal(bodies[3].refresh_token, 'replacement-3')
})
