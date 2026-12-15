import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { computeTranscodeBitrate, scaledEvenDimensions } from '../src/utils/videoTrimCompress.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('scaledEvenDimensions caps the longest edge and keeps even dimensions', () => {
  assert.deepEqual(scaledEvenDimensions(1920, 1080, 1280), { width: 1280, height: 720 })
  assert.deepEqual(scaledEvenDimensions(1080, 1920, 1280), { width: 720, height: 1280 })
  assert.deepEqual(scaledEvenDimensions(640, 480, 1280), { width: 640, height: 480 })
  assert.deepEqual(scaledEvenDimensions(1281, 721, 1280), { width: 1280, height: 720 })
  assert.deepEqual(scaledEvenDimensions(0, 0, 1280), { width: 0, height: 0 })
})

test('computeTranscodeBitrate targets the byte budget with safe clamps', () => {
  const target15mb = 15 * 1024 * 1024
  const per60s = computeTranscodeBitrate({ targetMaxBytes: target15mb, durationSeconds: 60 })
  assert.ok(per60s > 1_900_000 && per60s < 2_000_000, `got ${per60s}`)
  // Very long videos floor at a sane minimum instead of producing mush.
  assert.equal(computeTranscodeBitrate({ targetMaxBytes: target15mb, durationSeconds: 3600 }), 400_000)
  // Unknown inputs fall back to the default bitrate.
  assert.equal(computeTranscodeBitrate({}), 2_500_000)
  // Corrective-retry scale lowers the bitrate proportionally.
  const scaled = computeTranscodeBitrate({ targetMaxBytes: target15mb, durationSeconds: 60, scale: 0.5 })
  assert.ok(scaled < per60s && scaled > 900_000, `got ${scaled}`)
})

test('oversized chat videos get a compress-and-send confirm instead of a hard reject', () => {
  const conv = read('src/pages/ChatConversation.jsx')
  assert.match(conv, /transcodeVideoFile/)
  assert.match(conv, /Compress videos to send\?/)
  assert.match(conv, /Compress this video to send\?/)
  // Dialog cancel/back/Esc must resolve the awaited confirm, never hang it.
  assert.match(conv, /onCancel: \(\) => resolve\(false\)/)
  // The old technical server-limit wording is gone from the video branch.
  assert.doesNotMatch(conv, /so the server can deliver it/)
  assert.doesNotMatch(conv, /exceeds the \$\{CHAT_UPLOAD_LIMITS_MB\.video\} MB server limit/)
})

test('media size messages stay friendly and numeric across chat flows', () => {
  const helpers = read('src/utils/uploadHelpers.js')
  assert.match(helpers, /videos up to \$\{limitMb\} MB can be sent/)
  assert.match(helpers, /Tap Compress to shrink it and send/)
  assert.doesNotMatch(helpers, /must be under \$\{limitMb\}MB/)
})

test('first Recovery PIN setup never silently rotates an existing identity', () => {
  const store = read('src/store/useChatStore.js')
  // New identities are born extractable so the first PIN setup can back up
  // the SAME key (and saveRecoveryPin hardens it right after).
  assert.match(store, /getOrCreateIdentityKeypair\(uid, null, \{ extractable: true \}\)/)
  // The legacy non-extractable path refuses to rotate without explicit consent…
  assert.match(store, /rotationWarning: true/)
  assert.match(store, /allowIdentityRotation !== true/)
  // …and seals a matching legacy server backup instead of replacing the key.
  assert.match(store, /preservedLegacy/)

  const modal = read('src/components/RecoveryPinModal.jsx')
  assert.match(modal, /allowIdentityRotation: rotationWarning/)
  assert.match(modal, /rotationWarning/)
  assert.match(modal, /may no longer open here/)
  assert.match(modal, /Set PIN & continue/)
})
