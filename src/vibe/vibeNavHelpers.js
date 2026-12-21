/**
 * Pure navigation, visibility, and per-account collapse preference helpers for
 * JDLX Vibe. No DOM/React dependencies outside optional injected storage so
 * every rule is directly unit-testable in Node.
 */

export const CHATS_ROUTE = '/chat'
export const VIBE_ROUTE = '/vibe'
export const VIBE_NAV_COLLAPSED_PREFIX = 'jdlx_vibe_nav_collapsed_'

// Shared Phase 1B motion timings (kept in sync with src/vibe/vibe.css).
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
