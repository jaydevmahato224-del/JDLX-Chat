/**
 * Workspace navigation, scroll behaviour and legacy account preferences.
 */
import { registerNativeBackHandler } from '../utils/nativeBackHandler.js'

export const CHATS_ROUTE = '/chat'
export const VIBE_ROUTE = '/vibe'
export const VIBE_NAV_COLLAPSED_PREFIX = 'jdlx_vibe_nav_collapsed_'

// Browser Back and the room's edge swipe use the chat overlay stack.
// Keep them in sync with Android Back without subscribing the chat to playback.
export function registerVibeOverlay(dismissRef, dismiss) {
  if (dismissRef) dismissRef.current = dismiss
  const unregister = registerNativeBackHandler(dismiss)
  return () => {
    if (dismissRef?.current === dismiss) dismissRef.current = null
    unregister()
  }
}

// Keep the original timing exports for existing clients. The glass
// indicator and its reflection are CSS transitions with no JS timers.
export const VIBE_MOTION_MS = Object.freeze({
  tabSlide: 220,
  tabPress: 100,
  navCollapse: 220,
  navExpand: 250,
  pageSwitchExit: 200,
  pageEnter: 250,
  handleRotate: 150,
})

export function normalizeWorkspacePath(pathname) {
  const clean = String(pathname || '/').trim()
  if (!clean || clean === '/') return '/'
  return clean.replace(/\/+$/, '') || '/'
}

export function isVibePathname(pathname) {
  return normalizeWorkspacePath(pathname) === VIBE_ROUTE
}

export function isWorkspaceRoute(pathname) {
  const route = normalizeWorkspacePath(pathname)
  return route === CHATS_ROUTE || route === VIBE_ROUTE
}

/**
 * Pure visibility gate for the floating Chats / Vibe bottom navigation.
 * Hides navigation inside individual mobile conversations, while any soft
 * keyboard is open, during 1:1 or group calls, behind app lock, or whenever
 * any incompatible modal/drawer/menu/overlay is active.
 */
export function shouldShowVibeNav({
  isVibeRoute = false,
  isWideViewport = false,
  mobileView = 'list',
  keyboardOpen = false,
  hasActiveCall = false,
  hasGroupCall = false,
  appLocked = false,
  hasBlockingOverlay = false,
} = {}) {
  if (keyboardOpen || hasActiveCall || hasGroupCall || appLocked || hasBlockingOverlay) {
    return false
  }
  if (isVibeRoute) return true
  if (!isWideViewport && mobileView !== 'list') return false
  return true
}

// Accumulate small movements from touch and trackpads. Clamp iOS rubber-band
// overscroll so bouncing at the ends doesn't reverse the navigation.
export function createNavAutoHide(onChange, initialTop = 0) {
  let anchor = Math.max(0, initialTop)
  let last = anchor
  let hidden = false
  let timer

  function show() {
    clearTimeout(timer)
    anchor = last
    if (!hidden) return
    hidden = false
    onChange(false)
  }

  function scroll({ scrollTop, scrollHeight, clientHeight }) {
    const top = Math.max(0, Math.min(scrollTop, scrollHeight - clientHeight))
    if (top === last) return
    last = top
    if (top <= 4) return show()
    if (!hidden) {
      anchor = Math.min(anchor, top)
      if (top - anchor < 24) return
      hidden = true
      onChange(true)
    }
    anchor = Math.max(anchor, top)
    if (anchor - top >= 10) return show()
    clearTimeout(timer)
    timer = setTimeout(show, 1100)
  }

  return { scroll, show, dispose: () => clearTimeout(timer) }
}

// Keep older clients' manual preference intact. Auto-hide is session-only.
function getDefaultStorage() {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null
  } catch {
    return null
  }
}

export function vibeNavCollapsedKey(userId) {
  const id = userId == null ? '' : String(userId).trim()
  return id ? `${VIBE_NAV_COLLAPSED_PREFIX}${id}` : ''
}

export function readVibeNavCollapsed(userId, storage = getDefaultStorage()) {
  const key = vibeNavCollapsedKey(userId)
  if (!key || !storage) return false
  try {
    return storage.getItem(key) === '1'
  } catch {
    return false
  }
}

export function writeVibeNavCollapsed(userId, collapsed, storage = getDefaultStorage()) {
  const key = vibeNavCollapsedKey(userId)
  if (!key || !storage) return false
  try {
    if (collapsed) storage.setItem(key, '1')
    else storage.removeItem(key)
    return true
  } catch {
    return false
  }
}
