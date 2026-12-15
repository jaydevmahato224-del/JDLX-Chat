import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AVATAR_RECOVERY_DELAYS_MS,
  buildChatPhotoFallbackCandidates,
  buildImageFallbackCandidates,
  buildMediaProxyUrl,
  buildUploadProxyFallbackUrl,
  normalizeMediaValue,
  resolveCustomTeamLogo,
  resolveMediaUrlWithOrigin,
  shouldUseSameOriginMediaProxy,
} from './avatarHelpers.js'

const ORIGIN = 'https://jdlx-chat-production.up.railway.app'
const API_BASE = 'https://jdlx-chat-production.up.railway.app/api'

test('normalizeMediaValue strips invalid placeholders and whitespace', () => {
  assert.equal(normalizeMediaValue(''), '')
  assert.equal(normalizeMediaValue('   '), '')
  assert.equal(normalizeMediaValue('null'), '')
  assert.equal(normalizeMediaValue('undefined'), '')
  assert.equal(normalizeMediaValue(null), '')
  assert.equal(normalizeMediaValue('  /static/uploads/a.jpg  '), '/static/uploads/a.jpg')
})

test('resolveMediaUrlWithOrigin resolves relative paths and preserves absolute/data URLs', () => {
  assert.equal(
    resolveMediaUrlWithOrigin('/static/uploads/chat_123_avatar.jpg?m=abc', ORIGIN),
    `${ORIGIN}/static/uploads/chat_123_avatar.jpg?m=abc`
  )
  assert.equal(
    resolveMediaUrlWithOrigin('static/uploads/chat_123_avatar.jpg', ORIGIN),
    `${ORIGIN}/static/uploads/chat_123_avatar.jpg`
  )
  assert.equal(
    resolveMediaUrlWithOrigin('https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c', ORIGIN),
    'https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c'
  )
  assert.equal(resolveMediaUrlWithOrigin('blob:https://jdlx-chat.vercel.app/123', ORIGIN), 'blob:https://jdlx-chat.vercel.app/123')
  assert.equal(resolveMediaUrlWithOrigin('   ', ORIGIN), '')
})

test('buildImageFallbackCandidates retries uploads via media-proxy without breaking external avatars', () => {
  assert.deepEqual(
    buildImageFallbackCandidates('/static/uploads/chat_abc_avatar.jpg?m=sig1', ORIGIN, API_BASE),
    [
      `${ORIGIN}/static/uploads/chat_abc_avatar.jpg?m=sig1`,
      `${API_BASE}/media-proxy/chat_abc_avatar.jpg?m=sig1`,
    ]
  )

  // Legacy Render URLs stored in DB still fall back to the active Railway media-proxy
  assert.deepEqual(
    buildImageFallbackCandidates('https://jdlx-mobile.onrender.com/static/uploads/chat_old_dp.png?m=sig2', ORIGIN, API_BASE),
    [
      'https://jdlx-mobile.onrender.com/static/uploads/chat_old_dp.png?m=sig2',
      `${API_BASE}/media-proxy/chat_old_dp.png?m=sig2`,
    ]
  )

  // External OAuth avatars should not trigger bogus /api/media-proxy hits
  assert.deepEqual(
    buildImageFallbackCandidates('https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c', ORIGIN, API_BASE),
    ['https://lh3.googleusercontent.com/a/ACg8ocTest=s96-c']
  )
  assert.equal(
    buildUploadProxyFallbackUrl('https://cdn.example.com/avatar.png', ORIGIN, API_BASE),
    ''
  )

  // Already-proxied URLs do not loop back onto themselves
  assert.deepEqual(
    buildImageFallbackCandidates('/api/media-proxy/chat_abc.jpg?m=sig3', ORIGIN, API_BASE),
    [`${ORIGIN}/api/media-proxy/chat_abc.jpg?m=sig3`]
  )
  assert.equal(
    buildMediaProxyUrl('/static/uploads/chat_abc.jpg?m=sig3', ORIGIN, API_BASE),
    `${API_BASE}/media-proxy/chat_abc.jpg?m=sig3`
  )
})

