export const STATUS_VIDEO_MAX_SECONDS = 60
export const STATUS_VIDEO_TARGET_BYTES = 15 * 1024 * 1024

const clamp = (n, min, max) => Math.max(min, Math.min(n, max))

export function formatClipTime(seconds) {
  const tenths = Math.round(Math.max(0, seconds) * 10)
  return Math.floor(tenths / 600) + ':' + String(Math.floor(tenths / 10) % 60).padStart(2, '0')
    + (tenths % 10 ? '.' + tenths % 10 : '')
}

// Full files can be longer than a minute. Only a deliberately selected clip
// has a duration limit. The first drag anchors the clip at the chosen edge.
export function moveClip(range, edge, value, duration) {
  const min = Math.min(duration, 1)
  const max = Math.min(STATUS_VIDEO_MAX_SECONDS, duration)
  if (edge === 'move') {
    const length = range.end - range.start
    const start = clamp(value, 0, duration - length)
    return { start, end: start + length }
  }
  if (edge === 'start') {
    const start = clamp(value, 0, range.end - min)
    return { start, end: Math.min(range.end, start + max) }
  }
  const end = clamp(value, range.start + min, duration)
  return { start: Math.max(range.start, end - max), end }
}

// Pan is normalized to the available movement after cropping. The same
// rectangle drives the on-screen preview and the exported pixels.
export function statusCrop(width, height, { ratio = 0, x = 0.5, y = 0.5 } = {}) {
  if (!ratio || !width || !height) return null
  const w = Math.max(1, Math.round(Math.min(width, height * ratio)))
  const h = Math.max(1, Math.round(Math.min(height, width / ratio)))
  return {
    width: w, height: h,
    left: Math.round((width - w) * clamp(x, 0, 1)),
    top: Math.round((height - h) * clamp(y, 0, 1)),
  }
}

export function statusEncodingBudget(duration, hasAudio, scale = 1) {
  if (!Number.isFinite(duration) || duration <= 0) throw new Error('Invalid duration')
  // Leave space for audio and the container. Long clips trade resolution,
  // never source timing, for a smaller file.
  const available = STATUS_VIDEO_TARGET_BYTES * 8 * 0.95 * scale / duration
  const bitrate = Math.min(24_000_000, Math.floor(available - (hasAudio ? 160_000 : 0)))
  if (bitrate < 400_000) throw new Error('Select a shorter clip')
  return { bitrate, maxDimension: bitrate >= 12_000_000 ? 2560 : bitrate >= 3_000_000 ? 1920 : 1280 }
}
