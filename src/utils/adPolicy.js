// Shared ads policy — no DOM, no Capacitor, no network imports, so it
// can be unit-tested in Node (see adPolicy.test.mjs) and shared verbatim by
// the native bridge manager in adManager.js.
//
// Fail-closed everywhere: unknown routes, malformed config payloads, missing
// toggles, and stale caches all resolve to "no ads".

// ── Routes ───────────────────────────────────────────────────────────────────
// Allowlist, not denylist: a new route is ad-free by default until someone
// deliberately adds it here. Eligible = the mobile chat-list (inside /chat,
// further gated by the host component's own eligibility context) and the
// public About page. Everything else — login/registration, terms gate,
// private/group chats, calls, support tickets, legal pages, admin — is out.
const ELIGIBLE_ADS_ROUTES = new Set(['/chat', '/about'])

export function isEligibleAdsRoute(pathname) {
  return ELIGIBLE_ADS_ROUTES.has(String(pathname || ''))
}

export function isForbiddenAdsRoute(pathname) {
  return !isEligibleAdsRoute(pathname)
}

// ── Placement tags ───────────────────────────────────────────────────────────
// Mirrors the strict allowlist enforced natively in StartAdsPlugin.java
// (Start.io ad-tag rules: lowercase letters/digits/underscore, bounded).
export const ADS_PLACEMENT_PATTERN = /^[a-z][a-z0-9_]{2,63}$/

export function isValidAdsPlacement(placement) {
  return typeof placement === 'string' && ADS_PLACEMENT_PATTERN.test(placement)
}

// ── Remote config ────────────────────────────────────────────────────────────
// Server contract (GET /api/chat/ads-config): booleans only, all false unless
// an admin enabled them in system_settings.
export const ADS_CONFIG_CACHE_KEY = 'jdlx_ads_config_v1'
export const ADS_CONFIG_TTL_MS = 300000 // matches Cache-Control max-age=300
export const ADS_OPT_OUT_KEY = 'jdlx_ads_opt_out'

const ADS_DISABLED_CONFIG = Object.freeze({
  ads_enabled: false,
  ads_banner_enabled: false,
  ads_native_enabled: false,
  smartlink_url: '',
  inpage_zone: '',
})

// Panel placements ride along with the toggles. Both are re-validated here
// (never trust the wire): only uplcm.com numeric-zone smartlinks and plain
// numeric Monetag zone IDs survive; anything else falls back to the
// build-time defaults in the loaders.
const SMARTLINK_PATTERN = /^https:\/\/uplcm\.com\/4\/[1-9][0-9]*$/
const INPAGE_ZONE_PATTERN = /^[1-9][0-9]*$/

export function parseAdsSmartlinkUrl(value) {
  return typeof value === 'string' && SMARTLINK_PATTERN.test(value) ? value : ''
}

export function parseAdsInpageZone(value) {
  return typeof value === 'string' && value.length <= 20 && INPAGE_ZONE_PATTERN.test(value) ? value : ''
}

/**
 * Strictly parse an ads-config payload. Only literal boolean `true` enables a
 * flag — strings like "true", numbers, or unknown shapes all fail closed.
 */
export function parseAdsConfig(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ...ADS_DISABLED_CONFIG }
  }
  return {
    ads_enabled: payload.ads_enabled === true,
    ads_banner_enabled: payload.ads_banner_enabled === true,
    ads_native_enabled: payload.ads_native_enabled === true,
    smartlink_url: parseAdsSmartlinkUrl(payload.smartlink_url),
    inpage_zone: parseAdsInpageZone(payload.inpage_zone),
  }
}

export function isAdsConfigFresh(entry, now = Date.now()) {
  return Boolean(
    entry
    && entry.config
    && typeof entry.fetchedAt === 'number'
    && now - entry.fetchedAt >= 0
    && now - entry.fetchedAt < ADS_CONFIG_TTL_MS
  )
}

// ── Format selection ─────────────────────────────────────────────────────────
// Heights reserved in the WebView layout while an ad is on screen. Banner is
// Start.io's standard 320x50 (plus breathing room); the native card built by
// StartAdsPlugin is ~112dp tall plus margins. CSS px ≈ dp in the WebView
// viewport, and over-reserving slightly is harmless (transparent gap).
export const AD_BANNER_SPACER_PX = 58
export const AD_NATIVE_SPACER_PX = 132

export function spacerPxForFormat(format) {
  if (format === 'consent') return 180
  if (format === 'inpage') return 124 // Framed isolated sponsored page in the bottom slot; also moves the floating button.
  if (format === 'smartlink') return 46 // In-flow website row, also used to move the floating button.
  if (format === 'banner') return AD_BANNER_SPACER_PX
  if (format === 'native') return AD_NATIVE_SPACER_PX
  return 0
}

/**
 * Pick the format to attempt for a placement. Native is preferred when both
 * formats are allowed (higher-quality, themeable card); banner is the
 * fallback when native is disabled remotely, blocked by the host screen, or
 * failed to fill. Returns null when nothing may show.
 */
export function resolveAdsFormat({ config, formats } = {}) {
  if (!config || config.ads_enabled !== true) return null
  const wants = formats && typeof formats === 'object' ? formats : {}
  if (config.ads_native_enabled === true && wants.native === true) return 'native'
  if (config.ads_banner_enabled === true && wants.banner === true) return 'banner'
  return null
}

/** Fallback format after a preferred-format load failure (never loops). */
export function resolveAdsFallbackFormat({ config, formats, failedFormat } = {}) {
  if (!config || config.ads_enabled !== true) return null
  const wants = formats && typeof formats === 'object' ? formats : {}
  if (failedFormat === 'native' && config.ads_banner_enabled === true && wants.banner === true) {
    return 'banner'
  }
  return null
}
