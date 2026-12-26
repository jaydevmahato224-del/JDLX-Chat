const activeBackHandlers = []

/**
 * Registers a screen- or modal-level Android hardware back interceptor.
 * Handlers execute in LIFO order so the topmost mounted view/overlay wins.
 * Returning `true` / `'handled'` stops propagation; returning `'exit'` stops
 * lower handlers and asks the root dispatcher to exit the app cleanly.
 */
export function registerNativeBackHandler(handler) {
  if (typeof handler !== 'function') return () => {}
  const entry = { fn: handler }
  activeBackHandlers.push(entry)
  return () => {
    const idx = activeBackHandlers.lastIndexOf(entry)
    if (idx !== -1) activeBackHandlers.splice(idx, 1)
  }
}

/**
 * Runs registered back interceptors from newest to oldest.
 * Returns `'handled'`, `'exit'`, or `'unhandled'`.
 */
export function dispatchRegisteredNativeBackHandlers(event) {
  for (let i = activeBackHandlers.length - 1; i >= 0; i -= 1) {
    try {
      const result = activeBackHandlers[i]?.fn?.(event)
      if (result === true || result === 'handled') return 'handled'
      if (result === 'exit') return 'exit'
    } catch {
      // Never allow one faulty interceptor to wedge Android back navigation.
    }
  }
  return 'unhandled'
}

export function normalizeRoutePath(pathname) {
  const clean = String(pathname || '/').trim()
  if (!clean || clean === '/') return '/'
  const noTrailing = clean.replace(/\/+$/, '')
  return noTrailing || '/'
}

/**
 * Pure routing decision for Capacitor hardware back presses across all routes.
 *
 * Returns one of:
 * - `{ type: 'noop' }`            // consumed by active overlay/view handler
 * - `{ type: 'background' }`      // move app to background (active call must stay alive)
 * - `{ type: 'exit' }`            // exit the app via App.exitApp()
 * - `{ type: 'back' }`            // navigate(-1) to previous in-app screen
 * - `{ type: 'replace', to }`     // fallback replace navigation from standalone subpage
 */
export function decideNativeBackAction({
  pathname = '/',
  search = '',
  canGoBack = false,
  historyIdx = null,
  isChatAuthed = false,
  termsAccepted = true,
  hasActiveCall = false,
  handlerOutcome = 'unhandled',
} = {}) {
  const safeExit = hasActiveCall ? { type: 'background' } : { type: 'exit' }

  if (handlerOutcome === 'handled' || handlerOutcome === true) {
    return { type: 'noop' }
  }
  if (handlerOutcome === 'exit') {
    return safeExit
  }

  const route = normalizeRoutePath(pathname)
  const hasRouterIdx = typeof historyIdx === 'number' && Number.isFinite(historyIdx)
  const hasHistory = hasRouterIdx ? historyIdx > 0 : Boolean(canGoBack)

  // Once on the main chat workspace (with any chat room / overlays already
  // handled by ChatConversation's interceptor), Back exits the app — or
  // backgrounds it when a call is active so the call is never dropped.
  if (route === '/chat') {
    return safeExit
  }

  // Standalone JDLX Vibe back fallback returns to /chat when signed in so
  // users never bounce straight out of the app or into /login.
  if (route === '/vibe') {
    if (isChatAuthed && termsAccepted) {
      return { type: 'replace', to: '/chat' }
    }
    if (!isChatAuthed) {
      return { type: 'replace', to: '/login' }
    }
    return safeExit
  }

  // Entry auth routes act as root when signed out; only Profile -> Change
  // Password (`/login?change-password=1` while signed in) returns to /chat.
  if (route === '/login' || route === '/chat/login' || route === '/chat/invite') {
    const params = new URLSearchParams(String(search || ''))
    const isPasswordChange = params.get('change-password') === '1' || params.get('mode') === 'changepassword'
    if (isPasswordChange && isChatAuthed) {
      return hasHistory ? { type: 'back' } : { type: 'replace', to: '/chat' }
    }
    return safeExit
  }

  // When Terms gate is blocking an authenticated session with no prior screen,
  // Back must exit rather than looping into /chat (which redirects right back).
  if (route === '/terms' && isChatAuthed && !termsAccepted && !hasHistory) {
    return safeExit
  }

  if (hasHistory) {
    return { type: 'back' }
  }

  // Standalone informational / legal subpages: Back from a direct open with no
  // history returns to the app home instead of exiting the APK.
  if (
    route === '/about' ||
    route === '/privacy' ||
    route === '/terms' ||
    route === '/grievance' ||
    route === '/child-safety' ||
    route === '/account-deletion-policy' ||
    route === '/delete-account' ||
    route === '/support'
  ) {
    if (isChatAuthed && termsAccepted) {
      return { type: 'replace', to: '/chat' }
    }
    if (!isChatAuthed) {
      return { type: 'replace', to: '/login' }
    }
    return safeExit
  }

  return safeExit
}
