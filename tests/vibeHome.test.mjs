import test from 'node:test'
import assert from 'node:assert/strict'
import { homeSections, listeningProfile, relatedHint, relatedQuery, relatedQueue, relatedTracks } from '../src/vibe/homeRecommendations.js'
import { historyTrackIds } from '../src/vibe/vibeHistory.js'
import { normalizeVibeTrack } from '../src/vibe/vibeHelpers.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const make = (id, props = {}) => normalizeVibeTrack({
  id, title: 'Song ' + id, artist_name: 'Studio', category_slug: 'indie',
  region_tag: 'indian_independent', genre: 'Indie', mood: 'Soft', language: 'Hindi', ...props,
})
const soft = make('soft_001')
const other = make('soft_002', { artist_name: 'Other' })
const close = make('soft_003', { mood: ' soft ' })
const rap = make('hard_001', { genre: 'Hip-Hop', is_featured: true })
const wrong = [rap, make('hard_002', { title: 'Rap version' }), make('hard_003', { title: 'DJ Remix' }),
  make('hard_004', { mood: 'Energetic' }), make('hard_005', { genre: 'HipHop' })]
const ids = list => list.map(track => track.id)
const home = (tracks, plays = [], resolved = [], extra = []) =>
  homeSections(tracks, extra, listeningProfile(plays, tracks, resolved))

test('related uses the current sound, never the current song, duplicates or a broad category alone', () => {
  assert.equal(soft.category_slug, 'indie')
  assert.equal(relatedHint(soft), 'Indie')
  assert.deepEqual(ids(relatedTracks(soft, [...wrong, other, soft, close, close])), [close.id, other.id])
  assert.deepEqual(relatedTracks(make('none_001', { genre: null, mood: null }), [soft, rap]), [])
  assert.deepEqual(relatedTracks(soft, wrong), [])
  assert.deepEqual(ids(relatedTracks(rap, [other, close, wrong[4]])), [wrong[4].id])
  assert.deepEqual(ids(relatedTracks(make('plain_01', { title: 'Slowed version', genre: '', mood: '' }),
    [make('plain_02', { title: 'Lo-Fi', genre: '', mood: '' }), rap])), ['plain_02'])
})

test('a recent soft track excludes older conflicting styles, even for featured songs by the same artist', () => {
  const profile = listeningProfile([{ id: soft.id, plays: 2 }, { id: rap.id, plays: 30 }], [rap], [soft])
  assert.equal(profile.hint, 'Indie')
  const rows = homeSections([...wrong, other], [close, ...wrong, other], profile)
  assert.deepEqual(rows.map(row => row.title), ['Suggested Songs', 'Top Picks', 'Play It Again'])
  assert.deepEqual(ids(rows[0].tracks), [close.id])
  assert.deepEqual(ids(rows[1].tracks), [other.id])
  assert.deepEqual(ids(rows[2].tracks), [rap.id, soft.id])
  // Sparse results cannot pull in a cross-genre favourite as padding.
  const sparse = homeSections(wrong, [], profile)
  assert.deepEqual(ids(sparse[0].tracks), [soft.id])
  assert.equal(sparse.some(row => row.id === 'picks'), false)
})

test('frequency and recency reorder a stable catalogue and clearing history restores discovery', () => {
  const one = make('demo_001', { artist_name: 'First' })
  const two = make('demo_002', { artist_name: 'Second' })
  const first = make('demo_003', { artist_name: 'First' })
  const second = make('demo_004', { artist_name: 'Second' })
  const catalogue = Object.freeze([rap, first, second])
  const plays = [{ id: two.id, plays: 1 }, { id: one.id, plays: 1 }]
  assert.equal(home(catalogue, plays, [one, two])[0].tracks[0], second)
  assert.equal(home(catalogue, [plays[0], { id: one.id, plays: 9 }], [one, two])[0].tracks[0], first)
  assert.equal(home(catalogue)[0].tracks[0], rap)
  assert.equal(home(catalogue, plays)[0].tracks[0], rap) // No longer licensed or available.
  assert.deepEqual(home([], plays), [])
  assert.deepEqual(home([one]).map(row => row.id), ['suggested'])
  assert.deepEqual(ids(catalogue), [rap.id, first.id, second.id])
})

