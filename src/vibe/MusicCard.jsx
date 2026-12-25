import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowUpRight, Heart, Headphones, MoreHorizontal, Pause, Play } from 'lucide-react'
import toast from 'react-hot-toast'
import { useNavigate } from 'react-router-dom'
import { useChatStore } from '../store/useChatStore'
import { buildAccountPrefKey } from '../utils/accountPrefsStorage'
import { musicApi, resolveMusic, formatDurationMs } from './vibeApi'
import { vibePlayer } from './useVibePlayerStore'
import { favouriteIds, openMusic, useSocial } from './socialStore'
import { availableUses } from './socialCore'
import VibeArtwork from './VibeArtwork'


export function HeartButton({ id }) {
  const uid = useChatStore(s => s.chatUser?.id)
  const [liked, setLiked] = useState(() => favouriteIds(uid).includes(id))
  const toggle = () => {
    const ids = favouriteIds(uid)
    const next = ids.includes(id) ? ids.filter(t => t !== id) : [id, ...ids]
    if (next.length > 100) return toast.error('You can save 100 favourites on this device.')
    try {
      localStorage.setItem(buildAccountPrefKey('vibe_hearts', uid), JSON.stringify(next))
      setLiked(next.includes(id))
      window.dispatchEvent(new Event('jdlx:hearts'))
    } catch { toast.error('This device cannot save favourites.') }
  }
  useEffect(() => {
    const update = () => setLiked(favouriteIds(uid).includes(id))
    update()
    window.addEventListener('jdlx:hearts', update)
    return () => window.removeEventListener('jdlx:hearts', update)
  }, [uid, id])
  return <button type="button" aria-label={liked ? 'Remove favourite' : 'Add to favourites'} aria-pressed={liked}
    className="vs-icon" onClick={toggle}><Heart size={17} fill={liked ? 'currentColor' : 'none'} /></button>
}

export function TrackMenu({ track }) {
  const flags = useChatStore(s => s.featureFlags)
  if (!availableUses(flags).length) return null
  return <button type="button" className="jdlx-vibe-icon-btn" aria-label={'More actions for ' + track.title}
    onClick={() => { vibePlayer.setSheetOpen(false); openMusic('actions', { track }) }}>
    <MoreHorizontal size={19} />
  </button>
}

const subscribe = fn => vibePlayer.subscribe(fn)

function TrackControls({ track, details, onPlaying }) {
  // Non-playing cards keep a stable snapshot during timeupdate events.
  const state = useSyncExternalStore(subscribe, () => {
    const player = vibePlayer.getState()
    return player.currentTrack?.id === track.id && player.currentTrack.social?.use === track.social?.use
      && player.currentTrack.social?.subject === track.social?.subject ? player : null
  }, () => null)
  const active = ['playing', 'loading', 'buffering'].includes(state?.status)
  useEffect(() => {
    onPlaying?.(active)
    return () => onPlaying?.(false)
  }, [active, onPlaying])
  const navigate = useNavigate()
  const inRoom = useSocial(s => Boolean(s.room))
  const toggle = () => {
    if (useSocial.getState().room) return openMusic('room')
    if (active) vibePlayer.pause()
    else if (state) vibePlayer.togglePlayPause()
    else vibePlayer.playTrack(track, [track])
  }
  return <>
    <div className="vs-row">
      <VibeArtwork src={track.cover_url} title={track.title} size="mini" />
      <div className="vs-copy"><strong>{track.title}</strong><small>{track.artist_name}</small></div>
      <button type="button" className="vs-play" aria-label={inRoom ? 'Open listening room' : (active ? 'Pause ' : 'Play ') + track.title} onClick={toggle}>
        {inRoom ? <Headphones /> : active ? <Pause /> : <Play />}
      </button>
    </div>
    <div className="vs-row">
      <progress aria-label="Track progress" value={state?.currentTime || 0} max={state?.duration || track.duration_ms / 1000 || 1} />
      <small>{formatDurationMs(track.duration_ms)}</small>
      {details && <>
        <HeartButton id={track.id} />
        <button type="button" className="vs-icon" aria-label="Open in JDLX Vibe" onClick={() => {
          navigate('/vibe', { replace: true })
          openMusic('actions', { track })
        }}><ArrowUpRight size={18} /></button>
      </>}
    </div>
    {state?.error && <small role="alert">{state.error}</small>}
    {track.license?.attribution && <details><summary>Credits</summary>{track.license.attribution}</details>}
  </>
}

