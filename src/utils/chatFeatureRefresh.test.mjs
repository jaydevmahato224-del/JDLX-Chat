import assert from 'node:assert/strict'
import test from 'node:test'
import { CHAT_BADGE_REFRESH_MS, refreshChatFeatures } from './chatFeatureRefresh.js'

function fixture() {
  const calls = []
  const store = {
    featureFlags: {}, myMood: null, friendMoods: [], myStatuses: [], friendStatuses: [],
    fetchMoodState() { calls.push('mood') },
    fetchReconnectState() { calls.push('reconnect') },
    fetchStatuses() { calls.push('statuses') },
  }
  return { calls, store }
}

test('five idle minutes in the inbox refresh badges only at the fallback interval', () => {
  const { calls, store } = fixture()
  let lastRefresh = 0
  for (let now = 30_000; now <= 300_000; now += 30_000) {
    const refreshBadges = now - lastRefresh >= CHAT_BADGE_REFRESH_MS
    refreshChatFeatures(store, { refreshBadges, inboxVisible: true }, now)
    if (refreshBadges) lastRefresh = now
  }
  assert.deepEqual(calls, ['mood', 'reconnect', 'statuses', 'mood', 'reconnect', 'statuses'])
})

test('mobile chat, open panels and expired badges refresh only their visible features', () => {
  const { calls, store } = fixture()
  refreshChatFeatures(store, { refreshBadges: true, inboxVisible: false })
  assert.deepEqual(calls.splice(0), ['mood'])
  refreshChatFeatures(store, { moodOpen: true, reconnectOpen: true, statusOpen: true })
  assert.deepEqual(calls.splice(0), ['mood', 'reconnect', 'statuses'])

  store.friendMoods = [{ expires_at: '2026-06-20T12:00:00Z' }]
  store.friendStatuses = [{ statuses: [{ expires_at: '2026-06-20T12:00:00Z' }] }]
  refreshChatFeatures(store, { inboxVisible: true }, Date.parse('2026-06-20T11:59:50Z'))
  assert.deepEqual(calls, [])
  refreshChatFeatures(store, { inboxVisible: true }, Date.parse('2026-06-20T12:00:00Z'))
  assert.deepEqual(calls.splice(0), ['mood', 'statuses'])
  store.featureFlags = { mood_connect: false, reconnect_mvp: false, status_stories: false }
  refreshChatFeatures(store, { refreshBadges: true, inboxVisible: true, moodOpen: true })
  assert.deepEqual(calls, [])
})
