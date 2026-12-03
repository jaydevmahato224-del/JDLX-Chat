/**
 * Pure WebRTC call-quality scoring and prominent timer formatting helpers.
 */

export function formatCallTimer(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0))
  const hrs = Math.floor(total / 3600)
  const mins = Math.floor((total % 3600) / 60)
  const secs = total % 60
  const pad = (n) => (n < 10 ? `0${n}` : String(n))
  if (hrs > 0) {
    return `${hrs}:${pad(mins)}:${pad(secs)}`
  }
  return `${pad(mins)}:${pad(secs)}`
}

export function computeCallQualityFromStats({
  connectionState = null,
  rttMs = null,
  packetLossPct = null,
  jitterMs = null,
} = {}) {
  if (connectionState === 'disconnected' || connectionState === 'failed' || connectionState === 'closed') {
    return {
      bars: 1,
      tier: 'reconnecting',
      label: 'Poor · Reconnecting',
      rttMs: Number.isFinite(rttMs) ? Math.round(rttMs) : null,
      packetLossPct: Number.isFinite(packetLossPct) ? Number(packetLossPct.toFixed(1)) : null,
    }
  }

  if (connectionState !== 'connected') {
    return {
      bars: 2,
      tier: 'connecting',
      label: 'Connecting',
      rttMs: null,
      packetLossPct: null,
    }
  }

  const rtt = Number.isFinite(rttMs) ? Math.max(0, rttMs) : null
  const loss = Number.isFinite(packetLossPct) ? Math.max(0, packetLossPct) : null
  const jitter = Number.isFinite(jitterMs) ? Math.max(0, jitterMs) : null

  if (rtt === null && loss === null && jitter === null) {
    return {
      bars: 4,
      tier: 'good',
      label: 'Connected',
      rttMs: null,
      packetLossPct: null,
    }
  }

  const effectiveRtt = rtt ?? 0
  const effectiveLoss = loss ?? 0
  const effectiveJitter = jitter ?? 0

  if (effectiveRtt <= 120 && effectiveLoss <= 1 && effectiveJitter <= 25) {
    return {
      bars: 4,
      tier: 'excellent',
      label: 'Excellent',
      rttMs: rtt !== null ? Math.round(rtt) : null,
      packetLossPct: loss !== null ? Number(loss.toFixed(1)) : null,
    }
  }

  if (effectiveRtt <= 250 && effectiveLoss <= 3.5 && effectiveJitter <= 50) {
    return {
      bars: 3,
      tier: 'good',
      label: 'Good',
      rttMs: rtt !== null ? Math.round(rtt) : null,
      packetLossPct: loss !== null ? Number(loss.toFixed(1)) : null,
    }
  }

  if (effectiveRtt <= 450 && effectiveLoss <= 8) {
    return {
      bars: 2,
      tier: 'fair',
      label: 'Fair',
      rttMs: rtt !== null ? Math.round(rtt) : null,
      packetLossPct: loss !== null ? Number(loss.toFixed(1)) : null,
    }
  }

  return {
    bars: 1,
    tier: 'poor',
    label: 'Weak signal',
    rttMs: rtt !== null ? Math.round(rtt) : null,
    packetLossPct: loss !== null ? Number(loss.toFixed(1)) : null,
  }
}

/**
 * Extract RTT, packet loss percentage, and jitter from a browser RTCStatsReport
 * (or iterable of stat objects in unit tests).
 */
export function extractRtcStatsMetrics(statsReport) {
  if (!statsReport || typeof statsReport.forEach !== 'function') {
    return { rttMs: null, packetLossPct: null, jitterMs: null }
  }

  let rttMs = null
  let fallbackRttMs = null
  let totalLost = 0
  let totalReceived = 0
  let sawInbound = false
  let remoteLossFraction = null
  let jitterMs = null

  statsReport.forEach((stat) => {
    if (!stat || typeof stat !== 'object') return

    if (stat.type === 'candidate-pair') {
      const rttSec = Number(stat.currentRoundTripTime)
      if (Number.isFinite(rttSec) && rttSec >= 0) {
        if (stat.nominated || stat.state === 'succeeded') {
          rttMs = rttSec * 1000
        } else if (fallbackRttMs === null) {
          fallbackRttMs = rttSec * 1000
        }
      }
    } else if (stat.type === 'remote-inbound-rtp') {
      const rttSec = Number(stat.roundTripTime)
      if (Number.isFinite(rttSec) && rttSec >= 0 && rttMs === null) {
        fallbackRttMs = rttSec * 1000
      }
      const frac = Number(stat.fractionLost)
      if (Number.isFinite(frac) && frac >= 0) {
        remoteLossFraction = Math.max(remoteLossFraction ?? 0, frac * 100)
      }
    } else if (stat.type === 'inbound-rtp' && !stat.isRemote) {
      const recv = Number(stat.packetsReceived) || 0
      const lost = Number(stat.packetsLost) || 0
      if (recv > 0 || lost > 0) {
        sawInbound = true
        totalReceived += Math.max(0, recv)
        totalLost += Math.max(0, lost)
      }
      const jitSec = Number(stat.jitter)
      if (Number.isFinite(jitSec) && jitSec >= 0) {
        jitterMs = Math.max(jitterMs ?? 0, jitSec * 1000)
      }
    }
  })

  const resolvedRtt = rttMs ?? fallbackRttMs
  let packetLossPct = null
  if (sawInbound && totalReceived + totalLost > 0) {
    packetLossPct = (totalLost / (totalReceived + totalLost)) * 100
  } else if (remoteLossFraction !== null) {
    packetLossPct = remoteLossFraction
  }

  return { rttMs: resolvedRtt, packetLossPct, jitterMs }
}
