import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Inbox,
  Loader2,
  Mail,
  MailOpen,
  MailPlus,
  RefreshCw,
  Reply,
  Search,
  Send,
  Star,
  Trash2,
  X,
} from 'lucide-react'
import {
  createAdminMailMessage,
  deleteAdminMailMessage,
  getAdminMailMessage,
  getAdminMailMessages,
  replyAdminMailMessage,
  updateAdminMailMessage,
} from './adminApi'
import { BACKEND_ORIGIN, DEFAULT_SUPPORT_EMAIL } from './config'

const STATUS_FILTERS = [
  { id: 'all', label: 'Inbox' },
  { id: 'unread', label: 'Unread' },
  { id: 'starred', label: 'Starred' },
  { id: 'replied', label: 'Replied' },
  { id: 'sent', label: 'Sent' },
  { id: 'archived', label: 'Archived' },
]

const CATEGORIES = [
  { id: '', label: 'All categories' },
  { id: 'support', label: 'Support' },
  { id: 'grievance', label: 'Grievance' },
  { id: 'bug', label: 'Bug' },
  { id: 'account', label: 'Account' },
  { id: 'business', label: 'Business' },
  { id: 'general', label: 'General' },
]

const CATEGORY_BADGE = {
  grievance: 'border-rose-500/30 bg-rose-500/15 text-rose-300',
  bug: 'border-orange-500/30 bg-orange-500/15 text-orange-300',
  account: 'border-violet-500/30 bg-violet-500/15 text-violet-300',
  business: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300',
  support: 'border-sky-500/30 bg-sky-500/15 text-sky-300',
  general: 'border-slate-500/30 bg-slate-500/15 text-slate-300',
}

const SOURCE_LABELS = {
  grievance_form: 'Grievance Form',
  webhook: 'Webhook',
  manual: 'Manual Log',
  compose: 'Composed',
  reply: 'Reply',
}

