import { registerPlugin, Capacitor } from '@capacitor/core'
import { useState, useEffect } from 'react'
import {
  BLUR_BLANK_DEBOUNCE_MS,
  shouldOverwriteClipboardForCaptureSource,
} from './screenProtectionHelpers.js'

// Native Capacitor plugin reference for hardware FLAG_SECURE on Android.
// Reuse any previously registered proxy across HMR/test bundles to avoid duplicate-registration warnings.
const PLUGIN_CACHE_KEY = Symbol.for('jdlx.capacitor.registeredPlugins')
let ScreenProtectionNative = null
try {
  const pluginCache = globalThis[PLUGIN_CACHE_KEY] || (globalThis[PLUGIN_CACHE_KEY] = new Map())
  ScreenProtectionNative = pluginCache.get('ScreenProtection') || null
  if (!ScreenProtectionNative) {
    ScreenProtectionNative = Capacitor?.Plugins?.ScreenProtection || registerPlugin('ScreenProtection')
    if (ScreenProtectionNative) pluginCache.set('ScreenProtection', ScreenProtectionNative)
  }
} catch (e) {
  // Graceful fallback on Web / browser
}

const STORAGE_KEY = 'jdlx_chat_screen_security'
const STEALTH_STORAGE_KEY = 'jdlx_chat_stealth_mode'

/**
 * Global app-wide Screenshot Protection / Screen Security is RETIRED:
 * screenshots are allowed throughout the app, and capture protection now
 * applies only per-chat / per-profile via room-forced reasons
 * (setRoomProtectionForced). Returning false here turns every legacy
 * global gate off coherently; a stored legacy 'true' is intentionally
 * ignored (one-way product migration — the settings toggle was removed).
 */
export function isScreenSecurityEnabled() {
  return false
}

/**
 * Returns whether Stealth Mode (Anti-Screenshot Mask) is enabled.
 * When enabled on desktop, messages have a frosted veil that reveals on hover.
 */
export function isStealthModeEnabled() {
  if (typeof window === 'undefined') return false
  try {
    const val = localStorage.getItem(STEALTH_STORAGE_KEY)
    return val === 'true'
  } catch {
    return false
  }
}

/**
 * Sets Stealth Mode preference.
 */
export function setStealthModeEnabled(enabled) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STEALTH_STORAGE_KEY, String(Boolean(enabled)))
  } catch {}
  if (enabled) {
    document.documentElement.classList.add('jdlx-stealth-active')
  } else {
    document.documentElement.classList.remove('jdlx-stealth-active')
  }
  notifySubscribers()
  window.dispatchEvent(new CustomEvent('jdlx_stealth_mode_changed', { detail: { enabled: Boolean(enabled) } }))
}

export function toggleStealthMode() {
  const current = isStealthModeEnabled()
  setStealthModeEnabled(!current)
  return !current
}

/**
 * Quit Mode — a privacy hide mode. Off by default.
 *
 * When ON, the app signals a "quit" state via the `jdlx-quit-mode-active`
 * class on <html> and shows a dismissible banner so the user can always
 * turn it back off. No chat, friend, message, or call business logic is
 * touched; this is purely a visual privacy affordance.
 */
const QUIT_MODE_STORAGE_KEY = 'jdlx_chat_quit_mode'

export function isQuitModeEnabled() {
  if (typeof window === 'undefined') return false
  try {
    const val = localStorage.getItem(QUIT_MODE_STORAGE_KEY)
    return val === 'true'
  } catch {
    return false
  }
}

export function setQuitModeEnabled(enabled) {
  if (typeof window === 'undefined') return false
  const next = Boolean(enabled)
  try {
    localStorage.setItem(QUIT_MODE_STORAGE_KEY, String(next))
  } catch {}
  if (next) {
    document.documentElement.classList.add('jdlx-quit-mode-active')
  } else {
    document.documentElement.classList.remove('jdlx-quit-mode-active')
  }
  notifyQuitModeSubscribers()
  window.dispatchEvent(new CustomEvent('jdlx_quit_mode_changed', { detail: { enabled: next } }))
  return next
}

