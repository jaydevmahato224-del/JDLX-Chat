/**
 * Isolated API client for JDLX Vibe Phase 3.
 *
 * Uses the existing authenticated `apiFetch` wrapper (in-memory access token,
 * automatic refresh rotation, timeouts) without touching chat state or storing
 * any audio URLs/files persistently in browser storage.
 */

import { acceptsTrack } from './vibeProviders'
import { apiFetch } from '../utils/apiFetch'
import { isValidYouTubeVideoId } from './youtubePlayerAdapter'
import {
  NONSTOP_DURATION_THRESHOLD_MS,
  VIBE_CATEGORIES,
  buildVibeCategoryParams,
  buildVibeErrorMessage,
  formatDurationMs,
  formatSeconds,
  getCategoryDisplayLabel,
  isNonstopTrack,
  normalizeVibeTrack,
  sanitizeHttpsUrl,
} from './vibeHelpers'

export {
  NONSTOP_DURATION_THRESHOLD_MS,
  VIBE_CATEGORIES,
  buildVibeCategoryParams,
  buildVibeErrorMessage,
  formatDurationMs,
  formatSeconds,
  getCategoryDisplayLabel,
  isNonstopTrack,
  normalizeVibeTrack,
  sanitizeHttpsUrl,
}

export async function fetchVibeCategories({ providers, minDurationMs, maxDurationMs, signal } = {}) {
  if (Array.isArray(providers) && !providers.length) return []
  const params = new URLSearchParams()
  if (providers) params.set('providers', Array.isArray(providers) ? providers.join(',') : String(providers))
  if (typeof minDurationMs === 'number' && Number.isFinite(minDurationMs) && minDurationMs >= 0) {
    params.set('min_duration_ms', String(Math.round(minDurationMs)))
  }
  if (typeof maxDurationMs === 'number' && Number.isFinite(maxDurationMs) && maxDurationMs >= 0) {
    params.set('max_duration_ms', String(Math.round(maxDurationMs)))
  }
  const qs = params.toString()
  const res = await apiFetch(qs ? `/vibe/categories?${qs}` : '/vibe/categories', { signal })
  let payload = null
  try {
    payload = await res.json()
  } catch {
    payload = null
  }
  if (!res.ok || !payload?.success) {
    return []
  }
  const rows = Array.isArray(payload?.data?.categories) ? payload.data.categories : []
  return rows
    .filter((c) => c && typeof c.slug === 'string' && typeof c.name === 'string')
    .map((c) => ({
      id: c.slug,
      slug: c.slug,
      label: c.name,
      region_tag: c.region_tag || null,
      published_count: Number(c.published_count || 0),
      is_featured: Boolean(c.is_featured),
    }))
}

export async function fetchVibeTracks({
  q = '',
  category = 'all',
  categorySlug,
  use,
  ids,
  recommend,
  mix,
  discovery = false,
  lyrics,
  providers,
  minDurationMs,
  maxDurationMs,
  page = 1,
  limit = 24,
  signal,
} = {}) {
  if (Array.isArray(providers) && !providers.length) return { tracks: [], page, limit, more: false }
  const params = new URLSearchParams()
  params.set('page', String(Math.max(1, page)))
  params.set('limit', String(Math.max(1, Math.min(50, limit))))
  if (ids) params.set('ids', ids.join(','))
  if (use) params.set('use', use)
  if (lyrics) params.set('lyrics', '1')
  if (recommend) params.set('recommend', recommend)
  if (discovery) params.set('discovery', '1')
  if (Array.isArray(mix)) {
    for (const term of mix.slice(0, 6)) params.append('mix', term)
  }
  if (providers) params.set('providers', Array.isArray(providers) ? providers.join(',') : String(providers))
  if (typeof minDurationMs === 'number' && Number.isFinite(minDurationMs) && minDurationMs >= 0) {
    params.set('min_duration_ms', String(Math.round(minDurationMs)))
  }
  if (typeof maxDurationMs === 'number' && Number.isFinite(maxDurationMs) && maxDurationMs >= 0) {
    params.set('max_duration_ms', String(Math.round(maxDurationMs)))
  }
  const cleanQ = String(q || '').trim()
  if (cleanQ) params.set('q', cleanQ)
  const cleanCat = String(category || 'all').trim().toLowerCase()
  // Server-managed categories can share names with legacy region filters.
  // The category endpoint also finds older tracks with only a region tag.
  if (categorySlug && categorySlug !== 'all') {
    params.set('category', categorySlug)
  } else if (cleanCat && cleanCat !== 'all') {
    const catParams = buildVibeCategoryParams(cleanCat)
    if (Object.keys(catParams).length > 0) {
      Object.entries(catParams).forEach(([k, v]) => {
        if (v) params.set(k, v)
      })
    } else {
      params.set('category', cleanCat)
    }
  }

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
  const pageLimit = Number(payload?.data?.limit || limit)
  return {
    tracks: rawTracks.map(normalizeVibeTrack).filter(track => acceptsTrack(providers, track)),
    page: Number(payload?.data?.page || page),
    limit: pageLimit,
    more: rawTracks.length >= pageLimit && page < 200,
  }
}

