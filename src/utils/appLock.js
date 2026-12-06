import { Capacitor } from '@capacitor/core'

const APP_LOCK_ENABLED_KEY = 'jdlx_app_lock_enabled'
const APP_LOCK_PIN_KEY = 'jdlx_app_lock_pin'
const APP_LOCK_LAST_ACTIVE_KEY = 'jdlx_app_lock_last_active'
const APP_LOCK_TIMEOUT_MS = 30000 // 30 seconds before re-lock

let isUnlocked = false
let unlockListeners = []

export function isAppLockEnabled() {
  if (typeof window === 'undefined') return false
  try {
    return localStorage.getItem(APP_LOCK_ENABLED_KEY) === 'true'
  } catch {
    return false
  }
}

export function setAppLockEnabled(enabled) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(APP_LOCK_ENABLED_KEY, String(enabled))
  } catch {}
}

export function setAppLockPin(pin) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(APP_LOCK_PIN_KEY, pin)
  } catch {}
}

export function getAppLockPin() {
  if (typeof window === 'undefined') return null
  try {
    return localStorage.getItem(APP_LOCK_PIN_KEY)
  } catch {
    return null
  }
}

export function hasAppLockPin() {
  return Boolean(getAppLockPin())
}

export function verifyAppLockPin(pin) {
  const stored = getAppLockPin()
  return Boolean(stored && stored === pin)
}

export function getLastActiveTime() {
  if (typeof window === 'undefined') return 0
  try {
    return parseInt(localStorage.getItem(APP_LOCK_LAST_ACTIVE_KEY) || '0', 10)
  } catch {
    return 0
  }
}

export function setLastActiveTime(time) {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(APP_LOCK_LAST_ACTIVE_KEY, String(time))
  } catch {}
}

export function shouldShowAppLock() {
  if (!isAppLockEnabled()) return false
  if (!hasAppLockPin()) return false
  const lastActive = getLastActiveTime()
  const now = Date.now()
  if (now - lastActive > APP_LOCK_TIMEOUT_MS) return true
  return false
}

export function unlockAppLock() {
  isUnlocked = true
  setLastActiveTime(Date.now())
  unlockListeners.forEach((cb) => cb(true))
}

export function lockAppLock() {
  isUnlocked = false
  unlockListeners.forEach((cb) => cb(false))
}

export function isAppUnlocked() {
  return isUnlocked
}

export function onAppLockChange(cb) {
  unlockListeners.push(cb)
  return () => {
    unlockListeners = unlockListeners.filter((l) => l !== cb)
  }
}

/**
 * Check if the app should lock based on time since last active.
 * Call this on app resume/focus.
 */
export function checkAppLockOnResume() {
  if (!isAppLockEnabled()) return false
  if (!hasAppLockPin()) return false
  const lastActive = getLastActiveTime()
  const now = Date.now()
  if (now - lastActive > APP_LOCK_TIMEOUT_MS) {
    lockAppLock()
    return true
  }
  setLastActiveTime(now)
  return false
}

/**
 * Mark the app as active (user is interacting).
 */
export function markAppActive() {
  setLastActiveTime(Date.now())
  if (isUnlocked) {
    unlockListeners.forEach((cb) => cb(true))
  }
}

/**
 * Biometric check placeholder — works on native via Capacitor if a biometric
 * plugin is available; otherwise falls back to PIN.
 */
export async function checkBiometric() {
  if (!Capacitor.isNativePlatform()) return false
  try {
    // Attempt to use a biometric plugin if registered
    const Biometric = Capacitor.Plugins && Capacitor.Plugins.Biometric
    if (Biometric) {
      const result = await Biometric.verify()
      return Boolean(result && result.verified)
    }
  } catch {
    /* biometric not available */
  }
  return false
}
