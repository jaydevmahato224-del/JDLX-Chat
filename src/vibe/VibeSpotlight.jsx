import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Check, Headphones, ListPlus, Loader2, Pause, Play, Sparkles, Video } from 'lucide-react'
import { spotlightTracks } from './catalogue'
import { formatDurationMs, getCategoryDisplayLabel } from './vibeHelpers'
import { HeartButton } from './MusicCard'
import VibeArtwork from './VibeArtwork'

// The carousel never starts audio by itself. A swipe only changes the selection.
export default function VibeSpotlight({
  tracks,
  currentId,
  playing,
  busy,
  onPlay,
  onPause = () => {},
  room,
  favourites,
  inQueueIds,
  onQueue,
  canQueueTrack,
  roomBusy = false,
}) {
  const picks = useMemo(() => spotlightTracks(tracks), [tracks])
  const [index, setIndex] = useState(0)
  const start = useRef(null)
  if (!picks.length) return null
  const active = index % picks.length
  const track = picks[active]
  const current = track.id === currentId
  const showPause = current && playing
  const isYouTube = track.playback_provider === 'youtube'
  const queued = Boolean(inQueueIds?.has?.(track.id))
  const move = direction => setIndex(i => (i + direction + picks.length) % picks.length)

  const touchStart = event => {
    start.current = event.touches.length === 1 && !event.target.closest('button') ? event.touches[0] : null
  }
  const touchEnd = event => {
    const origin = start.current
    start.current = null
    if (!origin || event.touches.length) return
    const dx = event.changedTouches[0].clientX - origin.clientX
    const dy = event.changedTouches[0].clientY - origin.clientY
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.5) move(dx < 0 ? 1 : -1)
  }
  const onKeyDown = event => {
    if (picks.length <= 1 || event.target.closest?.('input,textarea,select')) return
    if (event.key === 'ArrowRight') {
      event.preventDefault()
      move(1)
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault()
      move(-1)
    }
  }

  return <section className="vd-spot" aria-label="Track spotlight" aria-roledescription="carousel"
    data-colour={active} onTouchStart={touchStart} onTouchEnd={touchEnd}
    onTouchCancel={() => { start.current = null }} onKeyDown={onKeyDown}>
    <div className="vd-ripples" aria-hidden="true" />
    <div key={track.id} className="vd-feature">
      <div className="vd-spot-copy">
        <div className="vd-kicker-row">
          <span className="vd-kicker">
            <Sparkles size={13} fill="currentColor" aria-hidden="true" />
            <span>{track.is_featured ? 'Featured' : 'Spotlight'}</span>
          </span>
          {showPause && (
            <span className="vd-spot-chip vd-spot-chip--live">
              <i aria-hidden="true" /> Now playing
            </span>
          )}
          {isYouTube && (
            <span className="vd-spot-chip">
              <Video size={11} aria-hidden="true" /> Video
            </span>
          )}
        </div>
        <div aria-live="polite" aria-atomic="true">
          <h2 title={track.title} dir="auto">
            <button type="button" onClick={() => onPlay(track)}>{track.title}</button>
          </h2>
          <div className="vd-byline">
            <span dir="auto">{track.artist_name}</span>
            <span>{getCategoryDisplayLabel(track.region_tag, track.genre)}</span>
            {track.duration_ms > 0 && <span>{formatDurationMs(track.duration_ms)}</span>}
          </div>
        </div>
        <div className="vd-spot-actions">
          <button type="button" className="vd-primary" onClick={() => showPause && !room ? onPause() : onPlay(track)}>
            {room ? <Headphones size={17} /> : current && busy ? <Loader2 size={17} className="jdlx-vibe-spin" />
              : showPause ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
            <span>{room ? 'Details' : showPause ? 'Pause' : current && busy ? 'Loading' : 'Play now'}</span>
          </button>
          {onQueue && (!canQueueTrack || canQueueTrack(track)) && (
            <button type="button" className="vd-spot-icon" data-added={queued}
              disabled={queued || roomBusy}
              onClick={() => onQueue(track)}
              title={queued ? 'In queue' : room ? 'Add to room queue' : 'Add to queue'}
              aria-label={queued ? `${track.title} is in queue` : `Add ${track.title} to queue`}>
              {queued ? <Check size={17} /> : <ListPlus size={18} />}
            </button>
          )}
          {favourites && <HeartButton id={track.id} />}
        </div>
      </div>

      <div className="vd-turntable" aria-hidden="true" onClick={() => onPlay(track)}>
        <div className="vd-vinyl" data-playing={showPause}><div className="vd-label" /></div>
        <div className="vd-sleeve"><VibeArtwork title={track.title} src={track.cover_url} size="spot" /></div>
      </div>
    </div>

    {picks.length > 1 && <div className="vd-carousel-controls">
      <div className="vd-dots" role="tablist" aria-label="Choose spotlight track">
        {picks.map((pick, n) => (
          <button key={pick.id} type="button" role="tab"
            aria-selected={active === n}
            aria-label={`Show spotlight for ${pick.title}`}
            data-current={active === n}
            onClick={() => setIndex(n)} />
        ))}
      </div>
      <div className="vd-arrows">
        <button type="button" aria-label="Previous spotlight" onClick={() => move(-1)}><ArrowLeft size={16} /></button>
        <button type="button" aria-label="Next spotlight" onClick={() => move(1)}><ArrowRight size={16} /></button>
      </div>
    </div>}
  </section>
}
