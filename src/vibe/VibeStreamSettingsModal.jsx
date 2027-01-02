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
import { describeYouTubeQuality } from './youtubePlayerAdapter'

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
 * Unified 3-dot stream settings sheet for JDLX Vibe.
 * Controls slow-network auto-downgrade, data saver, solo audio playback speed,
 * autoplay-next, mute, and quick actions.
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
    autoQualityDrop = true,
    dataSaver = false,
    playbackSpeed = 1,
    autoPlayNext = true,
    streamMuted = false,
    mutedByAutoplay = false,
  } = player

  const isAdminInTogether = Boolean(room?.mode === 'together' && String(room.host_id) === String(uid))
  const canShareQuality = isAdminInTogether && !away && !room.waiting && !room.held
  const displayedSpeed = room ? 1 : playbackSpeed
  const isYouTube = currentTrack?.playback_provider === 'youtube' || room?.track?.playback_provider === 'youtube'
  const isMuted = Boolean(streamMuted || mutedByAutoplay)
  const socialUses = availableUses(flags)
  const hasSocialSettings = socialUses.some((u) => ['mood', 'profile', 'status'].includes(u))
  const quality = describeYouTubeQuality(player)
  const networkSummary = offline ? 'Offline' : network
  const sourceLabel = !currentTrack
    ? (room ? 'Shared room' : 'No track active')
    : currentTrack.playback_provider === 'youtube'
      ? 'YouTube stream'
      : 'JDLX audio stream'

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
            <h2 id="vd-stream-settings-title" tabIndex={-1}>Stream settings</h2>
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
            {isYouTube && quality.reported && (
              <div className="vd-stream-status-item">
                <small>YouTube reports</small>
                <strong>{quality.reported}</strong>
              </div>
            )}
            <div className="vd-stream-status-item">
              <small>Network</small>
              <strong className="vd-stream-net">
                {offline ? <WifiOff size={12} aria-hidden="true" /> : <Wifi size={12} aria-hidden="true" />}
                <span>{networkSummary}</span>
              </strong>
            </div>
          </div>

          <div className="vd-stream-group" role="group" aria-label="Playback and data preferences">
            <label className="vd-stream-switch">
              <span>
                <strong>Auto-lower quality on slow internet</strong>
                <small>When set to Auto quality, automatically request lower resolution when buffering or on 2G/3G networks to maintain smooth playback.</small>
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
                <strong>Data saver mode (240p target)</strong>
                <small>Prefer 240p or lower resolution to reduce mobile data usage. Recommended for limited data plans or slow connections.</small>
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
                <small>
                  {room 
                    ? 'Queue playback is managed by the room host while listening together. This setting applies only to solo listening.' 
                    : 'Automatically play the next song in your queue when the current track ends.'}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={room ? true : autoPlayNext}
                disabled={Boolean(room)}
                aria-disabled={Boolean(room)}
                onChange={(e) => vibePlayer.setAutoPlayNext(e.target.checked)}
              />
            </label>

            <label className="vd-stream-switch">
              <span>
                <strong>Mute playback</strong>
                <small>
                  {mutedByAutoplay && !streamMuted 
                    ? 'Currently muted by browser autoplay policy. Toggle to unmute and enable sound.' 
                    : 'Silence all audio and video output on this device. Other participants cannot see your mute status.'}
                </small>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={isMuted}
                onChange={toggleMute}
              />
            </label>
          </div>

          {!flags?.vibe_youtube_only && <div className="vd-stream-group" role="group" aria-label="Audio playback speed">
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
                  aria-disabled={Boolean(room) || isYouTube}
                  onClick={() => vibePlayer.setPlaybackSpeed(speed)}
                >
                  {speed}×
                </button>
              ))}
            </div>
            <small className="vd-stream-note">
              {room
                ? 'Playback speed is locked at 1× while listening together to keep all participants in sync.'
                : isYouTube
                  ? 'Speed control applies only to JDLX audio tracks. YouTube videos use the native player speed controls.'
                  : 'Adjust playback speed for JDLX audio tracks (0.75× to 1.5×).'}
            </small>
          </div>}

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
                ? 'Sign in to save your preferred home page on this device.'
                : defaultHome === 'vibe'
                  ? 'JDLX Chat will open directly on the Vibe music player when you launch the app on this device.'
                  : 'JDLX Chat will open on your conversations list when you launch the app. Change this anytime from settings.'}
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
