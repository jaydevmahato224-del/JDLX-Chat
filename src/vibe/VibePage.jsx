import { memo, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  AudioLines, Check, Headphones, Heart, LayoutGrid, List, ListPlus, Loader2,
  Pause, Play, RefreshCw, Search, Shuffle, SlidersHorizontal, WifiOff, X,
} from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { TrackMenu } from './MusicCard'
import { command, openMusic, useSocial } from './socialStore'
import { availableUses } from './socialCore'
import VibeArtwork from './VibeArtwork'
import VibeMiniPlayer from './VibeMiniPlayer'
import VibePlayerSheet from './VibePlayerSheet'
import VibeSpotlight from './VibeSpotlight'
import { VibeYouTubeSlot } from './VibeYouTubeHost'
import { formatDurationMs, getCategoryDisplayLabel } from './vibeHelpers'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import { useVibeCatalogue } from './useVibeCatalogue'
import { shuffleTracks } from './catalogue'
import './vibe.css'
import './discovery.css'

function SearchBox({ input, search, enabled }) {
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
  return <div className="vd-search">
    <Search size={18} aria-hidden="true" />
    <input type="search" value={input} ref={ref} maxLength={80}
      onChange={event => search(event.target.value)} placeholder="Search tracks, artists or tags"
      aria-label="Search music tracks, artists or tags" />
    {input ? <button type="button" onClick={() => { search(''); ref.current?.focus() }} aria-label="Clear search">
      <X size={16} /></button> : <kbd aria-hidden="true">/</kbd>}
  </div>
}

function CategoryRail({ catalogue }) {
  const { categories, category, select } = catalogue
  if (!categories.length) return null
  return <div className="vd-rail" role="group" aria-label="Music categories">
    {[{ id: 'all', label: 'All' }, ...categories].map(item =>
      <button key={item.id} type="button" aria-pressed={item.id === category}
        onClick={event => {
          select(item.id)
          event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })
        }}>{item.label}</button>)}
  </div>
}

function CatalogueNotice({ offline, error, filtered, clear, retry }) {
  const Icon = offline ? WifiOff : error ? RefreshCw : filtered ? Search : Headphones
  return <div className="vd-notice" role={offline || error ? 'alert' : 'status'}>
    <div><Icon size={26} /></div>
    <h2>{offline ? 'You are offline' : error ? 'Could not load music'
      : filtered ? 'No matching tracks' : 'No music available yet'}</h2>
    <p>{offline ? 'Music will reload automatically when you reconnect.' : error ||
      (filtered ? 'Try another artist, track or category.' : 'New tracks appear here after review.')}</p>
    {offline ? null : error || !filtered
      ? <button type="button" className="vd-primary" onClick={retry}><RefreshCw size={16} /> Retry</button>
      : <button type="button" className="vd-primary" onClick={clear}>Clear filters</button>}
  </div>
}

