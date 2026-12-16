import test from 'node:test'
import assert from 'node:assert/strict'
import { createGroupPoll, openGroupPoll, pollContent, groupMention, insertMention, searchGroupPeople } from '../src/utils/groupTools.js'
import { validateCreateGroupInput } from '../src/utils/groupChatHelpers.js'
import { withRoomNotices } from '../src/utils/roomNotices.js'

const members = [
  { id: 1, name: 'Chris', username: 'chris', role: 'admin' },
  { id: 2, name: 'Sam', username: 'sam_2', member_tag: 'Coach' },
  { id: 3, name: 'Sam', username: 'sam_3', role: 'admin' },
]

test('mentions work in a draft and do not match email addresses, self or unknown users', () => {
  const draft = 'Hi @sa how are you?'
  const menu = groupMention(draft, 6, members, '1')
  assert.deepEqual(menu.choices, members.slice(1))
  assert.deepEqual(insertMention(draft, menu, 'sam_2'), { text: 'Hi @sam_2 how are you?', caret: 10 })
  assert.deepEqual(insertMention('@', groupMention('@', 1, members, 1), 'sam_3'), { text: '@sam_3 ', caret: 7 })
  for (const text of ['@chris', 'mail@sam', '@missing']) assert.equal(groupMention(text, text.length, members, 1), null)
  assert.deepEqual(searchGroupPeople(members, '@sam', true), [members[2]])
  assert.deepEqual(searchGroupPeople(members, 'COACH'), [members[1]])
})

test('group capacity counts unique other members and rejects an oversized selection', () => {
  const memberIds = Array.from({ length: 50 }, (_, i) => i + 1)
  const params = { name: 'Team', myId: 1, memberIds: [...memberIds, 2, '2'] }
  assert.equal(validateCreateGroupInput(params).valid, true)
  assert.equal(validateCreateGroupInput({ ...params, memberIds: [...memberIds, 51] }).valid, false)
})

test('poll validation rejects duplicate, missing, long and extra answers', () => {
  assert.throws(() => pollContent(' ', ['One', 'Two']))
  for (const answers of [['Yes', ' yes '], ['', 'No'], ['Yes'], ['a'.repeat(61), 'No'], Array.from({ length: 9 }, String)]) {
    assert.throws(() => pollContent('Question', answers))
  }
})

test('poll payload is encrypted and bound to the group and number of answers', async () => {
  const group = { id: 5, e2e_secret: 'test-key' }
  const action = await createGroupPoll(group, 'Where?', ['Home', 'Away'], 24)
  assert.match(action.payload, /^enc:v1:aad:[a-f0-9]{24}:[a-f0-9]+$/)
  assert.ok(!JSON.stringify(action).includes('Home'))
  const poll = { payload: action.payload, counts: [1, 0] }
  assert.deepEqual(await openGroupPoll({ ...group, poll }), { question: 'Where?', options: ['Home', 'Away'] })
  assert.equal(await openGroupPoll({ ...group, id: 6, poll }), null)
  assert.equal(await openGroupPoll({ ...group, poll: { ...poll, counts: [0] } }), null)
  await assert.rejects(createGroupPoll({ id: 6 }, 'Where?', ['Home', 'Away'], 1))
})

test('render-only notices respect the loaded history boundary and ignore unknown event codes', () => {
  const items = [{ id: 4, created_at: '2026-12-15T10:00:00Z' }, { id: 5, created_at: '2026-12-15T10:03:00Z' }]
  const events = [
    { id: 7, created_at: '2026-12-14 10:00:00', kind: 'created' },
    { id: 8, created_at: '2026-12-15 10:01:00', kind: 'renamed' },
    { id: 9, created_at: '2026-12-15 10:01:30', kind: 'unknown' },
  ]
  const local = [{ id: 'personal-1', at: '2026-12-15T10:02:00Z', label: 'Muted', local: true }]
  const result = withRoomNotices(items, events, local, true)
  assert.deepEqual(result.map(m => m.id), [4, 'group-event-8', 'personal-1', 5])
  assert.equal(result[2].local, true)
  assert.equal(items.length, 2)
  assert.equal(withRoomNotices(items, events, [], false)[0].id, 'group-event-7')
})
