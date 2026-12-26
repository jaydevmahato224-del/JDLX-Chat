import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isTeamSystemIdentity,
  parseClearWatermarkHeader,
  pruneMessagesByClearWatermark,
  sanitizeCachedConversation,
  sanitizeCachedFriend,
  sanitizeCachedMessage,
  sanitizeCachedUser,
} from './cacheSanitizers.js'

test('Issue 4: sanitizeCachedConversation keeps UI allowlist only and strips all secrets/keys', () => {
  const dirtyConv = {
    id: 42,
    room_key: 'CR-SECRET-ROOM-KEY',
    e2e_secret: 'deadbeef-server-v1-secret-0011223344',
    contact_public_key: 'MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE...',
    room_type: 'direct',
    is_group: false,
    is_direct: true,
    is_system: false,
    other_user: {
      id: 99,
      name: 'Alice',
      username: 'alice',
      profile_image: '/uploads/alice.png',
      bio: 'Hello',
      public_key: 'LEAKED_PEER_PUBLIC_KEY',
      is_online: true,
      last_seen_at: '2026-12-02T10:00:00Z',
    },
    contact_name: 'Alice',
    contact_username: 'alice',
    contact_avatar: '/uploads/alice.png',
    contact_online: true,
    contact_last_seen: '2026-12-02T10:00:00Z',
    last_message: 'Super secret plaintext preview',
    last_message_at: '2026-12-02T10:05:00Z',
    last_message_user_id: 99,
    last_message_type: 'text',
    last_message_is_read: true,
    unread_count: 3,
    blocked_by_me: false,
    blocked_me: false,
  }

  const safe = sanitizeCachedConversation(dirtyConv)
  assert.equal(safe.id, 42)
  assert.equal(safe.contact_name, 'Alice')
  assert.equal(safe.unread_count, 3)
  assert.equal(safe.last_message, '')
  assert.equal('e2e_secret' in safe, false)
  assert.equal('room_key' in safe, false)
  assert.equal('contact_public_key' in safe, false)
  assert.equal('public_key' in safe.other_user, false)
  assert.equal(JSON.stringify(safe).includes('deadbeef-server-v1-secret'), false)
  assert.equal(JSON.stringify(safe).includes('CR-SECRET-ROOM-KEY'), false)
  assert.equal(JSON.stringify(safe).includes('MFkwEw'), false)
  assert.equal(JSON.stringify(safe).includes('LEAKED_PEER_PUBLIC_KEY'), false)
  assert.equal(JSON.stringify(safe).includes('Super secret plaintext'), false)
})

test('Issue 4: sanitizeCachedMessage strips e2e_secret, peer keys, and plaintext while keeping ciphertext', () => {
  const dirtyMsg = {
    id: 501,
    room_id: 42,
    user_id: 99,
    sender_type: 'user',
    sender_name: 'Alice',
    username: 'alice',
    message: 'Decrypted confidential text!',
    raw_message: 'enc:v2:aad:00112233:aabbccdd',
    e2e_secret: 'secret-should-not-cache',
    contact_public_key: 'contact-pub-should-not-cache',
    sender_public_key: 'sender-pub-should-not-cache',
    recipient_public_key: 'recipient-pub-should-not-cache',
    created_at: '2026-12-02T10:05:00Z',
  }

  const safe = sanitizeCachedMessage(dirtyMsg)
  assert.equal(safe.id, 501)
  assert.equal(safe.raw_message, 'enc:v2:aad:00112233:aabbccdd')
  assert.equal(safe.message, '🔒 [Encrypted Message]')
  assert.equal(safe._locked, true)
  assert.equal('e2e_secret' in safe, false)
  assert.equal('contact_public_key' in safe, false)
  assert.equal('sender_public_key' in safe, false)
  assert.equal('recipient_public_key' in safe, false)
  assert.equal(JSON.stringify(safe).includes('Decrypted confidential'), false)

  // Plaintext-only message without ciphertext must not be cached at all
  assert.equal(sanitizeCachedMessage({ id: 502, message: 'plain only' }), null)
  assert.equal(sanitizeCachedMessage({ id: -1, message: 'enc:v2:unsent caption' }), null)

  // View-once media must preserve view_once flag and never cache media_url
  const vo = sanitizeCachedMessage({
    id: 503,
    room_id: 10,
    raw_message: 'enc:v2:aad:iv:ct',
    media_url: '/static/uploads/chat_vo.jpg',
    message_type: 'image',
    view_once: 1,
    view_once_consumed_at: null,
  })
  assert.equal(vo.view_once, 1)
  assert.equal(vo.media_url, null)
})

