import assert from 'node:assert/strict'
import test from 'node:test'
import {
  extractPushTarget,
  filterDeliveredNotificationsForTarget,
  isRoomMutedInMap,
  shouldSuppressForegroundPushNotification,
} from './pushNotificationHelpers.js'

test('extractPushTarget reads room_id from data and fallback URL params', () => {
  assert.deepEqual(
    extractPushTarget({ data: { room_id: '42', url: '/chat?room=42', sender_id: '7' } }),
    {
      type: '',
      roomId: '42',
      isTeamUpdate: false,
      openParam: '',
      isCall: false,
      senderId: '7',
    }
  )

  const fromUrlOnly = extractPushTarget({ data: { url: '/chat?room=99' } })
  assert.equal(fromUrlOnly.roomId, '99')
  assert.equal(fromUrlOnly.isCall, false)

  const fromDeepLink = extractPushTarget({ data: { url: 'jdlxchat://capsule/55' } })
  assert.equal(fromDeepLink.roomId, '55')

  const fromRoomDeepLink = extractPushTarget({ data: { url: 'jdlxchat://room/66' } })
  assert.equal(fromRoomDeepLink.roomId, '66')

  const fromTeam = extractPushTarget({ data: { url: '/chat?open=team' } })
  assert.equal(fromTeam.isTeamUpdate, true)
  assert.equal(fromTeam.roomId, null)
})

test('shouldSuppressForegroundPushNotification suppresses only live active room or muted room', () => {
  const pushFromRoom42 = { title: 'New message from @jaydev', body: 'Hi', data: { url: '/chat?room=42' } }
  const pushFromRoom77 = { title: 'New message from @other', body: 'Hey', data: { url: '/chat?room=77' } }

  // Live inside room 42 in foreground: suppress room 42, keep room 77
  const live42 = { isVisible: true, activeChatRoomId: '42', isViewingTeamUpdates: false }
  assert.equal(shouldSuppressForegroundPushNotification(pushFromRoom42, live42), true)
  assert.equal(shouldSuppressForegroundPushNotification(pushFromRoom77, live42), false)

  // App hidden or mobile back on list view: allow both
  assert.equal(
    shouldSuppressForegroundPushNotification(pushFromRoom42, {
      isVisible: false,
      activeChatRoomId: '42',
      isViewingTeamUpdates: false,
    }),
    false
  )
  assert.equal(
    shouldSuppressForegroundPushNotification(pushFromRoom42, {
      isVisible: true,
      activeChatRoomId: null,
      isViewingTeamUpdates: false,
    }),
    false
  )

  // Team updates suppressed only while viewing Team Updates
  const teamPush = { title: 'JDLX Chat', body: 'Update', data: { url: '/chat?open=team' } }
  assert.equal(
    shouldSuppressForegroundPushNotification(teamPush, {
      isVisible: true,
      activeChatRoomId: null,
      isViewingTeamUpdates: true,
    }),
    true
  )
  assert.equal(shouldSuppressForegroundPushNotification(teamPush, live42), false)
})

test('shouldSuppressForegroundPushNotification never suppresses incoming or ended calls', () => {
  const live42 = { isVisible: true, activeChatRoomId: '42', isViewingTeamUpdates: false }
  assert.equal(
    shouldSuppressForegroundPushNotification(
      { data: { type: 'incoming_call', room_id: '42', call_id: '12' } },
      live42
    ),
    false
  )
  assert.equal(
    shouldSuppressForegroundPushNotification(
      { data: { url: '/chat?room=42&incoming_call=12' } },
      live42
    ),
    false
  )
  assert.equal(
    shouldSuppressForegroundPushNotification(
      { data: { type: 'call_ended', room_id: '42', call_id: '12' } },
      live42
    ),
    false
  )
})

test('muted room map check and delivered notification filter work accurately', () => {
  const now = 1_700_000_000_000
  const muted = {
    42: { until: now + 60_000 },
    88: { until: now - 1000 },
    99: { until: 'always' },
  }
  assert.equal(isRoomMutedInMap(muted, '42', now), true)
  assert.equal(isRoomMutedInMap(muted, '88', now), false)
  assert.equal(isRoomMutedInMap(muted, 99, now), true)
  assert.equal(
    shouldSuppressForegroundPushNotification(
      { data: { url: '/chat?room=42' } },
      { isVisible: true, activeChatRoomId: null, isViewingTeamUpdates: false },
      muted,
      now
    ),
    true
  )

  const delivered = [
    { id: '1', data: { url: '/chat?room=42' } },
    { id: '2', data: { url: '/chat?room=77' } },
    { id: '3', data: { type: 'incoming_call', room_id: '42' } },
    { id: '4', data: { url: '/chat?open=team' } },
    { id: '5', tag: 'chat-room-42', data: {} },
    { id: '6', tag: 'chat-team-updates', data: {} },
  ]
  assert.deepEqual(
    filterDeliveredNotificationsForTarget(delivered, { roomId: '42' }).map((n) => n.id),
    ['1', '5']
  )
  assert.deepEqual(
    filterDeliveredNotificationsForTarget(delivered, { isTeamUpdates: true }).map((n) => n.id),
    ['4', '6']
  )
})
