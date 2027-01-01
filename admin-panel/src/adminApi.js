import { API_BASE_URL } from './config'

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

export async function postAdminBroadcast({ title, message, mode, userIds, userId, sendPush }) {
  const payload = { title, message }
  // Optional fields are only sent when the caller manages them, so the
  // existing title+message flow keeps its exact previous behavior.
  if (mode) payload.mode = mode
  if (Array.isArray(userIds)) payload.user_ids = userIds
  if (userId != null && userId !== '') payload.user_id = String(userId)
  if (typeof sendPush === 'boolean') payload.send_push = sendPush
  const res = await adminFetch('/admin/broadcast', {
    method: 'POST',
    body: JSON.stringify(payload),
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

export async function updateAdminSettings({
  officialChatLogo,
  officialChatName,
  adsEnabled,
  adsBannerEnabled,
  adsNativeEnabled,
  registrationEnabled,
  maintenanceEnabled,
  maintenanceMessage,
  supportEmail,
  adsSmartlinkUrl,
  adsInpageZone,
  apkVersionName,
  apkVersionCode,
  apkMinVersionCode,
  apkForceUpdate,
  apkDownloadUrl,
  apkSha256,
  accessTtlHours,
  refreshTtlDays,
  mediaCapsMb,
  rateLimitsDisabled,
  confirmPassword,
  rateLimitsConfirm,
  rateLimitsDisableMinutes,
}) {
  const payload = {}
  if (typeof officialChatLogo === 'string') payload.official_chat_logo = officialChatLogo
  if (typeof officialChatName === 'string') payload.official_chat_name = officialChatName
  // Optional groups are only sent when the caller manages them, so a
  // branding-only save can never silently flip runtime state. Booleans map
  // to the backend's strict 'true'/'false' contract; numbers are validated
  // (and clamped) server-side.
  if (typeof adsEnabled === 'boolean') payload.ads_enabled = adsEnabled
  if (typeof adsBannerEnabled === 'boolean') payload.ads_banner_enabled = adsBannerEnabled
  if (typeof adsNativeEnabled === 'boolean') payload.ads_native_enabled = adsNativeEnabled
  if (typeof registrationEnabled === 'boolean') payload.registration_enabled = registrationEnabled
  if (typeof maintenanceEnabled === 'boolean') payload.construction_mode = maintenanceEnabled
  if (typeof maintenanceMessage === 'string') payload.construction_mode_message = maintenanceMessage
  if (typeof supportEmail === 'string') payload.support_email = supportEmail
  if (typeof adsSmartlinkUrl === 'string') payload.ads_smartlink_url = adsSmartlinkUrl
  if (typeof adsInpageZone === 'string') payload.ads_inpage_zone = adsInpageZone
  if (typeof apkVersionName === 'string') payload.apk_version_name = apkVersionName
  if (apkVersionCode !== undefined && apkVersionCode !== '') payload.apk_version_code = Number(apkVersionCode)
  if (apkMinVersionCode !== undefined && apkMinVersionCode !== '') payload.apk_min_version_code = Number(apkMinVersionCode)
  if (typeof apkForceUpdate === 'boolean') payload.apk_force_update = apkForceUpdate
  if (typeof apkDownloadUrl === 'string') payload.apk_download_url = apkDownloadUrl
  if (typeof apkSha256 === 'string') payload.apk_sha256 = apkSha256.trim().toLowerCase()
  if (accessTtlHours !== undefined && accessTtlHours !== '') payload.session_access_ttl_hours = Number(accessTtlHours)
  if (refreshTtlDays !== undefined && refreshTtlDays !== '') payload.session_refresh_ttl_days = Number(refreshTtlDays)
  if (mediaCapsMb && typeof mediaCapsMb === 'object') {
    for (const [kind, mb] of Object.entries(mediaCapsMb)) {
      if (mb !== undefined && mb !== '') payload[`media_${kind}_max_mb`] = Number(mb)
    }
  }
  if (typeof rateLimitsDisabled === 'boolean') payload.rate_limits_disabled = rateLimitsDisabled
  if (typeof confirmPassword === 'string' && confirmPassword) payload.confirm_password = confirmPassword
  if (typeof rateLimitsConfirm === 'string' && rateLimitsConfirm) payload.rate_limits_confirm = rateLimitsConfirm
  if (rateLimitsDisableMinutes !== undefined && rateLimitsDisableMinutes !== '') {
    payload.rate_limits_disable_minutes = Number(rateLimitsDisableMinutes)
  }
  const res = await adminFetch('/admin/settings', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) return { success: false, error: json?.message || 'Failed to update settings' }
  return { success: true, data: json?.data || json }
}

export async function getAdminEnvOverrides() {
  return adminJson('/admin/env-overrides')
}

export async function postAdminEnvOverride(key, value) {
  return adminJson('/admin/env-overrides', { method: 'POST', body: JSON.stringify({ key, value }) })
}

export async function deleteAdminEnvOverride(key) {
  return adminJson(`/admin/env-overrides/${encodeURIComponent(key)}`, { method: 'DELETE' })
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

export async function getAdminSupportTickets({ status = 'all', category = '', priority = '', q = '', limit = 0 } = {}) {
  const params = new URLSearchParams()
  if (status && status !== 'all') params.set('status', status)
  if (category) params.set('category', category)
  if (priority) params.set('priority', priority)
  if (q) params.set('q', q)
  if (Number.isFinite(limit) && limit > 0) params.set('limit', String(limit))
  const qs = params.toString() ? `?${params.toString()}` : ''
  const res = await adminFetch(`/admin/support/tickets${qs}`)
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success !== true || !json.data) return { success: false, error: json?.message || 'Failed to fetch support tickets' }
  return { success: true, data: json?.data || json }
}

export async function getAdminSupportTicket(ticketId) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}`)
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success !== true || !json.data) return { success: false, error: json?.message || 'Failed to fetch support ticket' }
  return { success: true, data: json?.data || json }
}

export async function postAdminSupportReply(ticketId, { message }) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}/reply`, {
    method: 'POST',
    body: JSON.stringify({ message }),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success !== true || !Array.isArray(json.data) || !json.data.length) {
    return { success: false, error: json?.message || 'Could not confirm reply. Refresh the ticket before retrying.' }
  }
  return { success: true, data: json?.data || json }
}

export async function updateAdminSupportTicket(ticketId, payload) {
  const res = await adminFetch(`/admin/support/tickets/${ticketId}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || json?.success !== true || !json.data) return { success: false, error: json?.message || 'Failed to update support ticket' }
  return { success: true, data: json?.data || json }
}

// ── Control Center (ported from the local_admin tool) ────────────────────────
// Every wrapper mirrors the pattern above: adminFetch + {success,data,error}.

async function adminJson(endpoint, options = {}) {
  const res = await adminFetch(endpoint, options)
  const json = await res.json().catch(() => null)
  if (!res.ok || !json || json.success === false) {
    return { success: false, error: json?.message || json?.error || 'Could not confirm this request.' }
  }
  return { success: true, data: json.data ?? json }
}

export async function getAdminOverview() {
  return adminJson('/admin/overview')
}

export async function getAdminControlStatus() {
  return adminJson('/admin/status')
}

export async function getAdminHealthProbe() {
  return adminJson('/admin/health-probe')
}

export async function getAdminConfigStatus() {
  return adminJson('/admin/config-status')
}

export async function getServicesStatus() {
  return adminJson('/admin/services-status')
}

export async function postAdminMaintenance(action) {
  return adminJson(`/admin/maintenance/${action}`, { method: 'POST' })
}

export async function getAdminChatUsers({ q = '', status = 'all', sort = 'id', dir = 'desc', limit = 50, offset = 0 } = {}) {
  const qs = new URLSearchParams({ q, status, sort, dir, limit: String(limit), offset: String(offset) })
  return adminJson(`/admin/users?${qs.toString()}`)
}

export async function createAdminChatUser(payload) {
  return adminJson('/admin/users', { method: 'POST', body: JSON.stringify(payload) })
}

export async function getAdminChatUser(uid) {
  return adminJson(`/admin/users/${uid}`)
}

export async function patchAdminChatUser(uid, payload) {
  return adminJson(`/admin/users/${uid}`, { method: 'PATCH', body: JSON.stringify(payload) })
}

export async function forceLogoutAdminChatUser(uid) {
  return adminJson(`/admin/users/${uid}/force-logout`, { method: 'POST' })
}

export async function resetAdminChatUserPassword(uid, password) {
  return adminJson(`/admin/users/${uid}/reset-password`, { method: 'POST', body: JSON.stringify({ password }) })
}

export async function deleteAdminChatUser(uid) {
  return adminJson(`/admin/users/${uid}`, { method: 'DELETE' })
}

export async function getAdminStaff() {
  return adminJson('/admin/staff')
}

export async function createAdminStaff(payload) {
  return adminJson('/admin/staff', { method: 'POST', body: JSON.stringify(payload) })
}

export async function patchAdminStaff(uid, payload) {
  return adminJson(`/admin/staff/${uid}`, { method: 'PATCH', body: JSON.stringify(payload) })
}

export async function mintAdminStaffToken(uid) {
  return adminJson(`/admin/staff/${uid}/mint-token`, { method: 'POST' })
}

export async function getAdminRoomDetail(roomId) {
  return adminJson(`/admin/rooms/${roomId}`)
}

export async function patchAdminRoom(roomId, payload) {
  return adminJson(`/admin/rooms/${roomId}`, { method: 'PATCH', body: JSON.stringify(payload) })
}

export async function addAdminRoomMember(roomId, payload) {
  return adminJson(`/admin/rooms/${roomId}/members`, { method: 'POST', body: JSON.stringify(payload) })
}

export async function patchAdminRoomMember(roomId, memberId, role) {
  return adminJson(`/admin/rooms/${roomId}/members/${memberId}`, { method: 'PATCH', body: JSON.stringify({ role }) })
}

export async function removeAdminRoomMember(roomId, memberId) {
  return adminJson(`/admin/rooms/${roomId}/members/${memberId}`, { method: 'DELETE' })
}

export async function deleteAdminMessage(msgId, hard = false) {
  return adminJson(`/admin/messages/${msgId}${hard ? '?hard=1' : ''}`, { method: 'DELETE' })
}

export async function deleteAdminRoom(roomId) {
  return adminJson(`/admin/rooms/${roomId}`, { method: 'DELETE' })
}

export async function getAdminCalls({ state = 'all', limit = 100 } = {}) {
  return adminJson(`/admin/calls?state=${encodeURIComponent(state)}&limit=${limit}`)
}

export async function forceEndAdminCall(callId) {
  return adminJson(`/admin/calls/${callId}/force-end`, { method: 'POST' })
}

export async function getAdminReports(status = 'all') {
  return adminJson(`/admin/reports?status=${encodeURIComponent(status)}`)
}

export async function patchAdminReport(reportId, payload) {
  return adminJson(`/admin/reports/${reportId}`, { method: 'PATCH', body: JSON.stringify(payload) })
}

export async function getAdminBlocks() {
  return adminJson('/admin/blocks')
}

export async function deleteAdminBlock(blockerId, blockedId) {
  return adminJson('/admin/blocks', { method: 'DELETE', body: JSON.stringify({ blocker_id: blockerId, blocked_id: blockedId }) })
}

export async function getAdminNotifications() {
  return adminJson('/admin/notifications')
}

export async function deleteAdminNotification(nid) {
  return adminJson(`/admin/notifications/${nid}`, { method: 'DELETE' })
}

export async function getAdminPushDevices() {
  return adminJson('/admin/push-devices')
}

export async function deleteAdminPushDevice(kind, deviceId) {
  return adminJson(`/admin/push-devices/${kind}/${deviceId}`, { method: 'DELETE' })
}

export async function getAdminContacts(q = '') {
  return adminJson(`/admin/contacts?q=${encodeURIComponent(q)}`)
}

export async function getAdminFriendRequests(status = 'all') {
  return adminJson(`/admin/friend-requests?status=${encodeURIComponent(status)}`)
}

export async function patchAdminFriendRequest(frId, status) {
  return adminJson(`/admin/friend-requests/${frId}`, { method: 'PATCH', body: JSON.stringify({ status }) })
}

export async function deleteAdminFriendRequest(frId) {
  return adminJson(`/admin/friend-requests/${frId}`, { method: 'DELETE' })
}

export async function getAdminSystemSettings() {
  return adminJson('/admin/system-settings')
}

export async function postAdminSystemSettings(payload) {
  return adminJson('/admin/system-settings', { method: 'POST', body: JSON.stringify(payload) })
}

export async function deleteAdminSystemSetting(key) {
  return adminJson(`/admin/system-settings/${encodeURIComponent(key)}`, { method: 'DELETE' })
}

export async function getAdminLegal(page) {
  return adminJson(`/admin/legal/${page}`)
}

export async function postAdminLegal(page, content) {
  return adminJson(`/admin/legal/${page}`, { method: 'POST', body: JSON.stringify({ content }) })
}

export async function getAdminMedia() {
  return adminJson('/admin/media')
}

export async function deleteAdminMedia(filename) {
  return adminJson(`/admin/media/${encodeURIComponent(filename)}`, { method: 'DELETE' })
}

export async function clearAdminRateLimits(key) {
  const qs = key ? `?key=${encodeURIComponent(key)}` : ''
  return adminJson(`/admin/security/rate-limits${qs}`, { method: 'DELETE' })
}

export async function getAdminDbTables({ counts = false, columns = false } = {}) {
  const qs = new URLSearchParams()
  if (counts) qs.set('counts', '1')
  if (columns) qs.set('columns', '1')
  const suffix = qs.toString() ? `?${qs.toString()}` : ''
  return adminJson(`/admin/db/tables${suffix}`)
}

export async function getAdminDbTable(
  tableName,
  { limit = 50, offset = 0, q = '', searchCol = '', sortCol = '', sortDir = 'desc' } = {}
) {
  const qs = new URLSearchParams({ limit: String(limit), offset: String(offset) })
  if (q) qs.set('q', q)
  if (searchCol) qs.set('search_col', searchCol)
  if (sortCol && sortCol !== 'rowid') qs.set('sort_col', sortCol)
  if (sortDir) qs.set('sort_dir', sortDir)
  return adminJson(`/admin/db/table/${encodeURIComponent(tableName)}?${qs.toString()}`)
}

export async function downloadAdminDbExport(payload) {
  const res = await adminFetch('/admin/db/export', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 45000,
  })
  if (!res.ok) {
    const json = await res.json().catch(() => null)
    return { success: false, error: json?.message || 'Export failed' }
  }
  if (!res.headers.has('X-Export-Row-Count') || !res.headers.has('Content-Disposition')) {
    return { success: false, error: 'The server did not return a confirmed export file.' }
  }
  const blob = await res.blob()
  const disposition = res.headers.get('Content-Disposition') || ''
  const fnMatch = /filename="?([^";]+)"?/i.exec(disposition)
  const fallbackExt = payload?.format || 'csv'
  const filename = fnMatch?.[1] || `jdlx-${payload?.table || 'export'}.${fallbackExt}`
  const rowCount = Number(res.headers.get('X-Export-Row-Count') || 0)
  const truncated = res.headers.get('X-Export-Truncated') === '1'

  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
  return { success: true, filename, rowCount, truncated }
}

export async function postAdminDbQuery({ sql, allowWrite = false }) {
  return adminJson('/admin/db/query', { method: 'POST', body: JSON.stringify({ sql, allow_write: allowWrite }) })
}

export async function uploadAdminLogoFile(file) {
  const base = API_BASE_URL.replace(/\/api$/, '')
  const form = new FormData()
  form.append('file', file)
  const headers = {}
  const token = getMemoryAdminToken()
  if (token) headers.Authorization = `Bearer ${token}`
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), 30000) : null
  try {
    const res = await fetch(`${base}/api/chat/admin/upload-logo`, {
      method: 'POST',
      headers,
      body: form,
      ...(controller ? { signal: controller.signal } : {}),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok) return { success: false, error: json?.message || 'Logo upload failed' }
    return { success: true, data: json?.data || json }
  } catch (err) {
    return { success: false, error: err?.name === 'AbortError' ? 'Logo upload timed out' : 'Logo upload failed' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export async function getAdminReconnectConfig() {
  return adminJson('/admin/reconnect/config')
}

export async function updateAdminReconnectConfig(payload) {
  return adminJson('/admin/reconnect/config', { method: 'PUT', body: JSON.stringify(payload) })
}

export async function getAdminReconnectSweepStatus() {
  return adminJson('/admin/reconnect/status')
}

export async function triggerAdminReconnectRun(options = {}) {
  const payload = options && options.async ? { async: true } : {}
  return adminJson('/admin/reconnect/run', { method: 'POST', body: JSON.stringify(payload) })
}

// ── Admin Mail Inbox ──

export async function getAdminMailMessages({ status = 'all', category = '', q = '', limit = 50, offset = 0 } = {}) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (category) params.set('category', category)
  if (q) params.set('q', q)
  params.set('limit', String(limit))
  params.set('offset', String(offset))
  return adminJson(`/admin/mail/messages?${params.toString()}`)
}

export async function getAdminMailMessage(mailId, { peek = false } = {}) {
  const qs = peek ? '?peek=1' : ''
  return adminJson(`/admin/mail/messages/${encodeURIComponent(mailId)}${qs}`)
}

export async function updateAdminMailMessage(mailId, payload) {
  return adminJson(`/admin/mail/messages/${encodeURIComponent(mailId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })
}

export async function deleteAdminMailMessage(mailId) {
  return adminJson(`/admin/mail/messages/${encodeURIComponent(mailId)}`, { method: 'DELETE' })
}

export async function createAdminMailMessage(payload) {
  return adminJson('/admin/mail/messages', {
    method: 'POST',
    body: JSON.stringify(payload),
  })
}

export async function replyAdminMailMessage(mailId, bodyText) {
  return adminJson(`/admin/mail/messages/${encodeURIComponent(mailId)}/reply`, {
    method: 'POST',
    body: JSON.stringify({ body_text: bodyText }),
  })
}

// ── Admin Games (Ludo) ──

export async function getAdminLudoMatches({ status = 'all' } = {}) {
  const params = new URLSearchParams()
  if (status && status !== 'all') params.set('status', status)
  const qs = params.toString() ? `?${params.toString()}` : ''
  return adminJson(`/admin/ludo/matches${qs}`)
}

export async function forceCloseAdminLudoMatch(roomId, matchId) {
  return adminJson(`/admin/ludo/matches/${encodeURIComponent(roomId)}?match_id=${encodeURIComponent(matchId)}`, { method: 'DELETE' })
}