export function toggleQuitMode() {
  const current = isQuitModeEnabled()
  setQuitModeEnabled(!current)
  return !current
}

const quitSubscribers = new Set()
function notifyQuitModeSubscribers() {
  const state = isQuitModeEnabled()
  quitSubscribers.forEach((cb) => {
    try { cb(state) } catch {}
  })
}

export function subscribeQuitMode(listener) {
  if (typeof listener !== 'function') return () => {}
  quitSubscribers.add(listener)
  listener(isQuitModeEnabled())
  return () => {
    quitSubscribers.delete(listener)
  }
}

/**
 * Sets Screenshot Protection preference and synchronizes active protection.
 */
export function setScreenSecurityEnabled(_enabled) {
  // Legacy setter kept for compatibility: the global preference is retired
  // (see isScreenSecurityEnabled), so this only persists 'false' and
  // re-syncs — room-forced protection reasons are unaffected.
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(STORAGE_KEY, 'false')
  } catch {}
  syncProtection()
  notifySubscribers()
  window.dispatchEvent(new CustomEvent('jdlx_screen_security_changed', { detail: { enabled: false } }))
}

// Active protection registry (tracks components requiring protection: 'chat_app', 'chat', 'profile', 'contact_profile', 'avatar_lightbox')
const activeReasons = new Set(['chat_app'])

// Per-chat forced protection: reasons like `room-<id>` for chats where the
// other participant (or this user) switched screenshot protection ON for
// that conversation. Room-forced protection applies regardless of the
// global Screenshot & Screen Security preference, because it represents
// the privacy expectation of the chat itself, not a device preference.
const roomForcedReasons = new Set()

// Effective capture protection: global preference (retired, always off)
// with active reasons, OR any room-forced reason (per-chat/per-profile).
function isCaptureProtectionActive() {
  return (isScreenSecurityEnabled() && activeReasons.size > 0) || roomForcedReasons.size > 0
}

let isNativeProtectionActive = false
let isWebListenersAttached = false
let isCaptureTriggered = false
let isWindowBlurred = false
let isBlurPaused = false
let blurPauseTimer = null
let blurDebounceTimer = null
let captureDismissTimer = null
let blankReleaseTimer = null
let blankHoldKind = null // 'blur' = held until focus returns, 'key' = held during region-select capture, null = auto-release
let keyHoldReleaseTimer = null
let nativeCaptureListenerAdded = false

/**
 * Native Android (APK): the ScreenProtectionPlugin fires 'screenCapture'
 * (Android 14+ ScreenCaptureCallback) the moment the user presses the system
 * screenshot gesture. FLAG_SECURE has already made the captured frame black.
 */
function attachNativeCaptureListener() {
  if (!Capacitor.isNativePlatform() || !ScreenProtectionNative || nativeCaptureListenerAdded) return
  try {
    nativeCaptureListenerAdded = true
    const pending = ScreenProtectionNative.addListener('screenCapture', () => {
      triggerCaptureProtection('android_system_capture')
    })
    // Reset flag on rejection so a transient startup failure can retry later.
    if (pending && typeof pending.catch === 'function') {
      pending.catch(() => {
        nativeCaptureListenerAdded = false
      })
    }
  } catch {
    nativeCaptureListenerAdded = false
  }
}

// ── BLANK CAPTURE SHIELD ─────────────────────────────────────────────
// The core guarantee: when a capture signal is detected, the whole page is
// blanked SYNCHRONOUSLY (class on <html>) BEFORE the OS actually grabs the
// frame (PrintScreen copies on key-up, snipping tools capture while the
// window is unfocused, region captures happen during the drag). Every
// captured frame therefore shows a blank page carrying only the
// "Protected by JDLX Security System" notice.
const BLANK_OVERLAY_ID = 'jdlx-blank-overlay'

