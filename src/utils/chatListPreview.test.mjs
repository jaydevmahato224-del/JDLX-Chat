import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildReactionTargetLabel,
  findAddedReactionEmoji,
  getMediaPreviewCaption,
  matchesChatRow,
  pickLocalSendStatus,
  resolveChatRowPreview,
} from './chatListPreview.js'

const PLACEHOLDERS = new Set(['Sent an attachment', 'Sent a photo'])

test('chat search handles groups, nicknames, @handles and incomplete previews', () => {
  const chat = { other_user: { username: 'Asha_4' }, last_message: { error: true } }
  assert.equal(matchesChatRow(chat, ' @ASHA_4 '), true)
  assert.equal(matchesChatRow(chat, '@'), false)
  assert.equal(matchesChatRow(chat, 'pal', { nickname: 'Pal', locked: true }), true)
  assert.equal(matchesChatRow({ name: 'Study Group' }, 'study'), true)
  assert.equal(matchesChatRow(chat, 'object'), false)
})

test('hidden message content never matches a chat search', () => {
  const chat = { contact_name: 'Lea', last_message_title: 'Meeting', last_message: 'Lunch' }
  assert.equal(matchesChatRow(chat, 'Lea', { locked: true }), true)
  for (const query of ['meeting', 'lunch']) {
    assert.equal(matchesChatRow(chat, query), true)
    assert.equal(matchesChatRow(chat, query, { locked: true }), false)
    assert.equal(matchesChatRow({ ...chat, last_message_type: 'deleted' }, query), false)
  }
  assert.equal(matchesChatRow({ last_message: 'enc:v2:unreadable' }, 'unreadable'), false)
})

test('resolveChatRowPreview enforces strict WhatsApp priority and protects locked rooms', () => {
  const locked = resolveChatRowPreview({
    conv: { last_message: 'Secret', last_message_at: '2026-12-27T01:00:00Z' },
    isRowLocked: true,
    isPeerTypingThisRoom: true,
    hasDraft: true,
    roomDraft: 'hidden draft',
    localStatus: { kind: 'failed', text: 'boom' },
    lastReaction: { emoji: '❤️', isMine: true, targetLabel: 'Secret', at: Date.now() },
  })
  assert.deepEqual(locked, { kind: 'locked', label: 'Locked chat' })

  const typing = resolveChatRowPreview({
    conv: { last_message: 'hi' },
    isPeerTypingThisRoom: true,
    hasDraft: true,
    roomDraft: 'draft text',
  })
  assert.equal(typing.kind, 'typing')

  const draft = resolveChatRowPreview({
    conv: { last_message: 'hi' },
    hasDraft: true,
    roomDraft: 'Reply soon',
    localStatus: { kind: 'failed', text: 'old fail' },
  })
  assert.deepEqual(draft, { kind: 'draft', label: 'Reply soon' })

  const failed = resolveChatRowPreview({
    conv: { last_message: 'hi' },
    localStatus: { kind: 'failed', messageType: 'text', text: 'Hello there' },
  })
  assert.deepEqual(failed, { kind: 'failed', label: 'Not sent · Hello there' })

  const uploading = resolveChatRowPreview({
    conv: { last_message: 'hi' },
    localStatus: { kind: 'sending', messageType: 'image', isUploading: true },
  })
  assert.deepEqual(uploading, { kind: 'sending', isUploading: true, label: 'Uploading photo…' })
})

test('reaction previews appear when newer than last message and disappear on newer message', () => {
  const msgAt = '2026-12-27T09:00:00.000Z'
  const newerReaction = {
    emoji: '❤️',
    isMine: true,
    targetLabel: 'Photo',
    at: Date.parse('2026-12-27T09:05:00.000Z'),
  }
  const shown = resolveChatRowPreview({
    conv: { last_message: 'Photo', last_message_type: 'image', last_message_at: msgAt },
    lastReaction: newerReaction,
  })
  assert.deepEqual(shown, {
    kind: 'reaction',
    emoji: '❤️',
    label: 'You reacted ❤️ to "Photo"',
  })

  const staleReaction = { ...newerReaction, at: Date.parse('2026-12-27T08:59:00.000Z') }
  const hidden = resolveChatRowPreview({
    conv: { last_message: 'New message', last_message_type: 'text', last_message_at: msgAt },
    lastReaction: staleReaction,
  })
  assert.deepEqual(hidden, { kind: 'text', label: 'New message' })
})

test('media captions stay visible and normal text mentioning document is not mislabeled', () => {
  assert.deepEqual(
    getMediaPreviewCaption('Music ke section pe click...', 'image', PLACEHOLDERS),
    { label: 'Music ke section pe click...', hasCaption: true }
  )
  assert.deepEqual(
    getMediaPreviewCaption('Sent a photo', 'image', PLACEHOLDERS),
    { label: 'Photo', hasCaption: false }
  )
  assert.deepEqual(
    resolveChatRowPreview({
      conv: { last_message: 'Please check the document tonight', last_message_type: 'text' },
      placeholders: PLACEHOLDERS,
    }),
    { kind: 'text', label: 'Please check the document tonight' }
  )
})

test('pickLocalSendStatus prioritizes failed over sending and skips encrypted payloads', () => {
  const picked = pickLocalSendStatus([
    { id: -1, kind: 'sending', messageType: 'image', isUploading: true, at: 200 },
    { id: -2, kind: 'failed', messageType: 'text', text: 'enc:v2:secret', at: 100 },
  ])
  assert.equal(picked.kind, 'failed')
  assert.equal(picked.text, '')
})

test('findAddedReactionEmoji detects only incremented emojis and buildReactionTargetLabel skips ciphertexts', () => {
  assert.equal(
    findAddedReactionEmoji([{ emoji: '👍', count: 1 }], [{ emoji: '👍', count: 1 }, { emoji: '❤️', count: 1 }]),
    '❤️'
  )
  assert.equal(
    findAddedReactionEmoji([{ emoji: '👍', count: 2 }], [{ emoji: '👍', count: 1 }]),
    null
  )
  assert.equal(buildReactionTargetLabel({ message_type: 'image', message: 'hi' }), 'Photo')
  assert.equal(buildReactionTargetLabel({ message_type: 'text', message: 'enc:v2:xyz' }), 'message')
})
