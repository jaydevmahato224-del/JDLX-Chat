import { API_BASE_URL, isCapacitorNative } from '../config'
import {
  clearNativeRefreshToken,
  readNativeRefreshTokenOrThrow,
  saveNativeRefreshToken,
} from './callNative'
import {
  AUTH_COOKIE_REQUEST_HEADER,
  SESSION_HINT_KEY,
  classifyRefreshFailureStatus,
  consumeLegacyAuthFromStorage,
  createTimeoutError,
  hasSessionHintInStorage,
  hasStoredSessionHintInStorage,
  isRefreshRejection,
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
let sessionEpoch = 0
let refreshController = null
let logoutController = null
let signedOut = false
let pendingNativeRefresh = null
const NATIVE_COOKIE_RECOVERY = 'jdlx_chat_native_cookie_recovery'

export const getChatSessionEpoch = () => sessionEpoch

// A pending bootstrap can start and finish with a null access token even
// though the user signed out in between. Token equality alone misses that.
function resetSessionWork() {
  sessionEpoch++
  refreshController?.abort()
  logoutController?.abort()
  refreshInFlight = null
  bootstrapInFlight = null
  pendingNativeRefresh = null
}

export function chatRestoreBlocked() {
  if (signedOut) return true
  try { return getLocalStorageSafe()?.getItem(SESSION_HINT_KEY) === '0' } catch { return false }
}

function blockChatRestore() {
  resetSessionWork()
  signedOut = true
  clearMemoryChatToken()
  // An explicit sign-out is distinct from a missing hint on PWA startup.
  try { getLocalStorageSafe()?.setItem(SESSION_HINT_KEY, '0') } catch { /* memory guard still applies */ }
  scrubLegacyAuthStorage()
}

export async function prepareChatSignIn(data) {
  if (!data?.chat_token || !data.user?.id) throw new Error('Invalid sign-in response. Please try again.')
  resetSessionWork()
  const epoch = sessionEpoch
  await persistNativeRefreshSession(data)
  if (epoch !== sessionEpoch) throw new Error('Sign-in cancelled.')
  signedOut = false
  setChatSessionHint(true)
}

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
  if (chatRestoreBlocked()) return false
  const pathname = typeof window !== 'undefined' ? window.location.pathname : ''
  return hasSessionHintInStorage(getLocalStorageSafe(), pathname)
}

/**
 * Real stored session evidence only (hint key / legacy tokens), ignoring the
 * `/chat` pathname fallback in hasChatSessionHint(). Used where a decision
 * must reflect an actually-signed-in device — e.g. whether a transient
 * startup failure should park the user on the reconnect screen (preserving
 * their session) instead of routing them to /login.
 */