function TrackCard({ track, number, current, playing, busy, inQueue, onPlay, room, canQueue, roomBusy }) {
  const add = () => {
    if (room) {
      command('enqueue', { track_id: track.id }).then(() => toast.success('Added to room queue'))
        .catch(err => toast.error(err.message))
    } else {
      vibePlayer.enqueueTrack(track)
    }
  }
  const action = room ? 'Details for' : playing ? 'Pause' : 'Play'
  const genre = getCategoryDisplayLabel(track.region_tag, track.genre)
  return <article className="vd-track" data-current={current} role="listitem">
    <button type="button" className="vd-track-main" onClick={() => onPlay(track)}
      aria-label={`${action} ${track.title} by ${track.artist_name}`}>
      <span className="vd-number">{String(number).padStart(2, '0')}</span>
      <span className="vd-cover">
        <VibeArtwork src={track.cover_url} title={track.title} size="card" active={playing} />
        <span className="vd-duration">{formatDurationMs(track.duration_ms)}</span>
        {!room && <span className="vd-play">
          {busy ? <Loader2 size={17} className="jdlx-vibe-spin" /> : playing
            ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}
        </span>}
      </span>
      <span className="vd-description">
        <strong title={track.title} dir="auto">{track.title}</strong>
        <span title={track.artist_name} data-runtime={formatDurationMs(track.duration_ms)} dir="auto">{track.artist_name}</span>
      </span>
      <span className="vd-genre" title={genre}>{genre}</span>
      {track.license?.code && <span className="vd-license">{track.license.code}</span>}
      <span className="vd-row-time">{formatDurationMs(track.duration_ms)}</span>
    </button>
    <div className="vd-actions">
      {(!room || canQueue) && <button type="button" className="jdlx-vibe-icon-btn vd-add"
        disabled={inQueue || roomBusy} onClick={add}
        title={inQueue ? 'In queue' : room ? 'Add to room queue' : 'Add to queue'}
        aria-label={inQueue ? `${track.title} is in queue` : `Add ${track.title} to ${room ? 'room ' : ''}queue`}>
        {inQueue ? <Check size={17} /> : <ListPlus size={18} />}</button>}
      <TrackMenu track={track} />
      {!room && <button type="button" className="vd-row-play" onClick={() => onPlay(track)}
        aria-label={`${action} ${track.title}`}>{busy ? <Loader2 size={16} className="jdlx-vibe-spin" /> :
          playing ? <Pause size={15} fill="currentColor" /> : <Play size={15} fill="currentColor" />}</button>}
    </div>
  </article>
}