test('Home blends a bounded recent and frequent history, and never mixes in nonstop or duplicate entries', () => {
  const plays = Array.from({ length: 90 }, (_, i) => ({ id: 'track_' + i, plays: i + 1 }))
  const keys = historyTrackIds(plays, 'home')
  assert.equal(keys.length, 50)
  assert.ok(keys.includes('track_0') && keys.includes('track_89'))
  const songs = Array.from({ length: 21 }, (_, i) => make('demo_' + i))
  const long = make('long_001', { duration_ms: 900001 })
  const rows = home([...songs, soft, long], [{ id: soft.id, plays: 1 }], [], songs)
  assert.deepEqual(rows.map(row => row.id), ['suggested', 'picks', 'again', 'related'])
  const all = rows.flatMap(row => ids(row.tracks))
  assert.equal(all.length, new Set(all).size)
  assert.ok(!all.includes(long.id))
})

test('untagged videos find exact credits, not other songs from a label, a remix or a duplicate upload', () => {
  const video = (id, title, videoId = id) => make(id, {
    title, mood: null, genre: null, region_tag: 'other', category_slug: null,
    artist_name: 'Example Music Company', playback_provider: 'youtube', youtube_video_id: videoId,
  })
  const seed = video('sample_0001', 'Night | Official Video | Anya Sharma, Sahil')
  const match = video('sample_0002', 'Sky | Anya Sharma | Official Audio')
  const copy = video('sample_0003', match.title, match.youtube_video_id)
  const mismatch = video('sample_0004', 'Dream | Official Video | Anya Sen')
  const remix = video('sample_0005', 'Night (DJ Remix) | Anya Sharma')
  const second = video('sample_0006', 'Sunrise | Anya Sharma')
  assert.deepEqual(relatedQuery(seed), { q: 'anya sharma' })
  assert.deepEqual(relatedTracks(seed, [copy, match, mismatch, remix]), [copy])
  assert.deepEqual(relatedQueue({ queue: [seed, copy, second], currentIndex: 0 }, match, [copy, second]),
    [seed, match, second])
  const rows = home([seed, match, copy, mismatch, remix, second], [{ id: seed.id, plays: 1 }])
  assert.deepEqual(rows.slice(0, 2).flatMap(row => ids(row.tracks)), [match.id, second.id])
  const lofi = make('soft_lofi', { genre: null, mood: null, category_slug: 'lofi', region_tag: 'other' })
  assert.deepEqual(relatedQuery(lofi), { categorySlug: 'lofi' })
})

test('label and region alone retain discovery until the listener has a usable preference', () => {
  const unknown = make('plain_01', { genre: null, mood: null, artist_name: 'Example Music Company' })
  const plays = [{ id: unknown.id, plays: 5 }]
  assert.equal(relatedQuery(unknown), null)
  const discovery = home([unknown, other, close], plays)
  assert.equal(discovery[0].subtitle, 'Featured and new on Vibe')
  assert.deepEqual(discovery.map(row => row.id), ['suggested', 'picks', 'again'])
  const known = home([unknown, soft, other, close, rap], [...plays, { id: soft.id, plays: 1 }])
  assert.equal(known[0].subtitle, 'Based on your listening history')
  assert.deepEqual(known.slice(0, 2).flatMap(row => ids(row.tracks)), [close.id, other.id])
})

