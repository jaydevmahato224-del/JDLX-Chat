import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHATS_ROUTE,
  DEFAULT_HOME_EVENT,
  VIBE_MOTION_MS,
  VIBE_ROUTE,
  createNavAutoHide,
  isVibePathname,
  isWorkspaceRoute,
  readDefaultHomePref,
  readVibeNavCollapsed,
  resolveDefaultHomeRoute,
  shouldShowVibeNav,
  subscribeDefaultHomePref,
  vibeNavCollapsedKey,
  writeDefaultHomePref,
  writeVibeNavCollapsed,
} from './vibeNavHelpers.js'
import { clearAccountPrefKeys } from '../utils/accountPrefsStorage.js'

test('auto-hide ignores jitter, follows an upward swipe and comes back on reversal or idle', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const changes = []
  const nav = createNavAutoHide(value => changes.push(value))
  const move = scrollTop => nav.scroll({ scrollTop, scrollHeight: 1200, clientHeight: 400 })
  for (const y of [-35, 0, 5, 11, 9, 22]) move(y)
  assert.deepEqual(changes, [])
  for (const y of [28, 39, 56, 53, 55]) move(y)
  assert.deepEqual(changes, [true])
  move(44)
  assert.deepEqual(changes, [true, false])
  move(90)
  t.mock.timers.tick(900)
  move(122)
  t.mock.timers.tick(900)
  assert.deepEqual(changes, [true, false, true])
  t.mock.timers.tick(200)
  assert.deepEqual(changes, [true, false, true, false])
  nav.dispose()
})

test('restored scroll, short lists, edge bounce and route cleanup keep the bar reachable', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const changes = []
  const nav = createNavAutoHide(value => changes.push(value), 150)
  const move = scrollTop => nav.scroll({ scrollTop, scrollHeight: 700, clientHeight: 400 })
  move(150)
  move(155)
  assert.deepEqual(changes, [])
  move(320)
  move(300)
  assert.deepEqual(changes, [true])
  move(0)
  nav.scroll({ scrollTop: 90, scrollHeight: 400, clientHeight: 400 })
  assert.deepEqual(changes, [true, false])
  move(55)
  nav.show()
  move(105)
  nav.dispose()
  t.mock.timers.tick(2000)
  assert.deepEqual(changes, [true, false, true, false, true])
})

test('workspace path helpers classify /chat and /vibe cleanly', () => {
  assert.equal(isWorkspaceRoute(CHATS_ROUTE), true)
  assert.equal(isWorkspaceRoute(`${CHATS_ROUTE}/`), true)
  assert.equal(isWorkspaceRoute(VIBE_ROUTE), true)
  assert.equal(isWorkspaceRoute(`${VIBE_ROUTE}/`), true)
  assert.equal(isWorkspaceRoute('/login'), false)
  assert.equal(isWorkspaceRoute('/about'), false)
  assert.equal(isVibePathname('/vibe'), true)
  assert.equal(isVibePathname('/vibe/'), true)
  assert.equal(isVibePathname('/chat'), false)
})

test('shouldShowVibeNav hides navigation in conversations, keyboard, calls, lock, and overlays', () => {
  // Visible on mobile chat list, desktop workspace, and /vibe
  assert.equal(shouldShowVibeNav({ isVibeRoute: false, isWideViewport: false, mobileView: 'list' }), true)
  assert.equal(shouldShowVibeNav({ isVibeRoute: false, isWideViewport: true, mobileView: 'chat' }), true)
  assert.equal(shouldShowVibeNav({ isVibeRoute: true, isWideViewport: false, mobileView: 'chat' }), true)

  // Hidden on mobile single conversation
  assert.equal(shouldShowVibeNav({ isVibeRoute: false, isWideViewport: false, mobileView: 'chat' }), false)

  // Hidden for keyboard, calls, lock, and blocking overlays on both routes
  for (const isVibeRoute of [false, true]) {
    const base = { isVibeRoute, isWideViewport: true, mobileView: 'list' }
    assert.equal(shouldShowVibeNav({ ...base, keyboardOpen: true }), false)
    assert.equal(shouldShowVibeNav({ ...base, hasActiveCall: true }), false)
    assert.equal(shouldShowVibeNav({ ...base, hasGroupCall: true }), false)
    assert.equal(shouldShowVibeNav({ ...base, appLocked: true }), false)
    assert.equal(shouldShowVibeNav({ ...base, hasBlockingOverlay: true }), false)
  }
})

