import test from 'node:test'
import assert from 'node:assert/strict'
import { mergeTracks, shuffleTracks, sleeveIndex, spotlightTracks } from '../src/vibe/catalogue.js'
import { normalizeVibeTrack } from '../src/vibe/vibeHelpers.js'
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

test('Spotlight prioritises featured tracks and shuffle keeps the original list intact', () => {
  assert.equal(ids(spotlightTracks(tracks)), 'BEACD')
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
    export { default as Spotlight } from './src/vibe/VibeSpotlight.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { useSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
    export { fetchVibeTracks } from './src/vibe/vibeApi.js'
  `, 'vibe-discovery')
  t.after(() => {
    app.vibePlayer.destroy()
    app.supabase?.auth?.stopAutoRefresh?.()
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
    assert.equal(requests[0].get('category'), 'lofi')
    assert.equal(requests[0].has('region_tag'), false)
    assert.equal(requests[0].get('page'), '2')
    assert.equal(requests[0].get('q'), 'Song')
    assert.equal(requests[1].get('region_tag'), 'lofi')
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
})
