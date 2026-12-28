import { getMemoryAdminToken } from '../adminApi'
import { API_BASE_URL } from '../config'

function buildVibeAdminUrl(endpoint) {
  const base = API_BASE_URL.replace(/\/api$/, '')
  return `${base}/api/vibe/admin${endpoint}`
}

async function vibeAdminFetch(endpoint, options = {}) {
  const { timeoutMs = 25000, ...fetchOptions } = options
  const token = getMemoryAdminToken()
  const isFormData = typeof FormData !== 'undefined' && fetchOptions.body instanceof FormData
  const headers = {
    ...(isFormData ? {} : { 'Content-Type': 'application/json' }),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(fetchOptions.headers || {}),
  }
  const controller = new AbortController()
  const timer = timeoutMs > 0 ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const res = await fetch(buildVibeAdminUrl(endpoint), {
      ...fetchOptions,
      headers,
      signal: controller.signal,
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success) {
      return {
        success: false,
        status: res.status,
        error: json?.message || json?.error || `Request failed (HTTP ${res.status})`,
        data: json?.data || null,
      }
    }
    return { success: true, status: res.status, data: json?.data, message: json?.message }
  } catch (err) {
    if (err?.name === 'AbortError') {
      return { success: false, status: 0, error: 'Request cancelled or timed out.' }
    }
    return { success: false, status: 0, error: 'Network error while reaching Vibe backend.' }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

export function formatBytes(bytes) {
  const val = Number(bytes || 0)
  if (!Number.isFinite(val) || val <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let idx = 0
  let num = val
  while (num >= 1024 && idx < units.length - 1) {
    num /= 1024
    idx += 1
  }
  return `${num.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`
}

export function formatDurationMs(ms) {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '--:--'
  const total = Math.floor(ms / 1000)
  const mins = Math.floor(total / 60)
  const secs = total % 60
  return `${mins}:${String(secs).padStart(2, '0')}`
}

export const getVibeOverview = () => vibeAdminFetch('/overview')
export const getVibeStatus = () => vibeAdminFetch('/status')
export const getVibeAnalytics = () => vibeAdminFetch('/analytics')
export const getVibeStorageUsage = () => vibeAdminFetch('/storage-usage')

export const searchVibeOpenverse = (params = {}) => {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') qs.set(k, String(v).trim())
  })
  return vibeAdminFetch(`/openverse/search?${qs.toString()}`)
}

export const getVibeOpenverseTrack = (openverseId) =>
  vibeAdminFetch(`/openverse/tracks/${encodeURIComponent(openverseId)}`)

export const importVibeOpenverseTrack = (payload) =>
  vibeAdminFetch('/openverse/import', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 60000,
  })

export const getVibeImportJobs = ({ page = 1, limit = 25 } = {}) =>
  vibeAdminFetch(`/import-jobs?page=${page}&limit=${limit}`)

export const retryVibeImportJob = (jobId) =>
  vibeAdminFetch(`/import-jobs/${encodeURIComponent(jobId)}/retry`, {
    method: 'POST',
    timeoutMs: 60000,
  })

export const getVibeTracks = (params = {}) => {
  const qs = new URLSearchParams()
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') qs.set(k, String(v).trim())
  })
  return vibeAdminFetch(`/tracks?${qs.toString()}`)
}

