/**
 * Location-message payloads + slippy-map tile math.
 *
 * A location (or live-location anchor) message carries its payload as a
 * JSON string in the normal E2EE text pipeline (message_type 'location' /
 * 'live_location'), so sending, decryption, caching and deletion all reuse
 * the existing message machinery untouched. Everything here is pure and
 * fail-safe: parsers return null on anything malformed so a bad payload
 * degrades to the ordinary text rendering instead of breaking the bubble.
 */

export const LOCATION_MESSAGE_TYPES = new Set(['location', 'live_location'])

export const LIVE_LOCATION_DURATIONS_MIN = [
  { minutes: 15, label: '15 minutes' },
  { minutes: 60, label: '1 hour' },
  { minutes: 480, label: '8 hours' },
]

const MAX_LAT = 85.05112878 // Web-Mercator projection limit for OSM tiles.

function roundCoord(value) {
  return Math.round(Number(value) * 1e6) / 1e6
}

function validLatLng(lat, lng) {
  return Number.isFinite(lat) && Number.isFinite(lng)
    && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
}

function cleanAccuracy(value) {
  // Number(null) is 0 — a missing accuracy must stay missing, never
  // silently become a perfect 0 m radius.
  if (value == null || value === '') return null
  const accuracy = Number(value)
  return Number.isFinite(accuracy) && accuracy >= 0 && accuracy <= 100000
    ? Math.round(accuracy)
    : null
}

/** JSON text for a one-time location message, or null when coords invalid. */
export function buildLocationPayload({ lat, lng, accuracy } = {}) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return null
  return JSON.stringify({
    v: 1,
    lat: roundCoord(latitude),
    lng: roundCoord(longitude),
    acc: cleanAccuracy(accuracy),
    ts: Date.now(),
  })
}

/** JSON text for a live-location anchor message, or null when invalid. */
export function buildLiveLocationPayload({
  sessionId, lat, lng, accuracy, durationMin, expiresAt,
} = {}) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return null
  if (typeof sessionId !== 'string' || !sessionId.trim()) return null
  if (!LIVE_LOCATION_DURATIONS_MIN.some((d) => d.minutes === Number(durationMin))) return null
  const expiry = Number(expiresAt)
  return JSON.stringify({
    v: 1,
    sid: sessionId.trim(),
    lat: roundCoord(latitude),
    lng: roundCoord(longitude),
    acc: cleanAccuracy(accuracy),
    dur: Number(durationMin),
    exp: Number.isFinite(expiry) && expiry > 0 ? Math.round(expiry) : Date.now() + Number(durationMin) * 60000,
    ts: Date.now(),
  })
}

function parsePayloadObject(text) {
  if (typeof text !== 'string' || !text.trim().startsWith('{')) return null
  try {
    const parsed = JSON.parse(text)
    return parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    return null
  }
}

function normalizeCoords(parsed) {
  const lat = Number(parsed.lat)
  const lng = Number(parsed.lng)
  if (!validLatLng(lat, lng)) return null
  return { lat, lng, accuracy: cleanAccuracy(parsed.acc) }
}

/** Parsed one-time location payload, or null. Never throws. */
export function parseLocationPayload(text) {
  const parsed = parsePayloadObject(text)
  if (!parsed) return null
  const coords = normalizeCoords(parsed)
  if (!coords) return null
  return { ...coords, ts: Number(parsed.ts) || null }
}

/** Parsed live-location anchor payload, or null. Never throws. */
export function parseLiveLocationPayload(text) {
  const parsed = parsePayloadObject(text)
  if (!parsed) return null
  const coords = normalizeCoords(parsed)
  if (!coords) return null
  const sessionId = typeof parsed.sid === 'string' ? parsed.sid.trim() : ''
  if (!sessionId) return null
  const expiresAt = Number(parsed.exp)
  return {
    ...coords,
    sessionId,
    durationMin: Number(parsed.dur) || null,
    expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : null,
    ts: Number(parsed.ts) || null,
  }
}

/** Payload for a message, routed by its type. Null for non-location types. */
export function parseLocationMessage(message) {
  const type = typeof message?.message_type === 'string' ? message.message_type : ''
  if (type === 'location') return parseLocationPayload(message.message)
  if (type === 'live_location') return parseLiveLocationPayload(message.message)
  return null
}

export function isLocationMessageType(type) {
  return LOCATION_MESSAGE_TYPES.has(typeof type === 'string' ? type : '')
}

/**
 * Normalize a platform permission answer to 'granted' | 'denied' | 'prompt'.
 * Accepts the Capacitor plugin shape ({ coarse, fine }) and the web
 * Permissions API shape ({ state }). Anything unknown reads as 'prompt' so
 * the caller attempts the real request instead of blocking on a guess.
 */
export function normalizeLocationPermissionState(result) {
  if (!result || typeof result !== 'object') return 'prompt'
  if (typeof result.state === 'string') {
    if (result.state === 'granted') return 'granted'
    if (result.state === 'denied') return 'denied'
    return 'prompt'
  }
  const fine = result.location ?? result.fine
  const coarse = result.coarseLocation ?? result.coarse
  if (fine === 'granted' || coarse === 'granted') return 'granted'
  if (fine === 'denied' && coarse === 'denied') return 'denied'
  return 'prompt'
}

