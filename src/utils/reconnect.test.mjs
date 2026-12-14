import test from 'node:test'
import assert from 'node:assert/strict'
import { currentReconnectCards } from './reconnect.js'

const reminder = { room_id: 9, friend_id: 4, last_msg_id: 72, friend_name: 'Test', starters: ['Hello'] }
const room = { id: '9', other_user: { id: '4' }, last_message_id: '72' }
function cards(overrides = {}, options = {}) {
  return currentReconnectCards([reminder], {
    conversations: [{ ...room, ...overrides }], hiddenRoomIds: [], isDeleted: () => false,
    isMuted: () => false, displayName: () => 'Nickname', activeRoomId: '9', messages: [], ...options,
  })
}

test('Reconnect cards respect local names, hidden chats and conversation safety controls', () => {
  assert.deepEqual(cards(), [{ ...reminder, friend_name: 'Nickname' }])
  for (const flags of [
    { blocked_me: true }, { blocked_by_me: true }, { is_system: true }, { is_group: true },
    { cleared_upto_id: 72 }, { id: 10 }, { other_user: { id: 8 } },
  ]) assert.deepEqual(cards(flags), [])
  for (const options of [
    { hiddenRoomIds: ['9'] }, { isDeleted: () => true }, { isMuted: () => true }, { conversations: [] },
  ]) assert.deepEqual(cards({}, options), [])
})

test('a newer confirmed message hides the card while a failed send or another room does not', () => {
  assert.deepEqual(cards({ last_message_id: 73 }), [])
  assert.deepEqual(cards({}, { messages: [{ id: '73', room_id: 9 }] }), [])
  const messages = [{ id: -1, _failed: true }, { id: 75, room_id: 12 }, { id: 76, deleted: true }]
  assert.equal(cards({ last_message_id: 76, last_message_type: 'deleted' }, { messages }).length, 1)
})
