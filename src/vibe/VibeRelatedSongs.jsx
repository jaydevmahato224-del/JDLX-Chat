import { memo, useMemo } from 'react'
import { Loader2 } from 'lucide-react'
import { useSocial } from './socialStore'
import { vibePlayer } from './useVibePlayerStore'
import { useVibeMatches } from './useVibeMatches'
import { relatedHint, relatedTracks } from './homeRecommendations'
import VibeSongRow from './VibeSongRow'

function playRelated(track) {
  if (useSocial.getState().room) return
  const { queue, currentIndex } = vibePlayer.getState()
  // Preserve queued songs and Previous. Jump to an existing entry or insert
  // the selected song immediately after the current one.
  const next = queue.slice()
  if (!next.some(item => item.id === track.id)) next.splice(currentIndex + 1, 0, track)
  vibePlayer.playTrack(track, next)
}

function VibeRelatedSongs({ track, queue, youtubeEnabled, offline }) {
  const room = useSocial(s => Boolean(s.room))
  const enabled = !room && !track.social
  const hint = enabled && !offline ? relatedHint(track) : null
  const matches = useVibeMatches(hint, youtubeEnabled)
  const songs = useMemo(() => relatedTracks(track, matches.tracks), [track, matches.tracks])
  if (!enabled) return null

  return <section className="vh-related" aria-label="Related Songs">
    <h3>Related Songs</h3>
    {offline ? <p role="status">Connect to find related songs.</p> : <>
      {songs.length > 0 && <ul>
        {songs.map(song => <VibeSongRow key={song.id} track={song} onPlay={playRelated}
          queued={queue.some(item => item.id === song.id)}
          onQueue={item => vibePlayer.enqueueTrack(item)} />)}
      </ul>}
      {matches.loading ? <p role="status"><Loader2 size={16} className="jdlx-vibe-spin" /> Finding similar songs…</p>
        : matches.error ? <button type="button" className="vh-more" onClick={matches.loadMore}>Retry related songs</button>
          : matches.more ? <button type="button" className="vh-more" onClick={matches.loadMore}>Find more matches</button>
            : !songs.length && <p role="status">No close matches for this song yet.</p>}
    </>}
  </section>
}

export default memo(VibeRelatedSongs)
