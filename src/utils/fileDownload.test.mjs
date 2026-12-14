import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildDownloadFetchCandidates,
  buildForcedDownloadUrl,
  dataUrlToBlob,
  extensionFromMimeType,
  inferDownloadFilename,
  isBackendMediaPathUrl,
  isValidDownloadedBlob,
  readDownloadDestination,
  sanitizeDownloadFilename,
  writeDownloadDestination,
} from './fileDownloadHelpers.js'

test('inferDownloadFilename cleans server prefixes and detects mime extensions', () => {
  for (const [type, ext] of [['image/heic', 'heic'], ['image/heif', 'heif'], ['image/avif', 'avif'], ['video/quicktime', 'mov']]) {
    assert.equal(inferDownloadFilename({ url: 'blob:local', customName: 'Download', mimeType: type }), 'Download.' + ext)
  }
  assert.equal(
    inferDownloadFilename({
      url: 'https://jdlx-chat-production.up.railway.app/static/uploads/chat_0123456789abcdef_Report.pdf?m=sig123',
      fallbackPrefix: 'JDLX_Document',
    }),
    'Report.pdf'
  )

  assert.equal(
    inferDownloadFilename({
      url: 'blob:https://chat.jdlxmobile.in/1234-5678',
      mimeType: 'image/png',
      fallbackPrefix: 'JDLX_Photo',
      timestampTag: '20261202140000',
    }),
    'JDLX_Photo_20261202140000.png'
  )

  assert.equal(
    inferDownloadFilename({
      customName: 'jdlx-memories-2026-12-02',
      mimeType: 'application/json',
    }),
    'jdlx-memories-2026-12-02.json'
  )
})

test('buildForcedDownloadUrl preserves signatures on backend URLs and leaves external CDN untouched', () => {
  const signedUpload = 'https://jdlx-chat-production.up.railway.app/static/uploads/chat_abc123456789_photo.jpg?m=mysig'
  assert.equal(isBackendMediaPathUrl(signedUpload), true)
  const forced = buildForcedDownloadUrl(signedUpload, 'My Photo.jpg')
  const parsed = new URL(forced)
  assert.equal(parsed.searchParams.get('m'), 'mysig')
  assert.equal(parsed.searchParams.get('download'), '1')
  assert.equal(parsed.searchParams.get('filename'), 'My_Photo.jpg')

  const externalSigned = 'https://bucket.r2.cloudflarestorage.com/abc.jpg?X-Amz-Signature=deadbeef'
  assert.equal(isBackendMediaPathUrl(externalSigned), false)
  assert.equal(buildForcedDownloadUrl(externalSigned, 'abc.jpg'), externalSigned)
})

test('sanitizeDownloadFilename, candidates, mime map, and blob validation handle edge cases', () => {
  assert.equal(sanitizeDownloadFilename('../../etc/passwd'), 'passwd')
  assert.equal(extensionFromMimeType('application/pdf; charset=utf-8'), 'pdf')
  assert.deepEqual(
    buildDownloadFetchCandidates('https://a.test/x.png', 'https://a.test/x.png'),
    ['https://a.test/x.png']
  )
  assert.deepEqual(
    buildDownloadFetchCandidates(
      'https://a.test/static/uploads/x.jpg?m=expired',
      'https://a.test/api/media-proxy/x.jpg?m=expired'
    ),
    [
      'https://a.test/static/uploads/x.jpg?m=expired',
      'https://a.test/static/uploads/x.jpg',
      'https://a.test/api/media-proxy/x.jpg?m=expired',
      'https://a.test/api/media-proxy/x.jpg',
    ]
  )
  assert.deepEqual(
    buildDownloadFetchCandidates('https://cdn.test/x.jpg?m=keepme'),
    ['https://cdn.test/x.jpg?m=keepme']
  )
  assert.equal(isValidDownloadedBlob({ size: 256, type: 'text/html' }, 'text/html'), false)
  assert.equal(isValidDownloadedBlob({ size: 256, type: 'image/png' }, 'image/png'), true)
  assert.equal(isValidDownloadedBlob({ size: 0, type: 'image/png' }, 'image/png'), false)
})

test('download destination defaults to gallery and only accepts app/gallery', () => {
  const store = new Map()
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  }
  assert.equal(readDownloadDestination(storage), 'gallery')
  assert.equal(writeDownloadDestination('app', storage), 'app')
  assert.equal(readDownloadDestination(storage), 'app')
  assert.equal(writeDownloadDestination('bogus', storage), 'gallery')
  assert.equal(readDownloadDestination(storage), 'gallery')
  assert.equal(readDownloadDestination(null), 'gallery')
})

test('dataUrlToBlob decodes base64 and plain data URIs without fetch()', async () => {
  const png = dataUrlToBlob('data:image/png;base64,iVBORw0KGgo=')
  assert.ok(png instanceof Blob)
  assert.equal(png.type, 'image/png')
  assert.equal(png.size, 8)

  const txt = dataUrlToBlob('data:text/plain,Hello%20JDLX')
  assert.ok(txt instanceof Blob)
  assert.equal(txt.type, 'text/plain')
  assert.equal(await txt.text(), 'Hello JDLX')

  assert.equal(dataUrlToBlob('https://example.com/a.jpg'), null)
  assert.equal(dataUrlToBlob('data:invalid'), null)
})
