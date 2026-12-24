/**
 * Position fixes for location shares, tuned for accuracy.
 *
 * A single cold fix is often the worst one (cell/Wi-Fi estimate before GPS
 * lock), so fetching streams fixes with watchPosition and keeps the most
 * accurate one seen — resolving early once a fix is good enough, bounding
 * the wait after the first fix, and falling back to a classic one-shot
 * request when watching is unavailable. Permission handling lives here
 * too: a permanently denied permission never re-shows its prompt, so the
 * denied error carries the exact settings path instead of "try again".
 *
 * Native (APK): @capacitor/geolocation owns the runtime permission prompt.
 * Web/PWA: navigator.geolocation (same watch/one-shot semantics).
 * Every failure is a small typed Error ({ code }) so callers can show one
 * clear message and never crash the composer/chat flow.
 */
import { isCapacitorNative } from '../config'
import { waitForStartupPermissions } from './appPermissions'
import { withBlurShieldPaused } from './screenProtection'
import { fixAccuracyValue, isMoreAccurateFix, normalizeLocationPermissionState } from './locationHelpers'

let cachedPlugin = null

async function loadGeolocationPlugin() {
  if (cachedPlugin) return cachedPlugin
  const mod = await import('@capacitor/geolocation')
  cachedPlugin = mod.Geolocation
  return cachedPlugin
}

function normalizePosition(position) {
  const coords = position?.coords || {}
  const lat = Number(coords.latitude)
  const lng = Number(coords.longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null
  const accuracy = Number(coords.accuracy)
  return {
    lat,
    lng,
    accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : null,
    timestamp: Number(position?.timestamp) || Date.now(),
  }
}

function locationError(code, message) {
  const err = new Error(message)
  err.code = code
  return err
}

function cancelledError() {
  return locationError('cancelled', 'Location request cancelled.')
}

export const LOCATION_ERROR_MESSAGES = {
  denied: 'Location permission denied.',
  unavailable: 'Location is unavailable right now. Check that device location/GPS is turned on.',
  timeout: 'Could not get your location in time. Move near a window or open area and try again.',
  unsupported: 'Location sharing is not supported on this device/browser.',
}

/**
 * The denied error carries the exact settings path, because a permanently
 * denied permission never re-shows its prompt — "try again" alone leaves
 * the user stuck with no visible switch to flip.
 */
function deniedError() {
  return locationError('denied', isCapacitorNative()
    ? 'Location access is off. Tap Allow to retry. If no prompt appears, enable Location in Android settings.'
    : 'Location access is off. Tap Allow to retry. If no prompt appears, enable Location in your browser’s site settings or device settings.')
}

async function getPermissionState() {
  if (isCapacitorNative()) {
    try {
      const plugin = await loadGeolocationPlugin()
      return normalizeLocationPermissionState(await plugin.checkPermissions())
    } catch (err) {
      throw mapNativeError(err)
    }
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const status = await navigator.permissions.query({ name: 'geolocation' })
      return normalizeLocationPermissionState(status)
    }
  } catch {
    /* older browsers: fall through to the getCurrentPosition prompt */
  }
  return 'unknown'
}

/**
 * Resolve to true when a fix can be requested, or throw the denied error
 * (with settings guidance) when permission is blocked. Native: show the
 * system dialog when askable, including one re-ask after a soft denial.
 * Web: a 'prompt' state is left for getCurrentPosition to prompt with,
 * while 'denied' is permanent until site settings change.
 */
export async function ensureLocationPermission({ requestPermission = true } = {}) {
  if (isCapacitorNative() && requestPermission) await waitForStartupPermissions()
  const state = await getPermissionState()
  if (state === 'granted') return true
  // A live share's timer must not launch a new permission request after
  // revocation. Older browsers without a query API still need the GPS call.
  if (!requestPermission && state !== 'unknown') throw deniedError()
  if (state === 'denied' && !isCapacitorNative()) throw deniedError()
  if (isCapacitorNative()) {
    try {
      const plugin = await loadGeolocationPlugin()
      await withBlurShieldPaused(() => plugin.requestPermissions({ permissions: ['location', 'coarseLocation'] }))
    } catch (err) {
      throw mapNativeError(err)
    }
    if (await getPermissionState() === 'granted') {
      return true
    }
    throw deniedError()
  }
  // Web 'prompt': getCurrentPosition itself shows the browser prompt.
  return true
}

