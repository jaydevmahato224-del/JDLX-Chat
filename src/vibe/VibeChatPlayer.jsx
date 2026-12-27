import { lazy, memo, Suspense, useEffect, useId, useRef, useState } from 'react'
import { Headphones, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import { registerVibeOverlay } from './vibeNavHelpers'
import { openMusic, useSocial } from './socialStore'
import { useVibeCatalogueState, useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { formatSeconds } from './vibeHelpers'
import PageLoader from '../components/CircularLoader'

const PlayerSheet = lazy(() => import('./VibePlayerSheet'))

// The full player belongs outside the scrolling and transformed chat panes.
export function VibeChatSheet({ isLight, dismissRef, onTogether }) {
  const { currentTrack, sheetOpen } = useVibeCatalogueState()
  const visible = Boolean(currentTrack && sheetOpen)
  useEffect(() => {
    if (!visible) return
    return registerVibeOverlay(dismissRef, () => {
      vibePlayer.setSheetOpen(false)
      return true
    })
  }, [visible, dismissRef])
  if (!visible) return null
  return <Suspense fallback={<PageLoader isDark={!isLight} label="Opening player…" overlay zIndexClass="z-[60]" />}><PlayerSheet isLight={isLight} onTogether={onTogether} /></Suspense>
}

// The reflective disc is also the loading and broken-cover fallback.
const Disc = memo(function Disc({ cover, playing }) {
  const [failed, setFailed] = useState(null)
  return (
    <span className="vcd-disc" data-spinning={playing} aria-hidden="true">
      {cover && failed !== cover && (
        <img key={cover} alt="" src={cover} referrerPolicy="no-referrer" draggable={false}
          onError={() => setFailed(cover)} />
      )}
    </span>
  )
})

function ChatControls({ track, room, isLight, placement, dismissRef, onTogether }) {
  const { status, currentTime, duration, error, isRefreshingUrl, currentIndex, queue } = useVibePlayerState()
  const connection = useSocial(s => s.connection)
  const [expanded, setExpanded] = useState(false)
  const root = useRef(null)
  const toggle = useRef(null)
  const panelId = useId()
  const playing = status === 'playing'
  const busy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const retry = status === 'error'
  const title = track?.title || 'Listen Together'
  const time = duration > 0 ? Math.max(0, Math.min(currentTime, duration)) : 0
  const progress = duration > 0 ? time / duration : 0

  useEffect(() => {
    if (!expanded) return
    const outside = event => {
      if (!root.current?.contains(event.target)) setExpanded(false)
    }
    const collapse = () => {
      setExpanded(false)
      toggle.current?.focus({ preventScroll: true })
      return true
    }
    const onKey = event => {
      if (event.key !== 'Escape') return
      event.stopPropagation()
      collapse()
    }
    // Observe the first tap without swallowing the action underneath it.
    document.addEventListener('pointerdown', outside, true)
    document.addEventListener('click', outside, true)
    document.addEventListener('focusin', outside, true)
    document.addEventListener('keydown', onKey, true)
    const unregister = registerVibeOverlay(dismissRef, collapse)
    return () => {
      document.removeEventListener('pointerdown', outside, true)
      document.removeEventListener('click', outside, true)
      document.removeEventListener('focusin', outside, true)
      document.removeEventListener('keydown', onKey, true)
      unregister()
    }
  }, [expanded, dismissRef])

  return (
    <div className="vcd-slot" data-placement={placement} data-theme={isLight ? 'light' : 'dark'}>
      <div ref={root} className="vcd" data-expanded={expanded} role="region" aria-label="JDLX Vibe">
        <button type="button" ref={toggle} className="vcd-toggle"
          aria-label={`${expanded ? 'Minimize' : 'Show'} music controls for ${title}`}
          aria-expanded={expanded} aria-controls={panelId} onClick={() => setExpanded(value => !value)}>
          <svg viewBox="0 0 44 44" aria-hidden="true" className="vcd-ring">
            <circle cx="22" cy="22" r="20" pathLength="100" strokeDasharray="100"
              strokeDashoffset={100 - progress * 100} />
          </svg>
          <Disc playing={playing} cover={track?.cover_url} />
        </button>
        <div className="vcd-panel" id={panelId} inert={!expanded}>
          {room ? (
            <button type="button" className="vcd-room" onClick={() => openMusic('room')}>
              <Headphones size={19} aria-hidden="true" />
              <span><strong>{title}</strong><small>Listen Together · {connection}</small></span>
              Open
            </button>
          ) : (
            <>
              <div className="vcd-info">
                <button type="button" className="vcd-title" onClick={() => vibePlayer.setSheetOpen(true)}
                  title={[title, track.artist_name].filter(Boolean).join(' · ')}
                  aria-label={`Open player for ${title}`}>
                  <span className="vcd-wave" data-playing={playing} aria-hidden="true"><i /><i /><i /></span>
                  <strong key={track.id}>{title}</strong>
                </button>
                {error ? <small role="status" title={error}>{error}</small> : (
                  <label className="vcd-time">
                    {formatSeconds(time)}
                    <input type="range" min="0" max={duration || 1} step="0.5" value={time}
                      aria-label="Seek playback position" disabled={!duration}
                      aria-valuetext={`${formatSeconds(time)} of ${formatSeconds(duration)}`}
                      style={{ '--played': `${progress * 100}%` }}
                      onChange={event => vibePlayer.seekTo(Number(event.target.value))} />
                    <span>{formatSeconds(duration)}</span>
                  </label>
                )}
              </div>
              <button type="button" className="vcd-skip" aria-label="Previous track"
                disabled={currentIndex <= 0 && time <= 3} onClick={() => vibePlayer.playPrevious()}>
                <SkipBack size={17} aria-hidden="true" />
              </button>
              <button type="button" className="vcd-play"
                aria-label={retry ? 'Retry playback' : playing ? 'Pause' : 'Play'}
                onClick={() => retry ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause()}>
                {busy ? <Loader2 size={19} className="jdlx-vibe-spin" aria-hidden="true" /> :
                  retry ? <RotateCcw size={18} aria-hidden="true" /> :
                  playing ? <Pause size={17} aria-hidden="true" /> : <Play size={17} aria-hidden="true" />}
              </button>
              <button type="button" className="vcd-skip" aria-label="Next track"
                disabled={currentIndex + 1 >= queue.length} onClick={() => vibePlayer.playNext()}>
                <SkipForward size={17} aria-hidden="true" />
              </button>
              {expanded && onTogether && !track.social && (
                <button type="button" className="vcd-together" aria-haspopup="dialog" onClick={() => {
                  setExpanded(false)
                  onTogether()
                }}>
                  <Headphones size={16} /> Vibe Together
                </button>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function VibeChatPlayer({ isLight, placement, hidden, dismissRef, onTogether }) {
  const { currentTrack, sheetOpen } = useVibeCatalogueState()
  const room = useSocial(s => s.room)
  if (room?.mode === 'together') return null
  if (!room && !currentTrack) return null
  // Solo YouTube tracks use the single persistent VibeYouTubeHost (plus header pill).
  if (!room && currentTrack?.playback_provider === 'youtube') return null
  // Keep the overflow menu anchored to the same button while it is open.
  if (hidden || sheetOpen) {
    return placement === 'header' ? <div className="vcd-slot" aria-hidden="true" /> : null
  }
  return <ChatControls track={room ? room.track : currentTrack} room={room} isLight={isLight}
    placement={placement} dismissRef={dismissRef} onTogether={onTogether} />
}

export default memo(VibeChatPlayer)
