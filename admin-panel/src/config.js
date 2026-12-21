// Standalone JDLX CHAT ADMIN PANEL configuration.
// Backend-origin logic mirrors the chat app's src/config.js so this panel
// talks to the same production backend. Override at build time with
// VITE_CHAT_API_BASE_URL for a non-production backend.

const DEFAULT_PROD_BACKEND_URL = 'https://jdlx-chat-production.up.railway.app/api'
const DEFAULT_PROD_BACKEND_ORIGIN = 'https://jdlx-chat-production.up.railway.app'

const CONFIGURED_CHAT_API_URL = (
  import.meta.env.VITE_CHAT_API_BASE_URL ||
  import.meta.env.VITE_API_BASE_URL ||
  ''
).trim().replace(/\/+$/, '')

export function isCapacitorNative() {
  return typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.())
}

export const API_BASE_URL = (
  CONFIGURED_CHAT_API_URL || DEFAULT_PROD_BACKEND_URL
).replace(/\/+$/, '')

const PROD_BACKEND_ORIGIN = (() => {
  try {
    return new URL(API_BASE_URL).origin
  } catch {
    return DEFAULT_PROD_BACKEND_ORIGIN
  }
})()

function getBackendOrigin() {
  if (API_BASE_URL.startsWith('http')) {
    try {
      return new URL(API_BASE_URL).origin
    } catch {
      return PROD_BACKEND_ORIGIN
    }
  }
  return PROD_BACKEND_ORIGIN
}

export const BACKEND_ORIGIN = getBackendOrigin()

export function resolveAdminMediaUrl(value) {
  if (!value || typeof value !== 'string') return ''
  const raw = value.trim()
  if (!raw) return ''
  if (/^https?:\/\//i.test(raw)) return raw
  if (raw.startsWith('/static/')) return `${BACKEND_ORIGIN}${raw}`
  if (raw.startsWith('static/')) return `${BACKEND_ORIGIN}/${raw}`
  return ''
}

// The standalone panel is always a web build (never a Play-store build).
export const IS_PLAY_BUILD = false

export const DEFAULT_SUPPORT_EMAIL = 'jdlxofficial@gmail.com'

// APK download trust checks, copied verbatim from the chat app's
// apkUpdateHelper so the Settings validation behaves identically here.
const TRUSTED_APK_HOSTS = new Set([
  'jdlx-chat.vercel.app',
  'chat.jdlxmobile.in',
  'www.chat.jdlxmobile.in',
  'jdlx-chat-production.up.railway.app',
])
const APK_SHA256_RE = /^[0-9a-f]{64}$/i

export function normalizeApkSha256(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().toLowerCase()
  return APK_SHA256_RE.test(trimmed) ? trimmed : ''
}

export function isTrustedApkDownloadUrl(rawUrl, baseOrigin = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 500) return false
  try {
    const parsed = baseOrigin ? new URL(trimmed, baseOrigin) : new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (parsed.username || parsed.password) return false
    if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (baseOrigin) {
      const baseHost = new URL(baseOrigin).hostname.toLowerCase()
      if (host === baseHost && parsed.pathname.endsWith('.apk')) return true
    }
    if (TRUSTED_APK_HOSTS.has(host)) {
      return parsed.pathname.endsWith('.apk') || parsed.pathname === '/api/chat/download/apk'
    }
    return false
  } catch {
    return false
  }
}
