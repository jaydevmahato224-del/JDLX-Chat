import assert from 'node:assert/strict'
import test from 'node:test'
import { installDomShims, loadVirtualJsxModule } from './helpers/renderReact.mjs'
import { parseNotificationTap } from '../src/utils/notificationNavigation.js'

const incoming = { roomId: 7, callId: 9, state: 'ringing', callerId: 2, calleeId: 1, callType: 'voice' }
const response = data => Response.json({ success: true, data })

// The Capacitor registry is process-wide. Import the bridge once and reset
// the two Zustand stores between scenarios, including mocked actions.
let callModules

async function fixture(t) {
  installDomShims(t)
  const create = document.createElement
  document.createElement = (...args) => Object.assign(create(...args), { play: async () => {}, pause() {} })
  const previousMedia = Object.getOwnPropertyDescriptor(navigator, 'mediaDevices')
  t.after(() => {
    if (previousMedia) Object.defineProperty(navigator, 'mediaDevices', previousMedia)
    else delete navigator.mediaDevices
  })
  callModules ??= await loadVirtualJsxModule(`
    export { useChatStore as store, CALL_RING_TIMEOUT_MS as timeout } from './src/store/useChatStore'
    export { useGroupCallStore as group } from './src/store/useGroupCallStore'
    export { supabase } from './src/utils/supabaseClient'
  `, 'call-lifecycle')
  const { store, group, supabase, timeout } = callModules
  store.setState(store.getInitialState(), true)
  group.setState(group.getInitialState(), true)
  t.after(() => {
    store.getState().stopCallWatcher()
    store.getState().cleanupCallResources()
    supabase?.auth?.stopAutoRefresh?.()
  })
  const audio = { kind: 'audio', readyState: 'live', enabled: true, stop() { this.stopped = true; this.readyState = 'ended' } }
  const video = { kind: 'video', enabled: true, stop() { this.stopped = true } }
  const stream = { getTracks: () => [audio, video], getAudioTracks: () => [audio], getVideoTracks: () => [video] }
  const pc = {
    createOffer: async () => ({ type: 'offer', sdp: 'v=0\r\n' }),
    setLocalDescription: async () => {}, addTrack() {}, close() {}, getSenders: () => [],
  }
  const requests = []
  const pending = {}
  const fetch = t.mock.method(globalThis, 'fetch', async url => {
    const path = url.split('/').at(-1)
    requests.push(path)
    if (pending[path]) return pending[path].promise
    return response(path === 'offer' ? { call_id: 8 } : {})
  })
  const capture = t.mock.fn(async () => stream)
  Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia: capture } })
  store.setState({
    chatUser: { id: 1 }, chatToken: 'fixture', activeRoomId: null,
    createCallPeerConnection: () => pc, fetchCallIceServers: async () => [], pollCallState: () => {},
  })
  return { store, group, pc, fetch, capture, audio, video, stream, pending, requests, timeout }
}

test('missing or unknown native call actions can only ring', () => {
  for (const suffix of ['', '?action=open', '?action=unexpected']) {
    assert.deepEqual(parseNotificationTap('jdlxchat://call/9' + suffix, 'https://localhost', 'native'),
      { callId: '9', action: 'ring' })
  }
})

test('incoming call wins when the outgoing busy check finishes late', async t => {
  const { store, pending, capture } = await fixture(t)
  pending.busy = Promise.withResolvers()
  const start = store.getState().initiateCall(8)
  store.setState({ activeCall: incoming })
  pending.busy.resolve(response({ busy: false }))
  assert.equal((await start).success, false)
  assert.equal(store.getState().activeCall, incoming)
  assert.equal(capture.mock.callCount(), 0)
})

test('logout or a group call during preflight prevents stale capture', async t => {
  const { store, group, pending, capture } = await fixture(t)
  pending.busy = Promise.withResolvers()
  const start = store.getState().initiateCall(8)
  store.setState({ chatUser: { id: 3 } })
  pending.busy.resolve(response({ busy: false }))
  assert.equal((await start).success, false)
  group.setState({ starting: true })
  delete pending.busy
  assert.equal((await store.getState().initiateCall(8)).success, false)
  assert.equal(capture.mock.callCount(), 0)
})

