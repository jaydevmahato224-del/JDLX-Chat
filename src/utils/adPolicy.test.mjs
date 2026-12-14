import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ADS_CONFIG_TTL_MS,
  isEligibleAdsRoute,
  isForbiddenAdsRoute,
  isValidAdsPlacement,
  parseAdsConfig,
  isAdsConfigFresh,
  resolveAdsFormat,
  resolveAdsFallbackFormat,
  spacerPxForFormat,
} from './adPolicy.js'

test('ads routes are allowlist-based: only /chat and /about are eligible', () => {
  assert.equal(isEligibleAdsRoute('/chat'), true)
  assert.equal(isEligibleAdsRoute('/about'), true)

  // Auth surfaces must never show ads.
  for (const p of ['/', '/login', '/chat/login', '/chat/invite', '/terms']) {
    assert.equal(isEligibleAdsRoute(p), false, p)
    assert.equal(isForbiddenAdsRoute(p), true, p)
  }
  // Legal/sensitive/account surfaces stay ad-free by default.
  for (const p of [
    '/privacy',
    '/grievance',
    '/child-safety',
    '/account-deletion-policy',
    '/delete-account',
    '/support',
    '/admin',
    '/some-future-route',
    '',
    null,
    undefined,
  ]) {
    assert.equal(isEligibleAdsRoute(p), false, String(p))
  }
})

test('parseAdsConfig fails closed on garbage and non-boolean values', () => {
  const off = {
    ads_enabled: false, ads_banner_enabled: false, ads_native_enabled: false,
    smartlink_url: '', inpage_zone: '',
  }
  assert.deepEqual(parseAdsConfig(null), off)
  assert.deepEqual(parseAdsConfig(undefined), off)
  assert.deepEqual(parseAdsConfig('true'), off)
  assert.deepEqual(parseAdsConfig([true, true]), off)
  // String/number lookalikes must NOT enable advertising.
  assert.deepEqual(parseAdsConfig({ ads_enabled: 'true', ads_banner_enabled: 1 }), off)
  assert.deepEqual(
    parseAdsConfig({ ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: false }),
    { ...off, ads_enabled: true, ads_banner_enabled: true },
  )
})

test('parseAdsConfig carries only validated panel placements', () => {
  const parsed = parseAdsConfig({
    ads_enabled: true,
    ads_banner_enabled: true,
    ads_native_enabled: false,
    smartlink_url: 'https://uplcm.com/4/99887766',
    inpage_zone: '11223344',
  })
  assert.equal(parsed.smartlink_url, 'https://uplcm.com/4/99887766')
  assert.equal(parsed.inpage_zone, '11223344')

  for (const bad of ['https://evil.example.com/4/1', 'http://uplcm.com/4/12', 'https://uplcm.com/4/0', 42, null]) {
    assert.equal(parseAdsConfig({ smartlink_url: bad }).smartlink_url, '', String(bad))
  }
  for (const bad of ['12a34', '', ' 123', 123, null, '1'.repeat(21)]) {
    assert.equal(parseAdsConfig({ inpage_zone: bad }).inpage_zone, '', String(bad))
  }
})

test('ads config cache freshness respects the TTL window', () => {
  const now = 1000000
  assert.equal(isAdsConfigFresh({ config: {}, fetchedAt: now - 1000 }, now), true)
  assert.equal(isAdsConfigFresh({ config: {}, fetchedAt: now - ADS_CONFIG_TTL_MS - 1 }, now), false)
  assert.equal(isAdsConfigFresh({ config: {}, fetchedAt: now + 5000 }, now), false)
  assert.equal(isAdsConfigFresh(null, now), false)
  assert.equal(isAdsConfigFresh({ fetchedAt: now }, now), false)
})

test('format resolution prefers native, falls back to banner, never loops', () => {
  const both = { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: true }
  const bannerOnly = { ads_enabled: true, ads_banner_enabled: true, ads_native_enabled: false }
  const masterOff = { ads_enabled: false, ads_banner_enabled: true, ads_native_enabled: true }

  assert.equal(resolveAdsFormat({ config: both, formats: { banner: true, native: true } }), 'native')
  assert.equal(resolveAdsFormat({ config: both, formats: { banner: true, native: false } }), 'banner')
  assert.equal(resolveAdsFormat({ config: bannerOnly, formats: { banner: true, native: true } }), 'banner')
  assert.equal(resolveAdsFormat({ config: masterOff, formats: { banner: true, native: true } }), null)
  assert.equal(resolveAdsFormat({ config: null, formats: { banner: true } }), null)
  assert.equal(resolveAdsFormat({ config: both, formats: {} }), null)
  assert.equal(resolveAdsFormat({ config: both }), null)

  assert.equal(
    resolveAdsFallbackFormat({ config: both, formats: { banner: true, native: true }, failedFormat: 'native' }),
    'banner',
  )
  assert.equal(
    resolveAdsFallbackFormat({ config: both, formats: { banner: true }, failedFormat: 'banner' }),
    null,
  )
  assert.equal(
    resolveAdsFallbackFormat({ config: bannerOnly, formats: { banner: false, native: true }, failedFormat: 'native' }),
    null,
  )
})

test('placement tags mirror the native allowlist pattern', () => {
  assert.equal(isValidAdsPlacement('chat_list'), true)
  assert.equal(isValidAdsPlacement('about_page'), true)
  assert.equal(isValidAdsPlacement('a1_'), true)
  assert.equal(isValidAdsPlacement('ChatList'), false)
  assert.equal(isValidAdsPlacement('chat list'), false)
  assert.equal(isValidAdsPlacement('chat-list'), false)
  assert.equal(isValidAdsPlacement('ab'), false)
  assert.equal(isValidAdsPlacement(''), false)
  assert.equal(isValidAdsPlacement(null), false)
  assert.equal(isValidAdsPlacement('x'.repeat(65)), false)
})

test('spacer heights are reserved only for a visible format', () => {
  assert.equal(spacerPxForFormat('inpage'), 164)
  assert.equal(spacerPxForFormat('banner'), 58)
  assert.equal(spacerPxForFormat('native'), 132)
  assert.equal(spacerPxForFormat(null), 0)
  assert.equal(spacerPxForFormat('interstitial'), 0)
})