test('vibe nav collapse preference is account-scoped and storage-failure safe', () => {
  const map = new Map()
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  }

  assert.equal(readVibeNavCollapsed(10, storage), false)
  assert.equal(writeVibeNavCollapsed(10, true, storage), true)
  assert.equal(readVibeNavCollapsed(10, storage), true)
  assert.equal(readVibeNavCollapsed(20, storage), false)
  assert.equal(writeVibeNavCollapsed(10, false, storage), true)
  assert.equal(readVibeNavCollapsed(10, storage), false)

  assert.equal(vibeNavCollapsedKey(null), '')
  assert.equal(readVibeNavCollapsed(null, storage), false)
  assert.equal(writeVibeNavCollapsed(null, true, storage), false)

  const throwingStorage = {
    getItem: () => { throw new Error('blocked') },
    setItem: () => { throw new Error('blocked') },
    removeItem: () => { throw new Error('blocked') },
  }
  assert.equal(readVibeNavCollapsed(10, throwingStorage), false)
  assert.equal(writeVibeNavCollapsed(10, true, throwingStorage), false)
})

test('VIBE_MOTION_MS defines lightweight bounded timings for Phase 1B transitions', () => {
  assert.equal(VIBE_MOTION_MS.tabSlide, 220)
  assert.equal(VIBE_MOTION_MS.tabPress, 100)
  assert.equal(VIBE_MOTION_MS.navCollapse, 220)
  assert.equal(VIBE_MOTION_MS.navExpand, 250)
  assert.equal(VIBE_MOTION_MS.pageSwitchExit, 200)
  assert.equal(VIBE_MOTION_MS.pageEnter, 250)
  assert.equal(VIBE_MOTION_MS.handleRotate, 150)
})

test('chat/vibe switches replace history and mobile chat rooms intercept back gestures', async () => {
  const { readFileSync } = await import('node:fs')
  const conv = readFileSync(new URL('../pages/ChatConversation.jsx', import.meta.url), 'utf8')

  // No push navigation between /chat and /vibe (prevents Back from landing on /vibe).
  assert.doesNotMatch(conv, /navigate\(CHATS_ROUTE\)/)
  assert.doesNotMatch(conv, /navigate\(VIBE_ROUTE\)/)
  assert.match(conv, /navigate\(VIBE_ROUTE, \{ replace: true \}\)/)
  assert.match(conv, /navigate\(CHATS_ROUTE, \{ replace: true \}\)/)

  // Mobile web / iPhone PWA pushes a room sentinel and pops back to list on popstate.
  assert.match(conv, /window\.addEventListener\('popstate', onPopState\)/)
  assert.match(conv, /jdlxChatView: 'room'/)
  assert.match(conv, /if \(typeof window === 'undefined' \|\| isCapacitorNative\(\)\) return/)
})

test('VibeBottomNav stays expanded on Chats and collapsed with inert drawer on Vibe', async () => {
  const { createRequire } = await import('node:module')
  const { fileURLToPath } = await import('node:url')
  const { build } = await import('esbuild')
  const React = (await import('react')).default
  const { renderToStaticMarkup } = await import('react-dom/server')
  const res = await build({
    entryPoints: [fileURLToPath(new URL('./VibeBottomNav.jsx', import.meta.url))],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    logLevel: 'silent',
    external: ['react', 'react/jsx-runtime', 'lucide-react'],
    plugins: [{
      name: 'stub-css',
      setup(b) {
        b.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }))
      },
    }],
  })
  const mod = { exports: {} }
  const req = createRequire(import.meta.url)
  new Function('require', 'module', 'exports', res.outputFiles[0].text)(req, mod, mod.exports)
  const VibeBottomNav = mod.exports.default

  const vibeHtml = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'vibe', isLight: false }))
  assert.match(vibeHtml, /data-expanded="false"/)
  assert.doesNotMatch(vibeHtml, /data-pinned=/)
  assert.match(vibeHtml, /aria-current="page"[^>]*aria-expanded="false"/)
  assert.match(vibeHtml, /Vibe<\/span>/)
  assert.match(vibeHtml, /jdlx-vibe-nav-chevron/)
  assert.match(vibeHtml, /class="jdlx-vibe-nav-drawer" data-open="false" inert=""/)
  assert.match(vibeHtml, /aria-label="Switch to Chats"/)

  const chatLightHtml = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'chat', isLight: true }))
  assert.match(chatLightHtml, /data-theme="light"/)
  assert.match(chatLightHtml, /data-expanded="true"/)
  assert.match(chatLightHtml, /data-pinned="true"/)
  assert.doesNotMatch(chatLightHtml, /aria-expanded=/)
  assert.doesNotMatch(chatLightHtml, /aria-controls=/)
  assert.doesNotMatch(chatLightHtml, /jdlx-vibe-nav-chevron/)
  assert.match(chatLightHtml, /class="jdlx-vibe-nav-drawer" data-open="true"/)
  assert.doesNotMatch(chatLightHtml, /inert=/)
  assert.match(chatLightHtml, /Chats<\/span>/)
  assert.match(chatLightHtml, /aria-label="Switch to Vibe"/)

  const chatDarkHtml = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'chat', isLight: false }))
  assert.match(chatDarkHtml, /data-theme="dark"/)
  assert.match(chatDarkHtml, /data-expanded="true"/)
  assert.match(chatDarkHtml, /data-pinned="true"/)
  assert.match(chatDarkHtml, /class="jdlx-vibe-nav-drawer" data-open="true"/)
})

