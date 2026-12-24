import test from 'node:test'
import assert from 'node:assert/strict'
import { installDomShims, loadVirtualJsxModule, renderComponent } from './helpers/renderReact.mjs'
import { dispatchRegisteredNativeBackHandlers } from '../src/utils/nativeBackHandler.js'
import { registerVibeOverlay } from '../src/vibe/vibeNavHelpers.js'

test('room Back and Android Back target the current music controls and release the chat on close', t => {
  const dismissRef = { current: null }
  const dismissed = []
  const bar = registerVibeOverlay(dismissRef, () => { dismissed.push('bar'); return true })
  t.after(bar)
  assert.equal(dismissRef.current(), true)
  const sheet = registerVibeOverlay(dismissRef, () => { dismissed.push('sheet'); return true })
  t.after(sheet)
  bar()
  assert.equal(dismissRef.current(), true)
  assert.equal(dispatchRegisteredNativeBackHandlers(), 'handled')
  assert.deepEqual(dismissed, ['bar', 'sheet', 'sheet'])
  sheet()
  assert.equal(dismissRef.current, null)
  assert.equal(dispatchRegisteredNativeBackHandlers(), 'unhandled')
})

async function setup(t) {
  installDomShims(t)
  const { Player, vibePlayer, useSocial, supabase } = await loadVirtualJsxModule(`
    export { default as Player } from './src/vibe/VibeChatPlayer.jsx'
    export { vibePlayer } from './src/vibe/useVibePlayerStore.js'
    export { useSocial } from './src/vibe/socialStore.js'
    export { supabase } from './src/utils/supabaseClient.js'
  `, 'chat-vibe-player')
  t.after(() => {
    vibePlayer.destroy()
    supabase?.auth?.stopAutoRefresh?.()
  })
  const render = (placement = 'header', hidden = false) => renderComponent(Player, { placement, hidden })
  return { render, vibePlayer, useSocial }
}

test('the chat disc reflects the existing player without starting playback or replacing its queue', async t => {
  const { render, vibePlayer } = await setup(t)
  assert.equal(render(), '')
  const track = { id: 'a', title: 'Test track' }
  const second = { id: 'b', title: 'With artwork', cover_url: 'https://fixture.invalid/art.png' }
  vibePlayer._emit({
    currentTrack: track, queue: [track, second], currentIndex: 0, status: 'playing',
    duration: 120, currentTime: 30,
  })
  const before = vibePlayer.getState()
  const header = render()
  assert.match(header, /data-placement="header"/)
  assert.match(header, /aria-expanded="false"/)
  assert.match(header, /data-spinning="true"/)
  assert.match(header, /aria-label="Pause"/)
  assert.match(header, /aria-valuetext="0:30 of 2:00"/)
  assert.doesNotMatch(header, /<img/)
  assert.match(render('floating'), /data-placement="floating"/)
  assert.equal(render('floating', true), '')
  assert.doesNotMatch(render('header', true), /<button|Test track/)
  assert.equal(vibePlayer.getState(), before)
  vibePlayer._emit({ currentTrack: second, status: 'paused', currentIndex: 1 })
  const paused = render()
  assert.match(paused, /data-spinning="false"/)
  assert.match(paused, /aria-label="Play"/)
  assert.ok(paused.includes(second.cover_url))
  assert.match(paused, /aria-label="Next track" disabled/)
  vibePlayer._emit({ status: 'error', error: 'Test failure' })
  assert.match(render(), /aria-label="Retry playback"/)
  vibePlayer.setSheetOpen(true)
  assert.doesNotMatch(render(), /<button|With artwork/)
  vibePlayer.clearQueue()
  assert.equal(render(), '')
})

test('Listen Together keeps shared controls in the room, including while choosing a song', async t => {
  const { render, useSocial } = await setup(t)
  useSocial.setState({ room: { id: 'room' }, connection: 'Waiting' })
  const room = render('floating')
  assert.match(room, /Listen Together · Waiting/)
  assert.doesNotMatch(room, /Seek playback position|Previous track|Next track|aria-label="Play"/)
})
