import { Capacitor } from '@capacitor/core'
import { App } from '@capacitor/app'

let deepLinkListeners = []
let pendingDeepLink = null

/**
 * Register a callback for incoming deep links (e.g. jdlxchat://chat/@username).
 * Returns an unsubscribe function.
 */
export function onDeepLink(cb) {
  deepLinkListeners.push(cb)
  return () => {
    deepLinkListeners = deepLinkListeners.filter((l) => l !== cb)
  }
}

/**
 * Get and clear any pending deep link URL (e.g. from app cold start).
 */
export function consumePendingDeepLink() {
  const url = pendingDeepLink
  pendingDeepLink = null
  return url
}

/**
 * Initialize deep link handling. Call once on app startup.
 */
export function initDeepLinkHandler() {
  if (!Capacitor.isNativePlatform()) return

  // Listen for appUrlOpen events (app opened via deep link while running)
  const sub = App.addListener('appUrlOpen', (data) => {
    const url = data && data.url || ''
    if (url) {
      pendingDeepLink = url
      deepLinkListeners.forEach((cb) => cb(url))
    }
  })

  // Store a reference so we don't lose the subscription
  initDeepLinkHandler._subscription = sub
}

/**
 * Check if a URL is a JDLX Chat deep link.
 */
export function isJdlxDeepLink(url) {
  try {
    const u = new URL(url)
    return u.protocol === 'jdlxchat:' || u.hostname === 'jdlxchat'
  } catch {
    return url.startsWith('jdlxchat://') || url.startsWith('jdlxchat:')
  }
}

/**
 * Extract a username handle from a deep link URL like jdlxchat://chat/@username
 * or jdlxchat://invite/@username.
 */
export function extractInviteRef(url) {
  try {
    const u = new URL(url)
    const pathname = u.pathname.replace(/^\//, '')
    const parts = pathname.split('/')
    // jdlxchat://chat/@username or jdlxchat://invite/@username
    if (parts.length >= 2) {
      const handle = parts[1].replace(/^@+/, '')
      if (handle.length >= 3) return handle
    }
  } catch {
    // Fallback: try regex
    const match = url.match(/(?:chat|invite)\/@([a-zA-Z0-9_.]{3,40})/)
    if (match) return match[1]
  }
  return null
}
