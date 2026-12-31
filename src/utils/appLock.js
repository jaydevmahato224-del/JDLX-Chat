/**
 * App Lock — device-level PIN gate (+ optional biometric unlock) for JDLX Chat.
 *
 * Storage (localStorage, device-level by design — survives logout and
 * restarts so the lock protects whoever sits down at this device):
 *  - jdlx_app_lock_enabled:   'true' when the lock is on
 *  - jdlx_app_lock_pin_hash:  SHA-256 hex of `${salt}:${pin}` (never plaintext)
 *  - jdlx_app_lock_salt:      random per-PIN-set salt (hex)
 *  - jdlx_app_lock_biometric: 'true' when fingerprint/face unlock is allowed
 *  - jdlx_app_lock_last_active: epoch ms of the last active moment
 *
 * The unlocked flag is in-memory only: a fresh app load starts locked when
 * the lock is enabled. This is a privacy lock for a shared/glanced-at
 * device, not encryption — it does not protect chat data at rest, and
 * anyone who can clear this device's localStorage can bypass it.
 *
 * Biometric support comes from @aparajita/capacitor-biometric-auth loaded
 * lazily (native only); on web/PWA it simply reports unavailable and the
 * PIN remains the only credential. The previous plaintext key
 * `jdlx_app_lock_pin` is intentionally no longer read.
 */

const APP_LOCK_ENABLED_KEY = 'jdlx_app_lock_enabled'
const APP_LOCK_PIN_HASH_KEY = 'jdlx_app_lock_pin_hash'
const APP_LOCK_SALT_KEY = 'jdlx_app_lock_salt'
const APP_LOCK_BIOMETRIC_KEY = 'jdlx_app_lock_biometric'
const APP_LOCK_LAST_ACTIVE_KEY = 'jdlx_app_lock_last_active'
const APP_LOCK_FAILURES_KEY = 'jdlx_app_lock_failures'
const APP_LOCK_LOCKOUT_UNTIL_KEY = 'jdlx_app_lock_lockout_until'
const APP_LOCK_TIMEOUT_MS = 30000 // 30 seconds before re-lock
export const APP_LOCK_MAX_ATTEMPTS = 5
export const APP_LOCK_LOCKOUT_MS = 30000

export function getPinLockoutState() {
  const attempts = parseInt(storageGet(APP_LOCK_FAILURES_KEY) || '0', 10)
  const lockoutUntil = parseInt(storageGet(APP_LOCK_LOCKOUT_UNTIL_KEY) || '0', 10)
  return {
    attempts: Number.isFinite(attempts) && attempts > 0 ? attempts : 0,
    lockoutUntil: Number.isFinite(lockoutUntil) && lockoutUntil > Date.now() ? lockoutUntil : 0,
  }
}

export function recordPinFailure() {
  const cur = getPinLockoutState()
  if (cur.lockoutUntil > Date.now()) {
    return { attempts: 0, lockoutUntil: cur.lockoutUntil, lockedOut: true }
  }
  const next = cur.attempts + 1
  if (next >= APP_LOCK_MAX_ATTEMPTS) {
    const until = Date.now() + APP_LOCK_LOCKOUT_MS
    storageSet(APP_LOCK_FAILURES_KEY, '0')
    storageSet(APP_LOCK_LOCKOUT_UNTIL_KEY, String(until))
    return { attempts: 0, lockoutUntil: until, lockedOut: true }
  }
  storageSet(APP_LOCK_FAILURES_KEY, String(next))
  storageSet(APP_LOCK_LOCKOUT_UNTIL_KEY, null)
  return { attempts: next, lockoutUntil: 0, lockedOut: false }
}

export function resetPinLockout() {
  storageSet(APP_LOCK_FAILURES_KEY, null)
  storageSet(APP_LOCK_LOCKOUT_UNTIL_KEY, null)
}

let isUnlocked = false
let unlockListeners = []

