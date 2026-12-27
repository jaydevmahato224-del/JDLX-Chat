/**
 * Pure lifecycle and timing helpers for the JDLX Chat launch splash screen.
 * Used across both the Web/PWA shell and the Android Capacitor APK.
 */

export const SPLASH_MIN_DURATION_MS = 300
export const SPLASH_MAX_HOLD_MS = 2200
export const SPLASH_EXIT_DURATION_MS = 180

const UTILITY_DOC_ROUTES = new Set([
  '/privacy',
  '/terms',
  '/grievance',
  '/child-safety',
  '/account-deletion-policy',
  '/delete-account',
  '/support',
])

export function shouldBypassSplashDelay({
  isActiveCall = false,
  pathname = '/',
  search = '',
  hash = '',
  prefersReducedMotion = false,
} = {}) {
  if (isActiveCall || prefersReducedMotion) return true

  const normalizedPath = String(pathname || '/').trim().toLowerCase()
  const combinedQuery = `${String(search || '')} ${String(hash || '')}`.toLowerCase()

  if (
    normalizedPath.startsWith('/call') ||
    combinedQuery.includes('jdlxchat://call') ||
    combinedQuery.includes('action=answer') ||
    combinedQuery.includes('action=decline') ||
    /[?&](?:code|google_ticket|oauth_error)=/i.test(String(search || ''))
  ) {
    return true
  }

  if (UTILITY_DOC_ROUTES.has(normalizedPath)) {
    return true
  }

  return false
}

export function resolveSplashStatusText({
  authHydrating = false,
  sessionReconnectPending = false,
  isNative = false,
} = {}) {
  if (sessionReconnectPending) return 'Reconnecting securely'
  if (authHydrating) return 'Securing your session'
  return isNative ? 'Private & Instant' : 'Private Messenger'
}
