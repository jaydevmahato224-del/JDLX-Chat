import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')
const list = readFileSync(new URL('../src/components/ChatMessageList.jsx', import.meta.url), 'utf8')
const store = readFileSync(new URL('../src/store/useChatStore.js', import.meta.url), 'utf8')

test('transient key sync no longer freezes the composer or shows the Refresh keys banner', () => {
  // Syncing state is split from hard encryption blocks.
  assert.match(page, /const isSyncingEncryptionKeys = e2eeSendBlock\?\.reason === 'syncing_keys'/)
  assert.match(page, /const isHardE2eeBlock = Boolean\(e2eeSendBlock\) && !isSyncingEncryptionKeys/)
  // The bottom banner with Refresh keys renders only for hard blocks.
  assert.match(page, /!isBlockedConversation && isHardE2eeBlock && \(/)
  // Textarea and text send use the text-specific gate (typing/sending stay
  // available during syncing); attachments/mic keep the stricter gate.
  assert.match(page, /const isTextComposerDisabled = isBlockedConversation \|\| isHardE2eeBlock/)
  assert.ok((page.match(/disabled=\{isTextComposerDisabled(?: \|\| !inputText\.trim\(\))?\}/g) || []).length >= 2)
  assert.match(page, /disabled=\{isComposerSendDisabled\}/)
})

test('text sent during key sync queues as a pending bubble and flushes through the encrypted send path', () => {
  assert.match(page, /_waitingForKeys: true/)
  assert.match(page, /const job = getPendingUpload\(waitingForKeys\.id\)/)
  assert.match(page, /addOptimisticMediaMessage\(\{/)
  // Flush effect sends queued entries via the store's normal send path.
  assert.match(page, /sendRoomMessage\(msg\.room_id, msg\.message, null, 'text', msg\.reply_to_id, msg\.id, msg\._clientId, false,\s+undefined, msg\.user_id\)/)
  // Hard blocks still fail queued bubbles honestly instead of leaving them pending.
  assert.match(page, /_failReason: e2eeSendBlock\?\.\warning/)
})

test('opening a cached conversation kicks off key sync automatically', () => {
  assert.match(page, /keySyncKickRef/)
  assert.match(page, /refreshEncryptionKeys\(activeRoomId\)\.catch\(\(\) => \{\}\)/)
})

test('locked cached rows show Decrypting instead of Tap to decrypt while keys sync', () => {
  assert.match(list, /keysSyncing = false/)
  assert.match(list, /keysSyncing && !m\._e2eeTampered/)
  assert.match(list, /Decrypting…/)
  // Manual retry remains for genuinely locked rows after sync completes.
  assert.match(list, /Tap to decrypt/)
})

test('a decrypted v2 message can backfill the proven peer key without overwriting an existing one', () => {
  assert.match(store, /candidateKeyOf/)
  assert.match(store, /contact_public_key: provenKey/)
  // Legacy/group rooms and PIN-locked identity are excluded from backfill.
  assert.match(store, /!isLegacyV1Room\(activeConv\) && !isGroupConversation\(activeConv\)/)
  assert.match(store, /!get\(\)\.identityNeedsPassphrase/)
})
