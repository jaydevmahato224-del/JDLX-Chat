import { API_BASE_URL, BACKEND_ORIGIN } from '../config'

// The admin JWT lives in sessionStorage, not the in-memory only slot it used
// to: a page refresh used to drop the session and show the login form again.
// sessionStorage keeps it for this tab only (closing the tab signs out), and
// the stored token is dropped as soon as its `exp` claim has passed. The
// backend still accepts Bearer tokens only, so this does not create a CSRF
// surface — it is the same 24h token, just remembered across reloads.
const ADMIN_TOKEN_STORAGE_KEY = 'jdlx_admin_session_v1'

function decodeTokenPayload(raw) {
  if (typeof window === 'undefined') return null
  try {
    const encoded = String(raw || '').split('.')[1] || ''
    const base64 = encoded.replace(/-/g, '+').replace(/_/g, '/')
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4)
    return JSON.parse(window.atob(padded))
  } catch {
    return null
  }
}

export function getAdminRole() {
  return String(decodeTokenPayload(getMemoryAdminToken())?.role || '').trim().toLowerCase()
}

function readStoredAdminToken() {
  if (typeof window === 'undefined' || !window.sessionStorage) return null
  try {
    const raw = window.sessionStorage.getItem(ADMIN_TOKEN_STORAGE_KEY)
    if (!raw) return null
    const payload = decodeTokenPayload(raw)
    if (!payload?.exp || payload.exp * 1000 <= Date.now()) {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
      return null
    }
    return raw
  } catch {
    try {
      window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
    } catch {
      /* ignore */
    }
    return null
  }
}

let memoryAdminToken = readStoredAdminToken()

export function getMemoryAdminToken() {
  return memoryAdminToken
}

export function setMemoryAdminToken(token) {
  memoryAdminToken = token || null
  try {
    if (memoryAdminToken) window.sessionStorage.setItem(ADMIN_TOKEN_STORAGE_KEY, memoryAdminToken)
    else window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
  } catch {
    /* sessionStorage may be blocked (private mode); session still works in memory */
  }
}

export function clearMemoryAdminToken() {
  memoryAdminToken = null
  try {
    window.sessionStorage.removeItem(ADMIN_TOKEN_STORAGE_KEY)
  } catch {
    /* ignore */
  }
}

function buildAdminUrl(endpoint) {
  const base = API_BASE_URL.replace(/\/api$/, '')
  return `${base}/api/chat${endpoint}`
}

export async function adminFetch(endpoint, options = {}) {
  const { timeoutMs = 20000, ...fetchOptions } = options
  const url = buildAdminUrl(endpoint)
  const adminToken = getMemoryAdminToken()

  const defaultHeaders = {
    'Content-Type': 'application/json',
    ...(adminToken ? { Authorization: `Bearer ${adminToken}` } : {}),
    ...(fetchOptions.headers || {}),
  }

  const controller = new AbortController()
  let timeoutId = null
  if (timeoutMs > 0) {
    timeoutId = setTimeout(() => controller.abort(), timeoutMs)
  }

  try {
    const response = await fetch(url, {
      ...fetchOptions,
      headers: defaultHeaders,
      signal: controller.signal,
    })
    return response
  } finally {
    if (timeoutId) clearTimeout(timeoutId)
  }
}

export async function adminLogin({ username, password }) {
  const res = await adminFetch('/admin/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    return { success: false, error: json?.message || 'Admin login failed' }
  }
  const token = json?.data?.token || json?.token
  if (token) {
    setMemoryAdminToken(token)
  }
  return { success: true, data: json?.data || json }
}

export async function adminLogout() {
  clearMemoryAdminToken()
  return { success: true }
}

export async function getAdminStats() {
  const res = await adminFetch('/admin/stats')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch stats' }
  return { success: true, data: json?.data || json }
}

