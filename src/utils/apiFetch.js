import { API_BASE_URL, isCapacitorNative } from '../config'
import {
  clearNativeRefreshToken,
  getNativeRefreshToken,
  saveNativeRefreshToken,
} from './callNative'
import {
  AUTH_COOKIE_REQUEST_HEADER,
  SESSION_HINT_KEY,
  classifyRefreshFailureStatus,
  consumeLegacyAuthFromStorage,
  createTimeoutError,
  hasSessionHintInStorage,
  isAuthSkipRetryEndpoint,
  isCookieAuthEndpoint,
  normalizeFetchAbortError,
  resolveChatRequestUrl,
  scrubAuthFromStorage,
  shouldSendCookieOnlyAuthHeader,
} from './authSessionHelpers'

/**
 * Chat-side fetch wrapper.
 *
 * Security model:
 * - Access token lives strictly in module memory (never written to localStorage
 *   or sessionStorage), preventing XSS/storage dumps from persisting credentials.
 * - Long-lived refresh token lives strictly inside a server-issued `HttpOnly`
 *   cookie (`chat_refresh_token`), scoped to `/api/chat/auth` and rotated on
 *   every refresh.
 * - On startup, any legacy `localStorage` tokens from older builds are read once
 *   for seamless migration via `/chat/auth/refresh` and scrubbed immediately.
 */

let memoryAccessToken = null
let memoryAccountId = null
let lastTokenSyncAt = 0

export function getMemoryChatToken() {
  return memoryAccessToken
}

export function setMemoryChatToken(token, accountId = memoryAccountId) {
  memoryAccessToken = token || null
  memoryAccountId = token && accountId != null ? String(accountId) : null
  if (token) {
    lastTokenSyncAt = Date.now()
  }
}

export function clearMemoryChatToken() {
  memoryAccessToken = null
  memoryAccountId = null
  lastTokenSyncAt = 0
}

function getLocalStorageSafe() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function setChatSessionHint(active) {
  const storage = getLocalStorageSafe()
  if (!storage) return
  try {
    if (active) storage.setItem(SESSION_HINT_KEY, '1')
    else storage.removeItem(SESSION_HINT_KEY)
  } catch {
    /* storage blocked */
  }
}

export function hasChatSessionHint() {
  const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
  return hasSessionHintInStorage(getLocalStorageSafe(), pathname)
}

export function scrubLegacyAuthStorage() {
  scrubAuthFromStorage(getLocalStorageSafe())
}

function buildChatUrl(endpoint) {
  const hostname = typeof window !== 'undefined' ? window.location.hostname : ''
  return resolveChatRequestUrl(endpoint, {
    apiBaseUrl: API_BASE_URL,
    hostname,
    isNative: isCapacitorNative(),
  })
}

export function notifyCrossTabLogout() {
  if (typeof BroadcastChannel === 'undefined') return
  try {
    const ch = new BroadcastChannel('jdlx_chat_auth')
    ch.postMessage({ type: 'logout' })
    ch.close()
  } catch {
    /* ignore */
  }
}

// Every request gets a hard deadline unless the caller opts out. Without this
// a stalled mobile connection left cold loads spinning forever (the callers
// only clear their loading flags when the promise settles). Callers that
// already manage their own timeout (sendRoomMessage passes an AbortController)
// keep full control; `timeoutMs: 0` disables the default explicitly.
export async function persistNativeRefreshSession(data) {
  if (!isCapacitorNative() || !data?.refresh_token) return false
  return await saveNativeRefreshToken(data.refresh_token)
}

export const DEFAULT_API_TIMEOUT_MS = 20000
const TOKEN_REFRESH_TIMEOUT_MS = 18000
const REFRESH_TRANSIENT_RETRY_DELAY_MS = 800
const SESSION_KEEPALIVE_INTERVAL_MS = 12 * 3600 * 1000

// Single-flight: concurrent 401s share ONE refresh call, otherwise a rotating
// refresh token would race against itself and log the user out.
let refreshInFlight = null
let bootstrapInFlight = null

async function withCrossTabRefreshLock(work) {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    // A frozen tab can hold this lock indefinitely. Bound only the queue
    // wait. Never rotate the shared cookie outside the lock on a timeout.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    let acquired = false
    try {
      return await navigator.locks.request('jdlx_chat_refresh_lock', { signal: controller.signal }, () => {
        acquired = true
        clearTimeout(timer)
        return work()
      })
    } catch (err) {
      if (acquired) throw err
      if (controller.signal.aborted) return { token: null, user: null, isExplicitAuthFailure: false }
      return work()
    } finally {
      clearTimeout(timer)
    }
  }
  return work()
}