export function hasStoredChatSessionHint() {
  return hasStoredSessionHintInStorage(getLocalStorageSafe())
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

// Capture the credential before local teardown. Offline logout still blocks
// restoration immediately, even if the browser keeps its HttpOnly cookie.
export async function endChatSession(token, scope = 'local') {
  const native = isCapacitorNative()
  const refresh = native && scope !== 'local' ? readNativeRefreshTokenBounded().catch(() => null) : null
  blockChatRestore()
  const epoch = sessionEpoch
  const controller = new AbortController()
  logoutController = controller
  const pending = () => epoch === sessionEpoch && !controller.signal.aborted && !hasStoredChatSessionHint()
  if (native) clearNativeRefreshToken().catch(() => {})
  if (scope === 'local') return
  const nativeRefresh = refresh ? await refresh : null
  const send = async () => {
    if (!pending()) return
    try {
      await apiFetch(scope === 'all' ? '/chat/auth/logout' : '/chat/auth/logout-device', {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: JSON.stringify(nativeRefresh ? { refresh_token: nativeRefresh } : {}),
        signal: controller.signal,
        timeoutMs: DEFAULT_API_TIMEOUT_MS,
        keepalive: true,
      })
    } catch {
      if (pending() && typeof window !== 'undefined' && navigator.onLine === false) {
        window.addEventListener('online', send, { once: true, signal: controller.signal })
      }
    }
  }
  await send()
}

export async function persistNativeRefreshSession(data) {
  if (!isCapacitorNative() || !data?.refresh_token) return false
  const epoch = sessionEpoch
  pendingNativeRefresh = data.refresh_token
  // Until a durable write succeeds, a previous KeyStore value must not
  // override the freshly rotated HttpOnly cookie after a process restart.
  try { getLocalStorageSafe()?.setItem(NATIVE_COOKIE_RECOVERY, '1') } catch { /* storage blocked */ }
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (epoch !== sessionEpoch) return false
    try {
      // A wedged native save must not wedge the surrounding refresh (lock +
      // single-flight held across this await). Retry once on transient KeyStore
      // failure so a rotated token is not dropped (leaving stale r1 behind to
      // trigger replay revocation on the next restart).
      const saved = await withBoundedWait(saveNativeRefreshToken(data.refresh_token), NATIVE_TOKEN_WRITE_TIMEOUT_MS)
      if (epoch !== sessionEpoch) return false
      if (saved) {
        pendingNativeRefresh = null
        try { getLocalStorageSafe()?.removeItem(NATIVE_COOKIE_RECOVERY) } catch { /* storage blocked */ }
        return true
      }
    } catch {
      /* retry once below */
    }
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 150))
    }
  }
  return false
}

export const DEFAULT_API_TIMEOUT_MS = 20000
// The refresh endpoint performs DB reads + token rotation + commit, and the
// production backend has been measured taking 13s+ even for trivial requests
// when cold/loaded. An 18s client deadline aborted refreshes the server had
// already committed (rotating the cookie the client never received), so every
// retry re-presented the pre-rotation token until the server's 60s rotation
// grace expired and the whole session family was revoked as a replay — the
// user landed on a reconnect screen that could never succeed, then a forced
// sign-in. 30s still bounds a truly hung connection while giving a slow but
// healthy backend time to actually deliver the rotated credentials.
const TOKEN_REFRESH_TIMEOUT_MS = 30000
// Native bridge reads/writes (KeyStore-backed refresh token) have no deadline
// of their own: a wedged plugin call would leave refreshInFlight (and the
// bootstrap single-flight, the cross-tab lock, and every queued retry that
// joins the same promise) pending forever — the reconnect screen's Retry
// button joining that same promise would never settle either. Bound them so
// a hang degrades to the same transient handling as a plugin error.
const NATIVE_TOKEN_READ_TIMEOUT_MS = 4000
const NATIVE_TOKEN_WRITE_TIMEOUT_MS = 5000

function createNativeTokenTimeoutError() {
  const err = new Error('Native refresh token operation timed out')
  err.name = 'NativeTokenTimeoutError'
  return err
}

async function withBoundedWait(promise, timeoutMs) {
  let timer = null
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(createNativeTokenTimeoutError()), timeoutMs)
      }),
    ])
  } finally {
    if (timer) clearTimeout(timer)
  }
}

async function readNativeRefreshTokenBounded() {
  if (!isCapacitorNative()) return null
  if (pendingNativeRefresh) return pendingNativeRefresh
  try {
    if (getLocalStorageSafe()?.getItem(NATIVE_COOKIE_RECOVERY) === '1') return null
  } catch { /* storage blocked */ }
  return withBoundedWait(readNativeRefreshTokenOrThrow(), NATIVE_TOKEN_READ_TIMEOUT_MS)
}
const REFRESH_TRANSIENT_RETRY_DELAY_MS = 800
const SESSION_KEEPALIVE_INTERVAL_MS = 12 * 3600 * 1000

// Single-flight: concurrent 401s share ONE refresh call, otherwise a rotating
// refresh token would race against itself and log the user out.
let refreshInFlight = null
let bootstrapInFlight = null

