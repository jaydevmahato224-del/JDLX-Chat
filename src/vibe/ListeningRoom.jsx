import { useEffect, useState, useSyncExternalStore } from 'react'
import { Crown, Flag, Pause, Play, Plus, RefreshCw, SkipForward, UserPlus, X } from 'lucide-react'
import toast from 'react-hot-toast'
import AvatarImage from '../components/AvatarImage'
import { useChatStore } from '../store/useChatStore'
import { command, manualSyncRoom, openMusic, resumeRoom, useSocial } from './socialStore'
import { roomPosition } from './socialCore'
import { vibePlayer } from './useVibePlayerStore'
import { formatSeconds } from './vibeHelpers'
import { TogetherOptions, VideoQualityControl } from './VibeTogether'
import VibeArtwork from './VibeArtwork'

const subscribePlayer = fn => vibePlayer.subscribe(fn)
const getPlayerError = () => vibePlayer.getState().error

function Timeline({ room, host, run }) {
  const [, tick] = useState(0)
  const [draft, setDraft] = useState(null)
  const duration = (room.track?.duration_ms || 0) / 1000
  useEffect(() => {
    if (!room.playing) return
    const interval = setInterval(() => tick(n => n + 1), 500)
    return () => clearInterval(interval)
  }, [room.playing])
  const time = draft ?? roomPosition(room, performance.now())
  const commit = () => {
    if (draft !== null) run('seek', { position_ms: Math.round(draft * 1000) })
    setDraft(null)
  }
  return <div className="vs-row vs-time">
    <small>{formatSeconds(time)}</small>
    <input type="range" aria-label="Listening position" min={0} max={duration || 1} step={0.25}
      disabled={!duration || !host} value={time} onChange={e => setDraft(Number(e.target.value))}
      onKeyUp={commit} onPointerUp={commit} onPointerCancel={() => setDraft(null)} onBlur={commit} />
    <small>{duration ? formatSeconds(duration) : 'Live'}</small>
  </div>
}

function RoomArt({ track }) {
  const [tint, setTint] = useState()
  const sample = event => {
    // Only read artwork pixels when the origin permits it. External covers
    // still tint the backdrop directly, without proxying or storing images.
    try {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 4
      const ctx = canvas.getContext('2d')
      ctx.drawImage(event.currentTarget, 0, 0, 4, 4)
      const pixels = ctx.getImageData(0, 0, 4, 4).data
      const rgb = [0, 0, 0]
      for (let i = 0; i < pixels.length; i += 4) {
        for (let channel = 0; channel < 3; channel++) rgb[channel] += pixels[i+channel] / 16
      }
      setTint('rgb(' + rgb.map(Math.round).join(',') + ')')
    } catch { /* opaque cross-origin image */ }
  }
  return <div className="vs-art" style={{ '--art-color': tint }}>
    {track?.cover_url && <img className="vs-tint" alt="" aria-hidden="true" src={track.cover_url}
      decoding="async" onLoad={sample} referrerPolicy="no-referrer" />}
    <VibeArtwork title={track?.title} src={track?.cover_url} size="hero" />
    <h3>{track?.title || 'Track unavailable'}</h3>
    <small>{track?.artist_name || 'The host can choose another song.'}</small>
  </div>
}

