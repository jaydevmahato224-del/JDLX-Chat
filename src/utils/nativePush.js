/**
 * Native (FCM) push for the packaged JDLX Chat Android app.
 *
 * The WebView has no Push API, so the web VAPID flow cannot run there. The app
 * registers with FCM through @capacitor/push-notifications and posts the device
 * token to /chat/push/device, scoped to the chat identity (never the storefront).
 * notifications/notification_service.py sends FCM messages with channel "chat".
 */
import { Capacitor } from '@capacitor/core'
import { PushNotifications } from '@capacitor/push-notifications'
import toast from 'react-hot-toast'
import { apiFetch } from './apiFetch'
import { isCapacitorNative } from '../config'
import { notificationDataUrl } from './notificationNavigation'
import { getAppPermissionsStatus, requestSingleAppPermission, waitForStartupPermissions } from './appPermissions'
import {
  getLiveNotificationTarget,
  readMutedRoomsFromStorage,
} from './liveNotificationContext'
import {
  filterDeliveredNotificationsForTarget,
  shouldSuppressForegroundPushNotification,
} from './pushNotificationHelpers'

const TOKEN_KEY = 'jdlx_chat_device_push_token'
let started = false
let listeners = []
// Invalidates an in-flight init when the user logs out before registration ends.
let initGeneration = 0
let activeUserId = ''
let syncedUserToken = ''
let reportInFlight = null
let pendingPushNavUrl = ''

export function consumePendingChatPushNav() {
  const url = pendingPushNavUrl
  pendingPushNavUrl = ''
  return url
}

async function clearNativePushListeners() {
  const current = listeners
  listeners = []
  await Promise.all(current.map(async (handle) => {
    try {
      await handle?.remove?.()
    } catch {
      /* listener already gone */
    }
  }))
}

function cacheToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token)
  } catch {
    /* storage unavailable — the token is still reported this session */
  }
}

function readCachedToken() {
  try {
    return localStorage.getItem(TOKEN_KEY) || ''
  } catch {
    return ''
  }
}

async function reportToken(token, { force = false } = {}) {
  if (!token) return false
  const syncKey = `${activeUserId}:${token}`
  if (!force && syncedUserToken === syncKey) return true
  if (reportInFlight && reportInFlight.key === syncKey) {
    return reportInFlight.promise
  }

  const run = (async () => {
    try {
      const res = await apiFetch('/chat/push/device', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token,
          device_type: Capacitor.getPlatform(),
          device_model: (navigator.userAgent || '').slice(0, 120),
          supports_rich_chat_push: true,
        }),
        timeoutMs: 15000
      })
      if (res.ok) {
        syncedUserToken = syncKey
        return true
      }
      return false
    } catch {
      return false
    } finally {
      if (reportInFlight?.promise === run) {
        reportInFlight = null
      }
    }
  })()

  reportInFlight = { key: syncKey, promise: run }
  return run
}

/** Re-report a cached token after login/account switch. No-op on the web. */
export async function syncChatPushToken({ force = false, userId = null } = {}) {
  if (!isCapacitorNative()) return false
  if (userId != null) {
    const nextId = String(userId)
    if (nextId !== activeUserId) {
      activeUserId = nextId
      syncedUserToken = ''
    }
  }
  const cached = readCachedToken()
  if (cached) {
    return reportToken(cached, { force })
  }
  return false
}

/** Remove this device from the signed-out chat account's push targets. */
export async function disableChatNativePush(explicitToken = '') {
  if (!isCapacitorNative()) return false
  // Allow the next login to register with FCM again, and drop this session's
  // listeners so re-registration cannot create duplicate handlers.
  initGeneration += 1
  started = false
  activeUserId = ''
  syncedUserToken = ''
  pendingPushNavUrl = ''
  await clearNativePushListeners()
  const token = readCachedToken()
  if (!token) return true
  try {
    const res = await apiFetch('/chat/push/device', {
      method: 'DELETE',
      headers: {
        'Content-Type': 'application/json',
        ...(explicitToken ? { Authorization: `Bearer ${explicitToken}` } : {}),
      },
      body: JSON.stringify({ token }),
      timeoutMs: 15000
    })
    if (res.ok) {
      // A rapid re-login may have cached a fresh token while this DELETE was in
      // flight; only clear the token that belonged to the signed-out session.
      try {
        if (readCachedToken() === token) localStorage.removeItem(TOKEN_KEY)
      } catch {
        /* ignore */
      }
    }
    return res.ok
  } catch {
    return false
  }
}

