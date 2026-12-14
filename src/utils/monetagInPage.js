import { CHAT_WEBSITE_HOST } from './chatWebsite.js'

// Monetag In-Page Push (zone 12481770) — isolated-page integration.
//
// SECURITY MODEL (see docs/advertising.md):
// - The Monetag script NEVER loads in the single-page app shell. It is not in
//   index.html and must never be added there: the SPA serves login, private
//   chats, calls and authenticated screens from that one document, and a
//   third-party script there could reach session state.
// - The script may only load on the standalone public page
//   public/sponsored.html (served at /sponsored.html), which ships no app
//   bundle, reads no storage and holds no session. Loading the whole page
//   (a real navigation out of the SPA) is what provides the isolation;
//   dynamically injecting the script into the SPA would not, because a
//   script injected on /about would survive in-DOM navigation into /chat.
// - The build-time switch MONETAG_INPAGE_PUSH_ENABLED is independent of the
//   Monetag Direct Link (MONETAG_SMARTLINK) and of the server ads-config
//   toggles (ads_enabled / ads_banner_enabled / ads_native_enabled). Anything
//   other than the exact strings '1' / 'true' means OFF (fail-closed), and
//   production stays OFF until age, consent and content-safety checks pass.

export const MONETAG_INPAGE_ZONE_ID = '12481770'
export const MONETAG_INPAGE_SCRIPT_URL = 'https://nap5k.com/tag.min.js'
export const MONETAG_INPAGE_ROUTE = '/sponsored.html'
export const MONETAG_DEFAULT_ALLOWED_HOSTS = Object.freeze([
  CHAT_WEBSITE_HOST,
  'chat.jdlxmobile.in',
  'www.chat.jdlxmobile.in',
])

// Delimit the loader block inside public/sponsored.html. The Vite build
// either keeps the whole block (enabled) or removes it (disabled), so a
// disabled deployment contains no reference to the loader or the zone script.
export const MONETAG_INPAGE_BLOCK_START = '<!-- JDLX_MONETAG_INPAGE_PUSH_START -->'
export const MONETAG_INPAGE_BLOCK_END = '<!-- JDLX_MONETAG_INPAGE_PUSH_END -->'

/** Strict build-switch parsing: only '1' or 'true' (trimmed, any case) enables. */
export function parseMonetagInPageEnabled(value) {
  if (typeof value !== 'string') return false
  const normalized = value.trim().toLowerCase()
  return normalized === '1' || normalized === 'true'
}

export function isValidMonetagInPageZone(value) {
  return typeof value === 'string' && /^[1-9][0-9]*$/.test(value) && value.length <= 20
}

/**
 * Parse comma-separated publisher-owned zone IDs from MONETAG_ALLOWED_ZONES,
 * always retaining the shipped default zone MONETAG_INPAGE_ZONE_ID.
 */
export function resolveAllowedMonetagInPageZones(env = {}) {
  const zones = new Set([MONETAG_INPAGE_ZONE_ID])
  const raw = env && typeof env === 'object' ? env.MONETAG_ALLOWED_ZONES : undefined
  if (typeof raw === 'string' && raw.trim()) {
    for (const part of raw.split(',')) {
      const candidate = part.trim()
      if (isValidMonetagInPageZone(candidate)) zones.add(candidate)
    }
  }
  return Array.from(zones)
}

function normalizeMonetagHost(raw) {
  if (typeof raw !== 'string') return ''
  let candidate = raw.trim().toLowerCase()
  if (!candidate) return ''
  if (candidate.startsWith('https://') || candidate.startsWith('http://')) {
    try {
      candidate = new URL(candidate).host.toLowerCase()
    } catch {
      return ''
    }
  }
  candidate = candidate.replace(/\/.*$/, '')
  if (!/^[a-z0-9.-]+$/.test(candidate) || !candidate.includes('.')) return ''
  return candidate
}

/**
 * Resolve trusted hosts for In-Page Push: official JDLX hosts plus any
 * explicit build-time allowlist (MONETAG_ALLOWED_HOSTS / Vercel URLs).
 */
export function resolveAllowedMonetagInPageHosts(env = {}) {
  const hosts = new Set(MONETAG_DEFAULT_ALLOWED_HOSTS)
  if (!env || typeof env !== 'object') return Array.from(hosts)
  const sources = [
    env.MONETAG_ALLOWED_HOSTS,
    env.VERCEL_PROJECT_PRODUCTION_URL,
    env.VERCEL_BRANCH_URL,
    env.VERCEL_URL,
  ]
  for (const raw of sources) {
    if (typeof raw !== 'string' || !raw.trim()) continue
    for (const part of raw.split(',')) {
      const normalized = normalizeMonetagHost(part)
      if (normalized) hosts.add(normalized)
    }
  }
  return Array.from(hosts)
}

