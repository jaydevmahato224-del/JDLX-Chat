import { useCallback, useEffect, useRef, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { NONSTOP_DURATION_THRESHOLD_MS, fetchVibeCategories, fetchVibeTracks, isNonstopTrack } from './vibeApi'
import { mergeTracks } from './catalogue'

export const PAGE_SIZE = 24
const empty = { tracks: [], loading: true, error: '', more: false, pending: false, page: 0 }

async function loadCatalogueBatch({
  query,
  category,
  audioOnly,
  youtubeEnabled,
  effectiveDurationMode,
  minDurationMs,
  maxDurationMs,
  page,
  signal,
}) {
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
    signal,
  })
  let { tracks, more } = await fetchPage(page)
  if (signal?.aborted) return null
  // Older servers may ignore discovery and send an entire upload
  // batch. Blend one additional page, keeping the first if it fails.
  let lastPage = page
  if (page === 1 && discovery && category === 'all' && more && tracks.length &&
      new Set(tracks.map(t => t.artist_name.toLowerCase())).size <= 3) {
    try {
      const second = await fetchPage(2)
      if (signal?.aborted) return null
      tracks = mergeTracks(tracks, second.tracks)
      more = second.more
      lastPage = 2
    } catch {
      if (signal?.aborted) return null
    }
  }
  const filteredRows = tracks.filter(track => {
    if (track.playback_provider === 'youtube' && (audioOnly || !youtubeEnabled)) return false
    return effectiveDurationMode === 'all' || isNonstopTrack(track) === (effectiveDurationMode === 'nonstop')
  })
  return { filteredRows, more, lastPage }
}

