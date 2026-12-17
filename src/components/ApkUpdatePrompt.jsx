import { useEffect } from 'react'
import {
  CheckCircle2,
  ChevronRight,
  Download,
  Loader2,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  backdropMotionClass,
  modalMotionClass,
  useAnimatedPresence,
} from '../hooks/useAnimatedPresence'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { useChatStore } from '../store/useChatStore'
import { pauseAdsForDialog } from '../utils/adManager'
import {
  closeApkUpdateDetails,
  dismissApkUpdateBanner,
  formatApkSizeMb,
  openApkUpdateDetails,
  triggerApkDownload,
} from '../utils/apkUpdateHelper'

function formatReleaseDate(iso) {
  if (!iso) return ''
  try {
    const dt = new Date(iso)
    if (Number.isNaN(dt.getTime())) return ''
    return dt.toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    })
  } catch {
    return ''
  }
}

export default function ApkUpdatePrompt({ apkState, activeCall, isDark }) {
  const officialChatLogo = useChatStore((s) => s.officialChatLogo)
  const isAvailable = Boolean(apkState?.available && apkState?.release)
  const detailsOpen = Boolean(isAvailable && apkState?.detailsOpen)
  const showBanner = Boolean(isAvailable && !apkState?.bannerDismissed && !activeCall && !detailsOpen)

  const presence = useAnimatedPresence(detailsOpen, 220)
  useEffect(() => presence.mounted ? pauseAdsForDialog() : undefined, [presence.mounted])
  const dialogRef = useDialogA11y(detailsOpen, closeApkUpdateDetails)

  useEffect(() => {
    if (!detailsOpen) return undefined
    return registerNativeBackHandler(() => {
      closeApkUpdateDetails()
      return true
    })
  }, [detailsOpen])

  const release = apkState?.release
  const installed = apkState?.installed
  const sizeLabel = formatApkSizeMb(release?.sizeBytes)
  const releaseDate = formatReleaseDate(release?.releasedAt)
  const highlights = Array.isArray(release?.highlights) ? release.highlights : []
  const improvementsCountLabel =
    highlights.length > 0
      ? `${highlights.length} improvement${highlights.length === 1 ? '' : 's'}`
      : 'Latest improvements'

  const handleDownload = async () => {
    const res = await triggerApkDownload(release)
    if (res?.started) {
      toast.success(
        res.method === 'native_download_manager'
          ? `${res.verified ? 'Verified ' : ''}Downloading ${res.filename}… Open the notification when done to install.`
          : res.verified
            ? `Verified SHA-256 & saving ${res.filename}…`
            : `Opening APK download for v${release?.versionName}…`,
        { id: 'apk-update-download', duration: 4500 }
      )
    } else if (res?.error) {
      toast.error(res.error, { id: 'apk-update-download-err' })
    }
  }

  return (
    <>
      {showBanner && (
        <div
          role="region"
          aria-label="APK update available"
          style={{ top: 'max(0.75rem, env(safe-area-inset-top, 0px))' }}
          className="chat-update-banner fixed inset-x-0 z-[9999997] flex justify-center px-3 pointer-events-none"
        >
          <div
            className={`pointer-events-auto flex w-full max-w-md items-center gap-1.5 rounded-2xl border p-1.5 shadow-2xl backdrop-blur-xl transition-all ${
              isDark
                ? 'bg-[#14171b]/95 border-amber-500/40 text-zinc-100 shadow-black/80'
                : 'bg-white/95 border-amber-400/55 text-slate-900 shadow-slate-300/60'
            }`}
          >
            <button
              type="button"
              onClick={openApkUpdateDetails}
              aria-label={`New APK update v${release.versionName} available. Tap to view improvements.`}
              className="flex min-w-0 flex-1 items-center gap-2.5 rounded-xl px-2 py-1 text-left transition hover:bg-amber-500/10 active:scale-[0.99] cursor-pointer"
            >
              <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-400/20 text-amber-500">
                <Sparkles className="h-4 w-4" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <p className="truncate text-xs font-bold leading-tight">
                    Update Available · v{release.versionName}
                  </p>
                </div>
                <p className={`truncate text-[11px] leading-tight mt-0.5 ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                  {improvementsCountLabel} · Tap to view what&apos;s new
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-xl bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-[#171204]">
                <span>What&apos;s New</span>
                <ChevronRight className="h-3.5 w-3.5" />
              </span>
            </button>

            {!apkState?.forceUpdate && (
              <button
                type="button"
                onClick={dismissApkUpdateBanner}
                aria-label="Dismiss APK update banner"
                title="Later"
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl transition cursor-pointer ${
                  isDark
                    ? 'text-zinc-400 hover:bg-white/10 hover:text-white'
                    : 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>
      )}

      {presence.mounted && release && (
        <div
          onClick={closeApkUpdateDetails}
          className={`fixed inset-0 z-[9999999] flex items-center justify-center overflow-y-auto bg-black/65 p-3.5 pb-[max(1rem,env(safe-area-inset-bottom,0px))] backdrop-blur-sm ${backdropMotionClass(presence.isClosing)}`}
        >
          <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-labelledby="apk-update-modal-title"
            onClick={(e) => e.stopPropagation()}
            className={`ui-card flex w-full max-w-md max-h-[88dvh] flex-col overflow-hidden origin-center ${modalMotionClass(presence.isClosing)} ${
              isDark
                ? 'border-white/[0.1] bg-[#0f1114] text-white'
                : 'border-slate-200 bg-white text-slate-900'
            }`}
          >
            {/* Header */}
            <div className={`flex items-start justify-between gap-3 border-b px-5 py-4 ${
              isDark ? 'border-white/[0.08]' : 'border-slate-100'
            }`}>
              <div className="flex min-w-0 items-center gap-3">
                <div className={`h-11 w-11 shrink-0 overflow-hidden rounded-2xl border p-1.5 ${
                  isDark ? 'border-amber-500/30 bg-[#16191e]' : 'border-amber-300/70 bg-amber-50'
                }`}>
                  <img src={officialChatLogo || '/logo192.png'} alt="" className="h-full w-full object-contain" />
                </div>
                <div className="min-w-0">
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-[0.14em] ${
                    isDark ? 'text-amber-400' : 'text-amber-700'
                  }`}>
                    <Sparkles className="h-3 w-3" />
                    <span>New Android APK Release</span>
                  </span>
                  <h2 id="apk-update-modal-title" className="truncate text-base font-bold leading-snug">
                    JDLX Chat v{release.versionName}
                  </h2>
                  <p className={`mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] ${
                    isDark ? 'text-zinc-400' : 'text-slate-500'
                  }`}>
                    <span>
                      Installed: v{installed?.versionName || '1.0.0'} → v{release.versionName}
                    </span>
                    {release.versionCode > 0 && <span>· Build #{release.versionCode}</span>}
                    {sizeLabel && <span>· {sizeLabel}</span>}
                    {releaseDate && <span>· {releaseDate}</span>}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={closeApkUpdateDetails}
                aria-label="Close update details"
                className={`ui-icon-btn h-8 w-8 shrink-0 ${
                  isDark ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
                }`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 overscroll-contain">
              {(release.releaseTitle || release.summary) && (
                <div className={`rounded-2xl border p-3.5 ${
                  isDark
                    ? 'border-amber-500/20 bg-amber-500/[0.06]'
                    : 'border-amber-200 bg-amber-50/70'
                }`}>
                  {release.releaseTitle && (
                    <p className={`text-xs font-bold ${isDark ? 'text-amber-300' : 'text-amber-900'}`}>
                      {release.releaseTitle}
                    </p>
                  )}
                  {release.summary && (
                    <p className={`mt-1 text-xs leading-relaxed ${isDark ? 'text-zinc-300' : 'text-slate-700'}`}>
                      {release.summary}
                    </p>
                  )}
                </div>
              )}

              <div className="space-y-2.5">
                <p className={`text-[11px] font-bold uppercase tracking-[0.12em] ${
                  isDark ? 'text-zinc-400' : 'text-slate-500'
                }`}>
                  What&apos;s Improved
                </p>

                {highlights.length > 0 ? (
                  <ul className="space-y-2.5">
                    {highlights.map((item, idx) => (
                      <li
                        key={`${item.title}-${idx}`}
                        className={`rounded-2xl border p-3 ${
                          isDark
                            ? 'border-white/[0.07] bg-[#14171b]'
                            : 'border-slate-200/80 bg-slate-50/70'
                        }`}
                      >
                        <div className="flex items-start gap-2.5">
                          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold leading-snug">{item.title}</span>
                              {item.category && (
                                <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  isDark
                                    ? 'bg-white/[0.07] text-zinc-300'
                                    : 'bg-slate-200/80 text-slate-700'
                                }`}>
                                  {item.category}
                                </span>
                              )}
                            </div>
                            {item.description && (
                              <p className={`mt-1 text-[11.5px] leading-relaxed ${
                                isDark ? 'text-zinc-400' : 'text-slate-600'
                              }`}>
                                {item.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
                    Includes stability improvements, bug fixes, and performance upgrades.
                  </p>
                )}
              </div>

              <div className={`flex items-start gap-2 rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed ${
                isDark
                  ? 'border-white/[0.06] bg-white/[0.02] text-zinc-400'
                  : 'border-slate-200 bg-slate-50 text-slate-600'
              }`}>
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" />
                <span>
                  Updating over your existing app preserves all chats and settings. Tap the Android download notification once finished to install.
                </span>
              </div>

              {apkState?.error && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-400">
                  {apkState.error}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className={`flex flex-wrap items-center justify-end gap-2.5 border-t px-5 py-3.5 ${
              isDark ? 'border-white/[0.08] bg-[#0c0e11]' : 'border-slate-100 bg-slate-50/70'
            }`}>
              {!apkState?.forceUpdate && (
                <button
                  type="button"
                  onClick={dismissApkUpdateBanner}
                  className="ui-btn ui-btn-secondary text-xs px-4 py-2 min-h-[40px]"
                >
                  Later
                </button>
              )}
              <button
                type="button"
                disabled={Boolean(apkState?.downloading)}
                onClick={handleDownload}
                className="ui-btn ui-btn-primary flex-1 sm:flex-none text-xs px-4 py-2 min-h-[40px]"
              >
                {apkState?.downloading ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Starting Download…</span>
                  </>
                ) : (
                  <>
                    <Download className="h-4 w-4" />
                    <span>
                      {apkState?.downloadStarted
                        ? `Download Again (v${release.versionName})`
                        : `Update Now (v${release.versionName})`}
                    </span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