/** Boolean companion kept for callers that probe before fetching. */
export async function requestLocationPermission() {
  try {
    return await ensureLocationPermission()
  } catch {
    return false
  }
}

function mapNativeError(e) {
  if (e?.code === 'denied' || e?.code === 'unavailable' || e?.code === 'timeout') return e
  if (e?.code === 'OS-PLUG-GLOC-0003') return deniedError()
  if (['OS-PLUG-GLOC-0007', 'OS-PLUG-GLOC-0009'].includes(e?.code)) {
    return locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable)
  }
  const message = String(e?.message || '').toLowerCase()
  if (message.includes('permission') || message.includes('denied') || message.includes('not granted')) {
    return deniedError()
  }
  if (message.includes('timeout') || message.includes('timed out')) {
    return locationError('timeout', LOCATION_ERROR_MESSAGES.timeout)
  }
  return locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable)
}

function mapWebError(error) {
  if (error?.code === 1) return deniedError()
  if (error?.code === 3) return locationError('timeout', LOCATION_ERROR_MESSAGES.timeout)
  return locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable)
}

/**
 * Stream fixes until one is accurate enough, the refine window after the
 * first fix elapses, or the overall deadline hits — whichever comes first.
 * Resolves the most accurate fix seen; rejects with the last typed error
 * when no fix ever arrived (denied settles immediately).
 */
function collectBestFix({ subscribe, timeoutMs, refineWindowMs, targetAccuracyM, signal, onProgress }) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancelledError())
      return
    }
    let best = null
    let lastError = null
    let settled = false
    let reportedRefining = false
    let unsubscribe = null
    let unsubscribePromise = null
    let deadlineTimer = null
    let refineTimer = null

    const onAbort = () => {
      if (settled) return
      settled = true
      cleanup()
      reject(cancelledError())
    }
    const cleanup = () => {
      if (deadlineTimer) clearTimeout(deadlineTimer)
      if (refineTimer) clearTimeout(refineTimer)
      signal?.removeEventListener?.('abort', onAbort)
      if (unsubscribe) {
        try { unsubscribe() } catch { /* ignore */ }
        unsubscribe = null
      } else if (unsubscribePromise) {
        unsubscribePromise.then((u) => { try { u?.() } catch { /* ignore */ } }).catch(() => {})
      }
    }
    const finish = () => {
      if (settled) return
      settled = true
      cleanup()
      if (best) resolve(best)
      else reject(lastError || locationError('timeout', LOCATION_ERROR_MESSAGES.timeout))
    }
    const onFix = (fix) => {
      if (settled || !fix) return
      if (isMoreAccurateFix(fix, best)) best = fix
      if (best && fixAccuracyValue(best) <= targetAccuracyM) {
        finish()
        return
      }
      if (!reportedRefining) {
        reportedRefining = true
        onProgress?.('refining')
      }
      if (!refineTimer) refineTimer = setTimeout(finish, refineWindowMs)
    }
    const onError = (err) => {
      if (settled) return
      lastError = err
      // Permission revoked mid-watch is terminal; transient errors just
      // keep collecting until the refine/deadline timers settle.
      if (err?.code === 'denied') {
        best = null
        finish()
      }
    }

    signal?.addEventListener?.('abort', onAbort, { once: true })
    deadlineTimer = setTimeout(finish, timeoutMs)
    unsubscribePromise = Promise.resolve()
      .then(() => subscribe(onFix, onError))
      .then((u) => {
        unsubscribe = u
        if (settled) {
          try { u?.() } catch { /* ignore */ }
        }
      })
      .catch((err) => {
        lastError = lastError || err
        finish()
      })
  })
}

