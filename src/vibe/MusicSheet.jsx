import { vibeProviders } from './vibeProviders'
import { useEffect, useState } from 'react'
import { Check, ChevronDown, ChevronRight, FolderOpen, Headphones, Heart, ListMusic, Music, Radio, Search, Send, Smile, Trash2, UserRound, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { clearVibePlays } from './vibeHistory'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import AvatarImage from '../components/AvatarImage'
import { musicApi, resolveMusic, formatDurationMs } from './vibeApi'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import { availableUses, musicMessage } from './socialCore'
import { closeMusic, command, favouriteIds, openMusic, openTogether, profileChanged, startRoom, startTogether, useSocial } from './socialStore'
import { pairContext } from './together'
import { EntryToggle } from './VibeTogether'
import { HeartButton, MusicCard } from './MusicCard'
import TrackPicker from './TrackPicker'
import ListeningRoom from './ListeningRoom'
import VibeArtwork from './VibeArtwork'
import { PlaylistPicker } from './VibePlaylistsSheet'

const titles = {
  together: 'Vibe Together', togetherConfirm: 'Vibe Together', switch: 'Switch listening sessions?',
  chat: 'Music in chat', share: 'Share in Chat', listen: 'Listen Together', mood: 'Mood song',
  profile: 'Profile song', actions: 'Song details', settings: 'Music & visibility', room: 'Listen Together',
  send: 'Share in Chat', invite: 'Invite friends', invitation: 'Listening invitation',
  enqueue: 'Add to queue', change: 'Change song', favourites: 'Favourites', choose: 'Select a song',
  playlists: 'Add to playlist',
}
const actions = {
  share: [Send, 'Share in Chat'], mood: [Smile, 'Set as Mood Song'], profile: [UserRound, 'Set as Profile Song'],
  listen: [Headphones, 'Listen Together'], status: [Radio, 'Add to Music Status'],
}
const fail = err => toast.error(err.message || 'Unable to complete this action.')

function Option({ icon: Icon, children, ...props }) {
  return <button type="button" className="vs-option" {...props}>
    <span className="vs-disc"><Icon size={18} /></span><span className="vs-copy">{children}</span>
    <ChevronRight size={16} />
  </button>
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

function SongCredits({ license }) {
  if (!license) return null
  const label = [license.code, license.version].filter(Boolean).join(' ')
  const source = formatSourceLabel(license.source_name)
  return <>
    {license.attribution && <small>{license.attribution}</small>}
    {(source || label || license.url || license.source_landing_url) && <small className="vs-song-credits">
      {license.source_landing_url
        ? <a href={license.source_landing_url} target="_blank" rel="noopener noreferrer">{source || 'Original source'}</a>
        : source}
      {license.url
        ? <a href={license.url} target="_blank" rel="noopener noreferrer">{label || 'License'}</a>
        : label}
    </small>}
  </>
}

function Summary({ track, heart = false }) {
  return <div className="vs-summary vs-row">
    <VibeArtwork size="card" src={track.cover_url} title={track.title} />
    <div className="vs-copy"><strong>{track.title}</strong><small>{track.artist_name} · {formatDurationMs(track.duration_ms)}</small></div>
    {heart && <HeartButton id={track.id} />}
  </div>
}

function CurrentSong({ flags, onChoose }) {
  const { currentTrack: track, status } = useVibeCatalogueState()
  if (!track || track.social || !['playing', 'paused', 'buffering', 'loading'].includes(status)) return null
  const eligible = availableUses(flags, track).includes('listen')
  return <div className="vs-summary vt-current">
    <div className="vs-label">Private player · Only you</div>
    <div className="vs-row">
      <VibeArtwork size="mini" src={track.cover_url} title={track.title} />
      <span className="vs-copy"><strong>{track.title}</strong><small>{track.artist_name}</small></span>
    </div>
    {eligible ? <button type="button" className="vs-secondary" onClick={() => onChoose(track, true)}>
      <Headphones size={16} /> Invite with this song
    </button> : <small>This song isn’t approved for shared listening. Your friend can’t hear it.</small>}
  </div>
}

function Recipients({ panel, targets }) {
  const [query, setQuery] = useState('')
  const [selected, select] = useState(() => targets('').filter(row => String(row.id) === String(panel.roomId)).map(row => row.id))
  const [note, setNote] = useState('')
  const [sending, setSending] = useState(false)
  const [granted, setGranted] = useState([])
  const invite = panel.view === 'invite'
  const rows = targets(query)
  const send = async () => {
    if (sending) return
    setSending(true)
    const uid = useChatStore.getState().chatUser?.id
    const session = useSocial.getState().room
    let sent = 0
    try {
      if (!invite) {
        const shareProviders = panel.track?.playback_provider === 'youtube' ? ['youtube'] : undefined
        await resolveMusic(panel.track.id, { use: 'share' }, undefined, shareProviders)
      }
      for (const id of selected) {
        if (!targets('').some(row => row.id === id)) throw new Error('Chat no longer available.')
        if (uid !== useChatStore.getState().chatUser?.id || useSocial.getState().panel !== panel) return
        if (invite && !granted.includes(id)) {
          await command('invite', { room_id: Number(id) })
          setGranted(prev => [...prev, id])
        }
        const store = useChatStore.getState()
        if (uid !== store.chatUser?.id) return
        const text = musicMessage(panel.track, note, invite ? session.id : '')
        const result = await store.sendRoomMessage(id, text, null, 'text')
        if (!result?.success) throw new Error(result?.error || 'Could not send to this chat.')
        select(prev => prev.filter(x => x !== id))
        sent++
      }
      if (useSocial.getState().panel === panel) {
        toast.success(invite ? 'Invitations sent' : 'Music shared')
        openMusic(invite ? 'room' : null)
      }
    } catch (err) {
      toast.error((sent ? sent + ' sent. ' : '') + err.message)
    } finally { setSending(false) }
  }
  return <>
    {panel.track && <Summary track={panel.track} />}
    <label className="vs-field"><Search size={17} /><input type="search" placeholder="Search chats and groups"
      value={query} onChange={e => setQuery(e.target.value)} /></label>
    <div className="vs-recipients">
      {!rows.length && <small>No eligible chats found. Check your contacts and chat locks.</small>}
      {rows.map(row => {
        const active = selected.includes(row.id)
        return <button key={row.id} type="button" className="vs-option" aria-pressed={active} disabled={sending || (!active && selected.length >= 10)}
          onClick={() => select(active ? selected.filter(id => id !== row.id) : [...selected, row.id])}>
          <AvatarImage src={row.avatar} className="vs-avatar" fallback={<span className="vs-disc">{row.name[0]}</span>} />
          <span className="vs-copy"><strong>{row.name}</strong><small>{row.group ? 'Group' : 'Private chat'}</small></span>
          {active && <Check size={18} />}
        </button>
      })}
    </div>
    <input className="vs-field" value={note} maxLength={1000} placeholder="Add a message (optional)" onChange={e => setNote(e.target.value)} />
    <button type="button" className="vs-primary" disabled={!selected.length || sending} onClick={send}>
      <Send size={16} />{sending ? 'Sending…' : (invite ? 'Invite' : 'Send') + ' · ' + selected.length}
    </button>
  </>
}

function Invitation({ panel }) {
  const { sid, together, roomId } = panel
  const [result, setResult] = useState(null)
  const [declined, setDeclined] = useState(false)
  const room = useSocial(s => s.room)
  const busy = useSocial(s => s.busy)
  const providers = useChatStore(s => vibeProviders(s.featureFlags))
  useEffect(() => {
    const ctrl = new AbortController()
    setResult(null)
    const baseBody = together ? { ...pairContext(roomId), action: 'preview' } : {}
    const body = providers ? { ...baseBody, providers } : baseBody
    musicApi('/sessions/' + sid, body, 'POST', ctrl.signal)
      .then(data => { if (!ctrl.signal.aborted) setResult(data) })
      .catch(err => { if (!ctrl.signal.aborted) setResult({ error: err.message }) })
    return () => ctrl.abort()
  }, [sid, roomId, together, providers])
  if (declined) return <p>Invitation declined.</p>
  if (!result) return <small role="status">Checking invitation…</small>
  if (result.error) return <p>{result.error}</p>
  if (room && room.id !== sid) return <Option icon={Headphones}
    onClick={() => openMusic('switch', { back: panel })}>Leave your current room first</Option>
  const decline = async () => {
    try {
      const context = together ? pairContext(roomId) : {}
      const probeBody = providers ? { providers } : {}
      const current = together ? result : await musicApi('/sessions/' + sid, probeBody)
      await musicApi('/sessions/' + sid, { ...context, action: 'decline', revision: current.revision })
      setDeclined(true)
    } catch (err) { fail(err) }
  }
  return <>
    {result.track ? <Summary track={result.track} /> : <small>Current track unavailable.</small>}
    <p>{together ? 'Only you and your chat partner can join. The music admin controls both players. You can mute or leave anytime.'
      : 'Joining shares your name and avatar with listeners. Music follows the host on this device.'}</p>
    {together && <EntryToggle roomId={roomId} />}
    <button type="button" className="vs-primary" disabled={busy || (!result.track && result.state === 'invited')}
      onClick={() => (together ? startTogether(roomId, null, result) : startRoom(null, sid)).catch(fail)}>
      {room ? 'Open room' : together && result.state === 'joined' ? 'Continue on this device' : 'Join & listen'}</button>
    {result.state === 'invited' && <button type="button" className="vs-secondary" onClick={decline}>Decline</button>}
  </>
}

function Associations({ panel, light, uses, uid, mood }) {
  const [mine, setMine] = useState(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const use = panel.view
  const version = useSocial(s => s.profileVersion)
  useEffect(() => {
    const ctrl = new AbortController()
    musicApi('/profiles/' + uid, null, 'GET', ctrl.signal)
      .then(data => {
        if (ctrl.signal.aborted) return
        setError('')
        setMine(data)
      })
      .catch(e => { if (!ctrl.signal.aborted) setError(e.message) })
    return () => ctrl.abort()
  }, [uid, version, retry])
  const save = async (kind, fields) => {
    if (saving) return
    setSaving(true)
    try {
      const data = await musicApi('/profile', { use: kind, ...fields }, 'PUT')
      if (useChatStore.getState().chatUser?.id !== uid) return
      setMine(data)
      profileChanged()
      if (kind === 'status') useChatStore.getState().fetchStatuses()
      else if (useSocial.getState().panel === panel) openMusic(null)
      toast.success(kind === 'status' ? 'Visibility saved' : fields.track_id ? 'Song saved' : 'Song removed')
    } catch (err) { fail(err) } finally { setSaving(false) }
  }
  if (error) return <>
    <p role="alert">{error}</p>
    <button type="button" className="vs-secondary" onClick={() => {
      setError('')
      setMine(null)
      setRetry(n => n + 1)
    }}>Retry</button>
  </>
  if (!mine) return <small>Loading settings…</small>
  if (use === 'settings') return <>
    {uses.includes('mood') && !mood && <p>Choose a mood in Chats to attach a song.</p>}
    {uses.includes('mood') && mood && <Option icon={Smile} onClick={() => openMusic('mood', { back: panel })}>{mood.emoji} Mood song</Option>}
    {uses.includes('profile') && <Option icon={Music} onClick={() => openMusic('profile', { back: panel })}>{mine.profile ? 'Change profile song' : 'Choose profile song'}</Option>}
    {uses.includes('status') && <label className="vs-option">
      <input type="checkbox" checked={!mine.hide_statuses} disabled={saving} onChange={e => save('status', { hide_statuses: !e.target.checked })} />
      Show friends’ music statuses
    </label>}
  </>
  if (use === 'mood' && (!mood || (panel.mood && mood.mood_key !== panel.mood.mood_key))) return <p>Choose your current mood in Chats first.</p>
  const set = id => save(use, { track_id: id, mood_key: mood?.mood_key })
  return <>
    <p>{use === 'mood' ? mood.emoji + ' ' + mood.label + ' · Uses the same audience and expiry as your mood.' : 'Visible to unblocked friends until removed.'}</p>
    {mine[use] && <MusicCard id={mine[use]} use={use} subject={uid} light={light} label="Current song" />}
    {panel.track ? <>
      <Summary track={panel.track} />
      <button type="button" className="vs-primary" disabled={saving} onClick={() => set(panel.track.id)}>Set as {use} song</button>
    </> : <Option icon={Music} onClick={() => openMusic('choose', { use, back: panel })}>Select a song</Option>}
    {mine[use] && <button type="button" className="vs-link" disabled={saving} onClick={() => set(null)}>Remove song</button>}
    {use === 'mood' && <button className="vs-secondary" type="button" onClick={() => openMusic(null)}>Skip</button>}
  </>
}

export default function MusicSheet({ panel, light, targets, activeChat, activeChatName }) {
  const { view, track } = panel
  const ref = useDialogA11y(true, closeMusic, 'h2')
  const flags = useChatStore(s => s.featureFlags)
  const flagStatus = useChatStore(s => s.featureFlagStatus)
  const refreshFlags = useChatStore(s => s.fetchFeatureFlags)
  const uid = useChatStore(s => s.chatUser?.id)
  const mood = useChatStore(s => s.myMood)
  const room = useSocial(s => s.room)
  const busy = useSocial(s => s.busy)
  const { currentTrack, status } = useVibeCatalogueState()
  const uses = availableUses(flags, track)
  const pair = room?.mode === 'together'
  const together = panel.together || view === 'together' || view === 'togetherConfirm' || (view === 'room' && pair)
  // The open conversation is already checked by ChatConversation. A paginated
  // recipient list can omit it, especially when entering from a notification.
  const inChat = Boolean(activeChat && String(activeChat) === String(panel.roomId))
  const targetName = activeChatName || 'your friend'
  const available = Boolean(flags.music_chat_listen && flags.music_listen)
  const starting = view === 'together' || view === 'togetherConfirm'
  const checking = flagStatus === 'loading' || flagStatus === 'idle'
  useEffect(() => {
    if (inChat && (view === 'chat' || view === 'together') && !available) refreshFlags()
  }, [inChat, view, available, refreshFlags])
  const back = { back: panel }
  const [favourites] = useState(() => view === 'favourites' ? favouriteIds(uid) : null)
  const playPrivately = (song, queue = [song]) => {
    openMusic(null)
    vibePlayer.openTrack(song, queue)
  }
  const choose = (t, fromPlayer = false) => {
    if (view === 'together') openMusic('togetherConfirm', { ...back, track: t, roomId: panel.roomId, name: panel.name, fromPlayer })
    else if (view === 'share') openMusic('send', { ...back, track: t, roomId: panel.roomId })
    else if (view === 'listen') startRoom(t.id).then(() => {
      if (panel.roomId && useSocial.getState().room) openMusic('invite', { roomId: panel.roomId, back: { view: 'room' } })
    }).catch(fail)
    else if (view === 'choose') openMusic(panel.use, { track: t, ...back, mood: panel.use === 'mood' ? mood : null })
    else if (view === 'favourites') openMusic('actions', { track: t, ...back })
    else command(view, { track_id: t.id }).then(() => openMusic('room')).catch(fail)
  }
  const launch = use => {
    if (use === 'listen') return startRoom(track.id).catch(fail)
    openMusic(use === 'share' ? 'send' : use, { track, ...back, mood: use === 'mood' ? mood : null })
  }
  if (starting && !inChat) return null
  const ytRoomOpen = room?.track?.playback_provider === 'youtube' &&
    currentTrack?.id === room.track_id && (status !== 'paused' || vibePlayer.hasYouTubePlayer()) &&
    ['room', 'change', 'enqueue', 'invite', 'switch', 'actions'].includes(view)
  return <div className="vs-backdrop" data-yt-room={ytRoomOpen ? 'true' : undefined} onClick={e => { if (e.target === e.currentTarget) closeMusic() }}>
    <section ref={ref} className="vs-sheet vs-theme" data-theme={light ? 'light' : 'dark'} data-view={view}
      role="dialog" aria-modal="true" aria-labelledby="vs-heading" tabIndex={-1}>
      <header className="vs-row">
        <span className="vs-disc"><Headphones size={18} /></span>
        <h2 className="vs-copy" id="vs-heading" tabIndex={-1}>{together ? 'Vibe Together' : titles[view]}</h2>
        <button type="button" className="vs-icon" aria-label={view === 'room' ? 'Minimize room' : 'Close music menu'} onClick={closeMusic}>
          {view === 'room' ? <ChevronDown /> : <X size={19} />}
        </button>
      </header>
      <div className="vs-body">
        {view === 'switch' && <>
          <p>Leave the current session first? A private session ends for both listeners.</p>
          <button type="button" className="vs-primary" disabled={busy} onClick={async () => {
            try {
              await command('leave')
              if (useChatStore.getState().chatUser?.id !== uid || useSocial.getState().room) return
              if (panel.track) playPrivately(panel.track)
              else if (panel.back) openMusic(panel.back.view, panel.back)
            } catch (err) { fail(err) }
          }}>{panel.track ? 'Leave & play privately' : 'Leave session'}</button>
          <button type="button" className="vs-secondary" onClick={closeMusic}>Cancel</button>
        </>}
        {view === 'actions' && <>
          <Summary track={track} heart />
          {pair && <Option icon={Music} onClick={() => openMusic('switch', { track, ...back })}>Play privately</Option>}
          <SongCredits license={track.license} />
          {!room && <Option icon={Music} onClick={() => playPrivately(track)}>Play in Vibe</Option>}
          {track?.id && <Option icon={ListMusic} onClick={() => openMusic('playlists', { track, ...back })}>
            Add to playlist
          </Option>}
          {uses.map(use => {
            const [Icon, label] = actions[use]
            if (use === 'listen' && pair) return null
            if (use === 'listen' && room && String(room.host_id) === String(uid) && room.track_id !== track.id) {
              return <Option key={use} icon={Headphones} disabled={busy} onClick={() =>
                command('change', { track_id: track.id }).then(() => openMusic('room')).catch(fail)
              }>Change room song</Option>
            }
            if (use === 'listen' && room) return <Option key={use} icon={ListMusic} onClick={() => openMusic('room')}>Open room</Option>
            return <Option key={use} icon={Icon} disabled={busy || (use === 'mood' && !mood)} onClick={() => launch(use)}>
              {label}{use === 'mood' && !mood && <small>Choose your mood in Chats first</small>}
            </Option>
          })}
          {panel.historyEntry && track.id && <Option icon={Trash2} onClick={() => {
            if (!clearVibePlays(uid, track.id)) return toast.error('Could not update listening history on this device.')
            closeMusic()
          }}>Remove from listening history</Option>}
          {!uses.length && <small>Social uses are unavailable for this song.</small>}
        </>}
        {view === 'chat' && <>
          {typeof panel.onDeviceAudio === 'function' && (
            <Option icon={FolderOpen} onClick={() => panel.onDeviceAudio()}>
              Send from device<small>MP3, M4A, OGG, FLAC, WAV, AAC, WEBM</small>
            </Option>
          )}
          {inChat && <Option icon={Headphones} onClick={() => openTogether(panel.roomId, targetName, panel)}>
            <strong>Vibe Together</strong><small>{available ? 'Private listening · ' + targetName : 'Check availability in this chat'}</small>
          </Option>}
          {inChat && available && !room && <EntryToggle key={panel.roomId} roomId={panel.roomId} />}
          {uses.includes('share') && <Option icon={Send} onClick={() => openMusic('share', { ...back, roomId: panel.roomId })}>Share in Chat</Option>}
          {uses.includes('listen') && !pair && <Option icon={Headphones} onClick={() => openMusic(room ? 'room' : 'listen', room ? {} : { ...back, roomId: panel.roomId })}>{room ? 'Open listening room' : 'Listen Together'}</Option>}
        </>}
        {starting && !available && <>
          <p role="status">{checking ? 'Checking availability…' : flagStatus === 'error'
            ? 'Couldn’t check Vibe Together. Check your connection and try again.'
            : 'Vibe Together is turned off for this app. You can check again later.'}</p>
          {!checking && <button type="button" className="vs-secondary" onClick={() => refreshFlags()}>Check again</button>}
        </>}
        {view === 'together' && available && <>
          <div className="vt-intro">
            <strong>Listen with {panel.name || targetName}</strong>
            <p>Pick a song and send an invite. You’ll hear it in sync once your friend joins.</p>
          </div>
          {!room && <CurrentSong flags={flags} onChoose={choose} />}
          <EntryToggle key={panel.roomId} roomId={panel.roomId} />
        </>}
        {view === 'togetherConfirm' && available && <>
          <Summary track={track} />
          <p>Invite {panel.name || targetName} to listen in this chat. Music starts when they join. You control the shared queue until you pass control.</p>
          {panel.fromPlayer && <small>Both players will start from your position when you send the invite.</small>}
          <EntryToggle roomId={panel.roomId} />
          {room ? <button type="button" className="vs-primary" disabled={busy}
            onClick={() => openMusic('switch', { ...back, roomId: panel.roomId, together: true })}>Switch sessions to continue</button>
            : <button type="button" className="vs-primary" disabled={busy}
              onClick={() => startTogether(panel.roomId, track.id, null, panel.fromPlayer).catch(fail)}>{busy ? 'Starting…' : 'Send invitation'}</button>}
        </>}
        {['send','invite'].includes(view) && <Recipients panel={panel} targets={targets} />}
        {view === 'invitation' && <Invitation key={panel.sid} panel={panel} />}
        {['settings','mood','profile'].includes(view) && <Associations {...{ panel, light, uses, uid, mood }} />}
        {view === 'playlists' && track && <PlaylistPicker uid={uid} track={track} onDone={() => openMusic(null)} />}
        {view === 'room' && room && <ListeningRoom room={room} uid={uid} busy={busy} />}
        {(['choose','listen','share','enqueue','change','favourites'].includes(view) || (view === 'together' && available)) && (
          favourites && !favourites.length ? <p><Heart size={18} /> Save songs with the heart on a music card. Favourites stay on this device.</p> :
            <TrackPicker key={JSON.stringify(vibeProviders(flags))} use={view === 'choose' ? panel.use : view === 'share' ? 'share' : favourites ? undefined : 'listen'}
              onPlay={view === 'favourites' && !room ? playPrivately : undefined}
              together={!flags.vibe_youtube_only && flags.music_lyrics && (view === 'together' || (pair && ['change','enqueue'].includes(view)))}
              busy={busy} favourites={favourites} mood={panel.use === 'mood' ? mood : null} light={light} choose={choose} />
        )}
      </div>
    </section>
  </div>
}