function ensureBlankOverlay() {
  if (typeof document === 'undefined' || !document.body) return
  if (document.getElementById(BLANK_OVERLAY_ID)) return
  const el = document.createElement('div')
  el.id = BLANK_OVERLAY_ID
  el.setAttribute('aria-hidden', 'true')
  const card = document.createElement('div')
  card.className = 'jdlx-blank-card'

  const icon = document.createElement('div')
  icon.className = 'jdlx-blank-icon'
  icon.textContent = '🛡️'

  const title = document.createElement('p')
  title.className = 'jdlx-blank-title'
  title.textContent = 'Protected by JDLX Security System'

  const sub = document.createElement('p')
  sub.className = 'jdlx-blank-sub'
  sub.textContent = 'Screenshots & screen capture are restricted on this page'

  card.appendChild(icon)
  card.appendChild(title)
  card.appendChild(sub)
  el.appendChild(card)
  document.body.appendChild(el)
}

function activateBlank(kind) {
  if (typeof document === 'undefined') return
  ensureBlankOverlay()
  document.documentElement.classList.add('jdlx-blank-capture')
  if (kind) blankHoldKind = kind
}

function clearKeyHoldRelease() {
  if (keyHoldReleaseTimer) {
    clearTimeout(keyHoldReleaseTimer)
    keyHoldReleaseTimer = null
  }
}

function releaseBlank() {
  blankHoldKind = null
  clearKeyHoldRelease()
  if (blankReleaseTimer) {
    clearTimeout(blankReleaseTimer)
    blankReleaseTimer = null
  }
  if (typeof document === 'undefined') return
  document.documentElement.classList.remove('jdlx-blank-capture')
}

function scheduleBlankRelease(delayMs = 1200) {
  if (blankHoldKind === 'blur') return
  if (blankReleaseTimer) clearTimeout(blankReleaseTimer)
  blankReleaseTimer = setTimeout(() => {
    blankReleaseTimer = null
    blankHoldKind = null
    document.documentElement.classList.remove('jdlx-blank-capture')
  }, delayMs)
}

// Reactive subscriber system for React hooks
const subscribers = new Set()
function notifySubscribers() {
  const state = getShieldState()
  subscribers.forEach((cb) => {
    try { cb(state) } catch {}
  })
}

export function getShieldState() {
  const enabled = isScreenSecurityEnabled()
  const stealthMode = isStealthModeEnabled()
  const isProtected = isCaptureProtectionActive()
  const showShield = isProtected && (isCaptureTriggered || (isWindowBlurred && !isBlurPaused))
  return {
    enabled,
    stealthMode,
    isProtected,
    showShield,
    isCaptureTriggered,
    isWindowBlurred,
    blankActive: typeof document !== 'undefined' && document.documentElement.classList.contains('jdlx-blank-capture'),
    activeReasons: Array.from(activeReasons)
  }
}

/**
 * Dismisses privacy shield overlay and blank capture overlay on user click or resume.
 */
export function dismissShield() {
  cancelBlurDebounce()
  isCaptureTriggered = false
  isWindowBlurred = false
  if (captureDismissTimer) clearTimeout(captureDismissTimer)
  releaseBlank()
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('jdlx-window-blurred')
  }
  notifySubscribers()
}

function cancelBlurDebounce() {
  if (blurDebounceTimer) {
    clearTimeout(blurDebounceTimer)
    blurDebounceTimer = null
  }
}

/**
 * Restores blur blanking immediately after a paused system dialog/picker finishes.
 */
export function resumeBlurShield() {
  isBlurPaused = false
  if (blurPauseTimer) {
    clearTimeout(blurPauseTimer)
    blurPauseTimer = null
  }
}

/**
 * Pauses blur shield temporarily (e.g. when opening native OS file picker or permission dialogs)
 */
