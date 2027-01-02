import { useEffect, useState } from 'react'
import { Play, X } from 'lucide-react'
import VibeArtwork from './VibeArtwork'
import { fetchVibeTracks } from './vibeApi'
import { clearVibeDraft, readVibeDraft, resolveVibeDraft, subscribeVibeDraft } from './vibeDraft'
import { formatSeconds } from './vibeHelpers'
import { vibePlayer } from './useVibePlayerStore'
import { useSocial } from './socialStore'

export default function VibeResume({ uid, youtubeEnabled, refreshToken = 0 }) {
  const [saved, setSaved] = useState(() => readVibeDraft(uid))
  const [result, setResult] = useState(null)
  useEffect(() => {
    const sync = () => setSaved(readVibeDraft(uid))
    const unsubscribe = subscribeVibeDraft(uid, sync)
    sync()
    return unsubscribe
  }, [uid, refreshToken])

  // Another tab may keep advancing the position. Only queue or provider
  // changes require a new catalogue request.
  const ids = saved?.ids.join(',')
  useEffect(() => {
    if (!ids) return
    const request = new AbortController()
    fetchVibeTracks({
      ids: ids.split(','), limit: 50, signal: request.signal, providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
    }).then(({ tracks }) => {
      if (!request.signal.aborted) setResult({ ids, youtubeEnabled, tracks })
    }).catch(() => { /* Leave the saved point intact for the next visit. */ })
    return () => request.abort()
  }, [ids, youtubeEnabled, refreshToken])

  const draft = result && result.ids === ids && result.youtubeEnabled === youtubeEnabled
    ? resolveVibeDraft(saved, result.tracks) : null
  if (!draft) return null
  const { track, seconds, queue } = draft
  const time = formatSeconds(seconds)
  const resume = () => {
    const state = vibePlayer.getState()
    if (state.offline || state.currentTrack || state.queue.length || useSocial.getState().room) return
    vibePlayer.openTrack(track, queue, { startSeconds: seconds })
  }
  return (
    <div className="vh-resume">
      <button type="button" className="vh-resume-track" onClick={resume}
        aria-label={`Continue listening to ${track.title} from ${time}`}>
        <VibeArtwork src={track.cover_url} title={track.title} size="mini" />
        <span className="vh-resume-copy">
          <small>Continue listening · {time}</small>
          <strong dir="auto">{track.title}</strong>
          {track.duration_ms > 0 && <span className="vh-resume-progress" aria-hidden="true">
            <span style={{ width: `${100 * seconds / (track.duration_ms / 1000)}%` }} />
          </span>}
        </span>
        <span className="vh-resume-play"><Play size={17} fill="currentColor" aria-hidden="true" /></span>
      </button>
      <button type="button" className="vh-resume-dismiss" aria-label="Dismiss saved playback"
        onClick={() => clearVibeDraft(uid)}><X size={17} aria-hidden="true" /></button>
    </div>
  )
}
