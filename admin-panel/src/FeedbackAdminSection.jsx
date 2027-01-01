import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Bug,
  CheckCircle2,
  Clock,
  Inbox,
  Loader2,
  MessageSquareHeart,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Star,
  XCircle,
} from 'lucide-react'
import {
  getAdminSupportTicket,
  getAdminSupportTickets,
  postAdminSupportReply,
  updateAdminSupportTicket,
} from './adminApi'
import {
  FEEDBACK_QUERY_PREFIX,
  MOOD_META,
  computeFeedbackSummary,
  isFeedbackTicket,
  parseFeedbackTicket,
} from './feedbackParser'

const STATUS_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'resolved', label: 'Resolved' },
  { id: 'closed', label: 'Closed' },
]

const STATUS_BADGE = {
  open: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  in_progress: 'border-amber-500/30 bg-amber-500/15 text-amber-300',
  resolved: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  closed: 'border-slate-500/30 bg-slate-500/15 text-slate-300',
}

const MOOD_LIST = Object.values(MOOD_META)

function formatDate(value) {
  if (!value) return ''
  try {
    return new Date(value).toLocaleString(undefined, {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    })
  } catch {
    return ''
  }
}

export default function FeedbackAdminSection({ onNotify }) {
  const [rawTickets, setRawTickets] = useState([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [moodFilter, setMoodFilter] = useState('all')
  const [search, setSearch] = useState('')

  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  // Never carry a pending reply over to a different recipient.
  const [drafts, setDrafts] = useState({})
  const replyText = drafts[selectedId] || ''
  const setReplyText = (text) => setDrafts(prev => ({ ...prev, [selectedId]: text }))
  const [saving, setSaving] = useState(false)
  const detailReqRef = useRef(0)

  const listRequest = useRef(0)
  const refreshList = useRef(null)
  const loadFeedback = useCallback(async () => {
    const requestId = ++listRequest.current
    setLoading(true)
    setError('')
    try {
      const res = await getAdminSupportTickets({
        status: statusFilter,
        q: FEEDBACK_QUERY_PREFIX,
        limit: 100,
      })
      if (requestId !== listRequest.current) return
      if (!res.success) {
        setError(res.error || 'Could not load feedback.')
        return
      }
      const list = Array.isArray(res.data?.tickets) ? res.data.tickets : []
      setRawTickets(list.filter(isFeedbackTicket))
    } catch (err) {
      if (requestId !== listRequest.current) return
      setError(err?.message || 'Could not load feedback.')
    } finally {
      if (requestId === listRequest.current) setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    refreshList.current = loadFeedback
    loadFeedback()
    return () => { listRequest.current += 1; refreshList.current = null }
  }, [loadFeedback])

  const parsedTickets = useMemo(
    () => rawTickets.map(parseFeedbackTicket),
    [rawTickets]
  )

  const summary = useMemo(
    () => computeFeedbackSummary(parsedTickets),
    [parsedTickets]
  )

  const visibleTickets = useMemo(() => {
    const q = search.trim().toLowerCase()
    return parsedTickets.filter((item) => {
      if (moodFilter !== 'all' && item.feedback.mood?.id !== moodFilter) return false
      if (!q) return true
      const haystack = [
        item.ticket_number,
        item.user_name,
        item.user_username,
        item.feedback.topic,
        item.feedback.message,
        item.subject,
      ].filter(Boolean).join(' ').toLowerCase()
      return haystack.includes(q)
    })
  }, [parsedTickets, moodFilter, search])

  const openDetail = useCallback(async (ticketId) => {
    const reqId = ++detailReqRef.current
    setSelectedId(ticketId)
    setDetail((prev) => (prev?.id === ticketId ? prev : null))
    setDetailLoading(true)
    try {
      const res = await getAdminSupportTicket(ticketId)
      if (reqId !== detailReqRef.current) return
      if (!res.success) {
        setDetail(null)
        onNotify?.('error', res.error || 'Failed to load feedback details')
        return
      }
      setDetail(res.data ? parseFeedbackTicket(res.data) : null)
    } catch (err) {
      if (reqId !== detailReqRef.current) return
      setDetail(null)
      onNotify?.('error', err?.message || 'Failed to load feedback details')
    } finally {
      if (reqId === detailReqRef.current) setDetailLoading(false)
    }
  }, [onNotify])

  const handleReply = async (e) => {
    e.preventDefault()
    if (!detail?.id || !replyText.trim() || saving) return
    setSaving(true)
    try {
      const res = await postAdminSupportReply(detail.id, { message: replyText.trim() })
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not send reply')
        return
      }
      setReplyText('')
      onNotify?.('success', 'Reply sent to user')
      await openDetail(detail.id)
      refreshList.current?.()
    } catch (err) {
      onNotify?.('error', err?.message || 'Could not send reply')
    } finally {
      setSaving(false)
    }
  }

  const handleStatusChange = async (nextStatus) => {
    if (!detail?.id || saving) return
    setSaving(true)
    try {
      const res = await updateAdminSupportTicket(detail.id, { status: nextStatus })
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not update status')
        return
      }
      onNotify?.('success', `Marked as ${nextStatus.replace('_', ' ')}`)
      await openDetail(detail.id)
      refreshList.current?.()
    } catch (err) {
      onNotify?.('error', err?.message || 'Could not update status')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400">
              <MessageSquareHeart className="w-4.5 h-4.5" />
            </span>
            <h2 className="text-2xl font-black text-white">User Feedback</h2>
          </div>
          <p className="text-slate-400 text-sm">
            Ratings, suggestions, compliments and bug notes sent from the in-app Buddy feedback sheet.
          </p>
        </div>
        <button
          type="button"
          onClick={loadFeedback}
          disabled={loading}
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white cursor-pointer disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {/* Summary KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-4">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1.5">
            <Inbox className="w-3.5 h-3.5 text-amber-400" />
            <span>Total</span>
          </div>
          <div className="text-2xl font-black text-white tabular-nums">{summary.total}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-4">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1.5">
            <Clock className="w-3.5 h-3.5 text-sky-400" />
            <span>Open</span>
          </div>
          <div className="text-2xl font-black text-white tabular-nums">{summary.openCount}</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-4">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1.5">
            <Star className="w-3.5 h-3.5 text-amber-400" />
            <span>Avg rating</span>
          </div>
          <div className="text-2xl font-black text-white tabular-nums">
            {summary.avgRating ? `${summary.avgRating} / 5` : '—'}
          </div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-[#0f1114] p-4">
          <div className="flex items-center gap-2 text-slate-400 text-xs font-semibold mb-1.5">
            <Bug className="w-3.5 h-3.5 text-orange-400" />
            <span>Bug notes</span>
          </div>
          <div className="text-2xl font-black text-white tabular-nums">{summary.bugCount}</div>
        </div>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          {STATUS_FILTERS.map((f) => (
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

        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            onClick={() => setMoodFilter('all')}
            className={`px-2.5 py-1.5 rounded-full text-xs font-bold border transition cursor-pointer ${
              moodFilter === 'all'
                ? 'border-white/25 bg-white/10 text-white'
                : 'border-white/10 bg-transparent text-slate-400 hover:text-white'
            }`}
          >
            All moods
          </button>
          {MOOD_LIST.map((m) => (
            <button
              key={m.id}
              type="button"
              title={m.label}
              aria-label={`Filter mood ${m.label}`}
              onClick={() => setMoodFilter(m.id)}
              className={`w-8 h-8 rounded-full border text-sm flex items-center justify-center transition cursor-pointer ${
                moodFilter === m.id
                  ? 'border-amber-400/60 bg-amber-400/20 scale-105'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.08]'
              }`}
            >
              {m.emoji}
            </button>
          ))}
        </div>

        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search user, topic, message…"
            className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
          />
        </div>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-300">
          {error}
        </div>
      )}

      {/* Master-Detail Feedback Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#0f1114] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-slate-300">
              Inbox ({visibleTickets.length})
            </span>
          </div>
          <div className="max-h-[580px] overflow-y-auto divide-y divide-white/[0.06]">
            {loading && rawTickets.length === 0 ? (
              <div className="p-8 flex items-center justify-center text-slate-400 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading feedback…
              </div>
            ) : visibleTickets.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <MessageSquareHeart className="w-7 h-7 mx-auto text-slate-600" />
                <p className="text-sm font-bold text-slate-300">No feedback found</p>
                <p className="text-xs text-slate-500">
                  User feedback submitted via Send Feedback will appear here automatically.
                </p>
              </div>
            ) : (
              visibleTickets.map((item) => {
                const mood = item.feedback.mood
                const selected = selectedId === item.id
                return (
                  <button
                    key={item.id}
                    type="button"
                    disabled={saving}
                    onClick={() => openDetail(item.id)}
                    className={`w-full p-3.5 text-left transition cursor-pointer hover:bg-white/[0.04] ${
                      selected ? 'bg-amber-400/[0.08] border-l-2 border-amber-400' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="text-lg leading-none shrink-0">{mood?.emoji || '💬'}</span>
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">
                            {item.user_name || item.user_username || 'User'}
                          </p>
                          {item.user_username && (
                            <p className="text-[10.5px] text-slate-500 truncate">@{item.user_username}</p>
                          )}
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full border text-[9.5px] font-bold uppercase shrink-0 ${
                        STATUS_BADGE[item.status] || STATUS_BADGE.open
                      }`}>
                        {String(item.status || 'open').replace('_', ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-slate-300 line-clamp-2 leading-relaxed mt-1">
                      {item.feedback.message}
                    </p>
                    <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span className="font-semibold text-amber-300/80">{item.feedback.topic}</span>
                      <span>{formatDate(item.created_at)}</span>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-3 rounded-2xl border border-white/10 bg-[#0f1114] p-5 flex flex-col min-h-[380px]">
          {detailLoading ? (
            <div className="flex-1 flex items-center justify-center text-slate-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading note…
            </div>
          ) : !detail ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 text-slate-500">
              <MessageSquareHeart className="w-8 h-8 opacity-40" />
              <p className="text-sm font-bold text-slate-300">Select a feedback note</p>
              <p className="text-xs max-w-xs">
                Read the full rating &amp; message, reply directly to the user, or mark it resolved.
              </p>
            </div>
          ) : (
            <div className="flex flex-col flex-1 gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
                <div className="space-y-1.5 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    {detail.feedback.mood && (
                      <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${detail.feedback.mood.badgeCls}`}>
                        <span>{detail.feedback.mood.emoji}</span>
                        <span>{detail.feedback.mood.label} · {detail.feedback.mood.rating}/5</span>
                      </span>
                    )}
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[11px] font-bold text-amber-300">
                      {detail.feedback.topic}
                    </span>
                    {detail.feedback.platform && (
                      <span className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10.5px] font-medium text-slate-400">
                        {detail.feedback.platform}
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-400">
                    From <strong className="text-white">{detail.user_name || detail.user_username || 'User'}</strong>
                    {detail.user_username ? ` (@${detail.user_username})` : ''} ·{' '}
                    <span className="font-mono text-slate-500">{detail.ticket_number}</span>
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {detail.status === 'closed' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusChange('open')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-[11px] font-bold text-sky-300 hover:bg-sky-500/20 cursor-pointer disabled:opacity-50"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Reopen
                    </button>
                  )}
                  {detail.status !== 'in_progress' && detail.status !== 'closed' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusChange('in_progress')}
                      className="px-2.5 py-1.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-[11px] font-bold text-amber-300 hover:bg-amber-500/20 cursor-pointer disabled:opacity-50"
                    >
                      In progress
                    </button>
                  )}
                  {detail.status !== 'resolved' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusChange('resolved')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-[11px] font-bold text-emerald-300 hover:bg-emerald-500/20 cursor-pointer disabled:opacity-50"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" /> Resolve
                    </button>
                  )}
                  {detail.status !== 'closed' && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => handleStatusChange('closed')}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold text-slate-300 hover:bg-white/10 cursor-pointer disabled:opacity-50"
                    >
                      <XCircle className="w-3.5 h-3.5" /> Close
                    </button>
                  )}
                </div>
              </div>

              <div className="rounded-2xl border border-white/[0.08] bg-[#0a0c0f] p-4">
                <p className="text-sm text-slate-100 whitespace-pre-wrap break-words leading-relaxed">
                  {detail.feedback.message}
                </p>
                <p className="text-[10.5px] text-slate-500 mt-2">{formatDate(detail.created_at)}</p>
              </div>

              {/* Conversation Thread */}
              {Array.isArray(detail.messages) && detail.messages.length > 1 && (
                <div className="space-y-2 max-h-[200px] overflow-y-auto pr-1">
                  {detail.messages.slice(1).map((m) => {
                    if (m.sender_type === 'system') {
                      return (
                        <p key={m.id} className="text-center text-[10.5px] text-slate-500">
                          {m.message}
                        </p>
                      )
                    }
                    const isTeam = m.sender_type === 'support' || m.sender_type === 'admin'
                    return (
                      <div
                        key={m.id}
                        className={`rounded-xl border px-3 py-2 text-xs ${
                          isTeam
                            ? 'border-amber-400/25 bg-amber-400/10 text-amber-100 ml-6'
                            : 'border-white/10 bg-white/[0.04] text-slate-200 mr-6'
                        }`}
                      >
                        <p className="whitespace-pre-wrap break-words leading-relaxed">{m.message}</p>
                        <p className="text-[10px] opacity-60 mt-1">
                          {isTeam ? 'Team' : (m.sender_name || 'User')} · {formatDate(m.created_at)}
                        </p>
                      </div>
                    )
                  })}
                </div>
              )}

              {/* Direct Reply Form */}
              {detail.status === 'closed' ? (
                <div className="mt-auto flex items-center justify-between gap-3 pt-2 border-t border-white/10 text-xs text-slate-400">
                  <span>This feedback note is closed. Reopen it to send a reply.</span>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleStatusChange('open')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-1.5 text-[11px] font-bold text-sky-300 hover:bg-sky-500/20 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3 h-3" /> Reopen
                  </button>
                </div>
              ) : (
                <form onSubmit={handleReply} className="mt-auto flex items-end gap-2 pt-2 border-t border-white/10">
                  <textarea
                    rows={2}
                    maxLength={4000}
                    disabled={saving} value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder="Write a thank-you or reply (notifies user in-app)…"
                    className="min-w-0 flex-1 resize-none rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={saving || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-black text-[#171204] hover:bg-amber-300 transition cursor-pointer disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                    <span>Send</span>
                  </button>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