test('buildChatPhotoFallbackCandidates preserves signature and falls back via media-proxy', () => {
  const signed = `${ORIGIN}/static/uploads/chat_ab12_photo.jpg?m=1700000000%3Aabc123`
  assert.deepEqual(
    buildChatPhotoFallbackCandidates(signed, ORIGIN, API_BASE),
    [
      signed,
      `${API_BASE}/media-proxy/chat_ab12_photo.jpg?m=1700000000%3Aabc123`,
    ]
  )

  assert.deepEqual(
    buildChatPhotoFallbackCandidates(signed, ORIGIN, API_BASE, {
      hostname: 'chat.jdlxmobile.in',
      origin: 'https://chat.jdlxmobile.in',
      isNative: false,
    }),
    [
      signed,
      `${API_BASE}/media-proxy/chat_ab12_photo.jpg?m=1700000000%3Aabc123`,
      '/api/media-proxy/chat_ab12_photo.jpg?m=1700000000%3Aabc123',
    ]
  )

  // Relative chat media keeps a working proxy fallback
  assert.deepEqual(
    buildChatPhotoFallbackCandidates('/static/uploads/chat_cd34_photo.jpg?m=sig9', ORIGIN, API_BASE),
    [
      `${ORIGIN}/static/uploads/chat_cd34_photo.jpg?m=sig9`,
      `${API_BASE}/media-proxy/chat_cd34_photo.jpg?m=sig9`,
    ]
  )

  // Optimistic local previews and external media never gain bogus fallbacks
  assert.deepEqual(
    buildChatPhotoFallbackCandidates('blob:https://jdlx-chat.vercel.app/xyz', ORIGIN, API_BASE),
    ['blob:https://jdlx-chat.vercel.app/xyz']
  )
  assert.deepEqual(
    buildChatPhotoFallbackCandidates('https://cdn.example.com/photo.jpg', ORIGIN, API_BASE),
    ['https://cdn.example.com/photo.jpg']
  )
  assert.deepEqual(buildChatPhotoFallbackCandidates('', ORIGIN, API_BASE), [])
})

test('shouldUseSameOriginMediaProxy adds /api/media-proxy fallback on web PWA origins only', () => {
  assert.equal(
    shouldUseSameOriginMediaProxy({ hostname: 'chat.jdlxmobile.in', origin: 'https://chat.jdlxmobile.in', backendOrigin: ORIGIN, isNative: false }),
    true
  )
  assert.equal(
    shouldUseSameOriginMediaProxy({ hostname: 'jdlx-chat.vercel.app', origin: 'https://jdlx-chat.vercel.app', backendOrigin: ORIGIN, isNative: false }),
    true
  )
  assert.equal(
    shouldUseSameOriginMediaProxy({ hostname: 'localhost', origin: 'http://localhost', backendOrigin: ORIGIN, isNative: true }),
    false
  )

  assert.deepEqual(
    buildImageFallbackCandidates('/static/uploads/chat_abc_avatar.jpg?m=sig1', ORIGIN, API_BASE, {
      hostname: 'chat.jdlxmobile.in',
      origin: 'https://chat.jdlxmobile.in',
      isNative: false,
    }),
    [
      `${ORIGIN}/static/uploads/chat_abc_avatar.jpg?m=sig1`,
      `${API_BASE}/media-proxy/chat_abc_avatar.jpg?m=sig1`,
      '/api/media-proxy/chat_abc_avatar.jpg?m=sig1',
    ]
  )

  // Already-proxied URL still never adds redundant same-origin candidate
  assert.deepEqual(
    buildImageFallbackCandidates('/api/media-proxy/chat_abc.jpg?m=sig3', ORIGIN, API_BASE, {
      hostname: 'chat.jdlxmobile.in',
      origin: 'https://chat.jdlxmobile.in',
      isNative: false,
    }),
    [`${ORIGIN}/api/media-proxy/chat_abc.jpg?m=sig3`]
  )
})

test('avatar_ prefix builds proxy fallback candidates and recovery window covers container restarts', () => {
  assert.deepEqual(
    buildImageFallbackCandidates('/static/uploads/avatar_deadbeef12345678_dp.jpg?m=sig4', ORIGIN, API_BASE),
    [
      `${ORIGIN}/static/uploads/avatar_deadbeef12345678_dp.jpg?m=sig4`,
      `${API_BASE}/media-proxy/avatar_deadbeef12345678_dp.jpg?m=sig4`,
    ]
  )
  assert.ok(AVATAR_RECOVERY_DELAYS_MS.length >= 4)
  assert.ok(AVATAR_RECOVERY_DELAYS_MS.reduce((a, b) => a + b, 0) >= 60000)

  assert.equal(resolveCustomTeamLogo('', '/logo192.png'), '')
  assert.equal(resolveCustomTeamLogo('/logo192.png', '/logo192.png'), '')
  assert.equal(resolveCustomTeamLogo('null', '/logo192.png'), '')
  assert.equal(
    resolveCustomTeamLogo('/static/uploads/chat_logo_123_brand.png', '/logo192.png'),
    '/static/uploads/chat_logo_123_brand.png'
  )
})