test('defaultHome preference is account-scoped, fails closed, clears on logout, and filters live events', () => {
  const map = new Map()
  const storage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, v),
    removeItem: (k) => map.delete(k),
  }

  assert.equal(readDefaultHomePref(10, storage), 'chat')
  assert.equal(resolveDefaultHomeRoute(10, storage), CHATS_ROUTE)
  assert.equal(writeDefaultHomePref(null, 'vibe', storage), false)
  assert.equal(writeDefaultHomePref(10, 'vibe', storage), true)
  assert.equal(readDefaultHomePref(10, storage), 'vibe')
  assert.equal(resolveDefaultHomeRoute(10, storage), VIBE_ROUTE)
  assert.equal(readDefaultHomePref(20, storage), 'chat')
  assert.equal(resolveDefaultHomeRoute(20, storage), CHATS_ROUTE)

  // Invalid values fail closed to /chat
  storage.setItem('jdlx_chat_default_home_20', '//evil.example')
  assert.equal(readDefaultHomePref(20, storage), 'chat')
  assert.equal(resolveDefaultHomeRoute(20, storage), CHATS_ROUTE)
  assert.equal(writeDefaultHomePref(10, 'unknown', storage), true)
  assert.equal(readDefaultHomePref(10, storage), 'chat')
  assert.equal(writeDefaultHomePref(10, 'vibe', storage), true)

  // Logout cleanup wipes Account 1 without touching Account 2
  writeDefaultHomePref(20, 'vibe', storage)
  clearAccountPrefKeys(storage, 10)
  assert.equal(readDefaultHomePref(10, storage), 'chat')
  assert.equal(readDefaultHomePref(20, storage), 'vibe')

  // Throwing storage fails safely
  const throwingStorage = {
    getItem: () => { throw new Error('blocked') },
    setItem: () => { throw new Error('blocked') },
    removeItem: () => { throw new Error('blocked') },
  }
  assert.equal(readDefaultHomePref(10, throwingStorage), 'chat')
  assert.equal(writeDefaultHomePref(10, 'vibe', throwingStorage), false)

  // Live subscription ignores unrelated accounts
  const target = new EventTarget()
  const seen = []
  const stop = subscribeDefaultHomePref(10, (val) => seen.push(val), target)
  target.dispatchEvent(new CustomEvent(DEFAULT_HOME_EVENT, { detail: { userId: 20, defaultHome: 'vibe' } }))
  target.dispatchEvent(new CustomEvent(DEFAULT_HOME_EVENT, { detail: { userId: 10, defaultHome: 'vibe' } }))
  target.dispatchEvent(new CustomEvent(DEFAULT_HOME_EVENT, { detail: { userId: '10', defaultHome: 'invalid' } }))
  stop()
  target.dispatchEvent(new CustomEvent(DEFAULT_HOME_EVENT, { detail: { userId: 10, defaultHome: 'vibe' } }))
  assert.deepEqual(seen, ['vibe', 'chat'])
})
