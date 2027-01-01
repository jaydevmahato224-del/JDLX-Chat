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
  '/chat/auth/logout-device',
  '/chat/auth/logout',
]

export const AUTH_SKIP_RETRY_PATHS = [
  '/chat/auth/login',
  '/chat/auth/login-mobile',
  '/chat/auth/register',
  '/chat/auth/google/complete',
  '/chat/auth/exchange-handoff',
  '/chat/auth/refresh',
  '/chat/auth/logout-device',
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
  return (
    host.endsWith('.vercel.app') ||
    host === 'chat.jdlxmobile.in' ||
    host === 'www.chat.jdlxmobile.in'
  )
}

/**
 * Web/PWA must keep refresh tokens strictly inside HttpOnly cookies (XSS-safe),
 * while native Android APK stores the rotated refresh token inside app-private
 * KeyStore-backed native preferences so WebView cookie flush races cannot drop sessions.
 */
export function shouldSendCookieOnlyAuthHeader({ isNative = false } = {}) {
  return !isNative
}

/**
 * Classifies a `/chat/auth/refresh` response status so transient 5xx/rate-limit
 * responses never clear an active session hint, while revoked/expired/missing
 * credentials trigger a clean logout.
 */
export function classifyRefreshFailureStatus(status) {
  return status === 400 || status === 401 || status === 403 || status === 404
}

// A gateway can return an HTML 403/404 while the actual cookie is still valid.
// Accept the earlier backend's JSON envelope during a rolling deployment.
export function isRefreshRejection(status, payload) {
  if (!classifyRefreshFailureStatus(status) || payload?.success !== false) return false
  const reason = payload.data?.auth_error
  if (reason) return ['session_rejected', 'missing_refresh'].includes(reason)
  if (status === 401) return true
  return (status === 400 && payload.message === 'Refresh token required') ||
    (status === 404 && payload.message === 'Chat account not found. Please sign in again.')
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
    if (storage?.getItem(SESSION_HINT_KEY) === '0') return false
  } catch { /* cookie recovery still works when storage is unavailable */ }
  if (hasStoredSessionHintInStorage(storage)) return true
  return pathname === '/' || pathname === '/vibe' || String(pathname || '').startsWith('/chat')
}

/**
 * Storage-only session evidence, WITHOUT the `/chat` pathname fallback above.
 * The pathname fallback only means "worth trying a cookie refresh on boot";
 * it is not proof a session exists. Deciding "keep the user on the reconnect
 * screen after a transient failure" needs real evidence — otherwise a
 * never-signed-in visitor who opened /chat directly is parked on the
 * reconnect screen forever during any backend/network outage instead of
 * reaching the login page.
 */
export function hasStoredSessionHintInStorage(storage) {
  try {
    if (storage) {
      if (storage.getItem(SESSION_HINT_KEY) === '1') return true
      if (storage.getItem(LEGACY_REFRESH_KEY) || storage.getItem(LEGACY_TOKEN_KEY)) return true
    }
  } catch {
    /* ignore */
  }
  return false
}

