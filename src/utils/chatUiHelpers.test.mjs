import assert from 'node:assert/strict'
import test from 'node:test'
import { DISAPPEARING_OPTIONS, filterBlockedUsers, partitionInstantDeleteIds } from './chatUiHelpers.js'

const ME = 7
const PEER = 9
const isOwn = (m) => m.user_id === ME
const at = (ms) => new Date(ms).toISOString()

test('DISAPPEARING_OPTIONS includes the instant (after-viewing) mode without a timer', () => {
  const instant = DISAPPEARING_OPTIONS.find((o) => o.id === 'instant')
  assert.ok(instant, 'instant option must exist')
  assert.match(instant.label, /Instant/)
  assert.equal(instant.ms, undefined, 'instant mode is not time-based')

  const timers = DISAPPEARING_OPTIONS.filter((o) => o.ms)
  assert.ok(timers.length >= 5, 'timer options preserved')
  assert.ok(DISAPPEARING_OPTIONS.some((o) => o.id === 'off'))
})

test('partitionInstantDeleteIds splits seen post-baseline messages by direction', () => {
  const baseline = 1_700_000_000_000
  const messages = [
    { id: 1, user_id: PEER, created_at: at(baseline + 1000) }, // seen peer -> peerIds
    { id: 2, user_id: ME, created_at: at(baseline + 2000) }, // seen own -> ownIds
    { id: 3, user_id: PEER, created_at: at(baseline + 3000) }, // unseen -> excluded
    { id: 4, user_id: PEER, created_at: at(baseline - 1000) }, // pre-baseline -> excluded even though seen
    { id: 5, user_id: ME, created_at: at(baseline + 4000), deleted: true }, // deleted -> excluded
    { id: -6, user_id: ME, created_at: at(baseline + 5000) }, // optimistic -> excluded
    { id: 7, user_id: ME }, // no created_at -> excluded
    null,
  ]
  const seen = new Map([[1, baseline], [2, baseline], [4, baseline], [5, baseline]])

  const { ownIds, peerIds } = partitionInstantDeleteIds(messages, seen, baseline, isOwn)
  assert.deepEqual(peerIds, [1])
  assert.deepEqual(ownIds, [2])
})

test('partitionInstantDeleteIds accepts a Set and baseline 0 includes all seen', () => {
  const messages = [
    { id: 10, user_id: PEER, created_at: at(1000) },
    { id: 11, user_id: ME, created_at: at(2000) },
  ]
  const { ownIds, peerIds } = partitionInstantDeleteIds(messages, new Set([10, 11]), 0, isOwn)
  assert.deepEqual(peerIds, [10])
  assert.deepEqual(ownIds, [11])
})

test('partitionInstantDeleteIds is inert for invalid inputs', () => {
  const isOwnFn = () => false
  assert.deepEqual(partitionInstantDeleteIds(null, new Set([1]), 0, isOwnFn), { ownIds: [], peerIds: [] })
  assert.deepEqual(partitionInstantDeleteIds([], null, 0, isOwnFn), { ownIds: [], peerIds: [] })
  assert.deepEqual(partitionInstantDeleteIds('nope', new Set([1]), 0, isOwnFn), { ownIds: [], peerIds: [] })
})

test('filterBlockedUsers matches display name and @username handles cleanly', () => {
  const list = [
    { id: 1, name: 'Ravi Kumar', username: 'ravi_k' },
    { id: 2, name: 'Mantu Mahato', username: 'mantu111' },
    null,
  ]
  assert.deepEqual(filterBlockedUsers(list, '').map((u) => u.id), [1, 2])
  assert.deepEqual(filterBlockedUsers(list, '@ravi').map((u) => u.id), [1])
  assert.deepEqual(filterBlockedUsers(list, 'mantu').map((u) => u.id), [2])
  assert.deepEqual(filterBlockedUsers(list, 'nobody'), [])
})
