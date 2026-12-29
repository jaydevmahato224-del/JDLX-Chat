/**
 * Pure, React-free and browser-free helpers for JDLX Vibe Phase 3.
 * Directly unit-testable in Node without bundler aliases.
 */

import { isValidYouTubeVideoId } from './youtubePlayerAdapter.js'

export const NONSTOP_DURATION_THRESHOLD_MS = 15 * 60 * 1000 // > 15 min => Nonstop & Mixes

export function isNonstopTrack(track) {
  return typeof track?.duration_ms === 'number' && Number.isFinite(track.duration_ms) && track.duration_ms > NONSTOP_DURATION_THRESHOLD_MS
}

export const VIBE_CATEGORIES = Object.freeze([
  { id: 'all', label: 'All' },
  { id: 'indian_instrumental', label: 'Indian Instrumental' },
  { id: 'indian_independent', label: 'Indian Indie' },
  { id: 'relaxing', label: 'Relaxing' },
  { id: 'lofi', label: 'Lo-Fi' },
  { id: 'classical', label: 'Classical' },
  { id: 'international', label: 'International' },
])

export function buildVibeCategoryParams(categoryId) {
  switch (String(categoryId || 'all').trim().toLowerCase()) {
    case 'indian_instrumental':
      return { region_tag: 'instrumental' }
    case 'indian_independent':
      return { region_tag: 'indian_independent' }
    case 'relaxing':
      return { region_tag: 'relaxing' }
    case 'lofi':
      return { region_tag: 'lofi' }
    case 'classical':
      return { region_tag: 'classical' }
    case 'international':
      return { region_tag: 'international' }
    default:
      return {}
  }
}

export function sanitizeHttpsUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return null
  const trimmed = rawUrl.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    return parsed.protocol === 'https:' ? parsed.href : null
  } catch {
    return null
  }
}

export function normalizeVibeTrack(raw) {
  if (!raw || typeof raw !== 'object') return null
  const id = String(raw.id || '').trim()
  if (!id) return null
  const licenseRaw = raw.license && typeof raw.license === 'object' ? raw.license : {}
  const durationMs =
    typeof raw.duration_ms === 'number' && Number.isFinite(raw.duration_ms) && raw.duration_ms >= 0
      ? Math.round(raw.duration_ms)
      : null

  const isYouTube = raw.playback_provider === 'youtube' && isValidYouTubeVideoId(raw.youtube_video_id)

  return {
    id,
    is_featured: raw.is_featured === true || raw.is_featured === 1,
    title: String(raw.title || 'Untitled Track').trim() || 'Untitled Track',
    artist_name: String(raw.artist_name || 'Independent Artist').trim() || 'Independent Artist',
    album_title: raw.album_title ? String(raw.album_title).trim() : null,
    genre: raw.genre ? String(raw.genre).trim() : null,
    mood: raw.mood ? String(raw.mood).trim() : null,
    language: raw.language ? String(raw.language).trim() : null,
    region_tag: raw.region_tag ? String(raw.region_tag).trim() : null,
    category_slug: raw.category_slug ? String(raw.category_slug).trim() : null,
    duration_ms: durationMs,
    cover_url: sanitizeHttpsUrl(raw.cover_url),
    published_at: raw.published_at || null,
    ...(isYouTube ? { playback_provider: 'youtube', youtube_video_id: raw.youtube_video_id } : {}),
    license: {
      code: licenseRaw.code ? String(licenseRaw.code).toUpperCase() : null,
      version: licenseRaw.version ? String(licenseRaw.version) : null,
      url: sanitizeHttpsUrl(licenseRaw.url),
      attribution: licenseRaw.attribution ? String(licenseRaw.attribution).trim() : null,
      source_name: licenseRaw.source_name ? String(licenseRaw.source_name).trim() : null,
      source_landing_url: sanitizeHttpsUrl(licenseRaw.source_landing_url),
    },
    permissions: raw.permissions && typeof raw.permissions === "object" ? raw.permissions : {},
    streaming_policy: {
      mode: 'online_only',
      download_allowed: false,
      offline_allowed: false,
      range_supported: !isYouTube,
    },
  }
}

