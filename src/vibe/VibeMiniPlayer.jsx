import { useSocial, openMusic } from './socialStore'
import { memo } from 'react'
import { Loader2, Pause, Play, SkipForward } from 'lucide-react'
import VibeArtwork from './VibeArtwork'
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
  if (room?.mode === 'together') return null
  if (room) return (
    <div className="jdlx-vibe-mini-anchor" data-theme={isLight ? 'light' : 'dark'}>
      <button type="button" className="jdlx-vibe-mini vs-room-mini" onClick={() => openMusic('room')}>
        <VibeArtwork src={room.track?.cover_url} size="mini" />
        <span className="vs-copy"><strong>{room.track?.title || 'Choose a song'}</strong>
          <small>Listen Together · {connection}</small></span>
        <span>Open</span>
      </button>
    </div>
  )
  if (!currentTrack && queue.length) return (
    <div className="jdlx-vibe-mini-anchor" data-theme={isLight ? 'light' : 'dark'}>
      <button type="button" className="jdlx-vibe-mini vd-pending" onClick={() => vibePlayer.playNext()} disabled={offline}>
        <VibeArtwork src={queue[0].cover_url} title={queue[0].title} size="mini" />
        <span className="vs-copy"><strong>Play queue · {queue.length}</strong>
          <small>{offline ? 'Connect to play' : queue[0].title}</small></span>
        <span className="jdlx-vibe-mini-play"><Play size={16} fill="currentColor" /></span>
      </button>
    </div>
  )
  if (!currentTrack) return null
  if (currentTrack.playback_provider === 'youtube') return null

  const isBusy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const isPlaying = status === 'playing'
  const progress = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0
  const hasNext = currentIndex + 1 < queue.length

  return (
    <div
      className="jdlx-vibe-mini-anchor"
      data-theme={isLight ? 'light' : 'dark'}
      role="region"
      aria-label="Now playing mini player"
    >
      <div className="jdlx-vibe-mini">
        <div className="jdlx-vibe-mini-progress-track" aria-hidden="true">
          <div
            className="jdlx-vibe-mini-progress-fill"
            style={{ transform: `scaleX(${progress.toFixed(4)})` }}
          />
        </div>

        <button
          type="button"
          className="jdlx-vibe-mini-info"
          onClick={() => vibePlayer.setSheetOpen(true)}
          aria-label={`Open player for ${currentTrack.title}`}
        >
          <VibeArtwork src={currentTrack.cover_url} title={currentTrack.title} size="mini" active={isPlaying} />
          <span className="jdlx-vibe-mini-text">
            <span className="jdlx-vibe-mini-title">{currentTrack.title}</span>
            <span className="jdlx-vibe-mini-artist">
              {error ? error : currentTrack.artist_name}
            </span>
          </span>
        </button>

        <div className="jdlx-vibe-mini-actions">
          <button
            type="button"
            className="jdlx-vibe-mini-play"
            onClick={() => {
              if (status === 'error') vibePlayer.retryCurrent()
              else vibePlayer.togglePlayPause()
            }}
            aria-label={isPlaying ? 'Pause' : status === 'error' ? 'Retry playback' : 'Play'}
          >
            {isBusy ? (
              <Loader2 size={18} strokeWidth={2.2} className="jdlx-vibe-spin" aria-hidden="true" />
            ) : isPlaying ? (
              <Pause size={18} strokeWidth={2.2} aria-hidden="true" />
            ) : (
              <Play size={18} strokeWidth={2.2} aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            className="jdlx-vibe-mini-icon-btn"
            onClick={() => vibePlayer.playNext()}
            disabled={!hasNext}
            aria-label="Next track"
          >
            <SkipForward size={18} strokeWidth={2} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  )
}

export default memo(VibeMiniPlayer)
