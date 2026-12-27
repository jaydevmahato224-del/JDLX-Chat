// The whole message is normal encrypted text. Old clients show the first line
// and note. No URL, artwork or playback metadata is trusted from a message.
const marker = /^🎧 JDLX Vibe · ([^\r\n]{1,210})\n\[vibe:(track|room|together):([a-zA-Z0-9_-]{8,64})\](?:\n([\s\S]{0,1000}))?$/u

export function togetherMessage(sid) {
  return '🎧 JDLX Vibe · Vibe Together · Open in the latest app to join\n[vibe:together:' + sid + ']'
}

export function cueIndex(cues, ms) {
  let low = 0
  let high = cues.length
  while (low < high) {
    const mid = (low + high) >>> 1
    if (cues[mid][0] <= ms) low = mid + 1
    else high = mid
  }
  return low - 1
}

export function musicMessage(track, note = '', sessionId = '') {
  const title = sessionId ? 'Listen Together · Open in the latest app to join'
    : [track.title, track.artist_name].join(' — ').replace(/[\r\n]/g, ' ').slice(0, 200)
  const tag = sessionId ? 'room:' + sessionId : 'track:' + track.id
  return ['🎧 JDLX Vibe · ' + title, '[vibe:' + tag + ']', note.trim().slice(0, 1000)].filter(Boolean).join('\n')
}

export function musicReference(text) {
  if (typeof text !== 'string' || !text.startsWith('🎧 JDLX Vibe · ')) return null
  const match = marker.exec(text)
  if (!match || (match[2] !== 'track' && !/^[a-f0-9]{32}$/.test(match[3]))) return null
  return { kind: match[2], id: match[3], note: match[4] || '' }
}

// These features use the audio-only profile and status endpoints.
export function supportsYouTubeUse(use) {
  return !['mood', 'profile', 'status'].includes(use)
}

export function availableUses(flags, track) {
  const rights = track?.permissions
  return ['share', 'mood', 'profile', 'listen', 'status'].filter(use =>
    flags?.['music_' + use] && (use !== 'mood' || flags.mood_connect !== false)
    && (use !== 'status' || flags.status_stories !== false)
    && (track?.playback_provider !== 'youtube' || supportsYouTubeUse(use))
    && (!track || (rights?.stream && rights.reference && (use === 'share' || rights[use]))))
}

export function roomPosition(room, localNow) {
  const elapsed = room.playing ? Math.max(0, localNow + room.offset - room.anchor_ms) : 0
  return Math.min(room.track?.duration_ms || Infinity, room.position_ms + elapsed) / 1000
}

export const YOUTUBE_DRIFT_THRESHOLD_S = 2.0
export const YOUTUBE_SEEK_COOLDOWN_MS = 8000
export const YOUTUBE_BIG_JUMP_SECONDS = 8

export function driftCorrection(delta, threshold = 1.2, provider = 'b2') {
  if (provider === 'youtube') {
    const ytThreshold = Math.max(threshold, YOUTUBE_DRIFT_THRESHOLD_S)
    return { seek: Math.abs(delta || 0) >= ytThreshold, rate: 1 }
  }
  if (Math.abs(delta) >= threshold) return { seek: true, rate: 1 }
  if (Math.abs(delta) < 0.25) return { seek: false, rate: 1 }
  return { seek: false, rate: 1 + Math.sign(delta) * 0.035 }
}

// Vibe Together plays slightly behind the live room timeline. Both devices use
// the same cushion, so they stay in sync with each other while small stalls and
// jitter no longer force immediate seeks.
export const TOGETHER_SYNC_DELAY_MS = 700
export const TOGETHER_SEEK_COOLDOWN_MS = 6000
export const TOGETHER_BIG_JUMP_SECONDS = 6

export function togetherTarget(room, localNow, delayMs = TOGETHER_SYNC_DELAY_MS) {
  // Delay the clock before clamping to the start and end of the track.
  return roomPosition(room, localNow - (delayMs > 0 ? delayMs : 0))
}

// Keep a shared room smooth on unstable streams: seek only for a real error
// while the player is settled, and let playback rate absorb smaller drift.
// A seek right after a seek or a buffer stall used to re-trigger buffering in
// a loop, which is what made the song stop and start repeatedly.
export function togetherSyncDecision({
  delta,
  threshold = 1.2,
  sinceSeekMs = Infinity,
  sinceBufferMs = Infinity,
  cooldownMs = TOGETHER_SEEK_COOLDOWN_MS,
  bigJumpSeconds = TOGETHER_BIG_JUMP_SECONDS,
  provider = 'b2',
} = {}) {
  const abs = Math.abs(delta || 0)
  if (provider === 'youtube') {
    // YouTube IFrame API only supports discrete speeds; never send fractional
    // playback rates. Use a wider threshold + longer cooldown with seeks only.
    const ytThreshold = Math.max(threshold, YOUTUBE_DRIFT_THRESHOLD_S)
    const ytCooldown = Math.max(cooldownMs, YOUTUBE_SEEK_COOLDOWN_MS)
    const ytBigJump = Math.max(bigJumpSeconds, YOUTUBE_BIG_JUMP_SECONDS)
    if (abs < ytThreshold) return { seek: false, rate: 1 }
    const settling = sinceSeekMs < ytCooldown || sinceBufferMs < ytCooldown
    if (!settling || abs >= ytBigJump) return { seek: true, rate: 1 }
    return { seek: false, rate: 1 }
  }
  if (abs < 0.25) return { seek: false, rate: 1 }
  const settling = sinceSeekMs < cooldownMs || sinceBufferMs < cooldownMs
  if (abs >= threshold && (!settling || abs >= bigJumpSeconds)) {
    return { seek: true, rate: 1 }
  }
  const maxRate = abs >= 1 ? 0.08 : 0.04
  const rate = 1 + Math.sign(delta) * Math.min(maxRate, Math.max(0.015, abs * 0.05))
  return { seek: false, rate }
}

// A join can race a host gesture. Retry once only when all the transport
// fields still match the timeline that the host actually saw.
export function canRetryTransport(action, before, after) {
  return ['play', 'pause', 'seek'].includes(action) && after.state === 'joined'
    && after.revision > before.revision && Boolean(after.track)
    && ['id', 'host_id', 'control_version', 'track_id', 'playing', 'anchor_ms', 'position_ms'].every(
      field => before[field] === after[field])
}

export function clockSample(previous, start, finish, data) {
  // Server timestamps are sampled after processing. Subtract server work
  // before estimating one-way transport time. Never mix device wall clocks.
  const rtt = Math.max(0, finish - start - (data.processing_ms || 0))
  const offset = data.server_ms + Math.min(1500, rtt / 2) - finish
  if (!previous || Math.abs(previous.offset - offset) > 3000) return { offset, rtt }
  const weight = rtt > previous.rtt + 300 ? 0.05 : 0.35
  return { offset: previous.offset + weight * (offset - previous.offset), rtt: previous.rtt * 0.8 + rtt * 0.2 }
}
