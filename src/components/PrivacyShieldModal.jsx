import { useEffect, useState } from 'react'
import { Ban, ExternalLink, Flag, Loader2, ShieldAlert, ShieldCheck, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { inspectUrlLocally } from '../utils/privacyShield'
import { openSafeExternalUrl } from '../utils/platformCapabilities'
import { useChatStore } from '../store/useChatStore'

/**
 * Privacy Shield warning & confirmation modal shown before opening external links.
 *
 * - Never scans whole chats or uploads message text.
 * - Never promises any link is 100% safe; always explains uncertainty.
 */
export default function PrivacyShieldModal({
  url = '',
  roomId = null,
  senderId = null,
  senderName = '',
  serverCheckDisabled = false,
  onClose,
  isLight = false,
}) {
  const checkUrlSafety = useChatStore((s) => s.checkUrlSafety)
  const reportSuspiciousUrl = useChatStore((s) => s.reportSuspiciousUrl)
  const blockUser = useChatStore((s) => s.blockUser)
  const trackInnovationEvent = useChatStore((s) => s.trackInnovationEvent)
  const privacyShieldFlagOff = useChatStore((s) => s.featureFlags?.privacy_shield === false)
  const isServerDisabled = Boolean(serverCheckDisabled || privacyShieldFlagOff)

  const open = Boolean(url)
  const dialogRef = useDialogA11y(open, onClose)

  const [report, setReport] = useState(() => (url ? inspectUrlLocally(url) : null))
  const [loading, setLoading] = useState(false)
  const [externalConsented, setExternalConsented] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reported, setReported] = useState(false)
  const [blocking, setBlocking] = useState(false)

  useEffect(() => {
    if (!url) {
      setReport(null)
      setExternalConsented(false)
      setReported(false)
      return
    }
    let active = true
    setReport(inspectUrlLocally(url))
    setReported(false)
    if (isServerDisabled) {
      setLoading(false)
      return () => { active = false }
    }
    setLoading(true)
    checkUrlSafety(url, { externalLookupConsented: externalConsented })
      .then((serverData) => {
        if (active && serverData) setReport(serverData)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [url, externalConsented, checkUrlSafety, isServerDisabled])

  if (!open || !report) return null

  const isHigh = report.risk_level === 'high'
  const isCaution = report.risk_level === 'caution' || report.is_shortened

  const handleCancel = () => {
    trackInnovationEvent('privacy_shield', 'link_cancelled')
    onClose?.()
  }

  const handleOpenAnyway = async () => {
    trackInnovationEvent('privacy_shield', 'link_continued')
    await openSafeExternalUrl(report.url || url)
    onClose?.()
  }

  const handleReport = async () => {
    if (reporting || reported) return
    setReporting(true)
    const ok = await reportSuspiciousUrl(url, roomId, isHigh ? 'phishing' : 'suspicious_link')
    setReporting(false)
    if (ok) {
      setReported(true)
      toast.success('Link domain reported to Privacy Shield')
    } else {
      toast.error('Could not submit link report right now')
    }
  }

  const handleBlockSender = async () => {
    if (!senderId || blocking) return
    setBlocking(true)
    const ok = await blockUser(senderId)
    setBlocking(false)
    if (ok) {
      toast.success(`${senderName || 'Sender'} blocked`)
      onClose?.()
    } else {
      toast.error('Could not block user')
    }
  }

  return (
    <div
      className="fixed inset-0 z-[10040] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
      onClick={handleCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="privacy-shield-title"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-md rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#121318] border-white/10 text-white'
        }`}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-11 h-1 rounded-full bg-zinc-500/35" />
        </div>
        <div className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-5 space-y-4">
        <button
          type="button"
          onClick={handleCancel}
          aria-label="Cancel and stay in chat"
          className={`ui-icon-btn h-8 w-8 absolute top-4 right-4 ${
            isLight ? 'text-slate-500' : 'text-zinc-400'
          }`}
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3 pr-6">
          <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
            isHigh
              ? 'bg-rose-500/15 border-rose-500/35 text-rose-500'
              : isCaution
                ? 'bg-amber-500/15 border-amber-500/35 text-amber-500'
                : 'bg-sky-500/15 border-sky-500/30 text-sky-400'
          }`}>
            {isHigh || isCaution ? <ShieldAlert className="w-5 h-5" /> : <ShieldCheck className="w-5 h-5" />}
          </div>
          <div className="min-w-0 space-y-1">
            <span className={`inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full border ${
              isHigh
                ? 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                : isCaution
                  ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                  : 'bg-sky-500/15 text-sky-400 border-sky-500/30'
            }`}>
              {isHigh ? 'High Risk Link' : isCaution ? 'Caution • Verify Link' : 'External Link Check'}
            </span>
            <h3 id="privacy-shield-title" className="text-base font-black leading-snug">
              Privacy Shield Warning
            </h3>
          </div>
        </div>

        {/* Target domain + full URL preview */}
        <div className={`rounded-2xl border p-3 space-y-1 ${
          isLight ? 'bg-slate-50 border-slate-200' : 'bg-white/[0.03] border-white/[0.08]'
        }`}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-black font-mono truncate">
              {report.domain || 'Unknown host'}
            </span>
            {loading && <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-500 shrink-0" />}
          </div>
          <p className={`text-[11px] break-all line-clamp-2 ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            {report.url || url}
          </p>
        </div>

        {/* Flagged reasons */}
        {Array.isArray(report.reasons) && report.reasons.length > 0 && (
          <ul className={`rounded-2xl border p-3 space-y-1.5 text-[11px] ${
            isHigh
              ? 'bg-rose-500/10 border-rose-500/25 text-rose-200'
              : isLight
                ? 'bg-amber-50 border-amber-200 text-amber-950'
                : 'bg-amber-500/10 border-amber-500/25 text-amber-100'
          }`}>
            {report.reasons.map((reason, idx) => (
              <li key={idx} className="flex items-start gap-2 leading-snug">
                <span className="mt-0.5 text-[10px]">•</span>
                <span>{reason}</span>
              </li>
            ))}
          </ul>
        )}

        {/* Explicit uncertainty notice (never guarantees safety) */}
        <p className={`text-[11px] leading-relaxed rounded-xl p-2.5 border ${
          isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-white/[0.03] border-white/[0.07] text-zinc-400'
        }`}>
          {report.caution_notice}
          {isServerDisabled && (
            <span className="mt-1 block font-semibold text-amber-500">
              Note: Server-side link check is currently disabled; local URL inspection and confirmation remain active.
            </span>
          )}
        </p>

        {/* Optional external reputation lookup consent */}
        {report.external_lookup_available && !report.external_lookup_used && (
          <button
            type="button"
            onClick={() => setExternalConsented(true)}
            className={`w-full text-left text-[11px] rounded-xl border p-2.5 transition cursor-pointer ${
              isLight
                ? 'border-slate-200 hover:bg-slate-50 text-slate-700'
                : 'border-white/10 hover:bg-white/5 text-zinc-300'
            }`}
          >
            <span className="font-bold">Run external reputation lookup</span>
            <span className="block text-[10px] opacity-75">
              Only checks this domain/URL hash externally — your chat messages are never shared.
            </span>
          </button>
        )}

        {/* Primary safety choices */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            autoFocus
            onClick={handleCancel}
            className="flex-1 py-2.5 px-3 rounded-xl text-xs font-black bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-md shadow-amber-500/20 active:scale-95 transition-transform cursor-pointer"
          >
            Cancel (Stay Safe)
          </button>
          <button
            type="button"
            onClick={handleOpenAnyway}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 transition cursor-pointer ${
              isHigh
                ? 'border-rose-500/40 text-rose-400 hover:bg-rose-500/10'
                : isLight
                  ? 'border-slate-300 text-slate-700 hover:bg-slate-100'
                  : 'border-white/15 text-zinc-200 hover:bg-white/5'
            }`}
          >
            <span>Open Anyway</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Report / Block actions */}
        <div className="flex items-center justify-between gap-2 pt-1 border-t border-white/10">
          <button
            type="button"
            disabled={reporting || reported}
            onClick={handleReport}
            className={`text-[11px] font-bold inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
              reported
                ? 'text-emerald-400 cursor-default'
                : isLight
                  ? 'text-rose-700 hover:bg-rose-50'
                  : 'text-rose-400 hover:bg-rose-500/10'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            <span>{reported ? 'Reported' : reporting ? 'Reporting…' : 'Report Risky Link'}</span>
          </button>

          {senderId && (
            <button
              type="button"
              disabled={blocking}
              onClick={handleBlockSender}
              className={`text-[11px] font-bold inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg transition cursor-pointer ${
                isLight ? 'text-rose-700 hover:bg-rose-50' : 'text-rose-400 hover:bg-rose-500/10'
              }`}
            >
              <Ban className="w-3.5 h-3.5" />
              <span>{blocking ? 'Blocking…' : 'Block Sender'}</span>
            </button>
          )}
        </div>
        </div>
      </div>
    </div>
  )
}