export function pauseBlurShield(durationMs = 5000) {
  cancelBlurDebounce()
  isBlurPaused = true
  isWindowBlurred = false
  releaseBlank()
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('jdlx-window-blurred')
  }
  notifySubscribers()
  if (blurPauseTimer) clearTimeout(blurPauseTimer)
  blurPauseTimer = setTimeout(() => {
    blurPauseTimer = null
    isBlurPaused = false
  }, durationMs)
}

/**
 * Runs an async permission prompt or OS picker while pausing blur-blanking
 * so system dialogs cannot blank the underlying app.
 */
export async function withBlurShieldPaused(fn, durationMs = 15000) {
  pauseBlurShield(durationMs)
  try {
    return await fn()
  } finally {
    resumeBlurShield()
  }
}

function updateNativeProtection(enable) {
  if (!Capacitor.isNativePlatform() || !ScreenProtectionNative) return
  try {
    if (enable && !isNativeProtectionActive) {
      Promise.resolve(ScreenProtectionNative.enable())
        .then(() => { isNativeProtectionActive = true })
        .catch(() => { isNativeProtectionActive = false })
    } else if (!enable && isNativeProtectionActive) {
      Promise.resolve(ScreenProtectionNative.disable())
        .then(() => { isNativeProtectionActive = false })
        .catch(() => { isNativeProtectionActive = true })
    }
  } catch {}
}

/**
 * Central capture response. Blanks FIRST (so the captured frame is blank with
 * "Protected by JDLX Security System" / "JDLX Privacy Shield Active").
 */
function triggerCaptureProtection(source = 'unknown', holdKind = null) {
  // 1) Blank page synchronously before OS grabs the frame
  activateBlank(holdKind || undefined)

  try { console.info('[JDLX Security] Screen capture blocked:', source) } catch {}

  // 2) Mark shield state for the React Privacy Shield page
  isCaptureTriggered = true
  notifySubscribers()

  // 3) Overwrite clipboard ONLY on actual capture signals (PrintScreen / Android ScreenCaptureCallback)
  if (shouldOverwriteClipboardForCaptureSource(source)) {
    try {
      if (navigator.clipboard?.writeText) {
        navigator.clipboard.writeText('🔒 JDLX Chat: Screenshots and captures of protected chats and profiles are restricted for privacy.').catch(() => {})
      }
    } catch {}
  }

  // 3b) Native capture attempt (Android ScreenCaptureCallback) is an
  // unambiguous signal: let the chat screen know so a protected chat can
  // alert the other participant. Web-side capture signals (PrintScreen
  // keydown etc.) deliberately do not dispatch — they are local-only.
  if (source === 'android_system_capture') {
    try {
      window.dispatchEvent(new CustomEvent('jdlx_screenshot_attempt', { detail: { at: Date.now() } }))
    } catch {}
  }

  // 4) Release blank page when appropriate
  if (!holdKind) {
    scheduleBlankRelease(1200)
  } else {
    if (blankReleaseTimer) {
      clearTimeout(blankReleaseTimer)
      blankReleaseTimer = null
    }
    if (holdKind === 'key') {
      clearKeyHoldRelease()
      keyHoldReleaseTimer = setTimeout(() => {
        keyHoldReleaseTimer = null
        blankHoldKind = null
        document.documentElement.classList.remove('jdlx-blank-capture')
      }, 10000)
    } else {
      clearKeyHoldRelease()
    }
  }

  if (captureDismissTimer) clearTimeout(captureDismissTimer)
  captureDismissTimer = setTimeout(() => {
    isCaptureTriggered = false
    notifySubscribers()
  }, 4000)
}

function isPrintScreenEvent(e) {
  return (
    e.key === 'PrintScreen' ||
    e.key === 'Snapshot' ||
    e.key === 'F13' ||
    e.code === 'PrintScreen' ||
    e.keyCode === 44 ||
    e.which === 44
  )
}

