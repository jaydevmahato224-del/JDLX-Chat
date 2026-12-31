import { Capacitor, registerPlugin } from '@capacitor/core'
import { IS_PLAY_BUILD } from './androidDistribution.js'
import { API_BASE_URL, isCapacitorNative } from '../config.js'
import { getWebsiteAdLink } from './websiteAds.js'
import { getMonetagInPageEnabled } from './monetagInPage.js'
import {
  ADS_CONFIG_CACHE_KEY,
  ADS_CONFIG_TTL_MS,
  ADS_OPT_OUT_KEY,
  isAdsConfigFresh,
  isEligibleAdsRoute,
  isValidAdsPlacement,
  parseAdsConfig,
  resolveAdsFallbackFormat,
  resolveAdsFormat,
  spacerPxForFormat,
} from './adPolicy.js'

// Native counterpart: android/.../StartAdsPlugin.java (Start.io SDK 5.5.2).
// The bridge surface is intentionally tiny — placement tag + theme flag only.
// There is deliberately NO way to pass a user id, message text, room id,
// contact, or key material to the advertising SDK through this module.
const StartAds = registerPlugin('StartAds')

const isNativePlatform = () =>
  typeof window !== 'undefined' && Capacitor?.isNativePlatform?.() === true

const websiteLink = isNativePlatform() ? '' : getWebsiteAdLink()
// Direct-view In-Page Push (framed isolated page only — the Monetag script
// itself never enters this document; see ChatAdSlot). Captured once at load
// like the Direct Link; absent/false on native, previews and switch-off builds.
const inpagePushEnabled = !isNativePlatform() && getMonetagInPageEnabled()
const websiteAdsEnabled = !!websiteLink || inpagePushEnabled
let frameUnavailable = false
let panelVisible = false

// Mobile single-pane only (mirrors chatUiHelpers.isWideChatViewport's 768px
// breakpoint): on wide layouts the conversation pane is visible next to the
// list, and a full-width bottom ad would overlay private chat content.
const MOBILE_ADS_QUERY = '(max-width: 767px)'
const CONFIG_TIMEOUT_MS = 15_000
const CONFIG_RETRY_DELAYS_MS = [3_000, 12_000]
const AD_RETRY_DELAY_MS = 60_000

function isMobileAdsViewport() {
  return (
    typeof window !== 'undefined'
    && typeof window.matchMedia === 'function'
    && window.matchMedia(MOBILE_ADS_QUERY).matches
  )
}

function readStorageJson(key) {
  try {
    const raw = localStorage.getItem(key)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

function writeStorageJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    /* storage unavailable (private mode/quota): memory cache still applies */
  }
}

// A Play install may inherit the direct APK's preferences. Absence of
// an opt-out on that installation is not permission to start the SDK.
const PLAY_ADS_CHOICE = 'jdlx_play_ads_v1'
let sessionOptOut = false

function readAdsOptOut() {
  if (sessionOptOut) return true
  try {
    return localStorage.getItem(ADS_OPT_OUT_KEY) === '1'
  } catch {
    return IS_PLAY_BUILD
  }
}

export function playAdsChoice() {
  if (readAdsOptOut()) return 'off'
  try {
    return localStorage.getItem(PLAY_ADS_CHOICE) === 'allow' ? 'on' : 'ask'
  } catch {
    return 'off'
  }
}

export function setAdsOptOut(optedOut) {
  sessionOptOut = optedOut
  try {
    if (optedOut) localStorage.setItem(ADS_OPT_OUT_KEY, '1')
    else localStorage.removeItem(ADS_OPT_OUT_KEY)
    if (IS_PLAY_BUILD) localStorage.removeItem(PLAY_ADS_CHOICE)
  } catch {
    // Preserve a refusal in memory even when storage is unavailable.
  }
  emitSnapshot()
  evaluateAds().catch(() => {})
}

