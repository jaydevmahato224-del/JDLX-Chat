import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight, Check, ChevronLeft, ChevronRight, ChevronUp, Headphones, ListPlus, Loader2, Play, Sparkles, Video,
  AudioLines, BookOpen, CloudRain, Flame, Guitar, Heart, Mic2, Moon, Sun, Waves,
} from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { activeMood } from '../utils/dailyMood'
import { TrackMenu } from './MusicCard'
import VibeArtwork from './VibeArtwork'
import VibeSongRow from './VibeSongRow'
import {
  defaultMusicMood, homeSections, listeningProfile, moodTracks, MUSIC_MOODS, recording, relatedTracks,
} from './homeRecommendations'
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

function Shelf({ row, heard, currentId, playing, busy, room, roomBusy, onPlay, playAll, onQueue, canQueueTrack,
  inQueue, select, children, more }) {
  const { title, subtitle, id, allTracks } = row
  const [expanded, setExpanded] = useState(false)
  const expandable = allTracks?.length > row.tracks.length
  const showAll = expanded && expandable
  const tracks = showAll ? allTracks : row.tracks
  const ranked = id === 'picks'
  const list = ranked || showAll
  const Song = list ? VibeSongRow : SongCover
  const markPlaying = index => {
    if (room) return
    select(ranked || id === 'suggested' ? { shelf: id, id: tracks[index].id, index } : null)
  }
  const rail = useRef(null)
  const [edges, setEdges] = useState({ start: true, end: true })
  useEffect(() => {
    const el = rail.current
    if (list || !el) return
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
  }, [list, tracks.length, row.mood])
  const move = direction => rail.current.scrollBy({ left: direction * rail.current.clientWidth * 0.85 })
  return <section className="vh-shelf" data-shelf={id} aria-label={title}>
    <div className="vh-head">
      <div className="vh-heading">
        <h2 title={title}>
          {id === 'suggested' && <Sparkles size={21} aria-hidden="true" />}
          {id === 'mood' && <AudioLines size={21} aria-hidden="true" />}
          {title}
        </h2>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {playAll && tracks.length > 1 && <button type="button" className="vh-all"
        aria-label={'Play all ' + title} onClick={() => { markPlaying(0); playAll(tracks) }}>
        <Play size={13} fill="currentColor" />Play all
      </button>}
      {!list && tracks.length > 0 && (!edges.start || !edges.end) && <div className="vh-arrows">
        <button type="button" disabled={edges.start} aria-label={'Previous ' + title} onClick={() => move(-1)}><ChevronLeft size={18} /></button>
        <button type="button" disabled={edges.end} aria-label={'Next ' + title} onClick={() => move(1)}><ChevronRight size={18} /></button>
      </div>}
    </div>
    {children}
    {tracks.length > 0 && <ol key={row.mood} className={list ? 'vh-picks' : 'vh-rail'} ref={rail}>
      {tracks.map((track, index) => {
        const current = track.id === currentId
        const historyEntry = heard.has(track.id)
        return <Song key={track.id} track={track} rank={ranked ? index + 1 : undefined} historyEntry={historyEntry}
          current={current || room?.track_id === track.id} playing={current && playing} busy={current && busy}
          room={room} roomBusy={roomBusy} queued={inQueue.has(track.id)}
          onQueue={canQueueTrack(track) ? onQueue : null}
          onPlay={() => {
            markPlaying(index)
            onPlay(track, tracks, historyEntry)
          }} />
      })}
    </ol>}
    {(expandable || more) && <div className="vh-shelf-more">
      {expandable && <button type="button" className="vh-all" aria-expanded={showAll}
        onClick={event => {
          if (showAll) event.currentTarget.closest('section')?.scrollIntoView({ block: 'start' })
          setExpanded(!showAll)
        }}>
        {showAll ? 'Show less' : 'See all suggestions'}
        {showAll ? <ChevronUp size={15} /> : <ArrowRight size={15} />}
      </button>}
      {(showAll || !expandable) && more}
    </div>}
  </section>
}

const moodIcons = { chill: Waves, lofi: Moon, romantic: Heart, focus: BookOpen, happy: Sun,
  sad: CloudRain, party: Flame, rap: Mic2, heavy: Guitar }

