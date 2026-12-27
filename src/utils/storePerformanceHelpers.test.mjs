import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildRoomDecryptKeySignature,
  buildRoomMemoryCacheKey,
  clearRoomMemorySnapshotsForUser,
  getCachedPreviewDecryption,
  getRoomMemorySnapshot,
  invalidateRoomMemorySnapshot,
  newestSyncedMessageId,
  reuseDecryptedMessageIfValid,
  setCachedPreviewDecryption,
  setRoomMemorySnapshot,
  shouldRetryLockedMessages,
  snapshotRoomMessagesForMemory,
  stampMessageKeySignature,
} from './storePerformanceHelpers.js'
import {
  computeInitialMessageWindow,
  ensureMessageIndexInWindow,
  shiftMessageWindowDown,
  shiftMessageWindowUp,
} from './messageWindowHelpers.js'
import {
  getChatAttachmentKind,
  getMeaningfulMessageText,
  parseUtcDate,
  sanitizeSafeUrl,
} from './chatUiHelpers.js'

test('an outgoing POST arriving first cannot skip simultaneous inbound messages', () => {
  const sent = { id: 14, _awaitingSync: true }
  assert.equal(newestSyncedMessageId([sent, { id: -4 }]), 0)
  assert.equal(newestSyncedMessageId([{ id: 1 }, sent]), 1)
  assert.equal(newestSyncedMessageId([{ id: 1 }, { id: 13 }, { id: 14 }]), 14)
  assert.equal(reuseDecryptedMessageIfValid({ id: 14, archived: 1 }, new Map([[14, sent]])), null)
})

test('Section D: storePerformanceHelpers reuses clean decrypted messages and avoids stuck lock loops', () => {
  const sig1 = buildRoomDecryptKeySignature({ roomId: 10, myPublicKey: 'me1', peerPublicKey: 'peer1', roomSecret: '' })
  const sig2 = buildRoomDecryptKeySignature({ roomId: 10, myPublicKey: 'me1', peerPublicKey: 'peer2', roomSecret: '' })

  const cachedLocked = stampMessageKeySignature(
    { id: 1, message: '🔒 [Encrypted Message]', raw_message: 'enc:v2:abc', _locked: true },
    sig1
  )
  assert.equal(shouldRetryLockedMessages([cachedLocked], sig1), false)
  assert.equal(shouldRetryLockedMessages([cachedLocked], sig2), true)

  const decryptedPrev = stampMessageKeySignature(
    {
      id: 2,
      raw_message: 'enc:v2:xyz',
      message: 'Hello plaintext',
      is_e2e_encrypted: true,
      is_read: 0,
      is_delivered: 0,
      reactions: [],
      _locked: false,
      _e2eeVersion: 'v2',
    },
    sig1
  )
  const existingById = new Map([[2, decryptedPrev]])

  // Same ciphertext + key sig -> reuses plaintext without WebCrypto while refreshing server meta
  const reused = reuseDecryptedMessageIfValid(
    { id: 2, message: 'enc:v2:xyz', is_read: 1, is_delivered: 1, reactions: [{ emoji: '❤️', count: 1 }] },
    existingById,
    sig1
  )
  assert.equal(reused.message, 'Hello plaintext')
  assert.equal(reused.is_read, 1)
  assert.equal(reused.reactions.length, 1)

  // Changed ciphertext or changed key sig must NOT reuse cached plaintext
  assert.equal(
    reuseDecryptedMessageIfValid({ id: 2, message: 'enc:v2:edited' }, existingById, sig1),
    null
  )
  assert.equal(
    reuseDecryptedMessageIfValid({ id: 2, message: 'enc:v2:xyz' }, existingById, sig2),
    null
  )

  // Preview LRU cache skips locked/downgraded entries and evicts cleanly at capacity
  const cache = new Map()
  setCachedPreviewDecryption(cache, 'k1', { text: 'ok', locked: false }, 2)
  setCachedPreviewDecryption(cache, 'k2', { text: 'secret', locked: true }, 2)
  assert.equal(getCachedPreviewDecryption(cache, 'k2'), null)
  assert.deepEqual(getCachedPreviewDecryption(cache, 'k1'), { text: 'ok', locked: false })
  setCachedPreviewDecryption(cache, 'k3', { text: 'ok3', locked: false }, 2)
  setCachedPreviewDecryption(cache, 'k4', { text: 'ok4', locked: false }, 2)
  assert.equal(cache.size, 2)
  assert.equal(getCachedPreviewDecryption(cache, 'k1'), null)
})