export function MusicCard({ id, use, subject, label, light, onPlaying, details = false }) {
  const card = useRef(null)
  const [visible, setVisible] = useState(!details || typeof IntersectionObserver === 'undefined')
  useEffect(() => {
    if (visible || !card.current) return
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setVisible(true)
    }, { rootMargin: '180px' })
    observer.observe(card.current)
    return () => observer.disconnect()
  }, [visible])
  const [result, setResult] = useState(null)
  const [retry, setRetry] = useState(0)
  const key = JSON.stringify([id, use, subject])
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  useEffect(() => {
    if (!visible) return
    const ctrl = new AbortController()
    resolveMusic(id, { use, subject }, ctrl.signal, youtubeEnabled ? ['b2', 'youtube'] : undefined)
      .then(track => { if (!ctrl.signal.aborted) setResult({ key, track }) })
      .catch(err => { if (!ctrl.signal.aborted) setResult({ key, error: err.message }) })
    return () => ctrl.abort()
  }, [id, use, subject, key, retry, visible, youtubeEnabled])
  return <div ref={card} className="vs-card vs-theme" data-theme={light ? 'light' : 'dark'} onClick={e => e.stopPropagation()}>
    <div className="vs-label">{label || 'JDLX Vibe'}</div>
    {result?.key !== key ? <small role="status">Finding song…</small> : result.track
      ? <TrackControls track={result.track} details={details} onPlaying={onPlaying} />
      : <button type="button" className="vs-link" onClick={() => setRetry(n => n+1)}>{result.error} · Retry</button>}
  </div>
}

export function MusicMessage({ reference, light, roomId }) {
  const together = reference.kind === 'together'
  const enabled = useChatStore(s => reference.kind === 'track' ? s.featureFlags.music_share
    : s.featureFlags.music_listen && (!together || s.featureFlags.music_chat_listen))
  return <div className="vs-message">
    {!enabled ? <small>JDLX Vibe · Music feature unavailable</small> : reference.kind !== 'track'
      ? <button type="button" className="vs-invitation" onClick={e => {
        e.stopPropagation()
        openMusic('invitation', { sid: reference.id, together, roomId })
      }}><Headphones size={21} /> {together ? 'Vibe Together' : 'Listen Together'} <ArrowUpRight size={16} /></button>
      : <MusicCard id={reference.id} use="share" light={light} details />}
    {reference.note && <p className="whitespace-pre-wrap break-words">{reference.note}</p>}
  </div>
}

export function ProfileMusic({ owner, mine = false, light, mood }) {
  const flags = useChatStore(s => s.featureFlags)
  const [data, setData] = useState(null)
  const version = useSocial(s => s.profileVersion)
  const enabled = flags.music_profile || flags.music_mood || (mine && flags.music_status)
  useEffect(() => {
    if (!owner || !enabled) return
    const ctrl = new AbortController()
    musicApi('/profiles/' + owner, null, 'GET', ctrl.signal).then(res => {
      if (!ctrl.signal.aborted) setData({ ...res, owner })
    }).catch(() => setData(null))
    return () => ctrl.abort()
  }, [owner, enabled, version, mood?.music_track_id, mood?.mood_key])
  if (!enabled || !owner) return null
  const own = data?.owner === owner
  return <div className="vs-profiles">
    {own && flags.music_mood && data.mood && mood && <MusicCard id={data.mood} use="mood" subject={Number(owner)} light={light} label={data.emoji + ' Mood song'} />}
    {own && flags.music_profile && data.profile && <MusicCard id={data.profile} use="profile" subject={Number(owner)} light={light} label="Profile song" />}
    {mine && <button type="button" className="vs-secondary" onClick={() => openMusic('settings')}>Music &amp; visibility</button>}
  </div>
}
