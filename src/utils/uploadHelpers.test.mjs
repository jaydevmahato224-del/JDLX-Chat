import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_UPLOAD_LIMITS_MB,
  MAX_IMAGE_BATCH_COUNT,
  classifyRetryStrategy,
  normalizeUploadFilename,
  validateChatUploadFile,
} from './uploadHelpers.js'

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

function mockUploadFile(name, type, bytes, declaredSize = null) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes)
  return {
    name,
    type,
    size: declaredSize ?? u8.byteLength,
    slice(start = 0, end = u8.byteLength) {
      const sliced = u8.slice(start, end)
      return { arrayBuffer: async () => sliced.buffer }
    },
  }
}

test('Audit #12: validateChatUploadFile rejects spoofed executables, markup, archives, and oversized files', async () => {
  // .exe ("MZ") renamed to .jpg
  const fakeJpg = mockUploadFile('evil.jpg', 'image/jpeg', [0x4d, 0x5a, 0x90, 0x00])
  assert.equal((await validateChatUploadFile(fakeJpg, { allowedKinds: ['image'] })).ok, false)

  // SVG / HTML payload renamed to .png
  const svgBytes = Array.from(Buffer.from('<svg onload=alert(1)></svg>'))
  const fakePng = mockUploadFile('avatar.png', 'image/png', svgBytes)
  assert.equal((await validateChatUploadFile(fakePng, { allowedKinds: ['image'] })).ok, false)

  // ZIP/APK ("PK\x03\x04") disguised as .pdf
  const fakePdf = mockUploadFile('doc.pdf', 'application/pdf', [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00])
  assert.equal((await validateChatUploadFile(fakePdf, { allowedKinds: ['document'] })).ok, false)

  // Oversized image (> CHAT_UPLOAD_LIMITS_MB.image MB)
  const validJpgHeader = [0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]
  const bigJpg = mockUploadFile('huge.jpg', 'image/jpeg', validJpgHeader, (CHAT_UPLOAD_LIMITS_MB.image + 1) * 1024 * 1024)
  const bigRes = await validateChatUploadFile(bigJpg, { allowedKinds: ['image'] })
  assert.equal(bigRes.ok, false)
  assert.equal(bigRes.oversized, true)

  // Valid JPEG, PNG, and PDF headers pass
  assert.deepEqual(
    await validateChatUploadFile(mockUploadFile('photo.jpg', 'image/jpeg', validJpgHeader), { allowedKinds: ['image'] }),
    { ok: true, kind: 'image' }
  )
  assert.deepEqual(
    await validateChatUploadFile(
      mockUploadFile('pic.png', 'image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      { allowedKinds: ['image'] }
    ),
    { ok: true, kind: 'image' }
  )
  assert.deepEqual(
    await validateChatUploadFile(
      mockUploadFile('report.pdf', 'application/pdf', Array.from(Buffer.from('%PDF-1.7\n'))),
      { allowedKinds: ['document'] }
    ),
    { ok: true, kind: 'document' }
  )
})

test('AVIF, HEIC and MOV uploads validate by ftyp brand (not just JPG/PNG)', async () => {
  const ftyp = (brand) => {
    const head = [0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70] // size + 'ftyp'
    return [...head, ...Array.from(Buffer.from(brand)), 0, 0, 0, 0]
  }
  assert.deepEqual(
    await validateChatUploadFile(mockUploadFile('photo.avif', 'image/avif', ftyp('avif')), { allowedKinds: ['image'] }),
    { ok: true, kind: 'image' }
  )
  assert.deepEqual(
    await validateChatUploadFile(mockUploadFile('IMG_0001.HEIC', 'image/heic', ftyp('heic')), { allowedKinds: ['image'] }),
    { ok: true, kind: 'image' }
  )
  assert.deepEqual(
    await validateChatUploadFile(mockUploadFile('clip.mov', 'video/quicktime', ftyp('qt  ')), { allowedKinds: ['video'] }),
    { ok: true, kind: 'video' }
  )
  // A HEIC payload renamed to .mp4 must still be rejected by content sniff.
  const spoofed = await validateChatUploadFile(mockUploadFile('fake.mp4', 'video/mp4', ftyp('heic')), { allowedKinds: ['video'] })
  assert.equal(spoofed.ok, false)
  // Oversized video gets the friendly pre-upload size error.
  const bigVideo = mockUploadFile('long.mov', 'video/quicktime', ftyp('qt  '), (CHAT_UPLOAD_LIMITS_MB.video + 1) * 1024 * 1024)
  const bigVideoRes = await validateChatUploadFile(bigVideo, { allowedKinds: ['video'] })
  assert.equal(bigVideoRes.ok, false)
  assert.equal(bigVideoRes.oversized, true)
  assert.match(bigVideoRes.error, /videos up to 32 MB can be sent/)
})

test('MAX_IMAGE_BATCH_COUNT defines a bounded multi-photo cap', () => {
  assert.equal(MAX_IMAGE_BATCH_COUNT, 30)
  assert.equal(CHAT_UPLOAD_LIMITS_MB.image, 32)
})
