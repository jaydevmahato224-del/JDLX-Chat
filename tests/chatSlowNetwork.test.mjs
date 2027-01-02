import test from 'node:test'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { buildEncryptedMediaEnvelope } from '../src/utils/encryptedMedia.js'
import { classifyRetryStrategy } from '../src/utils/uploadHelpers.js'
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
  window.dispatchEvent = events.dispatchEvent.bind(events)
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
  const { useChatStore: store, supabase, setChatLocked, unlockChatInSession } = await loadVirtualJsxModule(`
    export { useChatStore } from './src/store/useChatStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
    export { setChatLocked, unlockChatInSession } from './src/utils/chatLock.js'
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
  return { store, conv, events, setChatLocked, unlockChatInSession, supabase }
}

function success(data) {
  return Response.json({ success: true, data })
}

test('typing stops in order on a slow connection and a quick reply in another room cannot cancel it', async t => {
  const { store, conv, setChatLocked } = await setup(t)
  const chat = store.getState()
  const sent = []
  const first = Promise.withResolvers()
  globalThis.fetch = async (url, init) => {
    if (!url.endsWith('/typing')) return success([])
    sent.push([init.method, url.endsWith('/rooms/12/typing')])
    if (sent.length === 1) await first.promise
    return success(null)
  }
  chat.sendTyping(conv.id)
  chat.sendTyping(conv.id)
  chat.stopTyping(13)
  assert.ok(store.getState()._selfTypingStopTimer)
  chat.stopTyping(conv.id)
  assert.equal(store.getState()._selfTypingStopTimer, null)
  await delay(10)
  assert.deepEqual(sent, [['POST', true]])
  first.resolve()
  await delay(15)
  assert.deepEqual(sent, [['POST', true], ['DELETE', true]])
  chat.sendTyping(13)
  setChatLocked(7, conv.id, true)
  chat.sendTyping(conv.id)
  store.setState({ ghostSettings: { hide_typing_indicator: true } })
  setChatLocked(7, conv.id, false)
  chat.sendTyping(conv.id)
  await delay(10)
  assert.equal(sent.length, 2)
})

test('a delayed poll and an old room socket cannot overwrite current typing, including group senders', async t => {
  const { store, conv, supabase } = await setup(t)
  const channels = []
  const polls = []
  supabase.channel = () => {
    const channel = {
      on(type, { event }, callback) {
        if (type === 'broadcast') this[event] = payload => callback({ payload })
        return this
      },
      subscribe() { return this }, unsubscribe() {}, send: async () => {},
    }
    channels.push(channel)
    return channel
  }
  globalThis.fetch = async url => {
    if (url.endsWith('/realtime-token')) return success({ token: 'test', topics: ['chat_room_12', 'chat_room_13'] })
    if (!url.includes('/events?')) return success([])
    const poll = Promise.withResolvers()
    polls.push(poll)
    return poll.promise
  }
  const start = async (id, n) => {
    store.setState({ activeRoomId: id, activeConversation: { ...conv, id, room_type: 'group', member_ids: [7, 8, 9] } })
    store.getState().startRealtime()
    for (let i = 0; i < 40 && (!polls[n] || !channels[n]); i++) await delay(10)
    assert.ok(channels[n])
    return (user_id, is_typing) => channels[n].typing({ room_id: id, user_id, is_typing })
  }
  const old = await start(12, 0)
  old(8, true)
  old(9, true)
  old(8, false)
  assert.equal(store.getState().peerTypingUser?.id, 9)
  polls[0].resolve(success({ messages: [], peer_typing: false }))
  await delay(20)
  assert.equal(store.getState().peerTypingUser?.id, 9)
  const current = await start(13, 1)
  old(8, true)
  current(7, true)
  current(99, true)
  assert.equal(store.getState().peerTyping, false)
  current(8, true)
  current(8, false)
  polls[1].resolve(success({ messages: [], peer_typing: true, peer_typing_user_id: 8 }))
  await delay(20)
  assert.equal(store.getState().peerTyping, false)
  store.getState().stopRealtime()
  current(8, true)
  assert.equal(store.getState().peerTyping, false)
})

test('inbox errors are safe to render and a stale request cannot overwrite a new session', async t => {
  const { store, conv } = await setup(t)
  const refresh = store.getInitialState().fetchConversations
  globalThis.fetch = async () => Response.json({ success: false, error: { type: 'unavailable' } }, { status: 503 })
  await refresh()
  assert.equal(store.getState().conversationsError, 'Could not load your chats')
  assert.deepEqual(store.getState().conversations, [conv])
  const stale = Promise.withResolvers()
  globalThis.fetch = async () => stale.promise
  const pending = refresh()
  store.setState({ chatToken: 'replacement', conversationsError: null, conversationsLoading: false })
  stale.resolve(Response.json({ success: false, message: 'Old error' }, { status: 503 }))
  await pending
  assert.equal(store.getState().conversationsError, null)
})

test('a privacy tap keeps the desktop inbox unselected through a pending refresh until a manual selection', async t => {
  const { store, conv } = await setup(t)
  window.matchMedia = () => ({ matches: true })
  const incoming = { id: 13, room_type: 'direct', unread_count: 2 }
  const loaded = []
  store.setState({
    fetchConversations: store.getInitialState().fetchConversations,
    fetchRoomMessages: async id => { loaded.push(id) },
    fetchRoomCalls: async () => [],
    startRealtime() {},
    messages: [{ id: 1, room_id: conv.id }],
  })
  let finish
  const response = new Promise(resolve => { finish = resolve })
  globalThis.fetch = async () => response
  const refresh = store.getState().fetchConversations()
  await store.getState().selectConversation(null, { notificationHome: true })
  finish(success([incoming, conv]))
  await refresh
  assert.equal(store.getState().activeRoomId, null)
  assert.equal(store.getState().activeConversation, null)
  assert.deepEqual(store.getState().messages, [])
  assert.deepEqual(loaded, [])
  assert.equal(store.getState().conversations[0].unread_count, 2)
  await store.getState().selectConversation(incoming)
  assert.equal(store.getState().notificationHomeOnly, false)
  assert.deepEqual(loaded, [incoming.id])
})

test('friend request results follow the server when both people tap Add or another device responds', async t => {
  const { store } = await setup(t)
  let refreshes = 0
  let inboxRefreshes = 0
  store.setState({
    contactSuggestions: [{ id: 8, friend_status: 'none' }],
    fetchFriendsAndRequests: async () => { refreshes++ },
    fetchConversations: async () => { inboxRefreshes++ },
    fetchContactSuggestions: async () => {},
  })
  globalThis.fetch = async () => success({ status: 'pending' })
  assert.equal((await store.getState().sendFriendRequest(8)).friendStatus, 'pending_sent')
  globalThis.fetch = async () => success({ status: 'friends' })
  assert.equal((await store.getState().sendFriendRequest(8)).friendStatus, 'friends')
  assert.equal(store.getState().contactSuggestions[0].friend_status, 'friends')
  assert.equal(inboxRefreshes, 1)
  globalThis.fetch = async () => Response.json({ success: false, message: 'Already answered' }, { status: 409 })
  assert.equal((await store.getState().respondFriendRequest(4, 'decline')).success, false)
  assert.equal(refreshes, 3)
  assert.equal(inboxRefreshes, 2)
})

async function setupUpload(t) {
  const fixture = await setup(t)
  const { store, conv } = fixture
  const other = { ...conv, id: 13 }
  const { startRealtime } = store.getState()
  store.setState({
    conversations: [conv, other], startRealtime() {}, fetchRoomCalls: async () => [],
  })
  const chat = store.getState()
  const file = new File(['fixture'], 'photo.jpg', { type: 'image/jpeg' })
  const photo = {
    id: -101, room_id: conv.id, user_id: 7, sender_type: 'user', message_type: 'image',
    message: 'private caption', _kind: 'image', _rawFile: file, _clientId: 'photo-101',
    media_url: 'blob:local-preview', _previewUrl: 'blob:local-preview',
    _pending: true, _uploading: true, _uploadProgress: 0,
  }
  const open = async room => {
    await chat.selectConversation(room)
    await chat.fetchRoomMessages(room.id, { joinExisting: true })
    return store.getState().messages
  }
  return { ...fixture, chat, other, photo, open, startRealtime }
}

test('opening another room drops old errors, and an edit cannot target a previous room', async t => {
  const { store, chat, conv, other } = await setupUpload(t)
  const previous = { id: 30, user_id: 7, room_id: conv.id, message_type: 'text' }
  store.setState({ messages: [previous], messagesError: 'Old failure', fetchRoomMessages: async () => [] })
  await chat.selectConversation(other)
  assert.equal(store.getState().messagesError, null)
  let patches = 0
  globalThis.fetch = async (_, init) => {
    if (init?.method === 'PATCH') patches++
    return success([])
  }
  assert.equal(await chat.editMessage(previous.id, 'test'), false)
  store.setState({ messages: [previous] })
  assert.equal(await chat.editMessage(previous.id, 'test'), false)
  assert.equal(patches, 0)
  store.setState({ messagesError: 'Old failure', messagesLoading: true, messagesHasMore: true })
  await chat.selectConversation({ id: 'jdlx-team', room_type: 'team_updates' })
  assert.equal(store.getState().messagesError, null)
  assert.equal(store.getState().messagesLoading, false)
  assert.equal(store.getState().messagesHasMore, false)
})

test('identical replies to different messages stay distinct, but a double submit sends only once', async t => {
  const { chat, store, conv } = await setupUpload(t)
  const sent = []
  const gate = Promise.withResolvers()
  globalThis.fetch = async (url, init) => {
    if (!url.endsWith('/messages') || init.method !== 'POST') return success([])
    const body = JSON.parse(init.body)
    sent.push(body)
    await gate.promise
    return success([{ ...body, id: body.reply_to_id + 10, room_id: conv.id, user_id: 7 }])
  }
  const first = chat.sendRoomMessage(conv.id, 'yes', null, 'text', 101)
  const second = chat.sendRoomMessage(conv.id, 'yes', null, 'text', 102)
  const duplicate = await chat.sendRoomMessage(conv.id, 'yes', null, 'text', '101')
  const pending = store.getState().messages.map(m => m.reply_to_id)
  gate.resolve()
  await Promise.all([first, second])
  assert.equal(duplicate.deduped, true)
  assert.deepEqual(pending, [101, 102])
  assert.deepEqual(sent.map(m => m.reply_to_id).sort(), [101, 102])
  assert.equal(new Set(sent.map(m => m.client_message_id)).size, 2)
  assert.deepEqual(store.getState().pendingSendByRoom, {})
})

test('a failed text survives a room switch and retries only for the original reply target', async t => {
  const { chat, store, conv, other, open } = await setupUpload(t)
  const sent = []
  const gate = Promise.withResolvers()
  const started = Promise.withResolvers()
  globalThis.fetch = async (url, init) => {
    if (!url.endsWith('/messages') || init.method !== 'POST') return success([])
    const body = JSON.parse(init.body)
    sent.push(body)
    if (sent.length === 1) {
      started.resolve()
      await gate.promise
      return Response.json({ success: false, message: 'Denied' }, { status: 403 })
    }
    return success([{ ...body, id: 150 + sent.length, room_id: conv.id, user_id: 7 }])
  }
  const first = chat.sendRoomMessage(conv.id, 'same reply', null, 'text', 101)
  await started.promise
  await open(other)
  gate.resolve()
  assert.equal((await first).success, false)
  assert.deepEqual(store.getState().messages, [])
  assert.equal(Object.values(store.getState().pendingSendByRoom[conv.id])[0].kind, 'failed')
  const [failed] = await open(conv)
  assert.equal(failed._failed, true)
  assert.equal(failed.reply_to_id, 101)
  assert.doesNotMatch(JSON.stringify([...localStorage._map]), /same reply/)
  await chat.sendRoomMessage(conv.id, failed.message, null, 'text', 102)
  assert.notEqual(sent[0].client_message_id, sent[1].client_message_id)
  assert.equal(store.getState().messages.some(m => m.id === failed.id && m._failed), true)
  await chat.sendRoomMessage(conv.id, failed.message, null, 'text', failed.reply_to_id)
  assert.equal(sent[0].client_message_id, sent[2].client_message_id)
  assert.deepEqual(store.getState().pendingSendByRoom, {})
})

test('an upload survives reselecting the room, background progress, failure and manual cancellation', async t => {
  const { store, chat, conv, other, photo, open } = await setupUpload(t)
  chat.addOptimisticMediaMessage(photo)
  chat.updateMessageUploadState(photo.id, { _uploadProgress: 69 })
  assert.equal((await open(conv))[0]?._uploadProgress, 69)
  const unrelated = await open(other)
  chat.updateMessageUploadState(photo.id, { _uploadProgress: 87 })
  assert.equal(store.getState().messages, unrelated)
  const [restored] = await open(conv)
  assert.equal(restored._uploadProgress, 87)
  assert.equal(restored._previewUrl, photo._previewUrl)
  assert.equal(restored._rawFile, photo._rawFile)
  await open(other)
  chat.updateMessageUploadState(photo.id, { _uploading: false, _pending: false, _uploadFailed: true })
  assert.equal((await open(conv))[0]._uploadFailed, true)
  assert.doesNotMatch(JSON.stringify([...localStorage._map]), /private caption|local-preview|photo-101/)
  chat.removeOptimisticMessage(photo.id)
  chat.updateMessageUploadState(photo.id, { _uploadProgress: 98 })
  assert.deepEqual(await open(conv), [])
})

test('background album completion preserves order, isolates rooms and reconciles each attachment once', async t => {
  const { store, chat, conv, other, photo, open } = await setupUpload(t)
  const second = { ...photo, id: -102, _clientId: 'photo-102', _previewUrl: 'blob:second', media_url: 'blob:second' }
  chat.addOptimisticMediaMessage(photo)
  chat.addOptimisticMediaMessage(second)
  await open(other)
  assert.deepEqual((await open(conv)).map(m => m.id), [-101, -102])
  await open(other)
  const sent = []
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/rooms/12/messages') && init.method === 'POST') {
      const row = { ...JSON.parse(init.body), id: 101, room_id: 12, user_id: 7 }
      sent.push(row)
      return success([row])
    }
    return success(url.includes('/rooms/12/messages?') ? sent : [])
  }
  const mediaUrl = '/static/uploads/one.jpg'
  chat.updateMessageUploadState(photo.id, { media_url: mediaUrl, _uploading: false })
  const res = await chat.sendRoomMessage(conv.id, photo.message, mediaUrl, 'image', null, photo.id)
  assert.equal(res.success, true)
  assert.equal(sent[0].client_message_id, photo._clientId)
  assert.deepEqual(store.getState().messages, [])
  assert.deepEqual((await open(conv)).map(m => m.id), [101, -102])
  assert.equal(sent.length, 1)
})

test('retry after a background send failure reuses the uploaded file, encrypted caption and view-once setting', async t => {
  const { store, chat, conv, other, photo, open } = await setupUpload(t)
  const keyB64 = Buffer.alloc(32, 1).toString('base64')
  const envelope = buildEncryptedMediaEnvelope({ keyB64, mime: 'image/jpeg', caption: photo.message })
  const url = '/static/uploads/test.enc'
  const attempts = []
  chat.addOptimisticMediaMessage({ ...photo, view_once: 1, _viewOnce: true })
  await open(other)
  globalThis.fetch = async (path, init) => {
    if (!path.endsWith('/rooms/12/messages') || init.method !== 'POST') return success([])
    const row = { ...JSON.parse(init.body), id: 123, room_id: conv.id, user_id: photo.user_id }
    attempts.push(row)
    if (attempts.length === 1) return Response.json({ success: false }, { status: 403 })
    return success([row])
  }
  chat.updateMessageUploadState(photo.id, { media_url: url, _uploading: false })
  await chat.sendRoomMessage(conv.id, photo.message, url, 'image', null, photo.id, null, false, false, 7, {
    encryptedMediaEnvelope: envelope, viewOnce: true,
  })
  assert.deepEqual(store.getState().messages, [])
  const [failed] = await open(conv)
  assert.equal(failed._failed, true)
  assert.equal(classifyRetryStrategy(failed), 'message')
  assert.equal(failed._encryptedMediaEnvelope, envelope)
  assert.equal(failed.view_once, 1)
  await chat.sendRoomMessage(conv.id, failed.message, failed.media_url, 'image', null, failed.id, failed._clientId)
  assert.equal(attempts.length, 2)
  for (const sent of attempts) {
    assert.equal(sent.client_message_id, photo._clientId)
    assert.equal(sent.media_url, url)
    assert.equal(sent.view_once, 1)
    assert.match(sent.message, /^enc:v2:/)
  }
  const { messages } = store.getState()
  assert.deepEqual(messages.map(m => m.id), [123])
  assert.equal(messages[0].message, photo.message)
  assert.equal(messages[0]._encMedia.keyB64, keyB64)
  const cache = JSON.stringify([...localStorage._map])
  assert.ok(!cache.includes(keyB64) && !cache.includes(photo.message))
})

test('room history with a renewed file signature confirms a pending upload only once', async t => {
  const { store, chat, conv, other, photo, open } = await setupUpload(t)
  chat.addOptimisticMediaMessage(photo)
  await open(other)
  chat.updateMessageUploadState(photo.id, {
    _uploading: false, _pending: false, _failed: true, media_url: '/static/uploads/photo.enc?m=old',
  })
  const row = {
    id: 124, room_id: conv.id, user_id: photo.user_id, sender_type: 'user',
    message_type: 'image', media_url: '/static/uploads/photo.enc?m=new',
  }
  globalThis.fetch = async url => success(url.includes('/rooms/12/messages?') ? [row] : [])
  assert.deepEqual((await open(conv)).map(m => m.id), [124])
  assert.deepEqual(store.getState().pendingSendByRoom, {})
  await open(other)
  assert.deepEqual((await open(conv)).map(m => m.id), [124])
})

test('a live confirmation after reopening removes the matching attachment before the POST returns', async t => {
  const { store, chat, conv, other, photo, open, startRealtime } = await setupUpload(t)
  chat.addOptimisticMediaMessage(photo)
  await open(other)
  chat.updateMessageUploadState(photo.id, { media_url: '/static/uploads/test.enc', _uploading: false })
  await open(conv)
  const row = {
    id: 125, room_id: conv.id, user_id: photo.user_id, sender_type: 'user',
    message_type: 'image', client_message_id: photo._clientId, media_url: '/static/uploads/test.enc',
  }
  globalThis.fetch = async url => success(url.includes('/events?') ? { messages: [row] } : [])
  startRealtime()
  for (let i = 0; i < 50 && !store.getState().messages.some(m => m.id === row.id); i++) await delay(10)
  chat.stopRealtime()
  assert.deepEqual(store.getState().messages.map(m => m.id), [125])
  await open(other)
  assert.ok((await open(conv)).every(m => m.id > 0))
})

test('clearing one chat discards only its own pending uploads', async t => {
  const { chat, conv, other, photo, open } = await setupUpload(t)
  chat.addOptimisticMediaMessage(photo)
  await open(other)
  chat.addOptimisticMediaMessage({ ...photo, room_id: other.id, id: -102, _clientId: 'photo-102' })
  assert.equal(await chat.clearChatHistory(conv.id), true)
  assert.deepEqual(await open(conv), [])
  assert.deepEqual((await open(other)).map(m => m.id), [-102])
})

test('a delayed send acknowledgement cannot restore a photo that was already cleared', async t => {
  const { chat, store, conv, other, photo, open } = await setupUpload(t)
  const posted = Promise.withResolvers()
  const response = Promise.withResolvers()
  globalThis.fetch = async (url, init) => {
    if (url.endsWith('/rooms/12/messages') && init.method === 'POST') {
      posted.resolve(JSON.parse(init.body))
      return response.promise
    }
    if (url.endsWith('/rooms/12/clear')) return success({ cleared_upto_id: 126 })
    return success([])
  }
  chat.addOptimisticMediaMessage(photo)
  const sent = chat.sendRoomMessage(conv.id, photo.message, '/static/uploads/test.jpg', 'image', null, photo.id)
  const body = await posted.promise
  await open(other)
  assert.equal(await chat.clearChatHistory(conv.id), true)
  response.resolve(success([{ ...body, room_id: conv.id, user_id: 7, id: 126 }]))
  assert.equal((await sent).success, true)
  assert.deepEqual(store.getState().messages, [])
  assert.equal(localStorage.getItem('jdlx_chat_cache_msgs_7_12'), null)
  assert.deepEqual(await open(conv), [])
})

test('locked chats hide uploads until unlock and a different account cannot recover them', async t => {
  const { chat, store, conv, photo, open, setChatLocked, unlockChatInSession } = await setupUpload(t)
  chat.addOptimisticMediaMessage(photo)
  setChatLocked(7, conv.id, true)
  assert.deepEqual(await open(conv), [])
  chat.updateMessageUploadState(photo.id, { _uploadProgress: 91 })
  assert.deepEqual(store.getState().messages, [])
  unlockChatInSession(conv.id)
  assert.equal((await open(conv))[0]?._uploadProgress, 91)
  store.setState({ initRealtimeAuth: async () => {} })
  chat.setChatAuth('another-session', { id: 8 })
  assert.deepEqual(store.getState().pendingSendByRoom, {})
  assert.deepEqual(await open(conv), [])
  chat.setChatAuth('fresh-session', { id: 7 })
  assert.deepEqual(await open(conv), [])
})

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

test('only completed empty searches may offer an invite, and old sessions cannot populate discovery', async t => {
  const { store } = await setup(t)
  const { searchUsers, fetchInviteInfo } = store.getState()
  globalThis.fetch = async () => success([])
  assert.deepEqual(await searchUsers('nobody'), [])
  globalThis.fetch = async () => Response.json({ success: false }, { status: 429 })
  assert.equal(await searchUsers('9876500123'), null)
  globalThis.fetch = async () => success(null)
  assert.equal(await searchUsers('nobody'), null)
  globalThis.fetch = async () => success([{ id: '7' }, { id: 3, role: 'team_system' }, { id: 4 }])
  assert.deepEqual(await searchUsers('query'), [{ id: 4 }])

  const late = Promise.withResolvers()
  globalThis.fetch = async url => {
    await late.promise
    return success(url.includes('invite-info') ? { username: 'old_user' } : [{ id: 4 }])
  }
  const search = searchUsers('old')
  const invite = fetchInviteInfo()
  store.setState({ chatUser: { id: 10 } })
  late.resolve()
  assert.equal(await search, null)
  assert.equal(await invite, null)
  assert.equal(store.getState().inviteInfo, null)
})

test('an answered request stays gone after a delayed refresh and a failed list reload preserves friends', async t => {
  const { store } = await setup(t)
  const chat = store.getState()
  const late = Promise.withResolvers()
  const incoming = { request_id: 4, user_id: 9 }
  const roster = { friends: [{ friend_id: 8 }], incoming_requests: [], outgoing_requests: [] }
  store.setState({
    incomingRequests: [incoming], pendingRequestsCount: 1,
    contactSuggestions: [{ id: 9, friend_request_id: '4', friend_status: 'pending_received' }],
    fetchContactSuggestions: async () => {},
  })
  let calls = 0
  globalThis.fetch = async url => {
    if (url.endsWith('/friends/respond')) return success({ status: 'declined' })
    if (calls++ === 0) {
      await late.promise
      return success({ ...roster, incoming_requests: [incoming] })
    }
    return success(roster)
  }
  const old = chat.fetchFriendsAndRequests()
  assert.equal((await chat.respondFriendRequest('4', 'decline')).success, true)
  assert.equal(store.getState().pendingRequestsCount, 0)
  assert.equal(store.getState().contactSuggestions[0].friend_status, 'none')
  late.resolve()
  await old
  await delay(10)
  assert.deepEqual(store.getState().incomingRequests, [])
  assert.deepEqual(store.getState().friends, roster.friends)
  globalThis.fetch = async () => success({ friends: [] })
  await chat.fetchFriendsAndRequests()
  assert.equal(store.getState().friendsLoadState, 'error')
  assert.deepEqual(store.getState().friends, roster.friends)
})

test('a slow direct-chat lookup cannot navigate after the Add Friend dialog is dismissed', async t => {
  const { store, conv } = await setup(t)
  const late = Promise.withResolvers()
  globalThis.fetch = async () => {
    await late.promise
    return success({ conversation: { id: 52, room_type: 'direct', contact_id: 30 } })
  }
  let open = true
  const result = store.getState().openDirectChat(30, { isCurrent: () => open })
  open = false
  late.resolve()
  assert.equal((await result).cancelled, true)
  assert.equal(store.getState().activeRoomId, conv.id)
  assert.equal(store.getState()._openingDirectChatId, null)
})
