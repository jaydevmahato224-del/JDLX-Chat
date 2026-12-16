import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'

// Personal changes stay in the current app session. Never send these through
// the group API, message outbox, cloud backup or push notifications.
export function useRoomNotices(userId, roomId, conversation) {
  const [entries, setEntries] = useState([])
  const serial = useRef(0)
  const previous = useRef(null)
  useEffect(() => { setEntries([]) }, [userId])
  const addNotice = useCallback((target, label, local = true) => {
    if (!target || !sameId(userId, useChatStore.getState().chatUser?.id)) return
    const item = { userId, roomId: target, id: 'personal-' + ++serial.current, at: new Date().toISOString(), local, label }
    setEntries(old => [...old.slice(-49), item])
  }, [userId])
  const clearNotices = useCallback(target => {
    setEntries(old => old.filter(entry => !sameId(target, entry.roomId)))
  }, [])
  const chat = conversation?.screenshot_protection
  const profile = conversation?.profile_screenshot_protection
  const live = sameId(roomId, conversation?.id) && !conversation?.is_group && !conversation?._fromCache
  useEffect(() => {
    const last = previous.current
    previous.current = live ? { userId, roomId, chat, profile } : null
    if (!live || !sameId(last?.userId, userId) || !sameId(last?.roomId, roomId)) return
    for (const [field, value, name] of [['chat', chat, 'Chat'], ['profile', profile, 'Profile']]) {
      if (last[field] != null && value != null && Boolean(last[field]) !== Boolean(value)) {
        addNotice(roomId, name + ' screenshot protection turned ' + (value ? 'on' : 'off'), false)
      }
    }
  }, [userId, roomId, live, chat, profile, addNotice])
  const personal = useMemo(() => entries.filter(entry =>
    sameId(entry.userId, userId) && sameId(entry.roomId, roomId)), [entries, userId, roomId])
  return { addNotice, clearNotices, personal }
}
