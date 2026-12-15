import assert from 'node:assert/strict'
import test from 'node:test'
import {
  isGroupConversation,
  resolveConversationPeerId,
  isAuthorizedRoomBroadcastSender,
  mergeIncomingReactionBroadcast,
  resolveGroupReadBroadcastHorizon,
  resolveTypingDisplayName,
  formatGroupSenderPrefix,
  filterSelectableGroupFriends,
  validateCreateGroupInput,
} from './groupChatHelpers.js'

test('isGroupConversation and resolveConversationPeerId isolate group rooms from 1:1 peer logic', () => {
  const groupByFlag = { id: 10, user_id: 1, user_two_id: null, is_group: true, member_ids: [1, 2, 3] }
  const groupByType = { id: 11, user_id: 1, room_type: 'group' }
  const direct = { id: 20, user_id: 1, user_two_id: 2, is_group: false, room_type: 'direct' }

  assert.equal(isGroupConversation(groupByFlag), true)
  assert.equal(isGroupConversation(groupByType), true)
  assert.equal(isGroupConversation(direct), false)
  assert.equal(isGroupConversation(null), false)

  // Non-creator in group must NOT get creator id 1 back as a 1:1 peer
  assert.equal(resolveConversationPeerId(groupByFlag, 2), null)
  assert.equal(resolveConversationPeerId(groupByFlag, 1), null)
  assert.equal(resolveConversationPeerId(groupByType, 2), null)

  // Direct rooms still resolve the other side cleanly
  assert.equal(resolveConversationPeerId(direct, 1), 2)
  assert.equal(resolveConversationPeerId(direct, 2), 1)
})

test('isAuthorizedRoomBroadcastSender validates group members (including non-creator pairs)', () => {
  const group = { id: 10, is_group: true, user_id: 1, member_ids: [1, 2, 3] }
  // Creator (user 1) can receive reaction/delete broadcasts from non-creators 2 and 3
  assert.equal(isAuthorizedRoomBroadcastSender(group, 1, 2), true)
  assert.equal(isAuthorizedRoomBroadcastSender(group, 1, '3'), true)
  // Outsider 99 is rejected
  assert.equal(isAuthorizedRoomBroadcastSender(group, 1, 99), false)
  // Self is allowed
  assert.equal(isAuthorizedRoomBroadcastSender(group, 2, 2), true)

  const direct = { id: 20, user_id: 1, user_two_id: 2, room_type: 'direct' }
  assert.equal(isAuthorizedRoomBroadcastSender(direct, 1, 2), true)
  assert.equal(isAuthorizedRoomBroadcastSender(direct, 1, 3), false)
})

test('mergeIncomingReactionBroadcast preserves local viewer mine flags for peer broadcasts', () => {
  const existing = [{ emoji: '❤️', count: 1, mine: true }]
  const incomingFromPeer = [
    { emoji: '❤️', count: 2, mine: true },
    { emoji: '😂', count: 1, mine: true },
  ]
  const merged = mergeIncomingReactionBroadcast(existing, incomingFromPeer, false)
  assert.deepEqual(merged, [
    { emoji: '❤️', count: 2, mine: true },
    { emoji: '😂', count: 1, mine: false },
  ])

  const mergedSelf = mergeIncomingReactionBroadcast(existing, incomingFromPeer, true)
  assert.deepEqual(mergedSelf, incomingFromPeer)
})