function handleKeyDown(e) {
  if (!isCaptureProtectionActive()) return

  const isPrintScreen = isPrintScreenEvent(e)

  const isInstantCaptureShortcut =
    ((e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === 'S' || e.key === 's' || e.key === '3')) ||
    (e.altKey && isPrintScreen) ||
    ((e.metaKey || e.ctrlKey) && isPrintScreen)

  const isRegionCaptureShortcut =
    (e.metaKey || e.ctrlKey) && e.shiftKey && (e.key === '4' || e.key === '5')

  const isPrintShortcut = (e.metaKey || e.ctrlKey) && (e.key === 'p' || e.key === 'P')

  if (blankHoldKind === 'key' && !isPrintScreen && !isInstantCaptureShortcut && !isRegionCaptureShortcut && !isPrintShortcut) {
    releaseBlank()
  }

  if (isPrintScreen || isInstantCaptureShortcut || isRegionCaptureShortcut || isPrintShortcut) {
    try {
      e.preventDefault()
      e.stopPropagation()
    } catch {}
    const source = isPrintScreen
      ? 'printscreen'
      : isPrintShortcut
        ? 'print'
        : isRegionCaptureShortcut
          ? 'region_capture'
          : 'capture_shortcut'
    triggerCaptureProtection(source, isRegionCaptureShortcut ? 'key' : null)
  }
}

function handleMouseUp() {
  if (blankHoldKind !== 'key' || isBlurPaused) return
  clearKeyHoldRelease()
  keyHoldReleaseTimer = setTimeout(() => {
    keyHoldReleaseTimer = null
    blankHoldKind = null
    document.documentElement.classList.remove('jdlx-blank-capture')
  }, 450)
}

function handleKeyUp(e) {
  if (!isCaptureProtectionActive()) return
  if (!isPrintScreenEvent(e)) return
  try {
    e.preventDefault()
    e.stopPropagation()
  } catch {}
  triggerCaptureProtection('printscreen')
}

function triggerBlurBlank(reason = 'blur') {
  if (!isCaptureProtectionActive() || isBlurPaused) return
  if (isWindowBlurred) return
  cancelBlurDebounce()
  blurDebounceTimer = setTimeout(() => {
    blurDebounceTimer = null
    if (!isCaptureProtectionActive() || isBlurPaused) return
    if (reason === 'window_blur' && typeof document !== 'undefined' && typeof document.hasFocus === 'function' && document.hasFocus()) {
      return
    }
    if (reason === 'visibility_hidden' && typeof document !== 'undefined' && !document.hidden) {
      return
    }
    isWindowBlurred = true
    if (typeof document !== 'undefined') {
      document.documentElement.classList.add('jdlx-window-blurred')
    }
    // Blur/visibility only hides the screen visually; it never overwrites the user's clipboard.
    activateBlank('blur')
    notifySubscribers()
  }, BLUR_BLANK_DEBOUNCE_MS)
}

function handleWindowBlur() {
  // Android FLAG_SECURE already protects native windows while OS/permission dialogs borrow focus.
  if (Capacitor.isNativePlatform() && isNativeProtectionActive) return
  triggerBlurBlank('window_blur')
}

function handleWindowFocus() {
  cancelBlurDebounce()
  isWindowBlurred = false
  isCaptureTriggered = false
  releaseBlank()
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('jdlx-window-blurred')
  }
  notifySubscribers()
}

function handleVisibilityChange() {
  if (typeof document === 'undefined') return
  if (document.hidden) {
    triggerBlurBlank('visibility_hidden')
  } else {
    handleWindowFocus()
  }
}

function attachWebListeners() {
  if (typeof window === 'undefined' || isWebListenersAttached) return
  isWebListenersAttached = true
  window.addEventListener('keydown', handleKeyDown, true)
  window.addEventListener('keyup', handleKeyUp, true)
  window.addEventListener('blur', handleWindowBlur)
  window.addEventListener('focus', handleWindowFocus)
  window.addEventListener('mouseup', handleMouseUp, true)
  document.addEventListener('visibilitychange', handleVisibilityChange)
  ensureBlankOverlay()
}

