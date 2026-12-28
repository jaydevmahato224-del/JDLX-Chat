import { HeartButton, TrackMenu } from './MusicCard'
import { useChatStore } from '../store/useChatStore'
import { availableUses } from './socialCore'
import { memo, useEffect, useState } from 'react'
import {
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Gauge,
  Headphones,
  ListEnd,
  ListMusic,
  Loader2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  ShieldCheck,
  SkipBack,
  SkipForward,
  Trash2,
  Video,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react'
import VibeArtwork from './VibeArtwork'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { sleeveIndex } from './catalogue'
import { formatDurationMs, formatSeconds, getCategoryDisplayLabel } from './vibeApi'
import { VIBE_PLAYBACK_SPEEDS } from './vibePlayerController'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'

const SKIP_SECONDS = 15

function dismissPlayerSheet() {
  vibePlayer.setSheetOpen(false)
}

function formatDisplayArtist(name) {
  const cleaned = String(name || '').trim()
  if (!cleaned || cleaned.toLowerCase() === 'none' || cleaned.toLowerCase() === 'null') {
    return 'Unknown artist'
  }
  return cleaned
}

function formatSourceLabel(source) {
  const raw = String(source || '').trim()
  if (!raw) return ''
  const key = raw.toLowerCase()
  if (key === 'admin_panel') return 'JDLX Admin'
  if (key === 'youtube') return 'YouTube'
  if (key === 'openverse') return 'Openverse'
  if (key === 'wikimedia') return 'Wikimedia'
  if (key === 'incompetech') return 'Incompetech'
  return raw.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
}

function SeekBar({ duration, current, durationMs }) {
  const [draft, setDraft] = useState(null)
  const [showRemaining, setShowRemaining] = useState(false)
  const position = draft ?? current
  const percent = duration > 0 ? Math.max(0, Math.min(100, (position / duration) * 100)) : 0
  const remaining = duration > 0 ? Math.max(0, duration - position) : 0

  return (
    <div className="jdlx-vibe-seek-wrap">
      <input
        type="range"
        className="jdlx-vibe-seek"
        min={0}
        max={duration || 1}
        step={0.5}
        value={position}
        disabled={!duration}
        aria-label="Seek playback position"
        style={{ '--seek-pct': `${percent.toFixed(2)}%` }}
        aria-valuetext={`${formatSeconds(position)} of ${formatSeconds(duration)}`}
        onPointerDown={(event) => {
          event.currentTarget.setPointerCapture?.(event.pointerId)
          setDraft(current)
        }}
        onChange={(event) => {
          const value = Number(event.target.value)
          if (draft === null) vibePlayer.seekTo(value)
          else setDraft(value)
        }}
        onPointerUp={(event) => {
          if (draft !== null) vibePlayer.seekTo(Number(event.currentTarget.value))
          setDraft(null)
        }}
        onLostPointerCapture={() => setDraft(null)}
        onPointerCancel={() => setDraft(null)}
        onBlur={() => setDraft(null)}
      />
      <div className="jdlx-vibe-seek-times">
        <span>{formatSeconds(position)}</span>
        <button
          type="button"
          className="jdlx-vibe-time-toggle"
          disabled={!duration}
          onClick={() => setShowRemaining((prev) => !prev)}
          title={showRemaining ? 'Show total duration' : 'Show remaining time'}
          aria-label={showRemaining ? 'Show total duration' : 'Show remaining time'}
        >
          {duration > 0
            ? (showRemaining ? `-${formatSeconds(remaining)}` : formatSeconds(duration))
            : formatDurationMs(durationMs)}
        </button>
      </div>
    </div>
  )
}

/**
 * Full-screen/bottom-sheet player with ambient sleeve glow, zero-scroll
 * studio layout, quick audio utilities, queue manager, and collapsible
 * verified license attribution.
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
    playbackSpeed = 1,
    autoPlayNext = true,
    streamMuted = false,
  } = useVibePlayerState()

  const [tab, setTab] = useState('player') // player | queue
  const [creditsOpen, setCreditsOpen] = useState(false)
  const flags = useChatStore((s) => s.featureFlags)

  const dialogRef = useDialogA11y(Boolean(sheetOpen && currentTrack), dismissPlayerSheet)

  useEffect(() => {
    if (!sheetOpen) {
      setTab('player')
      setCreditsOpen(false)
    }
  }, [sheetOpen])

  useEffect(() => {
    setCreditsOpen(false)
  }, [currentTrack?.id])

  if (!sheetOpen || !currentTrack) return null

  const isBusy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const isPlaying = status === 'playing'
  const isYouTube = currentTrack.playback_provider === 'youtube'
  const safeDuration = duration > 0 ? duration : 0
  const safeCurrent = safeDuration > 0 ? Math.min(safeDuration, Math.max(0, currentTime)) : 0
  const hasPrev = currentIndex > 0 || safeCurrent > 3
  const hasNext = currentIndex + 1 < queue.length
  const canSkip = safeDuration > 0 && !isBusy
  const totalQueueMs = queue.reduce(
    (sum, item) => sum + (Number.isFinite(item?.duration_ms) ? item.duration_ms : 0),
    0
  )
  const artistLabel = formatDisplayArtist(currentTrack.artist_name)
  const categoryLabel = getCategoryDisplayLabel(currentTrack.region_tag, currentTrack.genre)
  const sleeve = sleeveIndex(currentTrack.title)
  const hasLicense = Boolean(
    currentTrack.license?.code ||
    currentTrack.license?.source_landing_url ||
    currentTrack.license?.attribution
  )
  const sourceLabel = formatSourceLabel(currentTrack.license?.source_name)
  const nextSpeed = (() => {
    const idx = VIBE_PLAYBACK_SPEEDS.indexOf(playbackSpeed)
    return VIBE_PLAYBACK_SPEEDS[(idx + 1) % VIBE_PLAYBACK_SPEEDS.length]
  })()

  return (
    <div
      className="jdlx-vibe-sheet-backdrop"
      data-theme={isLight ? 'light' : 'dark'}
      data-provider={isYouTube && (status !== 'paused' || error || vibePlayer.hasYouTubePlayer()) ? 'youtube' : undefined}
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
        data-sleeve={sleeve}
        data-playing={isPlaying ? 'true' : 'false'}
        data-tab={tab}
        data-buddy-player-sheet="true"
        data-buddy-surface="vibe_player_sheet"
      >
        <div className="jdlx-vibe-sheet-aura" aria-hidden="true">
          {currentTrack.cover_url && (
            <img src={currentTrack.cover_url} alt="" className="jdlx-vibe-sheet-aura-img" decoding="async" />
          )}
        </div>

        <div className="jdlx-vibe-sheet-topbar">
          <button
            type="button"
            className="jdlx-vibe-sheet-edge-btn"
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
              <span>Queue</span>
              {queue.length > 0 && (
                <span className="jdlx-vibe-tab-count" aria-hidden="true">{queue.length}</span>
              )}
            </button>
          </div>

          <button
            type="button"
            className="jdlx-vibe-sheet-edge-btn"
            onClick={dismissPlayerSheet}
            aria-label="Close player view"
            title="Minimize player"
          >
            <X size={18} strokeWidth={2.2} />
          </button>
        </div>

        {tab === 'player' ? (
          <div className="jdlx-vibe-sheet-body" key="player">
            <div
              className="jdlx-vibe-hero-wrap"
              data-playing={isPlaying}
              data-buddy-surface="vibe_player_art"
              key={'art-' + currentTrack.id}
            >
              <span className="jdlx-vibe-hero-halo" aria-hidden="true" />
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
                <span className="jdlx-vibe-policy-pill" data-offline={offline} data-kind={isYouTube ? 'video' : 'audio'}>
                  {offline ? (
                    <>
                      <WifiOff size={12} strokeWidth={2.1} aria-hidden="true" />
                      <span>Offline</span>
                    </>
                  ) : isYouTube ? (
                    <>
                      <Video size={12} strokeWidth={2.1} aria-hidden="true" />
                      <span>YouTube stream</span>
                    </>
                  ) : (
                    <>
                      <Radio size={12} strokeWidth={2.1} aria-hidden="true" />
                      <span>Audio · Online only</span>
                    </>
                  )}
                </span>
                <TrackMenu track={currentTrack} />
              </div>

              <h2 id="jdlx-vibe-sheet-title" className="jdlx-vibe-sheet-title" dir="auto">
                {currentTrack.title}
              </h2>
              <p className="jdlx-vibe-sheet-artist" dir="auto">
                <span>{artistLabel}</span>
                {categoryLabel && (
                  <>
                    <span className="jdlx-vibe-dot" aria-hidden="true">·</span>
                    <span>{categoryLabel}</span>
                  </>
                )}
              </p>

              {onTogether && !currentTrack.social && (
                <button
                  type="button"
                  className="vt-player-entry"
                  aria-haspopup="dialog"
                  onClick={() => { dismissPlayerSheet(); onTogether() }}
                >
                  <Headphones size={15} aria-hidden="true" /> Vibe Together
                </button>
              )}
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

            <SeekBar
              key={currentTrack.id}
              duration={safeDuration}
              current={safeCurrent}
              durationMs={currentTrack.duration_ms}
            />

            <div className="jdlx-vibe-controls" data-buddy-surface="vibe_player_controls">
              <button
                type="button"
                className="jdlx-vibe-ctrl-skip"
                onClick={() => vibePlayer.seekTo(Math.max(0, safeCurrent - SKIP_SECONDS))}
                disabled={!canSkip}
                aria-label={`Back ${SKIP_SECONDS} seconds`}
                title={`Back ${SKIP_SECONDS}s`}
              >
                <RotateCcw size={16} strokeWidth={2.1} aria-hidden="true" />
                <span>{SKIP_SECONDS}</span>
              </button>

              <button
                type="button"
                className="jdlx-vibe-ctrl-secondary"
                onClick={() => vibePlayer.playPrevious()}
                disabled={!hasPrev}
                aria-label="Previous track"
              >
                <SkipBack size={20} strokeWidth={2.1} />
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
                  <Loader2 size={27} strokeWidth={2.3} className="jdlx-vibe-spin" />
                ) : status === 'error' ? (
                  <RotateCcw size={25} strokeWidth={2.3} />
                ) : isPlaying ? (
                  <Pause size={26} fill="currentColor" strokeWidth={2} />
                ) : (
                  <Play size={26} fill="currentColor" strokeWidth={2} className="jdlx-vibe-play-glyph" />
                )}
              </button>

              <button
                type="button"
                className="jdlx-vibe-ctrl-secondary"
                onClick={() => vibePlayer.playNext()}
                disabled={!hasNext}
                aria-label="Next track"
              >
                <SkipForward size={20} strokeWidth={2.1} />
              </button>

              <button
                type="button"
                className="jdlx-vibe-ctrl-skip"
                onClick={() => vibePlayer.seekTo(Math.min(safeDuration, safeCurrent + SKIP_SECONDS))}
                disabled={!canSkip}
                aria-label={`Forward ${SKIP_SECONDS} seconds`}
                title={`Forward ${SKIP_SECONDS}s`}
              >
                <RotateCw size={16} strokeWidth={2.1} aria-hidden="true" />
                <span>{SKIP_SECONDS}</span>
              </button>
            </div>

            <div className="jdlx-vibe-utility-row" role="group" aria-label="Playback utilities">
              <button
                type="button"
                className="jdlx-vibe-util-pill"
                aria-pressed={streamMuted}
                onClick={() => vibePlayer.setStreamMuted(!streamMuted)}
                aria-label={streamMuted ? 'Unmute audio' : 'Mute audio'}
                title={streamMuted ? 'Unmute' : 'Mute'}
              >
                {streamMuted
                  ? <VolumeX size={14} strokeWidth={2.1} aria-hidden="true" />
                  : <Volume2 size={14} strokeWidth={2.1} aria-hidden="true" />}
                <span>{streamMuted ? 'Muted' : 'Sound'}</span>
              </button>

              {!isYouTube && (
                <button
                  type="button"
                  className="jdlx-vibe-util-pill"
                  aria-pressed={playbackSpeed !== 1}
                  onClick={() => vibePlayer.setPlaybackSpeed(nextSpeed)}
                  aria-label={`Playback speed ${playbackSpeed}x. Tap to change to ${nextSpeed}x.`}
                  title="Change playback speed"
                >
                  <Gauge size={14} strokeWidth={2.1} aria-hidden="true" />
                  <span>{playbackSpeed}×</span>
                </button>
              )}

              <button
                type="button"
                className="jdlx-vibe-util-pill"
                aria-pressed={autoPlayNext}
                onClick={() => vibePlayer.setAutoPlayNext(!autoPlayNext)}
                aria-label={autoPlayNext ? 'Disable auto play next' : 'Enable auto play next'}
                title="Automatically play next track in queue"
              >
                <ListEnd size={14} strokeWidth={2.1} aria-hidden="true" />
                <span>Auto next</span>
              </button>
            </div>

            {hasLicense && (
              <div className="jdlx-vibe-license-accordion" data-open={creditsOpen ? 'true' : 'false'}>
                <button
                  type="button"
                  className="jdlx-vibe-license-trigger"
                  aria-expanded={creditsOpen}
                  onClick={() => setCreditsOpen((open) => !open)}
                >
                  <span className="jdlx-vibe-license-trigger-left">
                    <ShieldCheck size={13} strokeWidth={2.2} aria-hidden="true" />
                    <span className="jdlx-vibe-license-badge">
                      {currentTrack.license.code || 'Verified'}
                      {currentTrack.license.version ? ` ${currentTrack.license.version}` : ''}
                    </span>
                    <span className="jdlx-vibe-license-sep" aria-hidden="true">·</span>
                    <span className="jdlx-vibe-license-hint">Credits &amp; License</span>
                  </span>
                  {creditsOpen
                    ? <ChevronUp size={15} strokeWidth={2.2} aria-hidden="true" />
                    : <ChevronDown size={15} strokeWidth={2.2} aria-hidden="true" />}
                </button>

                {creditsOpen && (
                  <div className="jdlx-vibe-license-box">
                    {sourceLabel && (
                      <div className="jdlx-vibe-license-row">
                        <span className="jdlx-vibe-license-source">Source: {sourceLabel}</span>
                      </div>
                    )}
                    {currentTrack.license.attribution && (
                      <p className="jdlx-vibe-license-text">{currentTrack.license.attribution}</p>
                    )}
                    {(currentTrack.license.url || currentTrack.license.source_landing_url) && (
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
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="jdlx-vibe-queue-body" key="queue">
            <div className="jdlx-vibe-queue-header" data-buddy-surface="vibe_player_queue_hdr">
              <div>
                <span id="jdlx-vibe-sheet-title" className="jdlx-vibe-queue-heading">Up next in queue</span>
                <small className="jdlx-vibe-queue-sub">
                  {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
                  {totalQueueMs > 0 ? ` · ${formatDurationMs(totalQueueMs)} total` : ''}
                </small>
              </div>
              <div className="jdlx-vibe-queue-hdr-actions">
                <button
                  type="button"
                  className="jdlx-vibe-queue-auto"
                  aria-pressed={autoPlayNext}
                  onClick={() => vibePlayer.setAutoPlayNext(!autoPlayNext)}
                  title="Automatically play next track"
                >
                  <ListEnd size={13} strokeWidth={2.1} aria-hidden="true" />
                  <span>Auto</span>
                </button>
                <button
                  type="button"
                  className="jdlx-vibe-queue-clear"
                  onClick={() => vibePlayer.clearQueue()}
                >
                  <Trash2 size={13} strokeWidth={2} aria-hidden="true" />
                  <span>Clear</span>
                </button>
              </div>
            </div>

            <ul className="jdlx-vibe-queue-list">
              {queue.map((item, idx) => {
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
                      <span className="jdlx-vibe-queue-index" aria-hidden="true">
                        {isActive && isPlaying ? (
                          <span className="vd-eq" data-active="true"><i /><i /><i /></span>
                        ) : isActive ? (
                          <Play size={12} fill="currentColor" />
                        ) : (
                          <span>{idx + 1}</span>
                        )}
                      </span>
                      <VibeArtwork src={item.cover_url} title={item.title} size="mini" active={isActive && isPlaying} />
                      <span className="jdlx-vibe-queue-text">
                        <span className="jdlx-vibe-queue-title" dir="auto">{item.title}</span>
                        <span className="jdlx-vibe-queue-artist" dir="auto">
                          {formatDisplayArtist(item.artist_name)}
                          {item.duration_ms > 0 ? ` · ${formatDurationMs(item.duration_ms)}` : ''}
                          {isActive ? (isPlaying ? ' · Playing' : ' · Current') : ''}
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
