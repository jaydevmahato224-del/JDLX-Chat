import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { buildAccountPrefKey } from '../src/utils/accountPrefsStorage.js'
import {
  MAX_PLAYLISTS,
  MAX_PLAYLIST_TRACKS,
  addTrackToPlaylist,
  createVibePlaylist,
  deleteVibePlaylist,
  readVibePlaylists,
  removeTrackFromPlaylist,
  renameVibePlaylist,
  toggleTrackInPlaylist,
} from '../src/vibe/vibePlaylists.js'

function installStorage() {
  const map = new Map()
  globalThis.localStorage = {
    getItem: key => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
    removeItem: key => map.delete(key),
    clear: () => map.clear(),
  }
  return map
}

async function bundleComponent(relPath) {
  const res = await build({
    entryPoints: [fileURLToPath(new URL(relPath, import.meta.url))],
    bundle: true,
    write: false,
    format: 'cjs',
    platform: 'node',
    jsx: 'automatic',
    define: { 'import.meta.env': '{}' },
    logLevel: 'silent',
    external: ['react', 'react/jsx-runtime', 'lucide-react', 'react-hot-toast'],
    plugins: [{
      name: 'stub-css',
      setup(b) {
        b.onLoad({ filter: /\.css$/ }, () => ({ contents: '', loader: 'js' }))
      },
    }],
  })
  const mod = { exports: {} }
  const req = createRequire(import.meta.url)
  new Function('require', 'module', 'exports', res.outputFiles[0].text)(req, mod, mod.exports)
  return mod.exports
}

test('playlists CRUD stays account-scoped, duplicate-safe, and bounded', () => {
  const map = installStorage()

  assert.equal(createVibePlaylist('', { name: 'Guest' }).ok, false)
  assert.equal(createVibePlaylist('user_1', { name: '   ' }).ok, false)

  const created = createVibePlaylist('user_1', {
    name: '  Late   Night Vibes  ',
    accent: 'violet',
    initialTrackId: 'track_000001',
  })
  assert.equal(created.ok, true)
  assert.equal(created.playlist.name, 'Late Night Vibes')
  assert.equal(created.playlist.accent, 'violet')
  assert.deepEqual(created.playlist.trackIds, ['track_000001'])

  // Account isolation
  assert.deepEqual(readVibePlaylists('user_2'), [])
  assert.equal(readVibePlaylists('user_1').length, 1)

  // Duplicate-safe add & toggle
  const dup = addTrackToPlaylist('user_1', created.playlist.id, 'track_000001')
  assert.equal(dup.ok, true)
  assert.equal(dup.added, false)
  assert.deepEqual(readVibePlaylists('user_1')[0].trackIds, ['track_000001'])

  const invalid = addTrackToPlaylist('user_1', created.playlist.id, 'bad')
  assert.equal(invalid.ok, false)

  const toggledOn = toggleTrackInPlaylist('user_1', created.playlist.id, 'track_000002')
  assert.equal(toggledOn.ok, true)
  assert.equal(toggledOn.added, true)
  assert.deepEqual(readVibePlaylists('user_1')[0].trackIds, ['track_000001', 'track_000002'])

  const renamed = renameVibePlaylist('user_1', created.playlist.id, { name: 'Drive Mix', accent: 'ocean' })
  assert.equal(renamed.ok, true)
  assert.equal(renamed.playlist.name, 'Drive Mix')
  assert.equal(renamed.playlist.accent, 'ocean')

  const removed = removeTrackFromPlaylist('user_1', created.playlist.id, 'track_000001')
  assert.equal(removed.ok, true)
  assert.equal(removed.removed, true)
  assert.deepEqual(readVibePlaylists('user_1')[0].trackIds, ['track_000002'])

  const toggledOff = toggleTrackInPlaylist('user_1', created.playlist.id, 'track_000002')
  assert.equal(toggledOff.ok, true)
  assert.equal(toggledOff.added, false)
  assert.deepEqual(readVibePlaylists('user_1')[0].trackIds, [])

  const deleted = deleteVibePlaylist('user_1', created.playlist.id)
  assert.equal(deleted.ok, true)
  assert.deepEqual(readVibePlaylists('user_1'), [])
  assert.equal(map.size, 0)
})

