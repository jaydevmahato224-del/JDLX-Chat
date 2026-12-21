import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CHATS_ROUTE,
  VIBE_MOTION_MS,
  VIBE_ROUTE,
  isVibePathname,
  isWorkspaceRoute,
  readVibeNavCollapsed,
  shouldShowVibeNav,
  vibeNavCollapsedKey,
  writeVibeNavCollapsed,
} from './vibeNavHelpers.js'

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