async function refreshChatToken(explicitRefreshToken = null, { bootstrap = false } = {}) {
  if (refreshInFlight) return refreshInFlight
  const originalToken = memoryAccessToken
  const superseded = { token: null, user: null, isExplicitAuthFailure: false }

  refreshInFlight = withCrossTabRefreshLock(async () => {
    const isNative = isCapacitorNative()
    const initialNativeRefresh = !explicitRefreshToken && isNative
      ? await getNativeRefreshToken()
      : null
    let refreshToSend = explicitRefreshToken || initialNativeRefresh || null
    let nativeSwappedRetryUsed = false

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (memoryAccessToken !== originalToken) return superseded
      const controller = new AbortController()
      const timeoutId = setTimeout(
        () => controller.abort(createTimeoutError()),
        TOKEN_REFRESH_TIMEOUT_MS
      )
      try {
        const headers = { 'Content-Type': 'application/json' }
        if (shouldSendCookieOnlyAuthHeader({ isNative })) {
          headers['X-Requested-With'] = AUTH_COOKIE_REQUEST_HEADER
        }
        const res = await fetch(buildChatUrl('/chat/auth/refresh'), {
          method: 'POST',
          headers,
          credentials: 'include',
          body: JSON.stringify(refreshToSend ? { refresh_token: refreshToSend } : {}),
          signal: controller.signal,
        })

        if (memoryAccessToken !== originalToken) return superseded
        if (classifyRefreshFailureStatus(res.status)) {
          // If a background native receiver (e.g. Android lock-screen reply)
          // rotated the stored refresh token while this request was in flight,
          // adopt the newer token once instead of forcing a false logout.
          if (isNative && !explicitRefreshToken && !nativeSwappedRetryUsed) {
            const latestNative = await getNativeRefreshToken()
            if (latestNative && latestNative !== refreshToSend) {
              refreshToSend = latestNative
              nativeSwappedRetryUsed = true
              attempt = -1
              continue
            }
          }
          clearMemoryChatToken()
          setChatSessionHint(false)
          scrubLegacyAuthStorage()
          await clearNativeRefreshToken()
          return { token: null, user: null, isExplicitAuthFailure: true }
        }

        if (!res.ok) {
          // At startup the reconnect screen already schedules the next attempt.
          // Never immediately replay a rate-limited or unavailable response.
          if (!bootstrap && attempt === 0 && res.status !== 429 && res.status !== 503) {
            await new Promise((r) => setTimeout(r, REFRESH_TRANSIENT_RETRY_DELAY_MS))
            continue
          }
          return { token: null, user: null, isExplicitAuthFailure: false }
        }

        const json = await res.json().catch(() => null)
        const data = json?.data || {}
        if (!data.chat_token) {
          return { token: null, user: null, isExplicitAuthFailure: false }
        }

        if (memoryAccessToken !== originalToken) return superseded
        await persistNativeRefreshSession(data)
        if (memoryAccessToken !== originalToken) return superseded
        setMemoryChatToken(data.chat_token, data.user?.id)
        setChatSessionHint(true)
        scrubLegacyAuthStorage()

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('jdlx:chat-token-refreshed', { detail: data }))
        }
        return { token: data.chat_token, user: data.user || null, isExplicitAuthFailure: false }
      } catch (networkError) {
        if (!bootstrap && attempt === 0 && !controller.signal.aborted) {
          await new Promise((r) => setTimeout(r, REFRESH_TRANSIENT_RETRY_DELAY_MS))
          continue
        }
        // Offline, airplane mode, WiFi handoff, or connection timeout: DO NOT clear session hint
        console.warn('Chat token refresh unavailable (session preserved)')
        return { token: null, user: null, isExplicitAuthFailure: false }
      } finally {
        clearTimeout(timeoutId)
      }
    }
    return { token: null, user: null, isExplicitAuthFailure: false }
  }).finally(() => {
    refreshInFlight = null
  })

  return refreshInFlight
}

/**
 * Silently slide the 3-month refresh session forward while the user actively
 * opens or keeps the app open, avoiding 24h access expiries and keeping active
 * accounts continuously signed in without touching offline/transient errors.
 */
