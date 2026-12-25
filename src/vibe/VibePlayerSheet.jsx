import { HeartButton, TrackMenu } from './MusicCard'
import { useChatStore } from '../store/useChatStore'
import { availableUses } from './socialCore'
import { memo, useEffect, useState } from 'react'
import {
  ChevronDown,
  ExternalLink,
  Headphones,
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
import { useDialogA11y } from '../hooks/useDialogA11y'
import { formatDurationMs, formatSeconds, getCategoryDisplayLabel } from './vibeApi'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'

function dismissPlayerSheet() {
  vibePlayer.setSheetOpen(false)
}

function SeekBar({ duration, current, durationMs }) {
  const [draft, setDraft] = useState(null)
  const position = draft ?? current
  return <div className="jdlx-vibe-seek-wrap">
    <input type="range" className="jdlx-vibe-seek" min={0} max={duration || 1} step={0.5}
      value={position} disabled={!duration} aria-label="Seek playback position"
      aria-valuetext={formatSeconds(position) + ' of ' + formatSeconds(duration)}
      onPointerDown={event => {
        event.currentTarget.setPointerCapture?.(event.pointerId)
        setDraft(current)
      }}
      onChange={event => {
        const value = Number(event.target.value)
        if (draft === null) vibePlayer.seekTo(value)
        else setDraft(value)
      }}
      onPointerUp={event => {
        if (draft !== null) vibePlayer.seekTo(Number(event.currentTarget.value))
        setDraft(null)
      }}
      onLostPointerCapture={() => setDraft(null)}
      onPointerCancel={() => setDraft(null)} onBlur={() => setDraft(null)} />
    <div className="jdlx-vibe-seek-times">
      <span>{formatSeconds(position)}</span>
      <span>{duration > 0 ? formatSeconds(duration) : formatDurationMs(durationMs)}</span>
    </div>
  </div>
}

/**
 * Full-screen/bottom-sheet player with interactive seek bar, queue manager,
 * verified license attribution, and explicit online-only streaming state.
 */
function VibePlayerSheet({ isLight = false, onTogether }) {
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
  const flags = useChatStore(s => s.featureFlags)

  const dialogRef = useDialogA11y(Boolean(sheetOpen && currentTrack), dismissPlayerSheet)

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
      data-provider={currentTrack.playback_provider === 'youtube' ? 'youtube' : undefined}
      onClick={(event) => {
        if (event.target === event.currentTarget) dismissPlayerSheet()
      }}
    >
      <div
        ref={dialogRef}
        className="jdlx-vibe-sheet"
        role="dialog"
        aria-modal="true"
        tabIndex={-1}
        aria-labelledby="jdlx-vibe-sheet-title"
      >
        <div className="jdlx-vibe-sheet-topbar">
          <button
            type="button"
            className="jdlx-vibe-icon-btn"
            onClick={dismissPlayerSheet}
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
            onClick={dismissPlayerSheet}
            aria-label="Close player view"
            title="Minimize player"
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>

        {tab === 'player' ? (
          <div className="jdlx-vibe-sheet-body" key="player">
            <div className="jdlx-vibe-hero-wrap" key={'art-' + currentTrack.id}>
              <VibeArtwork
                src={currentTrack.cover_url}
                title={currentTrack.title}
                size="hero"
                active={isPlaying}
              />
            </div>

            <div className="jdlx-vibe-sheet-meta">
              <div className="vd-player-tools">
              {availableUses(flags).length > 0 && <HeartButton id={currentTrack.id} />}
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
              </div>
              <h2 id="jdlx-vibe-sheet-title" className="jdlx-vibe-sheet-title">
                {currentTrack.title}
              </h2>
              <p className="jdlx-vibe-sheet-artist">
                {currentTrack.artist_name} · {getCategoryDisplayLabel(currentTrack.region_tag, currentTrack.genre)}
              </p>
              {onTogether && !currentTrack.social && <button type="button" className="vt-player-entry"
                aria-haspopup="dialog" onClick={() => { dismissPlayerSheet(); onTogether() }}>
                <Headphones size={16} /> Vibe Together
              </button>}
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

            <SeekBar key={currentTrack.id} duration={safeDuration} current={safeCurrent} durationMs={currentTrack.duration_ms} />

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
          <div className="jdlx-vibe-queue-body" key="queue">
            <div className="jdlx-vibe-queue-header">
              <span id="jdlx-vibe-sheet-title">Up next in queue</span>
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
