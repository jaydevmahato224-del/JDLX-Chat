import test from 'node:test'
import assert from 'node:assert/strict'
import { bindAudioPlaybackSession, youtubeHandoffUrl } from './browserPlayback.js'
import { supportsDesktopPip } from './desktopPip.js'

test('browser audio mode is released on pause, video, Together or recording and respects other owners', () => {
  const audio = { type: 'auto' }
  const state = { currentTrack: {}, status: 'playing' }
  let update
  const player = {
    getState: () => state,
    subscribe: fn => { update = fn; return () => { update = null } },
  }
  const release = bindAudioPlaybackSession(player, audio)
  assert.equal(audio.type, 'playback')
  update({ ...state, status: 'buffering' })
  assert.equal(audio.type, 'playback')
  update({ ...state, status: 'paused' })
  assert.equal(audio.type, 'auto')
  update({ ...state, currentTrack: { social: { use: 'listen' } } })
  assert.equal(audio.type, 'auto')
  update({ ...state, currentTrack: { playback_provider: 'youtube' } })
  assert.equal(audio.type, 'auto')
  update(state)
  release()
  assert.equal(audio.type, 'auto')
  assert.equal(update, null)
  audio.type = 'play-and-record'
  const stop = bindAudioPlaybackSession(player, audio)
  assert.equal(audio.type, 'play-and-record')
  stop()
  assert.equal(audio.type, 'play-and-record')
  assert.equal(bindAudioPlaybackSession(player, null), undefined)
})

test('mobile PiP uses browser capabilities and a time-only YouTube handoff for public videos', () => {
  const win = { navigator: { userAgent: 'iPhone' } }
  win.top = win
  assert.equal(supportsDesktopPip(win), false)
  win.documentPictureInPicture = { requestWindow() {} }
  assert.equal(supportsDesktopPip(win), true)
  win.Capacitor = { isNativePlatform: () => true }
  assert.equal(supportsDesktopPip(win), false)
  const track = { playback_provider: 'youtube', youtube_video_id: 'sample_0001', stream_url: 'private' }
  assert.equal(youtubeHandoffUrl(track, 42.9), 'https://www.youtube.com/watch?v=sample_0001&t=42s')
  assert.equal(youtubeHandoffUrl({ ...track, social: { use: 'status' } }, 5), null)
  assert.equal(youtubeHandoffUrl({ ...track, youtube_video_id: 'bad&value' }, 5), null)
  assert.equal(youtubeHandoffUrl({ ...track, playback_provider: 'b2' }, 5), null)
})
