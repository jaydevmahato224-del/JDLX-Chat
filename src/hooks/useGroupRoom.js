import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { sameId } from '../utils/ids'

export function useGroupRoom(roomId, userId, infoOpen, fetchDetails) {
  const scope = roomId && userId ? userId + '/' + roomId : null
  const [snapshot, setSnapshot] = useState(null)
  const [working, setWorking] = useState(null)
  const actionLock = useRef(null)
  const sequence = useRef(0)
  const current = scope && snapshot?.scope === scope ? snapshot : null
  const isCurrent = useCallback(() => {
    const store = useChatStore.getState()
    return sameId(store.activeRoomId, roomId) && sameId(store.chatUser?.id, userId)
  }, [roomId, userId])

  const refresh = useCallback(async () => {
    if (!scope || !isCurrent()) return
    const request = ++sequence.current
    const result = await fetchDetails(roomId)
    if (sequence.current !== request || !isCurrent()) return
    if (result?.success && sameId(result.group?.id, roomId)) {
      const group = result.group
      setSnapshot({ scope, group })
      useChatStore.getState().applyGroupCount(roomId, group.member_count, group)
    } else {
      setSnapshot(old => ({
        scope, error: result?.error || 'Could not load group',
        group: old?.scope === scope && ![403, 404].includes(result?.status) ? old.group : null,
      }))
    }
  }, [scope, roomId, isCurrent, fetchDetails])

  useEffect(() => {
    setSnapshot(null)
    if (!scope) return
    refresh()
    let timer
    const sync = () => {
      if (!document.hidden) refresh()
    }
    // Broadcasts are hints. Coalesce bursts and use the authenticated endpoint.
    const onUpdate = event => {
      if (!sameId(event.detail?.roomId, roomId)) return
      clearTimeout(timer)
      timer = setTimeout(sync, 350)
    }
    const onClear = event => {
      if (!sameId(event.detail?.roomId, roomId) || !sameId(event.detail?.uid, userId)) return
      setSnapshot(old => old?.group && old.scope === scope
        ? { ...old, group: { ...old.group, events: [], pin: null } } : old)
      refresh()
    }
    const fallback = setInterval(sync, 60_000)
    window.addEventListener('jdlx:chat-room-cleared', onClear)
    window.addEventListener('jdlx:group-update', onUpdate)
    window.addEventListener('online', sync)
    document.addEventListener('visibilitychange', sync)
    return () => {
      ++sequence.current
      clearTimeout(timer)
      clearInterval(fallback)
      window.removeEventListener('jdlx:chat-room-cleared', onClear)
      window.removeEventListener('jdlx:group-update', onUpdate)
      window.removeEventListener('online', sync)
      document.removeEventListener('visibilitychange', sync)
    }
  }, [roomId, userId, scope, refresh])

  useEffect(() => {
    if (infoOpen && scope) refresh()
  }, [infoOpen, scope, refresh])

  const act = useCallback(async payload => {
    if (!scope || !isCurrent() || actionLock.current === scope) return false
    actionLock.current = scope
    setWorking(scope)
    try {
      const response = await apiFetch('/chat/groups/' + roomId + '/tools', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + useChatStore.getState().chatToken },
        body: JSON.stringify(payload),
      })
      const result = await response.json().catch(() => null)
      if (!isCurrent()) return false
      if (!response.ok || !result?.success) {
        toast.error(result?.message || result?.error || 'Group update failed')
        if ([403, 404, 409].includes(response.status)) await refresh()
        return false
      }
      await refresh()
      return true
    } catch {
      if (isCurrent()) toast.error('Could not confirm this change. Check your connection and retry.')
      return false
    } finally {
      if (actionLock.current === scope) {
        actionLock.current = null
        setWorking(null)
      }
    }
  }, [scope, roomId, refresh, isCurrent])

  return {
    groupDetails: current?.group, groupDetailsLoading: Boolean(scope && !current),
    groupError: current?.error, refreshGroupDetails: refresh, groupAction: act,
    toolBusy: Boolean(scope && working === scope),
  }
}