export async function maybeKeepChatSessionAlive() {
  if (!memoryAccessToken) return false
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  if (Date.now() - lastTokenSyncAt < SESSION_KEEPALIVE_INTERVAL_MS) return false
  const result = await refreshChatToken()
  if (!result?.token && result?.isExplicitAuthFailure && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jdlx:chat-session-expired'))
  }
  return Boolean(result?.token)
}

async function verifyLegacyAccessToken(legacyToken) {
  if (!legacyToken) return { token: null, user: null, isExplicitAuthFailure: false }
  const controller = new AbortController()
  const timeoutId = setTimeout(
    () => controller.abort(createTimeoutError()),
    TOKEN_REFRESH_TIMEOUT_MS
  )
  try {
    const res = await fetch(buildChatUrl('/chat/auth/session'), {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${legacyToken}`,
        'Content-Type': 'application/json',
      },
      credentials: 'include',
      signal: controller.signal,
    })
    if (res.status === 401 || res.status === 403 || res.status === 404) {
      return { token: null, user: null, isExplicitAuthFailure: true }
    }
    if (!res.ok) {
      return { token: null, user: null, isExplicitAuthFailure: false }
    }
    const json = await res.json().catch(() => null)
    const user = json?.data?.user || null
    if (!user) return { token: null, user: null, isExplicitAuthFailure: false }
    setMemoryChatToken(legacyToken, user.id)
    setChatSessionHint(true)
    return { token: legacyToken, user, isExplicitAuthFailure: false }
  } catch {
    return { token: null, user: null, isExplicitAuthFailure: false }
  } finally {
    clearTimeout(timeoutId)
  }
}

/**
 * Restore an active session into JS memory on app startup:
 * 1. Migrates any legacy `localStorage` refresh token to the HttpOnly cookie and
 *    scrubs legacy keys immediately.
 * 2. Otherwise calls `/chat/auth/refresh` with `credentials: 'include'` whenever
 *    a session hint exists (or the user opened `/chat` directly).
 */
export async function bootstrapChatSession() {
  if (bootstrapInFlight) return bootstrapInFlight

  bootstrapInFlight = (async () => {
    const shouldCheckCookie = hasChatSessionHint()
    const nativeRefresh = isCapacitorNative() ? await getNativeRefreshToken() : null
    const { legacyToken, legacyRefresh } = consumeLegacyAuthFromStorage(getLocalStorageSafe())

    if (legacyRefresh || nativeRefresh) {
      const migrated = await refreshChatToken(legacyRefresh || nativeRefresh, { bootstrap: !legacyRefresh })
      if (migrated?.token || migrated?.isExplicitAuthFailure) return migrated
      if (legacyToken) {
        return await verifyLegacyAccessToken(legacyToken)
      }
      return migrated
    }

    if (shouldCheckCookie) {
      const refreshed = await refreshChatToken(null, { bootstrap: true })
      if (refreshed?.token) return refreshed
      if (legacyToken) {
        return await verifyLegacyAccessToken(legacyToken)
      }
      return refreshed
    }

    if (legacyToken) {
      return await verifyLegacyAccessToken(legacyToken)
    }

    return { token: null, user: null, isExplicitAuthFailure: false }
  })().finally(() => {
    bootstrapInFlight = null
  })

  return bootstrapInFlight
}

// Shared by non-fetch transports (e.g. XHR media uploads) so they participate
// in the same single-flight refresh rotation instead of racing apiFetch.
export async function refreshChatAccessToken() {
  const result = await refreshChatToken()
  if (!result?.token && result?.isExplicitAuthFailure && typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('jdlx:chat-session-expired'))
  }
  return result
}

// Fetch does not report multipart upload progress. Keep the same URL, auth
// rotation, cancellation and timeout handling for callers that need it.
function uploadWithProgress(url, init, onProgress, timeoutMs) {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const signal = init.signal
    if (signal?.aborted) return reject(signal.reason)
    xhr.open(init.method, url)
    xhr.withCredentials = true
    xhr.timeout = timeoutMs
    for (const [name, value] of Object.entries(init.headers)) xhr.setRequestHeader(name, value)
    xhr.upload.onprogress = ({ lengthComputable, loaded, total }) => {
      if (lengthComputable && total > 0) onProgress(loaded / total)
    }
    xhr.onerror = () => reject(new TypeError('Upload connection failed'))
    xhr.onabort = () => reject(signal?.reason || new DOMException('Cancelled', 'AbortError'))
    xhr.ontimeout = () => reject(createTimeoutError())
    xhr.onload = () => resolve(new Response(xhr.status === 204 ? null : xhr.responseText, { status: xhr.status }))
    xhr.onloadend = () => signal?.removeEventListener('abort', abort)
    signal?.addEventListener('abort', abort, { once: true })
    xhr.send(init.body)
  })
}

export async function apiFetch(endpoint, options = {}) {
  const { _chatRetried, timeoutMs, onUploadProgress, ...fetchOptions } = options
  const url = buildChatUrl(endpoint)
  const chatToken = getMemoryChatToken()
  const requestAccountId = memoryAccountId

  // Per-call timeout when supplied, otherwise a default deadline for requests
  // that do not bring their own cancellation signal. `timeoutMs: 0` disables.
  const explicitTimeout = typeof timeoutMs === 'number'
  const effectiveTimeoutMs = explicitTimeout
    ? timeoutMs
    : (fetchOptions.signal ? 0 : DEFAULT_API_TIMEOUT_MS)

  let timeoutController = null
  let timeoutId = null
  let timedOut = false
  if (Number.isFinite(effectiveTimeoutMs) && effectiveTimeoutMs > 0) {
    timeoutController = new AbortController()
    timeoutId = setTimeout(() => {
      timedOut = true
      timeoutController.abort(createTimeoutError())
    }, effectiveTimeoutMs)
  }
  const signals = [fetchOptions.signal, timeoutController?.signal].filter(Boolean)
  let combinedSignal = fetchOptions.signal
  if (signals.length === 1) {
    combinedSignal = signals[0]
  } else if (signals.length > 1 && typeof AbortSignal.any === 'function') {
    combinedSignal = AbortSignal.any(signals)
  }

  const extraHeaders =
    fetchOptions.headers instanceof Headers
      ? Object.fromEntries(fetchOptions.headers.entries())
      : fetchOptions.headers

  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData
  const isAuthCookieCall = isCookieAuthEndpoint(endpoint)
  const defaultHeaders = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(isAuthCookieCall && shouldSendCookieOnlyAuthHeader({ isNative: isCapacitorNative() })
      ? { 'X-Requested-With': AUTH_COOKIE_REQUEST_HEADER }
      : {}),
    ...(chatToken && !extraHeaders?.Authorization ? { 'Authorization': `Bearer ${chatToken}` } : {}),
    ...(extraHeaders || {}),
  }

  const timeoutOptions = {}
  if (combinedSignal) timeoutOptions.signal = combinedSignal

  try {
    const init = {
      ...fetchOptions,
      ...timeoutOptions,
      headers: defaultHeaders,
      credentials: 'include',
    }
    const response = isFormData && onUploadProgress
      ? await uploadWithProgress(url, init, onUploadProgress, effectiveTimeoutMs)
      : await fetch(url, init)

    const isAuthSkip = isAuthSkipRetryEndpoint(endpoint)
    if (response.status === 401 && chatToken && !_chatRetried && !isAuthSkip && !combinedSignal?.aborted) {
      // Only replay a request after rotating credentials for the same account.
      if (requestAccountId !== memoryAccountId) return response
      // 1. Concurrency shortcut: check if another concurrent request already refreshed the token in memory
      const currentMemToken = getMemoryChatToken()
      if (currentMemToken && currentMemToken !== chatToken) {
        return apiFetch(endpoint, {
          ...options,
          _chatRetried: true,
          headers: { ...(extraHeaders || {}), Authorization: `Bearer ${currentMemToken}` },
        })
      }

      // 2. Perform safe single-flight cookie token refresh
      const refreshResult = await refreshChatToken()
      if (requestAccountId !== memoryAccountId && refreshResult?.token) return response
      if (refreshResult?.token) {
        return apiFetch(endpoint, {
          ...options,
          _chatRetried: true,
          headers: { ...(extraHeaders || {}), Authorization: `Bearer ${refreshResult.token}` },
        })
      }

      // 3. ONLY log the user out if the server explicitly rejected the refresh session.
      // Transient network drops, timeouts, and server 5xx errors will NEVER log the user out!
      if (refreshResult?.isExplicitAuthFailure) {
        clearMemoryChatToken()
        setChatSessionHint(false)
        scrubLegacyAuthStorage()
        clearNativeRefreshToken().catch(() => {})
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('jdlx:chat-session-expired'))
        }
      }
    }

    return response
  } catch (err) {
    throw normalizeFetchAbortError(err, {
      timedOut,
      externalAborted: Boolean(fetchOptions.signal?.aborted),
    })
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}
