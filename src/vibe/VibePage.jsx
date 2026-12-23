import { memo, useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  AudioWaveform,
  Headphones,
  Heart,
  SlidersHorizontal,
  ListPlus,
  Loader2,
  Pause,
  Play,
  RefreshCw,
  Search,
  WifiOff,
  X,
} from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { TrackMenu } from './MusicCard'
import { command, openMusic, useSocial } from './socialStore'
import { availableUses } from './socialCore'
import VibeArtwork from './VibeArtwork'
import VibeMiniPlayer from './VibeMiniPlayer'
import VibePlayerSheet from './VibePlayerSheet'
import {
  fetchVibeCategories,
  fetchVibeTracks,
  formatDurationMs,
  getCategoryDisplayLabel,
} from './vibeApi'
import { useVibeCatalogueState, vibePlayer } from './useVibePlayerStore'
import './vibe.css'

/**
 * JDLX Vibe — Phase 3 Music Discovery & Online-Only Streaming Experience.
 * Social actions use the existing authenticated workspace and singleton player.
 */
function VibePage({ isLight = false, closing = false, onCatalogueScroll }) {
  const theme = isLight ? 'light' : 'dark'
  const { currentTrack, status, offline, isRefreshingUrl, queue, sheetOpen } = useVibeCatalogueState()

  const [category, setCategory] = useState('all')
  const [dynamicCategories, setDynamicCategories] = useState([])
  const [searchInput, setSearchInput] = useState('')
  const [debouncedQuery, setDebouncedQuery] = useState('')
  const [tracks, setTracks] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [reloadNonce, setReloadNonce] = useState(0)

  const abortRef = useRef(null)

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(searchInput.trim())
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput])

  useEffect(() => {
    if (closing || offline) return undefined
    const controller = new AbortController()
    let active = true
    fetchVibeCategories({ signal: controller.signal })
      .then((cats) => {
        if (!active) return
        setDynamicCategories(cats)
        if (category !== 'all' && cats.length > 0 && !cats.some((c) => c.id === category)) {
          setCategory('all')
        }
      })
      .catch(() => {
        /* non-fatal: All chip stays available */
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [closing, offline, reloadNonce]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (closing) return undefined
    if (offline) {
      setLoading(false)
      setError('You are offline. Connect to the internet to browse and stream music.')
      return undefined
    }
    abortRef.current?.abort?.()
    const controller = new AbortController()
    abortRef.current = controller

    let active = true
    setLoading(true)
    setError(null)

    fetchVibeTracks({
      q: debouncedQuery,
      category,
      page: 1,
      limit: 24,
      signal: controller.signal,
    })
      .then((result) => {
        if (!active) return
        setTracks(result.tracks)
        setLoading(false)
      })
      .catch((err) => {
        if (!active || err?.name === 'AbortError') return
        setError(err?.message || 'Could not load music right now.')
        setLoading(false)
      })

    return () => {
      active = false
      controller.abort()
    }
  }, [category, debouncedQuery, reloadNonce, offline, closing])

  const handleRetry = useCallback(() => {
    setReloadNonce((n) => n + 1)
  }, [])

  const handleClearFilters = useCallback(() => {
    setSearchInput('')
    setDebouncedQuery('')
    setCategory('all')
  }, [])

  const handlePlayCard = useCallback(
    (track) => {
      if (useSocial.getState().room) return openMusic('actions', { track })
      if (currentTrack?.id === track.id) {
        if (status === 'error') vibePlayer.retryCurrent()
        else vibePlayer.togglePlayPause()
        return
      }
      vibePlayer.playTrack(track, tracks)
    },
    [currentTrack?.id, status, tracks]
  )

  const hasFilters = Boolean(debouncedQuery || category !== 'all')
  const flags = useChatStore(s => s.featureFlags)
  const socialUses = availableUses(flags)
  const uid = useChatStore(s => s.chatUser?.id)
  const room = useSocial(s => s.room)
  const roomBusy = useSocial(s => s.busy)
  const hasMiniPlayer = Boolean(currentTrack || room)

  return (
    <section
      className="jdlx-vibe-page"
      data-theme={theme}
      data-state={closing ? 'closing' : 'open'}
      data-has-player={hasMiniPlayer ? 'true' : 'false'}
      data-expanded={Boolean(sheetOpen && currentTrack)}
      aria-labelledby="jdlx-vibe-heading"
      aria-hidden={closing || undefined}
      inert={closing}
    >
      <div className="jdlx-vibe-scroll" onScroll={onCatalogueScroll} inert={Boolean(sheetOpen && currentTrack)}>
      <header className="jdlx-vibe-header">
        <div className="jdlx-vibe-brand">
          <div className="jdlx-vibe-brand-mark" aria-hidden="true">
            <AudioWaveform size={20} strokeWidth={2.1} />
          </div>
          <div>
            <h1 id="jdlx-vibe-heading" className="jdlx-vibe-title">
              JDLX Vibe
            </h1>
            <p className="jdlx-vibe-subtitle">Online music · Verified catalogue</p>
          </div>
        </div>

        {socialUses.length > 0 && !offline && <div className="vs-row vs-tools">
          <button type="button" className="vs-icon" aria-label="Favourites" onClick={() => openMusic('favourites')}><Heart size={17} /></button>
          {socialUses.includes('listen') && <button type="button" className="vs-icon" aria-label="Listen Together"
            onClick={() => openMusic(room ? 'room' : 'listen')}><Headphones size={18} /></button>}
          {socialUses.some(u => ['mood','profile','status'].includes(u)) &&
            <button type="button" className="vs-icon" aria-label="Music settings" onClick={() => openMusic('settings')}><SlidersHorizontal size={17} /></button>}
        </div>}
        {offline && (
          <span className="jdlx-vibe-offline-chip" role="status">
            <WifiOff size={13} strokeWidth={2.2} aria-hidden="true" />
            <span>Offline</span>
          </span>
        )}
      </header>

      <div className="jdlx-vibe-toolbar">
        <div className="jdlx-vibe-search-box">
          <Search size={17} strokeWidth={2} className="jdlx-vibe-search-icon" aria-hidden="true" />
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search tracks or artists..."
            aria-label="Search music tracks or artists"
            className="jdlx-vibe-search-input"
          />
          {searchInput && (
            <button
              type="button"
              className="jdlx-vibe-search-clear"
              onClick={() => setSearchInput('')}
              aria-label="Clear search"
            >
              <X size={15} strokeWidth={2.2} />
            </button>
          )}
        </div>

        <div className="jdlx-vibe-chips" role="tablist" aria-label="Music categories">
          {[{ id: 'all', label: 'All' }, ...dynamicCategories].map((item) => {
            const active = category === item.id
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                className="jdlx-vibe-chip"
                data-active={active ? 'true' : 'false'}
                onClick={() => setCategory(item.id)}
              >
                {item.label}
              </button>
            )
          })}
        </div>
      </div>

      <main className="jdlx-vibe-discover">
        {loading ? (
          <div className="jdlx-vibe-grid" aria-busy="true" aria-label="Loading music catalogue">
            {[0, 1, 2, 3, 4, 5].map((idx) => (
              <div key={idx} className="jdlx-vibe-skeleton-card" aria-hidden="true">
                <div className="jdlx-vibe-skeleton-art" />
                <div className="jdlx-vibe-skeleton-lines">
                  <div className="jdlx-vibe-skeleton-line jdlx-vibe-skeleton-line--title" />
                  <div className="jdlx-vibe-skeleton-line jdlx-vibe-skeleton-line--sub" />
                </div>
              </div>
            ))}
          </div>
        ) : error ? (
          <div className="jdlx-vibe-state-wrap">
            <div className="jdlx-vibe-empty" role="alert">
              <div className="jdlx-vibe-empty-icon" aria-hidden="true">
                {offline ? <WifiOff size={26} strokeWidth={1.9} /> : <RefreshCw size={26} strokeWidth={1.9} />}
              </div>
              <h2 className="jdlx-vibe-empty-heading">
                {offline ? 'You are offline' : 'Could not load music'}
              </h2>
              <p className="jdlx-vibe-empty-copy">{error}</p>
              <button type="button" className="jdlx-vibe-cta-btn" onClick={handleRetry}>
                <RefreshCw size={15} strokeWidth={2.2} aria-hidden="true" />
                <span>Retry</span>
              </button>
            </div>
          </div>
        ) : tracks.length === 0 ? (
          <div className="jdlx-vibe-state-wrap">
            <div className="jdlx-vibe-empty" role="status" aria-live="polite">
              <div className="jdlx-vibe-empty-icon" aria-hidden="true">
                <Headphones size={28} strokeWidth={1.85} />
              </div>
              <h2 className="jdlx-vibe-empty-heading">
                {hasFilters ? 'No matching tracks' : 'Catalogue awaiting approved tracks'}
              </h2>
              <p className="jdlx-vibe-empty-copy">
                {hasFilters
                  ? 'Try another search term or switch category filters.'
                  : 'Verified CC0 and public-domain tracks appear here once rights verification and admin approval are complete.'}
              </p>
              {hasFilters && (
                <button type="button" className="jdlx-vibe-cta-btn" onClick={handleClearFilters}>
                  <span>Clear filters</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="jdlx-vibe-grid" role="list" aria-label="Published music tracks">
            {tracks.map((track) => {
              const isCurrent = currentTrack?.id === track.id
              const isPlaying = isCurrent && status === 'playing'
              const isBusy = isCurrent && (status === 'loading' || status === 'buffering' || isRefreshingUrl)
              const inQueue = (room?.queue || queue).some((qItem) => qItem.id === track.id)
              const canQueue = room?.host_id === uid && availableUses(flags, track).includes('listen')

              return (
                <article
                  key={track.id}
                  role="listitem"
                  className="jdlx-vibe-card"
                  data-active={isCurrent ? 'true' : 'false'}
                >
                  <button
                    type="button"
                    className="jdlx-vibe-card-main"
                    onClick={() => handlePlayCard(track)}
                    aria-label={`${room ? 'Details for' : isPlaying ? 'Pause' : 'Play'} ${track.title} by ${track.artist_name}`}
                  >
                    <VibeArtwork src={track.cover_url} title={track.title} size="card" active={isPlaying} />
                    <div className="jdlx-vibe-card-info">
                      <h2 className="jdlx-vibe-card-title">{track.title}</h2>
                      <p className="jdlx-vibe-card-artist">{track.artist_name}</p>
                      <div className="jdlx-vibe-card-tags">
                        <span className="jdlx-vibe-card-tag">
                          {getCategoryDisplayLabel(track.region_tag, track.genre)}
                        </span>
                        <span className="jdlx-vibe-card-duration">
                          {formatDurationMs(track.duration_ms)}
                        </span>
                        {track.license?.code && (
                          <span className="jdlx-vibe-card-license">{track.license.code}</span>
                        )}
                      </div>
                    </div>
                  </button>

                  <div className="jdlx-vibe-card-actions">
                    <TrackMenu track={track} />
                    {(!room || canQueue) && <button
                      type="button"
                      className="jdlx-vibe-icon-btn"
                      onClick={() => room ? command('enqueue', { track_id: track.id })
                        .then(() => toast.success('Added to room queue')).catch(e => toast.error(e.message))
                        : vibePlayer.enqueueTrack(track)}
                      disabled={inQueue || roomBusy}
                      aria-label={inQueue ? `${track.title} is in queue` : `Add ${track.title} to ${room ? 'room ' : ''}queue`}
                      title={inQueue ? 'In queue' : room ? 'Add to room queue' : 'Add to queue'}
                    >
                      <ListPlus size={17} strokeWidth={2} />
                    </button>}

                    {!room && <button
                      type="button"
                      className="jdlx-vibe-play-pill"
                      onClick={() => handlePlayCard(track)}
                      aria-label={isPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
                    >
                      {isBusy ? (
                        <Loader2 size={16} strokeWidth={2.2} className="jdlx-vibe-spin" aria-hidden="true" />
                      ) : isPlaying ? (
                        <Pause size={16} strokeWidth={2.2} aria-hidden="true" />
                      ) : (
                        <Play size={16} strokeWidth={2.2} aria-hidden="true" />
                      )}
                    </button>}
                  </div>
                </article>
              )
            })}
          </div>
        )}
      </main>
      </div>

      {!sheetOpen && <VibeMiniPlayer isLight={isLight} />}
      <VibePlayerSheet isLight={isLight} />
    </section>
  )
}

export default memo(VibePage)
