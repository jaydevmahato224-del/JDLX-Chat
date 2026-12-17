import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'

async function keypair() {
  const keys = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const spki = await crypto.subtle.exportKey('spki', keys.publicKey)
  return { ...keys, publicKeyB64: Buffer.from(spki).toString('base64') }
}

async function setup(t) {
  installDomShims(t)
  const events = new EventTarget()
  window.addEventListener = events.addEventListener.bind(events)
  window.removeEventListener = events.removeEventListener.bind(events)
  document.addEventListener = document.removeEventListener = () => {}
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { userAgent: 'test', onLine: true, connection: { effectiveType: '2g' } },
  })
  const prevFetch = globalThis.fetch
  globalThis.fetch = async () => Response.json({ success: true, data: [] })
  t.after(() => {
    globalThis.fetch = prevFetch
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  const { useChatStore: store, supabase } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'slow-network-store')
  if (supabase) {
    supabase.channel = () => ({
      on() { return this }, subscribe() { return this }, unsubscribe() {},
      send: async () => {}, track: async () => {}, untrack: async () => {},
    })
    supabase.removeChannel = async () => {}
  }
  t.after(() => {
    store.getState().stopRealtime()
    store.getState().stopSocialRealtime()
    supabase?.auth?.stopAutoRefresh?.()
  })
  const identity = await keypair()
  const conv = { id: 12, room_type: 'direct', contact_public_key: (await keypair()).publicKeyB64 }
  store.setState({
    chatToken: 'test-session', chatUser: { id: 7 }, activeRoomId: conv.id,
    activeConversation: conv, conversations: [conv], identityKeypair: identity,
    identityPublicKey: identity.publicKeyB64, initE2EE: async () => {},
    fetchConversations: async () => {}, fetchUnreadCount: async () => {}, fetchCallIceServers: async () => {},
  })
  return { store, conv, events }
}

function success(data) {
  return Response.json({ success: true, data })
}

test('brief offline drop waits for connectivity and retries a single encrypted bubble with the same key', async (t) => {
  const { store, events } = await setup(t)
  const sends = []
  const retry = Promise.withResolvers()
  globalThis.fetch = async (url, init) => {
    if (!url.endsWith('/messages')) return success([])
    sends.push(init)
    if (sends.length === 1) {
      navigator.onLine = false
      throw new TypeError('Network down')
    }
    await retry.promise
    return success([{ ...JSON.parse(sends[0].body), id: 43, room_id: 12, user_id: 7 }])
  }
  const send = () => store.getState().sendRoomMessage(12, 'test message')
  const pending = send()
  for (let i = 0; i < 100 && !sends.length; i++) await delay(10)
  assert.equal(sends.length, 1)
  assert.equal(store.getState().messages[0]._pending, true)
  navigator.onLine = true
  events.dispatchEvent(new Event('online'))
  for (let i = 0; i < 100 && sends.length < 2; i++) await delay(10)
  assert.equal(sends.length, 2)
  assert.equal((await send()).deduped, true)
  retry.resolve()
  assert.equal((await pending).success, true)
  const [first, second] = sends.map((init) => JSON.parse(init.body))
  assert.equal(sends[0].priority, 'high')
  assert.match(first.message, /^enc:v2:/)
  assert.match(second.message, /^enc:v2:/)
  assert.ok(first.client_message_id)
  assert.equal(first.client_message_id, second.client_message_id)
  assert.deepEqual(store.getState().messages.map((row) => row.message), ['test message'])
  assert.ok(!JSON.stringify([...localStorage._map]).includes('test message'))
})

test('a switch of account while offline cancels the remaining retry', async (t) => {
  const { store, events } = await setup(t)
  let attempts = 0
  globalThis.fetch = async () => {
    attempts++
    navigator.onLine = false
    throw new TypeError('Disconnected')
  }
  const send = store.getState().sendRoomMessage(12, 'send only as original account')
  for (let i = 0; i < 100 && !attempts; i++) await delay(10)
  store.setState({ chatUser: { id: 8 }, messages: [] })
  navigator.onLine = true
  events.dispatchEvent(new Event('online'))
  assert.equal((await send).success, false)
  assert.equal(attempts, 1)
  assert.deepEqual(store.getState().messages, [])
})

