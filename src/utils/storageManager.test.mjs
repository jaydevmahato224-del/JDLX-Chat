import assert from 'node:assert/strict'
import test from 'node:test'
import {
  LARGE_FILE_THRESHOLD_BYTES,
  buildChatStorageList,
  computeStorageSegments,
  filterStorageMediaItems,
  formatStorageBytes,
  isDisposableChatCacheKey,
  isProtectedIndexedDbName,
} from './storageManagerHelpers.js'

test('formatStorageBytes renders human-readable B, KB, MB, and GB values', () => {
  assert.equal(formatStorageBytes(0), '0 B')
  assert.equal(formatStorageBytes(-10), '0 B')
  assert.equal(formatStorageBytes(512), '512 B')
  assert.equal(formatStorageBytes(1536), '1.5 KB')
  assert.equal(formatStorageBytes(25 * 1024), '25 KB')
  assert.equal(formatStorageBytes(2.5 * 1024 * 1024), '2.5 MB')
  assert.equal(formatStorageBytes(1.5 * 1024 * 1024 * 1024), '1.50 GB')
})

test('isDisposableChatCacheKey only targets warm-start caches and protects auth/PIN/keys', () => {
  assert.equal(isDisposableChatCacheKey('jdlx_chat_cache_convs_7', 7), true)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_cache_friends_7', 7), true)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_cache_msgs_7_99', 7), true)

  // Never match another user or protected keys
  assert.equal(isDisposableChatCacheKey('jdlx_chat_cache_convs_8', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_has_session', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_recovery_pin_set_7', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_pubkey_synced_7', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_chat_delivered_7_99', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_app_lock_pin_hash', 7), false)
  assert.equal(isDisposableChatCacheKey('jdlx_download_destination', 7), false)
})

test('isProtectedIndexedDbName identifies E2EE, SW meta, and local vault DBs', () => {
  assert.equal(isProtectedIndexedDbName('jdlx-chat-e2ee'), true)
  assert.equal(isProtectedIndexedDbName('jdlx-chat-sw-meta'), true)
  assert.equal(isProtectedIndexedDbName('jdlx-chat-local-vault'), true)
  assert.equal(isProtectedIndexedDbName('jdlx-chat-history'), false)
})

test('buildChatStorageList merges room sizes, excludes team updates, and sorts largest first', () => {
  const chats = buildChatStorageList({
    conversations: [
      { id: 'jdlx-team', room_type: 'team_updates', contact_name: 'JDLX Chat Team' },
      { id: 10, contact_name: 'Ravi', is_group: false },
      { id: 20, contact_name: 'Weekend Group', is_group: true },
    ],
    byRoom: {
      10: { messageCount: 4, messageBytes: 2000, fileCount: 0, fileBytes: 0, totalBytes: 2000 },
      20: { messageCount: 10, messageBytes: 5000, fileCount: 2, fileBytes: 400000, totalBytes: 405000 },
      99: { messageCount: 3, messageBytes: 1500, fileCount: 1, fileBytes: 12000, totalBytes: 13500 },
    },
  })

  assert.deepEqual(chats.map((c) => c.roomId), ['20', '99', '10'])
  assert.equal(chats[0].isGroup, true)
  assert.equal(chats[1].title, 'Archived Chat #99')
})

test('filterStorageMediaItems and computeStorageSegments handle large threshold and search', () => {
  const items = [
    { key: 'a', source: 'archive', fileName: 'clip.mp4', chatTitle: 'Ravi', bytes: LARGE_FILE_THRESHOLD_BYTES * 2 },
    { key: 'b', source: 'apk_private', fileName: 'photo.jpg', chatTitle: 'App-Only Downloads', bytes: 250_000 },
  ]
  assert.deepEqual(filterStorageMediaItems(items, { filter: 'large' }).map((i) => i.key), ['a'])
  assert.deepEqual(filterStorageMediaItems(items, { filter: 'apk_private' }).map((i) => i.key), ['b'])
  assert.deepEqual(filterStorageMediaItems(items, { filter: 'all', search: 'ravi' }).map((i) => i.key), ['a'])

  const seg = computeStorageSegments({
    mediaFilesBytes: 5000,
    messagesBytes: 3000,
    appCacheBytes: 1000,
    protectedVaultBytes: 1000,
  })
  assert.equal(seg.totalBytes, 10000)
  assert.equal(seg.segments.find((s) => s.id === 'media').percent, 50)
})
