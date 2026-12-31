import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, Link, useSearchParams } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronRight,
  Clock,
  FileText,
  LifeBuoy,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Upload,
  X,
  XCircle,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { resolveMediaUrl } from '../config'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'
import { normalizeUploadFilename, validateChatUploadFile } from '../utils/uploadHelpers'
import { dismissShield, pauseBlurShield } from '../utils/screenProtection'



const CATEGORIES = [
  { id: 'account', label: 'Account & Login' },
  { id: 'security', label: 'Security & Privacy' },
  { id: 'harassment', label: 'Harassment & Abuse' },
  { id: 'messaging', label: 'Messaging Issue' },
  { id: 'calls', label: 'Calls & Media' },
  { id: 'bug', label: 'App Bug' },
  { id: 'other', label: 'Other' },
]

const CATEGORY_LABELS = CATEGORIES.reduce((acc, item) => {
  acc[item.id] = item.label
  return acc
}, {})

const STATUS_META = {
  open: { label: 'Open', className: 'border-sky-500/30 bg-sky-500/10 text-sky-500' },
  in_progress: { label: 'In progress', className: 'border-amber-500/30 bg-amber-500/10 text-amber-500' },
  resolved: { label: 'Resolved', className: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500' },
  closed: { label: 'Closed', className: 'border-slate-500/30 bg-slate-500/10 text-slate-400' },
}

const formatDate = (value) => {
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

function StatusBadge({ status }) {
  const meta = STATUS_META[status] || STATUS_META.open
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${meta.className}`}>
      {meta.label}
    </span>
  )
}

export default function SupportCenter() {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const requestedTicketId = searchParams.get('ticket')
  const guardianRequest = !requestedTicketId && searchParams.get('request') === 'guardian'
  const initialSubject = guardianRequest ? 'Parent or guardian request' : ''

  const {
    officialChatName,
    officialChatLogo,
    supportEmail: storeSupportEmail,
    resolvedChatTheme,
    chatToken,
    chatUser,
  } = useChatStore(useShallow((state) => ({
    officialChatName: state.officialChatName,
    officialChatLogo: state.officialChatLogo,
    supportEmail: state.supportEmail,
    resolvedChatTheme: state.resolvedChatTheme,
    chatToken: state.chatToken,
    chatUser: state.chatUser,
  })))

  const isLight = resolvedChatTheme === 'light'
  const supportEmail = storeSupportEmail || DEFAULT_SUPPORT_EMAIL
  const chatBrandName = officialChatName || 'JDLX Chat'
  const isAuthed = Boolean(chatToken && chatUser?.id)

  const [mode, setMode] = useState(guardianRequest ? 'new' : 'tickets')
  const [tickets, setTickets] = useState([])
  const [ticketsLoading, setTicketsLoading] = useState(false)
  const [activeTicket, setActiveTicket] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [replyText, setReplyText] = useState('')
  const [appealText, setAppealText] = useState('')
  const [showAppeal, setShowAppeal] = useState(false)
  const [busyAction, setBusyAction] = useState('')
  const [error, setError] = useState('')

  const [category, setCategory] = useState(guardianRequest ? 'security' : 'account')
  const [subject, setSubject] = useState(initialSubject)
  const [description, setDescription] = useState('')
  const [urgent, setUrgent] = useState(false)
  const [evidence, setEvidence] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [confirmation, setConfirmation] = useState(null)
  const evidenceInputRef = useRef(null)

  const [publicForm, setPublicForm] = useState({
    name: '',
    email: '',
    phone: '',
    category: guardianRequest ? 'security' : 'harassment',
    subject: initialSubject,
    description: '',
  })
  const [publicSubmitting, setPublicSubmitting] = useState(false)
  const [publicSubmitted, setPublicSubmitted] = useState(null)
  const [publicError, setPublicError] = useState('')
  const [trackForm, setTrackForm] = useState({ ticket_number: '', email: '' })
  const [trackLoading, setTrackLoading] = useState(false)
  const [trackedTicket, setTrackedTicket] = useState(null)
  const [trackError, setTrackError] = useState('')

  const cardClass = isLight
    ? 'border-slate-200/90 bg-white/85 shadow-sm shadow-slate-200/60'
    : 'border-white/[0.08] bg-[#0f1114]/80 shadow-2xl backdrop-blur-sm'
  const inputClass = isLight
    ? 'w-full rounded-xl border border-slate-200 bg-white px-3 py-2.5 text-[12.5px] text-slate-900 placeholder-slate-400 focus:border-amber-400 focus:outline-none'
    : 'w-full rounded-xl border border-white/10 bg-[#14171b] px-3 py-2.5 text-[12.5px] text-white placeholder-zinc-500 focus:border-amber-500/60 focus:outline-none'
  const labelClass = `mb-1.5 block text-[11px] font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`
  const mutedText = isLight ? 'text-slate-500' : 'text-zinc-400'

  const loadTickets = useCallback(async () => {
    if (!isAuthed) return
    setTicketsLoading(true)
    try {
      const res = await apiFetch('/chat/support/tickets', { timeoutMs: 15000 })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not load your tickets.')
      setTickets(json?.data || [])
    } catch (err) {
      setError(err?.message || 'Could not load your tickets.')
    } finally {
      setTicketsLoading(false)
    }
  }, [isAuthed])

  const openTicket = useCallback(async (ticketId) => {
    if (!isAuthed || !ticketId) return
    setDetailLoading(true)
    setError('')
    try {
      const res = await apiFetch(`/chat/support/tickets/${ticketId}`, { timeoutMs: 15000 })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not load this ticket.')
      setActiveTicket(json?.data || null)
      setMode('detail')
    } catch (err) {
      setError(err?.message || 'Could not load this ticket.')
    } finally {
      setDetailLoading(false)
    }
  }, [isAuthed])

  useEffect(() => {
    if (isAuthed) loadTickets()
  }, [isAuthed, loadTickets])

  useEffect(() => {
    if (!isAuthed || !requestedTicketId) return
    const numericId = Number(requestedTicketId)
    if (Number.isFinite(numericId) && numericId > 0) openTicket(numericId)
  }, [isAuthed, requestedTicketId, openTicket])

  const handleEvidenceSelect = async (file) => {
    if (!file) return
    setError('')
    setUploading(true)
    try {
      const validation = await validateChatUploadFile(file, { allowedKinds: ['image', 'document'] })
      if (!validation.ok) throw new Error(validation.error || 'Unsupported file.')
      const formData = new FormData()
      formData.append('file', file, normalizeUploadFilename(file, validation.kind))
      formData.append('kind', validation.kind)
      formData.append('scope', 'support')
      const res = await apiFetch('/chat/upload', {
        method: 'POST',
        body: formData,
        timeoutMs: 30000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Evidence upload failed.')
      setEvidence({
        url: json?.data?.url || '',
        name: file.name,
        kind: validation.kind,
      })
      toast.success('Evidence attached')
    } catch (err) {
      setError(err?.message || 'Evidence upload failed.')
    } finally {
      setUploading(false)
      if (evidenceInputRef.current) evidenceInputRef.current.value = ''
    }
  }

  const resetCreateForm = () => {
    setCategory('account')
    setSubject('')
    setDescription('')
    setUrgent(false)
    setEvidence(null)
  }

  const handleCreateTicket = async (event) => {
    event.preventDefault()
    setError('')
    setSubmitting(true)
    try {
      const res = await apiFetch('/chat/support/tickets', {
        method: 'POST',
        body: JSON.stringify({
          category,
          subject: subject.trim(),
          description: description.trim(),
          urgent,
          evidence_url: evidence?.url || undefined,
        }),
        timeoutMs: 20000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not submit your complaint.')
      const ticket = json?.data
      setConfirmation(ticket)
      resetCreateForm()
      await loadTickets()
      setMode('tickets')
    } catch (err) {
      setError(err?.message || 'Could not submit your complaint.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleReply = async () => {
    if (!activeTicket || !replyText.trim()) return
    setBusyAction('reply')
    setError('')
    try {
      const res = await apiFetch(`/chat/support/tickets/${activeTicket.id}/messages`, {
        method: 'POST',
        body: JSON.stringify({ message: replyText.trim() }),
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not send your reply.')
      setReplyText('')
      await openTicket(activeTicket.id)
      loadTickets()
    } catch (err) {
      setError(err?.message || 'Could not send your reply.')
    } finally {
      setBusyAction('')
    }
  }

  const handleEscalate = async () => {
    if (!activeTicket) return
    setBusyAction('escalate')
    setError('')
    try {
      const res = await apiFetch(`/chat/support/tickets/${activeTicket.id}/escalate`, {
        method: 'POST',
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not escalate this ticket.')
      toast.success('Complaint marked urgent')
      await openTicket(activeTicket.id)
      loadTickets()
    } catch (err) {
      setError(err?.message || 'Could not escalate this ticket.')
    } finally {
      setBusyAction('')
    }
  }

  const handleAppeal = async () => {
    if (!activeTicket || appealText.trim().length < 10) {
      setError('Please explain your appeal (at least 10 characters).')
      return
    }
    setBusyAction('appeal')
    setError('')
    try {
      const res = await apiFetch(`/chat/support/tickets/${activeTicket.id}/appeal`, {
        method: 'POST',
        body: JSON.stringify({ message: appealText.trim() }),
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not submit your appeal.')
      toast.success('Appeal submitted')
      setAppealText('')
      setShowAppeal(false)
      await openTicket(activeTicket.id)
      loadTickets()
    } catch (err) {
      setError(err?.message || 'Could not submit your appeal.')
    } finally {
      setBusyAction('')
    }
  }

  const handlePublicSubmit = async (event) => {
    event.preventDefault()
    setPublicError('')
    setPublicSubmitting(true)
    try {
      const res = await apiFetch('/chat/support/public-tickets', {
        method: 'POST',
        body: JSON.stringify({
          name: publicForm.name.trim(),
          email: publicForm.email.trim(),
          phone: publicForm.phone.trim(),
          category: publicForm.category,
          subject: publicForm.subject.trim(),
          description: publicForm.description.trim(),
        }),
        timeoutMs: 20000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not submit your grievance.')
      setPublicSubmitted(json?.data || null)
      setPublicForm({
        name: '',
        email: '',
        phone: '',
        category: 'harassment',
        subject: '',
        description: '',
      })
    } catch (err) {
      setPublicError(err?.message || 'Could not submit your grievance.')
    } finally {
      setPublicSubmitting(false)
    }
  }

  const handleTrack = async (event) => {
    event.preventDefault()
    setTrackError('')
    setTrackedTicket(null)
    setTrackLoading(true)
    try {
      const number = trackForm.ticket_number.trim()
      const email = trackForm.email.trim()
      const res = await apiFetch(
        `/chat/support/public-tickets/${encodeURIComponent(number)}?email=${encodeURIComponent(email)}`,
        { timeoutMs: 15000 },
      )
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Ticket not found.')
      setTrackedTicket(json?.data || null)
    } catch (err) {
      setTrackError(err?.message || 'Ticket not found.')
    } finally {
      setTrackLoading(false)
    }
  }

  const renderMessages = (messages) => (
    <div className="space-y-2.5">
      {(messages || []).map((message) => {
        if (message.sender_type === 'system') {
          return (
            <p key={message.id} className={`text-center text-[10.5px] font-medium ${mutedText}`}>
              {message.message}
            </p>
          )
        }
        const isSupport = message.sender_type === 'support'
        return (
          <div
            key={message.id}
            className={`rounded-xl border px-3 py-2.5 ${
              isSupport
                ? isLight
                  ? 'border-emerald-200 bg-emerald-50/70'
                  : 'border-emerald-500/20 bg-emerald-500/[0.06]'
                : isLight
                  ? 'border-slate-200 bg-slate-50'
                  : 'border-white/10 bg-[#14171b]'
            }`}
          >
            <div className="mb-1 flex items-center justify-between gap-2">
              <span className={`text-[10px] font-bold uppercase tracking-wide ${
                isSupport ? 'text-emerald-500' : isLight ? 'text-slate-500' : 'text-zinc-400'
              }`}>
                {isSupport ? 'JDLX Support' : message.sender_name || 'You'}
              </span>
              <span className={`text-[9.5px] ${mutedText}`}>{formatDate(message.created_at)}</span>
            </div>
            <p className={`whitespace-pre-wrap text-[12px] leading-relaxed ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
              {message.message}
            </p>
          </div>
        )
      })}
    </div>
  )

  const renderTicketDetail = () => {
    if (detailLoading && !activeTicket) {
      return (
        <div className={`flex items-center justify-center rounded-2xl border p-8 ${cardClass}`}>
          <Loader2 className={`h-5 w-5 animate-spin ${mutedText}`} />
        </div>
      )
    }
    if (!activeTicket) return null
    const isActive = activeTicket.status === 'open' || activeTicket.status === 'in_progress'
    const canAppeal = activeTicket.status === 'resolved' && !activeTicket.appeal_status
    return (
      <div className="space-y-3">
        <button
          type="button"
          onClick={() => {
            setMode('tickets')
            setActiveTicket(null)
            setShowAppeal(false)
            setError('')
          }}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold ${mutedText}`}
        >
          <ArrowLeft className="h-3.5 w-3.5" /> Back to my tickets
        </button>

        <div className={`rounded-2xl border p-4 ${cardClass}`}>
          <div className="flex flex-wrap items-center gap-2">
            <StatusBadge status={activeTicket.status} />
            {activeTicket.priority === 'urgent' && (
              <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-500">
                <AlertTriangle className="h-2.5 w-2.5" /> Urgent
              </span>
            )}
            <span className={`text-[10.5px] font-mono ${mutedText}`}>{activeTicket.ticket_number}</span>
          </div>
          <h3 className={`mt-2 text-[14px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
            {activeTicket.subject}
          </h3>
          <p className={`mt-1 text-[11px] ${mutedText}`}>
            {CATEGORY_LABELS[activeTicket.category] || activeTicket.category} · Updated {formatDate(activeTicket.updated_at)}
          </p>
          {activeTicket.evidence_url && (
            <a
              href={resolveMediaUrl(activeTicket.evidence_url)}
              target="_blank"
              rel="noreferrer"
              className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-semibold text-amber-500 hover:underline"
            >
              <Paperclip className="h-3.5 w-3.5" /> View attached evidence
            </a>
          )}
          {activeTicket.resolution_note && (
            <div className={`mt-3 rounded-xl border p-3 text-[11.5px] ${
              isLight ? 'border-emerald-200 bg-emerald-50/60 text-slate-700' : 'border-emerald-500/20 bg-emerald-500/[0.06] text-zinc-200'
            }`}>
              <p className="font-bold text-emerald-500">Resolution</p>
              <p className="mt-1 whitespace-pre-wrap">{activeTicket.resolution_note}</p>
            </div>
          )}
          {activeTicket.appeal_status && (
            <p className={`mt-2 text-[10.5px] font-semibold ${mutedText}`}>
              Appeal status: {activeTicket.appeal_status}
            </p>
          )}
        </div>

        <div className={`rounded-2xl border p-4 ${cardClass}`}>
          <div className="mb-3 flex items-center justify-between gap-2">
            <h4 className={`text-[11px] font-bold uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
              Conversation
            </h4>
            <button
              type="button"
              onClick={() => openTicket(activeTicket.id)}
              className={`inline-flex items-center gap-1 text-[10.5px] font-semibold ${mutedText}`}
            >
              <RefreshCw className="h-3 w-3" /> Refresh
            </button>
          </div>
          {renderMessages(activeTicket.messages)}
        </div>

        {isActive && (
          <div className={`rounded-2xl border p-4 ${cardClass}`}>
            <label className={labelClass}>Add a reply</label>
            <textarea
              value={replyText}
              onChange={(event) => setReplyText(event.target.value)}
              rows={3}
              maxLength={4000}
              placeholder="Share more details with the support team..."
              className={inputClass}
            />
            <div className="mt-2 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleEscalate}
                disabled={busyAction === 'escalate' || activeTicket.escalated}
                className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-[11px] font-bold transition-all active:scale-95 disabled:opacity-50 ${
                  isLight ? 'border-rose-200 bg-rose-50 text-rose-600' : 'border-rose-500/20 bg-rose-500/10 text-rose-400'
                }`}
              >
                {busyAction === 'escalate' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ShieldAlert className="h-3.5 w-3.5" />}
                {activeTicket.escalated ? 'Already urgent' : 'Mark urgent'}
              </button>
              <button
                type="button"
                onClick={handleReply}
                disabled={busyAction === 'reply' || !replyText.trim()}
                className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-[11px] disabled:opacity-50"
              >
                {busyAction === 'reply' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
                Send
              </button>
            </div>
          </div>
        )}

        {canAppeal && (
          <div className={`rounded-2xl border p-4 ${cardClass}`}>
            {!showAppeal ? (
              <button
                type="button"
                onClick={() => setShowAppeal(true)}
                className={`w-full rounded-xl border px-3 py-2.5 text-[11.5px] font-bold ${
                  isLight ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-amber-500/20 bg-amber-500/10 text-amber-400'
                }`}
              >
                Appeal this resolution
              </button>
            ) : (
              <div>
                <label className={labelClass}>Why should this ticket be reopened?</label>
                <textarea
                  value={appealText}
                  onChange={(event) => setAppealText(event.target.value)}
                  rows={3}
                  maxLength={2000}
                  placeholder="Explain what was missed or why the resolution is not acceptable..."
                  className={inputClass}
                />
                <div className="mt-2 flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAppeal(false)
                      setAppealText('')
                    }}
                    className={`rounded-xl border px-3 py-2 text-[11px] font-bold ${isLight ? 'border-slate-200 text-slate-600' : 'border-white/10 text-zinc-300'}`}
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleAppeal}
                    disabled={busyAction === 'appeal'}
                    className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 px-3.5 py-2 text-[11px] disabled:opacity-50"
                  >
                    {busyAction === 'appeal' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                    Submit appeal
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {activeTicket.status === 'closed' && (
          <p className={`text-center text-[10.5px] ${mutedText}`}>
            This ticket is closed. Submit a new request if you still need help.
          </p>
        )}
      </div>
    )
  }

  const renderAuthedTickets = () => {
    if (ticketsLoading && tickets.length === 0) {
      return (
        <div className={`flex items-center justify-center rounded-2xl border p-8 ${cardClass}`}>
          <Loader2 className={`h-5 w-5 animate-spin ${mutedText}`} />
        </div>
      )
    }
    if (tickets.length === 0) {
      return (
        <div className={`rounded-2xl border p-6 text-center ${cardClass}`}>
          <LifeBuoy className={`mx-auto h-8 w-8 ${mutedText}`} />
          <p className={`mt-2 text-[12.5px] font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>
            No support tickets yet
          </p>
          <p className={`mt-1 text-[11px] ${mutedText}`}>
            Submit a complaint and our team will get back to you.
          </p>
          <button
            type="button"
            onClick={() => {
              setConfirmation(null)
              setMode('new')
            }}
            className="ui-btn ui-btn-primary mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-[11.5px]"
          >
            <Plus className="h-3.5 w-3.5" /> New request
          </button>
        </div>
      )
    }
    return (
      <div className="space-y-2.5">
        {tickets.map((ticket) => (
          <button
            key={ticket.id}
            type="button"
            onClick={() => openTicket(ticket.id)}
            className={`w-full rounded-2xl border p-3.5 text-left transition-all active:scale-[0.99] ${cardClass}`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <StatusBadge status={ticket.status} />
                {ticket.priority === 'urgent' && (
                  <span className="inline-flex items-center gap-1 rounded-full border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[9.5px] font-bold uppercase tracking-wide text-rose-500">
                    <AlertTriangle className="h-2.5 w-2.5" /> Urgent
                  </span>
                )}
              </div>
              <ChevronRight className={`h-4 w-4 shrink-0 ${mutedText}`} />
            </div>
            <p className={`mt-1.5 truncate text-[12.5px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
              {ticket.subject}
            </p>
            <p className={`mt-0.5 text-[10.5px] ${mutedText}`}>
              {ticket.ticket_number} · {CATEGORY_LABELS[ticket.category] || ticket.category} · {formatDate(ticket.updated_at)}
            </p>
          </button>
        ))}
      </div>
    )
  }

  const renderCreateForm = () => (
    <form onSubmit={handleCreateTicket} className={`space-y-3.5 rounded-2xl border p-4 ${cardClass}`}>
      <div>
        <label className={labelClass} htmlFor="support-category">Complaint category</label>
        <select
          id="support-category"
          value={category}
          onChange={(event) => setCategory(event.target.value)}
          className={inputClass}
        >
          {CATEGORIES.map((item) => (
            <option key={item.id} value={item.id}>{item.label}</option>
          ))}
        </select>
      </div>

      <div>
        <label className={labelClass} htmlFor="support-subject">Subject</label>
        <input
          id="support-subject"
          value={subject}
          onChange={(event) => setSubject(event.target.value)}
          maxLength={140}
          placeholder="Brief summary of the issue"
          className={inputClass}
        />
      </div>

      <div>
        <label className={labelClass} htmlFor="support-description">Describe the complaint</label>
        <textarea
          id="support-description"
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={5}
          maxLength={5000}
          placeholder="What happened? Include usernames, dates, and any details that help us investigate."
          className={inputClass}
        />
        <p className={`mt-1 text-right text-[9.5px] ${mutedText}`}>{description.length}/5000</p>
      </div>

      <div>
        <label className={labelClass}>Evidence (optional)</label>
        <input
          ref={evidenceInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif,application/pdf"
          className="hidden"
          onChange={(event) => { dismissShield(); handleEvidenceSelect(event.target.files?.[0]) }}
          onCancel={() => dismissShield()}
        />
        {evidence ? (
          <div className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
            isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-[#14171b]'
          }`}>
            <span className={`flex min-w-0 items-center gap-1.5 text-[11px] font-medium ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
              <FileText className="h-3.5 w-3.5 shrink-0 text-amber-500" />
              <span className="truncate">{evidence.name}</span>
            </span>
            <button
              type="button"
              onClick={() => setEvidence(null)}
              aria-label="Remove evidence"
              className={`rounded-lg p-1 ${mutedText}`}
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => { pauseBlurShield(8000); evidenceInputRef.current?.click() }}
            disabled={uploading}
            className={`flex w-full items-center justify-center gap-1.5 rounded-xl border border-dashed px-3 py-3 text-[11px] font-semibold disabled:opacity-60 ${
              isLight ? 'border-slate-300 bg-slate-50 text-slate-600' : 'border-white/15 bg-[#14171b] text-zinc-300'
            }`}
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
            {uploading ? 'Uploading...' : 'Attach screenshot or PDF'}
          </button>
        )}
        <p className={`mt-1 text-[9.5px] ${mutedText}`}>Images up to 10MB, PDF up to 20MB.</p>
      </div>

      <label className={`flex items-start gap-2 rounded-xl border p-3 ${
        isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-[#14171b]'
      }`}>
        <input
          type="checkbox"
          checked={urgent}
          onChange={(event) => setUrgent(event.target.checked)}
          className="mt-0.5 h-3.5 w-3.5 accent-rose-500"
        />
        <span className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
          Mark this complaint as urgent (safety threat, harassment, or account compromise)
        </span>
      </label>

      {error && (
        <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-500">
          {error}
        </p>
      )}

      <button
        type="submit"
        disabled={submitting || uploading}
        className="ui-btn ui-btn-primary flex w-full items-center justify-center gap-1.5 py-2.5 text-[12px] disabled:opacity-60"
      >
        {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
        Submit complaint
      </button>
    </form>
  )

  const renderPublicMessages = (messages) => (
    <div className="space-y-2">
      {(messages || []).map((message) => {
        if (message.sender_type === 'system') {
          return (
            <p key={message.id} className={`text-center text-[10.5px] ${mutedText}`}>
              {message.message}
            </p>
          )
        }
        const isSupport = message.sender_type === 'support'
        return (
          <div key={message.id} className={`rounded-xl border px-3 py-2 ${
            isSupport
              ? isLight ? 'border-emerald-200 bg-emerald-50/70' : 'border-emerald-500/20 bg-emerald-500/[0.06]'
              : isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-[#14171b]'
          }`}>
            <p className={`mb-1 text-[9.5px] font-bold uppercase tracking-wide ${isSupport ? 'text-emerald-500' : mutedText}`}>
              {isSupport ? 'JDLX Support' : message.sender_name || 'You'} · {formatDate(message.created_at)}
            </p>
            <p className={`whitespace-pre-wrap text-[11.5px] leading-relaxed ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
              {message.message}
            </p>
          </div>
        )
      })}
    </div>
  )

  return (
    // The app shell locks document scrolling, so this page scrolls itself.
    <div className={`h-[100dvh] max-h-[100dvh] w-full overflow-x-hidden overflow-y-auto overscroll-contain font-sans select-text transition-colors duration-200 ${
      isLight ? 'bg-[#f6f7f9] text-slate-900' : 'official-chat-dark dark bg-[#090a0c] text-white'
    }`}>
      <header className={`sticky top-0 z-30 w-full border-b px-3.5 pt-[max(0.85rem,env(safe-area-inset-top))] pb-2.5 transition-colors duration-200 sm:px-6 ${
        isLight ? 'bg-white/95 border-slate-200/90 backdrop-blur' : 'bg-[#090a0c]/95 border-white/[0.08] backdrop-blur'
      }`}>
        <div className="mx-auto flex w-full max-w-[440px] items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(isAuthed ? '/chat' : '/login'))}
            aria-label="Go back"
            className={`ui-icon-btn h-9 w-9 border rounded-full flex items-center justify-center transition-colors ${
              isLight ? 'border-slate-200 bg-white text-slate-700 shadow-xs' : 'border-white/10 bg-[#14171b] text-zinc-200'
            }`}
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2.5">
            <div className={`h-9 w-9 shrink-0 overflow-hidden rounded-full border ${isLight ? 'border-slate-200 bg-white shadow-sm' : 'border-white/10 bg-[#14171b]'}`}>
              <img src={officialChatLogo || '/logo192.png'} alt="" className="h-full w-full object-contain" />
            </div>
            <div className="min-w-0">
              <p className={`truncate text-[14px] font-semibold leading-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Help &amp; Support
              </p>
              <p className={`mt-0.5 flex items-center gap-1 text-[10.5px] font-medium ${mutedText}`}>
                <LifeBuoy className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                <span>Complaints, tracking &amp; appeals</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-3.5 sm:px-6 pb-[env(safe-area-inset-bottom)]">
        <main className="flex w-full flex-1 flex-col gap-3 pt-4 sm:pt-6 pb-4 sm:pb-8">
          {guardianRequest && !publicSubmitted && (isAuthed ? mode === 'new' : true) && (
            <section className={`rounded-2xl border p-4 text-xs leading-relaxed ${cardClass}`}>
              <h2 className="mb-1 font-semibold">Parent or guardian request</h2>
              Report an under-13 account, withdraw permission or request data review or deletion.
              Use your own contact details. Do not send passwords, codes, ID documents, chats,
              photos or abuse material. We may contact you for verification.
            </section>
          )}
          {confirmation && isAuthed && mode !== 'detail' && (
            <div className={`rounded-2xl border p-4 ${isLight ? 'border-emerald-200 bg-emerald-50/70' : 'border-emerald-500/20 bg-emerald-500/[0.06]'}`}>
              <div className="flex items-start gap-2.5">
                <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                <div className="min-w-0">
                  <p className={`text-[12.5px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Complaint submitted
                  </p>
                  <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                    Your ticket ID is{' '}
                    <span className="font-mono font-bold text-amber-500">{confirmation.ticket_number}</span>.
                    Save it to track updates.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      openTicket(confirmation.id)
                      setConfirmation(null)
                    }}
                    className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-amber-500 hover:underline"
                  >
                    View ticket <ChevronRight className="h-3 w-3" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {error && mode !== 'new' && (
            <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-500">
              {error}
            </p>
          )}

          {isAuthed ? (
            mode === 'detail' ? (
              renderTicketDetail()
            ) : (
              <>
                <div className={`grid grid-cols-2 gap-1 rounded-2xl border p-1 ${cardClass}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('tickets')
                      setError('')
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-bold transition-colors ${
                      mode === 'tickets'
                        ? isLight ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'
                        : mutedText
                    }`}
                  >
                    <LifeBuoy className="h-3.5 w-3.5" /> My Tickets
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMode('new')
                      setConfirmation(null)
                      setError('')
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-[11.5px] font-bold transition-colors ${
                      mode === 'new'
                        ? isLight ? 'bg-slate-900 text-white' : 'bg-white text-slate-900'
                        : mutedText
                    }`}
                  >
                    <Plus className="h-3.5 w-3.5" /> New Request
                  </button>
                </div>

                {mode === 'tickets' ? (
                  <>
                    <div className="flex items-center justify-between px-0.5">
                      <p className={`text-[11px] font-semibold ${mutedText}`}>
                        {tickets.length} ticket{tickets.length === 1 ? '' : 's'}
                      </p>
                      <button
                        type="button"
                        onClick={loadTickets}
                        disabled={ticketsLoading}
                        className={`inline-flex items-center gap-1 text-[10.5px] font-semibold ${mutedText}`}
                      >
                        <RefreshCw className={`h-3 w-3 ${ticketsLoading ? 'animate-spin' : ''}`} /> Refresh
                      </button>
                    </div>
                    {renderAuthedTickets()}
                  </>
                ) : (
                  renderCreateForm()
                )}
              </>
            )
          ) : (
            <>
              <div className={`rounded-2xl border p-4 ${cardClass}`}>
                <h2 className={`text-[13px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Public grievance contact
                </h2>
                <p className={`mt-1 text-[11.5px] leading-relaxed ${mutedText}`}>
                  Not a {chatBrandName} user? Submit a grievance here and track it with your ticket ID and email.
                  For urgent safety issues, email{' '}
                  <a href={`mailto:${supportEmail}`} className="font-semibold text-amber-500 hover:underline">
                    {supportEmail}
                  </a>.
                </p>
                <div className={`mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] font-semibold ${mutedText}`}>
                  <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" /> Acknowledgement in 24h</span>
                  <span className="inline-flex items-center gap-1"><CheckCircle2 className="h-3 w-3" /> General resolution within 7 days</span>
                </div>
                <Link to="/child-safety" className="mt-2 block text-xs font-semibold underline">
                  Child safety and parent requests
                </Link>
                <Link
                  to="/grievance"
                  className="mt-2 inline-flex items-center gap-1 text-[11px] font-bold text-amber-500 hover:underline"
                >
                  Read the grievance policy <ChevronRight className="h-3 w-3" />
                </Link>
              </div>

              {publicSubmitted ? (
                <div className={`rounded-2xl border p-4 ${isLight ? 'border-emerald-200 bg-emerald-50/70' : 'border-emerald-500/20 bg-emerald-500/[0.06]'}`}>
                  <div className="flex items-start gap-2.5">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-500" />
                    <div>
                      <p className={`text-[12.5px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Grievance submitted
                      </p>
                      <p className={`mt-0.5 text-[11px] ${mutedText}`}>
                        Ticket ID:{' '}
                        <span className="font-mono font-bold text-amber-500">{publicSubmitted.ticket_number}</span>
                      </p>
                      <p className={`mt-1 text-[10.5px] ${mutedText}`}>
                        Keep this ID and the email you used to track the status below.
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <form onSubmit={handlePublicSubmit} className={`space-y-3 rounded-2xl border p-4 ${cardClass}`}>
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div>
                      <label className={labelClass} htmlFor="public-name">Your name</label>
                      <input
                        id="public-name"
                        value={publicForm.name}
                        onChange={(event) => setPublicForm((prev) => ({ ...prev, name: event.target.value }))}
                        maxLength={100}
                        placeholder="Full name"
                        className={inputClass}
                      />
                    </div>
                    <div>
                      <label className={labelClass} htmlFor="public-phone">Phone (optional)</label>
                      <input
                        id="public-phone"
                        value={publicForm.phone}
                        onChange={(event) => setPublicForm((prev) => ({ ...prev, phone: event.target.value }))}
                        maxLength={30}
                        placeholder="Contact number"
                        className={inputClass}
                      />
                    </div>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="public-email">Email</label>
                    <input
                      id="public-email"
                      type="email"
                      value={publicForm.email}
                      onChange={(event) => setPublicForm((prev) => ({ ...prev, email: event.target.value }))}
                      maxLength={254}
                      placeholder="you@example.com"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="public-category">Complaint category</label>
                    <select
                      id="public-category"
                      value={publicForm.category}
                      onChange={(event) => setPublicForm((prev) => ({ ...prev, category: event.target.value }))}
                      className={inputClass}
                    >
                      {CATEGORIES.map((item) => (
                        <option key={item.id} value={item.id}>{item.label}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="public-subject">Subject</label>
                    <input
                      id="public-subject"
                      value={publicForm.subject}
                      onChange={(event) => setPublicForm((prev) => ({ ...prev, subject: event.target.value }))}
                      maxLength={140}
                      placeholder="Brief summary"
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className={labelClass} htmlFor="public-description">Describe the grievance</label>
                    <textarea
                      id="public-description"
                      value={publicForm.description}
                      onChange={(event) => setPublicForm((prev) => ({ ...prev, description: event.target.value }))}
                      rows={5}
                      maxLength={5000}
                      placeholder="Include usernames, dates, and what happened."
                      className={inputClass}
                    />
                  </div>
                  {publicError && (
                    <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-500">
                      {publicError}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={publicSubmitting}
                    className="ui-btn ui-btn-primary flex w-full items-center justify-center gap-1.5 py-2.5 text-[12px] disabled:opacity-60"
                  >
                    {publicSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                    Submit grievance
                  </button>
                </form>
              )}

              <form onSubmit={handleTrack} className={`space-y-3 rounded-2xl border p-4 ${cardClass}`}>
                <h3 className={`flex items-center gap-1.5 text-[12px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <Search className="h-3.5 w-3.5 text-amber-500" /> Track complaint status
                </h3>
                <div>
                  <label className={labelClass} htmlFor="track-number">Ticket ID</label>
                  <input
                    id="track-number"
                    value={trackForm.ticket_number}
                    onChange={(event) => setTrackForm((prev) => ({ ...prev, ticket_number: event.target.value }))}
                    placeholder="JDLX-XXXXXX-XXXXXX"
                    className={`${inputClass} font-mono`}
                  />
                </div>
                <div>
                  <label className={labelClass} htmlFor="track-email">Email used in the grievance</label>
                  <input
                    id="track-email"
                    type="email"
                    value={trackForm.email}
                    onChange={(event) => setTrackForm((prev) => ({ ...prev, email: event.target.value }))}
                    placeholder="you@example.com"
                    className={inputClass}
                  />
                </div>
                {trackError && (
                  <p className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[11px] font-medium text-rose-500">
                    {trackError}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={trackLoading || !trackForm.ticket_number.trim() || !trackForm.email.trim()}
                  className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-[11.5px] font-bold disabled:opacity-50 ${
                    isLight ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-white/10 bg-white/5 text-zinc-200'
                  }`}
                >
                  {trackLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Search className="h-3.5 w-3.5" />}
                  Track status
                </button>
                {trackedTicket && (
                  <div className={`mt-1 rounded-xl border p-3 ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/10 bg-[#14171b]'}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <StatusBadge status={trackedTicket.status} />
                      <span className={`text-[10px] font-mono ${mutedText}`}>{trackedTicket.ticket_number}</span>
                    </div>
                    <p className={`mt-1.5 text-[11.5px] font-semibold ${isLight ? 'text-slate-800' : 'text-white'}`}>
                      {trackedTicket.subject}
                    </p>
                    <p className={`text-[10px] ${mutedText}`}>
                      {CATEGORY_LABELS[trackedTicket.category] || trackedTicket.category} · Updated {formatDate(trackedTicket.updated_at)}
                    </p>
                    <div className="mt-2">{renderPublicMessages(trackedTicket.messages)}</div>
                  </div>
                )}
              </form>

              <div className={`rounded-2xl border p-4 ${cardClass}`}>
                <h3 className={`flex items-center gap-1.5 text-[11.5px] font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <XCircle className="h-3.5 w-3.5 text-amber-500" /> Have an account?
                </h3>
                <p className={`mt-1 text-[11px] ${mutedText}`}>
                  Sign in to submit an in-app complaint with evidence upload, live status tracking, urgent escalation, and appeals.
                </p>
                <Link
                  to="/login"
                  className="ui-btn ui-btn-primary mt-2 inline-flex w-full items-center justify-center py-2 text-[11.5px]"
                >
                  Sign in to {chatBrandName}
                </Link>
              </div>
            </>
          )}

          <div className={`rounded-2xl border p-4 ${cardClass}`}>
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              <div>
                <p className={`text-[11px] font-semibold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                  Emergency or immediate danger?
                </p>
                <p className={`mt-0.5 text-[10.5px] leading-relaxed ${mutedText}`}>
                  Contact local emergency services first. For platform safety escalations, use the urgent option in a
                  complaint or email{' '}
                  <a href={`mailto:${supportEmail}`} className="font-semibold text-amber-500 hover:underline">
                    {supportEmail}
                  </a>.
                </p>
              </div>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