test('resolveGroupReadBroadcastHorizon holds read ticks until every member reads in multi-member group', () => {
  const threeWay = { id: 10, is_group: true, member_ids: [1, 2, 3] }
  const watermarks = new Map()

  // Member 2 reads up to msg 50 while member 3 has not read -> delivered=50, readHorizon=0
  const afterBob = resolveGroupReadBroadcastHorizon(threeWay, 1, watermarks, 2, 50)
  assert.deepEqual(afterBob, { deliveredHorizon: 50, readHorizon: 0 })

  // Member 3 reads up to msg 40 -> min watermark is 40
  const afterCarol = resolveGroupReadBroadcastHorizon(threeWay, 1, watermarks, 3, 40)
  assert.deepEqual(afterCarol, { deliveredHorizon: 40, readHorizon: 40 })

  // Member 3 catches up to 50 -> min watermark is now 50
  const afterCarolCatchup = resolveGroupReadBroadcastHorizon(threeWay, 1, watermarks, 3, 50)
  assert.deepEqual(afterCarolCatchup, { deliveredHorizon: 50, readHorizon: 50 })

  // 2-member group turns read immediately on peer read
  const twoWay = { id: 11, is_group: true, member_ids: [1, 2] }
  const twoWayResult = resolveGroupReadBroadcastHorizon(twoWay, 1, new Map(), 2, 12)
  assert.deepEqual(twoWayResult, { deliveredHorizon: 12, readHorizon: 12 })
})

test('resolveTypingDisplayName never substitutes group title for an unknown group member', () => {
  const groupConv = { id: 10, is_group: true, contact_name: 'Project Phoenix' }
  assert.equal(
    resolveTypingDisplayName({
      isGroup: true,
      peerId: 99,
      hintName: '',
      activeConv: groupConv,
      messages: [],
      friends: [],
    }),
    ''
  )
  assert.equal(
    resolveTypingDisplayName({
      isGroup: true,
      peerId: 99,
      hintName: 'Carol Admin',
      activeConv: groupConv,
      messages: [],
      friends: [],
    }),
    'Carol Admin'
  )
  assert.equal(
    resolveTypingDisplayName({
      isGroup: true,
      peerId: 99,
      hintName: '',
      activeConv: groupConv,
      messages: [{ user_id: 99, sender_name: 'Carol From Msg' }],
      friends: [],
    }),
    'Carol From Msg'
  )

  const dmConv = { id: 20, is_group: false, contact_name: 'Bob Direct' }
  assert.equal(
    resolveTypingDisplayName({
      isGroup: false,
      peerId: 2,
      hintName: '',
      activeConv: dmConv,
      messages: [],
      friends: [],
    }),
    'Bob Direct'
  )
})

test('formatGroupSenderPrefix formats clean short group preview prefixes', () => {
  assert.equal(formatGroupSenderPrefix('Ravi Kumar'), 'Ravi')
  assert.equal(formatGroupSenderPrefix('  Alice  '), 'Alice')
  assert.equal(formatGroupSenderPrefix(''), '')
  assert.equal(formatGroupSenderPrefix(null), '')
  assert.equal(formatGroupSenderPrefix('Superlongusernamewithoutspaces'), 'Superlongusername…')
})

test('validateCreateGroupInput catches missing name/members and normalizes valid group payloads', () => {
  const missingName = validateCreateGroupInput({ name: '   ', memberIds: [2, 3], myId: 1 })
  assert.equal(missingName.valid, false)
  assert.equal(missingName.field, 'name')
  assert.match(missingName.error, /at least 2 characters/i)

  const shortName = validateCreateGroupInput({ name: 'A', memberIds: [2], myId: 1 })
  assert.equal(shortName.valid, false)
  assert.equal(shortName.field, 'name')

  const noMembers = validateCreateGroupInput({ name: 'Weekend Squad', memberIds: [1], myId: 1 })
  assert.equal(noMembers.valid, false)
  assert.equal(noMembers.field, 'members')

  const ok = validateCreateGroupInput({ name: '  Study Group  ', memberIds: [2, '3', 2, 1], myId: 1 })
  assert.deepEqual(ok, {
    valid: true,
    field: null,
    error: null,
    name: 'Study Group',
    memberIds: [2, 3],
  })
})

test('filterSelectableGroupFriends dedupes and excludes current user', () => {
  const list = filterSelectableGroupFriends(
    [
      { friend_id: 1, name: 'Self' },
      { friend_id: 2, name: 'Ravi' },
      { id: 2, name: 'Ravi dup' },
      { friend_id: 3, name: 'Mantu' },
      { friend_id: 0, name: 'Invalid' },
    ],
    1
  )
  assert.deepEqual(list.map((f) => Number(f.friend_id ?? f.id)), [2, 3])
})