export function getLocationPreviewLabel(type) {
  if (type === 'live_location') return 'Live location'
  if (type === 'location') return 'Location'
  return ''
}

export function buildGoogleMapsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://www.google.com/maps/search/?api=1&query=${latitude},${longitude}`
}

export function buildAppleMapsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://maps.apple.com/?q=${latitude},${longitude}`
}

export function buildOsmMapsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://www.openstreetmap.org/?mlat=${latitude}&mlon=${longitude}#map=17/${latitude}/${longitude}`
}

export function buildGoogleMapsDirectionsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://www.google.com/maps/dir/?api=1&destination=${latitude},${longitude}`
}

export function buildAppleMapsDirectionsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://maps.apple.com/?daddr=${latitude},${longitude}`
}

export function buildOsmDirectionsUrl(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return '#'
  return `https://www.openstreetmap.org/directions?to=${latitude},${longitude}`
}

/** Android geo: URI for map-app intents (label becomes the dropped pin name). */
export function buildGeoUri(lat, lng, label = '') {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return ''
  const query = label ? `${latitude},${longitude}(${encodeURIComponent(String(label))})` : `${latitude},${longitude}`
  return `geo:${latitude},${longitude}?q=${query}`
}

/** External maps link (works in browser, PWA and APK WebView). */
export function mapsUrl(lat, lng) {
  return buildGoogleMapsUrl(lat, lng)
}

const KNOWN_MAP_PACKAGE_LABELS = {
  'com.google.android.apps.maps': 'Google Maps',
}

/**
 * Shape the native bridge's detected geo-handler list into picker entries:
 * deduped by package, capped, with friendly names for the well-known apps
 * (their launcher labels like "Maps" are ambiguous in a chooser list).
 */
export function normalizeDetectedMapApps(list, limit = 8) {
  const seen = new Set()
  const entries = []
  for (const item of Array.isArray(list) ? list : []) {
    const packageName = typeof item?.packageName === 'string' ? item.packageName.trim() : ''
    if (!packageName || seen.has(packageName)) continue
    seen.add(packageName)
    const nativeLabel = typeof item?.label === 'string' ? item.label.trim() : ''
    entries.push({
      id: `pkg:${packageName}`,
      type: 'android-package',
      packageName,
      label: KNOWN_MAP_PACKAGE_LABELS[packageName] || nativeLabel || packageName,
    })
    if (entries.length >= limit) break
  }
  return entries
}

export function formatCoordinates(lat, lng) {
  const latitude = Number(lat)
  const longitude = Number(lng)
  if (!validLatLng(latitude, longitude)) return ''
  return `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`
}

export function formatAccuracyLabel(accuracy) {
  const acc = cleanAccuracy(accuracy)
  if (acc == null || acc <= 0) return ''
  if (acc >= 1000) {
    const km = acc / 1000
    return `±${km >= 10 ? Math.round(km) : (Math.round(acc / 100) / 10).toFixed(1)} km`
  }
  return `±${Math.round(acc)} m`
}

export function formatRelativeUpdated(updatedAtMs, nowMs = Date.now()) {
  const ts = Number(updatedAtMs)
  if (!Number.isFinite(ts) || ts <= 0) return ''
  const diffSec = Math.max(0, Math.floor((Number(nowMs) - ts) / 1000))
  if (diffSec < 10) return 'Updated just now'
  if (diffSec < 60) return `Updated ${diffSec}s ago`
  const diffMin = Math.floor(diffSec / 60)
  if (diffMin < 60) return `Updated ${diffMin}m ago`
  const diffHr = Math.floor(diffMin / 60)
  if (diffHr < 24) return `Updated ${diffHr}h ago`
  return `Updated ${Math.floor(diffHr / 24)}d ago`
}

export function clampZoom(zoom, minZoom = 3, maxZoom = 19) {
  const value = Number(zoom)
  if (!Number.isFinite(value)) return minZoom
  return Math.max(minZoom, Math.min(maxZoom, value))
}

