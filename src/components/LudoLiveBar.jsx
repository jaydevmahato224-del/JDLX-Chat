import { memo, useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { fetchRoomLudo } from '../games/ludo/ludoApi'
import { sameId } from '../utils/ids'

/**
 * Slim in-chat live bar displayed only while a Ludo match exists in the room.
 * Mirrors `DirectPollBar` so the chat UI stays minimal & uncluttered.
 */
const LudoLiveBar = memo(function LudoLiveBar({ roomId, myUserId, onOpen, light = false }) {
  const [match, setMatch] = useState(null)

  useEffect(() => {
    if (!roomId) {
      setMatch(null)
      return undefined
    }
    let alive = true
    let latest = 0
    const load = () => {
      const request = ++latest
      fetchRoomLudo(roomId)
        .then((data) => {
          if (alive && request === latest) setMatch(data?.match || null)
        })
        .catch((err) => {
          if (alive && request === latest && [403, 404].includes(err.status)) setMatch(null)
          /* backend may not be deployed yet — stay silent in the slim bar */
        })
    }
    load()
    const refresh = () => { if (!document.hidden) load() }
    window.addEventListener('online', refresh)
    document.addEventListener('visibilitychange', refresh)

    const onUpdate = (ev) => {
      if (sameId(ev?.detail?.roomId, roomId)) load()
    }
    window.addEventListener('jdlx:ludo-updated', onUpdate)
    window.addEventListener('jdlx:ludo-local-change', onUpdate)
    return () => {
      alive = false
      window.removeEventListener('online', refresh)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('jdlx:ludo-updated', onUpdate)
      window.removeEventListener('jdlx:ludo-local-change', onUpdate)
    }
  }, [roomId])

  if (!match || !match.state) return null

  const st = match.state
  const phase = st.phase
  const active = st.players?.[st.currentTurnIndex]
  const isMyTurn = (phase === 'playing' || phase === 'await_move') &&
    !active?.isBot &&
    sameId(active?.userId, myUserId)
  const isJoined = (st.players || []).some((p) => !p.isBot && sameId(p.userId, myUserId))

  let headline = 'Ludo match live'
  let badge = 'Open'
  if (phase === 'lobby') {
    const cap = Number(st.maxPlayers || 6)
    headline = cap <= 2
      ? `Ludo 1 vs 1 invite (${st.players.length}/${cap})`
      : `Ludo lobby (${st.players.length}/${cap})`
    badge = isJoined ? (sameId(match.creator_id, myUserId) ? 'Open' : 'Waiting') : (st.players.length < cap ? 'Join' : 'Full')
  } else if (phase === 'finished') {
    const winner = (st.players || []).find((p) => p.finishedRank === 1)
    headline = winner ? `${winner.name} won Ludo!` : 'Ludo match complete'
    badge = 'Results'
  } else if (isMyTurn) {
    headline = phase === 'await_move' ? 'Ludo · Pick a token!' : 'Ludo · Your turn!'
    badge = 'Resume'
  } else {
    headline = `Ludo · ${active?.name || 'Player'}'s turn`
    badge = isJoined ? 'Resume' : 'Watch'
  }

  return (
    <div className={'flex min-h-10 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs ' +
      (light ? 'border-slate-200/80 bg-white text-slate-800' : 'border-white/[0.06] bg-[#111419] text-zinc-100')}>
      <button
        type="button"
        onClick={onOpen}
        className={'flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ' +
          (light ? 'bg-[#f4f6f8] hover:bg-[#eaedf2]' : 'bg-white/[0.05] hover:bg-white/[0.09]')}
      >
        <span className="shrink-0 text-sm leading-none" aria-hidden="true">🎲</span>
        <span className="min-w-0 flex-1 truncate font-semibold">{headline}</span>
        <span className={'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold ' +
          (isMyTurn || (phase === 'lobby' && !isJoined)
            ? 'bg-amber-400 text-[#171204]'
            : (light ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.08] text-zinc-300'))}>
          {badge}
        </span>
        <ChevronRight size={13} className="shrink-0 opacity-60" />
      </button>
    </div>
  )
})

export default LudoLiveBar
