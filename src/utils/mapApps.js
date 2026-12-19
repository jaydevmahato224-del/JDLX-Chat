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
  buildAppleMapsUrl,
  buildGoogleMapsUrl,
  buildOsmMapsUrl,
  normalizeDetectedMapApps,
} from './locationHelpers'
import { openSafeExternalUrl } from './platformCapabilities'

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

const WEB_MAP_APPS = [
  { id: 'google-web', type: 'google', label: 'Google Maps' },
  { id: 'apple-web', type: 'apple', label: 'Apple Maps' },
  { id: 'osm-web', type: 'osm', label: 'OpenStreetMap' },
]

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

/** Picker entries for this device. Cached after the first detection.
 * A rejected detection is cleared so the next call re-tries instead of
 * caching a permanent failure. */
export function listAvailableMapApps() {
  if (!cachedAppsPromise) {
    cachedAppsPromise = detectMapApps().catch((err) => {
      cachedAppsPromise = null
      throw err
    })
  }
  return cachedAppsPromise
}

/**
 * Open a location in the picked app. Returns true when something was
 * launched (native intent or browser tab), false only when even the web
 * fallback could not open — callers can then surface their own message.
 */
export async function openMapAppEntry(entry, { lat, lng, label = '' } = {}) {
  if (!entry) return false
  if (entry.type === 'android-package') {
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
  const url = entry.type === 'apple'
    ? buildAppleMapsUrl(lat, lng)
    : entry.type === 'osm'
      ? buildOsmMapsUrl(lat, lng)
      : buildGoogleMapsUrl(lat, lng)
  return openSafeExternalUrl(url)
}