function detachWebListeners() {
  if (typeof window === 'undefined' || !isWebListenersAttached) return
  isWebListenersAttached = false
  cancelBlurDebounce()
  window.removeEventListener('keydown', handleKeyDown, true)
  window.removeEventListener('keyup', handleKeyUp, true)
  window.removeEventListener('blur', handleWindowBlur)
  window.removeEventListener('focus', handleWindowFocus)
  window.removeEventListener('mouseup', handleMouseUp, true)
  document.removeEventListener('visibilitychange', handleVisibilityChange)
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('jdlx-window-blurred')
  }
  releaseBlank()
}

/**
 * Synchronize the current protection state across Native Android (FLAG_SECURE) and Web.
 */
export function syncProtection() {
  if (typeof window === 'undefined') return
  const shouldProtect = isCaptureProtectionActive()

  if (shouldProtect) {
    document.documentElement.classList.add('jdlx-screen-protected-window')
    updateNativeProtection(true)
    attachWebListeners()
    attachNativeCaptureListener()
  } else {
    document.documentElement.classList.remove('jdlx-screen-protected-window')
    document.documentElement.classList.remove('jdlx-window-blurred')
    releaseBlank()
    updateNativeProtection(false)
    detachWebListeners()
    isCaptureTriggered = false
    isWindowBlurred = false
  }

  notifySubscribers()
}

/**
 * Acquire screenshot protection for a given reason (e.g., 'chat', 'profile', 'avatar_lightbox').
 * Returns a cleanup function that releases the protection.
 */
export function protectScreen(reason) {
  if (!reason) return () => {}
  activeReasons.add(reason)
  syncProtection()
  return () => {
    unprotectScreen(reason)
  }
}

/**
 * Release screenshot protection for a given reason.
 */
export function unprotectScreen(reason) {
  if (!reason) return
  activeReasons.delete(reason)
  syncProtection()
}

/**
 * Returns a list of currently active reasons.
 */
export function getActiveProtectionReasons() {
  return Array.from(activeReasons)
}

/**
 * Force (or release) screenshot protection for a specific chat room,
 * independent of the global Screenshot & Screen Security preference.
 * While any room is forced, the same native FLAG_SECURE + web shield
 * machinery engages exactly as for the global preference.
 */
export function setRoomProtectionForced(reason, forced) {
  if (!reason) return
  if (forced) roomForcedReasons.add(reason)
  else roomForcedReasons.delete(reason)
  syncProtection()
}

export function getRoomForcedReasons() {
  return Array.from(roomForcedReasons)
}

/**
 * React hook to subscribe to the live screenshot shield state.
 */
export function useScreenProtectionState() {
  const [state, setState] = useState(() => getShieldState())

  useEffect(() => {
    const handler = (nextState) => setState({ ...nextState })
    subscribers.add(handler)
    handler(getShieldState())
    return () => {
      subscribers.delete(handler)
    }
  }, [])

  return state
}

/**
 * React hook to automatically acquire and release protection with component lifecycle.
 */
export function useScreenProtection(reason, isActive = true) {
  useEffect(() => {
    if (!isActive || !reason) return
    const cleanup = protectScreen(reason)
    return () => {
      cleanup()
    }
  }, [reason, isActive])
}

/**
 * Common event handlers to prevent context menu and dragging on protected media/avatars.
 */
export const protectedMediaProps = {
  onContextMenu: (e) => {
    e.preventDefault()
    e.stopPropagation()
    return false
  },
  onDragStart: (e) => {
    e.preventDefault()
    e.stopPropagation()
    return false
  },
  draggable: false,
}

// Auto-initialize protection on load if enabled
if (typeof window !== 'undefined') {
  syncProtection()
  if (isStealthModeEnabled()) {
    document.documentElement.classList.add('jdlx-stealth-active')
  }
}
