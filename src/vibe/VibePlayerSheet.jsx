import { TrackMenu } from './MusicCard'
import { memo, useEffect, useState } from 'react'
import {
  ChevronDown,
  ExternalLink,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  SkipBack,
  SkipForward,
  Trash2,
  WifiOff,
  X,
} from 'lucide-react'
import VibeArtwork from './VibeArtwork'
import { formatDurationMs, formatSeconds, getCategoryDisplayLabel } from './vibeApi'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'

/**
 * Full-screen/bottom-sheet player with interactive seek bar, queue manager,
 * verified license attribution, and explicit online-only streaming state.
 */
function VibePlayerSheet({ isLight = false }) {
  const {
    sheetOpen,
    currentTrack,
    queue,
    currentIndex,
    status,
    currentTime,
    duration,
    error,
    offline,
    isRefreshingUrl,
  } = useVibePlayerState()

  const [tab, setTab] = useState('player') // player | queue

  useEffect(() => {
    if (!sheetOpen) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        vibePlayer.setSheetOpen(false)
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [sheetOpen])

  useEffect(() => {
    if (!sheetOpen) setTab('player')
  }, [sheetOpen])

  if (!sheetOpen || !currentTrack) return null

  const isBusy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const isPlaying = status === 'playing'
  const safeDuration = duration > 0 ? duration : 0
  const safeCurrent = safeDuration > 0 ? Math.min(safeDuration, Math.max(0, currentTime)) : 0
  const hasPrev = currentIndex > 0 || safeCurrent > 3
  const hasNext = currentIndex + 1 < queue.length

  return (
    <div
      className="jdlx-vibe-sheet-backdrop"
      data-theme={isLight ? 'light' : 'dark'}
      onClick={(event) => {
        if (event.target === event.currentTarget) vibePlayer.setSheetOpen(false)
      }}
    >
      <div
        className="jdlx-vibe-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="jdlx-vibe-sheet-title"
      >
        <div className="jdlx-vibe-sheet-topbar">
          <button
            type="button"
            className="jdlx-vibe-icon-btn"
            onClick={() => vibePlayer.setSheetOpen(false)}
            aria-label="Minimize player"
          >
            <ChevronDown size={20} strokeWidth={2.2} />
          </button>

          <div className="jdlx-vibe-sheet-switch" role="tablist" aria-label="Player view">
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'player'}
              className="jdlx-vibe-sheet-tab"
              data-active={tab === 'player' ? 'true' : 'false'}
              onClick={() => setTab('player')}
            >
              Now Playing
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'queue'}
              className="jdlx-vibe-sheet-tab"
              data-active={tab === 'queue' ? 'true' : 'false'}
              onClick={() => setTab('queue')}
            >
              <ListMusic size={14} strokeWidth={2} aria-hidden="true" />
              <span>Queue ({queue.length})</span>
            </button>
          </div>

          <button
            type="button"
            className="jdlx-vibe-icon-btn"
            onClick={() => vibePlayer.stopAndReset()}
            aria-label="Stop and close player"
            title="Stop playback"
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>

        {tab === 'player' ? (
          <div className="jdlx-vibe-sheet-body">
            <div className="jdlx-vibe-hero-wrap">
              <VibeArtwork
                src={currentTrack.cover_url}
                title={currentTrack.title}
                size="hero"
                active={isPlaying}
              />
            </div>

            <div className="jdlx-vibe-sheet-meta">
              <span className="jdlx-vibe-policy-pill">
                {offline ? (
                  <>
                    <WifiOff size={12} strokeWidth={2} aria-hidden="true" />
                    <span>Offline</span>
                  </>
                ) : (
                  <>
                    <Radio size={12} strokeWidth={2} aria-hidden="true" />
                    <span>Online streaming only</span>
                  </>
                )}
              </span>

              <TrackMenu track={currentTrack} />
              <h2 id="jdlx-vibe-sheet-title" className="jdlx-vibe-sheet-title">
                {currentTrack.title}
              </h2>
              <p className="jdlx-vibe-sheet-artist">
                {currentTrack.artist_name} · {getCategoryDisplayLabel(currentTrack.region_tag, currentTrack.genre)}
              </p>
            </div>

            {error && (
              <div className="jdlx-vibe-sheet-error" role="alert">
                <span>{error}</span>
                <button
                  type="button"
                  className="jdlx-vibe-retry-inline"
                  onClick={() => vibePlayer.retryCurrent()}
                >
                  <RotateCcw size={13} strokeWidth={2.2} aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            )}

            <div className="jdlx-vibe-seek-wrap">
              <input
                type="range"
                className="jdlx-vibe-seek"
                min={0}
                max={safeDuration || 1}
                step={0.5}
                value={safeCurrent}
                disabled={safeDuration <= 0}
                aria-label="Seek playback position"
                onChange={(event) => vibePlayer.seekTo(Number(event.target.value))}
              />
              <div className="jdlx-vibe-seek-times">
                <span>{formatSeconds(safeCurrent)}</span>
                <span>{safeDuration > 0 ? formatSeconds(safeDuration) : formatDurationMs(currentTrack.duration_ms)}</span>
              </div>
            </div>

            <div className="jdlx-vibe-controls">
              <button
                type="button"
                className="jdlx-vibe-ctrl-secondary"
                onClick={() => vibePlayer.playPrevious()}
                disabled={!hasPrev}
                aria-label="Previous track"
              >
                <SkipBack size={22} strokeWidth={2} />
              </button>

              <button
                type="button"
                className="jdlx-vibe-ctrl-primary"
                onClick={() => {
                  if (status === 'error') vibePlayer.retryCurrent()
                  else vibePlayer.togglePlayPause()
                }}
                aria-label={isPlaying ? 'Pause' : status === 'error' ? 'Retry' : 'Play'}
              >
                {isBusy ? (
                  <Loader2 size={28} strokeWidth={2.2} className="jdlx-vibe-spin" />
                ) : isPlaying ? (
                  <Pause size={28} strokeWidth={2.2} />
                ) : (
                  <Play size={28} strokeWidth={2.2} />
                )}
              </button>

              <button
                type="button"
                className="jdlx-vibe-ctrl-secondary"
                onClick={() => vibePlayer.playNext()}
                disabled={!hasNext}
                aria-label="Next track"
              >
                <SkipForward size={22} strokeWidth={2} />
              </button>
            </div>

            {(currentTrack.license?.code || currentTrack.license?.source_landing_url) && (
              <div className="jdlx-vibe-license-box">
                <div className="jdlx-vibe-license-row">
                  <span className="jdlx-vibe-license-badge">
                    {currentTrack.license.code || 'Verified'}
                    {currentTrack.license.version ? ` ${currentTrack.license.version}` : ''}
                  </span>
                  {currentTrack.license.source_name && (
                    <span className="jdlx-vibe-license-source">Source: {currentTrack.license.source_name}</span>
                  )}
                </div>
                {currentTrack.license.attribution && (
                  <p className="jdlx-vibe-license-text">{currentTrack.license.attribution}</p>
                )}
                <div className="jdlx-vibe-license-links">
                  {currentTrack.license.url && (
                    <a href={currentTrack.license.url} target="_blank" rel="noopener noreferrer">
                      License <ExternalLink size={11} aria-hidden="true" />
                    </a>
                  )}
                  {currentTrack.license.source_landing_url && (
                    <a href={currentTrack.license.source_landing_url} target="_blank" rel="noopener noreferrer">
                      Original Source <ExternalLink size={11} aria-hidden="true" />
                    </a>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="jdlx-vibe-queue-body">
            <div className="jdlx-vibe-queue-header">
              <span>Up next in queue</span>
              <button
                type="button"
                className="jdlx-vibe-queue-clear"
                onClick={() => vibePlayer.clearQueue()}
              >
                <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                <span>Clear</span>
              </button>
            </div>

            <ul className="jdlx-vibe-queue-list">
              {queue.map((item) => {
                const isActive = item.id === currentTrack.id
                return (
                  <li
                    key={item.id}
                    className="jdlx-vibe-queue-item"
                    data-active={isActive ? 'true' : 'false'}
                  >
                    <button
                      type="button"
                      className="jdlx-vibe-queue-select"
                      onClick={() => vibePlayer.playTrack(item, queue)}
                    >
                      <VibeArtwork src={item.cover_url} title={item.title} size="mini" active={isActive && isPlaying} />
                      <span className="jdlx-vibe-queue-text">
                        <span className="jdlx-vibe-queue-title">{item.title}</span>
                        <span className="jdlx-vibe-queue-artist">
                          {item.artist_name} · {formatDurationMs(item.duration_ms)}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      className="jdlx-vibe-icon-btn"
                      onClick={() => vibePlayer.removeFromQueue(item.id)}
                      aria-label={`Remove ${item.title} from queue`}
                    >
                      <X size={16} strokeWidth={2} />
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

export default memo(VibePlayerSheet)
