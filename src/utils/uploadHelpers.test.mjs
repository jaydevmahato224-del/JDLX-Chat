import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeUploadFilename, classifyRetryStrategy } from './uploadHelpers.js'

test('normalizeUploadFilename preserves clean ASCII names and fixes emoji/missing names', () => {
  assert.equal(
    normalizeUploadFilename({ name: 'vacation_01.JPG', type: 'image/jpeg' }, 'image'),
    'vacation_01.jpg'
  )
  assert.equal(
    normalizeUploadFilename({ name: '❤️.png', type: 'image/png' }, 'image'),
    'chat_image.png'
  )
  assert.equal(
    normalizeUploadFilename({ name: 'फ़ोटो 🎉.jpg', type: 'image/jpeg' }, 'image'),
    'chat_image.jpg'
  )
  assert.equal(
    normalizeUploadFilename({ name: 'content_12345', type: 'image/webp' }, 'image'),
    'content_12345.webp'
  )
  assert.equal(
    normalizeUploadFilename({ name: '', type: 'audio/mp4' }, 'audio'),
    'chat_audio.m4a'
  )
  assert.equal(
    normalizeUploadFilename({ name: 'report final (v2).pdf', type: 'application/pdf' }, 'document'),
    'report_final_v2.pdf'
  )
})

test('classifyRetryStrategy distinguishes stage-1 upload failures from stage-2 send failures', () => {
  assert.equal(
    classifyRetryStrategy({ _uploadFailed: true, media_url: 'blob:http://localhost/1', _rawFile: {} }),
    'upload'
  )
  assert.equal(
    classifyRetryStrategy({ _uploadFailed: false, _failed: true, media_url: 'blob:http://localhost/1', _rawFile: {} }),
    'upload'
  )
  assert.equal(
    classifyRetryStrategy({ _uploadFailed: false, _failed: true, media_url: '/static/uploads/chat_1.jpg?m=sig', _rawFile: {} }),
    'message'
  )
  assert.equal(
    classifyRetryStrategy({ _failed: true, media_url: null, message: 'hi' }),
    'message'
  )
  assert.equal(classifyRetryStrategy(null), 'none')
})
