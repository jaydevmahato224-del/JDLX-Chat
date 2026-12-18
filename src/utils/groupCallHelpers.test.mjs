import assert from 'node:assert/strict'
import test from 'node:test'
import {
  canInviteToGroupCall,
  extractGroupInvites,
  groupCallActiveParticipantCount,
  groupCallGridKind,
  groupCallMaxParticipants,
  groupCallPairKey,
  isGroupCallOfferer,
} from './groupCallHelpers.js'

test('participant caps are 4 for video and 6 for voice (invite-time limits)', () => {
  assert.equal(groupCallMaxParticipants('video'), 4)
  assert.equal(groupCallMaxParticipants('voice'), 6)
  assert.equal(groupCallMaxParticipants('anything-else'), 6)
})

test('the lower user id is always the pair offerer (no glare)', () => {
  assert.equal(isGroupCallOfferer(7, 9), true)
  assert.equal(isGroupCallOfferer(9, 7), false)
  assert.equal(isGroupCallOfferer('7', 9), true)
  assert.equal(isGroupCallOfferer(7, 7), false)
  assert.equal(isGroupCallOfferer(null, 7), false)
  assert.equal(isGroupCallOfferer(7, undefined), false)
  assert.equal(groupCallPairKey(9, 7), groupCallPairKey(7, 9))
  assert.equal(groupCallPairKey(7, 9), '7:9')
})

test('invite capacity counts invited+joined and frees declined/left slots', () => {
  const participants = [
    { user_id: 1, state: 'joined' },
    { user_id: 2, state: 'joined' },
    { user_id: 3, state: 'invited' },
    { user_id: 4, state: 'declined' },
    { user_id: 5, state: 'left' },
  ]
  assert.equal(groupCallActiveParticipantCount(participants), 3)
  // Video cap is 4 total: one more invite fits, two do not.
  assert.equal(canInviteToGroupCall(participants, 'video', 1), true)
  assert.equal(canInviteToGroupCall(participants, 'video', 2), false)
  // Voice cap is 6 total: three more fit.
  assert.equal(canInviteToGroupCall(participants, 'voice', 3), true)
  // Participants include self once joined (real picker usage).
  const justMe = [{ user_id: 1, state: 'joined' }]
  assert.equal(canInviteToGroupCall(justMe, 'video', 3), true)
  assert.equal(canInviteToGroupCall(justMe, 'video', 4), false)
})

test('grid kind follows participant count', () => {
  assert.equal(groupCallGridKind(1), 'single')
  assert.equal(groupCallGridKind(2), 'dual')
  assert.equal(groupCallGridKind(3), 'grid')
  assert.equal(groupCallGridKind(4), 'grid')
  assert.equal(groupCallGridKind(6), 'grid-scroll')
  assert.equal(groupCallGridKind(0), 'single')
})

test('extractGroupInvites normalizes payloads and drops junk', () => {
  assert.deepEqual(extractGroupInvites(null), [])
  assert.deepEqual(extractGroupInvites({}), [])
  assert.deepEqual(extractGroupInvites({ group_calls: 'nope' }), [])
  const invites = extractGroupInvites({
    group_calls: [
      null,
      { room_id: 5 },
      {
        group_call_id: 42,
        room_id: 9,
        call_type: 'video',
        initiator_id: 7,
        initiator_name: 'Alice',
        initiator_avatar: 'https://cdn.example/a.png',
        group_name: 'Weekend Plans',
        participants: [{ user_id: 7, state: 'joined' }],
      },
      {
        group_call_id: 43,
        room_id: 10,
        call_type: 'carrier-pigeon',
        participants: 'bad',
      },
    ],
  })
  assert.equal(invites.length, 2)
  assert.deepEqual(invites[0], {
    groupCallId: 42,
    roomId: 9,
    callType: 'video',
    initiatorId: 7,
    initiatorName: 'Alice',
    initiatorAvatar: 'https://cdn.example/a.png',
    groupName: 'Weekend Plans',
    participants: [{ user_id: 7, state: 'joined' }],
  })
  assert.equal(invites[1].callType, 'voice')
  assert.equal(invites[1].initiatorName, 'Someone')
  assert.equal(invites[1].groupName, 'Group')
  assert.deepEqual(invites[1].participants, [])
})
