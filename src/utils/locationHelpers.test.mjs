import assert from 'node:assert/strict'
import test from 'node:test'
import {
  accuracyRadiusPx,
  clampZoom,
  buildAppleMapsDirectionsUrl,
  buildAppleMapsUrl,
  buildGeoUri,
  buildGoogleMapsDirectionsUrl,
  buildGoogleMapsUrl,
  buildOsmDirectionsUrl,
  buildOsmMapsUrl,
  normalizeDetectedMapApps,
  buildLiveLocationPayload,
  buildLocationPayload,
  formatAccuracyLabel,
  formatCoordinates,
  formatLiveCountdown,
  formatRelativeUpdated,
  getLocationPreviewLabel,
  haversineMeters,
  isLocationMessageType,
  latLngToTile,
  latLngToWorldPx,
  mapsUrl,
  metersPerPixel,
  fixAccuracyValue,
  isMoreAccurateFix,
  normalizeLocationPermissionState,
  pickBestFix,
  parseLiveLocationPayload,
  parseLocationMessage,
  parseLocationPayload,
  tilesForView,
  worldPxToLatLng,
} from './locationHelpers.js'

test('build + parse one-time location payload round-trips and validates', () => {
  const text = buildLocationPayload({ lat: 23.5, lng: 87.3, accuracy: 12.4 })
  const parsed = parseLocationPayload(text)
  assert.equal(parsed.lat, 23.5)
  assert.equal(parsed.lng, 87.3)
  assert.equal(parsed.accuracy, 12)

  assert.equal(buildLocationPayload({ lat: 95, lng: 0 }), null)
  assert.equal(buildLocationPayload({ lat: 0, lng: 181 }), null)
  assert.equal(buildLocationPayload({ lat: 'x', lng: 0 }), null)
  assert.equal(buildLocationPayload(), null)
  assert.equal(parseLocationPayload('not json'), null)
  assert.equal(parseLocationPayload('{"lat":"bad","lng":0}'), null)
  assert.equal(parseLocationPayload(42), null)
  assert.equal(parseLocationPayload(null), null)
})

test('build + parse live payload enforces session and duration allowlist', () => {
  const text = buildLiveLocationPayload({
    sessionId: 'll_abc123', lat: 23.5, lng: 87.3, accuracy: 9, durationMin: 60, expiresAt: 999,
  })
  const parsed = parseLiveLocationPayload(text)
  assert.equal(parsed.sessionId, 'll_abc123')
  assert.equal(parsed.durationMin, 60)
  assert.equal(parsed.expiresAt, 999)

  assert.equal(buildLiveLocationPayload({
    sessionId: 'll_abc123', lat: 23.5, lng: 87.3, durationMin: 30,
  }), null)
  assert.equal(buildLiveLocationPayload({
    sessionId: '', lat: 23.5, lng: 87.3, durationMin: 15,
  }), null)
  assert.equal(parseLiveLocationPayload('{"sid":"","lat":1,"lng":2}'), null)
})

test('parseLocationMessage routes by type and ignores everything else', () => {
  const loc = buildLocationPayload({ lat: 1, lng: 2 })
  assert.equal(parseLocationMessage({ message_type: 'location', message: loc }).lat, 1)
  const live = buildLiveLocationPayload({
    sessionId: 'll_x1', lat: 3, lng: 4, durationMin: 15,
  })
  assert.equal(parseLocationMessage({ message_type: 'live_location', message: live }).sessionId, 'll_x1')
  assert.equal(parseLocationMessage({ message_type: 'text', message: loc }), null)
  assert.equal(parseLocationMessage(null), null)

  assert.equal(isLocationMessageType('location'), true)
  assert.equal(isLocationMessageType('live_location'), true)
  assert.equal(isLocationMessageType('text'), false)
  assert.equal(getLocationPreviewLabel('live_location'), 'Live location')
  assert.equal(getLocationPreviewLabel('location'), 'Location')
})

