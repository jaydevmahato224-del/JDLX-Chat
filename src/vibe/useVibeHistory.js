import { useEffect, useMemo, useState } from 'react'
import { fetchVibeTracks } from './vibeApi'
import { historyTrackIds, readVibeHistory, subscribeVibeHistory } from './vibeHistory'

export function useVibeHistory(uid, section, enabled, youtubeEnabled) {
  const [history, setHistory] = useState(() => readVibeHistory(uid))
  const [result, setResult] = useState(null)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    const sync = () => setHistory(readVibeHistory(uid))
    const unsubscribe = subscribeVibeHistory(uid, sync)
    sync()
    return unsubscribe
  }, [uid])

  const ids = useMemo(() => section === 'explore' ? [] : historyTrackIds(history.plays, section),
    [history.plays, section])
  // The catalogue enforces availability, licensing and provider flags. Sort
  // only the request key so playing a row can move it without another fetch.
  const key = [...ids].sort().join(',')
  useEffect(() => {
    if (!key || !enabled) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    setResult(null)
    fetchVibeTracks({
      ids: key.split(','), limit: 50, signal: ctrl.signal,
      providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
    }).then(({ tracks }) => {
      if (!ctrl.signal.aborted) setResult({ key, youtubeEnabled, tracks: new Map(tracks.map(t => [t.id, t])) })
    }).catch(err => {
      if (!ctrl.signal.aborted) setResult({ key, youtubeEnabled, error: err.message || 'Could not load music.' })
    })
    return () => ctrl.abort()
  }, [key, enabled, youtubeEnabled, refresh])

  const current = result?.key === key && result.youtubeEnabled === youtubeEnabled ? result : null
  return {
    searches: history.searches,
    hasHistory: history.plays.length > 0,
    loading: Boolean(key && !current),
    error: current?.error,
    tracks: current?.tracks ? ids.map(id => current.tracks.get(id)).filter(Boolean) : [],
    retry: () => setRefresh(value => value + 1),
  }
}
