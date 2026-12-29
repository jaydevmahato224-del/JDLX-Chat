import { useEffect, useState } from 'react'
import { fetchVibeTracks, NONSTOP_DURATION_THRESHOLD_MS } from './vibeApi'
import { mergeTracks } from './catalogue'

const LIMIT = 50
const empty = { tracks: [], page: 0 }

// Home can supplement its first page with a style-based lookup. The full
// player can page through the same endpoint without touching the play queue.
export function useVibeMatches(hint, youtubeEnabled, songsOnly = false) {
  const [result, setResult] = useState(null)
  const [request, setRequest] = useState(null)
  const key = hint ? JSON.stringify([hint, youtubeEnabled, songsOnly]) : ''
  if (request && request.key !== key) setRequest(null)
  const page = request?.key === key ? request.page : 1

  useEffect(() => {
    if (!key) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    fetchVibeTracks({
      recommend: hint, limit: LIMIT, page, signal: ctrl.signal,
      providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
      maxDurationMs: songsOnly ? NONSTOP_DURATION_THRESHOLD_MS : undefined,
    }).then(({ tracks }) => {
      if (ctrl.signal.aborted) return
      setResult(old => ({
        key, page, more: tracks.length === LIMIT && page < 200,
        tracks: mergeTracks(page > 1 && old?.key === key ? old.tracks : [], tracks),
      }))
    }).catch(() => {
      if (ctrl.signal.aborted) return
      setResult(old => ({ ...(old?.key === key ? old : empty), key, error: true }))
    })
    return () => ctrl.abort()
  }, [hint, youtubeEnabled, songsOnly, key, page, request])

  const current = result?.key === key ? result : empty
  return {
    ...current, loading: Boolean(key && !current.error && page > current.page),
    loadMore: () => {
      setResult({ ...current, error: false })
      setRequest({ key, page: current.page + 1 })
    },
  }
}
