import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CALL_ICE_RESTART_MAX_ATTEMPTS,
  VIDEO_BITRATE_LADDER,
  applyCallVideoBitrate,
  classifyCallNetwork,
  decideIceRestart,
  iceRestartRetryDelayMs,
  stepVideoBitrateState,
} from './callReliability.js'

test('decideIceRestart restarts the caller on failed stable connections', () => {
  assert.equal(decideIceRestart({
    connectionState: 'failed', signalingState: 'stable', attempts: 0, isCaller: true,
  }).action, 'restart')
  assert.equal(decideIceRestart({
    connectionState: 'disconnected', signalingState: 'stable', attempts: 2, isCaller: true,
  }).action, 'restart')
})

test('decideIceRestart never lets the callee offer and does nothing while healthy or in flight', () => {
  assert.equal(decideIceRestart({
    connectionState: 'failed', signalingState: 'stable', attempts: 0, isCaller: false,
  }).action, 'none')
  assert.equal(decideIceRestart({
    connectionState: 'connected', signalingState: 'stable', attempts: 0, isCaller: true,
  }).action, 'none')
  assert.equal(decideIceRestart({
    connectionState: 'failed', signalingState: 'stable', attempts: 0, inFlight: true, isCaller: true,
  }).action, 'none')
})

test('decideIceRestart waits while unstable and gives up after the attempt budget', () => {
  const waiting = decideIceRestart({
    connectionState: 'failed', signalingState: 'have-local-offer', attempts: 0, isCaller: true,
  })
  assert.equal(waiting.action, 'wait')
  assert.ok(waiting.delayMs > 0)
  assert.equal(decideIceRestart({
    connectionState: 'failed',
    signalingState: 'stable',
    attempts: CALL_ICE_RESTART_MAX_ATTEMPTS,
    isCaller: true,
  }).action, 'giveup')
})

test('iceRestartRetryDelayMs backs off and stays bounded', () => {
  assert.equal(iceRestartRetryDelayMs(1), 2000)
  assert.ok(iceRestartRetryDelayMs(2) > iceRestartRetryDelayMs(1))
  assert.ok(iceRestartRetryDelayMs(9) <= 10000)
})

test('stepVideoBitrateState steps down fast on poor links and recovers slowly', () => {
  let state = { level: 0, fairStreak: 0, goodStreak: 0 }
  state = stepVideoBitrateState(state, { packetLossPct: 12, rttMs: 300 })
  assert.equal(state.level, 1)
  assert.equal(state.changed, true)

  // One fair sample holds; the second sustained fair sample steps down.
  state = stepVideoBitrateState(state, { packetLossPct: 5, rttMs: 300 })
  assert.equal(state.level, 1)
  state = stepVideoBitrateState(state, { packetLossPct: 5, rttMs: 300 })
  assert.equal(state.level, 2)

  // Recovery needs a three-sample good streak.
  state = stepVideoBitrateState(state, { packetLossPct: 0.5, rttMs: 90, jitterMs: 10 })
  assert.equal(state.level, 2)
  state = stepVideoBitrateState(state, { packetLossPct: 0.5, rttMs: 90, jitterMs: 10 })
  assert.equal(state.level, 2)
  state = stepVideoBitrateState(state, { packetLossPct: 0.5, rttMs: 90, jitterMs: 10 })
  assert.equal(state.level, 1)
})

test('stepVideoBitrateState clamps to the ladder and ignores empty metrics', () => {
  let state = { level: VIDEO_BITRATE_LADDER.length - 1, fairStreak: 0, goodStreak: 0 }
  state = stepVideoBitrateState(state, { packetLossPct: 40, rttMs: 900 })
  assert.equal(state.level, VIDEO_BITRATE_LADDER.length - 1)
  const held = stepVideoBitrateState(state, {})
  assert.deepEqual(
    { level: held.level, changed: held.changed },
    { level: VIDEO_BITRATE_LADDER.length - 1, changed: false },
  )
  assert.equal(classifyCallNetwork({}), null)
  assert.equal(classifyCallNetwork({ packetLossPct: 20 }), 'poor')
})

test('applyCallVideoBitrate caps only video senders', async () => {
  const seen = []
  const makeSender = (kind) => ({
    track: { kind },
    getParameters: () => ({ encodings: [{ maxBitrate: 0 }] }),
    setParameters: async (params) => { seen.push([kind, params.encodings[0].maxBitrate]) },
  })
  const pc = { getSenders: () => [makeSender('audio'), makeSender('video')] }
  await applyCallVideoBitrate(pc, 150000)
  assert.deepEqual(seen, [['video', 150000]])
  await applyCallVideoBitrate(null)
  await applyCallVideoBitrate({})
})