async function subscribeWatch(onFix, onError, timeoutMs) {
  if (isCapacitorNative()) {
    const plugin = await loadGeolocationPlugin()
    const watchId = await plugin.watchPosition(
      { enableHighAccuracy: true, timeout: timeoutMs },
      (position, err) => {
        if (err) {
          onError(mapNativeError(err))
          return
        }
        const normalized = normalizePosition(position)
        if (normalized) onFix(normalized)
      },
    )
    return () => {
      plugin.clearWatch({ id: watchId }).catch(() => {})
    }
  }
  if (typeof navigator === 'undefined' || !navigator.geolocation?.watchPosition) {
    throw locationError('unsupported', LOCATION_ERROR_MESSAGES.unsupported)
  }
  const watchId = navigator.geolocation.watchPosition(
    (position) => {
      const normalized = normalizePosition(position)
      if (normalized) onFix(normalized)
    },
    (error) => onError(mapWebError(error)),
    { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
  )
  return () => navigator.geolocation.clearWatch(watchId)
}

/** Classic single fix — the fallback when streaming cannot even start. */
async function getOneShotLocation({ timeoutMs, signal }) {
  if (signal?.aborted) throw cancelledError()
  const runRequest = async () => {
    if (isCapacitorNative()) {
      let plugin = null
      try {
        plugin = await loadGeolocationPlugin()
      } catch {
        /* fall through to the WebView API */
      }
      if (plugin) {
        try {
          const position = await plugin.getCurrentPosition({
            enableHighAccuracy: true,
            timeout: timeoutMs,
            maximumAge: 0,
          })
          const normalized = normalizePosition(position)
          if (normalized) return normalized
          throw locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable)
        } catch (e) {
          throw mapNativeError(e)
        }
      }
    }

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      throw locationError('unsupported', LOCATION_ERROR_MESSAGES.unsupported)
    }
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (position) => {
          const normalized = normalizePosition(position)
          if (normalized) resolve(normalized)
          else reject(locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable))
        },
        (error) => reject(mapWebError(error)),
        { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
      )
    })
  }
  if (!signal) return runRequest()
  return new Promise((resolve, reject) => {
    let done = false
    const onAbort = () => {
      if (done) return
      done = true
      reject(cancelledError())
    }
    signal.addEventListener?.('abort', onAbort, { once: true })
    runRequest()
      .then((res) => {
        if (done) return
        done = true
        signal.removeEventListener?.('abort', onAbort)
        resolve(res)
      })
      .catch((err) => {
        if (done) return
        done = true
        signal.removeEventListener?.('abort', onAbort)
        reject(err)
      })
  })
}

/**
 * The most accurate fix obtainable in a short window: streams fixes and
 * keeps the best (smallest accuracy radius), resolving early once a fix
 * is good enough. Throws a typed Error on failure; resolves
 * { lat, lng, accuracy, timestamp } on success.
 */
export async function getCurrentLocation({
  timeoutMs = 15000,
  refineWindowMs = 9000,
  targetAccuracyM = 25,
  signal,
  onProgress,
  requestPermission = true,
} = {}) {
  if (signal?.aborted) throw cancelledError()
  // Blocked permission (permanently denied) fails here with settings
  // guidance instead of a prompt-less generic error from the platform.
  onProgress?.('permission')
  await ensureLocationPermission({ requestPermission })
  if (signal?.aborted) throw cancelledError()
  onProgress?.('locating')
  try {
    return await collectBestFix({
      subscribe: (onFix, onError) => subscribeWatch(onFix, onError, timeoutMs),
      timeoutMs,
      refineWindowMs,
      targetAccuracyM,
      signal,
      onProgress,
    })
  } catch (e) {
    // Watching failed outright (no fix at all): a one-shot retry with a
    // bounded budget is still better than failing the share. Denied and
    // cancelled are terminal — never keep probing after refusal/cancel.
    if (e?.code === 'denied' || e?.code === 'cancelled') throw e
    return getOneShotLocation({ timeoutMs: Math.min(timeoutMs, 8000), signal })
  }
}