export function allowPlayAds() {
  if (!IS_PLAY_BUILD || readAdsOptOut()) return
  try {
    localStorage.setItem(PLAY_ADS_CHOICE, 'allow')
  } catch {
    return
  }
  emitSnapshot()
  evaluateAds().catch(() => {})
}

// ── Module state ─────────────────────────────────────────────────────────────
let adsConfigEntry = null // { config, fetchedAt } | null (null = never fetched)
let adsConfigInFlight = null
let configFailures = 0
let configIssue = null
let nativeInitPromise = null
let nativeRequestActive = false
let evaluationTimer = null
let evalToken = 0
let initialized = false

const state = {
  route: '/',
  context: null, // { placement, eligible, dark, formats }
  shownFormat: null,
  shownPlacement: null,
  // Panel placements from the latest ads-config fetch. Empty = build-time
  // defaults (meta smartlink / loader zone). Refreshed every config cycle.
  smartlinkUrl: '',
  inpageZone: '',
  snapshot: { visibleFormat: null, spacerPx: 0, sponsoredLink: undefined, inpageZone: '' },
}

const listeners = new Set()
const blockingDialogs = new Set()

/** Global dialogs can cover either eligible screen. Resume after the last one closes. */
export function pauseAdsForDialog() {
  const dialog = Symbol()
  blockingDialogs.add(dialog)
  if (blockingDialogs.size === 1) evaluateAds().catch(() => {})
  return () => {
    if (blockingDialogs.delete(dialog) && !blockingDialogs.size) evaluateAds().catch(() => {})
  }
}

function emitSnapshot() {
  const next = {
    playChoice: IS_PLAY_BUILD ? playAdsChoice() : undefined,
    visibleFormat: state.shownFormat,
    spacerPx: state.shownFormat === 'inpage' && !panelVisible ? 0 : spacerPxForFormat(state.shownFormat),
    sponsoredLink: state.shownFormat === 'smartlink' && websiteLink ? (state.smartlinkUrl || websiteLink) : undefined,
    inpageZone: state.shownFormat === 'inpage' ? (state.inpageZone || '') : '',
  }
  if (
    next.playChoice === state.snapshot.playChoice
    && next.visibleFormat === state.snapshot.visibleFormat
    && next.spacerPx === state.snapshot.spacerPx
    && next.sponsoredLink === state.snapshot.sponsoredLink
    && next.inpageZone === state.snapshot.inpageZone
  ) {
    return
  }
  state.snapshot = next
  listeners.forEach((listener) => listener())
}

export function subscribeAds(listener) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function getAdsSnapshot() {
  return state.snapshot
}

