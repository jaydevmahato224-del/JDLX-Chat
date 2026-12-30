import { useEffect, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { NONSTOP_DURATION_THRESHOLD_MS, fetchVibeCategories, fetchVibeTracks, isNonstopTrack } from './vibeApi'
import { mergeTracks } from './catalogue'

export const PAGE_SIZE = 24
const empty = { tracks: [], loading: true, error: '', more: false, pending: false, page: 0 }

export function useVibeCatalogue({ offline, closing, audioOnly = false, durationMode = 'all' }) {
  const [categories, setCategories] = useState([])
  const [category, setCategory] = useState('all')
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)
  const [request, setRequest] = useState(null)
  const [result, setResult] = useState(empty)
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  const providerKey = audioOnly ? 'b2' : (youtubeEnabled ? 'b2,youtube' : 'default')
  // Keep global searches inclusive on Explore while keeping Nonstop scoped to >15 min mixes.
  const effectiveDurationMode = durationMode === 'standard' && query ? 'all' : durationMode
  const minDurationMs = effectiveDurationMode === 'nonstop' ? NONSTOP_DURATION_THRESHOLD_MS + 1 : undefined
  const maxDurationMs = effectiveDurationMode === 'standard' ? NONSTOP_DURATION_THRESHOLD_MS : undefined
  const sourceKey = JSON.stringify([category, query, reload, providerKey, effectiveDurationMode])
  const activePage = request?.key === sourceKey ? request : null
  // Do not reuse a previous Load More request after switching providers or
  // durations and returning. The intervening rows belong to a different list.
  useEffect(() => {
    if (request && !activePage) setRequest(null)
  }, [request, activePage])

  useEffect(() => {
    const value = input.trim()
    if (!value || value === query) return
    const timer = setTimeout(() => { setRequest(null); setQuery(value) }, 300)
    return () => clearTimeout(timer)
  }, [input, query])

  useEffect(() => {
    if (closing || offline) {
      setRequest(null)
      return
    }
    const ctrl = new AbortController()
    fetchVibeCategories({
      providers: audioOnly ? ['b2'] : youtubeEnabled ? ['b2', 'youtube'] : undefined,
      minDurationMs,
      maxDurationMs,
      signal: ctrl.signal,
    }).then(items => {
      if (ctrl.signal.aborted) return
      setCategories(items)
      setCategory(old => items.some(c => c.id === old) ? old : 'all')
    }).catch(() => { /* The all-tracks catalogue works without category metadata. */ })
    return () => ctrl.abort()
  }, [offline, closing, reload, audioOnly, youtubeEnabled, minDurationMs, maxDurationMs])

  // Every filter change starts a fresh generation, even if a previous page
  // finishes after cancellation. A failed append keeps the playable rows.
  useEffect(() => {
    if (closing || offline) return
    const ctrl = new AbortController()
    const page = activePage?.page ?? 1
    if (page === 1) setResult(empty)
    else setResult(old => ({ ...old, pending: true, appendError: '' }))
    const discovery = !query && !audioOnly && effectiveDurationMode === 'standard'
    const fetchPage = number => fetchVibeTracks({
      q: query,
      discovery,
      categorySlug: category,
      providers: audioOnly ? ['b2'] : youtubeEnabled ? ['b2', 'youtube'] : undefined,
      minDurationMs,
      maxDurationMs,
      page: number,
      limit: PAGE_SIZE,
      signal: ctrl.signal,
    })
    fetchPage(page)
      .then(async ({ tracks, more }) => {
        if (ctrl.signal.aborted) return
        // Older servers may ignore discovery and send an entire upload
        // batch. Blend one additional page, keeping the first if it fails.
        let lastPage = page
        if (page === 1 && discovery && category === 'all' && more && tracks.length &&
            new Set(tracks.map(t => t.artist_name.toLowerCase())).size <= 3) {
          try {
            const second = await fetchPage(2)
            if (ctrl.signal.aborted) return
            tracks = mergeTracks(tracks, second.tracks)
            more = second.more
            lastPage = 2
          } catch {
            if (ctrl.signal.aborted) return
          }
        }
        const filteredRows = tracks.filter(track => {
          if (track.playback_provider === 'youtube' && (audioOnly || !youtubeEnabled)) return false
          return effectiveDurationMode === 'all' || isNonstopTrack(track) === (effectiveDurationMode === 'nonstop')
        })
        setResult(old => {
          const merged = mergeTracks(page === 1 ? [] : old.tracks, filteredRows)
          return {
            ...empty, page: lastPage, sourceKey, loading: false, tracks: merged, more,
            firstBatch: page === 1 ? merged.length : old.firstBatch,
          }
        })
      })
      .catch(err => {
        if (ctrl.signal.aborted) return
        const message = err.message || 'Could not load music right now.'
        setResult(old => page === 1 ? { ...empty, sourceKey, loading: false, error: message }
          : { ...old, pending: false, appendError: message })
      })
    return () => ctrl.abort()
  }, [category, query, offline, closing, activePage, sourceKey, audioOnly, youtubeEnabled, effectiveDurationMode, minDurationMs, maxDurationMs])

  const resetPages = () => setRequest(null)
  const select = id => {
    if (category === id) return
    resetPages()
    setCategory(id)
  }
  const search = text => {
    setInput(text)
    if (!text.trim() && query) {
      resetPages()
      setQuery('')
    }
  }
  const clear = () => {
    resetPages()
    search('')
    setCategory('all')
  }
  return {
    ...(sourceKey === result.sourceKey ? result : empty), categories, category, input, query, search, select, clear,
    retry: () => setReload(n => n + 1),
    loadMore: () => {
      if (!result.pending && result.more && sourceKey === result.sourceKey && input.trim() === query) {
        setRequest({ key: sourceKey, page: result.page + 1 })
      }
    },
  }
}
