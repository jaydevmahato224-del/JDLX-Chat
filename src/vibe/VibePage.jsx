import { memo, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  AudioLines, Check, Headphones, Heart, LayoutGrid, List, ListPlus, Loader2,
  MoreVertical, Pause, Play, RefreshCw, Search, Shuffle, Video, WifiOff, X,
} from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { TrackMenu } from './MusicCard'
import { command, favouriteIds, openMusic, useSocial } from './socialStore'
import { availableUses } from './socialCore'
import VibeArtwork from './VibeArtwork'
import VibeMiniPlayer from './VibeMiniPlayer'
import VibePlayerSheet from './VibePlayerSheet'
import VibeSpotlight from './VibeSpotlight'
import VibeStreamSettingsModal from './VibeStreamSettingsModal'
import { VibeYouTubeSlot } from './VibeYouTubeHost'
import { formatDurationMs, getCategoryDisplayLabel } from './vibeHelpers'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import { useVibeCatalogue } from './useVibeCatalogue'
import { loadYouTubeIframeApi } from './youtubePlayerAdapter'
import { shuffleTracks } from './catalogue'
import './vibe.css'
import './discovery.css'

function readInitialLayout() {
  if (typeof window === 'undefined') return 'grid'
  return window.matchMedia?.('(max-width: 620px)')?.matches ? 'list' : 'grid'
}

function useFavouriteCount(uid) {
  const [count, setCount] = useState(() => favouriteIds(uid).length)
  useEffect(() => {
    const sync = () => setCount(favouriteIds(uid).length)
    sync()
    window.addEventListener('jdlx:hearts', sync)
    return () => window.removeEventListener('jdlx:hearts', sync)
  }, [uid])
  return count
}

function PlayingBars({ active }) {
  return (
    <span className="vd-eq" data-active={active} aria-hidden="true">
      <i /><i /><i />
    </span>
  )
}

function SearchBox({ input, search, enabled, searching }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!enabled) return
    const focusSearch = event => {
      if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || event.defaultPrevented ||
          event.target.closest?.('input,textarea,select,[contenteditable=true]') ||
          document.querySelector('[role="dialog"][aria-modal="true"]')) return
      event.preventDefault()
      ref.current?.focus()
    }
    window.addEventListener('keydown', focusSearch)
    return () => window.removeEventListener('keydown', focusSearch)
  }, [enabled])
  return <div className="vd-search" data-active={Boolean(input)}>
    {searching
      ? <Loader2 size={17} className="jdlx-vibe-spin vd-search-spin" aria-hidden="true" />
      : <Search size={17} aria-hidden="true" />}
    <input type="search" value={input} ref={ref} maxLength={80}
      onChange={event => search(event.target.value)} placeholder="Search tracks, artists or moods"
      aria-label="Search music tracks, artists or tags" />
    {input ? <button type="button" onClick={() => { search(''); ref.current?.focus() }} aria-label="Clear search">
      <X size={16} /></button> : <kbd aria-hidden="true">/</kbd>}
  </div>
}

function CategoryRail({ catalogue }) {
  const { categories, category, select } = catalogue
  if (!categories.length) return null
  return <div className="vd-rail-wrap">
    <div className="vd-rail" role="group" aria-label="Music categories">
      {[{ id: 'all', label: 'All' }, ...categories].map(item =>
        <button key={item.id} type="button" aria-pressed={item.id === category}
          onClick={event => {
            select(item.id)
            event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })
          }}>
          <span>{item.label}</span>
          {item.published_count > 0 && <small className="vd-rail-count">{item.published_count}</small>}
        </button>)}
    </div>
  </div>
}

function ActiveRoomBanner({ room, canQueue, pair }) {
  const memberCount = Array.isArray(room?.members) ? room.members.length : 0
  return (
    <div className="vd-room-banner" role="status" aria-live="polite">
      <span className="vd-room-banner-icon" aria-hidden="true">
        <Headphones size={18} />
        <i />
      </span>
      <span className="vd-room-banner-copy">
        <strong>
          {pair ? 'Vibe Together is active' : `Listen Together${memberCount > 0 ? ` · ${memberCount} listening` : ''}`}
        </strong>
        <small>
          {room.track?.title ? `Now: ${room.track.title} · ` : ''}
          {canQueue
            ? 'Tap a song for options, or use + to add to the room queue.'
            : 'Tap any song to open options without interrupting the room.'}
        </small>
      </span>
      <button type="button" className="vd-room-banner-btn" onClick={() => openMusic('room')}>
        Open room
      </button>
    </div>
  )
}