// ── Remote config (fail-closed, fetched lazily on first eligible screen) ────
async function fetchAdsConfig() {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), CONFIG_TIMEOUT_MS) : null
  try {
    const res = await fetch(`${API_BASE_URL}/chat/ads-config`, {
      headers: { Accept: 'application/json' },
      signal: controller ? controller.signal : undefined,
    })
    if (!res.ok) {
      configIssue = `HTTP ${res.status}`
      return null
    }
    const json = await res.json()
    // A proxy error or partial response isn't an admin decision. Keep ads
    // off and retry instead of caching an invalid payload for five minutes.
    const data = json?.data
    if (typeof data?.ads_enabled !== 'boolean'
      || typeof data.ads_banner_enabled !== 'boolean'
      || typeof data.ads_native_enabled !== 'boolean') {
      configIssue = 'Invalid response'
      return null
    }
    configIssue = null
    return parseAdsConfig(data)
  } catch (err) {
    configIssue = controller?.signal.aborted ? 'Timed out'
      : err instanceof SyntaxError ? 'Invalid response' : 'Network error'
    return null
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function ensureAdsConfig() {
  const now = Date.now()
  if (!adsConfigEntry) {
    const stored = readStorageJson(ADS_CONFIG_CACHE_KEY)
    if (stored && stored.config && typeof stored.fetchedAt === 'number') {
      adsConfigEntry = { config: parseAdsConfig(stored.config), fetchedAt: stored.fetchedAt }
    }
  }
  if (isAdsConfigFresh(adsConfigEntry, now)) {
    return Promise.resolve(adsConfigEntry.config)
  }
  if (!adsConfigInFlight) {
    adsConfigInFlight = fetchAdsConfig()
      .then((config) => {
        if (config) {
          configFailures = 0
          adsConfigEntry = { config, fetchedAt: Date.now() }
          writeStorageJson(ADS_CONFIG_CACHE_KEY, adsConfigEntry)
        } else {
          configFailures += 1
        }
        return config
      })
      .finally(() => {
        adsConfigInFlight = null
      })
  }
  return adsConfigInFlight
}

// ── Native bridge (no-op-safe on web / older shells) ─────────────────────────
async function ensureNativeReady() {
  if (!isNativePlatform()) return false
  if (!nativeInitPromise) {
    nativeInitPromise = StartAds.initialize({})
      .then((res) => res?.ready === true)
      .catch(() => false)
    // Keep a failed init retryable on the next eligibility evaluation
    // instead of caching the failure for the whole session.
    nativeInitPromise.then((ready) => {
      if (!ready) nativeInitPromise = null
    })
  }
  return nativeInitPromise
}

async function nativeShow(format, placement, dark) {
  nativeRequestActive = true
  try {
    const res = format === 'native'
      ? await StartAds.showNative({ placement, dark: Boolean(dark) })
      : await StartAds.showBanner({ placement })
    return res?.shown === true
  } catch {
    return false
  }
}

async function hideAds() {
  panelVisible = false
  state.shownFormat = null
  state.shownPlacement = null
  emitSnapshot()
  if (!nativeRequestActive) return
  nativeRequestActive = false
  try {
    await StartAds.hideAll({})
  } catch {
    /* older shell without the ads plugin: nothing to hide */
  }
}

// ── Eligibility + evaluation ─────────────────────────────────────────────────
function computeEligibility() {
  const ctx = state.context
  const useFrame = inpagePushEnabled && !frameUnavailable
  if (!isNativePlatform() && !websiteLink && !useFrame) return { eligible: false, reason: 'Web ads off' }
  if (document.hidden) return { eligible: false, reason: 'In background' }
  if (blockingDialogs.size) return { eligible: false, reason: 'Dialog open' }
  if (!isEligibleAdsRoute(state.route)) return { eligible: false, reason: 'Ad-free page' }
  if (!ctx || ctx.eligible !== true) return { eligible: false, reason: 'Paused by screen' }
  if (!isValidAdsPlacement(ctx.placement)) return { eligible: false, reason: 'Invalid placement' }
  if (ctx.placement !== (state.route === '/about' ? 'about_page' : 'chat_list')) {
    return { eligible: false, reason: 'Changing screens' }
  }
  if (readAdsOptOut()) return { eligible: false, reason: 'Opted out' }
  // Wide screens hide ads because a conversation may be visible — except the
  // framed In-Page Push slot, which sits in-flow at the bottom of the list
  // pane (never overlaying the conversation pane), and the About page.
  const wideAllowed = websiteLink && state.route === '/about'
  if (!wideAllowed && !useFrame && !isMobileAdsViewport()) {
    return { eligible: false, reason: 'Wide screen' }
  }
  const formats = websiteAdsEnabled ? { banner: ctx.formats.banner, native: false } : ctx.formats
  return { eligible: true, placement: ctx.placement, dark: ctx.dark === true, formats }
}

function scheduleEvaluation(delay) {
  evaluationTimer = setTimeout(() => evaluateAds().catch(() => {}), delay)
}

function timeUntilConfigExpires() {
  return Math.max(0, adsConfigEntry.fetchedAt + ADS_CONFIG_TTL_MS - Date.now())
}

/**
 * Re-evaluate whether an ad may be on screen right now. Called on route
 * changes, host-screen context changes, viewport changes, and resume.
 * Every path that ends ineligible hides any visible ad first.
 */
export async function evaluateAds() {
  clearTimeout(evaluationTimer)
  evaluationTimer = null
  const token = ++evalToken
  const gate = computeEligibility()
  if (!gate.eligible) {
    await hideAds()
    return
  }

  const config = await ensureAdsConfig()
  // The world may have changed while the config loaded (user opened a chat,
  // a call started, route changed): re-check with a fresh token comparison.
  if (token !== evalToken) return
  const gateAfterConfig = computeEligibility()
  if (!gateAfterConfig.eligible) {
    await hideAds()
    return
  }

  if (config) {
    state.smartlinkUrl = config.smartlink_url || ''
    if (state.inpageZone !== (config.inpage_zone || '')) panelVisible = false
    state.inpageZone = config.inpage_zone || ''
  }

  const format = resolveAdsFormat({ config, formats: gateAfterConfig.formats })
  if (!format) {
    // Allow slow cold starts to recover while the screen is still open.
    // Only config requests retry early. SDK failures keep the 60s delay.
    const retryDelay = CONFIG_RETRY_DELAYS_MS[configFailures - 1] ?? AD_RETRY_DELAY_MS
    scheduleEvaluation(config ? timeUntilConfigExpires() : retryDelay)
    await hideAds()
    return
  }
  if (websiteAdsEnabled) {
    const nextFormat = inpagePushEnabled && !frameUnavailable ? 'inpage' : 'smartlink'
    // Never fall back to the Direct Link when build-time MONETAG_SMARTLINK was
    // explicitly disabled (keep Direct Link independent of In-Page Push).
    if (nextFormat === 'smartlink' && !websiteLink) {
      scheduleEvaluation(timeUntilConfigExpires())
      await hideAds()
      return
    }
    if (state.shownPlacement !== gateAfterConfig.placement || nextFormat !== 'inpage') panelVisible = false
    state.shownPlacement = gateAfterConfig.placement
    state.shownFormat = nextFormat
    emitSnapshot()
    scheduleEvaluation(timeUntilConfigExpires())
    return
  }
  if (IS_PLAY_BUILD && playAdsChoice() !== 'on') {
    state.shownPlacement = gateAfterConfig.placement
    state.shownFormat = 'consent'
    emitSnapshot()
    scheduleEvaluation(timeUntilConfigExpires())
    return
  }
  if (state.shownFormat === 'consent') {
    state.shownFormat = null
    emitSnapshot()
  }
  const fallback = resolveAdsFallbackFormat({
    config, formats: gateAfterConfig.formats, failedFormat: format,
  })
  if (state.shownFormat && state.shownPlacement === gateAfterConfig.placement
      && (state.shownFormat === format || state.shownFormat === fallback)) {
    scheduleEvaluation(timeUntilConfigExpires())
    return
  }

  const ready = await ensureNativeReady()
  if (token !== evalToken) return
  const gateReady = computeEligibility()
  if (!gateReady.eligible) {
    await hideAds()
    return
  }
  if (!ready) {
    scheduleEvaluation(AD_RETRY_DELAY_MS)
    return
  }

  // Preferred format first; one banner fallback after a native no-fill.
  let shownFormat = null
  if (await nativeShow(format, gateReady.placement, gateReady.dark)) {
    shownFormat = format
  } else if (token === evalToken && fallback && computeEligibility().eligible
      && await nativeShow(fallback, gateReady.placement, gateReady.dark)) {
    shownFormat = fallback
  }

  if (token !== evalToken) return
  if (!computeEligibility().eligible) {
    await hideAds()
    return
  }
  if (shownFormat) {
    state.shownFormat = shownFormat
    state.shownPlacement = gateReady.placement
    emitSnapshot()
    scheduleEvaluation(timeUntilConfigExpires())
  } else {
    scheduleEvaluation(AD_RETRY_DELAY_MS)
    await hideAds()
  }
}

// Keep the New Chat button and list in sync with the actual visible panel.
export function revealAdFrame() {
  if (state.shownFormat !== 'inpage' || frameUnavailable) return
  panelVisible = true
  emitSnapshot()
}

// A timeout, blocked script or dismissed panel ends this attempt. Re-run
// all gates before falling back to the separately configured Direct Link.
// A config refresh or resize must not keep requesting an empty frame.
export function dismissEmptyAdFrame() {
  if (state.shownFormat !== 'inpage') return
  frameUnavailable = true
  panelVisible = false
  emitSnapshot()
  evaluateAds().catch(() => {})
}

/** Called by the router sync effect on every navigation. */
export function setAdsRoute(pathname) {
  const next = String(pathname || '/')
  if (next === state.route) return
  state.route = next
  evaluateAds().catch(() => {})
}

/**
 * Called by host screens (chat list / about) to register their ad context:
 * { placement, eligible, dark, formats: { banner, native } } or null on
 * unmount. `eligible` must already account for private-content state
 * (open conversation, active call, blocking sheet) — the manager treats any
 * doubt as ineligible.
 */
export function setAdsContext(context) {
  if (!context?.eligible || state.context?.placement !== context.placement) frameUnavailable = false
  state.context = context
    ? {
        placement: context.placement,
        eligible: context.eligible === true,
        dark: context.dark === true,
        formats: {
          banner: context.formats?.banner === true,
          native: context.formats?.native === true,
        },
      }
    : null
  evaluateAds().catch(() => {})
}

/**
 * One-time wiring from the app shell: viewport + resume re-evaluation.
 * Deliberately does NOT fetch config or init the SDK here — that happens
 * lazily on the first eligible screen so cold start stays ad-free and fast.
 */
export function initAds() {
  if (initialized) return
  initialized = true
  if (typeof window === 'undefined' || (!isNativePlatform() && !websiteAdsEnabled)) return

  document.addEventListener('visibilitychange', () => evaluateAds().catch(() => {}))
  window.addEventListener('online', () => {
    if (evaluationTimer !== null && !state.shownFormat) evaluateAds().catch(() => {})
  })

  if (typeof window.matchMedia === 'function') {
    const query = window.matchMedia(MOBILE_ADS_QUERY)
    const onViewportChange = () => evaluateAds().catch(() => {})
    if (typeof query.addEventListener === 'function') {
      query.addEventListener('change', onViewportChange)
    } else if (typeof query.addListener === 'function') {
      query.addListener(onViewportChange)
    }
  }
}

/** Current remote ads-config snapshot (null until first successful fetch). */
export function getAdsConfigSnapshot() {
  return isAdsConfigFresh(adsConfigEntry) ? adsConfigEntry.config : null
}

/** Native debug diagnostics (debug builds only surface it in the UI badge). */
export async function fetchAdDebugState() {
  if (!isNativePlatform()) return null
  try {
    const debug = await StartAds.getAdDebugState({})
    return { ...debug, configPending: !!adsConfigInFlight, configFailures }
  } catch {
    return null
  }
}

/** Read the existing session only. Opening About's status panel must never request an ad. */
export async function readAdStatus() {
  const sdk = await fetchAdDebugState()
  const config = getAdsConfigSnapshot()
  let server = adsConfigInFlight ? 'Loading…' : configIssue ?? 'Not checked'
  if (config) {
    const formats = [config.ads_native_enabled && 'Cards', config.ads_banner_enabled && 'Banners']
    server = config.ads_enabled ? formats.filter(Boolean).join(' + ') || 'All formats off' : 'Ads off'
  }
  return {
    screen: computeEligibility().reason ?? 'Allowed',
    server,
    sdk,
  }
}

// Exported for tests/diagnostics; not used by product flows.
export const __adsTesting = {
  getState: () => state,
  resetConfigCacheForTests: () => {
    adsConfigEntry = null
    adsConfigInFlight = null
    configFailures = 0
    configIssue = null
    nativeInitPromise = null
  },
  ADS_CONFIG_TTL_MS,
  isCapacitorNative,
}
