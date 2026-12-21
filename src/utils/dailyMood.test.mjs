import test from 'node:test'
import assert from 'node:assert/strict'
import { activeMood, checkinHandled, dailySelection, DAILY_MOODS, isMorning, localDay, localZone, normalizeTimezone } from './dailyMood.js'
import { createMoodActions } from '../store/moodActions.js'

function fixture(apiFetch) {
  const state = {
    chatToken: 'fixture', chatUser: { id: 42 }, featureFlags: {}, myMood: null, friendMoods: [],
  }
  const actions = createMoodActions(patch => Object.assign(state, patch), () => state, apiFetch, () => 'web')
  return { ...actions, state }
}

const ok = data => ({ ok: true, json: async () => ({ success: true, data }) })

test('morning and daily expiry use the local calendar, including the year boundary', () => {
  const date = hour => new Date(2026, 11, 31, hour)
  assert.equal(isMorning(date(4)), false)
  assert.equal(isMorning(date(5)), true)
  assert.equal(isMorning(date(11)), true)
  assert.equal(isMorning(date(12)), false)
  assert.equal(localDay(date(0)), '2026-12-31')
  assert.equal(DAILY_MOODS.length, 6)
  for (const { key, emoji } of DAILY_MOODS) {
    const mood = dailySelection(key, { visibility: 'hidden', emoji: '🙂', label: 'Okay' }, date(9))
    assert.equal(mood.emoji, emoji)
    assert.equal(mood.visibility, 'hidden')
    assert.equal(mood.expires_at, new Date(2027, 0, 1).toISOString())
    assert.equal(activeMood(mood, +date(24)), null)
    assert.equal(checkinHandled(42, {}, mood, date(9)), true)
    assert.equal(checkinHandled(42, { handled_day: '2026-12-31' }, mood, date(32)), false)
  }
})

test('offline skip is scoped to the account and date, with a server fallback if storage fails', () => {
  const storage = new Map()
  const original = globalThis.localStorage
  try {
    globalThis.localStorage = { getItem: key => storage.get(key), setItem: (k, v) => storage.set(k, v) }
    const { skipMoodCheckin, state } = fixture(async () => { throw new Error() })
    skipMoodCheckin()
    assert.equal(checkinHandled(42, null, null), true)
    assert.equal(checkinHandled(43, null, null), false)
    globalThis.localStorage = null
    assert.equal(checkinHandled(42, state.moodCheckin, null), true)
  } finally {
    globalThis.localStorage = original
  }
})

test('a stale GET cannot overwrite one-tap save and a failed clear restores the active mood', async () => {
  const stale = Promise.withResolvers()
  const write = Promise.withResolvers()
  let writes = 0
  const { state, fetchMoodState, saveMyMood, clearMyMood } = fixture(async (path, options) => {
    if (options.method === 'PUT') { writes++; return write.promise }
    if (options.method === 'DELETE') throw new Error()
    return path.endsWith('moods') ? ok({ friend_moods: [] }) : stale.promise
  })
  const read = fetchMoodState()
  const payload = { mood_key: 'fresh', for_today: true }
  const request = saveMyMood(payload)
  assert.equal(state.myMood.emoji, '😎')
  assert.equal((await saveMyMood(payload)).success, false)
  assert.equal(writes, 1)
  write.resolve(ok({ mood: state.myMood }))
  assert.equal((await request).success, true)
  stale.resolve(ok({ mood: null }))
  await read
  assert.equal(state.myMood.emoji, '😎')
  const clearing = clearMyMood()
  assert.equal(state.myMood, null)
  assert.equal(await clearing, false)
  assert.equal(state.myMood.emoji, '😎')
  assert.equal(state.moodSaving, false)
})

test('failed and malformed reads do not start check-in or break the independent friend list', async () => {
  const valid = { user_id: '9', emoji: '🔥', label: 'Energetic' }
  const { state, fetchMoodState, expireMoods } = fixture(async path => {
    if (path === '/chat/mood') throw new Error()
    return ok({ friend_moods: [null, {}, { ...valid, expires_at: 'broken' }, valid, { ...valid, emoji: {} }] })
  })
  await fetchMoodState()
  assert.equal(state.moodCheckin, undefined)
  assert.deepEqual(state.friendMoods, [valid])
  valid.expires_at = '2001-01-02T00:00:00Z'
  expireMoods()
  assert.deepEqual(state.friendMoods, [])
})

test('late responses from another account are ignored', async () => {
  const valid = { user_id: 42, emoji: '🔥', label: 'Energetic' }
  const { state, fetchMoodState } = fixture(() => ok({ mood: valid, friend_moods: [valid], checkin: {} }))
  const request = fetchMoodState()
  state.chatUser = { id: 7 }
  await request
  assert.equal(state.myMood, null)
  assert.deepEqual(state.friendMoods, [])
  assert.equal(state.moodCheckin, undefined)
})

test('normalizeTimezone and localZone canonicalize legacy IANA aliases', () => {
  assert.equal(normalizeTimezone('Asia/Calcutta'), 'Asia/Kolkata')
  assert.equal(normalizeTimezone('  asia/calcutta  '), 'Asia/Kolkata')
  assert.equal(normalizeTimezone('Europe/Kiev'), 'Europe/Kyiv')
  assert.equal(normalizeTimezone('US/Eastern'), 'America/New_York')
  assert.equal(normalizeTimezone('GMT'), 'UTC')
  assert.equal(normalizeTimezone(''), 'UTC')
  assert.equal(normalizeTimezone('   '), 'UTC')
  assert.equal(normalizeTimezone(null), 'UTC')
  assert.equal(normalizeTimezone('America/New_York'), 'America/New_York')
  assert.equal(localZone(), normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone))
  assert.notEqual(localZone(), 'Asia/Calcutta')
})
