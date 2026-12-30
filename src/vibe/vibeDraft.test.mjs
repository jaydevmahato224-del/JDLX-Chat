import test from 'node:test'
import assert from 'node:assert/strict'
import { bindVibeDraft, clearVibeDraft, readVibeDraft, resolveVibeDraft, subscribeVibeDraft } from './vibeDraft.js'
import { clearVibePlays } from './vibeHistory.js'

const track = { id: 'example_001', title: 'Private title', duration_ms: 180000, stream_url: 'private' }
const next = { ...track, id: 'example_002' }
const prior = { ...track, id: 'example_003' }
const shared = { ...track, id: 'example_004', social: { use: 'listen', subject: 'private' } }

function fixture(t) {
  const data = new Map()
  const win = Object.assign(new EventTarget(), { document: new EventTarget() })
  const storage = {
    getItem: key => data.get(key) ?? null,
    setItem: (key, value) => data.set(key, value),
    removeItem: key => data.delete(key),
  }
  for (const [name, value] of [['window', win], ['localStorage', storage]]) {
    const prev = Object.getOwnPropertyDescriptor(globalThis, name)
    Object.defineProperty(globalThis, name, { configurable: true, value })
    t.after(() => {
      if (prev) Object.defineProperty(globalThis, name, prev)
      else delete globalThis[name]
    })
  }
  const state = {
    currentTrack: track, currentIndex: 1, queue: [prior, track, next, next, shared],
    currentTime: 36, duration: 180, status: 'playing', playSession: {},
  }
  let watch
  const player = {
    subscribe: fn => { watch = fn; return () => { watch = null } },
    getState: () => state,
    hasParkedQueue: () => state.parked,
  }
  const release = bindVibeDraft(1, player, win)
  t.after(release)
  return { data, win, state, release, storage, emit: patch => watch?.(Object.assign(state, patch)) }
}

test('draft persistence is account scoped, throttled and flushed before a tab or app closes', t => {
  const { emit, data, state, win, release } = fixture(t)
  let changes = 0
  const stop = subscribeVibeDraft(1, () => { changes++ })
  emit({})
  const saved = readVibeDraft(1)
  assert.deepEqual(saved, { id: track.id, seconds: 36, ids: [prior.id, track.id, next.id] })
  assert.doesNotMatch([...data.values()].join(''), /private|title|social|stream/i)
  assert.equal(readVibeDraft(2), null)
  assert.equal(readVibeDraft(''), null)
  emit({ currentTime: 37.4 })
  assert.equal(changes, 1)
  win.document.hidden = true
  win.document.dispatchEvent(new Event('visibilitychange'))
  assert.equal(readVibeDraft(1).seconds, 37)
  state.currentTime = 38.8
  win.dispatchEvent(new Event('pagehide'))
  assert.equal(readVibeDraft(1).seconds, 38)
  emit({ currentTime: 39, status: 'paused' })
  assert.equal(readVibeDraft(1).seconds, 39)
  emit({ currentTime: 24, status: 'paused' })
  assert.equal(readVibeDraft(1).seconds, 24)
  stop()
  release()
  state.currentTime = 42
  win.dispatchEvent(new Event('pagehide'))
  assert.equal(readVibeDraft(1).seconds, 24)
})

test('closing during a buffering seek saves progress only for a session that already played', t => {
  const { emit, win } = fixture(t)
  emit({})
  emit({ status: 'buffering', currentTime: 75 })
  win.dispatchEvent(new Event('pagehide'))
  assert.equal(readVibeDraft(1).seconds, 75)
  emit({ playSession: {}, currentTrack: next, status: 'loading', currentTime: 13 })
  win.document.dispatchEvent(new Event('pause'))
  assert.equal(readVibeDraft(1).id, track.id)
  assert.equal(readVibeDraft(1).seconds, 75)
})

test('restores queue order using newly resolved tracks, excludes missing or private entries and finished songs', t => {
  const { emit } = fixture(t)
  emit({})
  const saved = readVibeDraft(1)
  const fresh = { ...track, title: 'New title' }
  assert.deepEqual(resolveVibeDraft(saved, [next, fresh]), { track: fresh, seconds: 36, queue: [fresh, next] })
  assert.equal(resolveVibeDraft(saved, [next]), null)
  assert.equal(resolveVibeDraft(saved, [{ ...track, social: shared.social }]), null)
  assert.equal(resolveVibeDraft(saved, [{ ...track, duration_ms: 37000 }]), null)
  emit({ currentTime: 179 })
  assert.equal(readVibeDraft(1), null)
  emit({ currentTime: 60 })
  emit({ status: 'paused', currentTime: 0, playSession: {} })
  assert.equal(readVibeDraft(1), null)
})

test('social sessions, failed starts and unavailable storage never replace the personal draft', t => {
  const { emit, storage } = fixture(t)
  emit({ status: 'loading' })
  assert.equal(readVibeDraft(1), null)
  emit({ status: 'playing' })
  const draft = readVibeDraft(1)
  emit({ currentTrack: null, parked: true })
  emit({ currentTrack: shared, currentTime: 22, playSession: {} })
  emit({ currentTrack: null, parked: false })
  emit({ currentTrack: next, status: 'error' })
  assert.deepEqual(readVibeDraft(1), draft)
  storage.setItem = storage.getItem = () => { throw Error('storage denied') }
  emit({ currentTrack: track, status: 'playing', currentTime: 44 })
  assert.equal(readVibeDraft(1), null)
})

test('clear history, clear queue, dismissal and malformed drafts are handled safely', t => {
  const { emit, data } = fixture(t)
  emit({})
  const [key] = data.keys()
  clearVibePlays(1, next.id)
  assert.deepEqual(readVibeDraft(1).ids, [prior.id, track.id])
  clearVibePlays(1)
  emit({ currentTime: 44 })
  assert.equal(readVibeDraft(1), null)
  emit({ playSession: {}, currentTime: 25 })
  emit({ currentTrack: null, queue: [], status: 'idle' })
  assert.equal(readVibeDraft(1), null)
  emit({ currentTrack: track, queue: [track], status: 'playing', playSession: {} })
  clearVibeDraft(1)
  assert.equal(readVibeDraft(1), null)
  for (const invalid of ['{', '{}', JSON.stringify({ id: track.id, seconds: -5, ids: [track.id] }),
    JSON.stringify({ id: track.id, seconds: 33, ids: [track.id, '../invalid'] })]) {
    data.set(key, invalid)
    assert.equal(readVibeDraft(1), null)
  }
})

test('long queues retain the current selection and fit one catalogue request', t => {
  const { emit } = fixture(t)
  const queue = Array.from({ length: 180 }, (_, i) => ({ id: 'example_long_' + i }))
  emit({ currentTrack: queue[155], queue, currentIndex: 155 })
  const saved = readVibeDraft(1)
  assert.equal(saved.ids.length, 50)
  assert.equal(saved.ids[25], queue[155].id)
  assert.equal(saved.ids.at(-1), queue[179].id)
})
