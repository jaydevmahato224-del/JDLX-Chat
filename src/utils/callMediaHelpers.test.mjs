import assert from 'node:assert/strict'
import test from 'node:test'
import { CALL_VIDEO_CONSTRAINTS, acquireCallMediaStream, describeCallMediaError } from './callMediaHelpers.js'

test('describeCallMediaError distinguishes video permissions, busy camera, and unsupported HTTPS context', () => {
  const unavailableErr = Object.assign(new Error('missing'), { code: 'MEDIA_UNAVAILABLE' })
  assert.match(describeCallMediaError(unavailableErr, true), /Camera and microphone access requires HTTPS/)

  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
  assert.match(describeCallMediaError(denied, true), /Camera or microphone permission denied/)
  assert.match(describeCallMediaError(denied, false), /Microphone permission denied/)

  const busy = Object.assign(new Error('busy'), { name: 'NotReadableError' })
  assert.match(describeCallMediaError(busy, true), /already in use/)
})

test('acquireCallMediaStream falls back from ideal facingMode to plain video:true on OverconstrainedError', async () => {
  const seen = []
  const fakeStream = { id: 'stream-fallback', getVideoTracks: () => [{ kind: 'video' }] }
  const mediaDevices = {
    async getUserMedia(constraints) {
      seen.push(constraints)
      if (typeof constraints.video === 'object') {
        throw Object.assign(new Error('Overconstrained'), { name: 'OverconstrainedError' })
      }
      return fakeStream
    },
  }

  const stream = await acquireCallMediaStream({
    wantVideo: true,
    mediaDevices,
    audioConstraints: { echoCancellation: true, channelCount: 1 },
  })
  assert.equal(stream, fakeStream)
  assert.equal(seen.length, 2)
  assert.deepEqual(seen[0].video, CALL_VIDEO_CONSTRAINTS)
  assert.deepEqual(seen[0].video.facingMode, { ideal: 'user' })
  assert.equal(seen[1].video, true)
})

test('acquireCallMediaStream does not re-prompt after NotAllowedError and combines warm mic track for video calls', async () => {
  let promptCount = 0
  await assert.rejects(
    acquireCallMediaStream({
      wantVideo: true,
      mediaDevices: {
        async getUserMedia() {
          promptCount += 1
          throw Object.assign(new Error('denied'), { name: 'NotAllowedError' })
        },
      },
    }),
    /denied/
  )
  assert.equal(promptCount, 1)

  const warmMic = { kind: 'audio', stop() {} }
  const combined = await acquireCallMediaStream({
    wantVideo: true,
    warmMicTrack: warmMic,
    mediaDevices: {
      async getUserMedia(c) {
        assert.equal(c.audio, false)
        return { getVideoTracks: () => [{ kind: 'video', id: 'v1' }] }
      },
    },
    createStream: (tracks) => ({ tracks }),
  })
  assert.deepEqual(combined.tracks.map((t) => t.kind), ['audio', 'video'])
})
