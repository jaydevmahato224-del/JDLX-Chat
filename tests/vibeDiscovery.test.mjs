import test from 'node:test'
import assert from 'node:assert/strict'
import { categoryItems, mergeTracks, shuffleTracks, sleeveIndex, spotlightTracks } from '../src/vibe/catalogue.js'
import { NONSTOP_DURATION_THRESHOLD_MS, isNonstopTrack, normalizeVibeTrack } from '../src/vibe/vibeHelpers.js'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'

const tracks = Object.freeze(['A', 'B', 'C', 'D', 'E', 'F'].map(id =>
  Object.freeze({ id, title: 'Song ' + id, is_featured: id === 'B' || id === 'E' })))
const ids = items => items.map(t => t.id).join('')

test('loading another page preserves published order and skips repeated tracks', () => {
  const first = tracks.slice(0, 3)
  const next = [tracks[2], tracks[3], tracks[3], tracks[4]]
  assert.equal(ids(mergeTracks(first, next)), 'ABCDE')
  assert.equal(ids(first), 'ABC')
  assert.equal(ids(next), 'CDDE')
})

test('the Nonstop duration filter appears once even with a matching managed category', () => {
  const categories = [{ id: 'lofi', label: 'Lo-Fi' }, { id: 'nonstop', label: 'Nonstop' }]
  assert.deepEqual(categoryItems(categories, true).map(item => item.id), ['all', 'lofi', '__nonstop__'])
  assert.equal(categoryItems(categories, true).at(-1).isNonstop, true)
  assert.deepEqual(categoryItems(categories, false).slice(1), categories)
  assert.equal(categoryItems([], true).at(-1).isNonstop, true)
})

test('Spotlight prioritises featured tracks and shuffle keeps the original list intact', () => {
  assert.equal(ids(spotlightTracks(tracks)), 'BEACD')
  const batch = tracks.map(t => ({ ...t, artist_name: t.is_featured ? 'One artist' : t.id }))
  assert.equal(ids(spotlightTracks(batch)), 'BACDF')
  assert.deepEqual(spotlightTracks([]), [])
  assert.equal(ids(shuffleTracks(tracks, () => 0)), 'BCDEFA')
  assert.equal(ids(tracks), 'ABCDEF')
})

test('public track projection keeps the featured flag and drops private audio fields', () => {
  const track = normalizeVibeTrack({
    id: 'a', is_featured: 1, stream_url: 'private', storage_key: 'private', cover_url: 'javascript:void(0)',
  })
  assert.equal(track.is_featured, true)
  assert.equal(track.cover_url, null)
  assert.equal(track.streaming_policy.download_allowed, false)
  assert.doesNotMatch(JSON.stringify(track), /private/)
  assert.equal(normalizeVibeTrack({ id: 'b', is_featured: 'false' }).is_featured, false)
  for (const title of ['', 'Song A', 'संगीत 🎧']) {
    const index = sleeveIndex(title)
    assert.ok(Number.isInteger(index) && index >= 0 && index < 12)
    assert.equal(index, sleeveIndex(title))
  }
})