function MoodShelf({ profile, candidates, visible, youtubeEnabled, canFetch, ...player }) {
  const myMood = useChatStore(s => s.featureFlags?.mood_connect === false ? null : s.myMood)
  const [choice, setChoice] = useState(null)
  const filters = useRef(null)
  const automatic = defaultMusicMood(profile, activeMood(myMood)?.mood_key, candidates)
  const mood = MUSIC_MOODS.find(item => item.id === (choice || automatic))
  useEffect(() => {
    const bar = filters.current
    const active = bar?.querySelector('[aria-pressed=true]')
    if (active) bar.scrollLeft = active.offsetLeft - (bar.clientWidth - active.offsetWidth) / 2
  }, [mood])
  const local = useMemo(() => moodTracks(mood.id, candidates, profile, visible),
    [mood, candidates, profile, visible])
  const matches = useVibeMatches(canFetch && local.length < 8 ? mood.query : null, youtubeEnabled)
  const songs = useMemo(() => matches.tracks.length
    ? moodTracks(mood.id, [...local, ...matches.tracks], profile, visible) : local,
  [mood, local, matches.tracks, profile, visible])
  useFillMatches(matches, songs.length, 6)
  const row = { id: 'mood', mood: mood.id, title: 'According to Your Mood', tracks: songs.slice(0, 8) }
  return <Shelf {...player} row={row} heard={profile.heard}
    more={matches.error ? <button type="button" className="vh-all" onClick={matches.loadMore}>Retry mood songs</button>
      : matches.more && !matches.loading && !songs.length && <button type="button" className="vh-all" onClick={matches.loadMore}>Find more matches</button>}>
    <div ref={filters} className="vh-moods" role="group" aria-label="Music mood">
      {MUSIC_MOODS.map(item => {
        const Icon = moodIcons[item.id]
        return <button key={item.id} type="button" aria-pressed={item === mood} data-mood={item.id}
          onClick={() => setChoice(item.id === automatic ? null : item.id)}>
          <Icon size={16} aria-hidden="true" />{item.label}
        </button>
      })}
    </div>
    {!songs.length && <p role="status" className="vh-mood-status">
      {matches.loading ? 'Finding songs…' : matches.error ? 'Could not load mood songs.'
        : `No ${mood.label} matches here yet. Try another mood.`}
    </p>}
  </Shelf>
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
  const candidates = useMemo(() => [...tracks, ...extra.tracks, ...history.tracks],
    [tracks, extra.tracks, history.tracks])
  const visible = useMemo(() => new Set(rows.flatMap(row => row.tracks.map(recording))), [rows])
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
  if (loading || history.loading || (extra.loading && !rows.length)) {
    return <div className="vh-shelf" aria-busy="true" aria-label="Finding songs">
      <div className="vh-heading"><h2>Suggested Songs</h2></div>
      <div className="vh-rail">{Array.from({ length: 6 }, (_, i) => <div className="vh-cover vd-loading" key={i} />)}</div>
    </div>
  }
  const findMore = extra.more && !extra.loading && !extra.error &&
    <button type="button" className="vh-all" onClick={extra.loadMore}>Find more suggestions</button>
  const shelves = rows.map(row => (
    <Shelf key={row.id} row={row} heard={profile.heard} {...player} select={select} onPlay={playSong}
      more={row.id === 'suggested' && findMore} />
  ))
  const insertAt = rows.filter(row => row.id === 'suggested' || row.id === 'picks').length
  shelves.splice(insertAt, 0, <MoodShelf key="mood" {...player} select={select} profile={profile}
    candidates={candidates} visible={visible} youtubeEnabled={youtubeEnabled} canFetch={more && !closing} />)
  const failed = history.error && history.hasHistory && !profile.listens.length
  return <div className="vh-home">
    {failed
      ? <p role="status">Your listening history could not be loaded. Retry or explore all music.</p>
      : shelves}
    {!rows.length && !history.error && !extra.error && <p role="status">No matching songs yet.</p>}
    {extra.loading && <p role="status">Finding more songs…</p>}
    {(history.error || extra.error) && <button type="button" className="vh-all" onClick={history.error ? history.retry : extra.loadMore}>
      Retry suggestions
    </button>}
    {!rows.some(row => row.id === 'suggested') && findMore}
    <button className="vh-explore" type="button" onClick={explore}>Explore all music <ArrowRight size={17} /></button>
  </div>
}
