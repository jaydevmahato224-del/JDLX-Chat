import { memo, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Maximize2, Minimize2, Shrink, Expand, X } from 'lucide-react'
import { useSocial } from './socialStore'
import { useVibeCatalogueState, useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { isValidYouTubeVideoId } from './youtubePlayerAdapter'

function isActiveYouTubeTrack(track) {
  return Boolean(
    track &&
    track.playback_provider === 'youtube' &&
    isValidYouTubeVideoId(track.youtube_video_id)
  )
}

function statusLabel(status) {
  if (status === 'playing') return 'Playing'
  if (status === 'buffering' || status === 'loading') return 'Buffering'
  if (status === 'error') return 'Error'
  return 'Paused'
}

/**
 * Isolated leaf badge rendered inside the existing chat header subtitle row.
 * Zero extra header height; disappears completely when YouTube playback ends.
 */
export const VibeHeaderStatus = memo(function VibeHeaderStatus({ isLight = false }) {
  const { currentTrack, status } = useVibeCatalogueState()
  if (!isActiveYouTubeTrack(currentTrack)) return null
  const label = statusLabel(status)
  return (
    <button
      type="button"
      className="jdlx-yt-header-pill"
      data-theme={isLight ? 'light' : 'dark'}
      data-status={status}
      aria-label={`YouTube ${label}: ${currentTrack.title}. Open player.`}
      onClick={(e) => {
        e.stopPropagation()
        vibePlayer.setSheetOpen(true)
      }}
    >
      <span aria-hidden="true">YT</span>
      <span className="jdlx-yt-header-pill-label">{label}</span>
    </button>
  )
})

/**
 * Persistent, policy-compliant YouTube iframe viewport host.
 *
 * Mounted alongside SocialHost inside ChatConversation so it survives sheet
 * minimization and /vibe <-> /chat route switches without remounting the iframe.
 * Renders null whenever no YouTube track is active (zero impact on B2 users).
 * Never hides a playing video offscreen, at 0x0, or with opacity: 0.
 */
function VibeYouTubeHost({ isLight = false, suspended = false, keyboardOpen = false }) {
  const { currentTrack, status, error, sheetOpen } = useVibePlayerState()
  const roomModal = useSocial(
    s => s.room?.track?.playback_provider === 'youtube' && ['room', 'change', 'enqueue'].includes(s.panel?.view)
  )
  const mountRef = useRef(null)
  const [size, setSize] = useState('compact') // compact | large

  const isYouTube = isActiveYouTubeTrack(currentTrack)
  const mode = roomModal ? 'room' : sheetOpen ? 'sheet' : 'dock'

  // Pause active YouTube playback whenever calls, privacy shield, or locks suspend media.
  useEffect(() => {
    if (suspended && isYouTube && (status === 'playing' || status === 'buffering' || status === 'loading')) {
      vibePlayer.pause()
    }
  }, [suspended, isYouTube, status])

  // Register the persistent DOM node as soon as the host mounts for a YouTube track.
  useLayoutEffect(() => {
    if (!isYouTube || suspended) return undefined
    const el = mountRef.current
    if (!el) return undefined
    vibePlayer.setYouTubeContainer(el)
    return () => {
      vibePlayer.setYouTubeContainer(null)
    }
  }, [isYouTube, suspended])

  if (!isYouTube || suspended) return null

  const showPrompt = Boolean(error && (status === 'paused' || status === 'error'))
  const isBuffering = status === 'buffering' || status === 'loading'

  return (
    <aside
      className="jdlx-yt-host"
      data-theme={isLight ? 'light' : 'dark'}
      data-expanded={sheetOpen ? 'true' : 'false'}
      data-mode={mode}
      data-size={size}
      data-status={status}
      data-keyboard={keyboardOpen ? 'true' : 'false'}
      aria-label={`YouTube player: ${currentTrack.title}`}
    >
      <div className="jdlx-yt-bar">
        <span className="jdlx-yt-badge">YouTube</span>
        <span className="jdlx-yt-title" title={currentTrack.title} dir="auto">
          {currentTrack.title}
        </span>
        {mode === 'dock' && (
          <button
            type="button"
            className="jdlx-yt-btn"
            aria-label={size === 'large' ? 'Shrink YouTube player' : 'Enlarge YouTube player'}
            aria-pressed={size === 'large'}
            onClick={() => setSize((v) => (v === 'large' ? 'compact' : 'large'))}
          >
            {size === 'large' ? <Shrink size={14} aria-hidden="true" /> : <Expand size={14} aria-hidden="true" />}
          </button>
        )}
        <button
          type="button"
          className="jdlx-yt-btn"
          aria-label={sheetOpen ? 'Minimize player' : 'Open player'}
          onClick={() => vibePlayer.setSheetOpen(!sheetOpen)}
        >
          {sheetOpen ? <Minimize2 size={15} aria-hidden="true" /> : <Maximize2 size={15} aria-hidden="true" />}
        </button>
        <button
          type="button"
          className="jdlx-yt-btn"
          aria-label="Close YouTube player"
          onClick={() => vibePlayer.stopAndReset()}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="jdlx-yt-frame-wrap">
        <div ref={mountRef} className="jdlx-yt-mount" />
      </div>

      {showPrompt ? (
        <div className="jdlx-yt-status" role="status">
          <span>{error}</span>
          <button
            type="button"
            className="jdlx-yt-action"
            onClick={() => (status === 'error' ? vibePlayer.retryCurrent() : vibePlayer.togglePlayPause())}
          >
            {status === 'error' ? 'Retry' : 'Play'}
          </button>
        </div>
      ) : isBuffering && (
        <div className="jdlx-yt-status" role="status">
          <span>Loading YouTube video…</span>
        </div>
      )}
    </aside>
  )
}

export default memo(VibeYouTubeHost)