test('Vibe discovery and playback controls', async t => {
  installDomShims(t)
  const app = await loadVirtualJsxModule(`
    export { default as Mini } from './src/vibe/VibeMiniPlayer.jsx'
    export { default as Sheet } from './src/vibe/VibePlayerSheet.jsx'
    export { default as Menu } from './src/vibe/MusicSheet.jsx'
    export { default as Spotlight } from './src/vibe/VibeSpotlight.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { useSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
    export { fetchVibeCategories, fetchVibeTracks } from './src/vibe/vibeApi.js'
  `, 'vibe-discovery')
  t.after(() => {
    app.vibePlayer.destroy()
    app.supabase?.auth?.stopAutoRefresh?.()
  })

  await t.test('a malformed row does not hide the next catalogue page', async t => {
    t.mock.method(globalThis, 'fetch', async () => Response.json({
      success: true, data: { tracks: [tracks[0], null], page: 1, limit: 2 },
    }))
    const result = await app.fetchVibeTracks({ limit: 2 })
    assert.equal(result.more, true)
    assert.equal(result.tracks.length, 1)
  })

  await t.test('a managed category with a legacy region name uses the catalogue slug', async t => {
    const { fetchVibeTracks } = app
    const requests = []
    t.mock.method(globalThis, 'fetch', async url => {
      requests.push(new URL(url, 'https://fixture.invalid').searchParams)
      return Response.json({ success: true, data: { tracks: [] } })
    })
    await fetchVibeTracks({ categorySlug: 'lofi', page: 2, q: ' Song ' })
    await fetchVibeTracks({ category: 'lofi' })
    await fetchVibeTracks({ discovery: true })
    await fetchVibeTracks({ mix: ['indie', 'soft', 'mira'] })
    assert.equal(requests[0].get('category'), 'lofi')
    assert.equal(requests[0].has('region_tag'), false)
    assert.equal(requests[0].get('page'), '2')
    assert.equal(requests[0].get('q'), 'Song')
    assert.equal(requests[1].get('region_tag'), 'lofi')
    assert.equal(requests[0].has('discovery'), false)
    assert.equal(requests[2].get('discovery'), '1')
    assert.deepEqual(requests[3].getAll('mix'), ['indie', 'soft', 'mira'])
  })

  await t.test('audio-only requests scope both categories and tracks to b2', async () => {
    const { fetchVibeCategories, fetchVibeTracks } = app
    const urls = []
    t.mock.method(globalThis, 'fetch', async url => {
      urls.push(new URL(url, 'https://fixture.invalid'))
      return Response.json({ success: true, data: { categories: [], tracks: [] } })
    })
    await fetchVibeCategories({ providers: ['b2'] })
    await fetchVibeTracks({ providers: ['b2'], page: 1 })
    assert.equal(urls[0].pathname, '/api/vibe/categories')
    assert.equal(urls[0].searchParams.get('providers'), 'b2')
    assert.equal(urls[1].pathname, '/api/vibe/tracks')
    assert.equal(urls[1].searchParams.get('providers'), 'b2')
  })

  await t.test('nonstop duration helpers and API params separate >15 min mixes cleanly', async () => {
    assert.equal(NONSTOP_DURATION_THRESHOLD_MS, 900_000)
    assert.equal(isNonstopTrack({ duration_ms: 900_000 }), false)
    assert.equal(isNonstopTrack({ duration_ms: 900_001 }), true)
    assert.equal(isNonstopTrack({ duration_ms: null }), false)

    const { fetchVibeCategories, fetchVibeTracks } = app
    const urls = []
    t.mock.method(globalThis, 'fetch', async url => {
      urls.push(new URL(url, 'https://fixture.invalid'))
      return Response.json({ success: true, data: { categories: [], tracks: [] } })
    })
    await fetchVibeCategories({ minDurationMs: 900_001 })
    await fetchVibeTracks({ minDurationMs: 900_001 })
    await fetchVibeTracks({ maxDurationMs: 900_000 })
    assert.equal(urls[0].searchParams.get('min_duration_ms'), '900001')
    assert.equal(urls[1].searchParams.get('min_duration_ms'), '900001')
    assert.equal(urls[2].searchParams.get('max_duration_ms'), '900000')
  })

  await t.test('Spotlight requires a user action and keeps shared playback in the room', () => {
    const { Spotlight } = app
    const render = props => renderComponent(Spotlight, { tracks, onPlay: assert.fail, ...props })
    assert.equal(render({ tracks: [] }), '')
    assert.match(render(), /Play now/)
    assert.match(render(), /Next spotlight/)
    assert.match(render({ currentId: 'B', playing: true }), /Pause/)
    assert.doesNotMatch(render({ tracks: tracks.slice(0, 1) }), /Next spotlight/)
    const shared = render({ room: { mode: 'together' } })
    assert.match(shared, /Details/)
    assert.doesNotMatch(shared, /Play now|Pause/)
  })

  await t.test('the pending queue deduplicates songs and respects offline and shared room controls', () => {
    const { Mini, vibePlayer, useSocial } = app
    assert.equal(renderComponent(Mini), '')
    vibePlayer.enqueueTrack(tracks[0])
    vibePlayer.enqueueTrack(tracks[0])
    assert.match(renderComponent(Mini), /Play queue/)
    assert.doesNotMatch(renderComponent(Mini), /Play queue ·/)
    assert.equal(vibePlayer.getState().queue.length, 1)
    assert.equal(vibePlayer.getState().currentTrack, null)
    vibePlayer._emit({ offline: true })
    assert.match(renderComponent(Mini), /disabled/)
    useSocial.setState({ room: { mode: 'room', track: tracks[1] } })
    const room = renderComponent(Mini)
    assert.match(room, /Listen Together/)
    assert.doesNotMatch(room, /Play queue|Song A/)
    useSocial.setState({ room: { mode: 'together', track: tracks[1] } })
    assert.equal(renderComponent(Mini), '')
  })

  await t.test('a parked video without a mounted frame still has a usable mini player', () => {
    const { Mini, vibePlayer, useSocial } = app
    useSocial.setState({ room: null })
    const video = { ...tracks[0], playback_provider: 'youtube', youtube_video_id: 'sample_0001' }
    vibePlayer._emit({ currentTrack: video, queue: [video], currentIndex: 0, status: 'paused', offline: false })
    assert.match(renderComponent(Mini), /Now playing mini player/)
    vibePlayer._emit({ status: 'loading' })
    assert.equal(renderComponent(Mini), '')
  })

  await t.test('VibePlayerSheet keeps the controls and Buddy markers, with credits available through song details', () => {
    const { Sheet, vibePlayer, useSocial } = app
    useSocial.setState({ room: null })
    const sample = {
      id: 'lofi-1',
      title: 'Midnight Rain',
      artist_name: 'None',
      region_tag: 'lofi',
      duration_ms: 160_000,
      license: {
        code: 'CC0',
        version: '1.0',
        source_name: 'admin_panel',
        attribution: 'Midnight Rain — CC0 1.0',
        url: 'https://creativecommons.org/publicdomain/zero/1.0/',
      },
    }
    vibePlayer._emit({
      currentTrack: sample,
      queue: [sample, tracks[0]],
      currentIndex: 0,
      status: 'playing',
      currentTime: 2,
      duration: 160,
      sheetOpen: true,
      playbackSpeed: 1,
      autoPlayNext: true,
      streamMuted: false,
      offline: false,
      error: null,
    })
    const html = renderComponent(Sheet, { isLight: false })
    assert.match(html, /data-buddy-player-sheet="true"/)
    assert.match(html, /Unknown artist/)
    assert.doesNotMatch(html, />None</)
    assert.match(html, /Audio · Online only/)
    assert.match(html, /Back 15 seconds/)
    assert.match(html, /Forward 15 seconds/)
    assert.match(html, /Playback speed 1x/)
    assert.match(html, /Auto next/)
    assert.match(html, /More actions for Midnight Rain/)
    assert.doesNotMatch(html, /Credits &amp; License|jdlx-vibe-license|admin_panel|CC0/)
    const menu = renderComponent(app.Menu, { panel: { view: 'actions', track: sample } })
    assert.match(menu, /Midnight Rain — CC0 1.0/)
    assert.match(menu, /JDLX Admin/)
    assert.match(menu, /href="https:\/\/creativecommons.org\/publicdomain\/zero\/1.0\/"/)
    assert.match(html, /jdlx-vibe-tab-count[^>]*>2</)
  })
})
