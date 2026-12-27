import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  buildSharedText,
  filterShareConversations,
  summarizeSharedPayload,
} from './shareTargetHelpers.js'

test('buildSharedText combines title/text/url without duplicating existing links', () => {
  assert.equal(buildSharedText({ title: 'Article', text: 'Check this out', url: 'https://example.com' }), 'Check this out\nhttps://example.com')
  assert.equal(buildSharedText({ title: 'Article', text: 'See https://example.com', url: 'https://example.com' }), 'See https://example.com')
  assert.equal(buildSharedText({ title: 'Only Title', text: '', url: 'https://example.com' }), 'Only Title\nhttps://example.com')
  assert.equal(buildSharedText({ title: '', text: '', url: '' }), '')
})

test('summarizeSharedPayload describes single and mixed batches clearly', () => {
  assert.equal(summarizeSharedPayload({ files: [{ type: 'image/jpeg' }] }), '1 photo')
  assert.equal(summarizeSharedPayload({ files: [{ type: 'image/png' }, { type: 'image/webp' }] }), '2 photos')
  assert.equal(summarizeSharedPayload({ files: [{ type: 'image/jpeg' }, { type: 'video/mp4' }] }), '1 photo · 1 video')
  assert.equal(summarizeSharedPayload({ files: [{ type: 'audio/mpeg' }, { type: 'application/pdf' }] }), '1 audio · 1 file')
  assert.equal(summarizeSharedPayload({ files: [], text: 'Hello' }), 'Shared text or link')
})

test('filterShareConversations excludes system, deleted, and blocked chats and sorts newest first', () => {
  const list = [
    { id: 1, title: 'Old Friend', last_message_time: '2026-12-20T10:00:00Z' },
    { id: 2, title: 'New Friend', last_message_time: '2026-12-25T10:00:00Z' },
    { id: 3, title: 'System', is_system: true, last_message_time: '2026-12-26T10:00:00Z' },
    { id: 4, title: 'Deleted', deleted: true, last_message_time: '2026-12-26T10:00:00Z' },
    { id: 5, title: 'Blocked', blocked_by_me: true, last_message_time: '2026-12-26T10:00:00Z' },
  ]
  const res = filterShareConversations(list, '', {
    isSystem: (c) => Boolean(c.is_system),
    isDeleted: (c) => Boolean(c.deleted),
  })
  assert.deepEqual(res.map((c) => c.id), [2, 1])

  const searched = filterShareConversations(list, 'old', {
    isSystem: (c) => Boolean(c.is_system),
    isDeleted: (c) => Boolean(c.deleted),
  })
  assert.deepEqual(searched.map((c) => c.id), [1])
})

test('AndroidManifest, manifest.json, and sw.js declare share targets without disturbing push', () => {
  const androidManifest = readFileSync(new URL('../../android/app/src/main/AndroidManifest.xml', import.meta.url), 'utf8')
  const webManifest = JSON.parse(readFileSync(new URL('../../public/manifest.json', import.meta.url), 'utf8'))
  const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  const mainActivity = readFileSync(new URL('../../android/app/src/main/java/in/jdlxmobile/chat/MainActivity.java', import.meta.url), 'utf8')

  assert.match(androidManifest, /android\.intent\.action\.SEND/)
  assert.match(androidManifest, /android\.intent\.action\.SEND_MULTIPLE/)
  assert.match(androidManifest, /android:mimeType="image\/\*"/)
  assert.match(androidManifest, /android:mimeType="video\/\*"/)
  assert.match(androidManifest, /android:mimeType="text\/plain"/)
  assert.match(mainActivity, /registerPlugin\(ShareIntentPlugin\.class\)/)
  assert.match(mainActivity, /ShareIntentPlugin\.captureIntent\(this, getIntent\(\)\)/)
  assert.match(mainActivity, /ShareIntentPlugin\.captureIntent\(this, intent\)/)

  assert.equal(webManifest.share_target?.action, '/share-target')
  assert.equal(webManifest.share_target?.method, 'POST')
  assert.equal(webManifest.share_target?.enctype, 'multipart/form-data')
  assert.match(sw, /url\.pathname === '\/share-target'/)
  assert.match(sw, /addEventListener\('push'/)
  assert.match(sw, /SHARE_TARGET_MAX_TOTAL_BYTES = 100 \* 1024 \* 1024/)
  assert.match(sw, /caches\.delete\(SHARE_TARGET_CACHE\)/)
})

test('skip-only shares still surface skip counts without opening an empty recipient sheet', () => {
  const shareTargetSrc = readFileSync(new URL('./shareTarget.js', import.meta.url), 'utf8')
  const conversationSrc = readFileSync(new URL('../pages/ChatConversation.jsx', import.meta.url), 'utf8')
  const sw = readFileSync(new URL('../../public/sw.js', import.meta.url), 'utf8')
  const javaSrc = readFileSync(new URL('../../android/app/src/main/java/in/jdlxmobile/chat/ShareIntentPlugin.java', import.meta.url), 'utf8')

  assert.match(javaSrc, /hasSkippedItems/)
  assert.match(javaSrc, /skippedCount > 0 \|\| skippedUnsupported > 0/)
  assert.match(sw, /skippedUnsupported/)
  assert.match(sw, /entry\.size === 'number'/)
  assert.doesNotMatch(shareTargetSrc, /if \(!files\.length && !text\) return null/)
  assert.equal((shareTargetSrc.match(/hasSkipped/g) || []).length, 4)
  assert.match(conversationSrc, /setIncomingShare\(payload\.files\?\.length \|\| payload\.text \? payload : null\)/)
})

test('share target HIGH fixes enforce serialization, z-index, logout wipe, and 100 MB batch cap', () => {
  const shareTargetSrc = readFileSync(new URL('./shareTarget.js', import.meta.url), 'utf8')
  const sheetSrc = readFileSync(new URL('../components/ShareToChatSheet.jsx', import.meta.url), 'utf8')
  const storeSrc = readFileSync(new URL('../store/useChatStore.js', import.meta.url), 'utf8')
  const javaSrc = readFileSync(new URL('../../android/app/src/main/java/in/jdlxmobile/chat/ShareIntentPlugin.java', import.meta.url), 'utf8')

  // #1: serialized native consume queue + consumedShareIds dedupe
  assert.match(shareTargetSrc, /nativeConsumeChain/)
  assert.match(shareTargetSrc, /consumedShareIds\.has\(raw\.id\)/)
  assert.match(shareTargetSrc, /await NativeShareIntent\.clearPendingShare\(\{ id: raw\.id, deleteFiles: false \}\)/)

  // #2: ShareToChatSheet sits above YouTube fullscreen (175), SocialHost (182), and room modal (190)
  assert.match(sheetSrc, /z-\[200\]/)

  // #4: logout and account switch clear both PWA share cache and native staged share
  assert.match(shareTargetSrc, /export async function clearPendingDeviceShare\(\)/)
  assert.match(shareTargetSrc, /shareClearGeneration\s*\+=\s*1/)
  assert.equal((storeSrc.match(/clearPendingDeviceShare/g) || []).length, 2)

  // #5: 100 MB total batch cap enforced across native staging & JS consumer
  assert.match(javaSrc, /MAX_SHARED_TOTAL_BYTES = 100L \* 1024L \* 1024L/)
  assert.match(javaSrc, /skippedBatchLimit/)
  assert.match(shareTargetSrc, /SHARE_TARGET_MAX_TOTAL_BYTES/)
  assert.match(shareTargetSrc, /skippedBatchLimit/)
})
