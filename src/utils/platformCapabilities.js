import { API_BASE_URL, isCapacitorNative } from '../config'
import { PLAY_LISTING, IS_PLAY_BUILD } from './androidDistribution.js'
import { IOS_THEME_LOCK_NOTICE, isIOSDevice } from './iosPlatformHelpers.js'

export { IOS_THEME_LOCK_NOTICE, isIOSDevice }

export const APP_ONLY_MESSAGE =
  'This feature is not available on the website. Please use our app for a better experience.'

export function getClientPlatform() {
  return isCapacitorNative() ? 'apk' : 'web'
}

export function getAppDownloadUrl() {
  if (IS_PLAY_BUILD) return PLAY_LISTING
  const cleanApiBase = String(API_BASE_URL || '').replace(/\/+$/, '')
  return `${cleanApiBase}/chat/download/apk`
}

/**
 * Capability matrix separating full Android APK native capabilities from
 * features restricted/unsupported in web browsers.
 */
export function getCapabilityStatus(capabilityKey) {
  if (isCapacitorNative()) {
    return { supported: true, platform: 'apk', reason: '' }
  }

  switch (capabilityKey) {
    case 'reconnect_lockscreen_actions':
    case 'hardware_screen_shield':
    case 'walkie_talkie_ptt':
    case 'memories_offline_vault':
      return {
        supported: false,
        platform: 'web',
        reason: APP_ONLY_MESSAGE,
      }
    case 'capsule_unlock_alarm':
    case 'reconnect_push': {
      const browserPushSupported =
        typeof window !== 'undefined'
        && 'serviceWorker' in navigator
        && 'PushManager' in window
        && 'Notification' in window
      if (browserPushSupported) {
        return { supported: true, platform: 'web', reason: '' }
      }
      return {
        supported: false,
        platform: 'web',
        reason: APP_ONLY_MESSAGE,
      }
    }
    default:
      return { supported: true, platform: 'web', reason: '' }
  }
}

/**
 * Safe link opener used after Privacy Shield review.
 * On APK uses @capacitor/browser Custom Tab; on web uses window.open with noopener.
 */
export async function openSafeExternalUrl(rawUrl) {
  const url = String(rawUrl || '').trim()
  if (!/^https?:\/\//i.test(url)) return false

  if (isCapacitorNative()) {
    try {
      const { Browser } = await import('@capacitor/browser')
      if (Browser?.open) {
        await Browser.open({ url })
        return true
      }
    } catch {
      /* fall through to window.open */
    }
  }

  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer')
    return true
  }
  return false
}