export const updateVibeTrack = (trackId, payload) =>
  vibeAdminFetch(`/tracks/${encodeURIComponent(trackId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })

export const previewVibeTrack = (trackId) =>
  vibeAdminFetch(`/tracks/${encodeURIComponent(trackId)}/preview`, {
    method: 'POST',
  })

export const verifyVibeTrackLicense = (trackId, payload) =>
  vibeAdminFetch(`/tracks/${encodeURIComponent(trackId)}/verify-license`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export const reviewVibeTrack = (trackId, payload) =>
  vibeAdminFetch(`/tracks/${encodeURIComponent(trackId)}/review`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export const deleteVibeTrack = (trackId) =>
  vibeAdminFetch(`/tracks/${encodeURIComponent(trackId)}`, {
    method: 'DELETE',
    body: JSON.stringify({ confirm: true }),
  })

export const getVibeCategories = () => vibeAdminFetch('/categories')
export const createVibeCategory = (payload) =>
  vibeAdminFetch('/categories', { method: 'POST', body: JSON.stringify(payload) })
export const updateVibeCategory = (catId, payload) =>
  vibeAdminFetch(`/categories/${encodeURIComponent(catId)}`, { method: 'PATCH', body: JSON.stringify(payload) })
export const reorderVibeCategories = (order) =>
  vibeAdminFetch('/categories/reorder', { method: 'POST', body: JSON.stringify({ order }) })

export const getVibeAuditLogs = ({ page = 1, limit = 30, action_type = '' } = {}) => {
  const qs = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (action_type) qs.set('action_type', action_type)
  return vibeAdminFetch(`/audit-logs?${qs.toString()}`)
}

export const getVibeSettings = () => vibeAdminFetch('/settings')
export const updateVibeSettings = (payload) =>
  vibeAdminFetch('/settings', { method: 'PATCH', body: JSON.stringify(payload) })

/**
 * Fetch official YouTube Data API v3 metadata through the admin backend.
 * Keeps `YOUTUBE_API_KEY` strictly server-side.
 */
export const lookupVibeYouTubeMetadata = (payload) =>
  vibeAdminFetch('/tracks/youtube/lookup', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

/**
 * Register a YouTube track reference (URL or 11-char video ID) as pending_review.
 * Does not download, extract, proxy, or auto-verify licensing.
 */
export const createVibeYouTubeTrack = (payload) =>
  vibeAdminFetch('/tracks/youtube', {
    method: 'POST',
    body: JSON.stringify(payload),
  })

/**
 * Expand a YouTube playlist URL or multi-link list into a metadata preview
 * using batched official YouTube Data API v3 calls (50 IDs per quota unit).
 */
export const lookupVibeYouTubeBatch = (payload) =>
  vibeAdminFetch('/tracks/youtube/batch/lookup', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 90000,
  })

/**
 * Register a batch of reviewed YouTube track references as pending_review.
 * Always unverified until admin verifies dual rights manually.
 */
export const createVibeYouTubeBatch = (payload) =>
  vibeAdminFetch('/tracks/youtube/batch', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 120000,
  })

/**
 * Analyze existing track metadata (title, tags, description, artist) to
 * preview or apply automatic Vibe category routing (e.g. Lo-Fi, Relaxing).
 * Never changes license verification or publish status.
 */
export const autoCategorizeVibeTracks = (payload) =>
  vibeAdminFetch('/tracks/auto-categorize', {
    method: 'POST',
    body: JSON.stringify(payload),
    timeoutMs: 60000,
  })

/**
 * Multipart audio upload with real XHR progress reporting.
 * Never exposes B2 credentials — uploads through the protected admin backend,
 * which verifies magic bytes, SHA-256 deduplication, and stores as pending_review.
 */
export function uploadVibeTrack(formData, { onProgress, timeoutMs = 240000 } = {}) {
  return new Promise((resolve) => {
    const token = getMemoryAdminToken()
    const xhr = new XMLHttpRequest()
    xhr.open('POST', buildVibeAdminUrl('/tracks/upload'), true)
    xhr.timeout = timeoutMs
    if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)

    if (xhr.upload && typeof onProgress === 'function') {
      xhr.upload.onprogress = (event) => {
        if (!event.lengthComputable) return
        const percent = Math.min(100, Math.round((event.loaded / event.total) * 100))
        onProgress({ loaded: event.loaded, total: event.total, percent })
      }
    }

    xhr.onload = () => {
      let json = null
      try {
        json = JSON.parse(xhr.responseText || 'null')
      } catch {
        json = null
      }
      if (xhr.status >= 200 && xhr.status < 300 && json?.success) {
        resolve({ success: true, status: xhr.status, data: json.data, message: json.message })
        return
      }
      const fallbackError =
        xhr.status === 413
          ? 'Audio file is too large for the configured server limit.'
          : `Upload failed (HTTP ${xhr.status})`
      resolve({
        success: false,
        status: xhr.status,
        error: json?.message || json?.error || fallbackError,
        data: json?.data || null,
      })
    }

    xhr.onerror = () => {
      resolve({ success: false, status: 0, error: 'Network error while uploading audio file.' })
    }

    xhr.ontimeout = () => {
      resolve({ success: false, status: 0, error: 'Upload timed out. Check your connection and try again.' })
    }

    xhr.onabort = () => {
      resolve({ success: false, status: 0, error: 'Upload cancelled.' })
    }

    xhr.send(formData)
  })
}
