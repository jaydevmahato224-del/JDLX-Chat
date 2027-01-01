import { useEffect, useState } from 'react'
import { fetchRoomLudo } from '../games/ludo/ludoApi'
import { canResume, recentGame } from '../games/ludo/ludoResume'
import { sameId } from '../utils/ids'

export default function LudoResumeButton({ userId, conversations, lockedRoomIds, onResume, light }) {
  const [saved] = useState(() => recentGame(userId))
  const [available, setAvailable] = useState(false)
  const room = saved && conversations.find(c => sameId(c.id, saved.roomId))
  const roomId = room && !room.blocked_me && !room.blocked_by_me && !lockedRoomIds.has(String(room.id))
    ? room.id : null

  useEffect(() => {
    if (!roomId) return undefined
    let request = 0
    const refresh = async () => {
      if (document.hidden) return
      const id = ++request
      try {
        const { match } = await fetchRoomLudo(roomId)
        if (request === id) setAvailable(match?.match_id === saved.matchId && canResume(userId, match))
      } catch {
        if (request === id) setAvailable(false)
      }
    }
    refresh()
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      request++
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [roomId, saved, userId])

  if (!roomId || !available) return null
  return (
    <button type="button" onClick={() => onResume(room)} className={`mb-1 w-full rounded-xl px-3 py-2 text-sm font-bold ${light ? 'bg-amber-100 text-amber-900' : 'bg-amber-400/10 text-amber-300'}`}>
      <span aria-hidden="true">🎲 </span>Resume Ludo
    </button>
  )
}
