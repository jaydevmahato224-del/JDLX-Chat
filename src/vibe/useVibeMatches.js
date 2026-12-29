import { useCallback, useEffect, useState } from 'react'
import { fetchVibeTracks, NONSTOP_DURATION_THRESHOLD_MS } from './vibeApi'
import { mergeTracks } from './catalogue'

const LIMIT = 50
const empty = { tracks: [], page: 0 }

// The catalogue ranks recommendations, so a full page may contain no
// compatible songs. Check a bounded number of pages before offering More.
export function useFillMatches({ more, page, loading, error, loadMore }, count, target) {
  useEffect(() => {
    if (!more || loading || error || page >= 3 || count >= target) return
    const timer = setTimeout(loadMore, 180)
    return () => clearTimeout(timer)
  }, [more, page, loading, error, loadMore, count, target])
}

export function useVibeMatches(query, youtubeEnabled, nonstop = false) {
  const [result, setResult] = useState(null)
  const [request, setRequest] = useState(null)
  const { recommend, categorySlug, q } = query || {}
  const key = query ? JSON.stringify([recommend, categorySlug, q, youtubeEnabled, nonstop]) : ''
  if (request && request.key !== key) setRequest(null)
  const page = request?.key === key ? request.page : 1

  useEffect(() => {
    if (!key) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    fetchVibeTracks({
      recommend, categorySlug, q, limit: LIMIT, page, signal: ctrl.signal,
      providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
      maxDurationMs: nonstop ? undefined : NONSTOP_DURATION_THRESHOLD_MS,
      minDurationMs: nonstop ? NONSTOP_DURATION_THRESHOLD_MS + 1 : undefined,
    }).then(({ tracks }) => {
      if (ctrl.signal.aborted) return
      setResult(old => {
        const prior = page > 1 && old?.key === key ? old.tracks : []
        const merged = mergeTracks(prior, tracks)
        return {
          key, page, tracks: merged,
          more: tracks.length === LIMIT && merged.length > prior.length && page < 200,
        }
      })
    }).catch(() => {
      if (ctrl.signal.aborted) return
      setResult(old => ({ ...(old?.key === key ? old : empty), key, error: true }))
    })
    return () => ctrl.abort()
  }, [recommend, categorySlug, q, youtubeEnabled, nonstop, key, page, request])

  const current = result?.key === key ? result : empty
  const loading = Boolean(key && !current.error && page > current.page)
  const loadMore = useCallback(() => {
    if (!key || loading || (!current.error && !current.more)) return
    setResult({ ...current, error: false })
    setRequest({ key, page: current.page + 1 })
  }, [key, loading, current])
  return { ...current, loading, loadMore }
}
