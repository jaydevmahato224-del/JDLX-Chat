import assert from 'node:assert/strict'
import test from 'node:test'
import { createNicknameLookup, getContactKeys, getNicknameKeys, nicknamesByCallRoom } from './contactNicknames.js'

const alice = { id: 7, other_user: { id: 24 }, contact_username: 'Alice' }
const bob = { id: 24, other_user: { id: 7 }, contact_username: 'Bob' }
const rooms = [alice, bob]
const entry = { nickname: 'Ace', updatedAt: '2026-01-01T12:00:00Z', note: 'private note' }

test('an existing nickname belongs to the caller even when another open room has the same numeric ID as the caller', () => {
  const legacy = Object.fromEntries(getContactKeys(alice).map(key => [key, { ...entry }]))
  const lookup = createNicknameLookup(legacy, rooms)
  assert.equal(lookup({ friend_id: '24', username: '@ALICE' }), 'Ace')
  assert.equal(lookup({ friend_id: 7, username: 'bob' }), '')
  assert.deepEqual({ ...nicknamesByCallRoom(rooms, bob, lookup) }, { 7: 'Ace' })
})

test('handle a rename and reset independently for each participant, including history before the room list loads', () => {
  const [aliceKey] = getNicknameKeys(alice)
  const [bobKey] = getNicknameKeys(bob)
  const saved = { '@alice': entry, [aliceKey]: { nickname: 'Ace' }, [bobKey]: { nickname: 'Coach' } }
  const roomNames = data => ({ ...nicknamesByCallRoom(rooms, alice, createNicknameLookup(data, rooms)) })
  assert.deepEqual(roomNames(saved), { 7: 'Ace', 24: 'Coach' })
  assert.deepEqual(roomNames({ ...saved, [aliceKey]: { nickname: 'Skipper' } }), { 7: 'Skipper', 24: 'Coach' })
  assert.deepEqual(roomNames({ ...saved, [aliceKey]: { nickname: '' } }), { 24: 'Coach' })
  assert.equal(createNicknameLookup(saved, [])({ friend_id: '7', username: 'Bob' }), 'Coach')
  assert.equal(createNicknameLookup(saved, [])({ friend_id: '24', username: 'Alice' }), 'Ace')
})

test('support older single-key records and only expose direct room nicknames to Android', () => {
  const group = { id: 40, is_group: true }
  const system = { id: 41, is_system: true }
  for (const key of ['24', 'alice', '@alice']) {
    const data = { [key]: entry, 40: entry, 41: entry }
    const lookup = createNicknameLookup(data, rooms)
    assert.deepEqual({ ...nicknamesByCallRoom([bob, group, system], alice, lookup) }, { 7: 'Ace' })
  }
  assert.deepEqual(nicknamesByCallRoom(rooms, null, createNicknameLookup({}, rooms)), Object.create(null))
})