// Consecutive queue-wait timeouts against the cross-tab refresh lock. A
// holder tab that freezes mid-refresh (JS timers paused, its fetch promise
// never settling) keeps the lock until the tab is discarded, and every
// sibling tab would otherwise fail every refresh forever behind the bounded
// wait below — Retry / auto-retry included. After repeated timeouts one
// caller proceeds unlocked: in-tab single-flight still applies, and the
// server tolerates a same-family replay inside its 60s rotation grace (the
// loser of such a race is issued a fresh token, not logged out), whereas a
// permanently-locked caller can never recover without closing the zombie tab.
let consecutiveLockTimeouts = 0
const LOCK_TIMEOUT_FALLBACK_THRESHOLD = 3

async function withCrossTabRefreshLock(work) {
  if (typeof navigator !== 'undefined' && navigator.locks && typeof navigator.locks.request === 'function') {
    // A frozen tab can hold this lock indefinitely. Bound only the queue
    // wait. Never rotate the shared cookie outside the lock on a timeout —
    // except as the last resort above after repeated stalls.
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 5000)
    let acquired = false
    try {
      return await navigator.locks.request('jdlx_chat_refresh_lock', { signal: controller.signal }, () => {
        acquired = true
        consecutiveLockTimeouts = 0
        clearTimeout(timer)
        return work()
      })
    } catch (err) {
      if (acquired) throw err
      if (controller.signal.aborted) {
        consecutiveLockTimeouts += 1
        if (consecutiveLockTimeouts < LOCK_TIMEOUT_FALLBACK_THRESHOLD) {
          return { token: null, user: null, isExplicitAuthFailure: false }
        }
        consecutiveLockTimeouts = 0
        return work()
      }
      return work()
    } finally {
      clearTimeout(timer)
    }
  }
  return work()
}