export function formatSeconds(totalSeconds) {
  if (typeof totalSeconds !== 'number' || !Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return '0:00'
  }
  const rounded = Math.floor(totalSeconds)
  const hours = Math.floor(rounded / 3600)
  const minutes = Math.floor((rounded % 3600) / 60)
  const seconds = rounded % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

export function formatDurationMs(durationMs) {
  if (typeof durationMs !== 'number' || !Number.isFinite(durationMs) || durationMs < 0) {
    return '--:--'
  }
  return formatSeconds(durationMs / 1000)
}

export function formatDisplayArtist(name) {
  const cleaned = String(name || '').trim()
  if (!cleaned || cleaned.toLowerCase() === 'none' || cleaned.toLowerCase() === 'null') {
    return 'Unknown artist'
  }
  return cleaned
}

export function getCategoryDisplayLabel(regionTag, genre) {
  const tag = String(regionTag || '').trim().toLowerCase()
  const map = {
    instrumental: 'Indian Instrumental',
    indian_independent: 'Indian Indie',
    indian_folk: 'Indian Folk',
    relaxing: 'Relaxing',
    lofi: 'Lo-Fi',
    classical: 'Classical',
    international: 'International',
  }
  if (map[tag]) return map[tag]
  if (genre) return String(genre).trim()
  return 'Music'
}

export function formatRetryAfter(seconds) {
  const num = Number(seconds)
  if (!Number.isFinite(num) || num <= 0) return ''
  const secs = Math.ceil(num)
  if (secs < 60) return `${secs}s`
  if (secs < 3600) return `${Math.ceil(secs / 60)} min`
  const hours = Math.floor(secs / 3600)
  const mins = Math.ceil((secs % 3600) / 60)
  if (mins === 60) return `${hours + 1}h`
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`
}

function formatResetClock(resetAt, retryAfterSeconds) {
  const parsed = resetAt ? Date.parse(resetAt) : NaN
  const targetMs = Number.isFinite(parsed)
    ? parsed
    : (Number.isFinite(Number(retryAfterSeconds)) && Number(retryAfterSeconds) >= 60
        ? Date.now() + Number(retryAfterSeconds) * 1000
        : NaN)
  if (!Number.isFinite(targetMs) || targetMs <= Date.now()) return ''
  try {
    return new Date(targetMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  } catch {
    return ''
  }
}

export function buildVibeErrorMessage(status, fallback, options = {}) {
  if (status === 401) return 'Please sign in again to stream music.'
  if (status === 429) {
    const rawRetry = Number(options?.retryAfterSeconds)
    const retryAfterSeconds = Number.isFinite(rawRetry) && rawRetry > 0 ? Math.ceil(rawRetry) : 0
    const resetAt = typeof options?.resetAt === 'string' ? options.resetAt : null
    const limitType = typeof options?.limitType === 'string' ? options.limitType : ''
    const waitLabel = retryAfterSeconds > 0 ? formatRetryAfter(retryAfterSeconds) : ''
    if (waitLabel) {
      const clock = retryAfterSeconds >= 60 ? formatResetClock(resetAt, retryAfterSeconds) : ''
      const suffix = clock ? ` (around ${clock})` : ''
      if (limitType === 'daily_egress') {
        return `Daily streaming bandwidth limit reached. Resets in ${waitLabel}${suffix}.`
      }
      if (limitType === 'hourly') {
        return `Hourly streaming limit reached. Resets in ${waitLabel}${suffix}.`
      }
      return `Streaming limit reached. Try again in ${waitLabel}${suffix}.`
    }
    if (fallback && typeof fallback === 'string' && /limit|try again|tomorrow|wait/i.test(fallback)) {
      return fallback
    }
    return 'Streaming limit reached. Please wait a moment and retry.'
  }
  if (status === 503) return 'Music service is temporarily unavailable. Please try again shortly.'
  if (status === 404) return 'This track is no longer available for streaming.'
  return fallback || 'Could not load music right now. Please try again.'
}
