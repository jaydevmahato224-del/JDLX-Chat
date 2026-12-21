/**
 * Which maps can open a shared location on THIS device, and opening it.
 *
 * Android APK: the native bridge lists installed geo: handlers (Google
 * Maps, OsmAnd, HERE, ...) and opens the exact package the user picked —
 * falling back to web maps when no handler exists or a launch fails.
 * Web/PWA: universal-link web maps (Google/Apple/OSM); on phones these
 * hand off to the installed app themselves. Detection runs once and is
 * cached for the session; every failure path ends at a working web URL.
 */
import { Capacitor, registerPlugin } from '@capacitor/core'
import { isCapacitorNative } from '../config'
import {
  buildAppleMapsDirectionsUrl,
  buildAppleMapsUrl,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsUrl,
  buildOsmDirectionsUrl,
  buildOsmMapsUrl,
  normalizeDetectedMapApps,
} from './locationHelpers'
import { isIOSDevice, openSafeExternalUrl } from './platformCapabilities'

let callBridge = null
function getCallBridge() {
  if (!callBridge) {
    try {
      callBridge = registerPlugin('CallBridge')
    } catch {
      callBridge = null
    }
  }
  return callBridge
}

export const WEB_MAP_APPS = [
  { id: 'google-web', type: 'google', label: 'Google Maps' },
  { id: 'apple-web', type: 'apple', label: 'Apple Maps' },
  { id: 'osm-web', type: 'osm', label: 'OpenStreetMap' },
]

/**
 * Pure presentation metadata for a chooser entry so rows stay distinct,
 * truthful across platforms, and never repeat the same generic subtitle.
 */
export function getMapAppDisplayMeta(entry, {
  hasNativeGoogle = false,
  ios = isIOSDevice(),
  native = isCapacitorNative(),
} = {}) {
  if (!entry) {
    return { title: 'Maps', subtitle: 'Opens in browser', badgeKey: 'generic' }
  }
  if (entry.type === 'android-package') {
    const isGoogle = entry.packageName === 'com.google.android.apps.maps'
    return {
      title: entry.label || entry.packageName || 'Maps',
      subtitle: 'Installed on this device',
      badgeKey: isGoogle ? 'google' : 'native',
    }
  }
  if (entry.type === 'google') {
    if (hasNativeGoogle) {
      return {
        title: 'Google Maps (Web)',
        subtitle: 'Opens in browser',
        badgeKey: 'google',
      }
    }
    return {
      title: entry.label || 'Google Maps',
      subtitle: native ? 'Opens in browser' : (ios ? 'App or browser · Navigation' : 'App or browser · Directions'),
      badgeKey: 'google',
    }
  }
  if (entry.type === 'apple') {
    return {
      title: entry.label || 'Apple Maps',
      subtitle: ios ? 'Maps app or web' : 'Opens in browser',
      badgeKey: 'apple',
    }
  }
  if (entry.type === 'osm') {
    return {
      title: entry.label || 'OpenStreetMap',
      subtitle: 'Open-source map · Browser',
      badgeKey: 'osm',
    }
  }
  return {
    title: entry.label || 'Maps',
    subtitle: 'Opens in browser',
    badgeKey: 'generic',
  }
}

async function detectMapApps() {
  if (isCapacitorNative() && Capacitor.getPlatform() === 'android') {
    try {
      const bridge = getCallBridge()
      const res = await bridge?.listMapApps?.()
      const detected = normalizeDetectedMapApps(res?.apps)
      if (detected.length) {
        // Keep a browser option one tap away even when native apps exist,
        // mirroring the platform chooser's own web fallback.
        return [...detected, WEB_MAP_APPS[0]]
      }
    } catch {
      /* fall through to web defaults */
    }
  }
  return WEB_MAP_APPS
}

let cachedAppsPromise = null

/** True when platform map detection needs an async native bridge call. */
export function needsNativeMapAppDetection() {
  return isCapacitorNative() && Capacitor.getPlatform() === 'android'
}

/** Picker entries for this device. Cached after the first detection.
 * A rejected detection is cleared so the next call re-tries instead of
 * caching a permanent failure. */
export function listAvailableMapApps() {
  if (!needsNativeMapAppDetection()) {
    return Promise.resolve(WEB_MAP_APPS)
  }
  if (!cachedAppsPromise) {
    cachedAppsPromise = detectMapApps().catch((err) => {
      cachedAppsPromise = null
      throw err
    })
  }
  return cachedAppsPromise
}

/**
 * Resolve the web URL for a provider entry (view or turn-by-turn directions).
 */
export function getMapAppWebUrl(entry, { lat, lng, mode = 'view' } = {}) {
  const type = typeof entry === 'string' ? entry : entry?.type
  if (mode === 'directions') {
    if (type === 'apple') return buildAppleMapsDirectionsUrl(lat, lng)
    if (type === 'osm') return buildOsmDirectionsUrl(lat, lng)
    return buildGoogleMapsDirectionsUrl(lat, lng)
  }
  if (type === 'apple') return buildAppleMapsUrl(lat, lng)
  if (type === 'osm') return buildOsmMapsUrl(lat, lng)
  return buildGoogleMapsUrl(lat, lng)
}

/**
 * Open turn-by-turn directions synchronously on web (preserving the iOS
 * Safari user gesture) and via Custom Tab on native APK.
 */
export function openMapDirections({ lat, lng, preferApple = isIOSDevice() && !isCapacitorNative() } = {}) {
  const url = preferApple
    ? buildAppleMapsDirectionsUrl(lat, lng)
    : buildGoogleMapsDirectionsUrl(lat, lng)
  return openSafeExternalUrl(url)
}

/**
 * Open a location in the picked app. Returns true when something was
 * launched (native intent or browser tab), false only when even the web
 * fallback could not open — callers can then surface their own message.
 */
export async function openMapAppEntry(entry, { lat, lng, label = '', mode = 'view' } = {}) {
  if (!entry) return false
  if (entry.type === 'android-package' && mode !== 'directions') {
    try {
      const bridge = getCallBridge()
      await bridge.openMapApp({
        packageName: entry.packageName,
        lat: Number(lat),
        lng: Number(lng),
        label: String(label || ''),
      })
      return true
    } catch {
      /* fall through to web maps below */
    }
  }
  const url = getMapAppWebUrl(entry, { lat, lng, mode })
  return openSafeExternalUrl(url)
}
