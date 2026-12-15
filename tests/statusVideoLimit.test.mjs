import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  formatClipTime, moveClip, statusCrop, statusEncodingBudget,
  STATUS_VIDEO_MAX_SECONDS, STATUS_VIDEO_TARGET_BYTES,
} from '../src/utils/statusVideo.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('drag either edge or move the entire clip without reversing or crossing limits', () => {
  const full = { start: 0, end: 150 }
  assert.equal(STATUS_VIDEO_MAX_SECONDS, 60)
  assert.deepEqual(moveClip(full, 'start', 21, 150), { start: 21, end: 81 })
  const part = moveClip(full, 'end', 90, 150)
  assert.deepEqual(part, { start: 30, end: 90 })
  assert.deepEqual(moveClip(part, 'move', 120, 150), { start: 90, end: 150 })
  assert.deepEqual(moveClip(part, 'move', -1, 150), { start: 0, end: 60 })
  assert.deepEqual(moveClip(part, 'start', 95, 150), { start: 89, end: 90 })
  assert.deepEqual(moveClip(part, 'end', 25, 150), { start: 30, end: 31 })
  assert.equal(formatClipTime(59.99), '1:00')
})

test('crop matches the viewport, clamps pan and reserves room for audio', () => {
  assert.equal(statusCrop(1920, 1080), null)
  assert.deepEqual(statusCrop(1920, 1080, { ratio: 1 }), { width: 1080, height: 1080, left: 420, top: 0 })
  assert.deepEqual(statusCrop(1080, 1920, { ratio: 1, y: 2 }), { width: 1080, height: 1080, left: 0, top: 840 })
  assert.equal(statusEncodingBudget(30, true).maxDimension, 1920)
  assert.equal(statusEncodingBudget(30, false).bitrate - statusEncodingBudget(30, true).bitrate, 160000)
  assert.throws(() => statusEncodingBudget(600, true), /shorter clip/)
})

test('unedited video uploads unchanged through 15 MB, editing and compression preserve audio and source timing', () => {
  const composer = read('src/components/StatusComposerModal.jsx')
  const upload = read('src/store/statusUpload.js')
  const exporter = read('src/utils/statusVideoExport.js')
  assert.equal(STATUS_VIDEO_TARGET_BYTES, 15 * 1024 * 1024)
  assert.match(upload, /clip \|\| crop\?\.ratio \|\| file.size > STATUS_VIDEO_TARGET_BYTES/)
  assert.match(exporter, /checkTracks\(candidate, Boolean\(audio\)\)/)
  assert.doesNotMatch(exporter, /captureStream|frameRate:/)
  assert.match(upload, /compressImageForChat\(file\)/)
  assert.match(composer, /if \(started\) onClose/)
  assert.match(upload, /onUploadProgress/)
  assert.match(upload, /new Worker/)
  assert.doesNotMatch(composer, /server limit|must be under 30MB/)

  const routes = read('backend/chat_routes.py')
  assert.match(routes, /STATUS_VIDEO_MAX_SECONDS = 60/)
  assert.match(routes, /STATUS_VIDEO_MAX_BYTES = 15 \* 1024 \* 1024/)
  // Backend guard is gated on the status scope AND size, so chat video
  // uploads and every other business flow keep their existing behaviour.
  assert.match(routes, /upload_scope == 'status' and declared_kind == 'video'/)
  assert.match(routes, /len\(file_bytes\) > STATUS_VIDEO_MAX_BYTES/)
  assert.match(routes, /_probe_mp4_duration_seconds/)
})
