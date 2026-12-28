import assert from 'node:assert/strict'
import test from 'node:test'
import {
  clearVibePlays, historyTrackIds, readVibeHistory, recordVibePlay,
  removeVibeSearch, saveVibeSearch, subscribeVibeHistory,
} from '../src/vibe/vibeHistory.js'
import { createMemoryStorage, loadJsxModule, renderComponent } from './helpers/renderReact.mjs'

function installStorage(t) {
  const oldWindow = globalThis.window
  const oldStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const storage = createMemoryStorage()
  globalThis.window = new EventTarget()
  Object.defineProperty(globalThis, 'localStorage', { value: storage, configurable: true })
  t.after(() => {
    globalThis.window = oldWindow
    if (oldStorage) Object.defineProperty(globalThis, 'localStorage', oldStorage)
    else delete globalThis.localStorage
  })
  return storage
}

const track = { id: 'demo_song_a', title: 'Example', stream_url: 'private' }
const play = (id = track.id, social) => ({
  status: 'playing', currentTrack: { ...track, id, social }, playSession: {},
})

test('recent and most played use successful plays once and keep ties in recency order', t => {
  const storage = installStorage(t)
  const state = play()
  for (const status of ['loading', 'buffering', 'paused', 'error']) recordVibePlay(1, { ...state, status })
  recordVibePlay(1, play('demo_song_c', { use: 'status', subject: 'private' }))
  assert.equal(storage.length, 0)
  recordVibePlay(1, state)
  recordVibePlay(1, { ...state, currentTime: 42 })
  recordVibePlay(1, play())
  recordVibePlay(1, play('demo_song_b'))
  recordVibePlay(1, play('demo_song_c', { use: 'listen', subject: 'private' }))
  const { plays } = readVibeHistory(1)
  assert.deepEqual(historyTrackIds(plays, 'most'), [track.id, 'demo_song_c', 'demo_song_b'])
  assert.deepEqual(historyTrackIds(plays, 'recent'), ['demo_song_c', 'demo_song_b', track.id])
  assert.equal(plays.at(-1).plays, 2)
  assert.doesNotMatch([...storage._map.values()].join(''), /private|stream_url|subject|Example/)
  clearVibePlays(1, 'demo_song_b')
  assert.deepEqual(historyTrackIds(readVibeHistory(1).plays, 'recent'), ['demo_song_c', track.id])
  clearVibePlays(1)
  recordVibePlay(1, state)
  assert.equal(storage.length, 0)
})

test('history is scoped by account with separate play and search deletion and listener cleanup', t => {
  installStorage(t)
  let events = 0
  const stop = subscribeVibeHistory(1, () => events++)
  saveVibeSearch(null, 'no account')
  saveVibeSearch(2, 'second')
  assert.equal(events, 0)
  saveVibeSearch('1', ' rain ')
  saveVibeSearch(1, 'Dance')
  saveVibeSearch(1, 'Rain')
  assert.equal(events, 3)
  stop()
  recordVibePlay(1, play())
  assert.deepEqual(readVibeHistory(1).searches, ['Rain', 'Dance'])
  removeVibeSearch(1, 'Dance')
  clearVibePlays(1)
  assert.deepEqual(readVibeHistory(1), { searches: ['Rain'], plays: [] })
  recordVibePlay(1, play())
  removeVibeSearch(1)
  assert.equal(readVibeHistory(1).plays.length, 1)
  assert.deepEqual(readVibeHistory(2), { searches: ['second'], plays: [] })
  assert.deepEqual(readVibeHistory(null), { searches: [], plays: [] })
  assert.equal(events, 3)
})

test('bounded history rejects malformed storage and never sends invalid catalogue IDs', t => {
  const storage = installStorage(t)
  const key = 'jdlx_vibe_history_v1_1'
  storage.setItem(key, '{')
  assert.deepEqual(readVibeHistory(1), { searches: [], plays: [] })
  storage.setItem(key, JSON.stringify({
    searches: [null, '', ' X ', 'x', 'a'.repeat(88)],
    plays: [null, { id: 'bad,id', plays: 5 }, { id: track.id, plays: -1 },
      ...Array.from({ length: 300 }, (_, i) => ({ id: 'demo_song_' + i, plays: i + 1 }))],
  }))
  const history = readVibeHistory(1)
  assert.equal(history.plays.length, 250)
  assert.equal(historyTrackIds(history.plays, 'most').length, 50)
  assert.equal(historyTrackIds(history.plays, 'recent')[0], 'demo_song_0')
  assert.deepEqual(history.searches, ['X', 'a'.repeat(80)])
  storage.setItem = () => { throw new Error('disabled') }
  assert.doesNotThrow(() => recordVibePlay(1, play()))
  assert.equal(clearVibePlays(1), false)
})

test('library views expose named navigation and actions without totals or popularity numbers', async () => {
  const { AudioBanner, LibraryNav, LibraryBanner, NonstopBanner } = await loadJsxModule('src/vibe/VibeLibrary.jsx')
  const nav = renderComponent(LibraryNav, { section: 'recent' })
  assert.match(nav, /Recently played/)
  assert.match(nav, /Most played/)
  assert.match(nav, /Audio/)
  assert.match(nav, /Explore/)
  assert.doesNotMatch(nav, /Nonstop/)
  const nonstopBanner = renderComponent(NonstopBanner, { tracks: [track], playAll() {}, explore() {}, loading: false })
  assert.match(nonstopBanner, /Nonstop &amp; Mixes/)
  assert.match(nonstopBanner, /15 minutes/)
  assert.match(nonstopBanner, /Play all/)
  assert.match(renderComponent(NonstopBanner, { tracks: [], explore() {}, loading: false }), /Explore songs/)
  assert.doesNotMatch(renderComponent(NonstopBanner, { tracks: [], explore() {}, loading: true }), /No mixes over 15 minutes/)
  const audioNav = renderComponent(LibraryNav, { section: 'audio' })
  assert.match(audioNav, /aria-pressed="true"[^>]*>[\s\S]*?Audio<\/button>/)
  const audioBanner = renderComponent(AudioBanner, { tracks: [track], playAll() {}, explore() {}, loading: false })
  assert.match(audioBanner, /Audio music/)
  assert.match(audioBanner, /background/)
  assert.match(audioBanner, /Play all/)
  assert.doesNotMatch(audioBanner, /\d+ (songs?|tracks?|plays?)/)
  assert.doesNotMatch(renderComponent(AudioBanner, { tracks: [track], loading: false }), /Play all/)
  const audioEmpty = renderComponent(AudioBanner, { tracks: [], explore() {}, loading: false })
  assert.match(audioEmpty, /Explore all/)
  assert.doesNotMatch(audioEmpty, /Play all/)
  assert.doesNotMatch(renderComponent(AudioBanner, { tracks: [], explore() {}, loading: true }), /No audio-only tracks/)
  const props = { section: 'most', hasHistory: true, tracks: [track] }
  const banner = renderComponent(LibraryBanner, { ...props, playAll() {} })
  assert.match(banner, /Play all/)
  assert.doesNotMatch(banner, /\d+ (songs?|tracks?|plays?)/)
  assert.doesNotMatch(renderComponent(LibraryBanner, props), /Play all/)
  assert.match(renderComponent(LibraryBanner, { ...props, tracks: [] }), /currently unavailable/)
})
