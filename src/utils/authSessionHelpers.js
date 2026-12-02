/**
 * Pure session-storage & auth-endpoint URL helpers.
 * Kept framework-free so Node tests can verify migration/scrubbing and
 * same-origin cookie proxy routing directly.
 */

export const LEGACY_TOKEN_KEY = 'jdlx_chat_token'
export const LEGACY_REFRESH_KEY = 'jdlx_chat_refresh_token'
export const LEGACY_USER_KEY = 'jdlx_chat_user'
export const SESSION_HINT_KEY = 'jdlx_chat_has_session'
export const AUTH_COOKIE_REQUEST_HEADER = 'JDLXChat-Cookie'

export const COOKIE_AUTH_PATHS = [
  '/chat/auth/login',
  '/chat/auth/login-mobile',
  '/chat/auth/register',
  '/chat/auth/google/complete',
  '/chat/auth/exchange-handoff',
  '/chat/auth/refresh',
  '/chat/auth/logout',
]

export const AUTH_SKIP_RETRY_PATHS = [
  '/chat/auth/login',
  '/chat/auth/login-mobile',
  '/chat/auth/register',
  '/chat/auth/google/complete',
  '/chat/auth/exchange-handoff',
  '/chat/auth/refresh',
  '/chat/auth/logout',
]

export function normalizeRequestPathname(endpoint) {
  if (!endpoint || typeof endpoint !== 'string') return ''
  const trimmed = endpoint.trim()
  if (!trimmed) return ''
  try {
    const parsed = new URL(trimmed, 'https://local.invalid')
    return parsed.pathname.replace(/\/+$/, '') || '/'
  } catch {
    return trimmed.split('?')[0].split('#')[0].replace(/\/+$/, '') || '/'
  }
}

export function isAuthSkipRetryEndpoint(endpoint) {
  const pathname = normalizeRequestPathname(endpoint)
  return AUTH_SKIP_RETRY_PATHS.some((path) => pathname === path || pathname === `/api${path}`)
}

export function isCookieAuthEndpoint(endpoint) {
  const pathname = normalizeRequestPathname(endpoint)
  return COOKIE_AUTH_PATHS.some((path) => pathname === path || pathname === `/api${path}`)
}

export function shouldUseSameOriginAuthProxy({ hostname = '', isNative = false } = {}) {
  if (isNative) return false
  const host = String(hostname || '').toLowerCase()
  return host.endsWith('.vercel.app')
}

export function resolveChatRequestUrl(
  endpoint,
  { apiBaseUrl, hostname = '', isNative = false } = {}
) {
  if (!endpoint || typeof endpoint !== 'string') return apiBaseUrl || ''
  if (endpoint.startsWith('http://') || endpoint.startsWith('https://')) {
    return endpoint
  }
  const normalizedPath = endpoint.startsWith('/') ? endpoint : `/${endpoint}`
  if (
    isCookieAuthEndpoint(normalizedPath) &&
    shouldUseSameOriginAuthProxy({ hostname, isNative })
  ) {
    return normalizedPath.startsWith('/api/') ? normalizedPath : `/api${normalizedPath}`
  }
  const base = /\/api(\/|$)/.test(normalizedPath)
    ? String(apiBaseUrl || '').replace(/\/api\/?$/, '')
    : String(apiBaseUrl || '').replace(/\/+$/, '')
  return `${base}${normalizedPath}`
}

export function scrubAuthFromStorage(storage) {
  if (!storage) return
  try {
    storage.removeItem(LEGACY_TOKEN_KEY)
    storage.removeItem(LEGACY_REFRESH_KEY)
    storage.removeItem(LEGACY_USER_KEY)
  } catch {
    /* ignore storage blocked */
  }
}

export function consumeLegacyAuthFromStorage(storage) {
  if (!storage) return { legacyToken: null, legacyRefresh: null }
  let legacyToken = null
  let legacyRefresh = null
  try {
    legacyToken = storage.getItem(LEGACY_TOKEN_KEY) || null
    legacyRefresh = storage.getItem(LEGACY_REFRESH_KEY) || null
  } catch {
    return { legacyToken: null, legacyRefresh: null }
  }
  scrubAuthFromStorage(storage)
  return { legacyToken, legacyRefresh }
}

export function hasSessionHintInStorage(storage, pathname = '') {
  try {
    if (storage) {
      if (storage.getItem(SESSION_HINT_KEY) === '1') return true
      if (storage.getItem(LEGACY_REFRESH_KEY) || storage.getItem(LEGACY_TOKEN_KEY)) return true
    }
  } catch {
    /* ignore */
  }
  return String(pathname || '').startsWith('/chat')
}

export function mapOAuthErrorMessage(errorCode) {
  if (errorCode === 'account_locked') {
    return 'This account is temporarily locked. Please try again later.'
  }
  if (errorCode === 'google_failed') {
    return 'Google login failed. Please try again.'
  }
  if (errorCode === 'pkce_required') {
    return 'Google sign-in could not be verified. Please try again.'
  }
  return 'Google login failed or was cancelled. Please try again.'
}

/**
 * Parse web OAuth callback parameters safely.
 * Never accepts legacy `token`, `refresh`, or `user` URL parameters directly,
 * and requires a matching local PKCE verifier before redeeming a hand-off code.
 */
export function parseOAuthCallbackParams(search, { verifier = '' } = {}) {
  const params = new URLSearchParams(String(search || ''))
  const codeParam = (params.get('code') || '').trim()
  const googleSignupParam = (params.get('google_signup') || '').trim()
  const errorParam = (params.get('error') || '').trim()
  const hasLegacyParams = Boolean(
    params.get('token') || params.get('user') || params.get('refresh')
  )

  if (googleSignupParam) {
    return { type: 'google_signup', ticket: googleSignupParam, stripUrl: true }
  }

  if (codeParam) {
    const cleanVerifier = String(verifier || '').trim()
    if (!cleanVerifier) {
      return {
        type: 'error',
        message: 'Google sign-in session expired or could not be verified. Please try again.',
        stripUrl: true,
      }
    }
    return {
      type: 'code_exchange',
      code: codeParam,
      verifier: cleanVerifier,
      stripUrl: true,
    }
  }

  if (errorParam) {
    return {
      type: 'error',
      message: mapOAuthErrorMessage(errorParam),
      stripUrl: true,
    }
  }

  if (hasLegacyParams) {
    return {
      type: 'error',
      message: 'This sign-in link is no longer supported. Please sign in again.',
      stripUrl: true,
    }
  }

  return { type: 'none', stripUrl: false }
}

/**
 * Sanitizes chat handle input without corrupting valid usernames ending in words
 * like `gmail` or `yahooin`. Only strips `@domain` or explicit `.tld` suffixes.
 */
export function sanitizeUsernameInput(inputVal) {
  let clean = String(inputVal || '').toLowerCase()
  if (clean.includes('@')) {
    clean = clean.split('@')[0]
  }
  clean = clean.replace(
    /(?:\.(?:gmail|yahoo|outlook|hotmail|icloud|proton|rediff|zoho|aol|com|in|net|org|co|io|app|ai))+$/gi,
    ''
  )
  return clean.replace(/[^a-z0-9_]/g, '')
}