/** Remove any delivered tray notifications belonging to the currently opened room. */
export async function clearDeliveredNotificationsForTarget({ roomId = null, isTeamUpdates = false } = {}) {
  if (!isCapacitorNative()) return
  if (roomId == null && !isTeamUpdates) return
  try {
    const { notifications } = await PushNotifications.getDeliveredNotifications()
    const matching = filterDeliveredNotificationsForTarget(notifications, { roomId, isTeamUpdates })
    if (matching.length > 0) {
      await PushNotifications.removeDeliveredNotifications({ notifications: matching })
    }
  } catch {
    /* ignore platforms / OS states where delivered notifications cannot be enumerated */
  }
}

/**
 * Ask the backend whether it can send native (FCM) pushes at all.
 * Returns true/false, or null when the check itself could not run.
 */
async function getServerNativePushConfigured() {
  try {
    const res = await apiFetch('/chat/push/public-key', { timeoutMs: 10000 })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) return null
    const flag = json?.data?.native_enabled
    return typeof flag === 'boolean' ? flag : null
  } catch {
    return null
  }
}

/** Read-only snapshot of native push permission & cached token state. */
export async function getNativePushStatus() {
  if (!isCapacitorNative()) {
    return {
      supported: false,
      permission: 'unsupported',
      hasCachedToken: false,
      synced: false,
      serverConfigured: false,
    }
  }
  // The push plugin always reports granted on Android 12 and earlier,
  // even when the user disabled alerts in system settings.
  const permission = (await getAppPermissionsStatus()).notifications
  const cached = readCachedToken()
  const serverConfigured = await getServerNativePushConfigured()
  return {
    supported: true,
    permission,
    hasCachedToken: Boolean(cached),
    synced: Boolean(cached && syncedUserToken === `${activeUserId}:${cached}`),
    serverConfigured,
  }
}

/**
 * Explicit "Enable" action from settings.
 *
 * The web push/VAPID flow cannot work in the Android WebView, so the APK must
 * request the OS notification permission and register with FCM instead. This
 * is what the settings button calls on native; it never touches VAPID.
 */
export async function enableChatNativePush({ userId = null, requestPermission = true } = {}) {
  if (!isCapacitorNative()) {
    return { success: false, error: 'Device notifications are only available in the app.' }
  }
  try {
    await waitForStartupPermissions()

    let permission = (await getAppPermissionsStatus()).notifications
    if (permission !== 'granted' && requestPermission) {
      permission = (await requestSingleAppPermission('notifications')).notifications
    }
    if (permission !== 'granted') {
      return {
        success: false,
        denied: true,
        error: 'Notification permission denied. Allow notifications for JDLX Chat in Android settings.'
      }
    }
    const wasStarted = started
    await initChatNativePush({ userId })
    const cached = readCachedToken()
    if (cached) {
      const ok = await syncChatPushToken({ force: true, userId })
      if (!ok) {
        return { success: false, error: 'Could not register this device right now. Please try again.' }
      }
    } else if (wasStarted) {
      await PushNotifications.register()
    }
    return { success: true }
  } catch (err) {
    console.warn('[chat push] could not enable native notifications:', err)
    return { success: false, error: 'Could not enable device notifications.' }
  }
}