async function refreshChatToken(explicitRefreshToken = null, { bootstrap = false } = {}) {
  const superseded = { token: null, user: null, isExplicitAuthFailure: false }
  if (chatRestoreBlocked()) return superseded
  if (refreshInFlight) return refreshInFlight
  const originalToken = memoryAccessToken
  const epoch = sessionEpoch
  const stale = () => epoch !== sessionEpoch || memoryAccessToken !== originalToken || chatRestoreBlocked()

  refreshInFlight = withCrossTabRefreshLock(async () => {
    const isNative = isCapacitorNative()
    let initialNativeRefresh = null
    if (!explicitRefreshToken && isNative) {
      try {
        initialNativeRefresh = await readNativeRefreshTokenBounded()
      } catch {
        // Native token storage is wedged or transiently unreadable (e.g.
        // KeyStore unavailable during wake/lock). Do NOT fall through token-less:
        // the server would answer 400 (no refresh token), which is an
        // explicit auth failure and would falsely sign the user out and wipe
        // the stored token. Report transient so the reconnect scheduler retries.
        return { token: null, user: null, isExplicitAuthFailure: false }
      }
    }
    let refreshToSend = explicitRefreshToken || initialNativeRefresh || null
    let nativeSwappedRetryUsed = false

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (stale()) return superseded
      const controller = new AbortController()
      refreshController = controller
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

        if (stale()) return superseded
        if (classifyRefreshFailureStatus(res.status)) {
          const failure = await res.json().catch(() => null)
          if (stale() || !isRefreshRejection(res.status, failure)) return superseded
          // If a background native receiver (e.g. Android lock-screen reply)
          // rotated the stored refresh token while this request was in flight,
          // adopt the newer token once instead of forcing a false logout.
          if (isNative && !explicitRefreshToken && !nativeSwappedRetryUsed) {
            let latestNative = null
            try {
              latestNative = await readNativeRefreshTokenBounded()
            } catch {
              return superseded
            }
            if (stale()) return superseded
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
          pendingNativeRefresh = null
          // Dispatch once, before callers compare the now-cleared account ID.
          // The app listener also tears down calls, music and realtime channels.
          if (originalToken && typeof window !== 'undefined') {
            window.dispatchEvent(new CustomEvent('jdlx:chat-session-expired'))
          }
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

        if (stale()) return superseded
        await persistNativeRefreshSession(data)
        if (stale()) return superseded
        setMemoryChatToken(data.chat_token, data.user?.id ?? memoryAccountId)
        setChatSessionHint(true)
        scrubLegacyAuthStorage()

        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('jdlx:chat-token-refreshed', { detail: data }))
        }
        return { token: data.chat_token, user: data.user || null, isExplicitAuthFailure: false }
      } catch (networkError) {
        if (stale()) return superseded
        // A timeout can occur after rotation committed. Retry promptly while
        // the server still tolerates an interrupted exchange (including boot).
        if (attempt === 0 && (!bootstrap || controller.signal.aborted) &&
            (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          await new Promise((r) => setTimeout(r, REFRESH_TRANSIENT_RETRY_DELAY_MS))
          continue
        }
        // Offline, airplane mode, WiFi handoff, or connection timeout: DO NOT clear session hint
        console.warn('Chat token refresh unavailable (session preserved)')
        return { token: null, user: null, isExplicitAuthFailure: false }
      } finally {
        if (refreshController === controller) refreshController = null
        clearTimeout(timeoutId)
      }
    }
    return { token: null, user: null, isExplicitAuthFailure: false }
  }).finally(() => {
    if (epoch === sessionEpoch) refreshInFlight = null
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
  if (pendingNativeRefresh && !refreshInFlight) {
    await persistNativeRefreshSession({ refresh_token: pendingNativeRefresh })
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return false
  if (Date.now() - lastTokenSyncAt < SESSION_KEEPALIVE_INTERVAL_MS) return false
  const result = await refreshChatToken()
  return Boolean(result?.token)
}

async function verifyLegacyAccessToken(legacyToken) {
  const epoch = sessionEpoch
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
    if (!user || epoch !== sessionEpoch || chatRestoreBlocked()) return { token: null, user: null, isExplicitAuthFailure: false }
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
 *    a hint exists or the user opened the PWA or a workspace route.
 */
export async function bootstrapChatSession() {
  const cancelled = { token: null, user: null, isExplicitAuthFailure: false }
  if (chatRestoreBlocked()) return cancelled
  if (bootstrapInFlight) return bootstrapInFlight
  const epoch = sessionEpoch

  bootstrapInFlight = (async () => {
    const shouldCheckCookie = hasChatSessionHint()
    let nativeRefresh = null
    if (isCapacitorNative()) {
      try {
        nativeRefresh = await readNativeRefreshTokenBounded()
      } catch {
        // Wedged or transiently unreadable native token storage: preserve the
        // session and let the reconnect scheduler retry, instead of hanging
        // bootstrap or proceeding token-less into a server 400 that would
        // falsely sign the user out. Legacy storage is intentionally not
        // consumed yet, so migration still runs on the next attempt.
        return { ...cancelled, retryNative: true }
      }
    }
    if (epoch !== sessionEpoch || chatRestoreBlocked()) return cancelled
    const { legacyToken, legacyRefresh } = consumeLegacyAuthFromStorage(getLocalStorageSafe())

    if (legacyRefresh) {
      const migrated = await refreshChatToken(legacyRefresh, { bootstrap: false })
      if (epoch !== sessionEpoch || migrated?.token || migrated?.isExplicitAuthFailure) return migrated
      if (legacyToken) {
        return await verifyLegacyAccessToken(legacyToken)
      }
      return migrated
    }

    if (nativeRefresh) {
      // Pass null so refreshChatToken reads KeyStore under the lock and can
      // adopt a newer token if ChatReplyReceiver rotated it mid-flight.
      const refreshed = await refreshChatToken(null, { bootstrap: true })
      if (epoch !== sessionEpoch || refreshed?.token || refreshed?.isExplicitAuthFailure) return refreshed
      if (legacyToken) {
        return await verifyLegacyAccessToken(legacyToken)
      }
      return { ...refreshed, retryNative: true }
    }

    if (shouldCheckCookie) {
      const refreshed = await refreshChatToken(null, { bootstrap: true })
      if (epoch !== sessionEpoch || refreshed?.token || refreshed?.isExplicitAuthFailure) return refreshed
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
    if (epoch === sessionEpoch) bootstrapInFlight = null
  })

  return bootstrapInFlight
}

// Shared by non-fetch transports (e.g. XHR media uploads) so they participate
// in the same single-flight refresh rotation instead of racing apiFetch.
export async function refreshChatAccessToken() {
  return refreshChatToken()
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
  const requestEpoch = sessionEpoch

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
  let cleanupCombinedSignal = null
  if (signals.length === 1) {
    combinedSignal = signals[0]
  } else if (signals.length > 1) {
    if (typeof AbortSignal.any === 'function') {
      combinedSignal = AbortSignal.any(signals)
    } else {
      const merged = new AbortController()
      const forwardAbort = (src) => {
        if (!merged.signal.aborted) {
          try { merged.abort(src.reason) } catch { merged.abort() }
        }
      }
      const listeners = signals.map((src) => {
        const handler = () => forwardAbort(src)
        if (src.aborted) forwardAbort(src)
        else src.addEventListener('abort', handler, { once: true })
        return [src, handler]
      })
      combinedSignal = merged.signal
      cleanupCombinedSignal = () => {
        for (const [src, handler] of listeners) {
          try { src.removeEventListener('abort', handler) } catch {}
        }
      }
    }
  }

  const extraHeaders =
    fetchOptions.headers instanceof Headers
      ? Object.fromEntries(fetchOptions.headers.entries())
      : (fetchOptions.headers ? { ...fetchOptions.headers } : undefined)
  const hasAuthHeader = Boolean(
    extraHeaders && Object.keys(extraHeaders).some((k) => k.toLowerCase() === 'authorization')
  )
  const stripAuthHeaders = (headers) => {
    if (!headers) return {}
    const out = {}
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() !== 'authorization') out[k] = v
    }
    return out
  }

  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData
  const isAuthCookieCall = isCookieAuthEndpoint(endpoint)
  const defaultHeaders = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(isAuthCookieCall && shouldSendCookieOnlyAuthHeader({ isNative: isCapacitorNative() })
      ? { 'X-Requested-With': AUTH_COOKIE_REQUEST_HEADER }
      : {}),
    ...(chatToken && !hasAuthHeader ? { 'Authorization': `Bearer ${chatToken}` } : {}),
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
      if (requestEpoch !== sessionEpoch || requestAccountId !== memoryAccountId) return response
      // 1. Concurrency shortcut: check if another concurrent request already refreshed the token in memory
      const currentMemToken = getMemoryChatToken()
      if (currentMemToken && currentMemToken !== chatToken) {
        return apiFetch(endpoint, {
          ...options,
          _chatRetried: true,
          headers: { ...stripAuthHeaders(extraHeaders), Authorization: `Bearer ${currentMemToken}` },
        })
      }

      // 2. Perform safe single-flight cookie token refresh
      const refreshResult = await refreshChatToken()
      if (requestEpoch !== sessionEpoch || requestAccountId !== memoryAccountId) return response
      if (refreshResult?.token) {
        return apiFetch(endpoint, {
          ...options,
          _chatRetried: true,
          headers: { ...stripAuthHeaders(extraHeaders), Authorization: `Bearer ${refreshResult.token}` },
        })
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
    if (cleanupCombinedSignal) cleanupCombinedSignal()
  }
}