test('delayed native answer cannot replace a new active call', async t => {
  const { store, pending, capture } = await fixture(t)
  pending.incoming = Promise.withResolvers()
  const answer = store.getState().handleCallDeepLink(9, 'answer')
  const live = { ...incoming, callId: 10, state: 'active' }
  store.setState({ activeCall: live })
  pending.incoming.resolve(response({ state: 'ringing', call_id: 9, room_id: 7, caller_id: 2 }))
  await answer
  assert.equal(store.getState().activeCall, live)
  assert.equal(capture.mock.callCount(), 0)
})

test('hang-up releases capture during ICE lookup and a late response cannot revive the call', async t => {
  const { store, capture, audio, video, requests } = await fixture(t)
  const ice = Promise.withResolvers()
  store.setState({ fetchCallIceServers: () => ice.promise, activeCall: incoming })
  const result = store.getState().answerCall()
  assert.equal((await store.getState().answerCall()).success, false)
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(capture.mock.callCount(), 1)
  await store.getState().endCall()
  assert.ok(audio.stopped && video.stopped)
  ice.resolve([])
  assert.equal((await result).success, false)
  assert.equal(store.getState().activeCall, null)
  assert.ok(!requests.includes('answer'))
})

test('outgoing permission wait keeps mute, camera-off and minimized choices until hang-up', async t => {
  const { store, capture, audio, video, stream, requests } = await fixture(t)
  const permission = Promise.withResolvers()
  const started = Promise.withResolvers()
  capture.mock.mockImplementation(() => { started.resolve(); return permission.promise })
  const outgoing = store.getState().initiateCall(7, 'video')
  await started.promise
  const duplicate = await store.getState().initiateCall(7, 'video')
  assert.equal(duplicate.success, true)
  store.getState().toggleMute()
  store.getState().toggleVideoCamera()
  store.getState().minimizeCall()
  permission.resolve(stream)
  assert.equal((await outgoing).success, true)
  assert.equal(audio.enabled, false)
  assert.equal(video.enabled, false)
  assert.equal(store.getState().callIsMinimized, true)
  assert.equal(requests.filter(p => p === 'offer').length, 1)
  await store.getState().endCall()
  assert.ok(audio.stopped && video.stopped)
})

test('ring deadline is independent of polling and ignores answered calls', async t => {
  const { store, timeout, requests } = await fixture(t)
  const schedule = globalThis.setTimeout
  const deadlines = []
  t.mock.method(globalThis, 'setTimeout', (fn, delay, ...args) => {
    if (delay === timeout) deadlines.push(fn)
    return schedule(fn, delay, ...args)
  })
  assert.ok((await store.getState().initiateCall(7)).success)
  assert.equal(deadlines.length, 1)
  deadlines[0]()
  assert.equal(store.getState().activeCall, null)
  assert.equal(store.getState().callEndedInfo.outcome, 'no_answer')
  assert.ok(requests.includes('end'))
  assert.ok((await store.getState().initiateCall(7)).success)
  deadlines[0]()
  assert.equal(store.getState().activeCall.state, 'ringing')
  store.setState(s => ({ activeCall: { ...s.activeCall, state: 'active' } }))
  deadlines[1]()
  assert.equal(store.getState().activeCall.state, 'active')
})

test('group camera rejects overlapping switches and releases the lens after leaving', async t => {
  const { group, capture, video, stream, pending } = await fixture(t)
  pending.start = Promise.withResolvers()
  pending.start.resolve(response({ group_call_id: 4, room_id: 7, call_type: 'video', participants: [] }))
  const start = await group.getState().startGroupCall({ roomId: 7, callType: 'video', inviteeIds: [2] })
  assert.equal(start.success, true)
  const lens = Promise.withResolvers()
  const attempt = Promise.withResolvers()
  capture.mock.mockImplementation(() => { attempt.resolve(); return lens.promise })
  const first = group.getState().switchCamera()
  await attempt.promise
  assert.equal((await group.getState().switchCamera()).busy, true)
  assert.equal((await group.getState().toggleVideo()).busy, true)
  assert.equal(capture.mock.callCount(), 2)
  await group.getState().leaveGroupCall()
  const replacement = { ...video, stopped: false }
  lens.resolve({ ...stream, getTracks: () => [replacement], getVideoTracks: () => [replacement] })
  assert.equal((await first).success, false)
  assert.equal(group.getState().cameraBusy, false)
  assert.equal(group.getState().localStream, null)
  assert.equal(replacement.stopped, true)
})