test('slippy tile math matches known OSM values', () => {
  // z=0 whole world is one tile; origin is its center tile boundary.
  assert.deepEqual(latLngToTile(0, 0, 0), { x: 0, y: 0, z: 0 })
  // Known: lat 23.5 lng 87.3 at z16.
  const tile = latLngToTile(23.5, 87.3, 16)
  assert.equal(tile.z, 16)
  const px = latLngToWorldPx(23.5, 87.3, 16)
  assert.equal(Math.floor(px.x / 256), tile.x)
  assert.equal(Math.floor(px.y / 256), tile.y)

  const tiles = tilesForView(23.5, 87.3, 16, 300, 180)
  assert.ok(tiles.length >= 4)
  for (const t of tiles) {
    assert.match(t.url, /^https:\/\/tile\.openstreetmap\.org\/16\/\d+\/\d+\.png$/)
  }
  // Some tile must cover the exact center point.
  const coversCenter = tiles.some(
    (t) => t.left <= 150 && 150 < t.left + 256 && t.top <= 90 && 90 < t.top + 256,
  )
  assert.equal(coversCenter, true)
})

test('longitude wraps at the antimeridian instead of rendering void tiles', () => {
  const tiles = tilesForView(0, 179.999, 2, 600, 200)
  assert.ok(tiles.every((t) => t.x >= 0 && t.x < 4))
  assert.ok(tiles.length > 0)
})

test('permission state normalization covers plugin and web shapes', () => {
  assert.equal(normalizeLocationPermissionState({ fine: 'granted' }), 'granted')
  assert.equal(normalizeLocationPermissionState({ fine: 'denied', coarse: 'granted' }), 'granted')
  assert.equal(normalizeLocationPermissionState({ fine: 'denied', coarse: 'denied' }), 'denied')
  assert.equal(normalizeLocationPermissionState({ fine: 'prompt', coarse: 'prompt' }), 'prompt')
  assert.equal(normalizeLocationPermissionState({ state: 'granted' }), 'granted')
  assert.equal(normalizeLocationPermissionState({ state: 'denied' }), 'denied')
  assert.equal(normalizeLocationPermissionState({ state: 'prompt' }), 'prompt')
  assert.equal(normalizeLocationPermissionState(null), 'prompt')
  assert.equal(normalizeLocationPermissionState(undefined), 'prompt')
})

test('best-fix ranking prefers the smallest accuracy radius', () => {
  const cold = { lat: 1, lng: 1, accuracy: 800 }
  const warm = { lat: 1.001, lng: 1.001, accuracy: 40 }
  const locked = { lat: 1.002, lng: 1.002, accuracy: 9 }
  const unknown = { lat: 2, lng: 2, accuracy: null }
  assert.equal(pickBestFix([cold, warm, locked]), locked)
  assert.equal(pickBestFix([unknown, cold]), cold)
  assert.equal(pickBestFix([unknown]), unknown)
  assert.equal(pickBestFix([]), null)
  assert.equal(pickBestFix(null), null)
  assert.equal(isMoreAccurateFix(warm, cold), true)
  assert.equal(isMoreAccurateFix(cold, warm), false)
  assert.equal(isMoreAccurateFix(null, cold), false)
  assert.equal(fixAccuracyValue({ accuracy: 'x' }), Infinity)
  assert.equal(fixAccuracyValue(null), Infinity)
})

test('countdown, coords, maps url and accuracy radius format safely', () => {
  assert.equal(formatLiveCountdown(0), '00:00')
  assert.equal(formatLiveCountdown(-5000), '00:00')
  assert.equal(formatLiveCountdown(61_000), '01:01')
  assert.equal(formatLiveCountdown(3_661_000), '1:01:01')
  assert.equal(formatCoordinates(23.5, 87.3), '23.500000, 87.300000')
  assert.equal(formatCoordinates('x', 0), '')
  assert.match(mapsUrl(23.5, 87.3), /google\.com\/maps\/search\/\?api=1&query=23\.5,87\.3/)
  assert.equal(mapsUrl('x', 0), '#')

  assert.ok(metersPerPixel(0, 0) > 156000 && metersPerPixel(0, 0) < 157000)
  assert.equal(accuracyRadiusPx(23.5, 87.3, null, 16), 0)
  assert.ok(accuracyRadiusPx(23.5, 87.3, 25, 16) > 0)

  const oneDegreeLat = haversineMeters(0, 0, 1, 0)
  assert.ok(oneDegreeLat > 110000 && oneDegreeLat < 112000)
})

