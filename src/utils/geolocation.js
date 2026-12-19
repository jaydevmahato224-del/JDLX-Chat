/**
 * One-shot position fixes for location shares.
 *
 * Native (APK): @capacitor/geolocation, which owns the Android runtime
 * permission prompt and high-accuracy fixes. Web/PWA: the same plugin's web
 * implementation (navigator.geolocation). Every failure is normalized to a
 * small typed error ({ code: 'denied'|'unavailable'|'timeout' }) so callers
 * can show one clear message and never crash the composer/chat flow.
 */
import { isCapacitorNative } from '../config'
import { normalizeLocationPermissionState } from './locationHelpers'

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
    ? 'Location permission is off for JDLX Chat. Open Settings → Apps → JDLX Chat → Permissions → Location → Allow, then try again.'
    : 'Location is blocked for this site. Click the padlock (site settings) icon in your browser address bar, set Location to Allow, reload the page, then try again.')
}

async function getPermissionState() {
  if (isCapacitorNative()) {
    try {
      const plugin = await loadGeolocationPlugin()
      return normalizeLocationPermissionState(await plugin.checkPermissions())
    } catch {
      return 'prompt'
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
  return 'prompt'
}

/**
 * Resolve to true when a fix can be requested, or throw the denied error
 * (with settings guidance) when permission is blocked. Native: show the
 * system dialog when askable, including one re-ask after a soft denial.
 * Web: a 'prompt' state is left for getCurrentPosition to prompt with,
 * while 'denied' is permanent until site settings change.
 */
export async function ensureLocationPermission() {
  const state = await getPermissionState()
  if (state === 'granted') return true
  if (state === 'denied' && !isCapacitorNative()) throw deniedError()
  if (isCapacitorNative()) {
    try {
      const plugin = await loadGeolocationPlugin()
      await plugin.requestPermissions({ permissions: ['coarse', 'fine'] })
    } catch {
      /* re-checked below */
    }
    if (normalizeLocationPermissionState(await getPermissionState().catch(() => null)) === 'granted') {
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

/**
 * One position fix. Throws a typed Error (err.code) on failure; resolves
 * { lat, lng, accuracy, timestamp } on success.
 */
export async function getCurrentLocation({ timeoutMs = 15000 } = {}) {
  // Blocked permission (permanently denied) fails here with settings
  // guidance instead of a prompt-less generic error from the platform.
  await ensureLocationPermission()
  if (isCapacitorNative()) {
    let plugin
    try {
      plugin = await loadGeolocationPlugin()
    } catch {
      plugin = null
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
        if (e?.code === 'denied' || e?.code === 'unavailable' || e?.code === 'timeout') throw e
        const message = String(e?.message || '').toLowerCase()
        if (message.includes('permission') || message.includes('denied') || message.includes('not granted')) {
          throw deniedError()
        }
        if (message.includes('timeout') || message.includes('timed out')) {
          throw locationError('timeout', LOCATION_ERROR_MESSAGES.timeout)
        }
        throw locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable)
      }
    }
    // Plugin missing (should not happen): fall through to the WebView API.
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
      (error) => {
        if (error?.code === 1) reject(deniedError())
        else if (error?.code === 3) reject(locationError('timeout', LOCATION_ERROR_MESSAGES.timeout))
        else reject(locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable))
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    )
  })
}
