import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore } from '../store/useChatStore'
import { isCapacitorNative } from '../config'
import { ArrowLeft, Info, ShieldCheck, Smartphone, Code, RefreshCw, Sparkles } from 'lucide-react'
import toast from 'react-hot-toast'
import ChatAdSlot, { useChatAds } from '../components/ChatAdSlot'
import {
  BUNDLED_APK_FALLBACK,
  checkForApkUpdate,
  getApkUpdateSnapshot,
  getInstalledApkInfo,
  openApkUpdateDetails,
  subscribeApkUpdate,
} from '../utils/apkUpdateHelper'

const APP_NAME = 'JDLX Chat'
const APP_ID = 'in.jdlxmobile.chat'
const DEVELOPER = 'JDLX Mobile'
const WEBSITE = 'https://jdlxmobile.in'
const SUPPORT_EMAIL = 'support@jdlxmobile.in'

export default function AboutApp() {
  const navigate = useNavigate()
  const { officialChatName, resolvedChatTheme } = useChatStore(useShallow((state) => ({
    officialChatName: state.officialChatName,
    resolvedChatTheme: state.resolvedChatTheme
  })))

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || APP_NAME
  const isNativeApk = isCapacitorNative()

  // Start.io banner on this public info page only (Android app, mobile
  // viewport, remote kill-switch — all enforced by the ad manager). The
  // reserved spacer at the end of the scroll content keeps the last
  // sections from sitting under the anchored banner.
  useChatAds({ placement: 'about_page', eligible: true, dark: !isLight, banner: true, native: false })

  const [copied, setCopied] = useState('')
  const [installedInfo, setInstalledInfo] = useState(() => ({
    versionName: BUNDLED_APK_FALLBACK.versionName,
    versionCode: BUNDLED_APK_FALLBACK.versionCode,
  }))
  const [apkUpdate, setApkUpdate] = useState(() => getApkUpdateSnapshot())

  useEffect(() => {
    let active = true
    const unsubscribe = subscribeApkUpdate(setApkUpdate)
    getInstalledApkInfo().then((info) => {
      if (active && info) setInstalledInfo(info)
    })
    return () => {
      active = false
      unsubscribe()
    }
  }, [])

  const handleManualUpdateCheck = async () => {
    if (apkUpdate.available && apkUpdate.release) {
      openApkUpdateDetails()
      return
    }
    const next = await checkForApkUpdate({ force: true, allowWebCheck: true })
    if (next.available && next.release) {
      openApkUpdateDetails()
      return
    }
    if (next.error) {
      toast.error(next.error)
      return
    }
    toast.success(`You are on the latest version (v${next.installed?.versionName || installedInfo.versionName})`)
  }

  const handleCopy = async (text) => {
    try {
      await navigator.clipboard?.writeText?.(text)
      setCopied(text)
      toast.success('Copied to clipboard')
      setTimeout(() => setCopied(''), 2000)
    } catch {
      toast.error('Could not copy automatically')
    }
  }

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
            onClick={() => navigate(-1)}
            aria-label="Go back"
            className={`ui-icon-btn h-9 w-9 border rounded-full flex items-center justify-center transition-colors ${
              isLight ? 'border-slate-200 bg-white text-slate-700 shadow-xs' : 'border-white/10 bg-[#14171b] text-zinc-200'
            }`}
          >
            <ArrowLeft className="h-5 w-5" />
          </button>
          <div className="flex min-w-0 items-center gap-2.5">
            <div className={`h-9 w-9 shrink-0 overflow-hidden rounded-full border ${isLight ? 'border-slate-200 bg-white shadow-sm' : 'border-white/10 bg-[#14171b]'}`}>
              <img src="/logo192.png" alt="" className="h-full w-full object-contain" />
            </div>
            <div className="min-w-0">
              <p className={`truncate text-[14px] font-semibold leading-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
                About {chatBrandName}
              </p>
              <p className={`mt-0.5 flex items-center gap-1 text-[10.5px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                <Info className="h-2.5 w-2.5 shrink-0 text-amber-500" />
                <span>App information</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-3.5 sm:px-6 pb-[env(safe-area-inset-bottom)]">
        <main className="flex w-full flex-1 flex-col pt-4 sm:pt-6 pb-4 sm:pb-8">
          <div className={`space-y-6 ${
            isLight ? 'bg-white/50 rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-sm shadow-slate-200/60' : 'bg-[#0f1114]/80 rounded-2xl p-4 sm:p-6 border border-white/[0.08] shadow-2xl backdrop-blur-sm'
          }`}>
            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                <span>App Identity</span>
              </p>
              <div className="space-y-2.5">
                <div className="flex items-start gap-3">
                  <div className={`shrink-0 w-10 h-10 rounded-xl border flex items-center justify-center ${
                    isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-[#14171b]'
                  }`}>
                    <img src="/logo192.png" alt="" className="w-6 h-6 object-contain" />
                  </div>
                  <div className="min-w-0">
                    <p className={`font-semibold leading-tight ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      {chatBrandName}
                    </p>
                    <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      {APP_ID}
                    </p>
                  </div>
                </div>
                <div className={`pt-2 border-t ${isLight ? 'border-slate-100' : 'border-white/[0.05]'}`}>
                  <div className="flex justify-between items-center text-[11px]">
                    <span className={`${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>Version</span>
                    <span className={`font-mono font-medium ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      v{installedInfo.versionName}{isNativeApk && installedInfo.versionCode ? ` (Build ${installedInfo.versionCode})` : ''}
                    </span>
                  </div>
                  <div className="flex justify-between items-center mt-1 text-[11px]">
                    <span className={`${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>Platform</span>
                    <span className={`font-medium ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      {isNativeApk ? 'Android (Capacitor)' : 'Web / PWA'}
                    </span>
                  </div>
                  {isNativeApk && (
                    <div className={`flex justify-between items-center mt-2 pt-2 border-t border-dashed text-[11px] ${
                      isLight ? 'border-slate-200/80' : 'border-white/[0.06]'
                    }`}>
                      <span className={`${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>APK Updates</span>
                      <button
                        type="button"
                        disabled={apkUpdate.checking}
                        onClick={handleManualUpdateCheck}
                        className={`inline-flex items-center gap-1.5 font-semibold cursor-pointer transition disabled:opacity-60 ${
                          apkUpdate.available
                            ? 'text-amber-500 hover:text-amber-400'
                            : isLight
                              ? 'text-slate-700 hover:text-amber-700'
                              : 'text-zinc-300 hover:text-amber-400'
                        }`}
                      >
                        {apkUpdate.available ? (
                          <>
                            <Sparkles className="h-3 w-3 shrink-0" />
                            <span>v{apkUpdate.release?.versionName} Ready · View What&apos;s New</span>
                          </>
                        ) : (
                          <>
                            <RefreshCw className={`h-3 w-3 shrink-0 ${apkUpdate.checking ? 'animate-spin' : ''}`} />
                            <span>{apkUpdate.checking ? 'Checking…' : 'Check for updates'}</span>
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Info className="h-3.5 w-3.5 shrink-0" />
                <span>About</span>
              </p>
              <p className={`text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                {chatBrandName} is a private, standalone messenger built for secure one-to-one conversations.
                Messages are end-to-end encrypted so only you and the recipient can read them. Your identity and
                chat data are completely separate from the JDLX storefront.
              </p>
            </section>

            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                <span>Developer</span>
              </p>
              <div className="space-y-1.5">
                <div className={`flex items-center gap-2 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  <span className="font-medium">Developer</span>
                  <span className="ml-auto">{DEVELOPER}</span>
                </div>
                <div className={`flex items-center gap-2 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  <span className="font-medium">Website</span>
                  <a
                    href={WEBSITE}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`underline underline-offset-2 hover:underline transition-colors text-amber-500 hover:text-amber-400`}
                  >
                    {WEBSITE}
                  </a>
                </div>
                <div className={`flex items-center gap-2 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  <span className="font-medium">Support</span>
                  <button
                    type="button"
                    onClick={() => handleCopy(SUPPORT_EMAIL)}
                    className={`flex items-center gap-1 underline underline-offset-2 hover:underline transition-colors text-amber-500 hover:text-amber-400`}
                  >
                    {SUPPORT_EMAIL}
                    {copied === SUPPORT_EMAIL && (
                      <span className="text-[10px] text-emerald-500 ml-1">Copied</span>
                    )}
                  </button>
                </div>
              </div>
            </section>

            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Code className="h-3.5 w-3.5 shrink-0" />
                <span>Built With</span>
              </p>
              <div className="flex flex-wrap gap-2 text-[11px]">
                <span className={`px-2 py-1 rounded border ${isLight ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-white/[0.1] bg-white/[0.05] text-zinc-400'}`}>
                  React 19
                </span>
                <span className={`px-2 py-1 rounded border ${isLight ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-white/[0.1] bg-white/[0.05] text-zinc-400'}`}>
                  Capacitor 8
                </span>
                <span className={`px-2 py-1 rounded border ${isLight ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-white/[0.1] bg-white/[0.05] text-zinc-400'}`}>
                  Vite 7
                </span>
                <span className={`px-2 py-1 rounded border ${isLight ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-white/[0.1] bg-white/[0.05] text-zinc-400'}`}>
                  Zustand
                </span>
                <span className={`px-2 py-1 rounded border ${isLight ? 'border-slate-200 bg-slate-100 text-slate-600' : 'border-white/[0.1] bg-white/[0.05] text-zinc-400'}`}>
                  Tailwind 4
                </span>
              </div>
            </section>

            <section className={`pt-4 border-t space-y-2 ${isLight ? 'border-slate-100' : 'border-white/[0.05]'}`}>
              <p className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                {chatBrandName} · Private standalone messenger
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-[10px]">
                <Link
                  to="/terms"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Terms
                </Link>
                <Link
                  to="/privacy"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Privacy
                </Link>
                <Link
                  to="/support"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Help &amp; Support
                </Link>
                <Link
                  to="/grievance"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Grievance
                </Link>
                <Link
                  to="/child-safety"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Child Safety
                </Link>
                <Link
                  to="/account-deletion-policy"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-500 hover:text-white'}`}
                >
                  Data Deletion
                </Link>
                <Link
                  to="/delete-account"
                  className={`underline underline-offset-2 hover:underline transition-colors ${isLight ? 'text-rose-500 hover:text-rose-700' : 'text-rose-400 hover:text-rose-300'}`}
                >
                  Delete Account
                </Link>
              </div>
            </section>

            <ChatAdSlot />
          </div>
        </main>
      </div>
    </div>
  )
}
