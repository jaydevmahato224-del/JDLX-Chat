import { memo } from 'react'
import { ChevronRight, X } from 'lucide-react'
import { triggerHaptic } from '../utils/haptics'
import { getNotificationToneClasses } from '../utils/notificationCenterHelpers'
import NotificationCategoryIcon from './NotificationVisuals'

const ForegroundPushBanner = memo(function ForegroundPushBanner({
  toastInstance,
  title,
  body,
  meta,
  isLight,
  onOpen,
  onDismiss,
}) {
  const tone = getNotificationToneClasses(meta.tone, isLight)
  const visible = toastInstance ? toastInstance.visible : true

  return (
    <div
      role="status"
      aria-live="polite"
      style={{ pointerEvents: 'auto' }}
      className={`w-full max-w-[390px] transition-all duration-200 ${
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
        className={`group relative overflow-hidden rounded-2xl border p-3 shadow-2xl backdrop-blur-2xl cursor-pointer select-none transition-transform active:scale-[0.985] ${
          isLight
            ? 'bg-white/95 border-slate-200/90 text-slate-900 shadow-slate-900/15'
            : 'bg-[#14171d]/95 border-white/12 text-white shadow-black/80'
        }`}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[1.5px] bg-gradient-to-r from-transparent via-amber-400/70 to-transparent"
        />
        <div className="flex items-start gap-3">
          <div className={`relative w-10 h-10 rounded-xl border flex items-center justify-center shrink-0 ring-4 ${tone.iconWrap} ${tone.accentRing}`}>
            <NotificationCategoryIcon category={meta.category} subType={meta.subType} className="w-[18px] h-[18px]" />
            <span className={`absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full ring-2 ${tone.dot} ${
              isLight ? 'ring-white' : 'ring-[#14171d]'
            }`} />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className={`text-xs font-black truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {title || 'JDLX Chat'}
                </span>
                <span className={`text-[9px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded-md border shrink-0 ${tone.badge}`}>
                  {meta.badge}
                </span>
              </div>
              <span className={`text-[10px] font-semibold shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                now
              </span>
            </div>

            {body && (
              <p className={`mt-0.5 text-[11.5px] leading-snug line-clamp-2 ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                {body}
              </p>
            )}

            <div className="mt-1.5 flex items-center justify-between gap-2">
              <span className={`inline-flex items-center gap-0.5 text-[10.5px] font-bold ${tone.cta}`}>
                <span>{meta.cta}</span>
                <ChevronRight className="w-3 h-3 group-hover:translate-x-0.5 transition-transform" />
              </span>
            </div>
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
      </div>
    </div>
  )
})

export default ForegroundPushBanner