export default function ListeningRoom({ room, uid, busy }) {
  const host = String(uid) === String(room.host_id)
  const pair = room.mode === 'together'
  const controls = host && !room.held && !room.waiting
  const [confirmEnd, setConfirmEnd] = useState(false)
  const connection = useSocial(s => s.connection)
  const playerError = useSyncExternalStore(subscribePlayer, getPlayerError, getPlayerError)
  const [report, setReport] = useState(null)
  const run = (action, params) => command(action, params).catch(e => toast.error(e.message))
  const panel = view => openMusic(view, { back: { view: 'room' } })
  const submit = async () => {
    const ok = await useChatStore.getState().reportUser({ userId: report.id, reason: 'other', details: 'Listen Together room ' + room.id })
    if (ok) { setReport(null); toast.success('Report sent for review') }
    else toast.error('Could not send report.')
  }
  const isTapPrompt = playerError && /^Tap play/i.test(playerError)
  return <>
    <RoomArt key={room.track_id} track={room.track} />
    <div className="vs-sync" role="status" data-live={connection === 'In sync'}>{connection} · {room.members.length} listening</div>
    {!host && room.playing && !room.held && !room.waiting && (
      <div className="vs-row" style={{ justifyContent: 'center' }}>
        <button type="button" className="vt-sync-btn" disabled={busy}
          onClick={() => manualSyncRoom().catch(err => toast.error(err.message))}>
          <RefreshCw size={14} aria-hidden="true" />
          <span>Sync manually</span>
        </button>
      </div>
    )}
    <Timeline room={room} host={controls} run={run} />
    {playerError && room.playing && (
      <small role={isTapPrompt ? 'status' : 'alert'} className={isTapPrompt ? undefined : 'vs-end'}>
        {playerError}
      </small>
    )}
    {connection === 'Tap to resume' && <button className="vs-primary" type="button" onClick={resumeRoom}>Tap to resume audio</button>}
    {!pair && room.track?.playback_provider === 'youtube' && !room.held && (
      <VideoQualityControl room={room} isAdmin={host} busy={busy} />
    )}
    {controls && <div className="vs-row vs-transport">
      <button className="vs-link" type="button" onClick={() => panel('change')}>Change song</button>
      <button className="vs-play" type="button" disabled={busy || !room.track} aria-label={room.playing ? 'Pause room' : 'Play room'}
        onClick={() => run(room.playing ? 'pause' : 'play')}>{room.playing ? <Pause /> : <Play />}</button>
      <button type="button" className="vs-icon" aria-label="Next in queue" disabled={busy || !room.queue.length}
        onClick={() => run('next')}><SkipForward size={20} /></button>
    </div>}
    {pair && <TogetherOptions room={room} uid={uid} busy={busy} />}
    {room.track?.license?.attribution && <small>{room.track.license.attribution}</small>}
    <div className="vs-row">
      <h3 className="vs-copy">Listeners</h3>
      {host && !pair && <button className="vs-link" type="button" onClick={() => panel('invite')}><UserPlus size={16} /> Invite friends</button>}
    </div>
    {room.members.map(m => <div className="vs-row" key={m.id}>
      <AvatarImage src={m.avatar} className="vs-avatar" fallback={<span className="vs-disc">{m.name?.[0]}</span>} />
      <span className="vs-copy"><strong>{m.name}{uid === m.id && ' · You'}</strong></span>
      {m.id === room.host_id && <span className="vs-label"><Crown size={14} /> {pair ? 'Admin' : 'Host'}</span>}
      {host && !pair && m.id !== uid && <button type="button" className="vs-link" disabled={busy} onClick={() => run('transfer', { user_id: m.id })}>Make host</button>}
      {m.id !== uid && <button type="button" className="vs-icon" aria-label={'Report '+m.name} onClick={() => setReport(m)}><Flag size={15} /></button>}
    </div>)}
    {report && <div className="vs-row"><span className="vs-copy">Report {report.name} to moderators?</span>
      <button type="button" className="vs-link" onClick={submit}>Report</button>
      <button type="button" className="vs-link" onClick={() => setReport(null)}>Cancel</button>
    </div>}
    <div className="vs-row">
      <h3 className="vs-copy">Up next · {room.queue.length}</h3>
      {controls && <button type="button" className="vs-link" onClick={() => panel('enqueue')}><Plus size={16} /> Add song</button>}
    </div>
    {!room.queue.length && <small>The queue is empty.</small>}
    {room.queue.map(t => <div key={t.id} className="vs-row">
      <VibeArtwork size="mini" title={t.title} src={t.cover_url} />
      <div className="vs-copy"><strong>{t.title || 'Track unavailable'}</strong><small>{t.artist_name}</small></div>
      {controls && <button type="button" className="vs-icon" aria-label={'Remove ' + (t.title || 'unavailable track')} disabled={busy}
        onClick={() => run('remove', { track_id: t.id })}><X size={18} /></button>}
    </div>)}
    {pair ? confirmEnd ? <>
      <p>End Vibe Together for both of you?</p>
      <div className="vs-row">
        <button type="button" className="vs-secondary vs-end" disabled={busy} onClick={() => run('leave')}>End for both</button>
        <button type="button" className="vs-secondary" onClick={() => setConfirmEnd(false)}>Cancel</button>
      </div>
    </> : <button type="button" className="vs-secondary vs-end" disabled={busy}
      onClick={() => room.waiting ? run('end') : setConfirmEnd(true)}>{room.waiting ? 'Cancel invitation' : 'Leave session'}</button>
    : <div className="vs-row">
      <button type="button" className="vs-secondary" disabled={busy} onClick={() => run('leave')}>Leave session</button>
      {host && <button type="button" className="vs-secondary vs-end" disabled={busy} onClick={() => run('end')}>End for all</button>}
    </div>}
  </>
}
