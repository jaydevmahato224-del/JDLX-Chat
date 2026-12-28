import { memo, useSyncExternalStore } from 'react'
import {
  AudioLines,
  Gauge,
  Headphones,
  Home,
  MessageCircle,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import NotificationTapSetting from '../components/NotificationTapSetting'
import { useChatStore } from '../store/useChatStore'
import { availableUses } from './socialCore'
import { muteTogether, openMusic, setRoomVideoQuality, useSocial } from './socialStore'
import { useDefaultHome } from './useDefaultHome'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { VIBE_PLAYBACK_SPEEDS } from './vibePlayerController'
import { YT_QUALITY_LEVELS, formatYouTubeQuality } from './youtubePlayerAdapter'

function connection() {
  return typeof navigator === 'undefined' ? null :
    navigator.connection || navigator.mozConnection || navigator.webkitConnection
}

function watchConnection(notify) {
  const conn = connection()
  conn?.addEventListener?.('change', notify)
  return () => conn?.removeEventListener?.('change', notify)
}

function readNetworkSummary() {
  try {
    const conn = connection()
    if (!conn) return 'Online'
    const type = String(conn.effectiveType || '').toUpperCase()
    if (conn.saveData) return type ? `${type} · Save Data` : 'Save Data'
    if (type) return type
  } catch { /* ignore */ }
  return 'Online'
}

/**
 * Unified 3-dot stream & quality settings sheet for JDLX Vibe.
 * Controls video quality, slow-network auto-downgrade, data saver,
 * solo audio playback speed, autoplay-next, mute, and quick actions.
 */
function VibeStreamSettingsModal({ open, isLight = false, onClose }) {
  const player = useVibePlayerState()
  const room = useSocial((s) => s.room)
  const away = useSocial(s => s.away)
  const busy = useSocial(s => s.busy)
  const network = useSyncExternalStore(watchConnection, readNetworkSummary, readNetworkSummary)
  const uid = useChatStore((s) => s.chatUser?.id)
  const flags = useChatStore((s) => s.featureFlags)
  const { defaultHome, setDefaultHome } = useDefaultHome(uid)
  const dialogRef = useDialogA11y(Boolean(open), onClose, 'h2')

  if (!open) return null

  const {
    currentTrack,
    queue = [],
    offline = false,
    videoQuality = 'auto',
    effectiveQuality = 'auto',
    reportedQuality,
    autoDowngraded = false,
    autoQualityDrop = true,
    dataSaver = false,
    playbackSpeed = 1,
    autoPlayNext = true,
    streamMuted = false,
    mutedByAutoplay = false,
  } = player

  const isAdminInTogether = Boolean(room?.mode === 'together' && String(room.host_id) === String(uid))
  const isListenerInTogether = Boolean(room?.mode === 'together' && !isAdminInTogether)
  const canShareQuality = isAdminInTogether && !away && !room.waiting && !room.held
  const displayedSpeed = room ? 1 : playbackSpeed
  const isYouTube = currentTrack?.playback_provider === 'youtube' || room?.track?.playback_provider === 'youtube'
  const isMuted = Boolean(streamMuted || mutedByAutoplay)
  const socialUses = availableUses(flags)
  const hasSocialSettings = socialUses.some((u) => ['mood', 'profile', 'status'].includes(u))
  const activeQualityLabel = videoQuality === 'auto'
    ? (autoDowngraded && effectiveQuality !== 'auto'
      ? `Auto · ${formatYouTubeQuality(effectiveQuality)}`
      : 'Auto')
    : formatYouTubeQuality(videoQuality)
  const networkSummary = offline ? 'Offline' : network
  const sourceLabel = !currentTrack
    ? (room ? 'Shared room' : 'No track active')
    : currentTrack.playback_provider === 'youtube'
      ? 'YouTube stream'
      : 'JDLX audio stream'

  const selectQuality = (value) => {
    if (isAdminInTogether) {
      setRoomVideoQuality(value)
    } else {
      vibePlayer.setVideoQuality(value)
    }
  }

  const toggleMute = () => {
    if (mutedByAutoplay && !streamMuted) {
      vibePlayer.unmuteAutoplay()
    } else if (room?.mode === 'together') {
      muteTogether()
    } else {
      vibePlayer.setStreamMuted(!streamMuted)
    }
  }

  const resetDefaults = () => {
    vibePlayer.resetStreamPreferences()
    if (isAdminInTogether) setRoomVideoQuality('auto')
    toast.success?.('Stream settings reset', { id: 'vibe-stream-reset', duration: 1500 })
  }

  const selectDefaultHome = (page) => {
    if (!uid || page === defaultHome) return
    if (setDefaultHome(page)) {
      toast.success?.(
        page === 'vibe' ? 'App will open on Vibe next time' : 'App will open on Chats next time',
        { id: 'vibe-default-home', duration: 2200 }
      )
    } else {
      toast.error?.('Could not save default home page on this device.', { id: 'vibe-default-home' })
    }
  }

  return (
    <div
      className="vd-stream-backdrop"
      data-theme={isLight ? 'light' : 'dark'}
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        ref={dialogRef}
        className="vd-stream-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="vd-stream-settings-title"
        tabIndex={-1}
      >
        <header className="vd-stream-head">
          <span className="vd-stream-head-icon" aria-hidden="true">
            <SlidersHorizontal size={17} />
          </span>
          <div className="vd-stream-head-copy">
            <h2 id="vd-stream-settings-title" tabIndex={-1}>Stream &amp; quality</h2>
            <small>Applies across songs and videos</small>
          </div>
          <button
            type="button"
            className="vd-stream-close"
            onClick={onClose}
            aria-label="Close stream settings"
          >
            <X size={18} />
          </button>
        </header>

        <div className="vd-stream-body">
          <div className="vd-stream-status" role="status">
            <div className="vd-stream-status-item">
              <small>Source</small>
              <strong>{sourceLabel}</strong>
            </div>
            <div className="vd-stream-status-item">
              <small>{isYouTube && reportedQuality ? 'YouTube reports' : 'Preferred quality'}</small>
              <strong>{isYouTube && reportedQuality ? formatYouTubeQuality(reportedQuality) : activeQualityLabel}</strong>
            </div>
            <div className="vd-stream-status-item">
              <small>Network</small>
              <strong className="vd-stream-net">
                {offline ? <WifiOff size={12} aria-hidden="true" /> : <Wifi size={12} aria-hidden="true" />}
                <span>{networkSummary}</span>
              </strong>
            </div>
          </div>

          <div className="vd-stream-group" role="group" aria-label="Video streaming quality">
            <div className="vd-stream-group-head">
              <strong>Video quality</strong>
              <span className="vd-stream-badge">{activeQualityLabel}</span>
            </div>
            <div className="vd-stream-chips">
              {YT_QUALITY_LEVELS.map((level) => (
                <button
                  key={level.value}
                  type="button"
                  className="vd-stream-chip"
                  aria-pressed={videoQuality === level.value}
                  disabled={canShareQuality && busy}
                  onClick={() => selectQuality(level.value)}
                >
                  {level.label}
                </button>
              ))}
            </div>
            <small className="vd-stream-note">
              {canShareQuality
                ? 'Shares your preference with the room. '
                : isAdminInTogether
                  ? 'Local only until both listeners return to the chat. '
                : isListenerInTogether
                  ? `Admin set ${formatYouTubeQuality(room?.video_quality || 'auto')}. Adjusts this device only. `
                  : ''}
              YouTube chooses the final resolution. For manual control, use Settings → Quality in the video.
            </small>
          </div>

          <div className="vd-stream-group" role="group" aria-label="Playback and data preferences">
            <label className="vd-stream-switch">
              <span>
                <strong>Auto-lower on slow internet</strong>
                <small>On Auto, request lower quality when buffering or on 2G/3G</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={autoQualityDrop}
                onChange={(e) => vibePlayer.setAutoQualityDrop(e.target.checked)}
              />
            </label>

            <label className="vd-stream-switch">
              <span>
                <strong>Data saver (240p target)</strong>
                <small>On Auto, prefer 240p or lower</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={dataSaver}
                onChange={(e) => vibePlayer.setDataSaver(e.target.checked)}
              />
            </label>

            <label className="vd-stream-switch">
              <span>
                <strong>Autoplay next track</strong>
                <small>{room ? 'Follows the shared queue while listening together' : 'Play the next song in queue automatically'}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={room ? true : autoPlayNext}
                disabled={Boolean(room)}
                onChange={(e) => vibePlayer.setAutoPlayNext(e.target.checked)}
              />
            </label>

            <label className="vd-stream-switch">
              <span>
                <strong>Mute playback</strong>
                <small>{mutedByAutoplay && !streamMuted ? 'Muted by browser autoplay · toggle to unmute' : 'Silence audio and video output locally'}</small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={isMuted}
                onChange={toggleMute}
              />
            </label>
          </div>

          <div className="vd-stream-group" role="group" aria-label="Audio playback speed">
            <div className="vd-stream-group-head">
              <strong className="vd-stream-label-icon">
                <Gauge size={14} aria-hidden="true" />
                <span>Audio playback speed</span>
              </strong>
              <span className="vd-stream-badge">{displayedSpeed}×</span>
            </div>
            <div className="vd-stream-chips">
              {VIBE_PLAYBACK_SPEEDS.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  className="vd-stream-chip"
                  disabled={Boolean(room) || isYouTube}
                  aria-pressed={displayedSpeed === speed}
                  onClick={() => vibePlayer.setPlaybackSpeed(speed)}
                >
                  {speed}×
                </button>
              ))}
            </div>
            <small className="vd-stream-note">
              {room
                ? 'Locked at 1× while listening together so playback stays in sync.'
                : isYouTube
                  ? 'Applies to JDLX audio tracks; YouTube videos use native player speed.'
                  : 'Adjust speed for solo JDLX audio streaming.'}
            </small>
          </div>

          <div className="vd-stream-group" role="group" aria-label="Default home page">
            <div className="vd-stream-group-head">
              <strong className="vd-stream-label-icon">
                <Home size={14} aria-hidden="true" />
                <span>Default home page</span>
              </strong>
              <span className="vd-stream-badge">{defaultHome === 'vibe' ? 'Vibe' : 'Chats'}</span>
            </div>
            <div className="vd-stream-home-grid">
              <button
                type="button"
                className="vd-stream-chip vd-stream-home-btn"
                disabled={!uid}
                aria-pressed={defaultHome === 'chat'}
                onClick={() => selectDefaultHome('chat')}
              >
                <MessageCircle size={14} aria-hidden="true" />
                <span>Chats</span>
              </button>
              <button
                type="button"
                className="vd-stream-chip vd-stream-home-btn"
                disabled={!uid}
                aria-pressed={defaultHome === 'vibe'}
                onClick={() => selectDefaultHome('vibe')}
              >
                <AudioLines size={14} aria-hidden="true" />
                <span>Vibe</span>
              </button>
            </div>
            <small className="vd-stream-note">
              {!uid
                ? 'Sign in to save a default home page on this device.'
                : defaultHome === 'vibe'
                  ? 'JDLX Chat will open directly on Vibe when you launch the app on this device.'
                  : 'Choose which page opens first when you launch the app on this device.'}
            </small>
          </div>

          <NotificationTapSetting userId={uid} isLight={isLight} />

          <div className="vd-stream-actions">
            <button
              type="button"
              className="vd-stream-action-btn"
              onClick={toggleMute}
            >
              {isMuted ? <Volume2 size={15} aria-hidden="true" /> : <VolumeX size={15} aria-hidden="true" />}
              <span>{isMuted ? 'Unmute' : 'Mute'}</span>
            </button>

            {room && (
              <button
                type="button"
                className="vd-stream-action-btn"
                onClick={() => {
                  onClose()
                  openMusic('room')
                }}
              >
                <Headphones size={15} aria-hidden="true" />
                <span>Open room</span>
              </button>
            )}

            {hasSocialSettings && (
              <button
                type="button"
                className="vd-stream-action-btn"
                onClick={() => {
                  onClose()
                  openMusic('settings')
                }}
              >
                <SlidersHorizontal size={15} aria-hidden="true" />
                <span>Music &amp; visibility</span>
              </button>
            )}

            {!room && queue.length > 0 && (
              <button
                type="button"
                className="vd-stream-action-btn vd-stream-action-danger"
                onClick={() => {
                  vibePlayer.clearQueue()
                  toast.success?.('Queue cleared', { id: 'vibe-queue-cleared', duration: 1500 })
                }}
              >
                <Trash2 size={15} aria-hidden="true" />
                <span>Clear queue</span>
              </button>
            )}

            <button
              type="button"
              className="vd-stream-action-btn"
              onClick={resetDefaults}
              disabled={canShareQuality && busy}
            >
              <RotateCcw size={15} aria-hidden="true" />
              <span>Reset defaults</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}

export default memo(VibeStreamSettingsModal)
