import { useSocial, openMusic } from './socialStore'
import { memo, useRef } from 'react'
import { AlertCircle, ChevronUp, Headphones, Loader2, Pause, Play, RotateCcw, SkipBack, SkipForward } from 'lucide-react'
import VibeArtwork from './VibeArtwork'
import { formatDisplayArtist, formatSeconds } from './vibeHelpers'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'

/**
 * Floating mini-player docked above the shared bottom navigation.
 * Online streaming only — intentionally provides no download or offline actions.
 */
function VibeMiniPlayer({ isLight = false }) {
  const { currentTrack, status, currentTime, duration, error, offline, isRefreshingUrl, queue, currentIndex } =
    useVibePlayerState()

  const room = useSocial(s => s.room)
  const connection = useSocial(s => s.connection)
  const bar = useRef(null)
  const lastTap = useRef(null)
  const expand = () => vibePlayer.setSheetOpen(true, {
    bounds: bar.current.getBoundingClientRect(),
    artwork: bar.current.querySelector('.jdlx-vibe-art')?.getBoundingClientRect(),
  })
  const tap = event => {
    // Some WebViews emit two single clicks for a double-tap. Keyboard and
    // assistive activation have detail 0 and should work on the first press.
    const previous = lastTap.current
    if (event.detail === 0 || event.detail === 2 ||
        (previous?.id === currentTrack.id && event.timeStamp - previous.time < 350 &&
          Math.hypot(event.clientX - previous.x, event.clientY - previous.y) < 32)) {
      lastTap.current = null
      expand()
    } else {
      lastTap.current = { id: currentTrack.id, time: event.timeStamp, x: event.clientX, y: event.clientY }
    }
  }
  if (room?.mode === 'together') return null
  if (room) return (
    <div className="jdlx-vibe-mini-anchor" data-theme={isLight ? 'light' : 'dark'}>
      <button type="button" className="jdlx-vibe-mini vs-room-mini" onClick={() => openMusic('room')}>
        <VibeArtwork src={room.track?.cover_url} size="mini" />
        <span className="vs-copy">
          <strong>{room.track?.title || 'Choose a song'}</strong>
          <small>Listen Together · {connection}</small>
        </span>
        <span className="jdlx-vibe-mini-room-cta">
          <Headphones size={13} aria-hidden="true" />
          <span>Open</span>
        </span>
      </button>
    </div>
  )
  if (!currentTrack && queue.length) return (
    <div className="jdlx-vibe-mini-anchor" data-theme={isLight ? 'light' : 'dark'}>
      <button type="button" className="jdlx-vibe-mini vd-pending" onClick={() => vibePlayer.openTrack(queue[0], queue)} disabled={offline}>
        <VibeArtwork src={queue[0].cover_url} title={queue[0].title} size="mini" />
        <span className="vs-copy">
          <strong>Play queue</strong>
          <small>{offline ? 'Connect to play' : `Next: ${queue[0].title}`}</small>
        </span>
        <span className="jdlx-vibe-mini-play" aria-hidden="true"><Play size={16} fill="currentColor" /></span>
      </button>
    </div>
  )
  if (!currentTrack) return null
  if (currentTrack.playback_provider === 'youtube') return null

  const isBusy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const isPlaying = status === 'playing'
  const isError = status === 'error'
  const safeDuration = duration > 0 ? duration : 0
  const safeCurrent = safeDuration > 0 ? Math.min(safeDuration, Math.max(0, currentTime)) : 0
  const progress = safeDuration > 0 ? Math.max(0, Math.min(1, safeCurrent / safeDuration)) : 0
  const hasPrev = currentIndex > 0 || safeCurrent > 3
  const hasNext = currentIndex + 1 < queue.length

  return (
    <div
      className="jdlx-vibe-mini-anchor"
      data-theme={isLight ? 'light' : 'dark'}
      role="region"
      aria-label="Now playing mini player"
    >
      <div ref={bar} className="jdlx-vibe-mini" data-error={isError || Boolean(error)} data-playing={isPlaying}>
        <div className="jdlx-vibe-mini-progress-track" aria-hidden="true">
          <div
            className="jdlx-vibe-mini-progress-fill"
            style={{ transform: `scaleX(${progress.toFixed(4)})` }}
          />
        </div>

        <button
          type="button"
          className="jdlx-vibe-mini-info"
          aria-haspopup="dialog"
          title="Double-tap to open full player"
          onClick={tap}
          aria-label={`Open player for ${currentTrack.title}`}
        >
          <VibeArtwork src={currentTrack.cover_url} title={currentTrack.title} size="mini" active={isPlaying} />
          <span className="jdlx-vibe-mini-text">
            <span className="jdlx-vibe-mini-title" dir="auto">{currentTrack.title}</span>
            <span className="jdlx-vibe-mini-artist" data-error={Boolean(error)} dir="auto">
              {error ? (
                <>
                  <AlertCircle size={12} strokeWidth={2.2} aria-hidden="true" />
                  <span>{error}</span>
                </>
              ) : (
                <span>{formatDisplayArtist(currentTrack.artist_name)}</span>
              )}
            </span>
          </span>
        </button>

        {safeDuration > 0 && !error && (
          <span className="jdlx-vibe-mini-time" aria-hidden="true">
            {formatSeconds(safeCurrent)} / {formatSeconds(safeDuration)}
          </span>
        )}

        <div className="jdlx-vibe-mini-actions">
          <button
            type="button"
            className="jdlx-vibe-mini-icon-btn jdlx-vibe-mini-prev"
            onClick={() => vibePlayer.playPrevious()}
            disabled={!hasPrev}
            aria-label="Previous track"
          >
            <SkipBack size={17} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="jdlx-vibe-mini-play"
            onClick={() => {
              if (isError) vibePlayer.retryCurrent()
              else vibePlayer.togglePlayPause()
            }}
            aria-label={isPlaying ? 'Pause' : isError ? 'Retry playback' : 'Play'}
          >
            {isBusy ? (
              <Loader2 size={18} strokeWidth={2.2} className="jdlx-vibe-spin" aria-hidden="true" />
            ) : isError ? (
              <RotateCcw size={17} strokeWidth={2.2} aria-hidden="true" />
            ) : isPlaying ? (
              <Pause size={17} fill="currentColor" strokeWidth={2} aria-hidden="true" />
            ) : (
              <Play size={17} fill="currentColor" strokeWidth={2} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="jdlx-vibe-mini-icon-btn"
            onClick={() => vibePlayer.playNext()}
            disabled={!hasNext}
            aria-label="Next track"
          >
            <SkipForward size={17} strokeWidth={2} aria-hidden="true" />
          </button>

          <button
            type="button"
            className="jdlx-vibe-mini-icon-btn jdlx-vibe-mini-expand"
            onClick={expand}
            aria-label="Expand player and queue"
            title="Open full player"
          >
            <ChevronUp size={18} strokeWidth={2.1} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}

export default memo(VibeMiniPlayer)
