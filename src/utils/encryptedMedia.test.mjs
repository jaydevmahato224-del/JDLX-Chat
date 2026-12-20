import assert from 'node:assert/strict'
import test from 'node:test'
import {
  MEDIA_MAGIC_STR,
  MEDIA_OVERHEAD_BYTES,
  buildEncryptedMediaEnvelope,
  clearEncryptedMediaCache,
  decryptMediaBytes,
  encryptMediaBytes,
  getCachedEncryptedMediaUrl,
  hasEncryptedMediaMagic,
  isEncryptedMediaMessage,
  isEncryptedMediaUrl,
  parseEncryptedMediaEnvelope,
  seedEncryptedMediaCache,
} from './encryptedMedia.js'

const SAMPLE_JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9])
const SAMPLE_MP4 = new Uint8Array([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00])

test('round-trips encrypted image and video bytes with JDLXEM01 header', async () => {
  const imgEnc = await encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 101,
    kind: 'image',
    mime: 'image/jpeg',
    name: 'secret_passport.jpg',
  })
  assert.equal(imgEnc.uploadFilename, 'photo.enc')
  assert.equal(imgEnc.size, SAMPLE_JPEG.byteLength)
  assert.equal(imgEnc.encryptedBytes.byteLength, SAMPLE_JPEG.byteLength + MEDIA_OVERHEAD_BYTES)
  assert.equal(new TextDecoder().decode(imgEnc.encryptedBytes.subarray(0, 8)), MEDIA_MAGIC_STR)
  assert.equal(hasEncryptedMediaMagic(imgEnc.encryptedBytes), true)

  const imgDec = await decryptMediaBytes(imgEnc.encryptedBytes, {
    keyB64: imgEnc.keyB64,
    roomId: 101,
    kind: 'image',
    mime: imgEnc.mime,
  })
  assert.equal(imgDec.mime, 'image/jpeg')
  assert.deepEqual(new Uint8Array(imgDec.bytes), SAMPLE_JPEG)

  const vidEnc = await encryptMediaBytes(SAMPLE_MP4, {
    roomId: 101,
    kind: 'video',
    mime: 'video/mp4',
    name: 'family_clip.mp4',
  })
  assert.equal(vidEnc.uploadFilename, 'video.enc')
  const vidDec = await decryptMediaBytes(vidEnc.encryptedBytes, {
    keyB64: vidEnc.keyB64,
    roomId: 101,
    kind: 'video',
    mime: vidEnc.mime,
  })
  assert.equal(vidDec.mime, 'video/mp4')
  assert.deepEqual(new Uint8Array(vidDec.bytes), SAMPLE_MP4)
})

test('fails closed on wrong key, wrong room AAD, wrong kind AAD, or tampered bytes', async () => {
  const enc = await encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 55,
    kind: 'image',
    mime: 'image/jpeg',
    name: 'photo.jpg',
  })
  const other = await encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 55,
    kind: 'image',
    mime: 'image/jpeg',
    name: 'photo.jpg',
  })

  await assert.rejects(() => decryptMediaBytes(enc.encryptedBytes, {
    keyB64: other.keyB64,
    roomId: 55,
    kind: 'image',
    mime: 'image/jpeg',
  }))
  await assert.rejects(() => decryptMediaBytes(enc.encryptedBytes, {
    keyB64: enc.keyB64,
    roomId: 99,
    kind: 'image',
    mime: 'image/jpeg',
  }))
  await assert.rejects(() => decryptMediaBytes(enc.encryptedBytes, {
    keyB64: enc.keyB64,
    roomId: 55,
    kind: 'video',
    mime: 'video/mp4',
  }))

  const tampered = new Uint8Array(enc.encryptedBytes)
  tampered[tampered.length - 1] ^= 0x01
  await assert.rejects(() => decryptMediaBytes(tampered, {
    keyB64: enc.keyB64,
    roomId: 55,
    kind: 'image',
    mime: 'image/jpeg',
  }))

  const badMagic = new Uint8Array(enc.encryptedBytes)
  badMagic[0] ^= 0xff
  await assert.rejects(() => decryptMediaBytes(badMagic, {
    keyB64: enc.keyB64,
    roomId: 55,
    kind: 'image',
    mime: 'image/jpeg',
  }))
})