/** "42:10" under an hour, "2:05:33" above; never negative. */
export function formatLiveCountdown(msLeft) {
  const totalSeconds = Math.max(0, Math.floor(Number(msLeft || 0) / 1000))
  const hours = Math.floor(totalSeconds / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  const seconds = totalSeconds % 60
  const pad = (n) => String(n).padStart(2, '0')
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${pad(minutes)}:${pad(seconds)}`
}

/** Great-circle distance in meters between two fixes (display helpers). */
export function haversineMeters(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (Number(deg) * Math.PI) / 180
  const a = toRad(lat1); const b = toRad(lat2)
  const dLat = toRad(Number(lat2) - Number(lat1))
  const dLng = toRad(Number(lng2) - Number(lng1))
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a) * Math.cos(b) * Math.sin(dLng / 2) ** 2
  return 2 * 6371000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

// ── Best-fix ranking ────────────────────────────────────────────────────────
// A cold GPS start is often the *least* accurate fix of the bunch (cell/Wi-Fi
// estimate before satellites lock). Location sampling therefore keeps every
// streamed fix briefly and uses the one with the smallest reported accuracy
// radius — fixes without an accuracy value rank below every measured fix.

export function fixAccuracyValue(fix) {
  const raw = fix?.accuracy
  if (raw == null || raw === '') return Infinity
  const accuracy = Number(raw)
  return Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : Infinity
}

export function isMoreAccurateFix(candidate, best) {
  if (!candidate) return false
  if (!best) return true
  return fixAccuracyValue(candidate) < fixAccuracyValue(best)
}

export function pickBestFix(fixes) {
  let best = null
  for (const fix of fixes || []) {
    if (isMoreAccurateFix(fix, best)) best = fix
  }
  return best
}

// ── Slippy-map tile math (OpenStreetMap tile coordinates) ───────────────────

const TILE_SIZE = 256

/** Fractional tile coordinates for a lat/lng at a zoom level. */
export function latLngToTileFraction(lat, lng, zoom) {
  const clampedLat = Math.max(-MAX_LAT, Math.min(MAX_LAT, Number(lat) || 0))
  const n = 2 ** zoom
  const latRad = (clampedLat * Math.PI) / 180
  return {
    x: ((Number(lng) || 0) + 180) / 360 * n,
    y: (1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n,
  }
}

/** Integer tile containing the lat/lng (x wraps, y clamps to the world). */
export function latLngToTile(lat, lng, zoom) {
  const n = 2 ** zoom
  const frac = latLngToTileFraction(lat, lng, zoom)
  const x = ((Math.floor(frac.x) % n) + n) % n
  const y = Math.max(0, Math.min(n - 1, Math.floor(frac.y)))
  return { x, y, z: zoom }
}

/** Pixel position of the lat/lng in the zoom level's world image. */
export function latLngToWorldPx(lat, lng, zoom) {
  const frac = latLngToTileFraction(lat, lng, zoom)
  return { x: frac.x * TILE_SIZE, y: frac.y * TILE_SIZE }
}

/** Inverse Web-Mercator: world pixel coordinates at zoom back to lat/lng. */
export function worldPxToLatLng(worldX, worldY, zoom) {
  const worldSize = TILE_SIZE * 2 ** zoom
  if (!Number.isFinite(worldSize) || worldSize <= 0) return { lat: 0, lng: 0 }
  const wrappedX = ((Number(worldX) % worldSize) + worldSize) % worldSize
  const clampedY = Math.max(0, Math.min(worldSize, Number(worldY) || 0))
  const lng = (wrappedX / worldSize) * 360 - 180
  const n = Math.PI - (2 * Math.PI * clampedY) / worldSize
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)))
  return {
    lat: Math.max(-MAX_LAT, Math.min(MAX_LAT, lat)),
    lng,
  }
}

export function tileUrl(x, y, z) {
  return `https://tile.openstreetmap.org/${z}/${x}/${y}.png`
}

/**
 * Tiles covering a viewW×viewH box centered on (lat,lng), positioned
 * relative to the box center so the marker sits exactly in the middle.
 */
export function tilesForView(lat, lng, zoom, viewW, viewH) {
  const n = 2 ** zoom
  const center = latLngToWorldPx(lat, lng, zoom)
  const halfW = Number(viewW) / 2
  const halfH = Number(viewH) / 2
  const minTileX = Math.floor((center.x - halfW) / TILE_SIZE)
  const maxTileX = Math.floor((center.x + halfW) / TILE_SIZE)
  const minTileY = Math.floor((center.y - halfH) / TILE_SIZE)
  const maxTileY = Math.floor((center.y + halfH) / TILE_SIZE)
  const tiles = []
  for (let ty = minTileY; ty <= maxTileY; ty += 1) {
    if (ty < 0 || ty >= n) continue
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      const wrappedX = ((tx % n) + n) % n
      tiles.push({
        x: wrappedX,
        y: ty,
        z: zoom,
        url: tileUrl(wrappedX, ty, zoom),
        left: tx * TILE_SIZE - (center.x - halfW),
        top: ty * TILE_SIZE - (center.y - halfH),
      })
    }
  }
  return tiles
}

/** Meters represented by one pixel at this latitude/zoom (accuracy circle). */
export function metersPerPixel(lat, zoom) {
  const clampedLat = Math.max(-MAX_LAT, Math.min(MAX_LAT, Number(lat) || 0))
  return (156543.03392 * Math.cos((clampedLat * Math.PI) / 180)) / 2 ** zoom
}

export function accuracyRadiusPx(lat, lng, accuracy, zoom, maxRadius = 160) {
  const acc = cleanAccuracy(accuracy)
  if (acc == null || !validLatLng(Number(lat), Number(lng))) return 0
  const mpp = metersPerPixel(lat, zoom)
  if (!mpp) return 0
  return Math.min(maxRadius, Math.max(0, acc / mpp))
}
