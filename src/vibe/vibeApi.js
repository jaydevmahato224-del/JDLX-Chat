/**
 * Isolated API client for JDLX Vibe Phase 3.
 *
 * Uses the existing authenticated `apiFetch` wrapper (in-memory access token,
 * automatic refresh rotation, timeouts) without touching chat state or storing
 * any audio URLs/files persistently in browser storage.
 */

import { apiFetch } from '../utils/apiFetch'
import {
  VIBE_CATEGORIES,
  buildVibeCategoryParams,
  buildVibeErrorMessage,
  formatDurationMs,
  formatSeconds,
  getCategoryDisplayLabel,
  normalizeVibeTrack,
  sanitizeHttpsUrl,
} from './vibeHelpers'

export {
  VIBE_CATEGORIES,
  buildVibeCategoryParams,
  buildVibeErrorMessage,
  formatDurationMs,
  formatSeconds,
  getCategoryDisplayLabel,
  normalizeVibeTrack,
  sanitizeHttpsUrl,
}

export async function fetchVibeTracks({
  q = '',
  category = 'all',
  page = 1,
  limit = 24,
  signal,
} = {}) {
  const params = new URLSearchParams()
  params.set('page', String(Math.max(1, page)))
  params.set('limit', String(Math.max(1, Math.min(50, limit))))
  const cleanQ = String(q || '').trim()
  if (cleanQ) params.set('q', cleanQ)
  const catParams = buildVibeCategoryParams(category)
  Object.entries(catParams).forEach(([k, v]) => {
    if (v) params.set(k, v)
  })

  const res = await apiFetch(`/vibe/tracks?${params.toString()}`, { signal })
  let payload = null
  try {
    payload = await res.json()
  } catch {
    payload = null
  }
  if (!res.ok || !payload?.success) {
    const err = new Error(buildVibeErrorMessage(res.status, payload?.message || payload?.error))
    err.status = res.status
    throw err
  }
  const rawTracks = Array.isArray(payload?.data?.tracks) ? payload.data.tracks : []
  return {
    tracks: rawTracks.map(normalizeVibeTrack).filter(Boolean),
    page: Number(payload?.data?.page || page),
    limit: Number(payload?.data?.limit || limit),
  }
}

export async function requestVibeStreamUrl(trackId, { signal } = {}) {
  const safeId = String(trackId || '').trim()
  if (!safeId) throw new Error('Invalid track identifier.')
  const res = await apiFetch(`/vibe/tracks/${encodeURIComponent(safeId)}/stream`, {
    method: 'POST',
    signal,
  })
  let payload = null
  try {
    payload = await res.json()
  } catch {
    payload = null
  }
  if (!res.ok || !payload?.success || !payload?.data?.stream_url) {
    const err = new Error(buildVibeErrorMessage(res.status, payload?.message || payload?.error))
    err.status = res.status
    throw err
  }
  const data = payload.data
  const streamUrl = sanitizeHttpsUrl(data.stream_url)
  if (!streamUrl) {
    throw new Error('Received an invalid streaming URL.')
  }
  const ttlSec = Number(data.expires_in_seconds)
  const parsedExpiry = data.expires_at ? Date.parse(data.expires_at) : NaN
  const expiresAtMs = Number.isFinite(parsedExpiry)
    ? parsedExpiry
    : Date.now() + (Number.isFinite(ttlSec) && ttlSec > 0 ? ttlSec * 1000 : 180_000)

  return {
    trackId: safeId,
    url: streamUrl,
    expiresAtMs,
    mimeType: data.mime_type || null,
    durationMs: typeof data.duration_ms === 'number' ? data.duration_ms : null,
  }
}
