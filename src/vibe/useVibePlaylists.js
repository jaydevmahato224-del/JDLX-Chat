import { useCallback, useEffect, useMemo, useState } from 'react'
import { fetchVibeTracks } from './vibeApi'
import { readVibePlaylists, subscribeVibePlaylists } from './vibePlaylists'

const BATCH_SIZE = 50

function chunkIds(ids) {
  const batches = []
  for (let i = 0; i < ids.length; i += BATCH_SIZE) {
    batches.push(ids.slice(i, i + BATCH_SIZE))
  }
  return batches
}

export function useVibePlaylists(uid, { activePlaylistId = null, enabled = true, youtubeEnabled = false } = {}) {
  const [playlists, setPlaylists] = useState(() => readVibePlaylists(uid))
  const [result, setResult] = useState(null)
  const [refresh, setRefresh] = useState(0)

  useEffect(() => {
    const sync = () => setPlaylists(readVibePlaylists(uid))
    const unsubscribe = subscribeVibePlaylists(uid, sync)
    sync()
    return unsubscribe
  }, [uid])

  // Fetch up to 4 cover previews per playlist for Apple Music collages,
  // plus all tracks of the currently opened playlist.
  const ids = useMemo(() => {
    const unique = new Set()
    const active = activePlaylistId ? playlists.find(item => item.id === activePlaylistId) : null
    if (active) {
      for (const id of active.trackIds) unique.add(id)
    }
    for (const playlist of playlists) {
      for (const id of playlist.trackIds.slice(0, 4)) unique.add(id)
      if (!active && unique.size >= 120) break
    }
    return [...unique].sort()
  }, [playlists, activePlaylistId])

  const key = ids.join(',')

  useEffect(() => {
    if (!key || !enabled) {
      setResult(null)
      return
    }
    const ctrl = new AbortController()
    const providers = youtubeEnabled ? ['b2', 'youtube'] : undefined
    const batches = chunkIds(key.split(','))
    setResult(null)
    Promise.all(batches.map(batch => fetchVibeTracks({
      ids: batch,
      limit: BATCH_SIZE,
      signal: ctrl.signal,
      providers,
    }))).then(responses => {
      if (ctrl.signal.aborted) return
      const tracks = new Map()
      for (const res of responses) {
        for (const track of res?.tracks || []) tracks.set(track.id, track)
      }
      setResult({ key, youtubeEnabled, tracks })
    }).catch(err => {
      if (!ctrl.signal.aborted) {
        setResult({ key, youtubeEnabled, error: err.message || 'Could not load playlist songs.' })
      }
    })
    return () => ctrl.abort()
  }, [key, enabled, youtubeEnabled, refresh])

  const current = result?.key === key && result.youtubeEnabled === youtubeEnabled ? result : null
  const trackMap = useMemo(() => current?.tracks || new Map(), [current])

  const getTracks = useCallback((playlist) => {
    if (!playlist?.trackIds?.length) return []
    return playlist.trackIds.map(id => trackMap.get(id)).filter(Boolean)
  }, [trackMap])

  const getPreviewTracks = useCallback((playlist) => {
    if (!playlist?.trackIds?.length) return []
    return playlist.trackIds.slice(0, 4).map(id => trackMap.get(id)).filter(Boolean)
  }, [trackMap])

  return {
    playlists,
    trackMap,
    loading: Boolean(key && enabled && !current),
    error: current?.error || '',
    retry: () => setRefresh(value => value + 1),
    getTracks,
    getPreviewTracks,
  }
}
