import assert from 'node:assert/strict'
import test from 'node:test'
import { findChatSearchMatches } from './chatUiHelpers.js'

test('older pages and the loaded conversation use the same local search rules', () => {
  const older = [
    { id: 1, message: 'Train Ticket', media_url: 'photo.jpg' },
    { id: 2, message: 'train ticket', _locked: true },
    { id: 3, message: 'train ticket', deleted: true },
    { id: 4, message: 'train ticket', message_type: 'deleted' },
    { id: 5, message: 'Sent an attachment', media_url: 'ticket.pdf' },
  ]
  const loaded = [{ id: 6, message: 'Check your train ticket' }]
  assert.deepEqual(findChatSearchMatches(older, '  train TICKET  '), [1])
  assert.deepEqual(findChatSearchMatches([...older, ...loaded], 'train ticket'), [1, 6])
  assert.deepEqual(findChatSearchMatches(older, 'attachment'), [])
  assert.deepEqual(findChatSearchMatches(older, '   '), [])
})