/** Background FCM setup must never re-prompt after a startup denial. */
export async function initChatNativePush({ userId = null } = {}) {
  if (!isCapacitorNative()) return
  if (userId != null) {
    const nextId = String(userId)
    if (nextId !== activeUserId) {
      activeUserId = nextId
      syncedUserToken = ''
    }
  }
  if (started) {
    // Already wired up for listeners: if permission was just granted or token
    // has not been synced for this account yet, ensure FCM registration runs.
    try {
      const permission = (await getAppPermissionsStatus()).notifications
      if (permission === 'granted') {
        const cached = readCachedToken()
        if (cached) {
          await reportToken(cached)
        } else {
          await PushNotifications.register()
        }
      }
    } catch {
      /* ignore */
    }
    return
  }
  const generation = ++initGeneration
  started = true

  try {
    await waitForStartupPermissions()

    const permission = (await getAppPermissionsStatus()).notifications
    if (permission !== 'granted') {
      // Allow a later retry if the user grants permission in settings.
      if (generation === initGeneration) started = false
      return
    }
    if (generation !== initGeneration) return

    listeners = [
      await PushNotifications.addListener('registration', ({ value }) => {
        cacheToken(value)
        reportToken(value, { force: true })
      }),
      await PushNotifications.addListener('registrationError', (err) => {
        console.warn('[chat push] FCM registration failed:', err)
      }),
      await PushNotifications.addListener('pushNotificationReceived', (notification) => {
        const data = notification?.data || {}
        if (generation !== initGeneration) return
        if (data.recipient_id != null && String(data.recipient_id) !== activeUserId) return
        if (data.type === 'incoming_call') {
          // The in-app call watcher already opens the ringing modal; wake it
          // immediately when the push lands in foreground.
          window.dispatchEvent(new CustomEvent('jdlx:incoming-call-push', { detail: data }))
          return
        }
        if (data.type === 'call_ended') {
          window.dispatchEvent(new CustomEvent('jdlx:call-ended-push', { detail: data }))
          return
        }
        const liveTarget = getLiveNotificationTarget()
        const mutedRooms = readMutedRoomsFromStorage()
        if (shouldSuppressForegroundPushNotification(notification, liveTarget, mutedRooms)) {
          clearDeliveredNotificationsForTarget({
            roomId: liveTarget.activeChatRoomId,
            isTeamUpdates: liveTarget.isViewingTeamUpdates,
          })
          return
        }
        const title = notification?.title || data.title || data.sender_name || 'JDLX Chat'
        const body = notification?.body || data.body || ''
        // FCM reserves the `message_type` data key, so the server sends it as
        // `chat_message_type`; fall back to the old key for older payloads.
        const messageType = typeof data.chat_message_type === 'string' && data.chat_message_type
          ? data.chat_message_type
          : (typeof data.message_type === 'string' ? data.message_type : 'text')
        if (body || data.cipher_message || data.has_media === '1') {
          const event = new CustomEvent('jdlx:foreground-push', {
            cancelable: true,
            detail: {
              title,
              body: body || 'Sent you a chat',
              url: typeof data.url === 'string' ? data.url : '',
              recipient_id: data.recipient_id ?? null,
              type: typeof data.type === 'string' ? data.type : '',
              room_id: data.room_id ?? null,
              message_id: data.message_id ?? null,
              sender_id: data.sender_id ?? null,
              sender_name: typeof data.sender_name === 'string' ? data.sender_name : '',
              sender_public_key: typeof data.sender_public_key === 'string' ? data.sender_public_key : '',
              cipher_message: typeof data.cipher_message === 'string' ? data.cipher_message : '',
              room_title: typeof data.room_title === 'string' ? data.room_title : '',
              is_group: data.is_group === '1' || data.is_group === true,
              message_type: messageType,
              has_media: data.has_media === '1' || data.has_media === true,
              open: typeof data.open === 'string' ? data.open : '',
            },
          })
          const notHandled = window.dispatchEvent(event)
          if (notHandled) {
            // While the workspace is mounting there is no preview/lock
            // policy available here. Never expose the raw chat payload.
            toast(data.type === 'chat_message' || data.cipher_message
              ? 'New chat message'
              : `${title}: ${body || 'Sent you a chat'}`, { duration: 5000 })
          }
        }
      }),
      await PushNotifications.addListener('pushNotificationActionPerformed', (action) => {
        const data = action?.notification?.data
        if (!data || generation !== initGeneration) return
        if (data.recipient_id != null && String(data.recipient_id) !== activeUserId) return
        const url = notificationDataUrl(data)
        pendingPushNavUrl = url
        window.dispatchEvent(new CustomEvent('jdlx:chat-push-nav', { detail: { url } }))
      })
    ]

    if (generation !== initGeneration) {
      await clearNativePushListeners()
      return
    }

    if (Capacitor.getPlatform() === 'android') {
      try {
        await PushNotifications.createChannel({
          id: 'chat',
          name: 'Chat messages',
          description: 'New messages and friend requests',
          importance: 4, // IMPORTANCE_HIGH
          visibility: 1, // VISIBILITY_PUBLIC
          vibration: true
        })
        await PushNotifications.createChannel({
          id: 'incoming_call',
          name: 'Incoming calls',
          description: 'Voice and video call alerts',
          importance: 4, // IMPORTANCE_HIGH: heads-up + sound
          visibility: 1, // VISIBILITY_PUBLIC (show caller on lock screen)
          vibration: true,
          lights: true,
          lightColor: '#22c55e'
        })
        await PushNotifications.createChannel({
          id: 'reconnect',
          name: 'Gentle Reconnect',
          description: 'Optional gentle reminders for quiet friend chats',
          importance: 3, // IMPORTANCE_DEFAULT
          visibility: 0 // VISIBILITY_PRIVATE (respects lock-screen privacy)
        })
        await PushNotifications.createChannel({
          id: 'capsule',
          name: 'Secret Message Capsules',
          description: 'Scheduled E2EE capsule unlock alerts',
          importance: 4, // IMPORTANCE_HIGH
          visibility: 0, // VISIBILITY_PRIVATE (never leaks message on lock screen)
          vibration: true,
          lights: true,
          lightColor: '#facc15'
        })
      } catch (err) {
        console.warn('[chat push] could not create notification channel:', err)
      }
    }

    if (generation !== initGeneration) {
      await clearNativePushListeners()
      return
    }
    await PushNotifications.register()
  } catch (err) {
    if (generation === initGeneration) {
      started = false
      await clearNativePushListeners()
    }
    console.warn('[chat push] native push unavailable:', err)
  }
}
