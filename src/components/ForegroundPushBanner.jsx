import { memo, useState } from 'react'
import { Loader2, Send, X } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'
import { getNotificationToneClasses } from '../utils/notificationCenterHelpers'
import NotificationCategoryIcon from './NotificationVisuals'

const ForegroundPushBanner = memo(function ForegroundPushBanner({
  toastInstance,
  title,
  body,
  meta,
  isLight,
  canQuickReply = false,
  onQuickReply,
  onHoldToast,
  onOpen,
  onDismiss,
}) {
  const [replyText, setReplyText] = useState('')
  const [sendingReply, setSendingReply] = useState(false)
  const tone = getNotificationToneClasses(meta.tone, isLight)
  const visible = toastInstance ? toastInstance.visible : true

  const handleReplySubmit = async (e) => {
    e.preventDefault()
    e.stopPropagation()
    const trimmed = replyText.trim()
    if (!trimmed || sendingReply || !onQuickReply) return
    triggerHaptic('light')
    setSendingReply(true)
    try {
      const ok = await onQuickReply(trimmed)
      if (ok !== false) {
        setReplyText('')
        onDismiss?.()
      }
    } finally {
      setSendingReply(false)
    }
  }

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ pointerEvents: 'auto' }}
      className={`w-full max-w-[380px] transition-all duration-200 ${
        visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 -translate-y-2 scale-95'
      }`}
    >
      <div
        onClick={() => {
          triggerHaptic('light')
          onDismiss?.()
          onOpen?.()
        }}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            triggerHaptic('light')
            onDismiss?.()
            onOpen?.()
          }
        }}
        role="button"
        tabIndex={0}
        className={`relative rounded-2xl border p-3 shadow-2xl backdrop-blur-2xl cursor-pointer select-none transition-transform active:scale-[0.99] ${
          isLight
            ? 'bg-white/95 border-slate-200/90 text-slate-900 shadow-slate-900/15'
            : 'bg-[#14171d]/95 border-white/12 text-white shadow-black/80'
        }`}
      >
        <div className="flex items-start gap-3">
          <div className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${tone.iconWrap}`}>
            <NotificationCategoryIcon category={meta.category} subType={meta.subType} className="w-4 h-4" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <span className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {title || 'JDLX Chat'}
              </span>
              <span className={`text-[10px] font-medium shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                now
              </span>
            </div>

            {body && (
              <p className={`mt-0.5 text-xs leading-snug line-clamp-2 ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                {body}
              </p>
            )}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              triggerHaptic('light')
              onDismiss?.()
            }}
            aria-label="Dismiss notification"
            title="Dismiss"
            className={`p-1 rounded-lg shrink-0 transition-colors cursor-pointer ${
              isLight ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-700' : 'text-zinc-500 hover:bg-white/10 hover:text-white'
            }`}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {canQuickReply && onQuickReply && (
          <form
            onSubmit={handleReplySubmit}
            onClick={(e) => e.stopPropagation()}
            className="mt-2.5 flex items-center gap-1.5"
          >
            <input
              type="text"
              value={replyText}
              onFocus={() => onHoldToast?.()}
              onChange={(e) => {
                onHoldToast?.()
                setReplyText(e.target.value)
              }}
              onKeyDown={(e) => e.stopPropagation()}
              placeholder="Reply quickly…"
              aria-label={`Quick reply to ${title || 'chat'}`}
              disabled={sendingReply}
              className={`flex-1 min-w-0 rounded-xl border px-2.5 py-1.5 text-xs focus:outline-none transition ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-amber-400'
                  : 'bg-[#1c1f27] border-white/10 text-white placeholder:text-zinc-500 focus:border-[#facc15]/60'
              }`}
            />
            <button
              type="submit"
              disabled={!replyText.trim() || sendingReply}
              aria-label="Send quick reply"
              className="h-7 w-7 rounded-xl bg-[#facc15] text-[#171204] flex items-center justify-center shrink-0 transition hover:brightness-105 active:scale-95 disabled:opacity-40 cursor-pointer"
            >
              {sendingReply ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Send className="w-3.5 h-3.5" />
              )}
            </button>
          </form>
        )}
      </div>
    </div>
  )
})

export default ForegroundPushBanner
