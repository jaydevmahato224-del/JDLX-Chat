import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { sameId } from '../utils/ids'

const emptySearch = { status: 'idle', results: [] }

// Only show the invite actions after a successful search. Keep the query
// while switching tabs, but cancel any pending lookup as soon as Find hides.
export function useFriendSearch(active, searchUsers, friends, incoming, outgoing) {
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState(emptySearch)
  const request = useRef(null)
  const timer = useRef(null)
  const previousRoster = useRef(null)
  const trimmed = query.trim()
  const canSearch = Boolean(trimmed.replace(/^@+/, '').trim())

  const run = useCallback(async () => {
    if (!active || !canSearch) return
    clearTimeout(timer.current)
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setSearch({ status: 'loading', results: [] })
    const results = await searchUsers(trimmed, controller.signal).catch(() => null)
    if (controller.signal.aborted) return
    request.current = null
    setSearch(Array.isArray(results) ? { status: 'done', results } : { status: 'error', results: [] })
  }, [active, canSearch, searchUsers, trimmed])

  useLayoutEffect(() => {
    const live = active && canSearch && trimmed.length >= 2
    setSearch(live ? { status: 'loading', results: [] } : emptySearch)
    if (live) timer.current = setTimeout(run, 280)
    return () => {
      clearTimeout(timer.current)
      request.current?.abort()
      request.current = null
    }
  }, [active, canSearch, run, trimmed])

  // Follow actual relationship changes while the results stay open. Do not
  // replace fresh discovery data with an unchanged (possibly cached) roster.
  useEffect(() => {
    const previous = previousRoster.current
    if (!active || !canSearch) {
      previousRoster.current = null
      return
    }
    const roster = new Map()
    for (const row of outgoing) roster.set(String(row.user_id), { status: 'pending_sent', id: row.request_id })
    for (const row of incoming) roster.set(String(row.user_id), { status: 'pending_received', id: row.request_id })
    for (const row of friends) roster.set(String(row.friend_id), { status: 'friends', id: row.request_id })
    previousRoster.current = roster
    if (!previous) return
    setSearch(prev => {
      if (!prev.results.length) return prev
      let changed = false
      const results = prev.results.map(user => {
        const before = previous.get(String(user.id))
        const after = roster.get(String(user.id))
        if (before?.status === after?.status && before?.id === after?.id) return user
        if (!after && before?.status !== user.friend_status) return user
        changed = true
        return { ...user, friend_status: after?.status || 'none', friend_request_id: after?.id ?? null }
      })
      return changed ? { ...prev, results } : prev
    })
  }, [active, canSearch, friends, incoming, outgoing])

  const updateStatus = (userId, status) => {
    setSearch(prev => ({
      ...prev,
      results: prev.results.map(user => sameId(user.id, userId)
        ? { ...user, friend_status: status, friend_request_id: null } : user),
    }))
  }

  return { query, setQuery, ...search, canSearch, run, updateStatus }
}
