import { Capacitor, registerPlugin } from '@capacitor/core'

// Native counterpart: android/.../CallBridgePlugin.java. No-op on the web.
const CallBridge = registerPlugin('CallBridge')

const isNative = () => typeof window !== 'undefined' && Capacitor?.isNativePlatform?.() === true

/** Keep the native decline/answer path and call UI preference usable while the WebView is dead. */
export async function configureNativeCalls({ token, userId, apiBaseUrl, fullScreenCallUi, lockScreenCall, notificationPreview, chatTheme }) {
  if (!isNative() || !token) return
  try {
    const payload = { token, userId: String(userId ?? ''), apiBaseUrl: apiBaseUrl || '' }
    if (typeof fullScreenCallUi === 'boolean') {
      payload.fullScreenCallUi = fullScreenCallUi
    }
    if (typeof lockScreenCall === 'boolean') {
      payload.lockScreenCall = lockScreenCall
    }
    if (typeof notificationPreview === 'boolean') {
      payload.notificationPreview = notificationPreview
    }
    if (chatTheme === 'light' || chatTheme === 'dark') {
      payload.chatTheme = chatTheme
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

export async function syncNativeNotificationPreview(enabled) {
  if (!isNative()) return false
  try {
    await CallBridge.setNotificationPreview({ enabled: Boolean(enabled) })
    return true
  } catch {
    return false
  }
}

export async function syncNativeNotificationDisplayNames(userId, displayNames) {
  if (!isNative() || !userId) return
  try {
    await CallBridge.setNotificationDisplayNames({ userId: String(userId), displayNames })
  } catch {
    /* ignore older native shell */
  }
}

export async function syncNativeRoomCryptoKeys(userId, roomKeys) {
  if (!isNative() || !userId) return
  try {
    await CallBridge.setRoomCryptoKeys({ userId: String(userId), roomKeys })
  } catch {
    /* ignore older native shell */
  }
}

/**
 * Mirror the per-user locked room map to Android so background chat
 * notifications can hide sender, preview and Reply for locked chats.
 */
export async function syncNativeLockedRooms(userId, lockedRooms) {
  if (!isNative() || !userId) return
  try {
    await CallBridge.setLockedRooms({ userId: String(userId), lockedRooms })
  } catch {
    /* ignore older native shell */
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

/**
 * Keep the WebView call UI above the lock screen while a call is answered from
 * the native lock-screen call screen. MainActivity enables it from the call
 * deep link; JS releases it when the call ends.
 */
export async function setNativeCallLockScreenMode(enabled) {
  if (!isNative()) return
  try {
    await CallBridge.setCallLockScreenMode({ enabled: Boolean(enabled) })
  } catch {
    /* older native shell without lock-screen control ignores cleanly */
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

/**
 * Keep native system-PiP state in sync while a call is on screen: aspect
 * ratio follows the call type, PiP window actions follow the mic state.
 * No-op on web and on older shells without the PiP bridge method.
 */
export async function syncNativeCallPip({ active, isVideo, muted }) {
  if (!isNative()) return
  try {
    await CallBridge.syncCallPip({
      active: Boolean(active),
      isVideo: Boolean(isVideo),
      muted: Boolean(muted),
    })
  } catch {
    /* older native shell without PiP support ignores cleanly */
  }
}

export async function syncNativeVibePip(rect) {
  if (!isNative() || Capacitor.getPlatform() !== 'android') return
  try {
    await CallBridge.syncVibePip(rect || {})
  } catch {
    // Older APKs only implement call PiP.
  }
}

/**
 * Subscribe to native PiP lifecycle + window actions:
 * - onModeChanged(inPip): system PiP entered/left (floating call outside app)
 * - onAction('mute' | 'end'): PiP window action buttons
 * Returns an unsubscribe function. No-op on web.
 */
export async function subscribeNativePipEvents({ onModeChanged, onAction } = {}) {
  if (!isNative()) return () => {}
  const handles = []
  try {
    if (typeof onModeChanged === 'function') {
      handles.push(await CallBridge.addListener('pipModeChanged', (event) => {
        onModeChanged(event?.inPip === true)
      }))
    }
  } catch {
    /* older shell: no PiP events */
  }
  try {
    if (typeof onAction === 'function') {
      handles.push(await CallBridge.addListener('pipAction', (event) => {
        onAction(typeof event?.action === 'string' ? event.action : '')
      }))
    }
  } catch {
    /* older shell: no PiP actions */
  }
  return () => {
    handles.forEach((handle) => {
      try { handle?.remove?.() } catch { /* ignore */ }
    })
  }
}

export async function syncNativeActiveRoom({ roomId = null, isTeamUpdates = false } = {}) {
  if (!isNative()) return
  try {
    await CallBridge.setActiveRoom({
      roomId: roomId != null ? String(roomId) : '',
      isTeamUpdates: Boolean(isTeamUpdates),
    })
  } catch {
    /* older native shell without setActiveRoom ignores cleanly */
  }
}

export async function saveNativeRefreshToken(token) {
  if (!isNative() || !token) return false
  try {
    const result = await CallBridge.saveRefreshToken({ token: String(token) })
    return result?.saved !== false
  } catch {
    return false
  }
}

export async function readNativeRefreshTokenOrThrow() {
  if (!isNative()) return null
  const res = await CallBridge.getRefreshToken()
  return typeof res?.token === 'string' && res.token.trim() ? res.token.trim() : null
}

export async function getNativeRefreshToken() {
  if (!isNative()) return null
  try {
    return await readNativeRefreshTokenOrThrow()
  } catch {
    return null
  }
}

export async function clearNativeRefreshToken() {
  if (!isNative()) return
  try {
    await CallBridge.clearRefreshToken()
  } catch (e) {
    console.warn('native refresh token clear failed:', e)
  }
}