function storageGet(key) {
  if (typeof window === 'undefined') return null
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function storageSet(key, value) {
  if (typeof window === 'undefined') return
  try {
    if (value == null) window.localStorage.removeItem(key)
    else window.localStorage.setItem(key, String(value))
  } catch {}
}

export function isAppLockEnabled() {
  return storageGet(APP_LOCK_ENABLED_KEY) === 'true'
}

export function setAppLockEnabled(enabled) {
  storageSet(APP_LOCK_ENABLED_KEY, enabled ? 'true' : 'false')
}

// ─── PIN (salted SHA-256; the plaintext PIN is never persisted) ─────────────

function getCrypto() {
  const c = typeof globalThis !== 'undefined' ? globalThis.crypto : null
  return c && c.subtle ? c : null
}

function randomSaltHex() {
  const c = getCrypto()
  const bytes = new Uint8Array(16)
  if (c && typeof c.getRandomValues === 'function') {
    c.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256)
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
}

async function hashPin(pin, salt) {
  const c = getCrypto()
  if (!c) throw new Error('Secure crypto is unavailable in this browser context')
  const data = new TextEncoder().encode(`${salt}:${pin}`)
  const digest = await c.subtle.digest('SHA-256', data)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Store a new PIN (4–6 digits). Regenerates the salt every time, so changing
 * the PIN also changes the stored hash even for the same digits.
 * Returns true on success, false for an invalid PIN format.
 */
export async function setAppLockPin(pin) {
  const clean = String(pin || '')
  if (!/^\d{4,6}$/.test(clean)) return false
  const salt = randomSaltHex()
  const hash = await hashPin(clean, salt)
  storageSet(APP_LOCK_SALT_KEY, salt)
  storageSet(APP_LOCK_PIN_HASH_KEY, hash)
  return true
}

/**
 * The stored PIN hash (hex), or null when no PIN is set. Kept under its
 * original name for compatibility — it never returns a plaintext PIN.
 */
export function getAppLockPin() {
  return storageGet(APP_LOCK_PIN_HASH_KEY)
}

export function hasAppLockPin() {
  return Boolean(getAppLockPin())
}

/** Remove the PIN, its salt, and the biometric preference (lock fully off). */
export function clearAppLockPin() {
  storageSet(APP_LOCK_PIN_HASH_KEY, null)
  storageSet(APP_LOCK_SALT_KEY, null)
  storageSet(APP_LOCK_BIOMETRIC_KEY, null)
}

export async function verifyAppLockPin(pin) {
  const storedHash = getAppLockPin()
  const salt = storageGet(APP_LOCK_SALT_KEY)
  if (!storedHash || !salt) return false
  let candidate
  try {
    candidate = await hashPin(String(pin || ''), salt)
  } catch {
    return false
  }
  if (candidate.length !== storedHash.length) return false
  let diff = 0
  for (let i = 0; i < candidate.length; i += 1) {
    diff |= candidate.charCodeAt(i) ^ storedHash.charCodeAt(i)
  }
  return diff === 0
}

// ─── Biometric preference ────────────────────────────────────────────────────

export function isBiometricUnlockEnabled() {
  return storageGet(APP_LOCK_BIOMETRIC_KEY) === 'true'
}

export function setBiometricUnlockEnabled(enabled) {
  storageSet(APP_LOCK_BIOMETRIC_KEY, enabled ? 'true' : 'false')
}

// ─── Lock state ──────────────────────────────────────────────────────────────

export function getLastActiveTime() {
  const parsed = parseInt(storageGet(APP_LOCK_LAST_ACTIVE_KEY) || '0', 10)
  return Number.isFinite(parsed) ? parsed : 0
}

export function setLastActiveTime(time) {
  storageSet(APP_LOCK_LAST_ACTIVE_KEY, String(time))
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

// ─── Biometric (native only, lazy-loaded plugin) ─────────────────────────────

let biometricModulePromise = null

async function loadBiometricAuth() {
  if (!biometricModulePromise) {
    biometricModulePromise = (async () => {
      const { Capacitor } = await import('@capacitor/core')
      if (!Capacitor.isNativePlatform()) return null
      // A Capacitor plugin is a Proxy. Resolving it directly as a Promise
      // invokes a fictitious native "then" method and can hang the PIN gate.
      // Resolve the module namespace and read the plugin synchronously.
      return import('@aparajita/capacitor-biometric-auth')
    })().catch(() => null)
  }
  return biometricModulePromise
}

/**
 * Whether this device can offer fingerprint/face unlock right now.
 * Always false on web/PWA, where the plugin is never loaded.
 */
export async function checkBiometricAvailable() {
  const BiometricAuth = (await loadBiometricAuth())?.BiometricAuth
  if (!BiometricAuth || typeof BiometricAuth.checkBiometry !== 'function') {
    return { available: false, biometryType: null }
  }
  try {
    const result = await BiometricAuth.checkBiometry()
    return {
      available: Boolean(result && result.isAvailable),
      biometryType: result?.biometryType || null,
    }
  } catch {
    return { available: false, biometryType: null }
  }
}

/**
 * Prompt for fingerprint/face unlock. Resolves true only when the OS
 * confirms a match; cancel/failure/unavailable all resolve false so the
 * caller can fall back to PIN entry. The device credential (system PIN)
 * is deliberately NOT an accepted fallback — the app PIN is the credential.
 */
export async function verifyBiometric(reason) {
  const BiometricAuth = (await loadBiometricAuth())?.BiometricAuth
  if (!BiometricAuth || typeof BiometricAuth.authenticate !== 'function') return false
  try {
    await BiometricAuth.authenticate({
      reason: reason || 'Unlock JDLX Chat',
      androidTitle: 'JDLX Chat',
      androidSubtitle: reason || 'Unlock JDLX Chat',
    })
    return true
  } catch {
    return false
  }
}

/** Legacy name kept for compatibility: same promise as verifyBiometric. */
export async function checkBiometric(reason) {
  return verifyBiometric(reason)
}