function CatalogueNotice({ offline, error, filtered, query, clear, retry }) {
  const Icon = offline ? WifiOff : error ? RefreshCw : filtered ? Search : Headphones
  return <div className="vd-notice" role={offline || error ? 'alert' : 'status'}>
    <div className="vd-notice-icon"><Icon size={26} /></div>
    <h2>{offline ? 'You are offline' : error ? 'Could not load music'
      : filtered ? 'No matching tracks' : 'No music available yet'}</h2>
    <p>{offline ? 'Your online stream will reload automatically once your connection returns.'
      : error || (filtered
        ? (query ? `Nothing matched “${query}”. Try a different title, artist, or clear your filters.`
          : 'No tracks are available in this category right now.')
        : 'New reviewed tracks will appear here as soon as they are published.')}</p>
    {offline ? null : error || !filtered
      ? <button type="button" className="vd-primary" onClick={retry}><RefreshCw size={16} /> Retry</button>
      : <button type="button" className="vd-primary" onClick={clear}>Clear filters</button>}
  </div>
}

function TrackSkeleton({ layout }) {
  return (
    <div className="vd-tracks" aria-busy="true" aria-label="Loading music catalogue">
      {Array.from({ length: layout === 'list' ? 7 : 10 }, (_, i) => (
        <div key={i} className="vd-skeleton-card" aria-hidden="true">
          <div className="vd-skeleton-art vd-loading" />
          <div className="vd-skeleton-lines">
            <div className="vd-skeleton-line vd-loading" />
            <div className="vd-skeleton-line vd-skeleton-line--short vd-loading" />
          </div>
        </div>
      ))}
    </div>
  )
}

