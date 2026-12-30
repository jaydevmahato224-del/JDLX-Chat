import { useEffect, useMemo, useState } from 'react'
import { fetchVibeTracks } from './vibeApi'
import { historyTrackIds, readVibeHistory, subscribeVibeHistory } from './vibeHistory'

export function useVibeHistory(uid, section, enabled, youtubeEnabled, catalogueTracks = []) {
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
  // Home already has the first page. Listening to a song on it needs no lookup.
  const key = useMemo(() => {
    const known = new Set(catalogueTracks.map(track => track.id))
    return ids.filter(id => !known.has(id)).sort().join(',')
  }, [catalogueTracks, ids])
  useEffect(() => {
    if (!key || !enabled) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    fetchVibeTracks({
      ids: key.split(','), limit: 50, signal: ctrl.signal,
      providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
    }).then(({ tracks }) => {
      if (!ctrl.signal.aborted) setResult({ key, uid, youtubeEnabled, tracks: new Map(tracks.map(t => [t.id, t])) })
    }).catch(err => {
      if (ctrl.signal.aborted) return
      // A failed lookup for one new play should not erase previously
      // resolved listening signals or turn Home into a generic feed.
      setResult(previous => ({
        key, uid, youtubeEnabled, error: err.message || 'Could not load music.',
        tracks: previous?.uid === uid && previous?.youtubeEnabled === youtubeEnabled ? previous.tracks : undefined,
      }))
    })
    return () => ctrl.abort()
  }, [key, uid, enabled, youtubeEnabled, refresh])

  // Keep already resolved history while validating newly heard IDs. Dropping
  // the entire profile here resets recommendations on every playback change.
  const sameSource = result?.uid === uid && result?.youtubeEnabled === youtubeEnabled
  const current = sameSource && result?.key === key ? result : null
  const available = section === 'home' && enabled && key && sameSource ? result : current?.error ? null : current
  const tracks = useMemo(() => available?.tracks ? ids.map(id => available.tracks.get(id)).filter(Boolean) : [],
    [available, ids])
  return {
    searches: history.searches,
    plays: history.plays,
    hasHistory: history.plays.length > 0,
    loading: Boolean(enabled && key && !current && !tracks.length),
    error: current?.error,
    tracks,
    retry: () => {
      setResult(previous => previous && { ...previous, key: null, error: null })
      setRefresh(value => value + 1)
    },
  }
}