export function useVibeCatalogue({ offline, closing, audioOnly = false, durationMode = 'all' }) {
  const [categories, setCategories] = useState([])
  const [category, setCategory] = useState('all')
  const [input, setInput] = useState('')
  const [query, setQuery] = useState('')
  const [reload, setReload] = useState(0)
  const [request, setRequest] = useState(null)
  const [result, setResult] = useState(empty)
  const refreshCtrlRef = useRef(null)
  const skipAutoFetchKeyRef = useRef(null)
  const latestSourceKeyRef = useRef('')
  const latestFetchSeqRef = useRef(0)
  const requestRef = useRef(request)
  requestRef.current = request
  const resultRef = useRef(result)
  resultRef.current = result
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  const providerKey = audioOnly ? 'b2' : (youtubeEnabled ? 'b2,youtube' : 'default')
  // Keep global searches inclusive on Explore while keeping Nonstop scoped to >15 min mixes.
  const effectiveDurationMode = durationMode === 'standard' && query ? 'all' : durationMode
  const minDurationMs = effectiveDurationMode === 'nonstop' ? NONSTOP_DURATION_THRESHOLD_MS + 1 : undefined
  const maxDurationMs = effectiveDurationMode === 'standard' ? NONSTOP_DURATION_THRESHOLD_MS : undefined
  const sourceKey = JSON.stringify([category, query, reload, providerKey, effectiveDurationMode])
  latestSourceKeyRef.current = sourceKey
  const activePage = request?.key === sourceKey ? request : null
  // Do not reuse a previous Load More request after switching providers or
  // durations and returning. The intervening rows belong to a different list.
  useEffect(() => {
    if (request && !activePage) setRequest(null)
  }, [request, activePage])

  useEffect(() => {
    return () => { refreshCtrlRef.current?.abort() }
  }, [sourceKey, offline, closing])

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
    const page = activePage?.page ?? 1
    if (page === 1 && skipAutoFetchKeyRef.current === sourceKey) {
      skipAutoFetchKeyRef.current = null
      return
    }
    const ctrl = new AbortController()
    const seq = ++latestFetchSeqRef.current
    if (page === 1) setResult(empty)
    else setResult(old => ({ ...old, pending: true, appendError: '' }))
    loadCatalogueBatch({
      query,
      category,
      audioOnly,
      youtubeEnabled,
      effectiveDurationMode,
      minDurationMs,
      maxDurationMs,
      page,
      signal: ctrl.signal,
    })
      .then(batch => {
        if (!batch || ctrl.signal.aborted || seq !== latestFetchSeqRef.current) return
        const { filteredRows, more, lastPage } = batch
        setResult(old => {
          const merged = mergeTracks(page === 1 ? [] : old.tracks, filteredRows)
          return {
            ...empty, page: lastPage, sourceKey, loading: false, tracks: merged, more,
            firstBatch: page === 1 ? merged.length : old.firstBatch,
          }
        })
      })
      .catch(err => {
        if (ctrl.signal.aborted || seq !== latestFetchSeqRef.current) return
        const message = err.message || 'Could not load music right now.'
        setResult(old => page === 1 ? { ...empty, sourceKey, loading: false, error: message }
          : { ...old, pending: false, appendError: message })
      })
    return () => ctrl.abort()
  }, [category, query, offline, closing, activePage, sourceKey, audioOnly, youtubeEnabled, effectiveDurationMode, minDurationMs, maxDurationMs])

  // In-place pull-to-refresh: keeps current tracks visible without flashing
  // skeletons, preserves loaded tracks on error, and discards stale responses.
  const refresh = useCallback(async () => {
    if (closing) return { ok: false, aborted: true }
    if (offline) return { ok: false, offline: true }
    refreshCtrlRef.current?.abort()
    const ctrl = new AbortController()
    refreshCtrlRef.current = ctrl
    const runKey = sourceKey
    const seq = ++latestFetchSeqRef.current

    const categoriesPromise = fetchVibeCategories({
      providers: audioOnly ? ['b2'] : youtubeEnabled ? ['b2', 'youtube'] : undefined,
      minDurationMs,
      maxDurationMs,
      signal: ctrl.signal,
    }).catch(() => null)

    try {
      const [categoriesItems, batch] = await Promise.all([
        categoriesPromise,
        loadCatalogueBatch({
          query,
          category,
          audioOnly,
          youtubeEnabled,
          effectiveDurationMode,
          minDurationMs,
          maxDurationMs,
          page: 1,
          signal: ctrl.signal,
        }),
      ])
      if (ctrl.signal.aborted || !batch || latestSourceKeyRef.current !== runKey || seq !== latestFetchSeqRef.current) {
        return { ok: false, aborted: true }
      }
      if (categoriesItems) {
        setCategories(categoriesItems)
        setCategory(old => categoriesItems.some(c => c.id === old) ? old : 'all')
      }
      const { filteredRows, more, lastPage } = batch
      if (requestRef.current && requestRef.current.key === runKey) {
        skipAutoFetchKeyRef.current = runKey
        setRequest(null)
      }
      setResult({
        ...empty,
        page: lastPage,
        sourceKey: runKey,
        loading: false,
        tracks: filteredRows,
        more,
        firstBatch: filteredRows.length,
      })
      return { ok: true, tracks: filteredRows }
    } catch (err) {
      if (ctrl.signal.aborted || latestSourceKeyRef.current !== runKey || seq !== latestFetchSeqRef.current) {
        return { ok: false, aborted: true }
      }
      const message = err?.message || 'Could not load music right now.'
      const current = resultRef.current
      const hasVisibleTracks = current?.sourceKey === runKey && current.tracks.length > 0
      if (!hasVisibleTracks) {
        setResult({ ...empty, sourceKey: runKey, loading: false, error: message })
      }
      return { ok: false, error: message }
    } finally {
      if (refreshCtrlRef.current === ctrl) refreshCtrlRef.current = null
    }
  }, [closing, offline, sourceKey, minDurationMs, maxDurationMs, query, category, audioOnly, youtubeEnabled, effectiveDurationMode])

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
    refresh,
    retry: () => setReload(n => n + 1),
    loadMore: () => {
      if (!result.pending && result.more && sourceKey === result.sourceKey && input.trim() === query) {
        setRequest({ key: sourceKey, page: result.page + 1 })
      }
    },
  }
}
