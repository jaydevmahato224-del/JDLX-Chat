import test from 'node:test'
import assert from 'node:assert/strict'
import {
  defaultMusicMood, exploreTracks, homeSections, listeningProfile, moodTracks,
  relatedHint, relatedQuery, relatedQueue, relatedTracks,
} from '../src/vibe/homeRecommendations.js'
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

test('a broad category cannot turn a soft recording into a rap or party recommendation', () => {
  const seed = make('soft_seed', { category_slug: 'hip-hop', title: 'Acoustic session' })
  const candidates = [
    make('rap_cut1', { title: 'Hip/Hop mix' }),
    make('rap_cut2', { title: 'हिपहॉप' }),
    make('dj_cut01', { title: 'डीजे मिक्स' }),
    make('hard_cut', { mood: 'Aggressive' }),
    make('plain_01', { artist_name: 'Unknown', mood: null }),
  ]
  assert.deepEqual(relatedQuery(seed), { recommend: 'Soft' })
  assert.deepEqual(relatedTracks(seed, [...candidates, other]), [other])
  const rows = home([...candidates, other, close], [{ id: seed.id, plays: 1 }], [seed])
  assert.deepEqual(rows.slice(0, 2).flatMap(row => ids(row.tracks)), [close.id, other.id])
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

test('personalised shelves are stable across upload order, spread artists and avoid unrelated slowed batches', () => {
  const seed = make('seed_001', { artist_name: 'Vani', title: 'Evening acoustic' })
  const batch = Array.from({ length: 20 }, (_, i) => make('batch_' + i, {
    title: 'Mix ' + i + ' (Slowed Reverb)', artist_name: 'New Music Company', is_featured: true,
  }))
  const library = Array.from({ length: 28 }, (_, i) => make('tune_' + i, {
    artist_name: i < 15 ? 'Label Records' : 'Vocalist ' + i,
  }))
  const profile = listeningProfile([{ id: seed.id, plays: 4 }], [], [seed])
  const rank = list => homeSections(list, [], profile).slice(0, 2)
  const rows = rank([...batch, ...library])
  assert.deepEqual(rows, rank([...library, ...batch].reverse()))
  for (const row of rows) {
    assert.ok(row.tracks.every(track => !track.id.startsWith('batch_')))
    assert.ok(new Set(row.tracks.map(track => track.artist_name)).size >= 4)
  }
  assert.deepEqual(new Set(ids(rows[0].allTracks)), new Set(ids(library)))
})

test('Home requests both recent and repeated preferences and ranks matching credits above a label', () => {
  const recent = make('recent_1', { artist_name: 'Mira', title: 'Acoustic session' })
  const frequent = make('repeat_1', { artist_name: 'Music Company', title: 'Monsoon | Anya Sharma' })
  const profile = listeningProfile([{ id: recent.id, plays: 1 }, { id: frequent.id, plays: 6 }], [], [recent, frequent])
  assert.ok(profile.query.mix.includes('mira'))
  assert.ok(profile.query.mix.includes('anya sharma'))
  assert.ok(!profile.query.mix.includes('music company'))
  const published = Array.from({ length: 25 }, (_, i) => make('upload_' + i, {
    artist_name: 'Music Company', is_featured: true,
  }))
  const older = make('older_01', { artist_name: 'Anya Sharma' })
  const olderTwo = make('older_02', { artist_name: 'Anya Sharma' })
  const rows = homeSections(published, [older, olderTwo], profile)
  assert.ok(rows.slice(0, 2).every(row => row.tracks[0].id.startsWith('older_')))
})

test('Explore prioritises preferences, varies artists, and only appends the new page', () => {
  const artist = make('newer_01', { artist_name: 'New artist' })
  const batch = Array.from({ length: 6 }, (_, i) => ({ ...artist, id: 'newer_0' + i }))
  const tracks = Object.freeze([...batch, rap, other, close, soft])
  const profile = listeningProfile([{ id: other.id, plays: 4 }], [], [other])
  const firstPage = exploreTracks(tracks.slice(0, 8), profile, 8)
  const all = exploreTracks(tracks, profile, 8)
  assert.equal(new Set(firstPage.slice(0, 3).map(t => t.artist_name)).size, 3)
  assert.deepEqual(firstPage, all.slice(0, 8))
  assert.deepEqual(ids(all).sort(), ids(tracks).sort())
  const hipHop = listeningProfile([{ id: rap.id, plays: 2 }], [], [rap])
  assert.equal(exploreTracks(tracks, hipHop, 8)[0], rap)
})

test('the mood shelf respects an active check-in and otherwise follows the latest recognised sound', () => {
  const profile = listeningProfile([{ id: soft.id, plays: 1 }], [], [soft])
  assert.equal(defaultMusicMood(profile, 'busy', []), 'focus')
  assert.equal(defaultMusicMood(profile, 'celebrating', []), 'party')
  assert.equal(defaultMusicMood(profile, null, [rap]), 'chill')
  const lofi = make('mix_001', { title: 'Evening Slowed Reverb' })
  const focus = make('ambient_1', { title: 'Study piano' })
  const dance = make('dance_01', { title: 'DJ remix' })
  const long = { ...other, id: 'extended', duration_ms: 950000 }
  const shared = { ...other, id: 'social_1', social: { use: 'status' } }
  const pool = Object.freeze([soft, lofi, focus, dance, rap, shared, other, other, long])
  const get = id => moodTracks(id, pool, profile, new Set([soft.id]))
  assert.deepEqual(get('chill'), [other, soft])
  assert.deepEqual(get('lofi'), [lofi])
  assert.deepEqual(get('focus'), [focus])
  assert.deepEqual(get('party'), [dance])
  assert.deepEqual(get('rap'), [rap])
  assert.deepEqual(get('sad'), [])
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
  assert.match(html, /Suggested Songs[\s\S]*Top Picks[\s\S]*According to Your Mood[\s\S]*Play It Again/)
  assert.match(html, /aria-label="Music mood"/)
  assert.match(html, /See all suggestions/)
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
