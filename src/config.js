// Official Chat — API configuration.
// The public chat frontend is hosted at jdlx-chat.vercel.app.
// The backend lives on Railway; chat identity (chat_users) and chat data are
// fully separate from the JDLX storefront. Chat has NO links back to the store.
import {
  buildChatPhotoFallbackCandidates,
  buildImageFallbackCandidates,
  buildMediaProxyUrl,
  buildUploadProxyFallbackUrl,
  resolveMediaUrlWithOrigin,
} from './utils/avatarHelpers.js'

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

// The standalone chat service (jdlx-chat-production.up.railway.app) is the
// default backend.
// VITE_CHAT_API_BASE_URL in .env overrides it for dev or custom deployments.
export const API_BASE_URL = (
  CONFIGURED_CHAT_API_URL || DEFAULT_PROD_BACKEND_URL
).replace(/\/+$/, '')

const PROD_BACKEND_URL = API_BASE_URL
const PROD_BACKEND_ORIGIN = (() => {
  try {
    return new URL(API_BASE_URL).origin
  } catch {
    return DEFAULT_PROD_BACKEND_ORIGIN
  }
})()

// Bare backend origin (for /static media etc.)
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

export const SUPABASE_URL = (
  import.meta.env.VITE_SUPABASE_URL ||
  'https://fpsvgonupwevbnhbiqoh.supabase.co'
).trim().replace(/\/+$/, '')

export const SUPABASE_ANON_KEY = (
  import.meta.env.VITE_SUPABASE_ANON_KEY ||
  'sb_publishable_3WwQgzqA7iTFcu4sry90LQ_xYc43CqG'
).trim()

// Private Supabase Realtime channels: messages are published only to
// per-user/participant-scoped topics instead of public ones. Requires the
// backend to hold SUPABASE_JWT_SECRET (the project signing key) so it can
// mint per-user Realtime JWTs and publish privately. Enabled by default now
// that production is configured — when the token endpoint is unavailable or
// rejects, the store automatically falls back to public channels after two
// failed joins, so unconfigured deployments keep working.
export const SUPABASE_PRIVATE_CHANNELS = (
  String(import.meta.env.VITE_SUPABASE_PRIVATE_CHANNELS || 'true').toLowerCase() !== 'false'
)

export function isUsingProdBackend() {
  return API_BASE_URL === PROD_BACKEND_URL
}

/**
 * Resolve a stored media path ("/static/uploads/x.png") to an absolute URL.
 * Absolute http(s) URLs pass through untouched.
 */
export function resolveMediaUrl(value) {
  return resolveMediaUrlWithOrigin(value, BACKEND_ORIGIN)
}

/**
 * Cloud-image retry proxy: retries failed media through the backend's
 * DB-backed /api/media-proxy route while preserving signed `?m=` tokens.
 */
export function mediaProxyUrl(value) {
  return buildMediaProxyUrl(value, BACKEND_ORIGIN, API_BASE_URL)
}

export function getUploadProxyFallbackUrl(value) {
  return buildUploadProxyFallbackUrl(value, BACKEND_ORIGIN, API_BASE_URL)
}

export function getChatPhotoCandidates(value) {
  return buildChatPhotoFallbackCandidates(value, BACKEND_ORIGIN, API_BASE_URL, {
    hostname: typeof window !== 'undefined' ? window.location.hostname : '',
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    isNative: isCapacitorNative(),
  })
}

export function getAvatarCandidates(value) {
  return buildImageFallbackCandidates(value, BACKEND_ORIGIN, API_BASE_URL, {
    hostname: typeof window !== 'undefined' ? window.location.hostname : '',
    origin: typeof window !== 'undefined' ? window.location.origin : '',
    isNative: isCapacitorNative(),
  })
}

export function chatMediaSource(message) {
  return message?._localMediaUrl || resolveMediaUrl(message?.media_url)
}
