import { useEffect, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { NONSTOP_DURATION_THRESHOLD_MS, fetchVibeCategories, fetchVibeTracks, isNonstopTrack } from './vibeApi'
import { mergeTracks } from './catalogue'

const PAGE_SIZE = 24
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
    const page = request?.category === category && request?.query === query &&
      request?.reload === reload && request?.providerKey === providerKey &&
      request?.durationMode === effectiveDurationMode ? request.page : 1
    if (page === 1) setResult(empty)
    else setResult(old => ({ ...old, pending: true, appendError: '' }))
    fetchVibeTracks({
      q: query,
      categorySlug: category,
      providers: audioOnly ? ['b2'] : youtubeEnabled ? ['b2', 'youtube'] : undefined,
      minDurationMs,
      maxDurationMs,
      page,
      limit: PAGE_SIZE,
      signal: ctrl.signal,
    })
      .then(({ tracks }) => {
        if (ctrl.signal.aborted) return
        // Safety guard for older backends that ignore min_duration_ms on Nonstop.
        const filteredRows = effectiveDurationMode === 'nonstop' ? tracks.filter(isNonstopTrack) : tracks
        setResult(old => ({
          ...empty, page, loading: false,
          tracks: mergeTracks(page === 1 ? [] : old.tracks, filteredRows),
          more: tracks.length === PAGE_SIZE && page < 200,
        }))
      })
      .catch(err => {
        if (ctrl.signal.aborted) return
        const message = err.message || 'Could not load music right now.'
        setResult(old => page === 1 ? { ...empty, loading: false, error: message }
          : { ...old, pending: false, appendError: message })
      })
    return () => ctrl.abort()
  }, [category, query, reload, offline, closing, request, audioOnly, youtubeEnabled, providerKey, effectiveDurationMode, minDurationMs, maxDurationMs])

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
    ...result, categories, category, input, query, search, select, clear,
    retry: () => setReload(n => n + 1),
    loadMore: () => {
      if (!result.pending && result.more && input.trim() === query) {
        setRequest({ category, query, page: result.page + 1, reload, providerKey, durationMode: effectiveDurationMode })
      }
    },
  }
}
