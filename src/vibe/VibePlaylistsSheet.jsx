import { memo, useEffect, useState } from 'react'
import {
  Check, ChevronLeft, ListMusic, Loader2, Pause, Pencil, Play, Plus,
  RefreshCw, Shuffle, Trash2, Video, WifiOff, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { shuffleTracks } from './catalogue'
import { openMusic } from './socialStore'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import { useVibePlaylists } from './useVibePlaylists'
import VibeArtwork from './VibeArtwork'
import {
  MAX_PLAYLIST_NAME,
  PLAYLIST_ACCENTS,
  createVibePlaylist,
  deleteVibePlaylist,
  getPlaylistAccent,
  readVibePlaylists,
  removeTrackFromPlaylist,
  renameVibePlaylist,
  subscribeVibePlaylists,
  toggleTrackInPlaylist,
} from './vibePlaylists'

function PlaylistCollage({ accentId, tracks = [], title }) {
  const accent = getPlaylistAccent(accentId)
  const covers = tracks.slice(0, 4)
  return (
    <div
      className="vp-collage"
      data-has-art={covers.length > 0 ? 'true' : undefined}
      style={{ '--vp-from': accent.from, '--vp-to': accent.to }}
      aria-hidden="true"
    >
      {covers.length > 0 ? (
        <div className="vp-collage-grid" data-count={covers.length}>
          {covers.map(track => (
            <div key={track.id} className="vp-collage-tile">
              <VibeArtwork src={track.cover_url} title={track.title || title} size="card" />
            </div>
          ))}
        </div>
      ) : (
        <div className="vp-collage-empty">
          <ListMusic size={34} strokeWidth={1.8} />
        </div>
      )}
    </div>
  )
}

function PlaylistForm({ initialName = '', initialAccent = 'gold', submitLabel, onSubmit, onCancel }) {
  const [name, setName] = useState(initialName)
  const [accent, setAccent] = useState(initialAccent)
  const [error, setError] = useState('')

  const handleSubmit = (event) => {
    event.preventDefault()
    const res = onSubmit({ name, accent })
    if (!res?.ok) {
      setError(res?.error || 'Could not save playlist.')
      return
    }
    setError('')
  }

  return (
    <form className="vp-form" onSubmit={handleSubmit}>
      <input
        type="text"
        className="vp-input"
        value={name}
        maxLength={MAX_PLAYLIST_NAME}
        autoFocus
        placeholder="Playlist name"
        aria-label="Playlist name"
        onChange={e => { setName(e.target.value); if (error) setError('') }}
      />
      <div className="vp-swatches" role="group" aria-label="Playlist colour">
        <span className="vp-swatch-label">Colour</span>
        {PLAYLIST_ACCENTS.map(item => (
          <button
            key={item.id}
            type="button"
            className="vp-swatch"
            aria-label={item.label}
            aria-pressed={accent === item.id}
            style={{ background: `linear-gradient(140deg, ${item.from}, ${item.to})` }}
            onClick={() => setAccent(item.id)}
          />
        ))}
      </div>
      {error && <p className="vp-error" role="alert">{error}</p>}
      <div className="vp-form-actions">
        <button type="button" className="vp-pill-btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="vp-pill-btn vp-pill-primary">{submitLabel}</button>
      </div>
    </form>
  )
}

export function PlaylistPicker({ uid, track, onDone }) {
  const [playlists, setPlaylists] = useState(() => readVibePlaylists(uid))
  const [creating, setCreating] = useState(false)

  useEffect(() => {
    const sync = () => setPlaylists(readVibePlaylists(uid))
    const unsubscribe = subscribeVibePlaylists(uid, sync)
    sync()
    return unsubscribe
  }, [uid])

  const onCreate = ({ name, accent }) => {
    const res = createVibePlaylist(uid, { name, accent, initialTrackId: track?.id })
    if (res.ok) {
      setCreating(false)
      toast.success(`Added to ${res.playlist.name}`)
    }
    return res
  }

  const onToggle = (playlist) => {
    const res = toggleTrackInPlaylist(uid, playlist.id, track.id)
    if (!res.ok) return toast.error(res.error)
    toast.success(res.added ? `Added to ${playlist.name}` : `Removed from ${playlist.name}`, {
      id: `vibe-pl-${playlist.id}-${track.id}`,
      duration: 1800,
    })
  }

  return (
    <div className="vp-picker">
      {track && (
        <div className="vs-summary vs-row">
          <VibeArtwork size="mini" src={track.cover_url} title={track.title} />
          <div className="vs-copy">
            <strong>{track.title}</strong>
            <small>{track.artist_name}</small>
          </div>
        </div>
      )}

      {creating ? (
        <PlaylistForm
          submitLabel="Create & add"
          onSubmit={onCreate}
          onCancel={() => setCreating(false)}
        />
      ) : (
        <button type="button" className="vp-pill-btn vp-pill-primary" onClick={() => setCreating(true)}>
          <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
          New playlist
        </button>
      )}

      {playlists.length > 0 ? (
        <div className="vp-picker-list" role="group" aria-label="Choose playlists">
          {playlists.map(playlist => {
            const accent = getPlaylistAccent(playlist.accent)
            const included = Boolean(track?.id && playlist.trackIds.includes(track.id))
            return (
              <button
                key={playlist.id}
                type="button"
                className="vp-picker-row"
                aria-pressed={included}
                onClick={() => onToggle(playlist)}
              >
                <span
                  className="vp-picker-dot"
                  style={{ '--vp-from': accent.from, '--vp-to': accent.to }}
                  aria-hidden="true"
                >
                  <ListMusic size={17} />
                </span>
                <span className="vp-picker-name" dir="auto">{playlist.name}</span>
                <span className="vp-picker-check" aria-hidden="true">
                  {included && <Check size={14} strokeWidth={3} />}
                </span>
              </button>
            )
          })}
        </div>
      ) : !creating ? (
        <p className="vp-toolbar-note">Create a playlist on this device to save your favourite songs together.</p>
      ) : null}

      {typeof onDone === 'function' && (
        <div className="vp-form-actions">
          <button type="button" className="vp-pill-btn" onClick={onDone}>Done</button>
        </div>
      )}
    </div>
  )
}

function VibePlaylistsSheet({
  open,
  uid,
  isLight = false,
  offline = false,
  youtubeEnabled = false,
  room = null,
  onClose,
}) {
  const [selectedId, setSelectedId] = useState(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)

  const { currentTrack, status } = useVibeCatalogueState()
  const { playlists, loading, error, retry, getTracks, getPreviewTracks } = useVibePlaylists(uid, {
    activePlaylistId: selectedId,
    enabled: open && !offline,
    youtubeEnabled,
  })

  const activePlaylist = selectedId ? playlists.find(item => item.id === selectedId) || null : null
  const activeTracks = activePlaylist ? getTracks(activePlaylist) : []
  const activeAccent = activePlaylist ? getPlaylistAccent(activePlaylist.accent) : null
  const isPlaying = status === 'playing'
  const pair = room?.mode === 'together'
  const currentId = pair ? null : currentTrack?.id

  const handleClose = () => {
    setCreating(false)
    setEditing(false)
    setConfirmDelete(false)
    setSelectedId(null)
    onClose?.()
  }

  const handleBack = () => {
    if (confirmDelete) { setConfirmDelete(false); return true }
    if (editing) { setEditing(false); return true }
    if (creating) { setCreating(false); return true }
    if (selectedId) { setSelectedId(null); return true }
    handleClose()
    return true
  }

  const dialogRef = useDialogA11y(Boolean(open), handleClose, 'h2')

  useEffect(() => {
    if (!open) return undefined
    return registerNativeBackHandler(() => handleBack())
  })

  useEffect(() => {
    if (selectedId && !playlists.some(item => item.id === selectedId)) {
      setSelectedId(null)
      setEditing(false)
      setConfirmDelete(false)
    }
  }, [playlists, selectedId])

  if (!open) return null

  const onCreate = ({ name, accent }) => {
    const res = createVibePlaylist(uid, { name, accent })
    if (res.ok) {
      setCreating(false)
      setSelectedId(res.playlist.id)
      toast.success('Playlist created')
    }
    return res
  }

  const onRename = ({ name, accent }) => {
    const res = renameVibePlaylist(uid, activePlaylist.id, { name, accent })
    if (res.ok) {
      setEditing(false)
      toast.success('Playlist updated')
    }
    return res
  }

  const onDelete = () => {
    const res = deleteVibePlaylist(uid, activePlaylist.id)
    if (!res.ok) return toast.error(res.error)
    setConfirmDelete(false)
    setEditing(false)
    setSelectedId(null)
    toast.success('Playlist deleted')
  }

  const onPlayAll = () => {
    if (!activeTracks.length || room) return
    vibePlayer.playTrack(activeTracks[0], activeTracks)
  }

  const onShuffle = () => {
    if (activeTracks.length < 2 || room) return
    const shuffled = shuffleTracks(activeTracks)
    if (shuffled.length) vibePlayer.playTrack(shuffled[0], shuffled)
  }

  const onTrackClick = (track) => {
    if (room) {
      handleClose()
      openMusic('actions', { track })
      return
    }
    if (currentId === track.id) {
      if (status === 'error') vibePlayer.retryCurrent()
      else vibePlayer.togglePlayPause()
    } else {
      vibePlayer.playTrack(track, activeTracks)
    }
  }

  const onRemoveTrack = (track) => {
    const res = removeTrackFromPlaylist(uid, activePlaylist.id, track.id)
    if (!res.ok) return toast.error(res.error)
    toast.success('Removed from playlist', { duration: 1600 })
  }

  return (
    <div
      className="vp-backdrop"
      onClick={e => { if (e.target === e.currentTarget) handleClose() }}
    >
      <section
        ref={dialogRef}
        className="vp-sheet"
        data-theme={isLight ? 'light' : 'dark'}
        role="dialog"
        aria-modal="true"
        aria-labelledby="vp-heading"
        tabIndex={-1}
      >
        <div className="vp-grabber" aria-hidden="true" />
        <header className="vp-header">
          {activePlaylist ? (
            <button
              type="button"
              className="vp-circle-btn"
              aria-label="Back to playlists"
              onClick={() => { setEditing(false); setConfirmDelete(false); setSelectedId(null) }}
            >
              <ChevronLeft size={20} />
            </button>
          ) : (
            <span className="vp-header-badge" aria-hidden="true">
              <ListMusic size={19} strokeWidth={2.2} />
            </span>
          )}
          <h2 id="vp-heading" dir="auto" tabIndex={-1}>
            {activePlaylist ? activePlaylist.name : 'Playlists'}
          </h2>
          <button
            type="button"
            className="vp-circle-btn"
            aria-label="Close playlists"
            onClick={handleClose}
          >
            <X size={19} />
          </button>
        </header>

        <div className="vp-body">
          {!activePlaylist ? (
            <>
              <div className="vp-toolbar">
                <p className="vp-toolbar-note">Saved privately on this device</p>
                {!creating && (
                  <button type="button" className="vp-pill-btn vp-pill-primary" onClick={() => setCreating(true)}>
                    <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
                    New
                  </button>
                )}
              </div>

              {creating && (
                <PlaylistForm
                  submitLabel="Create"
                  onSubmit={onCreate}
                  onCancel={() => setCreating(false)}
                />
              )}

              {playlists.length > 0 ? (
                <div className="vp-grid" role="list" aria-label="Your playlists">
                  {playlists.map(playlist => (
                    <button
                      key={playlist.id}
                      type="button"
                      className="vp-card"
                      role="listitem"
                      onClick={() => { setCreating(false); setSelectedId(playlist.id) }}
                    >
                      <PlaylistCollage
                        accentId={playlist.accent}
                        tracks={getPreviewTracks(playlist)}
                        title={playlist.name}
                      />
                      <span className="vp-card-title" dir="auto">{playlist.name}</span>
                      <span className="vp-card-sub">
                        {playlist.trackIds.length ? 'Playlist' : 'Empty playlist'}
                      </span>
                    </button>
                  ))}
                </div>
              ) : !creating ? (
                <div className="vp-empty">
                  <div className="vp-empty-icon" aria-hidden="true">
                    <ListMusic size={28} />
                  </div>
                  <h3>No playlists yet</h3>
                  <p>Organise your favourite songs into custom playlists. Open any song menu to add it here.</p>
                  <button type="button" className="vp-pill-btn vp-pill-primary" onClick={() => setCreating(true)}>
                    <Plus size={16} strokeWidth={2.5} aria-hidden="true" />
                    New playlist
                  </button>
                </div>
              ) : null}
            </>
          ) : (
            <>
              <div className="vp-hero" style={{ '--vp-from': activeAccent.from }}>
                <PlaylistCollage
                  accentId={activePlaylist.accent}
                  tracks={activeTracks}
                  title={activePlaylist.name}
                />
                <div className="vp-hero-copy">
                  <span className="vp-hero-label">Playlist</span>
                  <h3 dir="auto">{activePlaylist.name}</h3>
                  <div className="vp-hero-actions">
                    {!room && activeTracks.length > 0 && (
                      <button type="button" className="vp-pill-btn vp-pill-primary" onClick={onPlayAll}>
                        <Play size={14} fill="currentColor" aria-hidden="true" />
                        Play all
                      </button>
                    )}
                    {!room && activeTracks.length > 1 && (
                      <button type="button" className="vp-pill-btn" onClick={onShuffle} aria-label="Shuffle playlist">
                        <Shuffle size={14} aria-hidden="true" />
                        Shuffle
                      </button>
                    )}
                    <button
                      type="button"
                      className="vp-circle-btn"
                      aria-label="Edit playlist"
                      title="Edit playlist"
                      aria-expanded={editing}
                      onClick={() => { setConfirmDelete(false); setEditing(v => !v) }}
                    >
                      <Pencil size={15} />
                    </button>
                    <button
                      type="button"
                      className="vp-circle-btn"
                      aria-label="Delete playlist"
                      title="Delete playlist"
                      aria-expanded={confirmDelete}
                      onClick={() => { setEditing(false); setConfirmDelete(v => !v) }}
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              </div>

              {editing && (
                <PlaylistForm
                  initialName={activePlaylist.name}
                  initialAccent={activePlaylist.accent}
                  submitLabel="Save"
                  onSubmit={onRename}
                  onCancel={() => setEditing(false)}
                />
              )}

              {confirmDelete && (
                <div className="vp-confirm-bar" role="group" aria-label="Confirm playlist deletion">
                  <span>Delete this playlist from this device?</span>
                  <div className="vp-confirm-btns">
                    <button type="button" className="vp-pill-btn" onClick={() => setConfirmDelete(false)}>Cancel</button>
                    <button type="button" className="vp-pill-btn vp-pill-danger" onClick={onDelete}>Delete</button>
                  </div>
                </div>
              )}

              {offline && activePlaylist.trackIds.length > 0 ? (
                <div className="vp-empty">
                  <div className="vp-empty-icon" aria-hidden="true"><WifiOff size={24} /></div>
                  <h3>You are offline</h3>
                  <p>Reconnect to load and stream the songs in this playlist.</p>
                </div>
              ) : error && activePlaylist.trackIds.length > 0 ? (
                <div className="vp-empty" role="alert">
                  <div className="vp-empty-icon" aria-hidden="true"><RefreshCw size={24} /></div>
                  <h3>Could not load songs</h3>
                  <p>{error}</p>
                  <button type="button" className="vp-pill-btn vp-pill-primary" onClick={retry}>
                    <RefreshCw size={15} aria-hidden="true" />
                    Retry
                  </button>
                </div>
              ) : loading && activePlaylist.trackIds.length > 0 ? (
                <div className="vp-empty" role="status">
                  <Loader2 size={24} className="jdlx-vibe-spin" aria-hidden="true" />
                  <p>Loading songs…</p>
                </div>
              ) : activeTracks.length > 0 ? (
                <div className="vp-track-list" role="list" aria-label="Songs in playlist">
                  {activeTracks.map(track => {
                    const playing = isPlaying && track.id === currentId
                    const isYouTube = track.playback_provider === 'youtube'
                    return (
                      <div key={track.id} className="vp-track-row" data-playing={playing} role="listitem">
                        <button
                          type="button"
                          className="vp-track-row-main"
                          onClick={() => onTrackClick(track)}
                          aria-label={`${room ? 'Details for' : playing ? 'Pause' : 'Play'} ${track.title}`}
                        >
                          <VibeArtwork src={track.cover_url} title={track.title} size="mini" active={playing} />
                          <span className="vp-track-copy">
                            <strong dir="auto">{track.title}</strong>
                            <small dir="auto">
                              {isYouTube && <><Video size={11} style={{ display: 'inline', verticalAlign: '-1px', marginRight: 4 }} aria-hidden="true" />Video · </>}
                              {track.artist_name}
                            </small>
                          </span>
                          {!room && (playing ? <Pause size={16} aria-hidden="true" /> : <Play size={15} aria-hidden="true" />)}
                        </button>
                        <button
                          type="button"
                          className="vp-circle-btn"
                          aria-label={`Remove ${track.title} from ${activePlaylist.name}`}
                          title="Remove from playlist"
                          onClick={() => onRemoveTrack(track)}
                        >
                          <X size={15} />
                        </button>
                      </div>
                    )
                  })}
                </div>
              ) : (
                <div className="vp-empty">
                  <div className="vp-empty-icon" aria-hidden="true"><ListMusic size={26} /></div>
                  <h3>{activePlaylist.trackIds.length ? 'Songs unavailable' : 'Add songs to start'}</h3>
                  <p>
                    {activePlaylist.trackIds.length
                      ? 'Saved songs in this playlist are currently unavailable.'
                      : 'Tap the menu button on any song in Vibe and choose “Add to playlist”.'}
                  </p>
                </div>
              )}
            </>
          )}
        </div>
      </section>
    </div>
  )
}

export default memo(VibePlaylistsSheet)
