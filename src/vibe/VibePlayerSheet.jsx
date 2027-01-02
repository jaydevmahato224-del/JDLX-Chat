import { vibeProviders } from './vibeProviders'
import { HeartButton, TrackMenu } from './MusicCard'
import { useChatStore } from '../store/useChatStore'
import { availableUses } from './socialCore'
import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ChevronDown,
  Gauge,
  Headphones,
  ListEnd,
  ListMusic,
  Loader2,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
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
import { DesktopPipButton } from './VibeDesktopPip'
import { desktopPlayerMode } from './desktopPip'
import { youtubeHandoffUrl } from './browserPlayback'
import { isCapacitorNative } from '../config'
import { isIOSDevice } from '../utils/iosPlatformHelpers'
import VibeRelatedSongs from './VibeRelatedSongs'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useSheetSwipeDismiss } from '../hooks/useSheetSwipeDismiss'
import { sleeveIndex } from './catalogue'
import { formatDisplayArtist } from './vibeHelpers'
import { formatDurationMs, formatSeconds, getCategoryDisplayLabel } from './vibeApi'
import { VIBE_PLAYBACK_SPEEDS } from './vibePlayerController'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { registerYouTubeAnchor } from './youtubeLayout'

const SKIP_SECONDS = 15

function registerVideoTools(element) {
  return registerYouTubeAnchor('sheet-tools', element)
}

function dismissPlayerSheet() {
  vibePlayer.setSheetOpen(false)
}

