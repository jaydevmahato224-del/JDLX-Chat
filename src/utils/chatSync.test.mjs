import assert from 'node:assert/strict'
import test from 'node:test'
import { recentCachedMessages, sanitizeCachedMessage } from './cacheSanitizers.js'
import { chatTimeoutMs, createRosterSync, noteChatTimeout, waitForChatReconnect } from './chatSync.js'
import { mapChatBatches } from './storePerformanceHelpers.js'

const roster = '0123456789abcdef01234567'
const full = {
  friends: [{ friend_id: 2 }, { role: 'team_system' }],
  incoming_requests: [{ user_id: 5 }, { username: 'jdlx_team' }],
  outgoing_requests: [{ user_id: 3 }],
  revision: 'first',
}
const compact = { roster, roster_unchanged: true, revision: 'first' }

test('unchanged social polls avoid store writes and still propagate unread revisions', () => {
  const sync = createRosterSync()
  const state = sync.apply({ ...full, roster }, {}, 'initial')
  assert.equal(state.friends.length, 1)
  assert.equal(state.pendingRequestsCount, 1)
  assert.equal(sync.requestToken(state), roster)
  assert.equal(sync.apply(compact, state, roster), null)
  const delta = sync.apply({ ...compact, revision: 'second' }, state, roster)
  assert.deepEqual(delta, { socialRealtimeRevision: 'second' })
  assert.equal(sync.requestToken({ ...state, ...delta }), roster)
  assert.equal(createRosterSync().requestToken(state), 'initial')
})

test('local changes, malformed responses and older servers request a full poll without clearing lists', () => {
  const sync = createRosterSync()
  for (const change of [{ friends: [] }, { incomingRequests: [] }, { outgoingRequests: [] }, { pendingRequestsCount: 0 }]) {
    const state = sync.apply({ ...full, roster }, {}, 'initial')
    const edited = { ...state, ...change }
    assert.equal(sync.apply(compact, edited, roster), null)
    assert.equal(sync.requestToken(edited), 'initial')
  }
  const legacy = sync.apply(full, {}, 'initial')
  assert.equal(sync.requestToken(legacy), 'initial')
  assert.equal(legacy.outgoingRequests.length, 1)
  assert.equal(sync.apply({ friends: [] }, legacy, 'initial'), null)
  const state = sync.apply({ ...full, roster }, {}, 'initial')
  assert.equal(sync.apply({ ...compact, roster: 'incorrect' }, state, roster), null)
  assert.equal(sync.requestToken(state), 'initial')
})

test('slow links and recent timeouts extend the deadline while normal links keep their defaults', (t) => {
  assert.equal(chatTimeoutMs('poll', {}), 8000)
  assert.equal(chatTimeoutMs('send', { effectiveType: '4g' }), 20000)
  for (const hints of [{ effectiveType: 'slow-2g' }, { effectiveType: '2g' }, { saveData: true }, { rtt: 900 }, { downlink: 0.12 }]) {
    assert.equal(chatTimeoutMs('poll', hints), 18000)
    assert.equal(chatTimeoutMs('read', hints), 40000)
    assert.equal(chatTimeoutMs('send', hints), 40000)
  }
  let now = Date.now()
  t.mock.method(Date, 'now', () => now)
  noteChatTimeout()
  assert.equal(chatTimeoutMs('poll', null), 18000)
  now += 60001
  assert.equal(chatTimeoutMs('poll', null), 8000)
})

test('offline retry wait is bounded and cleans up the online listener', async (t) => {
  const target = new EventTarget()
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { onLine: false } })
  globalThis.window = target
  t.after(() => {
    delete globalThis.window
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  const remove = t.mock.method(target, 'removeEventListener')
  await waitForChatReconnect(5)
  assert.equal(remove.mock.callCount(), 1)
  const pending = waitForChatReconnect()
  target.dispatchEvent(new Event('online'))
  await pending
  assert.equal(remove.mock.callCount(), 2)
})

test('cache keeps the identical last 50 safe ciphertext rows without scanning old history', () => {
  const rows = Array.from({ length: 5000 }, (_, id) => ({
    id, message: 'private', raw_message: id % 4 ? 'enc:v2:payload' : null, deleted: id % 7 === 0,
  }))
  const expected = rows.map(sanitizeCachedMessage).filter(Boolean).slice(-50)
  let reads = 0
  const tracked = new Proxy(rows, { get(target, key) {
    if (/^\d+$/.test(key)) reads++
    return target[key]
  } })
  const recent = recentCachedMessages(tracked)
  assert.deepEqual(recent, expected)
  assert.ok(reads < 100)
  assert.equal(JSON.stringify(recent).includes('private'), false)
})

test('decryption batches preserve ordering, limit concurrent work and stop on a room switch', async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { deviceMemory: 2 } })
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  const rows = Array.from({ length: 35 }, (_, i) => i)
  let running = 0
  let peak = 0
  const output = await mapChatBatches(rows, async (row) => {
    peak = Math.max(peak, ++running)
    await Promise.resolve()
    running--
    return row
  }, () => true)
  assert.deepEqual(output, rows)
  assert.equal(peak, 6)
  let processed = 0
  const cancelled = await mapChatBatches(rows, () => ++processed, () => processed < 6)
  assert.equal(cancelled, null)
  assert.equal(processed, 6)
})