/**
 * Head tags for the SPA shell. This emits ONLY a signal meta tag — never the
 * Monetag script itself. AboutApp uses the signal to show a labelled link to
 * the isolated page; with the switch off the meta (and the link) are absent
 * and the app behaves exactly as before.
 */
export function monetagInPageHeadTags(env = {}) {
  const enabled = env && typeof env === 'object' ? env.MONETAG_INPAGE_PUSH_ENABLED : undefined
  if (!parseMonetagInPageEnabled(enabled)) return []
  const allowedHosts = resolveAllowedMonetagInPageHosts(env)
  const hasExtraHosts = allowedHosts.some((h) => !MONETAG_DEFAULT_ALLOWED_HOSTS.includes(h))
  const attrs = { name: 'jdlx-monetag-inpage', content: '1' }
  if (hasExtraHosts) attrs['data-allowed-hosts'] = allowedHosts.join(',')
  return [{ tag: 'meta', attrs }]
}

/**
 * Whether the SPA build signalled that the isolated In-Page Push page is on.
 * Requires HTTPS and an explicitly allowed JDLX/configured host plus exact meta `'1'`.
 */
export function isMonetagInPageEnabledForDocument(doc, origin) {
  try {
    if (typeof origin !== 'string' || !origin) return false
    const parsed = new URL(origin)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return false
    const meta = doc?.head?.querySelector?.('meta[name="jdlx-monetag-inpage"]')
    if (meta?.content !== '1') return false
    const allowedHosts = new Set(MONETAG_DEFAULT_ALLOWED_HOSTS)
    const extraRaw = meta?.getAttribute?.('data-allowed-hosts') || ''
    if (typeof extraRaw === 'string' && extraRaw.trim()) {
      for (const part of extraRaw.split(',')) {
        const clean = normalizeMonetagHost(part)
        if (clean) allowedHosts.add(clean)
      }
    }
    return allowedHosts.has(parsed.host.toLowerCase())
  } catch {
    return false
  }
}

/** SPA convenience wrapper over the current document/origin (fail-closed). */
export function getMonetagInPageEnabled() {
  try {
    if (typeof window === 'undefined' || typeof document === 'undefined') return false
    return isMonetagInPageEnabledForDocument(document, window.location?.origin)
  } catch {
    return false
  }
}

/**
 * Apply the switch to the isolated page HTML at build time.
 * - Enabled: the delimited loader block is kept exactly once.
 * - Disabled: the whole block (metas + loader <script>) is removed, so the
 *   deployed page makes no third-party request and cannot load any ad.
 * - Enabled with a missing/duplicated block fails the build loudly instead
 *   of silently shipping an unwired (or double-wired) page.
 */
export function applyMonetagInPagePushBlock(html, enabled, allowedZones = null, allowedHosts = null) {
  if (typeof html !== 'string') throw new Error('Monetag In-Page Push: page HTML must be a string')
  const starts = html.split(MONETAG_INPAGE_BLOCK_START).length - 1
  if (starts > 1) throw new Error('Monetag In-Page Push: duplicate loader block in isolated page')
  const start = html.indexOf(MONETAG_INPAGE_BLOCK_START)
  const end = start >= 0 ? html.indexOf(MONETAG_INPAGE_BLOCK_END, start + MONETAG_INPAGE_BLOCK_START.length) : -1
  if (start < 0 || end < 0) {
    if (enabled) throw new Error('Monetag In-Page Push: loader block placeholder missing in isolated page')
    return html
  }
  if (!enabled) return html.slice(0, start) + html.slice(end + MONETAG_INPAGE_BLOCK_END.length)
  let updated = html
  if (Array.isArray(allowedZones) && allowedZones.length > 0) {
    const clean = Array.from(new Set(allowedZones.filter(isValidMonetagInPageZone)))
    if (clean.length > 0) {
      const attrValue = clean.join(',')
      const zoneMetaRe = /(<meta\s+name="jdlx-monetag-inpage-zone"\s+content="[0-9]+"\s*)(?:data-allowed-zones="[^"]*"\s*)?(\/>)/
      if (zoneMetaRe.test(updated)) {
        updated = updated.replace(zoneMetaRe, `$1data-allowed-zones="${attrValue}" $2`)
      }
    }
  }
  if (Array.isArray(allowedHosts) && allowedHosts.length > 0) {
    const cleanHosts = Array.from(new Set(allowedHosts.map(normalizeMonetagHost).filter(Boolean)))
    if (cleanHosts.length > 0) {
      const hostValue = cleanHosts.join(',')
      const enableMetaRe = /(<meta\s+name="jdlx-monetag-inpage"\s+content="1"\s*)(?:data-allowed-hosts="[^"]*"\s*)?(\/>)/
      if (enableMetaRe.test(updated)) {
        updated = updated.replace(enableMetaRe, `$1data-allowed-hosts="${hostValue}" $2`)
      }
    }
  }
  return updated
}
