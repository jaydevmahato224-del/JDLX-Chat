import { useMemo, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, Headphones, Loader2, Pause, Play, Sparkles } from 'lucide-react'
import { spotlightTracks } from './catalogue'
import { formatDurationMs, getCategoryDisplayLabel } from './vibeHelpers'
import { HeartButton } from './MusicCard'
import VibeArtwork from './VibeArtwork'

// The carousel never starts audio by itself. A swipe only changes the selection.
export default function VibeSpotlight({ tracks, currentId, playing, busy, onPlay, room, favourites }) {
  const picks = useMemo(() => spotlightTracks(tracks), [tracks])
  const [index, setIndex] = useState(0)
  const start = useRef(null)
  if (!picks.length) return null
  const active = index % picks.length
  const track = picks[active]
  const current = track.id === currentId
  const showPause = current && playing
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
  return <section className="vd-spot" aria-label="Track spotlight" aria-roledescription="carousel"
    data-colour={active} onTouchStart={touchStart} onTouchEnd={touchEnd}
    onTouchCancel={() => { start.current = null }}>
    <div className="vd-ripples" aria-hidden="true" />
    <div key={track.id} className="vd-feature">
      <div className="vd-turntable" aria-hidden="true">
        <div className="vd-vinyl" data-playing={showPause}><div className="vd-label" /></div>
        <div className="vd-sleeve"><VibeArtwork title={track.title} src={track.cover_url} size="spot" /></div>
      </div>
      <div className="vd-spot-copy">
        <span className="vd-kicker"><Sparkles size={15} fill="currentColor" /> Spotlight</span>
        <div aria-live="polite" aria-atomic="true">
          <h2 title={track.title} dir="auto">{track.title}</h2>
          <div className="vd-byline"><span dir="auto">{track.artist_name}</span>
            <span>{getCategoryDisplayLabel(track.region_tag, track.genre)}</span>
            {track.duration_ms > 0 && <span>{formatDurationMs(track.duration_ms)}</span>}</div>
        </div>
        <div className="vd-spot-actions">
          <button type="button" className="vd-primary" onClick={() => onPlay(track)}>
            {room ? <Headphones size={18} /> : current && busy ? <Loader2 size={18} className="jdlx-vibe-spin" />
              : showPause ? <Pause size={16} fill="currentColor" /> : <Play size={16} fill="currentColor" />}
            {room ? 'Details' : showPause ? 'Pause' : current && busy ? 'Loading' : 'Play now'}
          </button>
          {favourites && <HeartButton id={track.id} />}
        </div>
      </div>
    </div>
    {picks.length > 1 && <div className="vd-carousel-controls">
      <div className="vd-dots" aria-label={`Track ${active + 1} of ${picks.length}`}>
        {picks.map((pick, n) => <span key={pick.id} data-current={active === n} />)}
      </div>
      <button type="button" aria-label="Previous spotlight" onClick={() => move(-1)}><ArrowLeft size={18} /></button>
      <button type="button" aria-label="Next spotlight" onClick={() => move(1)}><ArrowRight size={18} /></button>
    </div>}
  </section>
}