test('Top Picks ranks repeated preferences separately from the current suggestion', () => {
  const latest = make('latest_01', { artist_name: 'Mira', album_title: 'Evening' })
  const repeat = make('repeat_01', { artist_name: 'Roshan' })
  const now = make('novel_001', { artist_name: 'Mira', album_title: 'Evening' })
  const another = make('novel_002', { artist_name: 'Mira' })
  const favourite = make('novel_003', { artist_name: 'Roshan' })
  const rows = home([now, another, favourite, ...wrong],
    [{ id: latest.id, plays: 1 }, { id: repeat.id, plays: 2 }], [latest, repeat])
  assert.equal(rows[0].tracks[0].id, now.id)
  assert.equal(rows[1].tracks[0].id, favourite.id)
})

test('related selections keep Previous, compatible Next and every manual queue item, without duplicate IDs', () => {
  const previous = make('past_001')
  const state = { queue: [previous, soft, rap, other, close], currentIndex: 1 }
  const next = relatedQueue(state, close, [soft, other])
  assert.deepEqual(next, [previous, soft, close, other, rap])
  assert.deepEqual(relatedQueue(state, previous, [other, close]), [soft, previous, other, close, rap])
  assert.deepEqual(state.queue, [previous, soft, rap, other, close])
  const single = { queue: [soft], currentIndex: 0 }
  const long = make('long_002', { duration_ms: 1200000 })
  const social = { ...close, id: 'social_01', social: { use: 'status' } }
  assert.deepEqual(relatedQueue(single, other, [soft, other, close, close, rap, long, social]), [soft, other, close])
})

test('recording a successful play keeps the active card in its original shelf', () => {
  const catalogue = Array.from({ length: 24 }, (_, i) => make('demo_' + i))
  const selected = catalogue[3]
  const profile = listeningProfile([{ id: selected.id, plays: 1 }], catalogue, [])
  const rows = homeSections(catalogue, [], profile, { shelf: 'picks', index: 1, id: selected.id })
  assert.equal(rows.find(row => row.id === 'picks').tracks[1], selected)
  assert.equal(rows.flatMap(row => row.tracks).filter(track => track === selected).length, 1)
  assert.equal(homeSections(catalogue, [], profile).find(row => row.id === 'again').tracks[0], selected)
})

test('Home renders playable rows in order and respects rooms and private playback boundaries', async t => {
  installDomShims(t)
  const app = await loadVirtualJsxModule(`
    export { default as Home } from './src/vibe/VibeHome.jsx'
    export { default as Sheet } from './src/vibe/VibePlayerSheet.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { useSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'vibe-home')
  t.after(() => {
    app.vibePlayer.destroy()
    app.supabase?.auth?.stopAutoRefresh?.()
  })
  const props = {
    catalogue: { tracks: [soft, other, close, ...wrong, make('soft_004')] },
    history: { plays: [{ id: soft.id, plays: 2 }], tracks: [] },
    inQueue: new Set(), onPlay: assert.fail, playAll: assert.fail, canQueueTrack: () => false,
  }
  const html = renderComponent(app.Home, props)
  assert.match(html, /Suggested Songs[\s\S]*Top Picks[\s\S]*Play It Again/)
  assert.match(html, /Play all Suggested Songs/)
  assert.doesNotMatch(html, /hard_00|Rap version/)
  const room = renderComponent(app.Home, { ...props, room: { mode: 'together' }, playAll: null })
  assert.match(room, /Details for/)
  assert.doesNotMatch(room, /Play all|Add .* to room queue/)
  app.vibePlayer._emit({ sheetOpen: true, currentTrack: soft, queue: [soft], status: 'playing', offline: false })
  assert.match(renderComponent(app.Sheet), /Now Playing[\s\S]*Queue[\s\S]*Related Songs/)
  app.vibePlayer._emit({ offline: true })
  assert.match(renderComponent(app.Sheet), /Connect to find related songs/)
  app.useSocial.setState({ room: { mode: 'room' } })
  assert.doesNotMatch(renderComponent(app.Sheet), /Related Songs/)
})