export function mapOAuthErrorMessage(errorCode) {
  if (errorCode === 'google_not_configured' || errorCode === 'invalid_client' || errorCode === 'redirect_uri_mismatch') {
    return 'Google sign-in is temporarily unavailable. You can still sign in with your password.'
  }
  if (errorCode === 'account_locked') {
    return 'This account is temporarily locked. Please try again later.'
  }
  if (errorCode === 'google_account_conflict') {
    return 'Use the Google account you linked earlier, or sign in with your username and password. Contact support if you need help.'
  }
  if (errorCode === 'google_failed' || errorCode === 'google_auth_failed') {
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
  let clean = String(inputVal || '').trim().toLowerCase().replace(/^@+/, '')
  if (clean.includes('@')) {
    clean = clean.split('@')[0]
  }
  clean = clean.replace(
    /(?:\.(?:gmail|yahoo|outlook|hotmail|icloud|proton|rediff|zoho|aol|com|in|net|org|co|io|app|ai))+$/gi,
    ''
  )
  return clean.replace(/[^a-z0-9_]/g, '')
}

export const TIMEOUT_ERROR_MESSAGE =
  'Connection timed out while contacting the server. Please try again.'
export const SERVER_BUSY_ERROR_MESSAGE =
  'Server is temporarily busy or restarting. Please try again in a moment.'
export const AUTH_REQUEST_TIMEOUT_MS = 45000

export function createTimeoutError(message = TIMEOUT_ERROR_MESSAGE) {
  const err = new Error(message)
  err.name = 'TimeoutError'
  err.isTimeout = true
  return err
}

export function normalizeFetchAbortError(
  err,
  { timedOut = false, externalAborted = false } = {}
) {
  if (externalAborted) return err
  const message = String(err?.message || '')
  if (
    timedOut ||
    err?.name === 'TimeoutError' ||
    err?.isTimeout ||
    err?.name === 'AbortError' ||
    /aborted without reason/i.test(message)
  ) {
    return createTimeoutError()
  }
  return err
}

export function isTransientFetchFailure(err) {
  if (!err) return false
  if (err.isTimeout || err.name === 'TimeoutError' || err.name === 'TypeError') return true
  const msg = String(err.message || '').toLowerCase()
  return (
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('load failed') ||
    msg.includes('timed out') ||
    msg.includes('network request failed')
  )
}

export function authFailureMessage(error, fallback) {
  if (error?.isTimeout || error?.name === 'TimeoutError') return TIMEOUT_ERROR_MESSAGE
  if (!error?.status && isTransientFetchFailure(error)) {
    return 'Could not reach the server. Check your connection and try again.'
  }
  return error?.message || fallback
}

export function describeSendFailure(err, { isTimeout = false, isOffline = false } = {}) {
  const status = Number(err?.httpStatus || err?.status || 0)
  if (isOffline) {
    return {
      bubble: 'No internet connection. Tap Retry once you’re back online.',
      toast: 'No internet connection. Check your network and tap Retry to send.',
    }
  }
  if (isTimeout || err?.isTimeout || err?.name === 'TimeoutError' || err?.name === 'AbortError') {
    return {
      bubble: 'Internet looks slow right now, so this message wasn’t sent. Tap Retry.',
      toast: 'Your internet seems slow — message couldn’t be sent. Tap Retry when your connection improves.',
    }
  }
  if (!status && isTransientFetchFailure(err)) {
    return {
      bubble: 'Connection dropped or internet is slow. Tap Retry to send.',
      toast: 'Couldn’t reach the server — your internet may be slow or disconnected. Tap Retry.',
    }
  }
  if (status === 408 || status === 429 || status === 502 || status === 503 || status === 504) {
    return {
      bubble: 'Server is busy right now. Please tap Retry in a moment.',
      toast: SERVER_BUSY_ERROR_MESSAGE,
    }
  }
  if (status === 401) {
    return {
      bubble: 'Your session expired. Sign in again and tap Retry.',
      toast: 'Your session expired. Please sign in again and retry.',
    }
  }
  const raw = typeof err?.message === 'string' ? err.message.trim() : ''
  if (raw && !/failed to fetch|networkerror|load failed|network request failed|send failed \(http/i.test(raw)) {
    return { bubble: raw, toast: raw }
  }
  if (status >= 500) {
    return {
      bubble: 'Something went wrong on our side. Tap Retry to send again.',
      toast: SERVER_BUSY_ERROR_MESSAGE,
    }
  }
  return {
    bubble: 'Message couldn’t be sent. Tap Retry to try again.',
    toast: 'Message couldn’t be sent. Please check your connection and tap Retry.',
  }
}

export function extractAuthErrorMessage(res, json, fallbackError = 'Request failed') {
  const serverMsg = typeof json?.message === 'string' ? json.message.trim() : ''
  if (res && res.status >= 500) {
    if (!serverMsg || /^internal server error$/i.test(serverMsg)) {
      return SERVER_BUSY_ERROR_MESSAGE
    }
    return serverMsg
  }
  return serverMsg || fallbackError
}

/**
 * Executes an auth POST request with a cold-boot-safe timeout, resilient JSON
 * parsing (so proxy HTML 502/503/504 responses never throw SyntaxError), and an
 * optional single retry on transient 5xx/timeout/network failures (for
 * idempotent login calls only).
 */
export async function executeAuthSubmission(
  fetchFn,
  endpoint,
  payload,
  fallbackError,
  {
    retryOnTransient = false,
    timeoutMs = AUTH_REQUEST_TIMEOUT_MS,
    retryDelayMs = 600,
    delayFn = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  } = {}
) {
  const maxAttempts = retryOnTransient ? 2 : 1
  let lastError = null

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    try {
      const res = await fetchFn(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        timeoutMs,
      })
      const json = await res.json().catch(() => null)

      if (res.status >= 500) {
        const err = new Error(extractAuthErrorMessage(res, json, fallbackError))
        err.status = res.status
        err.isServerTransient = true
        throw err
      }

      if (!res.ok || !json?.success) {
        const err = new Error(extractAuthErrorMessage(res, json, fallbackError))
        err.status = res.status
        throw err
      }

      return json.data
    } catch (err) {
      lastError = err
      const canRetry =
        attempt + 1 < maxAttempts &&
        (err?.isServerTransient || isTransientFetchFailure(err))
      if (!canRetry) {
        throw err
      }
      if (retryDelayMs > 0) {
        await delayFn(retryDelayMs)
      }
    }
  }

  throw lastError || new Error(fallbackError)
}
