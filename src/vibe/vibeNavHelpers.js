/**
 * Workspace navigation, scroll behaviour and legacy account preferences.
 */
import { registerNativeBackHandler } from '../utils/nativeBackHandler.js'
import { ACCOUNT_SCOPED_PREF_BASES, buildAccountPrefKey } from '../utils/accountPrefsStorage.js'

export const CHATS_ROUTE = '/chat'
export const VIBE_ROUTE = '/vibe'
export const DEFAULT_HOME_PAGES = Object.freeze(['chat', 'vibe'])
export const DEFAULT_HOME_EVENT = 'jdlx:default-home-changed'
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

// The player lives across workspace pages, but its expanded view belongs to
// just one page. Chat rooms and calls already own their own Back entries.
export function bindPlayerNavigation(player, browser) {
  const history = browser?.history
  let open = false
  let entryUrl = null

  function sync({ sheetOpen, currentTrack }) {
    const visible = Boolean(sheetOpen && currentTrack)
    if (open === visible) return
    open = visible
    if (!history) return
    try {
      if (open) {
        if (history.state?.jdlxCallGuard) return
        if (!history.state?.jdlxVibePlayer) {
          history.pushState({ ...history.state, jdlxVibePlayer: true }, '')
        }
        entryUrl = browser.location.href
      } else if (entryUrl) {
        const ownsEntry = entryUrl === browser.location.href &&
          history.state?.jdlxVibePlayer && !history.state.jdlxCallGuard
        entryUrl = null
        if (ownsEntry) history.back()
      }
    } catch {
      // A restricted WebView can still use swipe, Escape and the header.
      entryUrl = null
    }
  }

  function onPopState() {
    if (!entryUrl || history.state?.jdlxVibePlayer) return
    entryUrl = null
    player.setSheetOpen(false)
  }

  sync(player.getState())
  const unsubscribe = player.subscribe(sync)
  browser?.addEventListener('popstate', onPopState)
  return () => {
    unsubscribe()
    browser?.removeEventListener('popstate', onPopState)
    // Route changes already updated history. Never navigate away from the
    // new page or reset the active stream when the old page unmounts.
    if (open) player.setSheetOpen(false)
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

export function normalizeDefaultHome(raw) {
  return raw === 'vibe' ? 'vibe' : 'chat'
}

function defaultHomeStorageKey(userId) {
  const id = userId == null ? '' : String(userId).trim()
  return id ? buildAccountPrefKey(ACCOUNT_SCOPED_PREF_BASES.defaultHome, id) : ''
}

export function readDefaultHomePref(userId, storage = getDefaultStorage()) {
  const key = defaultHomeStorageKey(userId)
  if (!key || !storage) return 'chat'
  try {
    return normalizeDefaultHome(storage.getItem(key))
  } catch {
    return 'chat'
  }
}

export function writeDefaultHomePref(userId, page, storage = getDefaultStorage()) {
  const key = defaultHomeStorageKey(userId)
  if (!key || !storage) return false
  const normalized = normalizeDefaultHome(page)
  try {
    if (normalized === 'vibe') storage.setItem(key, 'vibe')
    else storage.removeItem(key)
  } catch {
    return false
  }
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(DEFAULT_HOME_EVENT, {
        detail: { userId: String(userId).trim(), defaultHome: normalized },
      }))
    } catch {
      /* ignore CustomEvent failures in restricted runtimes */
    }
  }
  return true
}

export function subscribeDefaultHomePref(userId, sync, target = window) {
  const id = userId == null ? '' : String(userId).trim()
  const key = defaultHomeStorageKey(userId)
  if (!id || !key || !target?.addEventListener) return () => {}
  const onStorage = (event) => {
    if (event.key == null || event.key === key) sync(readDefaultHomePref(userId))
  }
  const onChange = ({ detail }) => {
    if (String(detail?.userId ?? '').trim() !== id) return
    sync(normalizeDefaultHome(detail?.defaultHome))
  }
  target.addEventListener(DEFAULT_HOME_EVENT, onChange)
  target.addEventListener('storage', onStorage)
  return () => {
    target.removeEventListener(DEFAULT_HOME_EVENT, onChange)
    target.removeEventListener('storage', onStorage)
  }
}

export function resolveDefaultHomeRoute(userId, storage = getDefaultStorage()) {
  return readDefaultHomePref(userId, storage) === 'vibe' ? VIBE_ROUTE : CHATS_ROUTE
}
