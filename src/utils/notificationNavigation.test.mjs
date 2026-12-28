import assert from 'node:assert/strict'
import test from 'node:test'
import { clearAccountPrefKeys } from './accountPrefsStorage.js'
import { writeDefaultHomePref } from '../vibe/vibeNavHelpers.js'
import {
  notificationDataUrl, parseNotificationTap, readNotificationTap,
  resolveNotificationTap, subscribeNotificationTap, writeNotificationTap,
} from './notificationNavigation.js'

const origin = 'https://chat.example'
const store = () => {
  const data = new Map()
  return {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
}

test('Vibe protects the conversation by default. Explicit choices follow the account, independently of the startup page', () => {
  const storage = store()
  const room = parseNotificationTap('/chat?room=42', origin, 'launch')
  assert.equal(readNotificationTap(1, storage), 'direct')
  writeDefaultHomePref(1, 'vibe', storage)
  assert.equal(readNotificationTap(1, storage), 'home')
  assert.deepEqual(resolveNotificationTap(room, 1, storage), { home: '/vibe' })
  assert.equal(readNotificationTap(2, storage), 'direct')
  assert.equal(writeNotificationTap(1, 'direct', storage), true)
  assert.equal(resolveNotificationTap(room, 1, storage).roomId, '42')
  writeNotificationTap(2, 'home', storage)
  assert.deepEqual(resolveNotificationTap(room, 2, storage), { home: '/chat' })
  writeDefaultHomePref(2, 'vibe', storage)
  assert.deepEqual(resolveNotificationTap(room, 2, storage), { home: '/vibe' })
  clearAccountPrefKeys(storage, 1)
  writeDefaultHomePref(1, 'vibe', storage)
  assert.equal(readNotificationTap(1, storage), 'home')
  assert.equal(readNotificationTap(2, storage), 'home')
})

test('private taps suppress chat, reconnect, capsule, reminder and drawer navigation without swallowing call actions', () => {
  const storage = store()
  writeDefaultHomePref(1, 'vibe', storage)
  for (const query of ['room=42', 'room=42&reconnect=1', 'room=42&capsule=3',
    'open=team', 'open=requests', 'open=suggestions', 'open=mood', 'open=notifications']) {
    const target = parseNotificationTap('/chat?' + query, origin, 'launch')
    assert.ok(target)
    assert.deepEqual(resolveNotificationTap(target, 1, storage), { home: '/vibe' })
  }
  const call = parseNotificationTap('/chat?room=42&incoming_call=11', origin)
  assert.deepEqual(resolveNotificationTap(call, 1, storage), { callId: '11', action: 'ring', home: '/vibe' })
  for (const action of ['ring', 'decline', 'answer']) {
    const native = parseNotificationTap('jdlxchat://call/11?action=' + action, origin, 'native')
    const expected = { callId: '11', action }
    if (action === 'ring') expected.home = '/vibe'
    assert.deepEqual(resolveNotificationTap(native, 1, storage), expected)
  }
})

test('Android and web message targets agree even when the payload has only a room ID', () => {
  const room = parseNotificationTap('jdlxchat://room/42', origin, 'native')
  assert.deepEqual(room, { roomId: '42', reconnect: false, capsule: false })
  for (const data of [{ room_id: 42 }, { url: '/chat', room_id: 42 }, { url: origin + '/chat?room=42' }]) {
    assert.deepEqual(parseNotificationTap(notificationDataUrl(data), origin), room)
  }
  for (const kind of ['capsule', 'reconnect']) {
    assert.deepEqual(parseNotificationTap('jdlxchat://' + kind + '/42', origin, 'native'), { ...room, [kind]: true })
  }
  assert.deepEqual(parseNotificationTap(notificationDataUrl({ open: 'requests' }), origin), { open: 'requests' })
  assert.deepEqual(parseNotificationTap(notificationDataUrl({ type: 'incoming_call', call_id: 1, room_id: 6 }), origin),
    { callId: '1', roomId: '6', action: 'ring' })
})

test('ordinary launches, external URLs and unrelated app links do not open rooms', () => {
  for (const url of ['/', '/vibe', '/chat', '/chat/invite?room=5', '/chat?ref=hi', '/login?open=team']) {
    assert.equal(parseNotificationTap(url, origin, 'launch'), null)
  }
  for (const url of ['javascript:void(0)', '//other.test/chat?room=7', 'jdlxchat://call/5?action=answer', 'http://chat.example/chat?room=7']) {
    assert.equal(parseNotificationTap(url, origin), null)
  }
  for (const url of ['jdlxchat://auth/test', 'jdlxchat://room/', 'jdlxchat://room/a%2Fb', 'https://chat.example/chat?room=7']) {
    assert.equal(parseNotificationTap(url, origin, 'native'), null)
  }
})

test('invalid or unavailable preferences fail closed and storage notifications are account scoped', () => {
  const blocked = { getItem() { throw new Error() }, setItem() { throw new Error() } }
  assert.equal(readNotificationTap(1, blocked), 'home')
  assert.equal(writeNotificationTap(1, 'direct', blocked), false)
  assert.equal(writeNotificationTap(null, 'direct', store()), false)
  assert.equal(writeNotificationTap(1, 'bad', store()), false)
  assert.equal(resolveNotificationTap({ roomId: '42' }, null, store()), null)
  const target = new EventTarget()
  let changes = 0
  const stop = subscribeNotificationTap(1, () => changes++, target)
  const update = key => target.dispatchEvent(Object.assign(new Event('storage'), { key }))
  update('jdlx_chat_notification_tap_2')
  assert.equal(changes, 0)
  update('jdlx_chat_notification_tap_1')
  update('jdlx_chat_default_home_1')
  assert.equal(changes, 2)
  stop()
  update('jdlx_chat_notification_tap_1')
  assert.equal(changes, 2)
})