test('corrupt storage fails closed and limits are enforced', () => {
  const map = installStorage()
  const key = buildAccountPrefKey('jdlx_vibe_playlists_v1', 'acct_9')
  map.set(key, '{not json')
  assert.deepEqual(readVibePlaylists('acct_9'), [])

  // Unknown accents fall back to gold; invalid IDs are stripped.
  map.set(key, JSON.stringify([
    { id: 'bad', name: 'Skip', accent: 'gold', trackIds: ['track_000001'], updatedAt: 10 },
    {
      id: 'pl_valid123456',
      name: 'Valid Mix',
      accent: 'neon',
      trackIds: ['bad', 'track_000001', 'track_000001', 'track_000002'],
      updatedAt: 20,
    },
  ]))
  const parsed = readVibePlaylists('acct_9')
  assert.equal(parsed.length, 1)
  assert.equal(parsed[0].accent, 'gold')
  assert.deepEqual(parsed[0].trackIds, ['track_000001', 'track_000002'])

  // Track cap
  for (let i = 0; i < MAX_PLAYLIST_TRACKS + 5; i++) {
    const id = `track_${String(i).padStart(6, '0')}`
    const res = addTrackToPlaylist('acct_9', 'pl_valid123456', id)
    if (i < MAX_PLAYLIST_TRACKS - 2) assert.equal(res.ok, true)
  }
  assert.equal(readVibePlaylists('acct_9')[0].trackIds.length, MAX_PLAYLIST_TRACKS)
  assert.equal(addTrackToPlaylist('acct_9', 'pl_valid123456', 'track_overflow99').ok, false)

  // Playlist cap
  for (let i = 1; i < MAX_PLAYLISTS; i++) {
    assert.equal(createVibePlaylist('acct_9', { name: `Mix ${i}` }).ok, true)
  }
  assert.equal(readVibePlaylists('acct_9').length, MAX_PLAYLISTS)
  assert.equal(createVibePlaylist('acct_9', { name: 'One too many' }).ok, false)
})

test('VibeBottomNav shows circular glass Playlists button beside pill on Vibe only', async () => {
  const { default: VibeBottomNav } = await bundleComponent('../src/vibe/VibeBottomNav.jsx')

  const vibeDark = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'vibe', isLight: false }))
  assert.match(vibeDark, /class="jdlx-vibe-playlist-fab"/)
  assert.match(vibeDark, /aria-label="Playlists"/)
  assert.match(vibeDark, /data-theme="dark"/)

  const vibeLight = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'vibe', isLight: true }))
  assert.match(vibeLight, /class="jdlx-vibe-playlist-fab" data-theme="light"/)

  const chatHtml = renderToStaticMarkup(React.createElement(VibeBottomNav, { activeRoute: 'chat', isLight: false }))
  assert.doesNotMatch(chatHtml, /jdlx-vibe-playlist-fab/)
  assert.doesNotMatch(chatHtml, /aria-label="Playlists"/)
})

test('VibePlaylistsSheet and PlaylistPicker render zero song counts', async () => {
  installStorage()
  createVibePlaylist('user_ui', { name: 'Sunset Drive', accent: 'sunset', initialTrackId: 'track_000001' })
  createVibePlaylist('user_ui', { name: 'Focus Chill', accent: 'ocean' })

  const { default: VibePlaylistsSheet, PlaylistPicker } = await bundleComponent('../src/vibe/VibePlaylistsSheet.jsx')

  const sheetHtml = renderToStaticMarkup(React.createElement(VibePlaylistsSheet, {
    open: true,
    uid: 'user_ui',
    isLight: false,
    offline: true,
    onClose: () => {},
  }))
  assert.match(sheetHtml, /Playlists/)
  assert.match(sheetHtml, /Sunset Drive/)
  assert.match(sheetHtml, /Focus Chill/)
  assert.doesNotMatch(sheetHtml, /\b\d+\s*(song|songs|track|tracks)\b/i)

  const pickerHtml = renderToStaticMarkup(React.createElement(PlaylistPicker, {
    uid: 'user_ui',
    track: { id: 'track_000001', title: 'Midnight', artist_name: 'JDLX' },
    onDone: () => {},
  }))
  assert.match(pickerHtml, /Sunset Drive/)
  assert.match(pickerHtml, /aria-pressed="true"/)
  assert.match(pickerHtml, /aria-pressed="false"/)
  assert.doesNotMatch(pickerHtml, /\b\d+\s*(song|songs|track|tracks)\b/i)
})