test('a denied incoming permission returns to ringing without sending an answer', async t => {
  const { store, capture, requests } = await fixture(t)
  store.setState({ activeCall: incoming })
  capture.mock.mockImplementation(async () => { throw new DOMException('Denied', 'NotAllowedError') })
  const answer = await store.getState().answerCall()
  assert.equal(answer.success, false)
  assert.match(answer.error, /permission denied/i)
  assert.equal(store.getState().activeCall.state, 'ringing')
  assert.equal(store.getState().activeCall._answering, false)
  assert.equal(store.getState().callLocalStream, null)
  assert.equal(capture.mock.callCount(), 1)
  assert.deepEqual(requests, [])
})

test('a stale notification cannot decline the next call or open the microphone', async t => {
  const { store, capture, requests, pending } = await fixture(t)
  pending.incoming = Promise.withResolvers()
  pending.incoming.resolve(response({ state: 'ringing', call_id: 10, room_id: 7, caller_id: 2 }))
  assert.equal((await store.getState().handleCallDeepLink(9, 'decline')).success, false)
  assert.equal((await store.getState().handleCallDeepLink(null, 'answer')).success, false)
  assert.equal(store.getState().activeCall, null)
  assert.equal(capture.mock.callCount(), 0)
  assert.deepEqual(requests, ['incoming'])
})

test('cold-start decline clears ringing UI before the end request finishes', async t => {
  const { store, capture, requests, pending } = await fixture(t)
  pending.incoming = Promise.withResolvers()
  pending.incoming.resolve(response({ state: 'ringing', call_id: 9, room_id: 7, caller_id: 2 }))
  pending.end = Promise.withResolvers()
  const result = await store.getState().handleCallDeepLink(9, 'decline')
  assert.equal(result.success, true)
  assert.equal(store.getState().activeCall, null)
  assert.equal(store.getState().callEndedInfo.outcome, 'declined')
  assert.equal(capture.mock.callCount(), 0)
  assert.deepEqual(requests, ['incoming', 'end'])
  pending.end.resolve(response({}))
})

test('remount during an active call resumes incoming polling after hang-up', async t => {
  const { store, pending } = await fixture(t)
  pending.incoming = Promise.withResolvers()
  const actions = store.getState()
  store.setState({ activeCall: { ...incoming, state: 'active' } })
  const watcher = actions.startCallWatcher()
  assert.ok(store.getState().callWatchAbortController)
  actions.cleanupCallResources()
  pending.incoming.resolve(response({ state: 'ringing', call_id: 11, room_id: 7, caller_id: 2 }))
  actions.wakeIncomingCallWatcher()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getState().activeCall?.callId, 11)
  actions.stopCallWatcher()
  actions.wakeIncomingCallWatcher()
  await watcher
})

test('an outgoing caller cannot answer their own ringing offer', async t => {
  const { store, capture } = await fixture(t)
  store.setState({ activeCall: { ...incoming, callerId: 1, calleeId: 2 } })
  assert.equal((await store.getState().answerCall()).success, false)
  assert.equal(capture.mock.callCount(), 0)
})

test('direct and group notifications with matching numeric ids stay separate', async t => {
  const { store, group, pending, capture, requests } = await fixture(t)
  const url = 'jdlxchat://call/9?action=decline&kind=group'
  const tap = parseNotificationTap(url, 'https://localhost', 'native')
  assert.equal(tap.callKind, 'group')
  const push = parseNotificationTap('/chat?room=7&incoming_call=9&group_call=1', 'https://localhost')
  assert.equal(push.callKind, 'group')
  const decline = t.mock.fn(async () => ({ success: true }))
  group.setState({ declineGroupInvite: decline })
  pending.incoming = Promise.withResolvers()
  pending.incoming.resolve(response({
    state: 'ringing', call_id: 9, room_id: 7, caller_id: 2,
    group_calls: [{ group_call_id: 9, room_id: 8 }],
  }))
  await store.getState().handleCallDeepLink(tap.callId, tap.action, tap.callKind)
  assert.equal(decline.mock.callCount(), 1)
  assert.deepEqual(requests, ['incoming'])
  assert.equal(capture.mock.callCount(), 0)
  assert.equal(store.getState().activeCall, null)
  pending.incoming = Promise.withResolvers()
  pending.incoming.resolve(response({ state: 'idle', group_calls: [{ group_call_id: 9, room_id: 8 }] }))
  await store.getState().handleCallDeepLink('9', 'decline', 'direct')
  assert.equal(decline.mock.callCount(), 1)
  assert.deepEqual(requests, ['incoming', 'incoming'])
})
