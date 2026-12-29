import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, Check, ChevronLeft, ChevronRight, ChevronUp, Headphones, ListPlus, Loader2, Play, Sparkles, Video,
} from 'lucide-react'
import { TrackMenu } from './MusicCard'
import VibeArtwork from './VibeArtwork'
import VibeSongRow from './VibeSongRow'
import { homeSections, listeningProfile, relatedTracks } from './homeRecommendations'
import { useFillMatches, useVibeMatches } from './useVibeMatches'
import { formatDisplayArtist, formatDurationMs } from './vibeHelpers'

function SongCover({ track, current, playing, busy, room, roomBusy, queued, onQueue, onPlay, historyEntry }) {
  const video = track.playback_provider === 'youtube'
  const action = room ? 'Details for' : playing || busy ? 'Open player for' : 'Play'
  return <li className="vh-cover" data-current={current}>
    <button className="vh-cover-main" type="button" onClick={() => onPlay(track)}
      aria-label={`${action} ${track.title} by ${formatDisplayArtist(track.artist_name)}${video ? ' (video)' : ''}`}>
      <VibeArtwork size="card" src={track.cover_url} title={track.title} active={playing} />
      {(video || track.duration_ms > 0) && <span className="vh-duration">
        {video && <Video size={14} aria-label="Video" />}
        {track.duration_ms > 0 ? formatDurationMs(track.duration_ms) : 'Video'}
      </span>}
      <span className="vh-cover-copy">
        <strong dir="auto" title={track.title}>{track.title}</strong>
        <small dir="auto">{formatDisplayArtist(track.artist_name)}</small>
      </span>
      <span className="vh-play">
        {room ? <Headphones size={18} /> : busy ? <Loader2 size={18} className="jdlx-vibe-spin" />
          : playing ? <ChevronUp size={20} /> : <Play size={17} fill="currentColor" />}
      </span>
    </button>
    <div className="vh-cover-actions">
      {onQueue && <button type="button" className="jdlx-vibe-icon-btn" disabled={queued || roomBusy}
        aria-label={queued ? track.title + ' is in queue' : `Add ${track.title} to ${room ? 'room ' : ''}queue`}
        onClick={() => onQueue(track)}>
        {queued ? <Check size={17} /> : <ListPlus size={18} />}
      </button>}
      <TrackMenu track={track} historyEntry={historyEntry} />
    </div>
  </li>
}

function Shelf({ row, heard, currentId, playing, busy, room, roomBusy, onPlay, playAll, onQueue, canQueueTrack, inQueue, select }) {
  const { title, subtitle, tracks, id } = row
  const ranked = id === 'picks'
  const Song = ranked ? VibeSongRow : SongCover
  const markPlaying = index => {
    if (room) return
    select(ranked || id === 'suggested' ? { shelf: id, id: tracks[index].id, index } : null)
  }
  const rail = useRef(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  useEffect(() => {
    const el = rail.current
    if (ranked) return
    const measure = () => {
      const start = el.scrollLeft <= 1
      const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 1
      setEdges(old => old.start === start && old.end === end ? old : { start, end })
    }
    measure()
    const observer = typeof ResizeObserver === 'function' ? new ResizeObserver(measure) : null
    observer?.observe(el)
    el.addEventListener('scroll', measure)
    return () => {
      observer?.disconnect()
      el.removeEventListener('scroll', measure)
    }
  }, [ranked, tracks.length])
  const move = direction => rail.current.scrollBy({ left: direction * rail.current.clientWidth * 0.85 })
  return <section className="vh-shelf" data-shelf={id} aria-label={title}>
    <div className="vh-head">
      <div className="vh-heading">
        <h2 title={title}>{id === 'suggested' && <Sparkles size={21} aria-hidden="true" />}{title}</h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {playAll && tracks.length > 1 && <button type="button" className="vh-all"
        aria-label={'Play all ' + title} onClick={() => { markPlaying(0); playAll(tracks) }}>
        <Play size={13} fill="currentColor" />Play all
      </button>}
      {(!edges.start || !edges.end) && <div className="vh-arrows">
        <button type="button" disabled={edges.start} aria-label={'Previous ' + title} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <button type="button" disabled={edges.end} aria-label={'Next ' + title} onClick={() => move(1)}><ChevronRight size={18} /></button>
      </div>}
    </div>
    <ol className={ranked ? 'vh-picks' : 'vh-rail'} ref={rail}>
      {tracks.map((track, index) => {
        const current = track.id === currentId
        const historyEntry = heard.has(track.id)
        return <Song key={track.id} track={track} rank={index + 1} historyEntry={historyEntry}
          current={current || room?.track_id === track.id} playing={current && playing} busy={current && busy}
          room={room} roomBusy={roomBusy} queued={inQueue.has(track.id)}
          onQueue={canQueueTrack(track) ? onQueue : null}
          onPlay={() => {
            markPlaying(index)
            onPlay(track, tracks, historyEntry)
          }} />
      })}
    </ol>
  </section>
}

export default function VibeHome({ catalogue, history, youtubeEnabled, closing, explore, ...player }) {
  const { tracks, more, loading } = catalogue
  const [selection, select] = useState(null)
  const profile = useMemo(() => listeningProfile(history.plays, tracks, history.tracks),
    [history.plays, history.tracks, tracks])
  const extra = useVibeMatches(more && !closing && !history.loading ? profile.query : null, youtubeEnabled)
  const selected = selection?.id === player.currentId ? selection : null
  const rows = useMemo(() => homeSections(tracks, extra.tracks, profile, selected),
    [tracks, extra.tracks, profile, selected])
  const fresh = rows.filter(row => row.id === 'suggested' || row.id === 'picks')
    .flatMap(row => row.tracks).filter(track => !profile.heard.has(track.id)).length
  useFillMatches(extra, fresh, 12)
  const playSong = (track, shelf, historyEntry) => {
    // Play All follows the visible shelf. Single-song playback continues with
    // compatible recommendations, including when the last card was tapped.
    const similar = relatedTracks(track, [...shelf, ...tracks, ...extra.tracks])
    const prior = shelf.slice(0, shelf.indexOf(track))
    const earlier = new Set(prior.map(item => item.id))
    const next = similar.filter(item => !earlier.has(item.id)).slice(0, 12)
    player.onPlay(track, [...prior, track, ...next], historyEntry)
  }
  if (loading || history.loading || (extra.loading && rows.length < 2)) {
    return <div className="vh-shelf" aria-busy="true" aria-label="Finding songs">
      <div className="vh-heading"><h2>Suggested Songs</h2></div>
      <div className="vh-rail">{Array.from({ length: 6 }, (_, i) => <div className="vh-cover vd-loading" key={i} />)}</div>
    </div>
  }
  return <div className="vh-home">
    {rows.map(row => <Shelf key={row.id} row={row} heard={profile.heard} select={select} {...player} onPlay={playSong} />)}
    {!rows.length && <p role="status">No matching songs yet.</p>}
    {(history.error || extra.error) && <button type="button" className="vh-all" onClick={history.error ? history.retry : extra.loadMore}>
      Retry suggestions
    </button>}
    {extra.more && !extra.loading && !extra.error && fresh < 12 &&
      <button type="button" className="vh-all" onClick={extra.loadMore}>Find more suggestions</button>}
    <button className="vh-explore" type="button" onClick={explore}>Explore all music <ArrowRight size={17} /></button>
  </div>
}
