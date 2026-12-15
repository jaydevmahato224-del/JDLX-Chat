import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('status video rule: <=15MB uploads as-is at any length, larger compresses, trim is manual fallback', () => {
  const composer = read('src/components/StatusComposerModal.jsx')
  assert.match(composer, /STATUS_VIDEO_MAX_SECONDS = 60/)
  assert.match(composer, /STATUS_VIDEO_TARGET_BYTES = 15 \* 1024 \* 1024/)
  // Already-compressed (<= target) videos skip compression entirely.
  assert.match(composer, /selectedFile\.size > STATUS_VIDEO_TARGET_BYTES/)
  assert.match(composer, /transcodeVideoFile/)
  // Manual, user-driven trimming only — sliders the user moves themselves.
  assert.match(composer, /showStatusTrimPanel/)
  assert.match(composer, /aria-label="Trim start"/)
  assert.match(composer, /aria-label="Trim end"/)
  assert.match(composer, /setTrimMode\(true\)/)
  // Status images keep going through the shared chat image compressor — the
  // video rules must not bypass or alter that pipeline.
  assert.match(composer, /compressImageForChat\(selectedFile\)/)
  // Friendly wording only: no raw server-limit jargon in the composer.
  assert.doesNotMatch(composer, /server limit/)
  assert.doesNotMatch(composer, /must be under 30MB/)

  const routes = read('backend/chat_routes.py')
  assert.match(routes, /STATUS_VIDEO_MAX_SECONDS = 60/)
  assert.match(routes, /STATUS_VIDEO_MAX_BYTES = 15 \* 1024 \* 1024/)
  // Backend guard is gated on the status scope AND size, so chat video
  // uploads and every other business flow keep their existing behaviour.
  assert.match(routes, /upload_scope == 'status' and declared_kind == 'video'/)
  assert.match(routes, /len\(file_bytes\) > STATUS_VIDEO_MAX_BYTES/)
  assert.match(routes, /_probe_mp4_duration_seconds/)
})
