import test from 'node:test'
import assert from 'node:assert/strict'
import {
  CHAT_UPLOAD_LIMITS_MB,
  MAX_IMAGE_BATCH_COUNT,
  classifyRetryStrategy,
  extractPastedFiles,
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
  assert.equal(
    normalizeUploadFilename({ name: 'project files (backup).ZIP', type: 'application/x-zip-compressed' }, 'document'),
    'project_files_backup.zip'
  )
  assert.equal(
    normalizeUploadFilename({ name: 'फ़ाइलें', type: 'application/zip' }, 'document'),
    'chat_document.zip'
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

  // Valid ZIP archives across standard, Windows, Android octet-stream, and empty MIME labels
  const zipHeader = [0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]
  const emptyZipHeader = [0x50, 0x4b, 0x05, 0x06, 0x00, 0x00, 0x00, 0x00]
  for (const [name, mime, bytes] of [
    ['notes.zip', 'application/zip', zipHeader],
    ['backup.ZIP', 'application/x-zip-compressed', zipHeader],
    ['android.zip', 'application/octet-stream', zipHeader],
    ['nomime.zip', '', zipHeader],
    ['empty.zip', 'application/zip', emptyZipHeader],
  ]) {
    assert.deepEqual(
      await validateChatUploadFile(mockUploadFile(name, mime, bytes), { allowedKinds: ['document'] }),
      { ok: true, kind: 'document' },
      `expected ${name} (${mime}) to pass`
    )
  }

  // Disguised/spoofed ZIP and non-ZIP files must be rejected strictly
  assert.equal(
    (await validateChatUploadFile(mockUploadFile('fake.zip', 'application/zip', Array.from(Buffer.from('%PDF-1.7\n'))), { allowedKinds: ['document'] })).ok,
    false
  )
  assert.equal(
    (await validateChatUploadFile(mockUploadFile('evil.zip', 'application/zip', [0x4d, 0x5a, 0x90, 0x00]), { allowedKinds: ['document'] })).ok,
    false
  )
  assert.equal(
    (await validateChatUploadFile(mockUploadFile('archive.jpg', 'image/jpeg', zipHeader), { allowedKinds: ['image'] })).ok,
    false
  )
  assert.equal(
    (await validateChatUploadFile(mockUploadFile('bad.exe', 'application/octet-stream', [0x4d, 0x5a, 0x90, 0x00]))).ok,
    false
  )
  const bigZip = mockUploadFile('huge.zip', 'application/zip', zipHeader, (CHAT_UPLOAD_LIMITS_MB.document + 1) * 1024 * 1024)
  const bigZipRes = await validateChatUploadFile(bigZip, { allowedKinds: ['document'] })
  assert.equal(bigZipRes.ok, false)
  assert.equal(bigZipRes.oversized, true)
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

test('extractPastedFiles extracts pasted ZIP/PDF files, keeps filenames, handles unnamed screenshots, and ignores text-only clipboard', () => {
  const zipFile = { name: 'backup.zip', type: 'application/zip', size: 100 }
  assert.deepEqual(
    extractPastedFiles({
      files: [zipFile],
      items: [
        { kind: 'string', type: 'text/plain', getAsFile: () => null },
        { kind: 'file', type: 'application/zip', getAsFile: () => zipFile },
      ],
    }),
    [zipFile]
  )

  const unnamedImg = new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: 'image/png' })
  const screenshots = extractPastedFiles(
    { files: [], items: [{ kind: 'file', type: 'image/png', getAsFile: () => unnamedImg }] },
    1700000000000
  )
  assert.equal(screenshots.length, 1)
  assert.equal(screenshots[0].name, 'screenshot_1700000000000.png')

  // Plain text paste returns empty array so normal text pasting is untouched
  assert.deepEqual(
    extractPastedFiles({
      files: [],
      items: [{ kind: 'string', type: 'text/plain', getAsFile: () => null }],
    }),
    []
  )
  assert.deepEqual(extractPastedFiles(null), [])
})