test('map app urls and geo uri build per-provider links', () => {
  assert.equal(buildGoogleMapsUrl(23.5, 87.3), 'https://www.google.com/maps/search/?api=1&query=23.5,87.3')
  assert.equal(buildAppleMapsUrl(23.5, 87.3), 'https://maps.apple.com/?q=23.5,87.3')
  assert.equal(buildOsmMapsUrl(23.5, 87.3), 'https://www.openstreetmap.org/?mlat=23.5&mlon=87.3#map=17/23.5/87.3')
  assert.equal(buildGeoUri(95, 0), '')
  assert.equal(buildGeoUri(23.5, 87.3), 'geo:23.5,87.3?q=23.5,87.3')
  assert.equal(
    buildGeoUri(23.5, 87.3, 'Connaught Place, Delhi'),
    'geo:23.5,87.3?q=23.5,87.3(Connaught%20Place%2C%20Delhi)',
  )
  assert.equal(buildGoogleMapsUrl('x', 0), '#')
})

test('normalizeDetectedMapApps dedupes, labels known apps, and caps', () => {
  const entries = normalizeDetectedMapApps([
    { packageName: 'com.google.android.apps.maps', label: 'Maps' },
    { packageName: 'org.osmand.plus', label: 'OsmAnd+' },
    { packageName: 'com.google.android.apps.maps', label: 'Maps duplicate' },
    { packageName: '', label: 'broken' },
    null,
  ])
  assert.equal(entries.length, 2)
  assert.deepEqual(entries[0], {
    id: 'pkg:com.google.android.apps.maps',
    type: 'android-package',
    packageName: 'com.google.android.apps.maps',
    label: 'Google Maps',
  })
  assert.equal(entries[1].label, 'OsmAnd+')
  assert.equal(normalizeDetectedMapApps(undefined).length, 0)
  const many = Array.from({ length: 20 }, (_, i) => ({ packageName: `app.${i}`, label: `App ${i}` }))
  assert.equal(normalizeDetectedMapApps(many).length, 8)
})

test('directions urls, inverse mercator, accuracy/updated formatters, and clampZoom', () => {
  assert.equal(buildGoogleMapsDirectionsUrl(23.5, 87.3), 'https://www.google.com/maps/dir/?api=1&destination=23.5,87.3')
  assert.equal(buildAppleMapsDirectionsUrl(23.5, 87.3), 'https://maps.apple.com/?daddr=23.5,87.3')
  assert.equal(buildOsmDirectionsUrl(23.5, 87.3), 'https://www.openstreetmap.org/directions?to=23.5,87.3')
  assert.equal(buildGoogleMapsDirectionsUrl('x', 0), '#')

  const worldPx = latLngToWorldPx(23.5, 87.3, 16)
  const roundTrip = worldPxToLatLng(worldPx.x, worldPx.y, 16)
  assert.ok(Math.abs(roundTrip.lat - 23.5) < 1e-6)
  assert.ok(Math.abs(roundTrip.lng - 87.3) < 1e-6)

  assert.equal(accuracyRadiusPx(23.5, 87.3, 500, 18), 160)
  assert.ok(accuracyRadiusPx(23.5, 87.3, 500, 18, 1200) > 500)

  assert.equal(formatAccuracyLabel(12.4), '±12 m')
  assert.equal(formatAccuracyLabel(1440), '±1.4 km')
  assert.equal(formatAccuracyLabel(1450), '±1.5 km')
  assert.equal(formatAccuracyLabel(12400), '±12 km')
  assert.equal(formatAccuracyLabel(null), '')
  assert.equal(formatAccuracyLabel(0), '')

  assert.equal(formatRelativeUpdated(100_000, 105_000), 'Updated just now')
  assert.equal(formatRelativeUpdated(100_000, 125_000), 'Updated 25s ago')
  assert.equal(formatRelativeUpdated(100_000, 280_000), 'Updated 3m ago')
  assert.equal(formatRelativeUpdated(100_000, 7_300_000), 'Updated 2h ago')
  assert.equal(formatRelativeUpdated(null, 100_000), '')

  assert.equal(clampZoom(25, 3, 19), 19)
  assert.equal(clampZoom(1, 3, 19), 3)
  assert.equal(clampZoom(15.4, 3, 19), 15.4)
  assert.equal(clampZoom('bad', 3, 19), 3)
})