export async function requestVibeStreamUrl(trackId, { signal, social, providers } = {}) {
  const safeId = String(trackId || '').trim()
  if (!safeId) throw new Error('Invalid track identifier.')
  const body = {}
  if (social) body.social = social
  if (Array.isArray(providers) && providers.length > 0) body.providers = providers
  const hasBody = Object.keys(body).length > 0
  const res = await apiFetch(`/vibe/tracks/${encodeURIComponent(safeId)}/stream`, {
    method: 'POST',
    ...(hasBody ? { body: JSON.stringify(body) } : {}),
    signal,
  })
  let payload = null
  try {
    payload = await res.json()
  } catch {
    payload = null
  }
  const data = payload?.data
  if (res.ok && payload?.success && data?.playback_provider === 'youtube') {
    if (!isValidYouTubeVideoId(data.youtube_video_id)) {
      throw new Error('Received an invalid YouTube video identifier.')
    }
    return {
      trackId: safeId,
      provider: 'youtube',
      youtubeVideoId: data.youtube_video_id,
      durationMs: typeof data.duration_ms === 'number' ? data.duration_ms : null,
    }
  }
  if (!res.ok || !payload?.success || !data?.stream_url) {
    const headerRetryRaw = res.headers?.get?.('retry-after')
    const headerRetry = headerRetryRaw && /^\d+$/.test(headerRetryRaw.trim()) ? Number(headerRetryRaw.trim()) : 0
    const bodyRetry = Number(data?.retry_after_seconds)
    const retryAfterSeconds = Number.isFinite(bodyRetry) && bodyRetry > 0 ? Math.ceil(bodyRetry) : headerRetry
    const resetAt = typeof data?.reset_at === 'string' ? data.reset_at : null
    const limitType = typeof data?.limit_type === 'string' ? data.limit_type : null
    const err = new Error(
      buildVibeErrorMessage(res.status, payload?.message || payload?.error, {
        retryAfterSeconds,
        resetAt,
        limitType,
      })
    )
    err.status = res.status
    if (retryAfterSeconds > 0) err.retryAfterSeconds = retryAfterSeconds
    if (resetAt) err.resetAt = resetAt
    if (limitType) err.limitType = limitType
    throw err
  }
  const streamUrl = sanitizeHttpsUrl(data.stream_url)
  if (!streamUrl) {
    throw new Error('Received an invalid streaming URL.')
  }
  const ttlSec = Number(data.expires_in_seconds)
  const parsedExpiry = data.expires_at ? Date.parse(data.expires_at) : NaN
  const expiresAtMs = Number.isFinite(ttlSec) && ttlSec > 0
    ? Date.now() + ttlSec * 1000
    : Number.isFinite(parsedExpiry) ? parsedExpiry : Date.now() + 180_000

  return {
    trackId: safeId,
    url: streamUrl,
    expiresAtMs,
    mimeType: data.mime_type || null,
    durationMs: typeof data.duration_ms === 'number' ? data.duration_ms : null,
  }
}

export async function musicApi(path, body, method = body ? 'POST' : 'GET', signal) {
  const res = await apiFetch('/chat/music' + path, {
    method, signal, timeoutMs: 12000,
    ...(body ? { body: JSON.stringify(body) } : {}),
  })
  const json = await res.json().catch(() => null)
  if (!res.ok || !json?.success) {
    throw Object.assign(new Error(json?.message || 'Could not reach JDLX Vibe.'), { status: res.status })
  }
  return json.data
}

export async function resolveMusic(trackId, social, signal, providers) {
  const body = { track_id: trackId, ...social }
  if (Array.isArray(providers) && providers.length > 0) body.providers = providers
  const raw = await musicApi('/resolve', body, 'POST', signal)
  const track = normalizeVibeTrack(raw)
  if (!track || (providers && !acceptsTrack(providers, track))) throw new Error('This song is currently unavailable.')
  return { ...track, social }
}