function TrackCard({ track, number, current, inRoom, playing, busy, inQueue, onPlay, room, canQueue, roomBusy }) {
  const add = () => {
    if (room) {
      command('enqueue', { track_id: track.id }).then(() => toast.success('Added to room queue'))
        .catch(err => toast.error(err.message))
    } else {
      vibePlayer.enqueueTrack(track)
      toast.success('Added to queue', { id: 'vibe-enqueue-' + track.id, duration: 1800 })
    }
  }
  const action = room ? 'Details for' : playing ? 'Pause' : 'Play'
  const genre = getCategoryDisplayLabel(track.region_tag, track.genre)
  const hasDuration = typeof track.duration_ms === 'number' && Number.isFinite(track.duration_ms) && track.duration_ms >= 0
  const durationLabel = formatDurationMs(track.duration_ms)
  const isYouTube = track.playback_provider === 'youtube'
  const highlighted = current || inRoom
  const showAdd = !room || canQueue

  return <article className="vd-track" data-current={highlighted} data-playing={playing}
    data-provider={isYouTube ? 'youtube' : 'audio'} role="listitem">
    <span className="vd-number" aria-hidden="true">
      {playing ? <PlayingBars active /> : String(number).padStart(2, '0')}
    </span>

    <div className="vd-cover-wrap">
      <div className="vd-cover-btn" onClick={() => onPlay(track)}>
        <span className="vd-cover">
          <VibeArtwork src={track.cover_url} title={track.title} size="card" active={playing} />
          {isYouTube && (
            <span className="vd-provider-badge" title="Video stream via YouTube">
              <Video size={10} strokeWidth={2.4} aria-hidden="true" />
              <span>Video</span>
            </span>
          )}
          {hasDuration && <span className="vd-duration">{durationLabel}</span>}
          {!room && <span className="vd-play" aria-hidden="true">
            {busy ? <Loader2 size={16} className="jdlx-vibe-spin" /> : playing
              ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
          </span>}
        </span>
      </div>
      {showAdd && (
        <button type="button" className="jdlx-vibe-icon-btn vd-add" data-added={inQueue}
          disabled={inQueue || roomBusy} onClick={add}
          title={inQueue ? 'In queue' : room ? 'Add to room queue' : 'Add to queue'}
          aria-label={inQueue ? `${track.title} is in queue` : `Add ${track.title} to ${room ? 'room ' : ''}queue`}>
          {inQueue ? <Check size={15} strokeWidth={2.5} /> : <ListPlus size={16} />}
        </button>
      )}
    </div>

    <div className="vd-body-row">
      <button type="button" className="vd-description" onClick={() => onPlay(track)}
        aria-label={`${action} ${track.title} by ${track.artist_name}`}>
        <strong title={track.title} dir="auto">{track.title}</strong>
        <span title={track.artist_name} data-runtime={hasDuration ? durationLabel : ''} dir="auto">
          {isYouTube && <span className="vd-inline-yt" aria-hidden="true">Video · </span>}
          {inRoom && <span className="vd-inline-room" aria-hidden="true">In room · </span>}
          {track.artist_name}
        </span>
      </button>
      <div className="vd-grid-menu">
        <TrackMenu track={track} />
      </div>
    </div>

    <div className="vd-meta-row">
      <span className="vd-genre" title={genre}>{genre}</span>
      {inRoom ? <span className="vd-room-tag">In room</span>
        : isYouTube && <span className="vd-yt-tag">Video</span>}
      {track.license?.code && <span className="vd-license" title={`License: ${track.license.code}`}>{track.license.code}</span>}
    </div>

    <span className="vd-row-time" aria-label={hasDuration ? `Duration ${durationLabel}` : undefined}>
      {durationLabel}
    </span>

    <div className="vd-list-actions">
      {showAdd && <button type="button" className="jdlx-vibe-icon-btn vd-list-add" data-added={inQueue}
        disabled={inQueue || roomBusy} onClick={add}
        title={inQueue ? 'In queue' : room ? 'Add to room queue' : 'Add to queue'}
        aria-label={inQueue ? `${track.title} is in queue` : `Add ${track.title} to ${room ? 'room ' : ''}queue`}>
        {inQueue ? <Check size={16} strokeWidth={2.4} /> : <ListPlus size={17} />}</button>}
      <TrackMenu track={track} />
      {!room && <button type="button" className="vd-row-play" onClick={() => onPlay(track)}
        aria-label={`${action} ${track.title}`}>
        {busy ? <Loader2 size={15} className="jdlx-vibe-spin" /> :
          playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
      </button>}
    </div>
  </article>
}

function VibePage({ isLight = false, closing = false, onCatalogueScroll }) {
  const { currentTrack, status, offline, isRefreshingUrl, queue, sheetOpen } = useVibeCatalogueState()
  const flags = useChatStore(s => s.featureFlags)
  const uid = useChatStore(s => s.chatUser?.id)
  const room = useSocial(s => s.room)
  const roomBusy = useSocial(s => s.busy)
  const favCount = useFavouriteCount(uid)
  const socialUses = availableUses(flags)
  const pair = room?.mode === 'together'
  const hasMiniPlayer = !pair && Boolean(room || (currentTrack ? currentTrack.playback_provider !== 'youtube' : queue.length))
  const currentId = pair ? null : currentTrack?.id
  const playing = status === 'playing'
  const busy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const catalogue = useVibeCatalogue({ offline, closing })
  const { tracks, categories, query, category, input, loading, error, clear, retry, pending, more, loadMore, appendError } = catalogue

  useEffect(() => {
    if (closing || offline) return
    useChatStore.getState().fetchFeatureFlags?.()
  }, [closing, offline])

  // Warm the official YouTube IFrame API while YouTube tracks are enabled so
  // clicking a video can start playing immediately without a script-load stall.
  const youtubeEnabled = Boolean(flags?.music_youtube)
  useEffect(() => {
    if (closing || offline || !youtubeEnabled) return
    loadYouTubeIframeApi().catch(() => { /* retried on actual playback */ })
  }, [closing, offline, youtubeEnabled])

  const [layout, setLayout] = useState(readInitialLayout)
  const [streamSettingsOpen, setStreamSettingsOpen] = useState(false)
  // Both sheets need the catalogue inert and the floating navigation out of the way.
  const expanded = streamSettingsOpen || Boolean(sheetOpen && currentTrack)
  const changeLayout = next => setLayout(next)

  useEffect(() => {
    if (!streamSettingsOpen) return
    if (closing) {
      setStreamSettingsOpen(false)
      return
    }
    return registerNativeBackHandler(() => {
      setStreamSettingsOpen(false)
      return true
    })
  }, [closing, streamSettingsOpen])

  const trimmedInput = input.trim()
  const searching = trimmedInput !== query && Boolean(trimmedInput)
  const filtered = Boolean(query || category !== 'all')
  const showSpotlight = !filtered && !query
  const activeCategoryLabel = category !== 'all'
    ? categories.find(item => item.id === category)?.label || category
    : ''
  const inQueue = new Set((room?.queue || queue).map(item => item.id))
  const canQueueInRoom = Boolean(!pair && room && String(room.host_id) === String(uid))

  const onPlay = track => {
    if (useSocial.getState().room) return openMusic('actions', { track })
    if (currentId === track.id) {
      if (status === 'error') vibePlayer.retryCurrent()
      else vibePlayer.togglePlayPause()
    } else vibePlayer.playTrack(track, tracks)
  }
  const onQueueTrack = track => {
    if (useSocial.getState().room) {
      command('enqueue', { track_id: track.id }).then(() => toast.success('Added to room queue'))
        .catch(err => toast.error(err.message))
    } else {
      vibePlayer.enqueueTrack(track)
      toast.success('Added to queue', { id: 'vibe-enqueue-' + track.id, duration: 1800 })
    }
  }
  const shuffle = () => {
    if (useSocial.getState().room) return
    const shuffled = shuffleTracks(tracks)
    if (shuffled.length) vibePlayer.playTrack(shuffled[0], shuffled)
  }

  const sectionTitle = query
    ? 'Search results'
    : activeCategoryLabel || 'Explore'

  return <section className="jdlx-vibe-page" data-theme={isLight ? 'light' : 'dark'}
    data-state={closing ? 'closing' : 'open'} data-has-player={hasMiniPlayer}
    data-expanded={expanded} aria-labelledby="jdlx-vibe-heading" aria-hidden={closing || undefined} inert={closing}>
    <div className="jdlx-vibe-scroll" onScroll={onCatalogueScroll} inert={expanded}>
      <div className="vd-content">
        <header className="vd-header">
          <div className="vd-brand">
            <span className="vd-brand-mark" aria-hidden="true"><AudioLines size={22} strokeWidth={2.5} /></span>
            <div className="vd-brand-text">
              <h1 id="jdlx-vibe-heading">JDLX <em>Vibe</em></h1>
              <span className="vd-brand-sub">Licensed streaming</span>
            </div>
          </div>
          <SearchBox input={input} search={catalogue.search} enabled={!closing && !expanded} searching={searching} />
          <div className="vd-tools">
            {offline ? <span className="vd-offline-pill" role="status"><WifiOff size={14} /> Offline</span> : <>
              {socialUses.length > 0 && (
                <button type="button" className="vd-tool-btn" title="Favourites"
                  aria-label={favCount > 0 ? `Favourites (${favCount} saved)` : 'Favourites'}
                  onClick={() => openMusic('favourites')}>
                  <Heart size={18} />
                  <span className="vd-tool-label">Saved</span>
                  {favCount > 0 && <span className="vd-tool-badge" aria-hidden="true">{favCount > 99 ? '99+' : favCount}</span>}
                </button>
              )}
              {socialUses.includes('listen') && (
                <button type="button" className="vd-tool-btn" data-live={Boolean(room)}
                  title={room ? 'Open active listening room' : 'Listen Together'}
                  aria-label={room ? 'Open active listening room' : 'Listen Together'}
                  onClick={() => openMusic(room ? 'room' : 'listen')}>
                  <Headphones size={18} />
                  <span className="vd-tool-label">{room ? 'Room' : 'Listen'}</span>
                  {room && <i className="vd-tool-dot" aria-hidden="true" />}
                </button>
              )}
            </>}
            <button
              type="button"
              className="vd-tool-btn vd-tool-icon"
              title="Stream & quality settings"
              aria-label="Stream settings and more"
              aria-haspopup="dialog"
              aria-expanded={streamSettingsOpen}
              onClick={() => setStreamSettingsOpen(true)}
            >
              <MoreVertical size={18} />
            </button>
          </div>
        </header>

        <main data-layout={layout} aria-label="Music catalogue">
          <VibeYouTubeSlot surface="vibe" />

          {room && !offline && (
            <ActiveRoomBanner
              room={room}
              pair={pair}
              canQueue={canQueueInRoom && availableUses(flags).includes('listen')}
            />
          )}

          {showSpotlight && !offline && !error && (loading
            ? <div className="vd-spot vd-spot-skeleton vd-loading" aria-hidden="true" />
            : tracks.length > 0 && (
              <VibeSpotlight
                tracks={tracks}
                currentId={currentId}
                playing={playing}
                busy={busy}
                onPlay={onPlay}
                room={room}
                favourites={Boolean(socialUses.length)}
                inQueueIds={inQueue}
                onQueue={(!room || canQueueInRoom) ? onQueueTrack : undefined}
                canQueueTrack={track => !room || (!pair && String(room?.host_id) === String(uid) && availableUses(flags, track).includes('listen'))}
                roomBusy={roomBusy}
              />
            )
          )}

          <div className="vd-section">
            <div className="vd-section-title">
              <h2>{sectionTitle}</h2>
              {!offline && !loading && !error && (
                <span className="vd-count" aria-live="polite">
                  {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
                  {more ? '+' : ''}
                </span>
              )}
              {filtered && (
                <button type="button" className="vd-clear-chip" onClick={clear} aria-label="Clear active filters">
                  <span>Clear</span>
                  <X size={13} aria-hidden="true" />
                </button>
              )}
            </div>
            <div className="vd-view">
              {!room && !offline && !loading && !error && tracks.length > 1 && (
                <button type="button" className="vd-shuffle" onClick={shuffle}
                  title="Shuffle the loaded tracks" aria-label="Shuffle play">
                  <Shuffle size={15} /><span>Shuffle</span>
                </button>
              )}
              <div className="vd-layout" role="group" aria-label="Catalogue layout">
                <button type="button" aria-label="Grid view" aria-pressed={layout === 'grid'}
                  title="Grid view" onClick={() => changeLayout('grid')}>
                  <LayoutGrid size={16} />
                </button>
                <button type="button" aria-label="List view" aria-pressed={layout === 'list'}
                  title="List view" onClick={() => changeLayout('list')}>
                  <List size={18} />
                </button>
              </div>
            </div>
          </div>

          <CategoryRail catalogue={catalogue} />

          {offline || error ? <CatalogueNotice {...{ offline, error, filtered, query, clear, retry }} />
            : loading ? <TrackSkeleton layout={layout} />
            : tracks.length === 0 ? <CatalogueNotice {...{ filtered, query, clear, retry }} /> : <>
              <div className="vd-tracks" role="list" aria-label="Published music tracks">
                {tracks.map((track, i) => <TrackCard key={track.id} track={track} number={i + 1}
                  current={track.id === currentId}
                  inRoom={Boolean(room && room.track_id === track.id)}
                  playing={playing && track.id === currentId}
                  busy={busy && track.id === currentId}
                  inQueue={inQueue.has(track.id)} onPlay={onPlay}
                  canQueue={!pair && String(room?.host_id) === String(uid) && availableUses(flags, track).includes('listen')}
                  room={room} roomBusy={roomBusy} />)}
              </div>
              <div className="vd-more">
                <span className="vd-more-meta">
                  Showing {tracks.length} {tracks.length === 1 ? 'track' : 'tracks'}
                  {!more ? ' · End of catalogue' : ''}
                </span>
                {appendError && <p role="alert">{appendError}</p>}
                {more && (
                  <button type="button" disabled={pending || searching} onClick={loadMore}>
                    {pending && <Loader2 size={15} className="jdlx-vibe-spin" />}
                    {pending ? 'Loading more…' : appendError ? 'Try again' : 'Load more tracks'}
                  </button>
                )}
              </div>
            </>}
        </main>
      </div>
    </div>
    {!sheetOpen && <VibeMiniPlayer isLight={isLight} />}
    <VibePlayerSheet isLight={isLight} />
    <VibeStreamSettingsModal
      open={streamSettingsOpen && !closing}
      isLight={isLight}
      onClose={() => setStreamSettingsOpen(false)}
    />
  </section>
}

export default memo(VibePage)
