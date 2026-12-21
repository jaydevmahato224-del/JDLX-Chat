/**
 * Real media availability classification & lightweight server probe.
 *
 * Separates genuine missing media (not saved locally and 404/410 on every
 * server candidate) from offline, expired access links (401/403), decryption
 * failures, locked keys, and transient network/server errors — so the viewer
 * tells the user the real reason and offers the right next action.
 */

const MISSING_STATUSES = new Set([404, 410])
const AUTH_STATUSES = new Set([401, 403])

/**
 * Create a typed error carrying HTTP status metadata without leaking URLs or IDs.
 */
export function createMediaError(code, message, { status = null, statuses = [] } = {}) {
  const err = new Error(message || 'Could not load image')
  err.code = code || 'network'
  if (Number.isFinite(status)) err.status = status
  if (Array.isArray(statuses) && statuses.length > 0) err.statuses = statuses.filter(Number.isFinite)
  return err
}

/**
 * Collapse an array of per-candidate HTTP status outcomes into a single error code.
 * Only classifies as `not_found` when EVERY candidate explicitly reported 404/410
 * (never when one failed with 5xx, timeout, or network error).
 */
export function classifyCandidateStatuses(statuses = [], { isOnline = true, hadNetworkError = false, hadTimeout = false, hadInvalidPayload = false } = {}) {
  const valid = (Array.isArray(statuses) ? statuses : []).filter((s) => Number.isFinite(s) && s > 0)
  if (!isOnline) return 'offline'
  if (valid.length > 0 && valid.every((s) => MISSING_STATUSES.has(s)) && !hadNetworkError && !hadTimeout) {
    return 'not_found'
  }
  if (valid.length > 0 && valid.every((s) => AUTH_STATUSES.has(s)) && !hadNetworkError && !hadTimeout) {
    return 'forbidden'
  }
  if (valid.some((s) => s >= 500)) return 'server_error'
  if (hadInvalidPayload && !hadNetworkError && !hadTimeout && valid.length === 0) return 'invalid_payload'
  if (hadTimeout && !hadNetworkError) return 'timeout'
  if (!hadNetworkError && !hadTimeout && valid.some((s) => MISSING_STATUSES.has(s)) && valid.every((s) => MISSING_STATUSES.has(s) || AUTH_STATUSES.has(s))) {
    return 'forbidden'
  }
  if (hadInvalidPayload && valid.every((s) => MISSING_STATUSES.has(s) || (s >= 200 && s < 300))) {
    return 'not_found'
  }
  return 'network'
}

/**
 * Map a failure code + message ownership into honest user-facing copy and actions.
 */
