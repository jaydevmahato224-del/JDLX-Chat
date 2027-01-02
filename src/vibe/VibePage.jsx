import { vibeProviders } from './vibeProviders'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  AudioLines, Check, ChevronUp, Headphones, Heart, LayoutGrid, List, ListPlus, Loader2,
  MoreVertical, Pause, Play, RefreshCw, Search, Shuffle, Video, WifiOff, X,
} from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { TrackMenu } from './MusicCard'
import { command, openMusic, useSocial } from './socialStore'
import { availableUses } from './socialCore'
import VibeArtwork from './VibeArtwork'
import VibeMiniPlayer from './VibeMiniPlayer'
import VibePlayerSheet from './VibePlayerSheet'
import VibeHome from './VibeHome'
import VibeResume from './VibeResume'
import VibeSpotlight from './VibeSpotlight'
import VibeStreamSettingsModal from './VibeStreamSettingsModal'
import VibePlaylistsSheet from './VibePlaylistsSheet'
import { notifyVibePlaylistsState, subscribeOpenVibePlaylists } from './vibePlaylists'
import { VibeYouTubeSlot } from './VibeYouTubeHost'
import { formatDisplayArtist, formatDurationMs, getCategoryDisplayLabel, isNonstopTrack } from './vibeHelpers'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import { AudioBanner, LibraryBanner, LibraryNav, NonstopBanner, SearchBox } from './VibeLibrary'
import { useVibeHistory } from './useVibeHistory'
import { PAGE_SIZE, useVibeCatalogue } from './useVibeCatalogue'
import { useVibeAutoLoad } from './useVibeAutoLoad'
import { useVibePullRefresh, VIBE_PTR_BAR_COUNT } from './useVibePullRefresh'
import { exploreTracks, listeningProfile } from './homeRecommendations'
import { loadYouTubeIframeApi } from './youtubePlayerAdapter'
import { categoryItems, shuffleTracks } from './catalogue'
import './vibe.css'
import './discovery.css'
import './home.css'

function PlayingBars({ active }) {
  return (
    <span className="vd-eq" data-active={active} aria-hidden="true">
      <i /><i /><i />
    </span>
  )
}

