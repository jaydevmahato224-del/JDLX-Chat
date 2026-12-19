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
  denied: 'Location permission denied. Allow location access for JDLX Chat, then try again.',
  unavailable: 'Location is unavailable right now. Check that device location/GPS is turned on.',
  timeout: 'Could not get your location in time. Move near a window or open area and try again.',
  unsupported: 'Location sharing is not supported on this device/browser.',
}

/** Ask for the runtime permission up front (native only; web prompts on use). */
export async function requestLocationPermission() {
  if (!isCapacitorNative()) return true
  try {
    const plugin = await loadGeolocationPlugin()
    const result = await plugin.requestPermissions({ permissions: ['coarse', 'fine'] })
    const state = result?.fine || result?.coarse
    return state === 'granted'
  } catch {
    return false
  }
}

/**
 * One position fix. Throws a typed Error (err.code) on failure; resolves
 * { lat, lng, accuracy, timestamp } on success.
 */
export async function getCurrentLocation({ timeoutMs = 15000 } = {}) {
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
          throw locationError('denied', LOCATION_ERROR_MESSAGES.denied)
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
        if (error?.code === 1) reject(locationError('denied', LOCATION_ERROR_MESSAGES.denied))
        else if (error?.code === 3) reject(locationError('timeout', LOCATION_ERROR_MESSAGES.timeout))
        else reject(locationError('unavailable', LOCATION_ERROR_MESSAGES.unavailable))
      },
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 0 },
    )
  })
}