export function describeMediaFailure({
  code = '',
  isOwn = false,
  senderName = '',
  isAvatar = false,
  isOnline = true,
} = {}) {
  if (isAvatar) {
    return {
      kind: 'avatar',
      title: 'Profile photo unavailable',
      message: 'This photo cannot be displayed right now.',
      canRetry: false,
      canRequestResend: false,
      retryLabel: 'Try again',
      detail: '',
    }
  }

  const effectiveCode = !isOnline && (!code || code === 'network' || code === 'timeout')
    ? 'offline'
    : (code || 'network')

  const cleanSender = String(senderName || '').trim()
  const askSender = cleanSender || 'the sender'

  switch (effectiveCode) {
    case 'locked':
      return {
        kind: 'locked',
        title: 'Encryption key required',
        message: 'Unlock your encryption key to view this photo on your device.',
        canRetry: false,
        canRequestResend: false,
        retryLabel: '',
        detail: '',
      }
    case 'offline':
      return {
        kind: 'offline',
        title: "You're offline",
        message: 'Connect to the internet to check and load this photo.',
        canRetry: true,
        canRequestResend: false,
        retryLabel: 'Try again',
        detail: '',
      }
    case 'not_found':
    case 'unavailable_on_device':
    case 'invalid_payload':
      return {
        kind: 'unavailable_on_device',
        title: 'Image unavailable on this device',
        message: isOwn
          ? 'This photo is no longer available on this device or the server. Send it again to share it.'
          : `This photo isn't on your device or the server anymore. Ask ${askSender} to resend this media.`,
        canRetry: true,
        canRequestResend: !isOwn,
        retryLabel: 'Check again',
        detail: 'Checked device storage & server',
      }
    case 'decrypt_failed':
      return {
        kind: 'decrypt_failed',
        title: "Couldn't decrypt image",
        message: isOwn
          ? "This photo couldn't be verified on this device. Send it again if needed."
          : `This photo couldn't be verified on your device. Ask ${askSender} to resend this media.`,
        canRetry: true,
        canRequestResend: !isOwn,
        retryLabel: 'Try again',
        detail: '',
      }
    case 'forbidden':
      return {
        kind: 'forbidden',
        title: 'Photo link expired',
        message: 'Access to this photo expired. Refresh to try loading it again.',
        canRetry: true,
        canRequestResend: false,
        retryLabel: 'Try again',
        detail: '',
      }
    case 'timeout':
      return {
        kind: 'timeout',
        title: 'Image took too long to load',
        message: 'Your connection seems slow. Try loading this photo again.',
        canRetry: true,
        canRequestResend: false,
        retryLabel: 'Try again',
        detail: '',
      }
    case 'server_error':
      return {
        kind: 'server_error',
        title: "Couldn't reach media server",
        message: 'The server had trouble serving this photo. Please try again in a moment.',
        canRetry: true,
        canRequestResend: false,
        retryLabel: 'Try again',
        detail: '',
      }
    default:
      return {
        kind: 'network',
        title: 'Could not load image',
        message: 'Check your connection and try loading again.',
        canRetry: true,
        canRequestResend: false,
        retryLabel: 'Try again',
        detail: '',
      }
  }
}

/**
 * Lightweight probe for plaintext image URLs when `<img>` `onError` fires
 * (browser image error events never expose HTTP status codes).
 * Uses HEAD first and falls back to Range GET if HEAD is disallowed (405/501).
 */
export async function probeMediaUrlAvailability(
  candidates,
  {
    fetchImpl = typeof fetch === 'function' ? fetch : null,
    isOnline = typeof navigator === 'undefined' ? true : navigator.onLine !== false,
    timeoutMs = 8000,
  } = {},
) {
  if (!isOnline) return { code: 'offline', statuses: [] }
  const remoteCandidates = (Array.isArray(candidates) ? candidates : [])
    .filter((u) => typeof u === 'string' && /^https?:\/\//i.test(u.trim()))
  if (remoteCandidates.length === 0) {
    return { code: 'not_found', statuses: [] }
  }
  if (!fetchImpl) return { code: 'network', statuses: [] }

  const statuses = []
  let hadNetworkError = false
  let hadTimeout = false
  let hadInvalidPayload = false

  for (const url of remoteCandidates) {
    const runProbe = async (method, headers) => {
      const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
      const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
      try {
        const res = await fetchImpl(url, {
          method,
          mode: 'cors',
          credentials: 'omit',
          referrerPolicy: 'no-referrer',
          ...(headers ? { headers } : {}),
          ...(controller ? { signal: controller.signal } : {}),
        })
        if (method === 'GET') {
          try { await res.body?.cancel?.() } catch { /* ignore */ }
        }
        return res
      } finally {
        if (timer) clearTimeout(timer)
      }
    }

    try {
      let res = await runProbe('HEAD')
      if (res.status === 405 || res.status === 501) {
        res = await runProbe('GET', { Range: 'bytes=0-0' })
      }
      statuses.push(res.status)
      if (res.ok || res.status === 206) {
        const contentType = String(res.headers?.get?.('content-type') || '').toLowerCase()
        if (contentType.startsWith('text/html')) {
          hadInvalidPayload = true
          continue
        }
        // Server actually returned the file — treat img error as transient/decode issue.
        return { code: 'network', statuses, reachable: true }
      }
    } catch (err) {
      if (err?.name === 'AbortError') hadTimeout = true
      else hadNetworkError = true
    }
  }

  return {
    code: classifyCandidateStatuses(statuses, {
      isOnline,
      hadNetworkError,
      hadTimeout,
      hadInvalidPayload,
    }),
    statuses,
    reachable: false,
  }
}
