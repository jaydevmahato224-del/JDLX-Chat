import test from 'node:test'
import assert from 'node:assert/strict'
import {
  formatCallDurationShort,
  buildCallPresentation,
  callRecordToTimelineItem,
  mergeRoomCallsWithMessages,
  resolveEndedCallOutcome,
} from './callTimelineHelpers.js'

test('formatCallDurationShort formats seconds, minutes, and hours cleanly', () => {
  assert.equal(formatCallDurationShort(0), '')
  assert.equal(formatCallDurationShort(42), '42s')
  assert.equal(formatCallDurationShort(120), '2m')
  assert.equal(formatCallDurationShort(135), '2m 15s')
  assert.equal(formatCallDurationShort(3725), '1h 02m')
})

test('buildCallPresentation exposes start and disconnect times cleanly for completed and missed calls', () => {
  const completed = buildCallPresentation({
    id: 11,
    call_type: 'video',
    direction: 'outgoing',
    outcome: 'completed',
    started_at_iso: '2026-12-03T09:00:00Z',
    answered_at_iso: '2026-12-03T09:00:10Z',
    ended_at_iso: '2026-12-03T09:02:25Z',
    duration_seconds: 135,
  })
  assert.equal(completed.title, 'Outgoing Video Call')
  assert.equal(completed.subtitle, 'Connected · 2m 15s')
  assert.equal(completed.statusBadge, '2m 15s')
  assert.equal(completed.ringDelayLabel, '10s')
  assert.equal(completed.tone, 'completed')
  assert.ok(completed.startedTimeLabel.length > 0)
  assert.ok(completed.endedTimeLabel.length > 0)
  assert.ok(completed.timelineSummary.includes('Started '))
  assert.ok(completed.timelineSummary.includes('Disconnected '))

  const missed = buildCallPresentation({
    id: 12,
    call_type: 'voice',
    direction: 'incoming',
    outcome: 'missed',
    started_at_iso: '2026-12-03T09:10:00Z',
    ended_at_iso: '2026-12-03T09:11:30Z',
    duration_seconds: 0,
  })
  assert.equal(missed.title, 'Missed Voice Call')
  assert.equal(missed.tone, 'missed')
  assert.ok(missed.timelineSummary.includes('Call '))
  assert.ok(missed.timelineSummary.includes('Disconnected '))
})

test('mergeRoomCallsWithMessages interleaves calls chronologically and respects messagesHasMore pagination boundary', () => {
  const msgs = [
    { id: 10, room_id: 5, user_id: 1, message: 'hi', created_at: '2026-12-03T09:00:00Z' },
    { id: 11, room_id: 5, user_id: 2, message: 'after call', created_at: '2026-12-03T09:05:00Z' },
  ]
  const calls = [
    {
      id: 1,
      room_id: 5,
      caller_id: 1,
      call_type: 'voice',
      direction: 'outgoing',
      outcome: 'completed',
      started_at_iso: '2026-12-03T08:00:00Z', // older than first loaded msg!
      ended_at_iso: '2026-12-03T08:02:00Z',
      duration_seconds: 120,
    },
    {
      id: 2,
      room_id: 5,
      caller_id: 2,
      call_type: 'video',
      direction: 'incoming',
      outcome: 'missed',
      started_at_iso: '2026-12-03T09:02:00Z', // strictly between msg 10 and 11
      ended_at_iso: '2026-12-03T09:03:00Z',
      duration_seconds: 0,
    },
  ]

  const partial = mergeRoomCallsWithMessages(msgs, calls, {
    activeRoomId: 5,
    messagesHasMore: true,
    peerName: 'Bob',
  })
  assert.deepEqual(
    partial.map((item) => item.id),
    [10, 'call-2', 11]
  )

  const full = mergeRoomCallsWithMessages(msgs, calls, {
    activeRoomId: 5,
    messagesHasMore: false,
    peerName: 'Bob',
  })
  assert.deepEqual(
    full.map((item) => item.id),
    ['call-1', 10, 'call-2', 11]
  )
})

test('resolveEndedCallOutcome recognizes completed calls across races and fallback outcomes', () => {
  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { end_reason: 'completed', caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 2,
    }),
    'completed'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { answered_at: 1796309650, caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 1,
    }),
    'completed'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { answer_sdp: 'v=0...', caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 2,
    }),
    'completed'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: {},
      currentCall: { state: 'active', callerId: 1 },
      myUserId: 2,
    }),
    'completed'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { end_reason: 'declined', caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 1,
    }),
    'declined'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { end_reason: 'cancelled', caller_id: 1, ended_by: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 1,
    }),
    'cancelled'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { end_reason: 'cancelled', caller_id: 1, ended_by: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 2,
    }),
    'missed'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 1,
    }),
    'no_answer'
  )

  assert.equal(
    resolveEndedCallOutcome({
      serverCall: { caller_id: 1 },
      currentCall: { state: 'ringing', callerId: 1 },
      myUserId: 2,
    }),
    'missed'
  )
})

test('buildCallPresentation and callRecordToTimelineItem handle numeric epoch strings and missing started_at', () => {
  const pres = buildCallPresentation({
    id: 91,
    call_type: 'voice',
    direction: 'incoming',
    outcome: 'completed',
    ended_at: '1796309720',
    duration_seconds: 60,
  })
  assert.equal(pres.tone, 'completed')
  assert.equal(pres.subtitle, 'Connected · 1m')
  assert.ok(pres.startedTimeLabel.length > 0)
  assert.ok(pres.endedTimeLabel.length > 0)
  assert.ok(pres.timelineSummary.includes('Call '))
  assert.ok(pres.timelineSummary.includes('Disconnected '))

  const timelineItem = callRecordToTimelineItem({
    id: 91,
    room_id: 7,
    call_type: 'voice',
    caller_id: 2,
    callee_id: 1,
    outcome: 'completed',
    started_at: '1796309660',
    ended_at: '1796309720',
    duration_seconds: 60,
  }, 'Test peer')
  assert.equal(timelineItem._isCallEvent, true)
  assert.equal(timelineItem._call.outcome, 'completed')
  assert.ok(typeof timelineItem.created_at === 'string' && timelineItem.created_at.includes('T'))
})
