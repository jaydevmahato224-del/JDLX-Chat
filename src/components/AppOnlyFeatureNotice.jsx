import { Download, Smartphone, X } from 'lucide-react'
import { useEffect } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { APP_ONLY_MESSAGE, getAppDownloadUrl } from '../utils/platformCapabilities'
import { useChatStore } from '../store/useChatStore'

/**
 * Reusable Webapp -> Android APK fallback prompt.
 *
 * Shown whenever a user tries an APK-native capability on the website/webapp
 * (e.g. lock-screen notification quick actions, hardware FLAG_SECURE shield,
 * or Walkie-Talkie background PTT).
 */
export default function AppOnlyFeatureNotice({
  open = false,
  eyebrow = 'Android App Required',
  featureTitle = 'App Exclusive Feature',
  message = APP_ONLY_MESSAGE,
  detail = '',
  onClose,
  isLight = false,
  inline = false,
}) {
  const trackInnovationEvent = useChatStore((s) => s.trackInnovationEvent)
  const dialogRef = useDialogA11y(Boolean(open && !inline), onClose)
  const apkUrl = getAppDownloadUrl()

  useEffect(() => {
    if (open) {
      trackInnovationEvent('platform_gate', 'app_only_prompt_shown')
    }
  }, [open, trackInnovationEvent])

  if (!open) return null

  if (inline) {
    return (
      <div
        role="note"
        className={`rounded-2xl border p-3.5 flex items-start gap-3 ${
          isLight
            ? 'bg-amber-50/90 border-amber-200 text-amber-950'
            : 'bg-amber-500/10 border-amber-500/25 text-amber-100'
        }`}
      >
        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
          isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-500/20 text-[#facc15]'
        }`}>
          <Smartphone className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="text-xs font-black tracking-tight">{featureTitle}</p>
          <p className={`text-[11px] leading-relaxed ${isLight ? 'text-amber-900/90' : 'text-zinc-300'}`}>
            {message}
          </p>
          {detail && (
            <p className={`text-[10px] ${isLight ? 'text-amber-800/80' : 'text-zinc-400'}`}>
              {detail}
            </p>
          )}
          <div className="pt-0.5 flex flex-wrap items-center gap-2">
            <a
              href={apkUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-[11px] font-black shadow-xs active:scale-95 transition-transform"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download JDLX Chat App</span>
            </a>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div
      className="fixed inset-0 z-[10050] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-only-title"
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-sm rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl max-h-[90dvh] flex flex-col overflow-hidden ${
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
          onClick={onClose}
          aria-label="Close notice"
          className={`ui-icon-btn h-8 w-8 absolute top-4 right-4 ${
            isLight ? 'text-slate-500' : 'text-zinc-400'
          }`}
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3 pr-6">
          <div className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 border ${
            isLight
              ? 'bg-amber-50 border-amber-200 text-amber-700'
              : 'bg-amber-500/15 border-amber-500/30 text-[#facc15]'
          }`}>
            <Smartphone className="w-5 h-5" />
          </div>
          <div className="space-y-1">
            <span className="inline-block text-[10px] font-black uppercase tracking-wider text-amber-500">
              {eyebrow}
            </span>
            <h3 id="app-only-title" className="text-base font-black leading-snug">
              {featureTitle}
            </h3>
          </div>
        </div>

        <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
          {message}
        </p>

        {detail && (
          <p className={`text-[11px] rounded-xl p-2.5 border ${
            isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-white/[0.04] border-white/[0.07] text-zinc-400'
          }`}>
            {detail}
          </p>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            onClick={onClose}
            className={`flex-1 py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer ${
              isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                : 'bg-[#1c1d24] hover:bg-[#252730] border-white/10 text-zinc-300'
            }`}
          >
            Got it
          </button>
          <a
            href={apkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 py-2.5 px-3 rounded-xl text-xs font-black bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5 active:scale-95 transition-transform"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Get APK</span>
          </a>
        </div>
        </div>
      </div>
    </div>
  )
}