test('truncated acknowledgement retries once, permanent rejection keeps manual retry available', async (t) => {
  const { store } = await setup(t)
  const ids = []
  globalThis.fetch = async (_, init) => {
    ids.push(JSON.parse(init.body).client_message_id)
    return ids.length === 1 ? new Response('{') : Response.json({ success: false }, { status: 403 })
  }
  const result = await store.getState().sendRoomMessage(12, 'lost response')
  assert.equal(result.success, false)
  assert.deepEqual(ids, [ids[0], ids[0]])
  assert.equal(store.getState().messages[0]._failed, true)
  await store.getState().sendRoomMessage(12, 'different message')
  assert.equal(ids.length, 3)
})

test('cold room opens share history, advance the poll cursor and keep a trailing refresh for new events', async (t) => {
  const { store, conv } = await setup(t)
  const history = Promise.withResolvers()
  const messages = []
  const events = []
  let calls = 0
  globalThis.fetch = async (url, init) => {
    const parsed = new URL(url, 'https://mock.test')
    if (parsed.pathname.endsWith('/messages')) {
      messages.push(init)
      await history.promise
      return success([{ id: 37, user_id: 7, room_id: conv.id, message: '' }])
    }
    if (parsed.pathname.endsWith('/calls')) {
      calls++
      await history.promise
      return success({ calls: [] })
    }
    if (parsed.pathname.endsWith('/events')) {
      events.push(parsed.searchParams.get('after_message_id'))
      return success({ messages: [] })
    }
    return success([])
  }
  const chat = store.getState()
  await chat.selectConversation(conv)
  const opens = [
    chat.fetchRoomMessages(conv.id, { joinExisting: true, callsRequested: true }),
    chat.fetchRoomCalls(conv.id, { joinExisting: true }),
  ]
  history.resolve()
  await Promise.all(opens)
  await delay(15)
  assert.equal(messages.length, 1)
  assert.equal(messages[0].priority, 'high')
  assert.equal(calls, 1)
  assert.deepEqual(events, ['37'])
  chat.stopRealtime()
  await Promise.all([chat.fetchRoomMessages(conv.id), chat.fetchRoomMessages(conv.id)])
  assert.equal(messages.length, 3)
})

test('an empty delta reuses the existing list while a clear watermark still prunes history', async (t) => {
  const { store, conv } = await setup(t)
  const rows = [36, 37].map((id) => ({ id, room_id: conv.id, user_id: 7, message: '' }))
  store.setState({ messages: rows })
  let watermark = 0
  globalThis.fetch = async () => Response.json({ success: true, data: [] }, {
    headers: { 'X-Chat-Cleared-Upto': String(watermark) },
  })
  await store.getState().fetchRoomMessages(conv.id)
  assert.equal(store.getState().messages, rows)
  watermark = 36
  await store.getState().fetchRoomMessages(conv.id)
  assert.deepEqual(store.getState().messages.map((m) => m.id), [37])
})

test('a delayed page from a previous room cannot overwrite the active conversation', async (t) => {
  const { store, conv } = await setup(t)
  const history = Promise.withResolvers()
  globalThis.fetch = async () => history.promise
  const previous = store.getState().fetchRoomMessages(conv.id)
  const messages = [{ room_id: 13, id: 310, message: '' }]
  store.setState({ activeRoomId: 13, messages })
  history.resolve(success([{ room_id: conv.id, id: 37, message: '' }]))
  await previous
  assert.equal(store.getState().messages, messages)
})

test('an unread revision on a compact social poll refreshes badges without replacing the friend list', async (t) => {
  const { store } = await setup(t)
  const roster = 'fedcba9876543210fedcba98'
  const requests = []
  let firstList
  let unread = 0
  let notifications = 0
  store.setState({
    activeRoomId: null, fetchUnreadCount: async () => { unread++ },
    fetchNotifications: async () => { notifications++ }, fetchMoodState: async () => {},
  })
  globalThis.fetch = async (url) => {
    const parsed = new URL(url, 'https://mock.test')
    if (!parsed.pathname.endsWith('/social/events')) return success([])
    requests.push(parsed.searchParams.get('roster'))
    if (requests.length === 1) return success({
      friends: [{ friend_id: 4 }], incoming_requests: [{ user_id: 5 }], outgoing_requests: [],
      roster, revision: 'first',
    })
    firstList = store.getState().friends
    return success({ roster, roster_unchanged: true, revision: 'second' })
  }
  store.getState().startSocialRealtime()
  for (let i = 0; i < 150 && !unread; i++) await delay(10)
  store.getState().stopSocialRealtime()
  assert.deepEqual(requests, ['initial', roster])
  assert.equal(store.getState().friends, firstList)
  assert.equal(store.getState().pendingRequestsCount, 1)
  assert.equal(unread, 1)
  assert.equal(notifications, 1)
})