// Reveal the page from the actual mini player, even when the desktop dock
// sits off-centre. Move the cover independently so its aspect ratio stays fixed.
function expandPlayer(panel, origin) {
  if (!panel?.animate || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const box = panel.getBoundingClientRect()
  const start = origin?.bounds
  const timing = { duration: 420, easing: 'cubic-bezier(.22,.8,.2,1)' }
  const animations = []
  if (start && start.bottom > box.top && start.top < box.bottom) {
    const inset = [start.top - box.top, box.right - start.right, box.bottom - start.bottom, start.left - box.left]
    animations.push(panel.animate([
      { clipPath: `inset(${inset.map(n => Math.max(0, n) + 'px').join(' ')} round 20px)` },
      { clipPath: 'inset(0px 0px 0px 0px round 0px)' },
    ], timing))
  } else {
    animations.push(panel.animate([{ transform: 'translateY(70%)' }, { transform: 'none' }], timing))
  }
  const from = origin?.artwork
  const cover = panel.querySelector('.jdlx-vibe-hero-wrap .jdlx-vibe-art')
  if (cover && from) {
    const to = cover.getBoundingClientRect()
    const x = from.left + from.width / 2 - to.left - to.width / 2
    const y = from.top + from.height / 2 - to.top - to.height / 2
    // Let the panel open ahead of the moving cover so its edge stays clear.
    animations.push(cover.animate([
      { transform: `translate3d(${x}px,${y}px,0) scale(${from.width / to.width})` },
      { transform: getComputedStyle(cover).transform },
    ], { duration: 420, easing: 'cubic-bezier(.32,.48,.26,1)' }))
  }
  return () => animations.forEach(animation => animation.cancel())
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
        data-buddy-seek="true"
        data-buddy-surface="vibe_player_seek"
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
 * The player and queue share a fixed header. Only the content below it
 * scrolls, so the minimize button stays reachable from related songs.
 */
function VibePlayerSheet({ isLight = false, onTogether }) {
  const {
    sheetOpen,
    sheetOrigin,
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
  const [pipHelp, setPipHelp] = useState(false)
  const flags = useChatStore((s) => s.featureFlags)

  const visible = Boolean(sheetOpen && currentTrack)
  const dialogRef = useDialogA11y(visible, dismissPlayerSheet)
  const handleRef = useRef(null)
  useSheetSwipeDismiss({ handleRef, onDismiss: dismissPlayerSheet, enabled: visible, breakpoint: 'all' })

  useLayoutEffect(() => {
    if (sheetOpen) return expandPlayer(dialogRef.current, sheetOrigin)
  }, [sheetOpen, sheetOrigin, dialogRef])

  useEffect(() => {
    if (!sheetOpen) setTab('player')
  }, [sheetOpen])

  useEffect(() => { setPipHelp(false) }, [sheetOpen, currentTrack?.id])

  useEffect(() => {
    dialogRef.current?.querySelector('.jdlx-vibe-sheet-body')?.scrollTo(0, 0)
  }, [currentTrack?.id, dialogRef])

  useLayoutEffect(() => {
    if (!visible || tab !== 'queue') return
    const active = dialogRef.current?.querySelector('.jdlx-vibe-queue-item[data-active="true"]')
    active?.scrollIntoView?.({ block: 'nearest' })
  }, [visible, tab, currentTrack?.id, dialogRef])

  if (!sheetOpen || !currentTrack) return null

  const isBusy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const isPlaying = status === 'playing'
  const isYouTube = currentTrack.playback_provider === 'youtube'
  const hasVideo = vibePlayer.usesVideoSurface()
  const handoffUrl = isYouTube && !offline && !isCapacitorNative() &&
    !desktopPlayerMode(globalThis.window) && youtubeHandoffUrl(currentTrack, currentTime)
  const iosVideo = handoffUrl && isIOSDevice()
  const iosFullscreen = iosVideo && vibePlayer.isIOSFullscreenPlayback()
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
  const nextSpeed = (() => {
    const idx = VIBE_PLAYBACK_SPEEDS.indexOf(playbackSpeed)
    return VIBE_PLAYBACK_SPEEDS[(idx + 1) % VIBE_PLAYBACK_SPEEDS.length]
  })()

  return (
    <div
      className="jdlx-vibe-sheet-backdrop"
      data-theme={isLight ? 'light' : 'dark'}
      data-provider={hasVideo ? 'youtube' : undefined}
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
        aria-labelledby={tab === 'player' ? 'jdlx-vibe-sheet-title' : 'jdlx-vibe-queue-title'}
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

        <div className="jdlx-vibe-sheet-grab" ref={handleRef} aria-hidden="true" />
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

          <div className="jdlx-vibe-sheet-body" hidden={tab !== 'player'}>
            <div className="jdlx-vibe-player-deck">
              {!hasVideo && <div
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
              </div>}

              <div className="jdlx-vibe-player-panel">
                <div className="jdlx-vibe-sheet-meta">
                  <div className="vd-player-tools">
                    {availableUses(flags).length > 0 && <HeartButton id={currentTrack.id} />}
                    {hasVideo && <div className="vd-player-video-tools" ref={registerVideoTools} />}
                    {!hasVideo && <span className="jdlx-vibe-policy-pill" data-offline={offline} data-kind={isYouTube ? 'video' : 'audio'}>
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
                    </span>}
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
                    aria-label={isPlaying || isBusy ? 'Pause' : status === 'error' ? 'Retry' : 'Play'}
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
                  {!offline && !currentTrack.social && (isPlaying || (hasVideo && status === 'paused' && vibePlayer.hasYouTubePlayer())) &&
                    <DesktopPipButton className="jdlx-vibe-util-pill" label />}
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
                  {handoffUrl && (
                    <button type="button" className="jdlx-vibe-util-pill" aria-expanded={pipHelp}
                      aria-label={iosVideo ? (iosFullscreen ? 'Return to inline player' : 'Use iOS fullscreen player for PiP') : 'Picture-in-picture options'}
                      onClick={() => {
                        if (iosVideo && vibePlayer.setIOSFullscreenPlayback(!iosFullscreen)) setPipHelp(!iosFullscreen)
                        else setPipHelp(open => !open)
                      }}>
                      <PictureInPicture2 size={14} aria-hidden="true" /> {iosFullscreen ? 'Inline' : 'PiP'}
                    </button>
                  )}
                </div>
                {handoffUrl && pipHelp && (
                  <div className="jdlx-vibe-pip-options">
                    {iosVideo
                      ? 'Tap Play on the video if needed. In iOS fullscreen, select Picture in Picture before leaving Vibe. YouTube may require Premium for music.'
                      : 'Tap the video and enter fullscreen using YouTube’s controls. Choose Picture in Picture if available. Availability depends on your browser and YouTube account.'}
                    <a href={handoffUrl} target="_blank" rel="noopener noreferrer" onClick={() => vibePlayer.pause()}>
                      Open in YouTube at {formatSeconds(currentTime)} ↗
                    </a>
                  </div>
                )}
              </div>
            </div>
            <VibeRelatedSongs track={currentTrack} queue={queue} offline={offline}
              providers={vibeProviders(flags)} />
          </div>
        {tab === 'queue' && (
          <div className="jdlx-vibe-queue-body" key="queue">
            <div className="jdlx-vibe-queue-header" data-buddy-surface="vibe_player_queue_hdr">
              <div>
                <span id="jdlx-vibe-queue-title" className="jdlx-vibe-queue-heading">Track {currentIndex + 1} of {queue.length}</span>
                <small className="jdlx-vibe-queue-sub">
                  {currentIndex + 1 < queue.length ? `${queue.length - currentIndex - 1} up next` : 'End of queue'}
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
                      aria-current={isActive ? 'true' : undefined}
                      onClick={() => {
                        vibePlayer.openTrack(item, queue)
                        setTab('player')
                      }}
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
