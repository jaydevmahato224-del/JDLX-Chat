import { isValidYouTubeVideoId } from './youtubePlayerAdapter.js'

// Safari exposes AudioSession on supported devices. Release it before a
// call or recording, and never replace another owner's explicit selection.
export function bindAudioPlaybackSession(player, session) {
  if (!session) return
  let owned = false
  function update(state) {
    const active = state?.currentTrack && !state.currentTrack.social &&
      state.currentTrack.playback_provider !== 'youtube' &&
      ['loading', 'playing', 'buffering'].includes(state.status)
    try {
      if (active && !owned && session.type === 'auto') {
        session.type = 'playback'
        owned = true
      } else if (!active && owned) {
        owned = false
        if (session.type === 'playback') session.type = 'auto'
      }
    } catch { /* optional browser capability */ }
  }
  update(player.getState())
  const unsubscribe = player.subscribe(update)
  return () => {
    unsubscribe()
    update(null)
  }
}

// An embedded cross-origin YouTube player owns its native video controls.
// A deliberate handoff can carry a public video ID and time, nothing else.
export function youtubeHandoffUrl(track, currentTime) {
  if (track?.social || track?.playback_provider !== 'youtube' || !isValidYouTubeVideoId(track.youtube_video_id)) return null
  const seconds = Number.isFinite(currentTime) ? Math.max(0, Math.floor(currentTime)) : 0
  return 'https://www.youtube.com/watch?v=' + track.youtube_video_id + '&t=' + seconds + 's'
}