test('Issue 4: sanitizeCachedFriend allows only safe friend profile fields', () => {
  const safe = sanitizeCachedFriend({
    request_id: 7,
    friend_id: 99,
    name: 'Alice',
    username: 'alice',
    profile_image: '/uploads/a.png',
    is_online: 1,
    public_key: 'should-drop',
    e2e_secret: 'should-drop',
  })
  assert.deepEqual(safe, {
    request_id: 7,
    friend_id: 99,
    name: 'Alice',
    username: 'alice',
    profile_image: '/uploads/a.png',
    is_online: 1,
  })
})

test('Team system account entries are excluded from friend and conversation caches', () => {
  assert.equal(isTeamSystemIdentity({ id: 'jdlx-team', room_type: 'team_updates' }), true)
  assert.equal(isTeamSystemIdentity({ username: '@jdlx_team' }), true)
  assert.equal(isTeamSystemIdentity({ other_user: { id: 1, role: 'team_system' } }), true)
  assert.equal(isTeamSystemIdentity({ id: 5, username: 'alice', role: 'customer' }), false)

  assert.equal(sanitizeCachedConversation({ id: 10, contact_username: 'jdlx_team' }), null)
  assert.equal(sanitizeCachedConversation({ id: 'jdlx-team', room_type: 'team_updates' }), null)
  assert.equal(sanitizeCachedFriend({ friend_id: 1, username: 'jdlx_team' }), null)
  assert.equal(sanitizeCachedFriend({ friend_id: 1, role: 'team_system' }), null)
})

test('sanitizeCachedUser stores only safe display fields for offline launch', () => {
  const dirty = {
    id: 77,
    name: 'Jaydev',
    username: 'jaydev_01',
    profile_image: '/uploads/me.png',
    bio: 'Hi there',
    gender: 'male',
    role: 'user',
    has_key_backup: true,
    token: 'secret-access-token',
    refresh_token: 'secret-refresh-token',
    email: 'jaydev@example.com',
    phone: '9999999999',
    password_hash: 'hash',
    e2e_secret: 'secret',
    public_key: 'pub',
  }
  const safe = sanitizeCachedUser(dirty)
  assert.deepEqual(safe, {
    id: 77,
    name: 'Jaydev',
    username: 'jaydev_01',
    profile_image: '/uploads/me.png',
    bio: 'Hi there',
    gender: 'male',
    role: 'user',
    has_key_backup: true,
  })
  assert.equal('token' in safe, false)
  assert.equal('refresh_token' in safe, false)
  assert.equal('email' in safe, false)
  assert.equal('phone' in safe, false)
  assert.equal('public_key' in safe, false)
  assert.equal(sanitizeCachedUser(null), null)
  assert.equal(sanitizeCachedUser({ name: 'Missing id' }), null)
})

test('Clear watermark helpers prune confirmed pre-clear messages while keeping newer and optimistic bubbles', () => {
  const headersMock = { get: (k) => (k === 'X-Chat-Cleared-Upto' ? '42' : null) }
  assert.equal(parseClearWatermarkHeader(headersMock), 42)
  assert.equal(parseClearWatermarkHeader(null), 0)
  assert.equal(parseClearWatermarkHeader('invalid'), 0)

  const list = [
    { id: 10, message: 'old' },
    { id: 42, message: 'boundary' },
    { id: 43, message: 'new' },
    { id: -1700001, message: 'pending upload' },
  ]
  assert.deepEqual(
    pruneMessagesByClearWatermark(list, 42).map((m) => m.id),
    [43, -1700001]
  )
  assert.equal(sanitizeCachedConversation({ id: 7, cleared_upto_id: 42 }).cleared_upto_id, 42)
})
