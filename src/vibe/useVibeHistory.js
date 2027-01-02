import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { fetchVibeTracks } from './vibeApi'
import { historyTrackIds, readVibeHistory, subscribeVibeHistory } from './vibeHistory'

export function useVibeHistory(uid, section, enabled, youtubeEnabled, catalogueTracks = []) {
  const [history, setHistory] = useState(() => readVibeHistory(uid))
  const [result, setResult] = useState(null)
  const [refreshTick, setRefreshTick] = useState(0)
  const refreshCtrlRef = useRef(null)
  const latestFetchSeqRef = useRef(0)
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
    return () => { refreshCtrlRef.current?.abort() }
  }, [uid, youtubeEnabled, section, enabled])

  useEffect(() => {
    if (!key || !enabled) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    const seq = ++latestFetchSeqRef.current
    fetchVibeTracks({
      ids: key.split(','), limit: 50, signal: ctrl.signal,
      providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
    }).then(({ tracks }) => {
      if (!ctrl.signal.aborted && seq === latestFetchSeqRef.current) {
        setResult({ key, uid, youtubeEnabled, tracks: new Map(tracks.map(t => [t.id, t])) })
      }
    }).catch(err => {
      if (ctrl.signal.aborted || seq !== latestFetchSeqRef.current) return
      // A failed lookup for one new play should not erase previously
      // resolved listening signals or turn Home into a generic feed.
      setResult(previous => ({
        key, uid, youtubeEnabled, error: err.message || 'Could not load music.',
        tracks: previous?.uid === uid && previous?.youtubeEnabled === youtubeEnabled ? previous.tracks : undefined,
      }))
    })
    return () => ctrl.abort()
  }, [key, uid, enabled, youtubeEnabled, refreshTick])

  const refresh = useCallback(async (knownTracks = catalogueTracks) => {
    if (!enabled) return { ok: false, aborted: true }
    const freshHistory = readVibeHistory(uid)
    setHistory(freshHistory)
    const freshIds = section === 'explore' ? [] : historyTrackIds(freshHistory.plays, section)
    const known = new Set((knownTracks || []).map(track => track.id))
    const freshKey = freshIds.filter(id => !known.has(id)).sort().join(',')
    if (!freshKey) {
      latestFetchSeqRef.current += 1
      refreshCtrlRef.current?.abort()
      setResult(null)
      return { ok: true }
    }

    refreshCtrlRef.current?.abort()
    const ctrl = new AbortController()
    refreshCtrlRef.current = ctrl
    const seq = ++latestFetchSeqRef.current
    try {
      const { tracks } = await fetchVibeTracks({
        ids: freshKey.split(','),
        limit: 50,
        signal: ctrl.signal,
        providers: youtubeEnabled ? ['b2', 'youtube'] : undefined,
      })
      if (ctrl.signal.aborted || seq !== latestFetchSeqRef.current) return { ok: false, aborted: true }
      setResult({ key: freshKey, uid, youtubeEnabled, tracks: new Map(tracks.map(t => [t.id, t])) })
      return { ok: true }
    } catch (err) {
      if (ctrl.signal.aborted || seq !== latestFetchSeqRef.current) return { ok: false, aborted: true }
      const message = err?.message || 'Could not load music.'
      setResult(previous => ({
        key: freshKey,
        uid,
        youtubeEnabled,
        error: message,
        tracks: previous?.uid === uid && previous?.youtubeEnabled === youtubeEnabled ? previous.tracks : undefined,
      }))
      return { ok: false, error: message }
    } finally {
      if (refreshCtrlRef.current === ctrl) refreshCtrlRef.current = null
    }
  }, [enabled, uid, section, youtubeEnabled, catalogueTracks])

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
    refresh,
    retry: () => {
      setResult(previous => previous && { ...previous, key: null, error: null })
      setRefreshTick(value => value + 1)
    },
  }
}