const DELIVERY_BADGE = {
  sent: { label: 'Sent', cls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300' },
  logged_only: { label: 'Logged only', cls: 'border-amber-500/30 bg-amber-500/15 text-amber-300' },
  failed: { label: 'Failed', cls: 'border-rose-500/30 bg-rose-500/15 text-rose-300' },
  received: { label: 'Received', cls: 'border-sky-500/30 bg-sky-500/15 text-sky-300' },
}

function formatUnix(ts) {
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

export default function MailAdminSection({ onNotify, onCountsChange }) {
  const [messages, setMessages] = useState([])
  const [counts, setCounts] = useState({ total: 0, unread: 0, starred: 0, replied: 0, archived: 0, sent: 0 })
  const [setup, setSetup] = useState(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [search, setSearch] = useState('')
  const [appliedSearch, setAppliedSearch] = useState('')
  const [showSetup, setShowSetup] = useState(false)
  const [copiedWebhook, setCopiedWebhook] = useState(false)

  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  // Never carry a pending reply over to a different recipient.
  const [drafts, setDrafts] = useState({})
  const replyText = drafts[selectedId] || ''
  const setReplyText = (text) => setDrafts(prev => ({ ...prev, [selectedId]: text }))
  const [saving, setSaving] = useState(false)
  const [confirmDeleteId, setConfirmDeleteId] = useState(null)
  const detailReqRef = useRef(0)
  const onCountsChangeRef = useRef(onCountsChange)
  useEffect(() => {
    onCountsChangeRef.current = onCountsChange
  }, [onCountsChange])

  useEffect(() => {
    onCountsChangeRef.current?.(counts)
  }, [counts])

  const [composeOpen, setComposeOpen] = useState(false)
  const [composeMode, setComposeMode] = useState('outbound') // 'outbound' | 'inbound'
  const [composeEmail, setComposeEmail] = useState('')
  const [composeName, setComposeName] = useState('')
  const [composeCategory, setComposeCategory] = useState('support')
  const [composeSubject, setComposeSubject] = useState('')
  const [composeBody, setComposeBody] = useState('')

  const webhookUrl = `${BACKEND_ORIGIN.replace(/\/+$/, '')}${setup?.webhook_path || '/api/chat/mail/inbound'}`
  const supportEmail = setup?.support_email || DEFAULT_SUPPORT_EMAIL

  const listRequest = useRef(0)
  const refreshList = useRef(null)
  const loadMessages = useCallback(async () => {
    const requestId = ++listRequest.current
    setLoading(true)
    setError('')
    try {
      const res = await getAdminMailMessages({
        status: statusFilter,
        category: categoryFilter,
        q: appliedSearch,
        limit: 100,
      })
      if (requestId !== listRequest.current) return
      if (!res.success) {
        setError(res.error || 'Could not load mail inbox.')
        return
      }
      const nextMessages = Array.isArray(res.data?.messages) ? res.data.messages : []
      const nextCounts = res.data?.counts || { total: 0, unread: 0, starred: 0, replied: 0, archived: 0, sent: 0 }
      setMessages(nextMessages)
      setCounts(nextCounts)
      setSetup(res.data?.setup || null)
    } catch (err) {
      if (requestId !== listRequest.current) return
      setError(err?.message || 'Could not load mail inbox.')
    } finally {
      if (requestId === listRequest.current) setLoading(false)
    }
  }, [statusFilter, categoryFilter, appliedSearch])

  useEffect(() => {
    refreshList.current = loadMessages
    loadMessages()
    return () => { listRequest.current += 1; refreshList.current = null }
  }, [loadMessages])

  useEffect(() => {
    if (!composeOpen) return undefined
    const onKey = (e) => { if (!saving && e.key === 'Escape') setComposeOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [composeOpen, saving])

  const openDetail = useCallback(async (mailId, { peek = false } = {}) => {
    if (saving) return
    const reqId = ++detailReqRef.current
    setSelectedId(mailId)
    setConfirmDeleteId(null)
    setDetail((prev) => (prev?.id === mailId ? prev : null))
    setDetailLoading(true)
    try {
      const res = await getAdminMailMessage(mailId, { peek })
      if (reqId !== detailReqRef.current) return
      if (!res.success) {
        setDetail(null)
        onNotify?.('error', res.error || 'Could not open email')
        return
      }
      const wasUnread = messages.some((m) => m.id === mailId && m.status === 'unread')
      setDetail(res.data || null)
      if (!peek && wasUnread && res.data?.status === 'read') {
        setMessages((prev) => prev.map((m) => (m.id === mailId ? { ...m, status: 'read' } : m)))
        setCounts(prev => ({ ...prev, unread: Math.max(0, (prev.unread || 0) - 1) }))
      }
    } catch (err) {
      if (reqId !== detailReqRef.current) return
      setDetail(null)
      onNotify?.('error', err?.message || 'Could not open email')
    } finally {
      if (reqId === detailReqRef.current) setDetailLoading(false)
    }
  }, [messages, onNotify, saving])

  const handleToggleStar = async (item, e) => {
    e?.stopPropagation?.()
    if (!item?.id || saving) return
    const nextStarred = !item.starred
    setSaving(true)
    try {
      const res = await updateAdminMailMessage(item.id, { starred: nextStarred })
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not update star')
        return
      }
      setMessages((prev) => prev.map((m) => (m.id === item.id ? { ...m, starred: nextStarred } : m)))
      if (detail?.id === item.id) setDetail((prev) => (prev ? { ...prev, starred: nextStarred } : prev))
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm this action. Refresh the inbox before retrying.')
    } finally {
      setSaving(false)
    }
  }

  const handleUpdateMail = async (payload, toast) => {
    if (!detail?.id || saving) return
    setSaving(true)
    try {
      const res = await updateAdminMailMessage(detail.id, payload)
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not update email')
        return
      }
      setDetail((prev) => (prev ? { ...prev, ...res.data } : prev))
      onNotify?.('success', toast || 'Email updated')
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm this action. Refresh the inbox before retrying.')
    } finally {
      setSaving(false)
    }
  }

  const handleDelete = async (mailId) => {
    if (!mailId || saving) return
    setSaving(true)
    try {
      const res = await deleteAdminMailMessage(mailId)
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not delete email')
        return
      }
      setConfirmDeleteId(null)
      setSelectedId(null)
      setDetail(null)
      onNotify?.('success', 'Email deleted from inbox')
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm this action. Refresh the inbox before retrying.')
    } finally {
      setSaving(false)
    }
  }

  const handleReply = async (e) => {
    e.preventDefault()
    if (!detail?.id || !replyText.trim() || saving) return
    setSaving(true)
    try {
      const res = await replyAdminMailMessage(detail.id, replyText.trim())
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not send reply')
        return
      }
      if (!['sent', 'logged_only', 'failed'].includes(res.data?.delivery_status)) {
        onNotify?.('error', 'Delivery unconfirmed. Check the thread before retrying.')
        return
      }
      const failed = res.data.delivery_status === 'failed'
      if (!failed) setReplyText('')
      const nextThread = Array.isArray(res.data?.thread) ? res.data.thread : detail.thread
      setDetail((prev) => (prev ? { ...prev, status: failed ? prev.status : 'replied', thread: nextThread } : prev))
      onNotify?.(failed ? 'error' : 'success', res.data?.delivery_note || (failed ? 'Delivery failed' : 'Reply saved'))
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm this action. Refresh the inbox before retrying.')
    } finally {
      setSaving(false)
    }
  }

  const handleComposeSubmit = async (e) => {
    e.preventDefault()
    if (saving) return
    const cleanEmail = composeEmail.trim()
    const cleanSubj = composeSubject.trim()
    const cleanBody = composeBody.trim()
    if (!cleanEmail || !cleanSubj || !cleanBody) {
      onNotify?.('error', 'Email address, subject, and message are required.')
      return
    }
    setSaving(true)
    try {
      const payload = composeMode === 'outbound'
        ? {
            direction: 'outbound',
            to_email: cleanEmail,
            category: composeCategory,
            subject: cleanSubj,
            body_text: cleanBody,
          }
        : {
            direction: 'inbound',
            from_email: cleanEmail,
            from_name: composeName.trim(),
            category: composeCategory,
            subject: cleanSubj,
            body_text: cleanBody,
          }
      const res = await createAdminMailMessage(payload)
      if (!res.success) {
        onNotify?.('error', res.error || 'Could not save mail')
        return
      }
      if (!res.data?.message?.id || !['sent', 'received', 'logged_only', 'failed'].includes(res.data.message.delivery_status)) {
        onNotify?.('error', 'Could not confirm the message. Check your inbox before retrying.')
        return
      }
      if (res.data.message.delivery_status === 'failed') {
        onNotify?.('error', res.data.delivery_note || 'Delivery failed. Your draft is still here.')
        refreshList.current?.()
        return
      }
      onNotify?.('success', res.data?.delivery_note || 'Saved to Mail Inbox')
      setComposeOpen(false)
      setComposeEmail('')
      setComposeName('')
      setComposeSubject('')
      setComposeBody('')
      refreshList.current?.()
    } catch {
      onNotify?.('error', 'Could not confirm this action. Refresh the inbox before retrying.')
    } finally {
      setSaving(false)
    }
  }

  const copyWebhook = async () => {
    try {
      await navigator.clipboard.writeText(webhookUrl)
      setCopiedWebhook(true)
      setTimeout(() => setCopiedWebhook(false), 1800)
    } catch {
      onNotify?.('error', 'Could not copy webhook URL')
    }
  }

  const replyRecipient = detail ? (detail.direction === 'outbound' ? detail.to_email : detail.from_email) : ''
  const mailtoHref = detail
    ? `mailto:${encodeURIComponent(replyRecipient || '')}?subject=${encodeURIComponent(
        String(detail.subject || '').toLowerCase().startsWith('re:') ? detail.subject : `Re: ${detail.subject || ''}`
      )}`
    : ''

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2.5 mb-1.5">
            <span className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/25 flex items-center justify-center text-amber-400">
              <Mail className="w-4 h-4" />
            </span>
            <h2 className="text-2xl font-black text-white">Mail Inbox</h2>
          </div>
          <p className="text-slate-400 text-sm">
            App emails, mirrored public grievances, and manual support logs for{' '}
            <span className="text-slate-200 font-semibold">{supportEmail}</span>.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving} onClick={() => setComposeOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black transition cursor-pointer"
          >
            <MailPlus className="w-3.5 h-3.5" />
            <span>Compose / Log</span>
          </button>
          <button
            type="button"
            onClick={loadMessages}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Honest Inbound/Outbound Setup Status */}
      <div className="rounded-2xl border border-white/10 bg-[#0f1114] overflow-hidden">
        <button
          type="button"
          onClick={() => setShowSetup((v) => !v)}
          className="w-full px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-left hover:bg-white/[0.02] cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-bold text-slate-200">Delivery Setup</span>
            <span className={`px-2 py-0.5 rounded-full border font-bold text-[10.5px] ${
              setup?.webhook_configured
                ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/15 text-amber-300'
            }`}>
              Inbound Webhook: {setup?.webhook_configured ? 'Configured' : 'Not configured'}
            </span>
            <span className={`px-2 py-0.5 rounded-full border font-bold text-[10.5px] ${
              setup?.outbound_configured
                ? 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/15 text-amber-300'
            }`}>
              Outbound Email: {setup?.outbound_configured ? String(setup.outbound_provider).toUpperCase() : 'Draft / mailto only'}
            </span>
          </div>
          {showSetup ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>
        {showSetup && (
          <div className="px-4 pb-4 pt-2 border-t border-white/10 space-y-3 text-xs text-slate-400">
            <p className="leading-relaxed">
              Public Grievance Form submissions mirror into this inbox automatically. To receive external emails sent to{' '}
              <span className="text-slate-200 font-semibold">{supportEmail}</span>, forward them via Cloudflare Email Worker,
              Resend, or Mailgun to the signed webhook below with header{' '}
              <code className="px-1.5 py-0.5 rounded bg-white/5 text-amber-300">X-Mail-Webhook-Secret</code>.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <code className="flex-1 min-w-[220px] px-3 py-2 rounded-xl border border-white/10 bg-[#0a0c0f] text-slate-200 break-all">
                {webhookUrl}
              </code>
              <button
                type="button"
                onClick={copyWebhook}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-slate-200 font-bold hover:bg-white/10 cursor-pointer"
              >
                {copiedWebhook ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedWebhook ? 'Copied' : 'Copy URL'}</span>
              </button>
            </div>
            <p className="text-[11px] text-slate-500">
              Backend env vars: <code className="text-slate-300">MAIL_INBOUND_WEBHOOK_SECRET</code> for inbound receiving;{' '}
              <code className="text-slate-300">RESEND_API_KEY</code> + <code className="text-slate-300">MAIL_FROM_EMAIL</code> (or{' '}
              <code className="text-slate-300">SMTP_HOST</code> / <code className="text-slate-300">SMTP_USER</code> /{' '}
              <code className="text-slate-300">SMTP_PASS</code>) for direct outbound delivery. Without outbound keys, replies are saved as
              draft logs and you can use <strong>Open in Mail</strong>.
            </p>
          </div>
        )}
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {[
          { label: 'Unread', value: counts.unread, icon: Mail, color: 'text-amber-400' },
          { label: 'Starred', value: counts.starred, icon: Star, color: 'text-yellow-300' },
          { label: 'Replied', value: counts.replied, icon: Reply, color: 'text-emerald-400' },
          { label: 'Total', value: counts.total, icon: Inbox, color: 'text-sky-400' },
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

        <select
          value={categoryFilter}
          onChange={(e) => setCategoryFilter(e.target.value)}
          aria-label="Filter by category"
          className="px-3 py-1.5 rounded-xl border border-white/10 bg-[#0a0c0f] text-xs font-semibold text-slate-200 focus:border-amber-500 focus:outline-none"
        >
          {CATEGORIES.map((c) => (
            <option key={c.id || 'all'} value={c.id}>{c.label}</option>
          ))}
        </select>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            setAppliedSearch(search.trim())
          }}
          className="relative flex-1 min-w-[200px] flex gap-1.5"
        >
          <div className="relative flex-1">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                if (!e.target.value.trim()) setAppliedSearch('')
              }}
              placeholder="Search sender, subject, text…"
              className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] pl-9 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none"
            />
          </div>
          <button
            type="submit"
            className="px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
          >
            Search
          </button>
        </form>
      </div>

      {error && (
        <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs font-semibold text-rose-300">
          {error}
        </div>
      )}

      {/* Master-Detail Inbox */}
      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-2 rounded-2xl border border-white/10 bg-[#0f1114] overflow-hidden">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-black uppercase tracking-wider text-slate-300">
              Messages ({messages.length})
            </span>
          </div>
          <div className="max-h-[600px] overflow-y-auto divide-y divide-white/[0.06]">
            {loading && messages.length === 0 ? (
              <div className="p-8 flex items-center justify-center text-slate-400 text-xs gap-2">
                <Loader2 className="w-4 h-4 animate-spin" /> Loading emails…
              </div>
            ) : messages.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <Mail className="w-7 h-7 mx-auto text-slate-600" />
                <p className="text-sm font-bold text-slate-300">No emails in this view</p>
                <p className="text-xs text-slate-500">
                  Public grievance submissions, inbound webhook mail, and manual logs appear here.
                </p>
              </div>
            ) : (
              messages.map((item) => {
                const selected = selectedId === item.id
                const unread = item.status === 'unread'
                return (
                  <div
                    key={item.id}
                    role="button"
                    tabIndex={saving ? -1 : 0}
                    aria-disabled={saving}
                    onClick={() => openDetail(item.id)}
                    onKeyDown={(e) => {
                      if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                        e.preventDefault()
                        openDetail(item.id)
                      }
                    }}
                    className={`w-full p-3.5 text-left transition cursor-pointer hover:bg-white/[0.04] focus:outline-none focus-visible:bg-white/[0.06] ${
                      selected ? 'bg-amber-400/[0.08] border-l-2 border-amber-400' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2 mb-1">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${unread ? 'bg-amber-400' : 'bg-transparent'}`}
                          aria-label={unread ? 'Unread' : 'Read'}
                        />
                        <div className="min-w-0">
                          <p className={`text-xs truncate ${unread ? 'font-black text-white' : 'font-semibold text-slate-200'}`}>
                            {item.direction === 'outbound' ? `To: ${item.to_email}` : (item.from_name || item.from_email)}
                          </p>
                          <p className="text-[10.5px] text-slate-500 truncate">
                            {item.direction === 'outbound' ? `From: ${item.from_email}` : item.from_email}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={(e) => handleToggleStar(item, e)}
                        aria-label={item.starred ? 'Unstar email' : 'Star email'}
                        className="p-1 text-slate-500 hover:text-yellow-300 cursor-pointer shrink-0"
                      >
                        <Star className={`w-3.5 h-3.5 ${item.starred ? 'fill-yellow-300 text-yellow-300' : ''}`} />
                      </button>
                    </div>
                    <p className={`text-xs truncate mt-1 ${unread ? 'font-bold text-slate-100' : 'text-slate-300'}`}>
                      {item.subject}
                    </p>
                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{item.body_text}</p>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 text-[10px]">
                      <div className="flex items-center gap-1.5">
                        <span className={`px-2 py-0.5 rounded-full border font-bold uppercase ${
                          CATEGORY_BADGE[item.category] || CATEGORY_BADGE.general
                        }`}>
                          {item.category}
                        </span>
                        <span className="text-slate-500 font-semibold">
                          {SOURCE_LABELS[item.source] || item.source}
                        </span>
                      </div>
                      <span className="text-slate-500">{formatUnix(item.updated_at)}</span>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>

        <div className="lg:col-span-3 rounded-2xl border border-white/10 bg-[#0f1114] p-5 flex flex-col min-h-[420px]">
          {detailLoading ? (
            <div className="flex-1 flex items-center justify-center text-slate-400 text-xs gap-2">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading thread…
            </div>
          ) : !detail ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center gap-2 text-slate-500">
              <MailOpen className="w-8 h-8 opacity-40" />
              <p className="text-sm font-bold text-slate-300">Select an email</p>
              <p className="text-xs max-w-xs">
                Inspect the full thread, star or categorize it, reply in-thread, or open it in your mail client.
              </p>
            </div>
          ) : (
            <div className="flex flex-col flex-1 gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3 pb-3 border-b border-white/10">
                <div className="space-y-1.5 min-w-0">
                  <h3 className="text-base font-black text-white leading-snug break-words">{detail.subject}</h3>
                  <p className="text-xs text-slate-400 break-all">
                    From <strong className="text-slate-100">{detail.from_name || detail.from_email}</strong>
                    {detail.from_name ? ` <${detail.from_email}>` : ''} →{' '}
                    <span className="text-slate-300">{detail.to_email}</span>
                  </p>
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <select
                      value={detail.category}
                      onChange={(e) => handleUpdateMail({ category: e.target.value }, 'Category updated')}
                      disabled={saving}
                      aria-label="Mail category"
                      className="px-2 py-0.5 rounded-full border border-white/10 bg-[#0a0c0f] text-[10.5px] font-bold text-amber-300 uppercase focus:outline-none"
                    >
                      {CATEGORIES.filter((c) => c.id).map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                    <span className="px-2 py-0.5 rounded-full border border-white/10 bg-white/[0.04] text-[10.5px] font-semibold text-slate-400">
                      {SOURCE_LABELS[detail.source] || detail.source}
                    </span>
                    <span className="text-[10.5px] text-slate-500">{formatUnix(detail.created_at)}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={mailtoHref}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 text-[11px] font-bold text-sky-300 hover:bg-sky-500/20"
                  >
                    <ExternalLink className="w-3.5 h-3.5" /> Open in Mail
                  </a>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleUpdateMail(
                      { status: detail.status === 'unread' ? 'read' : 'unread' },
                      detail.status === 'unread' ? 'Marked as read' : 'Marked as unread'
                    )}
                    className="px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold text-slate-300 hover:bg-white/10 cursor-pointer disabled:opacity-50"
                  >
                    {detail.status === 'unread' ? 'Mark read' : 'Mark unread'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => handleUpdateMail(
                      { status: detail.status === 'archived' ? 'read' : 'archived' },
                      detail.status === 'archived' ? 'Moved back to inbox' : 'Archived'
                    )}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-white/10 bg-white/5 text-[11px] font-bold text-slate-300 hover:bg-white/10 cursor-pointer disabled:opacity-50"
                  >
                    <Archive className="w-3.5 h-3.5" /> {detail.status === 'archived' ? 'Unarchive' : 'Archive'}
                  </button>
                  {confirmDeleteId === detail.id ? (
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => handleDelete(detail.id)}
                        className="px-2.5 py-1.5 rounded-lg bg-rose-500 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        Confirm
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-2 py-1.5 rounded-lg border border-white/10 text-[11px] text-slate-400 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => setConfirmDeleteId(detail.id)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-[11px] font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer disabled:opacity-50"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete
                    </button>
                  )}
                </div>
              </div>

              {/* Thread */}
              <div className="flex-1 space-y-3 max-h-[300px] overflow-y-auto pr-1">
                {(Array.isArray(detail.thread) && detail.thread.length > 0 ? detail.thread : [detail]).map((m) => {
                  const isOut = m.direction === 'outbound'
                  const badge = DELIVERY_BADGE[m.delivery_status] || DELIVERY_BADGE.received
                  return (
                    <div
                      key={m.id}
                      className={`rounded-2xl border p-3.5 text-xs ${
                        isOut
                          ? 'border-amber-400/25 bg-amber-400/10 text-amber-50 ml-6'
                          : 'border-white/[0.08] bg-[#0a0c0f] text-slate-100 mr-4'
                      }`}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 text-[10.5px]">
                        <span className="font-bold text-slate-300">
                          {isOut ? 'JDLX Support Team' : (m.from_name || m.from_email)}
                        </span>
                        <div className="flex items-center gap-1.5">
                          <span className={`px-2 py-0.5 rounded-full border font-bold text-[9.5px] uppercase ${badge.cls}`}>
                            {badge.label}
                          </span>
                          <span className="text-slate-500">{formatUnix(m.created_at)}</span>
                        </div>
                      </div>
                      <p className="whitespace-pre-wrap break-words leading-relaxed break-words">{m.body_text}</p>
                    </div>
                  )
                })}
              </div>

              {/* Reply box */}
              <form onSubmit={handleReply} className="space-y-2 pt-3 border-t border-white/10">
                <textarea
                  maxLength={20000} disabled={saving} value={replyText}
                  onChange={(e) => setReplyText(e.target.value)}
                  rows={3}
                  placeholder={
                    setup?.outbound_configured
                      ? `Reply to ${replyRecipient}…`
                      : `Draft a logged reply for ${replyRecipient} (configure Resend/SMTP to send externally)…`
                  }
                  className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-amber-500 focus:outline-none resize-none"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-500">
                    {setup?.outbound_configured
                      ? `Sends via ${String(setup.outbound_provider).toUpperCase()}`
                      : 'No outbound keys set — saves as draft log'}
                  </span>
                  <button
                    type="submit"
                    disabled={saving || !replyText.trim()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black transition cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{setup?.outbound_configured ? 'Send Reply' : 'Save Reply Log'}</span>
                  </button>
                </div>
              </form>
            </div>
          )}
        </div>
      </div>

      {/* Compose / Log Modal */}
      {composeOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => !saving && setComposeOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-2xl border border-white/10 bg-[#0f1114] p-5 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-black text-white">Compose or Log Email</h3>
              <button
                type="button"
                onClick={() => !saving && setComposeOpen(false)}
                aria-label="Close modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                disabled={saving} onClick={() => setComposeMode('outbound')}
                className={`py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                  composeMode === 'outbound'
                    ? 'border-amber-400/50 bg-amber-400/15 text-amber-300'
                    : 'border-white/10 bg-white/[0.03] text-slate-400'
                }`}
              >
                Send / Outbound
              </button>
              <button
                type="button"
                disabled={saving} onClick={() => setComposeMode('inbound')}
                className={`py-2 rounded-xl border text-xs font-bold cursor-pointer ${
                  composeMode === 'inbound'
                    ? 'border-amber-400/50 bg-amber-400/15 text-amber-300'
                    : 'border-white/10 bg-white/[0.03] text-slate-400'
                }`}
              >
                Log Received Email
              </button>
            </div>

            <form onSubmit={handleComposeSubmit} className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-400 mb-1">
                    {composeMode === 'outbound' ? 'To email' : 'From email'}
                  </label>
                  <input
                    type="email"
                    required
                    disabled={saving} maxLength={254} value={composeEmail}
                    onChange={(e) => setComposeEmail(e.target.value)}
                    placeholder="user@example.com"
                    className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                {composeMode === 'inbound' ? (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">Sender name (optional)</label>
                    <input
                      type="text"
                      disabled={saving} maxLength={120} value={composeName}
                      onChange={(e) => setComposeName(e.target.value)}
                      placeholder="Full name"
                      className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    />
                  </div>
                ) : (
                  <div>
                    <label className="block text-[11px] font-bold text-slate-400 mb-1">Category</label>
                    <select
                      disabled={saving} value={composeCategory}
                      onChange={(e) => setComposeCategory(e.target.value)}
                      className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                    >
                      {CATEGORIES.filter((c) => c.id).map((c) => (
                        <option key={c.id} value={c.id}>{c.label}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {composeMode === 'inbound' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-400 mb-1">Category</label>
                  <select
                    disabled={saving} value={composeCategory}
                    onChange={(e) => setComposeCategory(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                  >
                    {CATEGORIES.filter((c) => c.id).map((c) => (
                      <option key={c.id} value={c.id}>{c.label}</option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Subject</label>
                <input
                  type="text"
                  required
                  disabled={saving} maxLength={200} value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Email subject"
                  className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Message</label>
                <textarea
                  required
                  rows={5}
                  disabled={saving} maxLength={20000} value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  placeholder="Paste or type email content…"
                  className="w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white focus:border-amber-500 focus:outline-none resize-none"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => !saving && setComposeOpen(false)}
                  className="px-3.5 py-2 rounded-xl border border-white/10 text-xs font-bold text-slate-300 hover:bg-white/5 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black cursor-pointer disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  <span>
                    {composeMode === 'outbound'
                      ? (setup?.outbound_configured ? 'Send Email' : 'Save Draft Log')
                      : 'Log Email'}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