test('Section D: messageWindowHelpers maintains bounded slice for 500+ messages and reveals search targets', () => {
  assert.deepEqual(computeInitialMessageWindow(20, 80), { start: 0, end: 20 })
  const win = computeInitialMessageWindow(550, 80)
  assert.deepEqual(win, { start: 470, end: 550 })

  const up1 = shiftMessageWindowUp(win, 550, 45, 150)
  assert.deepEqual(up1, { start: 425, end: 550 })

  const up2 = shiftMessageWindowUp(up1, 550, 100, 150)
  assert.deepEqual(up2, { start: 325, end: 475 }) // trimmed far-bottom to respect maxRendered

  const down = shiftMessageWindowDown(up2, 550, 45, 150)
  assert.deepEqual(down, { start: 370, end: 520 })

  const jumped = ensureMessageIndexInWindow(win, 20, 550, 80)
  assert.ok(jumped.start <= 20 && 20 < jumped.end)
  assert.equal(jumped.end - jumped.start, 80)
})

test('Section D: chatUiHelpers URL, attachment kind, caption, and UTC date parsing behave cleanly', () => {
  assert.equal(sanitizeSafeUrl('javascript:alert(1)'), '#')
  assert.equal(sanitizeSafeUrl('https://jdlx.in/img.png'), 'https://jdlx.in/img.png')
  assert.equal(getChatAttachmentKind({ media_url: '/u/a.mp4?sig=1' }), 'video')
  assert.equal(getChatAttachmentKind({ media_url: '/u/a.bin', message_type: 'document' }), 'document')
  assert.equal(getMeaningfulMessageText({ media_url: '/u/a.jpg', message: 'Sent an image attachment' }), '')
  assert.equal(getMeaningfulMessageText({ view_once: 1, media_url: null, message: 'Sent an attachment' }), '')
  assert.equal(getMeaningfulMessageText({ view_once: 1, media_url: null, message: 'Private caption' }), 'Private caption')
  assert.equal(getMeaningfulMessageText({ media_url: '/u/a.jpg', message: 'Trip pic' }), 'Trip pic')
  assert.equal(parseUtcDate('2026-12-01 10:00:00')?.toISOString(), '2026-12-01T10:00:00.000Z')
})

test('RAM-only room memory cache keeps confirmed decrypted rows, enforces keySig, clear watermark, and LRU bounds', () => {
  const map = new Map()
  const key = buildRoomMemoryCacheKey(7, 42)
  assert.equal(key, '7:42')

  const snap = snapshotRoomMessagesForMemory({
    roomId: 42,
    messages: [
      { id: -1, message: 'unsent' },
      { id: 5, message: 'cleared', _locked: false },
      { id: 6, message: 'cached placeholder', _fromCache: true },
      { id: 7, message: 'offline copy', _offlinePage: true },
      { id: 8, message: 'hello world', _awaitingSync: false },
      { id: 9, message: 'second', _awaitingSync: false },
    ],
    hasMore: true,
    keySig: 'sigA',
    clearedUpto: 5,
    syncedAt: 1000,
    maxMessages: 50,
  })
  assert.deepEqual(snap.messages.map((m) => m.id), [8, 9])
  assert.equal(snap.hasMore, true)
  assert.equal(setRoomMemorySnapshot(map, 7, 42, snap, 2), true)

  // Key signature mismatch must not return stale decrypted messages.
  assert.equal(getRoomMemorySnapshot(map, 7, 42, { keySig: 'sigB' }), null)
  // Matching key signature hits and prunes newly cleared rows.
  const hit = getRoomMemorySnapshot(map, 7, 42, { keySig: 'sigA', clearedUpto: 8 })
  assert.deepEqual(hit.messages.map((m) => m.id), [9])

  // LRU eviction caps stored rooms cleanly.
  setRoomMemorySnapshot(map, 7, 43, { ...snap, roomId: '43', messages: [{ id: 10, message: 'r43' }] }, 2)
  setRoomMemorySnapshot(map, 7, 44, { ...snap, roomId: '44', messages: [{ id: 11, message: 'r44' }] }, 2)
  assert.equal(map.size, 2)
  assert.equal(getRoomMemorySnapshot(map, 7, 42, { keySig: 'sigA' }), null)
  assert.ok(getRoomMemorySnapshot(map, 7, 43, { keySig: 'sigA' }))

  // Per-room invalidation and per-user wipe isolate accounts cleanly.
  setRoomMemorySnapshot(map, 9, 100, { ...snap, roomId: '100', messages: [{ id: 12, message: 'u9' }] }, 4)
  invalidateRoomMemorySnapshot(map, 7, 43)
  assert.equal(getRoomMemorySnapshot(map, 7, 43, { keySig: 'sigA' }), null)
  clearRoomMemorySnapshotsForUser(map, 7)
  assert.equal(getRoomMemorySnapshot(map, 7, 44, { keySig: 'sigA' }), null)
  assert.ok(getRoomMemorySnapshot(map, 9, 100, { keySig: 'sigA' }))
})
