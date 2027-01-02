import { acceptsTrack } from './vibeProviders'
import { memo, useMemo } from 'react'
import { Loader2 } from 'lucide-react'
import { useSocial } from './socialStore'
import { vibePlayer } from './useVibePlayerStore'
import { useFillMatches, useVibeMatches } from './useVibeMatches'
import { recording, relatedQuery, relatedQueue, relatedTracks } from './homeRecommendations'
import { isNonstopTrack } from './vibeHelpers'
import VibeSongRow from './VibeSongRow'

function VibeRelatedSongs({ track, queue, providers, offline }) {
  const room = useSocial(s => Boolean(s.room))
  const enabled = !room && !track.social
  const query = enabled && !offline ? relatedQuery(track) : null
  const matches = useVibeMatches(query, providers, isNonstopTrack(track))
  const songs = useMemo(() => relatedTracks(track, [...matches.tracks, ...queue].filter(item =>
    acceptsTrack(providers, item))), [track, matches.tracks, queue, providers])
  const queued = useMemo(() => new Set(queue.map(recording)), [queue])
  useFillMatches(matches, songs.filter(song => !queued.has(recording(song))).length, 8)
  const playRelated = selected => {
    const state = vibePlayer.getState()
    if (useSocial.getState().room || state.currentTrack?.id !== track.id) return
    vibePlayer.openTrack(selected, relatedQueue(state, selected, songs))
  }
  if (!enabled) return null

  return <section className="vh-related" aria-label="Related Songs">
    <h3>Related Songs</h3>
    {offline ? <p role="status">Connect to find related songs.</p> : <>
      {songs.length > 0 && <ul>
        {songs.map(song => <VibeSongRow key={song.id} track={song} onPlay={playRelated}
          queued={queued.has(recording(song))}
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
