// Web Push (VAPID) for the standalone JDLX Chat app.
//
// Chat identities are separate from the storefront, so subscriptions are posted
// to /api/chat/push/subscribe and stored per chat user. This keeps working
// while the app is closed because the push handler lives in public/sw.js.
import { apiFetch } from './apiFetch'
import { withBlurShieldPaused } from './screenProtection'

let cachedPublicKey = null

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4)
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/')
  const raw = window.atob(base64)
  const out = new Uint8Array(raw.length)
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i)
  return out
}

// A subscription is bound to the VAPID key it was created with; the browser
// exposes that key as `options.applicationServerKey`. Compare bytes so a
// rotated server key is detected instead of silently reusing a dead
// subscription (which the provider rejects with VapidPkHashMismatch).
function hasApplicationServerKey(subscription, expected) {
  const current = subscription?.options?.applicationServerKey
  if (!current) return false
  const bytes = new Uint8Array(current)
  if (bytes.length !== expected.length) return false
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] !== expected[i]) return false
  }
  return true
}

export function isChatPushSupported() {
  return typeof window !== 'undefined'
    && 'serviceWorker' in navigator
    && 'PushManager' in window
    && 'Notification' in window
}

export function getChatPushPermission() {
  if (!isChatPushSupported()) return 'unsupported'
  return Notification.permission
}

/**
 * Non-intrusive inspection of current Web Push subscription & server VAPID readiness.
 * Never prompts for permission.
 */
export async function getChatPushSubscriptionState() {
  if (!isChatPushSupported()) {
    return {
      supported: false,
      permission: 'unsupported',
      hasSubscription: false,
      serverConfigured: false,
    }
  }
  const permission = Notification.permission
  let hasSubscription = false
  let serverConfigured = null
  try {
    const registration =
      (await navigator.serviceWorker.getRegistration('/'))
      || (await navigator.serviceWorker.getRegistration())
    const subscription = await registration?.pushManager?.getSubscription()
    hasSubscription = Boolean(subscription)
  } catch {
    hasSubscription = false
  }
  try {
    const key = await getVapidPublicKey()
    serverConfigured = Boolean(key)
  } catch {
    serverConfigured = null
  }
  return {
    supported: true,
    permission,
    hasSubscription,
    serverConfigured,
  }
}

async function getVapidPublicKey() {
  if (cachedPublicKey) return cachedPublicKey
  try {
    const res = await apiFetch('/chat/push/public-key')
    const json = await res.json().catch(() => null)
    if (!res.ok || json?.success !== true) {
      return ''
    }
    const key = json?.data?.enabled ? String(json.data.public_key || '') : ''
    if (key) cachedPublicKey = key
    return key
  } catch {
    return ''
  }
}

/**
 * Request permission (optionally) and register this browser for chat pushes.
 * Returns { success, error } — never throws.
 */
export async function subscribeToChatPush({ requestPermission = true } = {}) {
  if (!isChatPushSupported()) {
    return { success: false, error: 'This browser does not support notifications.' }
  }

  try {
    let permission = Notification.permission
    if (permission === 'default') {
      if (!requestPermission) {
        return { success: false, error: 'Notification permission not granted yet.' }
      }
      permission = await withBlurShieldPaused(() => Notification.requestPermission(), 15000)
    }
    if (permission !== 'granted') {
      return {
        success: false,
        denied: permission === 'denied',
        error: permission === 'denied'
          ? 'Notifications are blocked in your browser site settings.'
          : 'Notification permission was not granted.',
      }
    }

    const publicKey = await getVapidPublicKey()
    if (!publicKey) {
      return { success: false, error: 'Push notifications are not configured on the server yet.' }
    }

    const registration = await navigator.serviceWorker.register('/sw.js')
    const applicationServerKey = urlBase64ToUint8Array(publicKey)
    let subscription = await registration.pushManager.getSubscription()
    // If the server rotated its key (or env/DB keys disagreed), this
    // subscription can never be delivered to again: every push fails with
    // VapidPkHashMismatch and the device goes silent forever. Drop it and
    // subscribe again with the current key.
    if (subscription && !hasApplicationServerKey(subscription, applicationServerKey)) {
      try { await subscription.unsubscribe() } catch { /* stale anyway */ }
      subscription = null
    }
    if (!subscription) {
      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey
      })
    }

    const res = await apiFetch('/chat/push/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ...subscription.toJSON(),
        device_model: (navigator.userAgent || '').slice(0, 120)
      })
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) {
      return { success: false, error: json?.message || 'Could not save the push subscription.' }
    }
    return { success: true }
  } catch (err) {
    console.warn('Chat push subscribe error:', err)
    return { success: false, error: 'Could not enable notifications.' }
  }
}

/** Remove the backend row and the browser subscription. */
export async function unsubscribeFromChatPush() {
  if (!isChatPushSupported()) return { success: false, error: 'Not supported.' }
  try {
    const registration = await navigator.serviceWorker.getRegistration('/')
    const subscription = await registration?.pushManager?.getSubscription()
    if (!subscription) return { success: true }

    await apiFetch('/chat/push/subscribe', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: subscription.endpoint })
    }).catch(() => {})
    await subscription.unsubscribe()
    return { success: true }
  } catch (err) {
    console.warn('Chat push unsubscribe error:', err)
    return { success: false, error: 'Could not disable notifications.' }
  }
}
