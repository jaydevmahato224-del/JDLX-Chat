import { Capacitor, registerPlugin } from '@capacitor/core'
import { withBlurShieldPaused } from './screenProtection'
import { retryDeniedAccess } from './permissionRecovery'

// Native counterpart: android/.../AppPermissionsPlugin.java. No-op on Web.
const AppPermissions = registerPlugin('AppPermissions')

const isNative = () => typeof window !== 'undefined' && Capacitor?.isNativePlatform?.() === true

let startupPromise = null

const WEB_FALLBACK_STATUS = {
  contacts: 'unsupported',
  microphone: 'prompt',
  camera: 'prompt',
  notifications: 'prompt',
  fullScreenIntent: true
}

// An unavailable Android bridge cannot confirm special access.
const NATIVE_UNKNOWN_STATUS = { ...WEB_FALLBACK_STATUS, fullScreenIntent: null }

/**
 * Request startup Android permissions once per launch using a single shared
 * promise so other startup hooks (e.g. FCM registration) never fire a colliding
 * Android permission dialog on top of this one.
 */
export function ensureStartupPermissions({ force = false } = {}) {
  if (!isNative()) {
    return Promise.resolve({ ...WEB_FALLBACK_STATUS })
  }
  if (!force && startupPromise) {
    return startupPromise
  }

  const run = (async () => {
    try {
      const status = await withBlurShieldPaused(
        () => AppPermissions.requestStartupPermissions({ force }),
        15000
      )
      return status || { ...NATIVE_UNKNOWN_STATUS }
    } catch (err) {
      console.warn('[permissions] startup permission prompt failed:', err)
      return await getAppPermissionsStatus()
    }
  })()

  if (!force) {
    startupPromise = run
  }
  return run
}

/** Wait for the app-open permission dialog chain before firing follow-up native prompts. */
export async function waitForStartupPermissions() {
  if (!isNative()) return null
  try {
    return await ensureStartupPermissions()
  } catch {
    return null
  }
}

export async function getAppPermissionsStatus() {
  if (!isNative()) return { ...WEB_FALLBACK_STATUS }
  try {
    return (await AppPermissions.getStatus()) || { ...NATIVE_UNKNOWN_STATUS }
  } catch (err) {
    console.warn('[permissions] status check failed:', err)
    return { ...NATIVE_UNKNOWN_STATUS }
  }
}

export async function requestSingleAppPermission(alias) {
  if (!isNative()) return { ...WEB_FALLBACK_STATUS }
  await waitForStartupPermissions()
  try {
    const status = await withBlurShieldPaused(
      () => AppPermissions.requestPermission({ alias }),
      15000
    )
    return status || (await getAppPermissionsStatus())
  } catch (err) {
    console.warn(`[permissions] request for ${alias} failed:`, err)
    return await getAppPermissionsStatus()
  }
}

// The Capacitor WebView forwards these same capture requests to Android.
// Avoid a second native prompt and preserve the tap on mobile browsers.
export async function captureOnce(constraints, isCurrent) {
  if (isNative()) await waitForStartupPermissions()
  if (isCurrent && !isCurrent()) throw new DOMException('Capture cancelled', 'AbortError')
  const stream = await withBlurShieldPaused(() => navigator.mediaDevices.getUserMedia(constraints))
  if (isCurrent && !isCurrent()) {
    stream.getTracks().forEach(track => track.stop())
    throw new DOMException('Capture cancelled', 'AbortError')
  }
  return stream
}

export function requestCapture(constraints, options) {
  const kind = constraints.video ? (constraints.audio ? 'video' : 'camera') : 'microphone'
  return retryDeniedAccess(() => captureOnce(constraints, options?.isCurrent), kind, options)
}

export async function openNativeAppSettings() {
  if (!isNative()) return false
  try {
    await AppPermissions.openAppSettings()
    return true
  } catch (err) {
    console.warn('[permissions] open settings failed:', err)
    return false
  }
}
