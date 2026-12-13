import { useEffect, useMemo, useRef, useState } from 'react'
import { readHistoryFile } from '../utils/chatHistory.js'

// Keep temporary browser URLs out of the store, starred data and API payloads.
// Reuse them across read ticks and release them when a message leaves the view.
export function useHistoryMedia(messages, uid, room, identity) {
  const urls = useRef(new Map())
  const [loaded, setLoaded] = useState(0)
  const files = useMemo(() => messages.filter((m) => m._fromHistory && m._fileType &&
    m.media_url && !m.deleted && !m._locked && String(m.room_id) === String(room)), [messages, room])

  useEffect(() => {
    const current = urls.current
    return () => {
      for (const entry of current.values()) URL.revokeObjectURL(entry.url)
      current.clear()
    }
  }, [uid, room, identity])

  useEffect(() => {
    const current = urls.current
    const wanted = new Set(files.map((m) => m.archive_version))
    for (const [version, entry] of current) {
      if (!wanted.has(version)) {
        URL.revokeObjectURL(entry.url)
        current.delete(version)
      }
    }
    if (!uid || !identity?.privateKey) return
    let cancelled = false
    const load = async () => {
      for (const m of files.slice().reverse()) {
        if (cancelled) return
        if (current.has(m.archive_version)) continue
        try {
          const blob = await readHistoryFile(uid, m, identity)
          if (cancelled) return
          current.set(m.archive_version, { url: URL.createObjectURL(blob), uid, identity })
          setLoaded((count) => count + 1)
        } catch { /* A missing local file can still load from the original source. */ }
      }
    }
    void load()
    return () => { cancelled = true }
  }, [uid, identity, files])

  return useMemo(() => {
    if (!loaded || !files.length) return messages
    return messages.map((m) => {
      const entry = urls.current.get(m.archive_version)
      return entry && entry.uid === uid && entry.identity === identity && m.media_url && !m.deleted
        ? { ...m, _localMediaUrl: entry.url } : m
    })
  }, [messages, uid, identity, loaded, files])
}
