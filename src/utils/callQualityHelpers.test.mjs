import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatCallTimer,
  computeCallQualityFromStats,
  extractRtcStatsMetrics,
} from './callQualityHelpers.js'

test('formatCallTimer formats padded mm:ss and h:mm:ss', () => {
  assert.equal(formatCallTimer(0), '00:00')
  assert.equal(formatCallTimer(7), '00:07')
  assert.equal(formatCallTimer(65), '01:05')
  assert.equal(formatCallTimer(3665), '1:01:05')
})

test('computeCallQualityFromStats grades signal bars from connection state and metrics', () => {
  assert.equal(computeCallQualityFromStats({ connectionState: 'connecting' }).bars, 2)
  assert.equal(computeCallQualityFromStats({ connectionState: 'disconnected' }).bars, 1)

  const exc = computeCallQualityFromStats({
    connectionState: 'connected',
    rttMs: 42,
    packetLossPct: 0.2,
    jitterMs: 8,
  })
  assert.equal(exc.bars, 4)
  assert.equal(exc.tier, 'excellent')
  assert.equal(exc.rttMs, 42)

  const good = computeCallQualityFromStats({
    connectionState: 'connected',
    rttMs: 180,
    packetLossPct: 1.5,
  })
  assert.equal(good.bars, 3)

  const fair = computeCallQualityFromStats({
    connectionState: 'connected',
    rttMs: 360,
    packetLossPct: 5,
  })
  assert.equal(fair.bars, 2)

  const poor = computeCallQualityFromStats({
    connectionState: 'connected',
    rttMs: 620,
    packetLossPct: 12,
  })
  assert.equal(poor.bars, 1)
})

test('extractRtcStatsMetrics reads candidate-pair RTT and inbound packet loss cleanly', () => {
  const report = new Map([
    ['cp1', { type: 'candidate-pair', nominated: true, state: 'succeeded', currentRoundTripTime: 0.064 }],
    ['in1', { type: 'inbound-rtp', packetsReceived: 980, packetsLost: 20, jitter: 0.014 }],
  ])
  const metrics = extractRtcStatsMetrics(report)
  assert.equal(Math.round(metrics.rttMs), 64)
  assert.equal(Math.round(metrics.packetLossPct), 2)
  assert.equal(Math.round(metrics.jitterMs), 14)
})
