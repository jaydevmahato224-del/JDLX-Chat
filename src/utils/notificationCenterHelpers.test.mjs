import assert from 'node:assert/strict'
import test from 'node:test'
import {
  classifyChatNotification,
  countNotificationCategories,
  filterChatNotifications,
  formatMuteExpiryLabel,
  getActiveMutedRoomEntries,
  groupNotificationsByRecency,
  resolvePushUiState,
} from './notificationCenterHelpers.js'

test('classifyChatNotification categorizes team, social, capsule, reconnect, call, and message alerts', () => {
  assert.equal(
    classifyChatNotification({ id: 1, is_team_update: 1, title: 'Update' }).category,
    'team'
  )
  assert.equal(
    classifyChatNotification({ id: 2, title: 'New friend request', message: '@alex wants to connect' }).subType,
    'friend_request'
  )
  assert.equal(
    classifyChatNotification({ id: 3, title: 'Contact on JDLX Chat', message: 'Riya is now on JDLX Chat' }).subType,
    'contact_joined'
  )
  assert.equal(
    classifyChatNotification({ id: 4, room_id: 9, title: 'Secret Capsule from @sam', message: 'Tap to reveal your scheduled capsule' }).category,
    'capsule'
  )
  assert.equal(
    classifyChatNotification({ id: 5, room_id: 9, title: 'Say hi to Sam', message: 'Gentle check-in' }).category,
    'reconnect'
  )
  assert.equal(
    classifyChatNotification({ id: 6, room_id: 12, title: 'Incoming video call', message: 'Alex is calling' }).category,
    'call'
  )
  assert.equal(
    classifyChatNotification({ id: 7, room_id: 15, title: 'New message from @maya', message: 'Hello!' }).category,
    'message'
  )
  assert.equal(
    classifyChatNotification({ id: 8, title: 'Security notice', message: 'Password updated' }).category,
    'system'
  )
})

test('filterChatNotifications and countNotificationCategories work across tabs and search queries', () => {
  const sample = [
    { id: 1, room_id: 10, title: 'New message from @maya', message: 'Let us meet', is_read: 0 },
    { id: 2, title: 'New friend request', message: 'From @rohan', is_read: 0 },
    { id: 3, is_team_update: 1, title: 'JDLX Team', message: 'v2.4 released', is_read: 1 },
    { id: 4, room_id: 22, title: 'Secret Capsule from @sam', message: 'Unlocked', is_read: 1 },
  ]

  assert.deepEqual(countNotificationCategories(sample), {
    all: 4,
    unread: 2,
    messages: 2,
    social: 1,
    team: 1,
  })

  assert.deepEqual(filterChatNotifications(sample, 'unread').map((n) => n.id), [1, 2])
  assert.deepEqual(filterChatNotifications(sample, 'social').map((n) => n.id), [2])
  assert.deepEqual(filterChatNotifications(sample, 'messages').map((n) => n.id), [1, 4])
  assert.deepEqual(filterChatNotifications(sample, 'team').map((n) => n.id), [3])
  assert.deepEqual(filterChatNotifications(sample, 'all', 'rohan').map((n) => n.id), [2])
  assert.deepEqual(filterChatNotifications(sample, 'all', 'capsule').map((n) => n.id), [4])
})

test('groupNotificationsByRecency groups Today, Yesterday, and Earlier preserving order', () => {
  const now = new Date(2026, 11, 8, 12, 0, 0).getTime()
  const items = [
    { id: 1, created_at: new Date(2026, 11, 8, 10, 0, 0).toISOString() },
    { id: 2, created_at: new Date(2026, 11, 7, 12, 0, 0).toISOString() },
    { id: 3, created_at: new Date(2026, 11, 1, 9, 0, 0).toISOString() },
    { id: 4, created_at: '' },
  ]

  const grouped = groupNotificationsByRecency(items, now)
  assert.deepEqual(grouped.map((g) => [g.id, g.items.map((i) => i.id)]), [
    ['today', [1]],
    ['yesterday', [2]],
    ['earlier', [3, 4]],
  ])
})

test('getActiveMutedRoomEntries filters expired entries and resolves labels cleanly', () => {
  const now = 1_700_000_000_000
  const mutedRooms = {
    42: { until: now + 3 * 3600_000, label: '8 Hours' },
    77: { until: now - 5000, label: '8 Hours' },
    99: { until: 'always', label: 'Always' },
  }
  const conversations = [{ id: 42, contact_name: 'Aarav' }]

  assert.equal(formatMuteExpiryLabel(mutedRooms[77], now), null)
  const active = getActiveMutedRoomEntries(mutedRooms, conversations, now)
  assert.equal(active.length, 2)
  assert.equal(active[0].roomId, '42')
  assert.equal(active[0].remainingLabel, '3h left')
  assert.equal(active[0].conversation.contact_name, 'Aarav')
  assert.equal(active[1].roomId, '99')
  assert.equal(active[1].remainingLabel, 'Always')
})

test('resolvePushUiState models web, iOS, denied, paused, and native APK states accurately', () => {
  assert.equal(
    resolvePushUiState({ isNative: false, supported: false, isIOS: true }).status,
    'unsupported'
  )
  assert.equal(
    resolvePushUiState({ isNative: false, supported: true, permission: 'denied' }).needsBrowserUnblock,
    true
  )
  assert.equal(
    resolvePushUiState({ isNative: false, supported: true, permission: 'granted', pausedByUser: true }).status,
    'paused'
  )
  assert.equal(
    resolvePushUiState({ isNative: false, supported: true, permission: 'granted', hasSubscription: false, serverConfigured: true }).status,
    'prompt'
  )
  assert.equal(
    resolvePushUiState({ isNative: false, supported: true, permission: 'granted', hasSubscription: true, serverConfigured: true }).status,
    'active'
  )
  assert.equal(
    resolvePushUiState({ isNative: true, permission: 'granted', hasCachedNativeToken: true }).status,
    'active'
  )
  assert.equal(
    resolvePushUiState({ isNative: true, permission: 'denied' }).needsNativeSettings,
    true
  )
})
