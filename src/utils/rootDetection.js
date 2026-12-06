import { Capacitor } from '@capacitor/core'

/**
 * Root / Jailbreak detection.
 *
 * JavaScript-only checks are limited; this utility provides heuristics that
 * work without native code, plus a hook for a native Capacitor plugin to be
 * wired in later (e.g. a RootBeer-style plugin).
 */
const EMULATOR_INDICATORS = [
  'goldfish',
  'ranchu',
  'sdk_gphone',
  'emulator',
  'android-sdk',
]

/**
 * Check the user agent for emulator/rooted device signatures.
 */
function checkUserAgent() {
  if (typeof navigator === 'undefined') return []
  const ua = (navigator.userAgent || '').toLowerCase()
  const hits = []
  EMULATOR_INDICATORS.forEach((ind) => {
    if (ua.includes(ind)) hits.push(`emulator:${ind}`)
  })
  return hits
}

/**
 * Attempt to detect root via Capacitor native plugin (if registered).
 * Returns null if no native plugin is available.
 */
async function checkNativeRoot() {
  if (!Capacitor.isNativePlatform()) return null
  try {
    // @ts-ignore — native plugin may be registered at runtime
    const RootDetection = Capacitor.Plugins && Capacitor.Plugins.RootDetection
    if (RootDetection) {
      const result = await RootDetection.isRooted()
      return Boolean(result && result.rooted)
    }
  } catch {
    /* native root detection not available */
  }
  return null
}

/**
 * Run root detection. Returns an object with:
 *  - rooted: boolean (true if any check indicates root)
 *  - reasons: string[] describing what triggered the detection
 *  - method: 'native' | 'js' | 'unknown'
 */
export async function detectRootedDevice() {
  const reasons = []

  // 1. Native plugin check (most reliable)
  const nativeResult = await checkNativeRoot()
  if (nativeResult === true) {
    return { rooted: true, reasons: ['native_root_detection'], method: 'native' }
  }

  // 2. JavaScript heuristics
  const uaHits = checkUserAgent()
  reasons.push(...uaHits)

  const rooted = reasons.length > 0
  return {
    rooted,
    reasons,
    method: rooted ? 'js' : 'none',
  }
}

/**
 * Check if the device is rooted (convenience wrapper).
 */
export async function isDeviceRooted() {
  const result = await detectRootedDevice()
  return result.rooted
}
