import { useCallback, useEffect, useRef, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { checkinHandled, isMorning } from '../utils/dailyMood'

// Only a session start, foreground transition or explicit reminder tap arms
// this check. The normal badge poll can refresh data but cannot open a modal.
export function useMoodCheckIn({
  uid, enabled, inbox, blocked, locked, open, tab, setOpen, setTab, myMood, friendMoods,
}) {
  const checkin = useChatStore(state => state.moodCheckin)
  const [pending, setPending] = useState(null)
  const openingOtherTarget = useRef(false)
  const dailyOpen = open && (tab === 'morning' || tab === 'quick')

  useEffect(() => {
    if (!uid) return
    const wake = () => {
      if (document.visibilityState !== 'visible') return
      useChatStore.getState().expireMoods()
      if (openingOtherTarget.current) {
        openingOtherTarget.current = false
        return
      }
      if (isMorning()) {
        const startedAt = Date.now()
        setPending(prev => prev?.tapped ? prev : { startedAt })
      }
    }
    wake()
    document.addEventListener('visibilitychange', wake)
    return () => document.removeEventListener('visibilitychange', wake)
  }, [uid])

  useEffect(() => {
    const next = [myMood, ...friendMoods].reduce((earliest, mood) => {
      const at = Date.parse(mood?.expires_at)
      return at < earliest ? at : earliest
    }, Infinity)
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => useChatStore.getState().expireMoods(), Math.max(0, next - Date.now()))
    return () => clearTimeout(timer)
  }, [myMood, friendMoods])

  const onReminder = useCallback(() => {
    setPending({ startedAt: Date.now(), tapped: true })
    useChatStore.getState().fetchMoodState()
  }, [])

  // Keep notification listeners stable when opening or closing either picker.
  const dailyOpenRef = useRef(dailyOpen)
  dailyOpenRef.current = dailyOpen
  const cancelCheckin = useCallback(() => {
    setPending(null)
    openingOtherTarget.current = document.visibilityState === 'hidden'
    if (dailyOpenRef.current) setOpen(false)
  }, [setOpen])

  useEffect(() => {
    if (dailyOpen && (!enabled || blocked || (tab === 'morning' && !inbox))) {
      setOpen(false)
    }
    if (!pending) return
    if (!uid || !enabled || blocked || open || (!inbox && !pending.tapped)) {
      setPending(null)
      return
    }
    if (locked) return
    if (document.querySelector('[aria-labelledby="recovery-pin-title"]')) {
      setPending(null)
      return
    }
    const fresh = checkin?.uid === uid && checkin.startedAt >= pending.startedAt
    if (!fresh) {
      const timer = setTimeout(() => {
        setPending(null)
        if (pending.tapped) {
          setTab('quick')
          setOpen(true)
        }
      }, 8000)
      return () => clearTimeout(timer)
    }
    setPending(null)
    const morning = inbox && isMorning() && !checkinHandled(uid, checkin, myMood)
    if (morning || pending.tapped) {
      setTab(morning ? 'morning' : 'quick')
      setOpen(true)
    }
  }, [pending, uid, enabled, blocked, open, locked, inbox, checkin, myMood, dailyOpen, tab, setTab, setOpen])

  const dismiss = useCallback(() => {
    const store = useChatStore.getState()
    if (tab === 'morning' && !store.moodSaving && !store.myMood) store.skipMoodCheckin()
    setOpen(false)
  }, [setOpen, tab])

  return { dailyOpen, onReminder, cancelCheckin, dismiss }
}
