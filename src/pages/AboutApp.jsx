import { useEffect, useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore } from '../store/useChatStore'
import { isCapacitorNative } from '../config'
import { PLAY_LISTING, IS_PLAY_BUILD } from '../utils/androidDistribution'
import { ArrowLeft, Info, ShieldCheck, Smartphone, RefreshCw, Sparkles, MessageSquare, Phone, Users, Smile, Clock, Bell, Lock, Search, Star, Pin, Image, UserPlus, QrCode, Trash2, EyeOff, Link2, Flag, Timer, History, Sparkle, MapPin, Music2, Headphones, Youtube } from 'lucide-react'
import toast from 'react-hot-toast'
import ChatAdSlot, { AdDebugBadge, PlayAdPreference, useChatAds } from '../components/ChatAdSlot'
import AdStatus from '../components/AdStatus'
import { CHAT_WEBSITE, CHAT_WEBSITE_HOST, DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'
import { isMonetagInPageEnabledForDocument } from '../utils/monetagInPage'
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

const FEATURE_GROUPS = [
  {
    title: 'Chats & Groups',
    items: [
      { Icon: MessageSquare, title: 'Direct & group chats', desc: 'One-to-one and group conversations with replies, reactions and message editing.' },
      { Icon: Image, title: 'Photos, videos & files', desc: 'Share photos, videos, documents and voice notes. Supported direct chats encrypt photos and videos before upload.' },
      { Icon: Clock, title: 'Disappearing messages', desc: 'Set a timer so messages in a chat disappear automatically after a set time.' },
      { Icon: Search, title: 'Search & unread filter', desc: 'Find messages quickly, filter unread chats, and keep drafts while you type.' },
      { Icon: Pin, title: 'Pinned chats', desc: 'Keep your most important conversations at the top of the chat list.' },
      { Icon: Star, title: 'Starred messages', desc: 'Save messages you want to find again later.' },
    ],
  },
  {
    title: 'Calls',
    items: [
      { Icon: Phone, title: 'Voice & video calls', desc: 'Call friends directly over the internet, with an incoming-call screen and speaker switch.' },
      { Icon: History, title: 'Call history', desc: 'See your recent calls and missed calls in one place.' },
    ],
  },
  {
    title: 'Friends & Sharing',
    items: [
      { Icon: UserPlus, title: 'Friend requests & contacts', desc: 'Send friend requests and optionally sync your phone contacts to find people on JDLX Chat.' },
      { Icon: MapPin, title: 'Location & live location', desc: 'Share a place or live location for 15 minutes, 1 hour or 8 hours in a chat, and stop sharing at any time.' },
      { Icon: Users, title: 'Status updates', desc: 'Post a status for your friends that expires after 24 hours.' },
      { Icon: Smile, title: 'Daily mood & Mood Connect', desc: 'Choose a mood at the start of your day and share it with the friends you choose.' },
      { Icon: Sparkles, title: 'Memories', desc: 'Keep personal moments and memories protected in your account.' },
      { Icon: Timer, title: 'Secret message capsules', desc: 'Schedule encrypted messages that unlock only at the time you choose.' },
      { Icon: Bell, title: 'JDLX Reconnect', desc: 'Optional gentle reminders to reconnect with friends you have not talked to in a while.' },
      { Icon: Sparkles, title: 'JDLX Buddy (2.5D companion)', desc: 'Optional local Buffy companion with real-physics play, wall-peek entrances, rope/ladder climbing, Vibe dance routines, contextual tips and customizable outfits — no AI or extra backend.' },
    ],
  },
  {
    title: 'Vibe & Music',
    items: [
      { Icon: Music2, title: 'Vibe music catalogue', desc: 'Browse licensed tracks, queue songs and save favourites on this device when Vibe is enabled.' },
      { Icon: Headphones, title: 'Listen Together & Vibe Together', desc: 'Listen in sync with a room or with one friend in a direct chat, with roles and playback controls.' },
      { Icon: Smile, title: 'Songs on profiles, moods & stories', desc: 'Add a song to your profile, daily mood or 24-hour music story for the audience you choose.' },
      { Icon: MessageSquare, title: 'Share music in chats', desc: 'Share a licensed track to an existing chat with an optional note when music sharing is enabled.' },
      { Icon: Youtube, title: 'YouTube tracks', desc: 'Play supported videos in the embedded YouTube player. Playback is handled by YouTube under Google’s terms.' },
    ],
  },
  {
    title: 'Privacy & Security',
    items: [
      { Icon: Lock, title: 'Chat encryption', desc: 'Direct chats using device keys protect message text end to end. Group and legacy chats can use a server-provided secret.' },
      { Icon: QrCode, title: 'QR & safety number check', desc: 'Verify a friend with their QR code or 60-digit safety number.' },
      { Icon: ShieldCheck, title: 'App lock', desc: 'Protect the app with a PIN and biometric unlock.' },
      { Icon: EyeOff, title: 'Ghost mode', desc: 'Hide your online status, last seen, read receipts and typing indicator. These settings work both ways.' },
      { Icon: Image, title: 'Screenshot protection', desc: 'Ask the app to mask chats in screenshots and recent-app previews on supported devices.' },
      { Icon: Link2, title: 'Privacy Shield', desc: 'Get a warning before you open an unknown or suspicious link.' },
      { Icon: Flag, title: 'Block & report', desc: 'Report a received message, block or report a contact, or raise a group or status concern through Help & Support.' },
      { Icon: Trash2, title: 'Delete account anytime', desc: 'Delete your account and personal data from the app or the website.' },
    ],
  },
]

export default function AboutApp() {
  const navigate = useNavigate()
  const { officialChatName, officialChatLogo, supportEmail, resolvedChatTheme, inCall } = useChatStore(useShallow((state) => ({
    officialChatName: state.officialChatName,
    officialChatLogo: state.officialChatLogo,
    supportEmail: state.supportEmail,
    inCall: Boolean(state.activeCall),
    resolvedChatTheme: state.resolvedChatTheme
  })))

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || APP_NAME
  const contactEmail = supportEmail || DEFAULT_SUPPORT_EMAIL
  const isNativeApk = isCapacitorNative()

  // Monetag In-Page Push stays on the isolated /sponsored.html page only.
  // This build signal is absent by default (and always in the APK), so this
  // link renders nothing unless the production switch is deliberately on.
  const [monetagInPageEnabled] = useState(
    () => !isNativeApk && isMonetagInPageEnabledForDocument(document, window.location?.origin),
  )

  // The manager selects a mobile Android banner or a website sponsored link.
  // Both respect the banner and master switches as well as the call state.
  useChatAds({ placement: 'about_page', eligible: !inCall, dark: !isLight, banner: true, native: false })

  const [installedInfo, setInstalledInfo] = useState(() => ({
    versionName: BUNDLED_APK_FALLBACK.versionName,
    versionCode: BUNDLED_APK_FALLBACK.versionCode,
  }))
  const [apkUpdate, setApkUpdate] = useState(() => getApkUpdateSnapshot())

  useEffect(() => {
    let active = true
    const unsubscribe = IS_PLAY_BUILD ? null : subscribeApkUpdate(setApkUpdate)
    getInstalledApkInfo().then((info) => {
      if (active && info) setInstalledInfo(info)
    })
    return () => {
      active = false
      unsubscribe?.()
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
            onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate('/chat'))}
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
                    <img src={officialChatLogo || '/logo192.png'} alt="" className="w-6 h-6 object-contain" />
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
                      {isNativeApk ? 'Android' : 'Web / PWA'}
                    </span>
                  </div>
                  {IS_PLAY_BUILD && (
                    <div className="flex items-center justify-between mt-2 pt-2 border-t border-dashed border-current/15 text-[11px]">
                      <span>App updates</span>
                      <a href={PLAY_LISTING} target="_blank" rel="noopener noreferrer"
                         className="py-1 font-semibold text-amber-600 dark:text-amber-400">
                        Open Google Play
                      </a>
                    </div>
                  )}
                  {isNativeApk && !IS_PLAY_BUILD && (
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
                  {IS_PLAY_BUILD && <PlayAdPreference />}
                  {isNativeApk && <AdStatus isLight={isLight} />}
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
                {chatBrandName} is a private, standalone messenger for encrypted chats, group conversations, voice and video calls, status updates, moods, location sharing, Vibe music and the optional JDLX Buddy companion.
              </p>
              <p className={`text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                JDLX Chat is for ages 13 and up. Users under 18 need parental or guardian permission and supervision. Voice notes, documents, group media, older messages and live-location updates may be readable on our servers. Vibe music features depend on licences and remote switches and may include licensed tracks or embedded YouTube playback. Read our Privacy Policy for full details.
              </p>
            </section>

            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Sparkle className="h-3.5 w-3.5 shrink-0" />
                <span>Features</span>
              </p>
              <div className="space-y-4">
                {FEATURE_GROUPS.map((group) => (
                  <div key={group.title} className="space-y-2">
                    <p className={`text-[11px] font-semibold uppercase tracking-wide ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                      {group.title}
                    </p>
                    <ul className="space-y-2">
                      {group.items.map(({ Icon, title, desc }) => (
                        <li key={title} className="flex items-start gap-2.5">
                          <span className={`mt-0.5 shrink-0 w-7 h-7 rounded-lg border flex items-center justify-center ${
                            isLight ? 'border-slate-200 bg-white text-amber-700' : 'border-white/10 bg-[#14171b] text-amber-400'
                          }`}>
                            <Icon className="h-3.5 w-3.5" />
                          </span>
                          <span className="min-w-0">
                            <span className={`block text-[12.5px] font-semibold leading-tight ${isLight ? 'text-slate-800' : 'text-zinc-100'}`}>
                              {title}
                            </span>
                            <span className={`block text-[11.5px] leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                              {desc}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))}
              </div>
            </section>

            <section className="space-y-3">
              <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
                isLight ? 'text-amber-700' : 'text-amber-400'
              }`}>
                <Smartphone className="h-3.5 w-3.5 shrink-0" />
                <span>Developer</span>
              </p>
              <dl className={`space-y-1.5 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-medium">Developer</dt>
                  <dd>JDLX Official</dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-medium">Website</dt>
                  <dd className="min-w-0 break-all text-right">
                    <a href={CHAT_WEBSITE} target="_blank" rel="noopener noreferrer"
                      className="text-amber-500 underline underline-offset-2 hover:text-amber-400">
                      {CHAT_WEBSITE}
                    </a>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-medium">Support</dt>
                  <dd>
                    <a href={`${CHAT_WEBSITE}/support`} target="_blank" rel="noopener noreferrer"
                      className="text-amber-500 underline underline-offset-2 hover:text-amber-400">
                      {CHAT_WEBSITE_HOST}
                    </a>
                  </dd>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <dt className="font-medium">Support Email</dt>
                  <dd className="min-w-0 break-all text-right">
                    <a href={`mailto:${contactEmail}`}
                      className="text-amber-500 underline underline-offset-2 hover:text-amber-400">
                      {contactEmail}
                    </a>
                  </dd>
                </div>
              </dl>
            </section>

            <section className={`pt-4 border-t space-y-2 ${isLight ? 'border-slate-100' : 'border-white/[0.05]'}`}>
              <p className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                {chatBrandName} · Private standalone messenger · Updated 31 December 2026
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
                  Privacy Policy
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
                  Child Safety &amp; Parent Help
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

            {monetagInPageEnabled && (
              <p className={`border-t pt-3 text-[11px] leading-relaxed ${isLight ? 'border-slate-100 text-slate-500' : 'border-white/[0.05] text-zinc-500'}`}>
                <a
                  href="/sponsored.html"
                  className={`font-semibold underline underline-offset-2 ${isLight ? 'text-amber-700 hover:text-amber-600' : 'text-amber-400 hover:text-amber-300'}`}
                >
                  Sponsored offers
                </a>
                {' '}are shown by Monetag on a separate public page. JDLX Chat stays ad-free inside chats and sign-in screens.
              </p>
            )}
          </div>
        </main>
      </div>
      {isNativeApk && <AdDebugBadge />}
    </div>
  )
}