function VibePage({ isLight = false, closing = false, onCatalogueScroll }) {
  const { currentTrack, status, offline, isRefreshingUrl, queue, sheetOpen } = useVibeCatalogueState()
  const flags = useChatStore(s => s.featureFlags)
  const uid = useChatStore(s => s.chatUser?.id)
  const room = useSocial(s => s.room)
  const roomBusy = useSocial(s => s.busy)
  const socialUses = availableUses(flags)
  const pair = room?.mode === 'together'
  const hasMiniPlayer = !pair && Boolean(room || (currentTrack ? currentTrack.playback_provider !== 'youtube' : queue.length))
  const expanded = Boolean(sheetOpen && currentTrack)
  const currentId = pair ? null : currentTrack?.id
  const playing = status === 'playing'
  const busy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const catalogue = useVibeCatalogue({ offline, closing })
  const { tracks, query, category, input, loading, error, clear, retry, pending, more, loadMore, appendError } = catalogue

  useEffect(() => {
    if (closing || offline) return
    useChatStore.getState().fetchFeatureFlags?.()
  }, [closing, offline])
  const [layout, setLayout] = useState(() => typeof window !== 'undefined' &&
    window.matchMedia?.('(max-width: 620px)')?.matches ? 'list' : 'grid')
  const filtered = Boolean(query || category !== 'all')
  const showSpotlight = !filtered && !input.trim()
  const inQueue = new Set((room?.queue || queue).map(item => item.id))
  const onPlay = track => {
    if (useSocial.getState().room) return openMusic('actions', { track })
    if (currentId === track.id) {
      if (status === 'error') vibePlayer.retryCurrent()
      else vibePlayer.togglePlayPause()
    } else vibePlayer.playTrack(track, tracks)
  }
  const shuffle = () => {
    if (useSocial.getState().room) return
    const shuffled = shuffleTracks(tracks)
    if (shuffled.length) vibePlayer.playTrack(shuffled[0], shuffled)
  }
  return <section className="jdlx-vibe-page" data-theme={isLight ? 'light' : 'dark'}
    data-state={closing ? 'closing' : 'open'} data-has-player={hasMiniPlayer}
    data-expanded={expanded} aria-labelledby="jdlx-vibe-heading" aria-hidden={closing || undefined} inert={closing}>
    <div className="jdlx-vibe-scroll" onScroll={onCatalogueScroll} inert={expanded}>
      <div className="vd-content">
        <header className="vd-header">
          <div className="vd-brand">
            <span><AudioLines size={24} strokeWidth={2.5} /></span>
            <h1 id="jdlx-vibe-heading">JDLX <em>Vibe</em></h1>
          </div>
          <SearchBox input={input} search={catalogue.search} enabled={!closing && !expanded} />
          <div className="vd-tools">
            {offline ? <span role="status"><WifiOff size={15} /> Offline</span> : <>
              {socialUses.length > 0 && <button type="button" title="Favourites" aria-label="Favourites"
                onClick={() => openMusic('favourites')}><Heart size={19} /></button>}
              {socialUses.includes('listen') && <button type="button" title="Listen Together" aria-label="Listen Together"
                onClick={() => openMusic(room ? 'room' : 'listen')}><Headphones size={19} /></button>}
              {socialUses.some(u => ['mood','profile','status'].includes(u)) &&
                <button type="button" title="Music settings" aria-label="Music settings"
                  onClick={() => openMusic('settings')}><SlidersHorizontal size={18} /></button>}
            </>}
          </div>
        </header>
        <main data-layout={layout} aria-label="Music catalogue">
          <VibeYouTubeSlot surface="vibe" />
          {showSpotlight && !offline && !error && (loading ? <div className="vd-spot vd-loading" aria-hidden="true" />
            : tracks.length > 0 && <VibeSpotlight tracks={tracks} currentId={currentId} playing={playing}
                busy={busy} onPlay={onPlay} room={room} favourites={Boolean(socialUses.length)} />)}
          <div className="vd-section">
            <h2>{input.trim() ? 'Search results' : 'Explore'}</h2>
            <div className="vd-view">
              {!room && !offline && !loading && !error && tracks.length > 1 &&
                <button type="button" className="vd-shuffle" onClick={shuffle} title="Shuffle the loaded tracks"
                  aria-label="Shuffle play"><Shuffle size={16} /><span>Shuffle</span></button>}
              <div className="vd-layout" role="group" aria-label="Catalogue layout">
                <button type="button" aria-label="Grid view" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}><LayoutGrid size={16} /></button>
                <button type="button" aria-label="List view" aria-pressed={layout === 'list'} onClick={() => setLayout('list')}><List size={19} /></button>
              </div>
            </div>
          </div>
          <CategoryRail catalogue={catalogue} />
          {offline || error ? <CatalogueNotice {...{ offline, error, filtered, clear, retry }} />
            : loading ? <div className="vd-tracks" aria-busy="true" aria-label="Loading music catalogue">
              {Array.from({ length: 6 }, (_, i) => <div key={i} className="vd-placeholder vd-loading" aria-hidden="true" />)}
            </div>
            : tracks.length === 0 ? <CatalogueNotice {...{ filtered, clear, retry }} /> : <>
              <div className="vd-tracks" role="list" aria-label="Published music tracks">
                {tracks.map((track, i) => <TrackCard key={track.id} track={track} number={i + 1}
                  current={track.id === currentId} playing={playing && track.id === currentId}
                  busy={busy && track.id === currentId} inQueue={inQueue.has(track.id)} onPlay={onPlay}
                  canQueue={!pair && room?.host_id === uid && availableUses(flags, track).includes('listen')}
                  room={room} roomBusy={roomBusy} />)}
              </div>
              {more && <div className="vd-more">
                {appendError && <p role="alert">{appendError}</p>}
                <button type="button" disabled={pending || input.trim() !== query} onClick={loadMore}>
                  {pending && <Loader2 size={16} className="jdlx-vibe-spin" />}
                  {pending ? 'Loading…' : appendError ? 'Try again' : 'Load more'}</button>
              </div>}
            </>}
        </main>
      </div>
    </div>
    {!sheetOpen && <VibeMiniPlayer isLight={isLight} />}
    <VibePlayerSheet isLight={isLight} />
  </section>
}

export default memo(VibePage)
