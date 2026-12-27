import { useEffect, useMemo, useState } from 'react'
import { ChevronDown, Crown, Headphones, Music2, Pause, Play, RefreshCw, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { useVibePlayerState, vibePlayer } from './useVibePlayerStore'
import { musicApi } from './vibeApi'
import { cueIndex } from './socialCore'
import { command, deliverTogether, manualSyncRoom, muteTogether, openMusic, resumeRoom, setRoomVideoQuality, useSocial } from './socialStore'
import { entryPlayback, pairContext, recentTogetherInvite } from './together'
import { YT_QUALITY_LEVELS, formatYouTubeQuality } from './youtubePlayerAdapter'
import VibeArtwork from './VibeArtwork'

const run = action => command(action).catch(err => toast.error(err.message))

export function VideoQualityControl({ room, isAdmin, busy }) {
  const player = useVibePlayerState()
  const videoQuality = player.videoQuality || 'auto'
  const effectiveQuality = player.effectiveQuality || 'auto'
  const autoDowngraded = Boolean(player.autoDowngraded)
  const roomQuality = room?.video_quality || 'auto'
  const activeValue = videoQuality === 'auto'
    ? (autoDowngraded && effectiveQuality !== 'auto'
      ? `Auto · ${formatYouTubeQuality(effectiveQuality)}`
      : 'Auto')
    : formatYouTubeQuality(videoQuality)
  const select = (value) => {
    if (isAdmin && room?.mode === 'together') {
      setRoomVideoQuality(value)
    } else {
      vibePlayer.setVideoQuality(value)
    }
  }
  return <div className="vt-quality" role="group" aria-label="Video quality">
    <div className="vs-row">
      <span className="vs-label"><SlidersHorizontal size={13} aria-hidden="true" /> Video quality</span>
      <small className="vt-quality-active">{activeValue}{autoDowngraded ? ' · smooth' : ''}</small>
    </div>
    <div className="vt-quality-chips">
      {YT_QUALITY_LEVELS.map(level => (
        <button key={level.value} type="button" className="vt-quality-chip"
          aria-pressed={videoQuality === level.value}
          disabled={busy}
          onClick={() => select(level.value)}>
          {level.label}
        </button>
      ))}
    </div>
    <small>
      {isAdmin
        ? 'Controls room quality · auto-lowers on slow internet.'
        : `Admin set ${formatYouTubeQuality(roomQuality)} · tap to adjust locally for smoother playback.`}
    </small>
  </div>
}

export function EntryToggle({ roomId }) {
  const uid = useChatStore(s => s.chatUser?.id)
  const [enabled, setEnabled] = useState(() => entryPlayback(uid, roomId))
  return <label className="vt-option">
    <span className="vs-copy">Auto-play on chat entry<small>Resume a joined session on this device</small></span>
    <input type="checkbox" role="switch" checked={enabled}
      onChange={e => setEnabled(entryPlayback(uid, roomId, e.target.checked))} />
  </label>
}

function useTimedText(room) {
  const { id, room_id, track_id, lyricsVersion, waiting } = room
  const [retry, setRetry] = useState(0)
  const [text, setText] = useState(null)
  useEffect(() => {
    if (!lyricsVersion || waiting) return
    const ctrl = new AbortController()
    const load = async () => {
      try {
        const data = await musicApi('/sessions/' + id, { ...pairContext(room_id), action: 'lyrics',
          track_id, version: lyricsVersion }, 'POST', ctrl.signal)
        if (!ctrl.signal.aborted && data.version === lyricsVersion && data.track_id === track_id) {
          setText({ ...data, id })
        }
      } catch {
        if (!ctrl.signal.aborted) setText({ id, version: lyricsVersion, track_id, failed: true })
      }
    }
    load()
    return () => ctrl.abort()
  }, [id, room_id, track_id, lyricsVersion, waiting, retry])
  const current = text?.id === id && text.version === lyricsVersion && text.track_id === track_id
  return { cues: current ? text.cues : null, failed: current && text.failed,
    retry: () => { setText(null); setRetry(n => n + 1) } }
}

function Lyrics({ room, expanded }) {
  const { cues, failed, retry } = useTimedText(room)
  const player = useVibePlayerState()
  if (!room.lyricsVersion) return expanded ? <small>Synced lyrics unavailable for this recording.</small> : null
  if (failed) return expanded ? <button type="button" className="vs-link" onClick={retry}>Lyrics unavailable · Retry</button> : null
  const same = player.currentTrack?.social?.subject === room.id && player.currentTrack?.id === room.track_id
  const time = same && room.playing ? player.currentTime * 1000 : room.position_ms
  const index = cueIndex(cues || [], time)
  const line = cues?.[index]?.[1]
  if (!expanded) return <div className="vt-line"><Music2 size={13} />
    <span dir="auto">{line || (cues ? 'Instrumental' : 'Loading lyrics…')}</span></div>
  return <div className="vt-lyrics" aria-label="Synced lyrics">
    <small dir="auto">{cues?.[index - 1]?.[1]}</small>
    <strong dir="auto">{line || (cues ? 'Instrumental' : 'Loading lyrics…')}</strong>
    <small dir="auto">{cues?.[index + 1]?.[1]}</small>
  </div>
}

export function TogetherOptions({ room, uid, busy }) {
  const hidden = useSocial(s => s.lyricsHidden)
  const muted = useSocial(s => s.muted)
  const failed = useSocial(s => s.deliveryFailed)
  const player = useVibePlayerState()
  const admin = String(uid) === String(room.host_id)
  const pending = room.pending
  const incoming = pending && String(pending.from) !== String(uid)
  const isYouTube = room.track?.playback_provider === 'youtube'
  return <>
    {room.waiting ? <div className="vt-notice">
      <Headphones size={18} />{failed ? 'Invitation could not be delivered.' : 'Waiting for your partner to join.'}
      {failed && <button type="button" className="vs-link" onClick={deliverTogether}>Retry invite</button>}
    </div> : <>
      {isYouTube ? <small>Synced lyrics aren’t available for YouTube tracks.</small> : (!hidden && <Lyrics room={room} expanded />)}
      {isYouTube && !room.held && <VideoQualityControl room={room} isAdmin={admin} busy={busy} />}
      {player.mutedByAutoplay && !muted && (
        <button className="vs-primary" type="button" onClick={() => vibePlayer.unmuteAutoplay()}>
          <Volume2 size={16} /> Tap to unmute sound
        </button>
      )}
      {room.needs_ready && <button className="vs-primary" type="button" disabled={busy} onClick={() => run('ready')}>Resume together</button>}
      {!room.held && (pending ? <div className="vs-summary vt-transfer">
        <strong>{incoming ? (admin ? 'Your partner requested music control' : 'Take over music control?') : 'Waiting for a response'}</strong>
        <small>The song and queue stay in place. Requests expire after 30 seconds.</small>
        <div className="vs-row">
          {incoming && <button type="button" className="vs-primary" disabled={busy} onClick={() => run('accept')}>{admin ? 'Approve' : 'Accept'}</button>}
          <button type="button" className="vs-secondary" disabled={busy} onClick={() => run('cancel')}>{incoming ? 'Decline' : 'Cancel request'}</button>
        </div>
      </div> : <button type="button" className="vs-secondary" disabled={busy}
        onClick={() => run(admin ? 'offer' : 'request')}><Crown size={16} />{admin ? 'Pass music control' : 'Request music control'}</button>)}
      <div className="vs-row">
        {!admin && room.playing && !room.held && (
          <button type="button" className="vs-secondary" disabled={busy} onClick={() => manualSyncRoom().catch(err => toast.error(err.message))}>
            <RefreshCw size={15} /> Sync now
          </button>
        )}
        <button type="button" className="vs-secondary" onClick={muteTogether}>{muted ? 'Unmute here' : 'Mute here'}</button>
        {!isYouTube && room.lyricsVersion && <button type="button" className="vs-secondary" onClick={() => useSocial.setState({ lyricsHidden: !hidden })}>
          {hidden ? 'Show lyrics' : 'Hide lyrics'}</button>}
      </div>
    </>}
    <EntryToggle roomId={room.room_id} />
  </>
}

function ActiveBar({ room, light, compact }) {
  const uid = useChatStore(s => s.chatUser?.id)
  const admin = String(room.host_id) === String(uid)
  const owner = room.members.find(m => m.id === room.host_id)
  const { muted, lyricsHidden, connection, busy, deliveryFailed } = useSocial()
  const mutedByAutoplay = useVibePlayerState().mutedByAutoplay
  const incoming = room.pending && String(room.pending.from) !== String(uid)
  const special = incoming ? (admin ? 'Control requested' : 'Control offered') :
    deliveryFailed && room.waiting ? 'Retry invitation' : connection
  const needsTap = connection === 'Tap to resume'
  const isYouTube = room.track?.playback_provider === 'youtube'
  return <section className="vt-strip vs-theme" data-theme={light ? 'light' : 'dark'} aria-label="Vibe Together">
    <div className="vt-top">
      <button className="vt-info" type="button" onClick={() => openMusic('room')} aria-label="Open Vibe Together">
        <VibeArtwork src={room.track?.cover_url} size="mini" title={room.track?.title} />
        <span className="vs-copy"><strong>{room.track?.title || 'Vibe Together'}</strong>
          <small>{isYouTube ? 'YouTube · ' : ''}{special} · {admin ? 'You' : owner?.name || 'Partner'} · Admin</small></span>
        <ChevronDown size={16} />
      </button>
      {room.needs_ready || needsTap ? <button className="vs-link" type="button" disabled={busy}
        onClick={needsTap ? resumeRoom : () => run('ready')}>Resume</button>
        : admin && !room.waiting && !room.held ? <button type="button" className="vs-play"
          disabled={busy || !room.track} aria-label={room.playing ? 'Pause for both' : 'Play for both'}
          onClick={() => run(room.playing ? 'pause' : 'play')}>{room.playing ? <Pause /> : <Play />}</button>
        : !admin && room.playing && !room.waiting && !room.held && (
          <button type="button" className="vt-sync-btn" disabled={busy} aria-label="Sync with admin"
            title="Sync to admin position"
            onClick={() => manualSyncRoom().catch(err => toast.error(err.message))}>
            <RefreshCw size={14} aria-hidden="true" />
            <span>Sync</span>
          </button>
        )}
      <button type="button" className="vs-icon" aria-label={mutedByAutoplay && !muted ? 'Unmute autoplay sound' : muted ? 'Unmute here' : 'Mute here'}
        aria-pressed={muted || mutedByAutoplay} onClick={() => mutedByAutoplay && !muted ? vibePlayer.unmuteAutoplay() : muteTogether()}>
        {muted || mutedByAutoplay ? <VolumeX size={19} /> : <Volume2 size={19} />}
      </button>
    </div>
    {!compact && !lyricsHidden && !room.waiting && !isYouTube && <Lyrics room={room} />}
  </section>
}

function IncomingInvite({ roomId, messages, light }) {
  const uid = useChatStore(s => s.chatUser?.id)
  const enabled = useChatStore(s => s.featureFlags.music_listen && s.featureFlags.music_chat_listen)
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  const candidate = useMemo(() => enabled && recentTogetherInvite(messages, roomId, uid), [enabled, messages, roomId, uid])
  const { sid, until } = candidate || {}
  const [preview, setPreview] = useState(null)
  const [dismissed, setDismissed] = useState(null)
  useEffect(() => {
    if (!sid || dismissed === sid || until <= Date.now()) return
    const ctrl = new AbortController()
    const timer = setTimeout(() => { ctrl.abort(); setDismissed(sid) }, until - Date.now())
    const body = { ...pairContext(roomId), action: 'preview', ...(youtubeEnabled ? { providers: ['b2', 'youtube'] } : {}) }
    musicApi('/sessions/' + sid, body, 'POST', ctrl.signal)
      .then(data => {
        if (!ctrl.signal.aborted && data.id === sid && data.mode === 'together' && data.state === 'invited' &&
            String(data.room_id) === String(roomId) && data.track) setPreview(data)
      }).catch(() => { /* The original chat card stays available for manual retry. */ })
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [sid, until, dismissed, roomId, youtubeEnabled])
  if (!sid || dismissed === sid || preview?.id !== sid) return null
  return <section className="vt-strip vs-theme" data-theme={light ? 'light' : 'dark'} aria-label="Vibe Together invitation">
    <div className="vt-top">
      <button type="button" className="vt-info" aria-haspopup="dialog" onClick={() => {
        setDismissed(sid)
        openMusic('invitation', { sid, roomId, together: true })
      }}>
        <Headphones size={19} />
        <span className="vs-copy" role="status"><strong>Vibe Together invite</strong><small>{preview.track.title}</small></span>
        <span className="vs-label">View invite</span>
      </button>
      <button type="button" className="vs-icon" aria-label="Dismiss invitation banner" onClick={() => setDismissed(sid)}><X size={17} /></button>
    </div>
  </section>
}

export default function TogetherBar({ roomId, messages, ...props }) {
  const room = useSocial(s => s.room)
  if (room?.mode !== 'together' || String(room.room_id) !== String(roomId)) {
    return messages?.length ? <IncomingInvite key={roomId} roomId={roomId} messages={messages} light={props.light} /> : null
  }
  return <ActiveBar key={room.id} room={room} {...props} />
}