test('rejects unsafe MIME types and non-media kinds', async () => {
  await assert.rejects(() => encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 10,
    kind: 'image',
    mime: 'image/svg+xml',
    name: 'xss.svg',
  }))
  await assert.rejects(() => encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 10,
    kind: 'document',
    mime: 'application/pdf',
    name: 'doc.pdf',
  }))
  const valid = await encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 10,
    kind: 'image',
    mime: 'image/png',
    name: 'pic.png',
  })
  await assert.rejects(() => decryptMediaBytes(valid.encryptedBytes, {
    keyB64: valid.keyB64,
    roomId: 10,
    kind: 'image',
    mime: 'text/html',
  }))
})

test('builds and parses __jdlx_em envelope safely', async () => {
  const enc = await encryptMediaBytes(SAMPLE_JPEG, {
    roomId: 12,
    kind: 'image',
    mime: 'image/png',
    name: 'dir/sub/my_shot.png',
  })
  const rawWithCaption = buildEncryptedMediaEnvelope({
    keyB64: enc.keyB64,
    mime: 'image/png',
    name: 'dir/sub/my_shot.png',
    size: SAMPLE_JPEG.byteLength,
    kind: 'image',
    caption: 'Hello world',
  })
  const parsed = parseEncryptedMediaEnvelope(rawWithCaption)
  assert.deepEqual(parsed, {
    v: 1,
    keyB64: enc.keyB64,
    mime: 'image/png',
    name: 'my_shot.png',
    size: SAMPLE_JPEG.byteLength,
    kind: 'image',
    caption: 'Hello world',
  })

  const rawNoCaption = buildEncryptedMediaEnvelope({
    keyB64: enc.keyB64,
    mime: 'video/mp4',
    name: 'clip.mp4',
    size: 42,
    kind: 'video',
  })
  assert.equal(parseEncryptedMediaEnvelope(rawNoCaption).caption, '')
  assert.equal(parseEncryptedMediaEnvelope(rawNoCaption).kind, 'video')

  assert.equal(parseEncryptedMediaEnvelope('plain text'), null)
  assert.equal(parseEncryptedMediaEnvelope('{"__jdlx_em":1,"k":"c2hvcnQ=","m":"image/png","t":"image"}'), null)
  assert.equal(parseEncryptedMediaEnvelope(JSON.stringify({ __jdlx_em: 1, k: enc.keyB64, m: 'image/svg+xml', t: 'image' })), null)
})

test('url detection and cache clear behave accurately', async () => {
  assert.equal(isEncryptedMediaUrl('/static/uploads/chat_abc123_photo.enc?m=sig123'), true)
  assert.equal(isEncryptedMediaUrl('/api/media-proxy/chat_abc123_video.enc'), true)
  assert.equal(isEncryptedMediaUrl('/static/uploads/chat_abc123_photo.jpg?m=sig123'), false)
  assert.equal(isEncryptedMediaUrl('blob:https://example.com/123.enc'), false)
  assert.equal(isEncryptedMediaMessage({ media_url: '/static/uploads/chat_1_photo.enc' }), true)
  assert.equal(isEncryptedMediaMessage({ media_url: '/static/uploads/chat_1_photo.jpg' }), false)

  const enc = await encryptMediaBytes(SAMPLE_JPEG, { roomId: 1, kind: 'image', mime: 'image/jpeg', name: 'a.jpg' })
  const url = '/static/uploads/chat_seed_photo.enc?m=v1'
  seedEncryptedMediaCache({ url, keyB64: enc.keyB64, blob: new Blob([SAMPLE_JPEG], { type: 'image/jpeg' }) })
  // Signed query refresh hits the same canonical entry when key matches.
  const cachedUrl = getCachedEncryptedMediaUrl({
    media_url: '/static/uploads/chat_seed_photo.enc?m=v2',
    _encMedia: { keyB64: enc.keyB64 },
  })
  assert.ok(cachedUrl.startsWith('blob:'))
  // Mismatched key does NOT hit the cached entry.
  assert.equal(getCachedEncryptedMediaUrl({
    media_url: url,
    _encMedia: { keyB64: 'different' },
  }), '')
  clearEncryptedMediaCache()
  assert.equal(getCachedEncryptedMediaUrl({
    media_url: url,
    _encMedia: { keyB64: enc.keyB64 },
  }), '')
})