function CategoryRail({ catalogue, nonstop = false, onToggleNonstop, showNonstop = false }) {
  const { categories, category, select, clear } = catalogue
  if (!categories.length && !showNonstop) return null
  const items = categoryItems(categories, showNonstop)
  return <div className="vd-rail-wrap">
    <div className="vd-rail" role="group" aria-label="Music categories">
      {items.map(item => {
        const active = item.isNonstop ? nonstop : (!nonstop && item.id === category)
        return <button key={item.id} type="button" aria-pressed={active}
          onClick={event => {
            if (item.isNonstop) {
              clear()
              onToggleNonstop?.(true)
            } else {
              if (nonstop) onToggleNonstop?.(false)
              select(item.id)
            }
            event.currentTarget.scrollIntoView({ inline: 'nearest', block: 'nearest' })
          }}>
          <span>{item.label}</span>
        </button>
      })}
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

function CatalogueNotice({ offline, error, filtered, query, clear, retry, audioOnly = false, nonstopOnly = false, youtubeOnly = false }) {
  const Icon = offline ? WifiOff : error ? RefreshCw : filtered ? Search : Headphones
  return <div className="vd-notice" role={offline || error ? 'alert' : 'status'}>
    <div className="vd-notice-icon"><Icon size={26} /></div>
    <h2>{offline ? 'You are offline' : error ? 'Could not load music'
      : filtered ? (nonstopOnly ? 'No matching nonstop mixes' : audioOnly ? 'No matching audio tracks' : 'No matching tracks')
        : (nonstopOnly ? 'No nonstop mixes yet' : audioOnly ? 'No audio-only tracks yet' : 'No music available yet')}</h2>
    <p>{offline ? 'Music will reload when you reconnect. Press Play to resume.'
      : error || (filtered
        ? (query ? `Nothing matched “${query}”. Try a different title, artist, or clear your filters.`
          : nonstopOnly ? 'No mixes over 15 minutes are available in this category right now.'
            : audioOnly ? 'No audio-only tracks are available in this category right now.'
              : 'No tracks are available in this category right now.')
        : nonstopOnly ? 'Songs and mixes longer than 15 minutes will appear here automatically.'
          : audioOnly ? 'Normal music without video will appear here as soon as it is published.'
            : youtubeOnly ? 'No YouTube videos are available to play right now.'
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

function TrackCard({ track, personal, current, inRoom, playing, busy, inQueue, onPlay, room, canQueue, roomBusy }) {
  const add = () => {
    if (room) {
      command('enqueue', { track_id: track.id }).then(() => toast.success('Added to room queue'))
        .catch(err => toast.error(err.message))
    } else {
      vibePlayer.enqueueTrack(track)
      toast.success('Added to queue', { id: 'vibe-enqueue-' + track.id, duration: 1800 })
    }
  }
  const action = room ? 'Details for' : playing || busy ? 'Open player for' : 'Play'
  const genre = getCategoryDisplayLabel(track.region_tag, track.genre)
  const hasDuration = typeof track.duration_ms === 'number' && Number.isFinite(track.duration_ms) && track.duration_ms >= 0
  const durationLabel = formatDurationMs(track.duration_ms)
  const isYouTube = track.playback_provider === 'youtube'
  const highlighted = current || inRoom
  const showAdd = !room || canQueue

  return <article className="vd-track" data-current={highlighted} data-playing={playing}
    data-provider={isYouTube ? 'youtube' : 'audio'} role="listitem">
    <div className="vd-cover-wrap">
      <button type="button" className="vd-cover-btn" onClick={() => onPlay(track)}
        aria-label={`${action} ${track.title} by ${formatDisplayArtist(track.artist_name)}`}>
        <span className="vd-cover">
          <VibeArtwork src={track.cover_url} title={track.title} size="card" active={playing} />
          {isYouTube && (
            <span className="vd-provider-badge" title="Video stream via YouTube">
              <Video size={10} strokeWidth={2.4} aria-hidden="true" />
              <span>Video</span>
            </span>
          )}
          {playing && <span className="vd-playing" aria-hidden="true"><PlayingBars active /></span>}
          {hasDuration && <span className="vd-duration">{durationLabel}</span>}
          {!room && <span className="vd-play" aria-hidden="true">
            {busy ? <Loader2 size={16} className="jdlx-vibe-spin" /> : playing
              ? <ChevronUp size={18} /> : <Play size={15} fill="currentColor" />}
          </span>}
        </span>
      </button>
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
        aria-label={`${action} ${track.title} by ${formatDisplayArtist(track.artist_name)}`}>
        <strong title={track.title} dir="auto">{track.title}</strong>
        <span title={track.artist_name} data-runtime={hasDuration ? durationLabel : ''} dir="auto">
          {isYouTube && <span className="vd-inline-yt" aria-hidden="true">Video · </span>}
          {inRoom && <span className="vd-inline-room" aria-hidden="true">In room · </span>}
          {formatDisplayArtist(track.artist_name)}
        </span>
      </button>
      <div className="vd-grid-menu">
        <TrackMenu track={track} historyEntry={personal} />
      </div>
    </div>

    <div className="vd-meta-row">
      <span className="vd-genre" title={genre}>{genre}</span>
      {inRoom ? <span className="vd-room-tag">In room</span>
        : isYouTube && <span className="vd-yt-tag">Video</span>}
      {isNonstopTrack(track) && <span className="vd-nonstop-tag">Nonstop</span>}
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
      <TrackMenu track={track} historyEntry={personal} />
      {!room && <button type="button" className="vd-row-play" onClick={() => playing ? vibePlayer.pause({ fade: true }) : onPlay(track)}
        aria-label={`${playing ? 'Pause' : action} ${track.title}`}>
        {busy ? <Loader2 size={15} className="jdlx-vibe-spin" /> :
          playing ? <Pause size={14} fill="currentColor" /> : <Play size={14} fill="currentColor" />}
      </button>}
    </div>
  </article>
}

function VibeCatalogue({ uid, isLight = false, closing = false, onCatalogueScroll }) {
  const { currentTrack, status, offline, isRefreshingUrl, queue, sheetOpen } = useVibeCatalogueState()
  const flags = useChatStore(s => s.featureFlags)
  const room = useSocial(s => s.room)
  const roomBusy = useSocial(s => s.busy)
  const youtubeOnly = Boolean(flags?.vibe_youtube_only)
  const providers = vibeProviders(flags)
  const [selectedSection, setSection] = useState('home')
  const section = youtubeOnly && selectedSection === 'audio' ? 'home' : selectedSection
  useEffect(() => {
    if (youtubeOnly && selectedSection === 'audio') setSection('home')
  }, [youtubeOnly, selectedSection])
  const scrollRef = useRef(null)
  const loadMoreSentinelRef = useRef(null)
  const [resumeRefreshToken, setResumeRefreshToken] = useState(0)
  const [nonstopSelected, setNonstopSelected] = useState(false)
  const isAudio = section === 'audio'
  const personal = section === 'recent' || section === 'most'
  const isNonstop = (section === 'explore' || section === 'home') && nonstopSelected
  const durationMode = isNonstop ? 'nonstop' : (isAudio ? 'all' : 'standard')
  const youtubeEnabled = Boolean(flags?.music_youtube)
  const socialUses = availableUses(flags)
  const pair = room?.mode === 'together'
  const hasMiniPlayer = !pair && Boolean(room || (currentTrack ? !vibePlayer.usesVideoSurface() : queue.length))
  const currentId = pair ? null : currentTrack?.id
  const playing = status === 'playing'
  const busy = status === 'loading' || status === 'buffering' || isRefreshingUrl
  const catalogue = useVibeCatalogue({ offline, closing, audioOnly: isAudio, durationMode })
  const { categories, query, category, input, clear, pending, more, loadMore, appendError } = catalogue
  const filtered = Boolean(query || category !== 'all')
  const home = section === 'home' && !filtered && !isNonstop
  const showSpotlight = section === 'explore' && !isNonstop && !filtered
  const personalized = home || showSpotlight
  const history = useVibeHistory(uid, personalized ? 'home' : personal ? section : 'explore',
    !closing && !offline && (!personalized || (!catalogue.loading && !catalogue.error)),
    providers, personalized ? catalogue.tracks : undefined)
  const { tracks: sourceTracks, loading, error, retry } = personal ? history : catalogue
  const tracks = useMemo(() => showSpotlight
    ? exploreTracks(sourceTracks, listeningProfile(history.plays, sourceTracks, history.tracks), PAGE_SIZE, catalogue.firstBatch)
    : sourceTracks, [showSpotlight, sourceTracks, history.plays, history.tracks, catalogue.firstBatch])
  useLayoutEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = 0
  }, [section, query, category, isNonstop])
  const selectSection = id => {
    if (input || category !== 'all') clear()
    setNonstopSelected(false)
    setSection(id)
  }
  const clearAllFilters = () => {
    setNonstopSelected(false)
    clear()
  }
  const search = text => {
    if (text.trim() && personal) setSection('explore')
    if (text.trim() && nonstopSelected) setNonstopSelected(false)
    catalogue.search(text)
  }
  const recall = text => {
    catalogue.select('all')
    search(text)
  }

  useEffect(() => {
    if (closing || offline) return
    useChatStore.getState().fetchFeatureFlags?.()
  }, [closing, offline])

  // Warm the official YouTube IFrame API while YouTube tracks are enabled so
  // clicking a video can start playing immediately without a script-load stall.
  useEffect(() => {
    if (closing || offline || !youtubeEnabled) return
    loadYouTubeIframeApi().catch(() => { /* retried on actual playback */ })
  }, [closing, offline, youtubeEnabled])

  const [layout, setLayout] = useState('grid')
  const [streamSettingsOpen, setStreamSettingsOpen] = useState(false)
  const [playlistsOpen, setPlaylistsOpen] = useState(false)
  // All sheets need the catalogue inert and the floating navigation out of the way.
  const expanded = streamSettingsOpen || playlistsOpen || Boolean(sheetOpen && currentTrack)
  const changeLayout = next => setLayout(next)

  useEffect(() => {
    notifyVibePlaylistsState(playlistsOpen && !closing)
  }, [playlistsOpen, closing])

  useEffect(() => {
    if (closing) {
      setPlaylistsOpen(false)
      return undefined
    }
    return subscribeOpenVibePlaylists(() => {
      setStreamSettingsOpen(false)
      vibePlayer.setSheetOpen(false)
      setPlaylistsOpen(true)
    })
  }, [closing])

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
  const showLoadMore = !personal && !offline && !error && !closing && !expanded && more && (!home || !tracks.length)
  useVibeAutoLoad({
    enabled: showLoadMore,
    sentinelRef: loadMoreSentinelRef,
    rootRef: scrollRef,
    page: catalogue.page,
    count: tracks.length,
    pending,
    searching,
    blocked: Boolean(appendError),
    onLoadMore: loadMore,
  })
  const activeCategoryLabel = category !== 'all'
    ? categories.find(item => item.id === category)?.label || category
    : ''
  const inQueue = new Set((room?.queue || queue).map(item => item.id))
  const canQueueInRoom = Boolean(!pair && room && String(room.host_id) === String(uid))

  const onPlay = (track, source = tracks, historyEntry = personal) => {
    if (useSocial.getState().room) return openMusic('actions', { track, historyEntry })
    vibePlayer.openTrack(track, source)
  }
  const canQueueTrack = track => !room || (canQueueInRoom && availableUses(flags, track).includes('listen'))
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
    playSongs(shuffled)
  }

  const playSongs = source => {
    if (source.length && !useSocial.getState().room) vibePlayer.openTrack(source[0], source, { restart: true })
  }
  const playAll = room ? null : () => playSongs(tracks)
  const sectionTitle = query
    ? 'Search results'
    : activeCategoryLabel || (isNonstop ? '15+ min mixes' : isAudio ? 'Audio only' : 'Explore')

  const handlePullRefresh = useCallback(async () => {
    const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
    if (offline || browserOffline) return { ok: false, offline: true }
    const flagsTask = useChatStore.getState().fetchFeatureFlags?.()
    if (personal) {
      const [histRes] = await Promise.all([history.refresh(), flagsTask])
      return histRes
    }
    if (home) setResumeRefreshToken(n => n + 1)
    const [catRes] = await Promise.all([catalogue.refresh(), flagsTask])
    if (catRes?.ok && (home || showSpotlight)) {
      await history.refresh(catRes.tracks)
    }
    return catRes
  }, [offline, personal, home, showSpotlight, history, catalogue])

  const pullRefresh = useVibePullRefresh({
    scrollRef,
    enabled: !closing && !expanded,
    offline,
    onRefresh: handlePullRefresh,
  })

  return <section className="jdlx-vibe-page" data-theme={isLight ? 'light' : 'dark'}
    data-state={closing ? 'closing' : 'open'} data-has-player={hasMiniPlayer}
    data-expanded={expanded} data-player-sheet={Boolean(sheetOpen && currentTrack) || undefined}
    aria-labelledby="jdlx-vibe-heading" aria-hidden={closing || undefined} inert={closing}>
    <div ref={scrollRef} className="jdlx-vibe-scroll" onScroll={onCatalogueScroll} inert={expanded}>
      <div className="vd-content">
        <header className="vd-header">
          <div className="vd-brand">
            <span className="vd-brand-mark" aria-hidden="true"><AudioLines size={22} strokeWidth={2.5} /></span>
            <div className="vd-brand-text">
              <h1 id="jdlx-vibe-heading">JDLX <em>Vibe</em></h1>
              <span className="vd-brand-sub">{youtubeOnly ? 'YouTube only' : 'Licensed streaming'}</span>
            </div>
          </div>
          <SearchBox uid={uid} input={input} query={query} search={search} recall={recall}
            enabled={!closing && !expanded} searching={searching} searches={history.searches}
            ready={!offline && !catalogue.loading && !catalogue.error} />
          <div className="vd-tools">
            {offline ? <span className="vd-offline-pill" role="status"><WifiOff size={14} /> Offline</span> : <>
              {socialUses.length > 0 && (
                <button type="button" className="vd-tool-btn" title="Favourites"
                  aria-label="Favourites"
                  onClick={() => openMusic('favourites')}>
                  <Heart size={18} />
                  <span className="vd-tool-label">Saved</span>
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
              title="Stream settings"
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

          <LibraryNav youtubeOnly={youtubeOnly} section={section === 'home' && !home ? 'explore' : section} select={selectSection} />
          <div
            ref={pullRefresh.indicatorRef}
            className="vibe-ptr"
            data-theme={isLight ? 'light' : 'dark'}
            data-state={pullRefresh.phase}
            role="status"
            aria-live="polite"
          >
            <span ref={pullRefresh.auraRef} className="vibe-ptr-aura" aria-hidden="true" />
            <span ref={pullRefresh.waveRef} className="vibe-ptr-wave-wrap" aria-hidden="true">
              {pullRefresh.phase === 'done' ? (
                <span className="vibe-ptr-status">
                  <svg width="15" height="15" viewBox="0 0 16 16" fill="none">
                    <path
                      className="vibe-ptr-check"
                      d="M3 8.4L6.4 11.8L13 4.6"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </span>
              ) : pullRefresh.phase === 'offline' ? (
                <span className="vibe-ptr-status">
                  <WifiOff size={15} strokeWidth={2.1} />
                </span>
              ) : pullRefresh.phase === 'error' ? (
                <span className="vibe-ptr-status">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none">
                    <path d="M7 3V7.9M7 10.6V10.7" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
                  </svg>
                </span>
              ) : (
                <span className="vibe-ptr-bars">
                  {Array.from({ length: VIBE_PTR_BAR_COUNT }, (_, idx) => (
                    <i key={idx} className="vibe-ptr-bar" />
                  ))}
                </span>
              )}
            </span>
            <span className="sr-only">{pullRefresh.statusText}</span>
          </div>
          {home && !offline && !closing && !room && !currentTrack && !queue.length &&
            <VibeResume key={uid} uid={uid} providers={providers} refreshToken={resumeRefreshToken} />}
          {home && !offline && !error && (
            !loading && !tracks.length && !history.hasHistory ? (!more && <CatalogueNotice retry={retry} youtubeOnly={youtubeOnly} />) :
            <VibeHome catalogue={catalogue} history={history} providers={providers} closing={closing}
              currentId={currentId} playing={playing} busy={busy} room={room} roomBusy={roomBusy}
              onPlay={onPlay} playAll={room ? null : playSongs}
              inQueue={inQueue} onQueue={onQueueTrack} canQueueTrack={canQueueTrack}
              explore={() => selectSection('explore')} />
          )}
          {isNonstop && !offline && !error && !filtered && (
            <NonstopBanner tracks={tracks} playAll={playAll}
              explore={() => setNonstopSelected(false)} loading={loading || more} error={error} />
          )}
          {isAudio && !offline && !error && !filtered && (
            <AudioBanner tracks={tracks} playAll={playAll}
              explore={() => selectSection('explore')} loading={loading || more} error={error} />
          )}
          {personal && !offline && (
            <LibraryBanner key={section} uid={uid} section={section} tracks={tracks} hasHistory={history.hasHistory}
              playAll={playAll} explore={() => selectSection('explore')} loading={loading} error={error} />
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
                onPause={() => vibePlayer.pause({ fade: true })}
                room={room}
                favourites={Boolean(socialUses.length)}
                inQueueIds={inQueue}
                onQueue={(!room || canQueueInRoom) ? onQueueTrack : undefined}
                canQueueTrack={canQueueTrack}
                roomBusy={roomBusy}
              />
            )
          )}

          {!home && (!personal || tracks.length > 0) && <div className="vd-section">
            <div className="vd-section-title">
              <h2>{personal ? 'Your songs' : sectionTitle}</h2>
              {(filtered || isNonstop) && (
                <button type="button" className="vd-clear-chip" onClick={clearAllFilters} aria-label="Clear active filters">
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
          </div>}

          {!personal && !home && (
            <CategoryRail
              catalogue={catalogue}
              nonstop={isNonstop}
              onToggleNonstop={setNonstopSelected}
              showNonstop={section === 'explore' || section === 'home'}
            />
          )}

          {offline || error ? <CatalogueNotice {...{ offline, error, filtered, query, clear: clearAllFilters, retry, audioOnly: isAudio, nonstopOnly: isNonstop, youtubeOnly }} />
            : home ? null : loading ? <TrackSkeleton layout={layout} />
            : tracks.length === 0 ? ((personal || more || ((isAudio || isNonstop) && !filtered)) ? null : <CatalogueNotice {...{ filtered, query, clear: clearAllFilters, retry, audioOnly: isAudio, nonstopOnly: isNonstop, youtubeOnly }} />) :
              <div className="vd-tracks" role="list" aria-label={isNonstop ? 'Published nonstop mixes over 15 minutes' : isAudio ? 'Published audio-only music tracks' : 'Published music tracks'}>
                {tracks.map(track => <TrackCard key={track.id} track={track} personal={personal}
                  current={track.id === currentId}
                  inRoom={Boolean(room && room.track_id === track.id)}
                  playing={playing && track.id === currentId}
                  busy={busy && track.id === currentId}
                  inQueue={inQueue.has(track.id)} onPlay={onPlay}
                  canQueue={!pair && String(room?.host_id) === String(uid) && availableUses(flags, track).includes('listen')}
                  room={room} roomBusy={roomBusy} />)}
              </div>}
          {showLoadMore && <div ref={loadMoreSentinelRef} className="vd-more">
            {!tracks.length && !appendError && <p role="status">No playable matches on this page. More tracks are available.</p>}
            {appendError && <p role="alert">{appendError}</p>}
            <button type="button" disabled={pending || searching} onClick={loadMore}>
              {pending && <Loader2 size={15} className="jdlx-vibe-spin" />}
              {pending ? 'Loading more…' : appendError ? 'Try again' : 'Load more tracks'}
            </button>
          </div>}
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
    <VibePlaylistsSheet
      open={playlistsOpen && !closing}
      uid={uid}
      isLight={isLight}
      offline={offline}
      providers={providers}
      room={room}
      onClose={() => setPlaylistsOpen(false)}
    />
  </section>
}

function VibePage(props) {
  const uid = useChatStore(s => s.chatUser?.id)
  return <VibeCatalogue key={uid ?? 'guest'} {...props} uid={uid} />
}

export default memo(VibePage)
