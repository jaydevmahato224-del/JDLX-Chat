import { useCallback, useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  Dices,
  Hexagon,
  Loader2,
  Play,
  Power,
  RefreshCw,
  Trash2,
  Users,
} from 'lucide-react'
import {
  forceCloseAdminLudoMatch,
  getAdminFeatureFlags,
  getAdminLudoMatches,
  postAdminFeatureFlag,
} from './adminApi'

const FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'playing', label: 'Playing' },
  { id: 'lobby', label: 'Lobby' },
  { id: 'finished', label: 'Finished' },
]

const COLOR_DOT = {
  red: 'bg-rose-500',
  green: 'bg-emerald-500',
  yellow: 'bg-amber-400',
  blue: 'bg-sky-500',
  purple: 'bg-violet-500',
  orange: 'bg-orange-500',
}

const PHASE_BADGE = {
  playing: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  await_move: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  lobby: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  finished: 'border-slate-500/30 bg-slate-500/15 text-slate-300',
}

function formatUpdated(ts) {
  if (!ts) return ''
  try {
    const ms = Number(ts) > 1e12 ? Number(ts) : Number(ts) * 1000
    return new Date(ms).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export default function GamesAdminSection({ onNotify, onCountsChange, canToggleFlag = false }) {
  const [matches, setMatches] = useState([])
  const [counts, setCounts] = useState({ total: 0, playing: 0, lobby: 0, finished: 0, hex6: 0 })
  const [statusFilter, setStatusFilter] = useState('all')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [ludoEnabled, setLudoEnabled] = useState(null)
  const [flagLoading, setFlagLoading] = useState(false)
  const [closingRoomId, setClosingRoomId] = useState(null)
  const [confirmMatchId, setConfirmMatchId] = useState(null)
  const onCountsChangeRef = useRef(onCountsChange)
  useEffect(() => {
    onCountsChangeRef.current = onCountsChange
  }, [onCountsChange])

  const listRequest = useRef(0)
  const refreshList = useRef(null)
  const loadMatches = useCallback(async () => {
    const requestId = ++listRequest.current
    setLoading(true)
    setError('')
    try {
      const res = await getAdminLudoMatches({ status: statusFilter })
      if (requestId !== listRequest.current) return
      if (!res.success) {
        setError(res.error || 'Could not load active games.')
        return
      }
      const nextMatches = Array.isArray(res.data?.matches) ? res.data.matches : []
      const nextCounts = res.data?.counts || { total: 0, playing: 0, lobby: 0, finished: 0, hex6: 0 }
      setMatches(nextMatches)
      setCounts(nextCounts)
      onCountsChangeRef.current?.(nextCounts)
    } catch (err) {
      if (requestId !== listRequest.current) return
      setError(err?.message || 'Could not load active games.')
    } finally {
      if (requestId === listRequest.current) setLoading(false)
    }
  }, [statusFilter])

  const loadFlag = useCallback(async () => {
    setFlagLoading(true)
    try {
      const res = await getAdminFeatureFlags()
      const flags = res.data?.flags ?? res.data
      setLudoEnabled(res.success && typeof flags?.chat_ludo === 'boolean' ? flags.chat_ludo : null)
    } catch {
      setLudoEnabled(null)
    } finally {
      setFlagLoading(false)
    }
  }, [])

  useEffect(() => {
    refreshList.current = loadMatches
    loadMatches()
    return () => { listRequest.current += 1; refreshList.current = null }
  }, [loadMatches])

  useEffect(() => { loadFlag() }, [loadFlag])

  const handleToggleLudo = async () => {
    if (!canToggleFlag || flagLoading || ludoEnabled == null) return
    setFlagLoading(true)
    try {
      const next = !ludoEnabled
      const res = await postAdminFeatureFlag({ flagKey: 'chat_ludo', enabled: next })
      if (!res.success || res.data?.enabled !== next) {
        onNotify?.('error', res.error || 'Could not update Chat Ludo toggle')
        return
      }
      setLudoEnabled(next)
      onNotify?.('success', next ? 'In-chat Ludo enabled for new matches' : 'In-chat Ludo paused for new matches')
    } catch {
      setLudoEnabled(null)
      onNotify?.('error', 'Could not confirm the game setting. Please refresh.')
    } finally {
      setFlagLoading(false)
    }
  }

  const handleForceClose = async (roomId, matchId) => {
    if (closingRoomId !== null) return
    setClosingRoomId(roomId)
    try {
      const res = await forceCloseAdminLudoMatch(roomId, matchId)
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not force-close match')
        return
      }
      setConfirmMatchId(null)
      onNotify?.('success', `Closed Ludo match in room #${roomId}`)
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm match closure. Please refresh.')
    } finally {
      setClosingRoomId(null)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400">
              <Dices className="w-4 h-4" />
            </span>
            <h2 className="text-2xl font-black text-white">In-Chat Games (Ludo)</h2>
          </div>
          <p className="text-slate-400 text-sm">
            Monitor live 1 vs 1 DM and up to 6-player hexagonal group Ludo matches, or pause new games.
          </p>
        </div>
        <button
          type="button"
          onClick={() => { loadMatches(); loadFlag() }}
          disabled={loading || flagLoading}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Live Feature Switch */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className={`w-9 h-9 rounded-xl flex items-center justify-center border ${
            ludoEnabled
              ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
              : 'border-rose-500/30 bg-rose-500/15 text-rose-300'
          }`}>
            <Power className="w-4 h-4" />
          </span>
          <div>
            <p className="text-sm font-bold text-white">
              Chat Ludo Match Creation: <span className={ludoEnabled ? 'text-emerald-400' : 'text-rose-400'}>{ludoEnabled == null ? 'Unknown' : ludoEnabled ? 'Enabled' : 'Paused'}</span>
            </p>
            <p className="text-xs text-slate-400">
              {canToggleFlag
                ? 'Controlled by the real chat_ludo server flag. Pausing blocks new lobbies while active games finish cleanly.'
                : 'Read-only for your role. Managers and admins can pause new match creation.'}
            </p>
          </div>
        </div>
        {canToggleFlag && (
          <button
            type="button"
            disabled={flagLoading || ludoEnabled == null}
            onClick={handleToggleLudo}
            className={`px-4 py-2 rounded-xl text-xs font-black transition cursor-pointer disabled:opacity-50 ${
              ludoEnabled
                ? 'border border-rose-500/40 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                : 'bg-emerald-500 hover:bg-emerald-400 text-black'
            }`}
          >
            {flagLoading ? 'Checking…' : ludoEnabled == null ? 'Refresh status' : (ludoEnabled ? 'Pause New Games' : 'Enable Games')}
          </button>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Active Playing', value: counts.playing, icon: Play, color: 'text-emerald-400' },
          { label: 'Lobby', value: counts.lobby, icon: Clock, color: 'text-sky-400' },
          { label: 'Finished', value: counts.finished, icon: CheckCircle2, color: 'text-slate-300' },
          { label: '6P Hex Boards', value: counts.hex6, icon: Hexagon, color: 'text-amber-400' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-2xl border border-white/10 bg-[#0f1114] p-4">
            <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1.5">
              <kpi.icon className={`w-3.5 h-3.5 ${kpi.color}`} />
              <span>{kpi.label}</span>
            </div>
            <div className="text-2xl font-black text-white tabular-nums">{kpi.value ?? 0}</div>
          </div>
        ))}
      </div>

      {/* Filter Pills */}
      <div className="flex flex-wrap items-center gap-1.5">
        {FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setStatusFilter(f.id)}
            className={`px-3 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              statusFilter === f.id
                ? 'border-amber-400/50 bg-amber-400/15 text-amber-300'
                : 'border-white/10 bg-white/[0.03] text-slate-400 hover:text-white'
            }`}
          >
            {f.label}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-300">
          {error}
        </div>
      )}

      {/* Match Cards */}
      {loading && matches.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-10 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-4 h-4 animate-spin" /> Loading matches…
        </div>
      ) : matches.length === 0 ? (
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-10 text-center space-y-2">
          <Dices className="w-8 h-8 mx-auto text-slate-600" />
          <p className="text-sm font-bold text-slate-300">No Ludo matches found</p>
          <p className="text-xs text-slate-500">
            Active 1 vs 1 DM and group Ludo games will appear here in real time when refreshed.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {matches.map((m) => {
            const isGroup = m.room_type === 'group'
            const isHex = m.board_mode === 'hex6'
            return (
              <div key={m.match_id || m.room_id} className="rounded-2xl border border-white/10 bg-[#0f1114] p-4 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-black text-white truncate">
                      {isGroup ? (m.room_title || `Group Room #${m.room_id}`) : `1 vs 1 DM · Room #${m.room_id}`}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono">
                      v{m.version} · Updated {formatUpdated(m.updated_at)}
                    </p>
                  </div>
                  <span className={`px-2 py-0.5 rounded-full border text-[10px] font-bold uppercase shrink-0 ${
                    PHASE_BADGE[m.status] || PHASE_BADGE.lobby
                  }`}>
                    {String(m.status || 'lobby').replace('_', ' ')}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-[10.5px]">
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-slate-300 font-semibold">
                    <Users className="w-3 h-3 text-slate-400" />
                    {m.player_count}/{m.max_players} players
                  </span>
                  <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border font-bold ${
                    isHex
                      ? 'border-amber-500/30 bg-amber-500/15 text-amber-300'
                      : 'border-white/10 bg-white/[0.04] text-slate-300'
                  }`}>
                    {isHex && <Hexagon className="w-3 h-3" />}
                    {isHex ? 'Hex 6P' : 'Classic 4P'}
                  </span>
                  <span className="px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-slate-400 font-semibold">
                    {isGroup ? 'Group' : '1 vs 1 DM'}
                  </span>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(m.players || []).map((p, idx) => (
                    <span
                      key={`${p.name}-${idx}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl border border-white/[0.08] bg-[#0a0c0f] text-xs text-slate-200"
                    >
                      <span className={`w-2 h-2 rounded-full ${COLOR_DOT[p.color] || 'bg-slate-400'}`} />
                      <span className="truncate max-w-[120px]">{p.name}</span>
                      {p.isBot && (
                        <span className="text-[9.5px] font-bold uppercase px-1.5 py-0.5 rounded bg-white/10 text-slate-300">
                          Bot
                        </span>
                      )}
                      {p.finishedRank ? (
                        <span className="text-[10px] font-bold text-amber-300">#{p.finishedRank}</span>
                      ) : null}
                    </span>
                  ))}
                </div>

                <div className="pt-2 border-t border-white/[0.06] flex items-center justify-end gap-2">
                  {confirmMatchId === m.match_id ? (
                    <>
                      <button
                        type="button"
                        disabled={closingRoomId === m.room_id}
                        onClick={() => handleForceClose(m.room_id, m.match_id)}
                        className="px-3 py-1.5 rounded-lg bg-rose-500 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                      >
                        {closingRoomId === m.room_id ? 'Closing…' : 'Confirm Close'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmMatchId(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-white/10 text-xs text-slate-400 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmMatchId(m.match_id)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Force Close
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