export async function getAdminRooms({ status = 'all', q = '' } = {}) {
  const params = new URLSearchParams()
  if (status && status !== 'all') params.set('status', status)
  if (q) params.set('q', q)
  const qs = params.toString() ? `?${params.toString()}` : ''
  const res = await adminFetch(`/admin/rooms${qs}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch rooms' }
  return { success: true, data: json?.data || json }
}

export async function getAdminRoomMessages(roomId) {
  const res = await adminFetch(`/admin/rooms/${roomId}/messages`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch messages' }
  return { success: true, data: json?.data || json }
}

export async function postAdminReply(roomId, { message, specialistName }) {
  const res = await adminFetch(`/admin/rooms/${roomId}/reply`, {
    method: 'POST',
    body: JSON.stringify({ message, specialist_name: specialistName }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to send reply' }
  return { success: true, data: json?.data || json }
}

export async function updateAdminRoomStatus(roomId, { status, assignedSpecialist } = {}) {
  // Omit fields the caller did not supply: the backend treats an explicit
  // empty assigned_specialist as "unassign", so sending '' on a plain status
  // change used to wipe the room's specialist.
  const body = {}
  if (status !== undefined) body.status = status
  if (assignedSpecialist !== undefined) body.assigned_specialist = assignedSpecialist
  const res = await adminFetch(`/admin/rooms/${roomId}/status`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to update room' }
  return { success: true, data: json?.data || json }
}

export async function getAdminBroadcastHistory() {
  const res = await adminFetch('/admin/broadcast-history')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch broadcast history' }
  // Backend answers { broadcasts: [...] }; the panel renders a plain list.
  const payload = json?.data
  const broadcasts = Array.isArray(payload)
    ? payload
    : (payload?.broadcasts || json?.broadcasts || [])
  return { success: true, data: broadcasts }
}

export async function postAdminBroadcast({ title, message }) {
  const res = await adminFetch('/admin/broadcast', {
    method: 'POST',
    body: JSON.stringify({ title, message }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to send broadcast' }
  return { success: true, data: json?.data || json }
}

export async function getAdminSettings() {
  const res = await adminFetch('/admin/settings')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch settings' }
  return { success: true, data: json?.data || json }
}

export async function updateAdminSettings({ officialChatLogo, officialChatName, adsEnabled, adsBannerEnabled, adsNativeEnabled }) {
  const payload = { official_chat_logo: officialChatLogo, official_chat_name: officialChatName }
  // Ads toggles are only sent when the caller manages them, so branding-only
  // saves can never silently flip advertising state. Booleans map to the
  // backend's strict 'true'/'false' contract (super-admin only, fail-closed).
  if (typeof adsEnabled === 'boolean') payload.ads_enabled = adsEnabled
  if (typeof adsBannerEnabled === 'boolean') payload.ads_banner_enabled = adsBannerEnabled
  if (typeof adsNativeEnabled === 'boolean') payload.ads_native_enabled = adsNativeEnabled
  const res = await adminFetch('/admin/settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to update settings' }
  return { success: true, data: json?.data || json }
}

export async function getSecurityStats() {
  const res = await adminFetch('/admin/security/stats')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch security stats' }
  return { success: true, data: json?.data || json }
}

export async function getSecurityEvents({ limit = 50, offset = 0 } = {}) {
  const res = await adminFetch(`/admin/security/events?limit=${limit}&offset=${offset}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch security events' }
  return { success: true, data: json?.data || json }
}

export async function getBlockedUsers({ limit = 50, offset = 0 } = {}) {
  const res = await adminFetch(`/admin/security/blocked?limit=${limit}&offset=${offset}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch blocked users' }
  return { success: true, data: json?.data || json }
}

export async function getRateLimits({ limit = 50, offset = 0 } = {}) {
  const res = await adminFetch(`/admin/security/rate-limits?limit=${limit}&offset=${offset}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch rate limits' }
  return { success: true, data: json?.data || json }
}

export async function unblockUser(userId) {
  const res = await adminFetch(`/admin/security/blocked/${userId}`, {
    method: 'DELETE',
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to unblock user' }
  return { success: true, data: json?.data || json }
}

export async function resolveSecurityEvent(eventId) {
  const res = await adminFetch(`/admin/security/events/${eventId}/resolve`, {
    method: 'POST',
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to resolve event' }
  return { success: true, data: json?.data || json }
}

export async function getSecurityRetention() {
  const res = await adminFetch('/admin/security/retention')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch retention status' }
  return { success: true, data: json?.data || json }
}

export async function runSecurityRetention() {
  const res = await adminFetch('/admin/security/retention/run', { method: 'POST' })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to run retention sweep' }
  return { success: true, data: json?.data || json }
}

export function isAdminAuthenticated() {
  return Boolean(getMemoryAdminToken())
}

// ── Flow Health: Feature Flags & Innovation Analytics ──
// These surface which JDLX Chat flows are enabled and how users are actually
// interacting with them, so the admin can tell at a glance whether a flow is
// working or broken without touching any business logic.

export async function getAdminFeatureFlags() {
  const res = await adminFetch('/features')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch feature flags' }
  return { success: true, data: json?.flags || json?.data || {} }
}

export async function postAdminFeatureFlag({ flagKey, enabled }) {
  const res = await adminFetch('/admin/features', {
    method: 'POST',
    body: JSON.stringify({ flag_key: flagKey, enabled }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to update feature flag' }
  return { success: true, data: json?.data || json }
}

export async function getAdminInnovationAnalytics() {
  const res = await adminFetch('/admin/innovation-analytics')
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch innovation analytics' }
  return { success: true, data: json?.metrics || json?.data || [] }
}

// ── Help & Support ticket inbox ──

export async function getAdminSupportTickets({ status = 'all', category = '', priority = '', q = '' } = {}) {
  const params = new URLSearchParams()
  if (status && status !== 'all') params.set('status', status)
  if (category) params.set('category', category)
  if (priority) params.set('priority', priority)
  if (q) params.set('q', q)
  const qs = params.toString() ? `?${params.toString()}` : ''
  const res = await adminFetch(`/admin/support/tickets${qs}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch support tickets' }
  return { success: true, data: json?.data || json }
}

export async function getAdminSupportTicket(ticketId) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}`)
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to fetch support ticket' }
  return { success: true, data: json?.data || json }
}

export async function postAdminSupportReply(ticketId, { message }) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}/reply`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to send support reply' }
  return { success: true, data: json?.data || json }
}

export async function updateAdminSupportTicket(ticketId, payload) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to update support ticket' }
  return { success: true, data: json?.data || json }
}
