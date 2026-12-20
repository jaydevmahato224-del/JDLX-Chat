// Pure reliability helpers for live calls: ICE-restart decisions and the
// adaptive video-bitrate ladder. Kept free of store/DOM access so the policy
// can be unit-tested directly; the store owns the timers and the signaling.

export const CALL_ICE_RESTART_MAX_ATTEMPTS = 3
export const CALL_ICE_DISCONNECTED_GRACE_MS = 6000
export const CALL_ICE_RESTART_WAIT_MS = 3000
export const CALL_RING_POLL_MS = 1500
export const CALL_ACTIVE_POLL_MS = 4500
export const CALL_POLL_MAX_BACKOFF_MS = 10000
export const GROUP_VIDEO_MAX_BITRATE = 250000

/**
 * Strip SDP lines rejected by Firefox's strict parser and guarantee a trailing
 * CRLF (Chrome rejects the whole description when the last line lacks a newline).
 */
export function sanitizeRemoteSdp(sdp) {
  if (typeof sdp !== 'string' || !sdp.trim()) return sdp
  const cleaned = sdp
    .replace(/a=extmap-allow-mixed\r\n/g, '')
    .replace(/a=extmap-allow-mixed\n/g, '')
    .replace(/a=ssrc:\d+ msid:[^\r\n]*(\r?\n|$)/g, '')
  return /\n$/.test(cleaned) ? cleaned : cleaned + '\r\n'
}

/**
 * Combine connectionState and iceConnectionState so Android WebViews that report
 * ICE failure/disconnection seconds before connectionState still recover fast.
 */
export function resolveEffectiveCallState(connectionState, iceConnectionState) {
  if (connectionState === 'closed' || iceConnectionState === 'closed') return 'closed'
  if (connectionState === 'failed' || iceConnectionState === 'failed') return 'failed'
  if (connectionState === 'connected' && (!iceConnectionState || iceConnectionState === 'connected' || iceConnectionState === 'completed')) {
    return 'connected'
  }
  if (connectionState === 'disconnected' || iceConnectionState === 'disconnected') return 'disconnected'
  return connectionState || iceConnectionState || 'connecting'
}

/**
 * Adaptive signaling poll interval: fast while ringing/connecting (so a dropped
 * realtime broadcast adds minimal setup delay), calmer once media is flowing
 * (lower DB load & radio wakeups during long calls).
 */
export function callStatePollDelayMs({ serverState = null, connectionState = null } = {}) {
  if (serverState === 'active' && connectionState === 'connected') {
    return CALL_ACTIVE_POLL_MS
  }
  return CALL_RING_POLL_MS
}

// Delay before the next restart attempt after a failed one (1-indexed by the
// attempt that just failed). Bounded so a dying network still gets a prompt
// retry, without hammering the signaling endpoints.
export function iceRestartRetryDelayMs(failedAttempt) {
  const attempt = Math.max(1, Math.floor(Number(failedAttempt) || 1))
  if (attempt <= 1) return 2000
  if (attempt === 2) return 5000
  return 10000
}

/**
 * Decide what to do about a peer-connection state.
 * - 'restart': the caller should re-offer with iceRestart (stable only).
 * - 'wait': not stable yet (e.g. still have-local-offer while ringing);
 *   re-check after a short delay instead of burning an attempt.
 * - 'giveup': restart budget exhausted on a dead connection.
 * - 'none': nothing to do (healthy, already in flight, or callee side —
 *   the callee cannot offer; it answers the caller's restart offer, and the
 *   caller's own consent checks fail within ~30s if only the callee is dead).
 */
export function decideIceRestart({
  connectionState = null,
  signalingState = null,
  attempts = 0,
  inFlight = false,
  isCaller = false,
} = {}) {
  if (inFlight) return { action: 'none', reason: 'in-flight' }
  if (connectionState !== 'disconnected' && connectionState !== 'failed') {
    return { action: 'none', reason: 'healthy' }
  }
  if (!isCaller) return { action: 'none', reason: 'not-caller' }
  if (attempts >= CALL_ICE_RESTART_MAX_ATTEMPTS) {
    return { action: 'giveup', reason: 'attempts-exhausted' }
  }
  if (signalingState && signalingState !== 'stable') {
    return { action: 'wait', reason: 'not-stable', delayMs: CALL_ICE_RESTART_WAIT_MS }
  }
  return { action: 'restart', reason: connectionState }
}

// Video sender ceiling ladder (bits/sec), best first. Voice stays at the
// fixed low-data Opus profile regardless; video steps down this ladder when
// the link cannot carry it so congestion stops starving the audio.
export const VIDEO_BITRATE_LADDER = [400000, 250000, 150000, 80000, 30000]

export function classifyCallNetwork({ packetLossPct = null, rttMs = null, jitterMs = null } = {}) {
  const loss = Number.isFinite(packetLossPct) ? Math.max(0, packetLossPct) : null
  const rtt = Number.isFinite(rttMs) ? Math.max(0, rttMs) : null
  const jitter = Number.isFinite(jitterMs) ? Math.max(0, jitterMs) : null
  if (loss === null && rtt === null && jitter === null) return null
  if ((loss !== null && loss > 8) || (rtt !== null && rtt > 450)) return 'poor'
  if ((loss !== null && loss > 3.5) || (rtt !== null && rtt > 250) || (jitter !== null && jitter > 50)) return 'fair'
  return 'good'
}

/**
 * One adaptive-bitrate step. Poor samples step down immediately, fair samples
 * step down only when sustained, and good samples step back up only after a
 * streak — so a fluctuating link settles instead of oscillating every sample.
 */
export function stepVideoBitrateState(state, metrics) {
  const level = Math.min(
    VIDEO_BITRATE_LADDER.length - 1,
    Math.max(0, Math.floor(Number(state?.level) || 0)),
  )
  let fairStreak = Math.max(0, Math.floor(Number(state?.fairStreak) || 0))
  let goodStreak = Math.max(0, Math.floor(Number(state?.goodStreak) || 0))
  const tier = classifyCallNetwork(metrics || {})
  let nextLevel = level

  if (tier === 'poor') {
    nextLevel = Math.min(VIDEO_BITRATE_LADDER.length - 1, level + 1)
    fairStreak = 0
    goodStreak = 0
  } else if (tier === 'fair') {
    fairStreak += 1
    goodStreak = 0
    if (fairStreak >= 2) {
      nextLevel = Math.min(VIDEO_BITRATE_LADDER.length - 1, level + 1)
      fairStreak = 0
    }
  } else if (tier === 'good') {
    fairStreak = 0
    goodStreak += 1
    if (goodStreak >= 3 && level > 0) {
      nextLevel = level - 1
      goodStreak = 0
    }
  }

  return { level: nextLevel, fairStreak, goodStreak, changed: nextLevel !== level }
}

// Caps (or re-caps) every video sender's RTP encodings. Best-effort like the
// audio cap: some browsers refuse setParameters before negotiation.
export const applyCallVideoBitrate = async (pc, maxBitrate = VIDEO_BITRATE_LADDER[0]) => {
  if (!pc || typeof pc.getSenders !== 'function') return
  await Promise.all(
    pc.getSenders().map(async (sender) => {
      if (!sender.track || sender.track.kind !== 'video') return
      try {
        const params = sender.getParameters()
        if (!params.encodings || !params.encodings.length) return
        params.encodings.forEach((encoding) => {
          encoding.maxBitrate = maxBitrate
        })
        await sender.setParameters(params)
      } catch (e) {
        // Pre-negotiation refusals are fine: the next stats sample re-applies.
      }
    })
  )
}
