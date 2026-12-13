/**
 * Preference store for the WhatsApp-style full-screen incoming call UI.
 *
 * Defaults to ON (true). When switched OFF, incoming calls fall back to
 * notification-only alerts (native notification without full-screen takeover on
 * Android APK, and compact floating alert card inside the app/PWA).
 */
export const FULLSCREEN_CALL_UI_KEY = 'jdlx_chat_fullscreen_call_ui'
export const FULLSCREEN_CALL_UI_EVENT = 'jdlx:fullscreen-call-ui-changed'

/**
 * Lock-screen incoming calls.
 *
 * Defaults to OFF. When OFF, incoming calls do not take over the lock screen
 * (they arrive as in-app / notification alerts only). When ON, calls may show
 * a full-screen call screen on the lock screen, subject to the native
 * full-screen-intent permission and the full-screen call UI preference.
 */
export const LOCK_SCREEN_CALL_KEY = 'jdlx_chat_lock_screen_call'
export const LOCK_SCREEN_CALL_EVENT = 'jdlx:lock-screen-call-changed'

// Only initial Android setup should open the permission modal. A device
// that loses access later still needs a way to repair it from Settings.
export function nativeFullScreenAlertMode(status, fullScreenCallUi) {
  if (!fullScreenCallUi) return 'fullscreen_off'
  if (status?.fullScreenIntent !== false) return null
  return status.fullScreenSetupCompleted ? 'native_fullscreen_revoked' : 'native_fullscreen'
}

export function getNativeFullScreenSettingsAction(status) {
  if (status?.fullScreenIntent !== false) return null
  if (status.fullScreenSetupCompleted) {
    return {
      isRevoked: true,
      bannerLabel: 'Android full-screen access is off',
      buttonLabel: 'Full-Screen Call Alerts (Settings)',
      cta: 'Settings',
    }
  }
  return {
    isRevoked: false,
    bannerLabel: 'Allow lock-screen call alerts',
    buttonLabel: 'Allow Lock-Screen Full-Screen Calls (Android Settings)',
    cta: 'Allow',
  }
}

function resolveStorage(explicitStorage) {
  if (explicitStorage !== undefined) return explicitStorage
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

export function isFullScreenCallUiEnabled(explicitStorage) {
  const storage = resolveStorage(explicitStorage)
  if (!storage) return true
  try {
    const raw = storage.getItem(FULLSCREEN_CALL_UI_KEY)
    if (raw === null || raw === undefined || raw === '') return true
    return raw !== 'false' && raw !== '0'
  } catch {
    return true
  }
}

export function setFullScreenCallUiEnabled(enabled, { storage: explicitStorage, win: explicitWin } = {}) {
  const next = Boolean(enabled)
  const storage = resolveStorage(explicitStorage)
  if (storage) {
    try {
      storage.setItem(FULLSCREEN_CALL_UI_KEY, next ? 'true' : 'false')
    } catch {
      /* ignore quota/private-mode errors */
    }
  }
  const targetWin = explicitWin !== undefined
    ? explicitWin
    : (typeof window !== 'undefined' ? window : null)
  if (targetWin && typeof targetWin.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    try {
      targetWin.dispatchEvent(new CustomEvent(FULLSCREEN_CALL_UI_EVENT, { detail: { enabled: next } }))
    } catch {
      /* ignore */
    }
  }
  return next
}

export function subscribeFullScreenCallUi(listener, explicitWin) {
  if (typeof listener !== 'function') return () => {}
  const targetWin = explicitWin !== undefined
    ? explicitWin
    : (typeof window !== 'undefined' ? window : null)
  if (!targetWin || typeof targetWin.addEventListener !== 'function') return () => {}

  const onCustom = (event) => {
    if (typeof event?.detail?.enabled === 'boolean') {
      listener(event.detail.enabled)
    } else {
      listener(isFullScreenCallUiEnabled())
    }
  }
  const onStorage = (event) => {
    if (!event?.key || event.key === FULLSCREEN_CALL_UI_KEY) {
      listener(isFullScreenCallUiEnabled())
    }
  }

  targetWin.addEventListener(FULLSCREEN_CALL_UI_EVENT, onCustom)
  targetWin.addEventListener('storage', onStorage)
  return () => {
    targetWin.removeEventListener(FULLSCREEN_CALL_UI_EVENT, onCustom)
    targetWin.removeEventListener('storage', onStorage)
  }
}

export function isLockScreenCallEnabled(explicitStorage) {
  const storage = resolveStorage(explicitStorage)
  if (!storage) return false
  try {
    const raw = storage.getItem(LOCK_SCREEN_CALL_KEY)
    if (raw === null || raw === undefined || raw === '') return false
    return raw === 'true' || raw === '1'
  } catch {
    return false
  }
}

export function setLockScreenCallEnabled(enabled, { storage: explicitStorage, win: explicitWin } = {}) {
  const next = Boolean(enabled)
  const storage = resolveStorage(explicitStorage)
  if (storage) {
    try {
      storage.setItem(LOCK_SCREEN_CALL_KEY, next ? 'true' : 'false')
    } catch {
      /* ignore quota/private-mode errors */
    }
  }
  const targetWin = explicitWin !== undefined
    ? explicitWin
    : (typeof window !== 'undefined' ? window : null)
  if (targetWin && typeof targetWin.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    try {
      targetWin.dispatchEvent(new CustomEvent(LOCK_SCREEN_CALL_EVENT, { detail: { enabled: next } }))
    } catch {
      /* ignore */
    }
  }
  return next
}

export function subscribeLockScreenCall(listener, explicitWin) {
  if (typeof listener !== 'function') return () => {}
  const targetWin = explicitWin !== undefined
    ? explicitWin
    : (typeof window !== 'undefined' ? window : null)
  if (!targetWin || typeof targetWin.addEventListener !== 'function') return () => {}

  const onCustom = (event) => {
    if (typeof event?.detail?.enabled === 'boolean') {
      listener(event.detail.enabled)
    } else {
      listener(isLockScreenCallEnabled())
    }
  }
  const onStorage = (event) => {
    if (!event?.key || event.key === LOCK_SCREEN_CALL_KEY) {
      listener(isLockScreenCallEnabled())
    }
  }

  targetWin.addEventListener(LOCK_SCREEN_CALL_EVENT, onCustom)
  targetWin.addEventListener('storage', onStorage)
  return () => {
    targetWin.removeEventListener(LOCK_SCREEN_CALL_EVENT, onCustom)
    targetWin.removeEventListener('storage', onStorage)
  }
}

export function getFullScreenCallUiPlatformHint({
  enabled = true,
  isNative = false,
  isIOS = false,
} = {}) {
  if (!enabled) {
    return 'Notification-only mode active: incoming calls show a compact alert & notification without full-screen takeover.'
  }
  if (isNative) {
    return 'WhatsApp-style full-screen call screen over lock screen & in-app. Turn off for notification-only alerts.'
  }
  if (isIOS) {
    return 'Shows full-screen inside the app when open. iOS Safari/PWA delivers a push notification first while backgrounded.'
  }
  return 'Shows full-screen while the app/PWA is open; when backgrounded, tapping the push notification opens the full-screen call.'
}
