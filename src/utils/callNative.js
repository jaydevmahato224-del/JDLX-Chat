import { Capacitor, registerPlugin } from '@capacitor/core'

// Native counterpart: android/.../CallBridgePlugin.java. No-op on the web.
const CallBridge = registerPlugin('CallBridge')

const isNative = () => typeof window !== 'undefined' && Capacitor?.isNativePlatform?.() === true

/** Keep the native decline/answer path and call UI preference usable while the WebView is dead. */
export async function configureNativeCalls({ token, userId, apiBaseUrl, fullScreenCallUi }) {
  if (!isNative() || !token) return
  try {
    const payload = { token, userId: String(userId ?? ''), apiBaseUrl: apiBaseUrl || '' }
    if (typeof fullScreenCallUi === 'boolean') {
      payload.fullScreenCallUi = fullScreenCallUi
    }
    await CallBridge.configure(payload)
  } catch (e) {
    console.warn('native call bridge configure failed:', e)
  }
}

export async function syncNativeCallNicknames(userId, nicknames) {
  if (!isNative() || !userId) return
  try {
    await CallBridge.setCallNicknames({ userId: String(userId), nicknames })
  } catch (e) {
    console.warn('native call nickname sync failed:', e)
  }
}

export async function syncNativeFullScreenCallUi(enabled) {
  if (!isNative()) return false
  try {
    await CallBridge.setFullScreenCallUi({ enabled: Boolean(enabled) })
    return true
  } catch (e) {
    console.warn('native full-screen call UI sync failed:', e)
    return false
  }
}

export async function clearNativeCalls({ keepNicknameSnapshot = false } = {}) {
  if (!isNative()) return
  try {
    await CallBridge.clear({ keepNicknameSnapshot })
  } catch (e) {
    console.warn('native call bridge clear failed:', e)
  }
}

export async function canUseNativeFullScreenIntent() {
  if (!isNative()) return false
  try {
    const result = await CallBridge.canUseFullScreenIntent()
    return result?.allowed === true
  } catch {
    return false
  }
}

export async function openNativeFullScreenIntentSettings() {
  if (!isNative()) return false
  try {
    await CallBridge.openFullScreenIntentSettings()
    return true
  } catch {
    return false
  }
}
