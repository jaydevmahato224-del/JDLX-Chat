import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useNavigate } from 'react-router-dom'
import toast, { Toaster } from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore } from './store/useChatStore'
import { useGroupCallStore } from './store/useGroupCallStore'
import { useStatusUpload } from './store/statusUpload'
import { chatRestoreBlocked, hasChatSessionHint, hasStoredChatSessionHint, maybeKeepChatSessionAlive } from './utils/apiFetch'
import { SESSION_HINT_KEY } from './utils/authSessionHelpers'
import { initChatNativePush, syncChatPushToken } from './utils/nativePush'
import { readNotificationPreviewPref, readPushPausedPref } from './utils/accountPrefsStorage'
import { configureNativeCalls, clearNativeCalls, syncNativeFullScreenCallUi } from './utils/callNative'
import { isFullScreenCallUiEnabled, isLockScreenCallEnabled } from './utils/callUiPreference'
import { ensureStartupPermissions } from './utils/appPermissions'
import { installGlobalMobileKeyboardViewportFix } from './utils/mobileKeyboardHelper'
import { initNativePlugins, syncNativeTheme } from './utils/nativePlugins'
import { initDeepLinkHandler } from './utils/deepLink'
import { useNotificationTaps } from './hooks/useNotificationTaps'
import { flushPendingNativeCrashes, initSentry } from './utils/sentry'
import { initOfflineQueue } from './utils/offlineQueue'
import {
  applySwUpdate,
  dismissSwUpdate,
  registerUpdateSafetyReader,
  subscribeSwUpdate,
} from './utils/pwaUpdateHelper'
import {
  checkForApkUpdate,
  getApkUpdateSnapshot,
  subscribeApkUpdate,
} from './utils/apkUpdateHelper'
import { API_BASE_URL, isCapacitorNative } from './config'
import {
  decideNativeBackAction,
  dispatchRegisteredNativeBackHandlers,
} from './utils/nativeBackHandler'
import ApkUpdatePrompt from './components/ApkUpdatePrompt'
import { IS_PLAY_BUILD } from './utils/androidDistribution'
import LaunchSplashScreen from './components/LaunchSplashScreen'
import RouteBuddyHost from './components/buddy/RouteBuddyHost'
import './components/buddy/buddy.css'
import PageLoader, { CircularSpinner } from './components/CircularLoader'
import { initAds, setAdsRoute } from './utils/adManager'
import { isVibePathname, isWorkspaceRoute, resolveDefaultHomeRoute } from './vibe/vibeNavHelpers'
import {
  SPLASH_EXIT_DURATION_MS,
  SPLASH_MAX_HOLD_MS,
  SPLASH_MIN_DURATION_MS,
  resolveSplashStatusText,
  shouldBypassSplashDelay,
} from './utils/splashHelpers'

// Keeps the centralized ad manager's route in sync so ads can only ever
// appear on allowlisted routes (chat list / about) and are hidden
// immediately on navigation to login, chats, calls, or any other screen.
function AdsRouteSync() {
  const location = useLocation()
  useEffect(() => {
    setAdsRoute(location.pathname)
  }, [location.pathname])
  return null
}

// Route-level code splitting: the login screen no longer downloads the ~10k-line
// chat screen (and QRCode/emoji/lightbox code) before the user is authenticated.
const ChatLogin = lazy(() => import('./pages/ChatLogin'))
const ChatConversation = lazy(() => import('./pages/ChatConversation'))
const RecoveryPinModal = lazy(() => import('./components/RecoveryPinModal'))
const BirthdayWishModal = lazy(() => import('./components/BirthdayWishModal'))
const BirthdaySetupModal = lazy(() => import('./components/BirthdaySetupModal'))
const TermsAndConditions = lazy(() => import('./pages/TermsAndConditions'))
const AboutApp = lazy(() => import('./pages/AboutApp'))
const PrivacyPolicy = lazy(() => import('./pages/PrivacyPolicy'))
const GrievanceRedressal = lazy(() => import('./pages/GrievanceRedressal'))
const ChildSafety = lazy(() => import('./pages/ChildSafety'))
const AccountDeletionPolicy = lazy(() => import('./pages/AccountDeletionPolicy'))
const DeleteAccount = lazy(() => import('./pages/DeleteAccount'))
const SupportCenter = lazy(() => import('./pages/SupportCenter'))

function BirthdayDialogs(props) {
  const { pathname } = useLocation()
  if (!isWorkspaceRoute(pathname)) return null
  return (
    <>
      <BirthdayWishModal {...props} />
      <BirthdaySetupModal {...props} />
    </>
  )
}

// Router transitions can keep the previous route visible while a chunk loads.
// After a redirect from "/" that would leave only an empty <Navigate />.
// Keep /chat and /vibe under one boundary key so switching tabs never remounts
// ChatConversation (preserving scroll, search, drafts, and live sockets).
function RouteBoundary({ fallback, children }) {
  const { pathname } = useLocation()
  const boundaryKey = isWorkspaceRoute(pathname) ? '/__workspace__' : pathname
  return <Suspense key={boundaryKey} fallback={fallback}>{children}</Suspense>
}

// Persistent authenticated host for /chat and /vibe. Mounted alongside <Routes>
// so route swaps between Chats and Vibe update only the `isVibeRoute` prop.
function WorkspaceHost({
  isChatAuthed,
  termsAccepted,
  maintenanceEnabled,
  sessionReconnectPending,
  chatUserId,
  notificationTap,
  queueNotificationTap,
  maintenanceScreen,
  sessionReconnectScreen,
}) {
  const { pathname } = useLocation()
  if (!isWorkspaceRoute(pathname)) {
    if (notificationTap && isChatAuthed && termsAccepted && !maintenanceEnabled && pathname !== '/') {
      return <Navigate to={notificationTap.home || '/chat'} replace />
    }
    return null
  }
  if (isChatAuthed) {
    if (!termsAccepted) return <Navigate to="/terms" replace />
    if (maintenanceEnabled) return maintenanceScreen
    if (notificationTap?.launch && notificationTap.home && pathname !== notificationTap.home) {
      return <Navigate to={notificationTap.home} replace />
    }
    return <ChatConversation key={chatUserId} isVibeRoute={isVibePathname(pathname)}
      notificationTap={notificationTap} queueNotificationTap={queueNotificationTap} />
  }
  if (sessionReconnectPending) {
    return maintenanceEnabled ? maintenanceScreen : sessionReconnectScreen
  }
  return <Navigate to="/login" replace />
}

// Handles Android hardware Back across all routes while honoring screen-level
// interceptors (open calls, modals, drawers, chat view) in LIFO order.
function NativeBackHandler({ isChatAuthed, termsAccepted }) {
  const location = useLocation()
  const navigate = useNavigate()
  const stateRef = useRef({
    pathname: location.pathname,
    search: location.search,
    navigate,
    isChatAuthed,
    termsAccepted,
  })
  stateRef.current = {
    pathname: location.pathname,
    search: location.search,
    navigate,
    isChatAuthed,
    termsAccepted,
  }

  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    let listener = null
    let active = true

    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        const handle = await App.addListener('backButton', (event) => {
          const cur = stateRef.current
          const handlerOutcome = dispatchRegisteredNativeBackHandlers(event)
          const rawIdx = typeof window !== 'undefined' ? window.history?.state?.idx : null
          const historyIdx = typeof rawIdx === 'number' && Number.isFinite(rawIdx) ? rawIdx : null
          const groupState = useGroupCallStore.getState()
          const hasActiveCall = Boolean(
            useChatStore.getState().activeCall || groupState?.session || groupState?.incoming
          )
          const action = decideNativeBackAction({
            pathname: cur.pathname,
            search: cur.search,
            canGoBack: Boolean(event?.canGoBack),
            historyIdx,
            isChatAuthed: cur.isChatAuthed,
            termsAccepted: cur.termsAccepted,
            hasActiveCall,
            handlerOutcome,
          })
          if (action.type === 'noop') return
          if (action.type === 'background') {
            App.minimizeApp?.().catch(() => {})
            return
          }
          if (action.type === 'back') {
            cur.navigate(-1)
            return
          }
          if (action.type === 'replace') {
            cur.navigate(action.to, { replace: true })
            return
          }
          if (action.type === 'exit') {
            App.exitApp()
          }
        })
        if (!active) {
          handle.remove().catch(() => {})
        } else {
          listener = handle
        }
      } catch (e) {
        console.warn('Android back handler unavailable:', e)
      }
    })()

    return () => {
      active = false
      if (listener) {
        listener.remove().catch(() => {})
      }
    }
  }, [])

  return null
}

// Standalone Official Chat — routes only exist for this app; the JDLX Store is
// a separate frontend (external link back to the store opens a new tab).
function App() {
  const {
    chatToken,
    chatUser,
    offlineSession,
    authHydrating,
    sessionReconnectPending,
    hydrateChatSession,
    chatLogout,
    resolvedChatTheme,
    setSystemPrefersDark,
    fetchChatBranding,
    officialChatLogo,
    maintenanceEnabled,
    maintenanceMessage,
    initRealtimeAuth,
    termsAccepted,
    activeCall,
    sending,
  } = useChatStore(useShallow((state) => state))
  const groupCallActive = useGroupCallStore((s) => Boolean(s.session || s.incoming))
  const hasAnyActiveCall = Boolean(activeCall || groupCallActive)
  const [swUpdate, setSwUpdate] = useState({ available: false, applying: false })
  const [apkUpdate, setApkUpdate] = useState(() => getApkUpdateSnapshot())
  const [retryingSession, setRetryingSession] = useState(false)
  const [checkingMaintenance, setCheckingMaintenance] = useState(false)
  const [reconnectAttempt, setReconnectAttempt] = useState(0)
  const [confirmReconnectSignOut, setConfirmReconnectSignOut] = useState(false)

  // Branded cold-start launch splash (separate from the circular in-app loader).
  // Bypasses on active calls, OAuth callbacks, legal docs, and reduced motion.
  const [splashPhase, setSplashPhase] = useState(() => {
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const loc = typeof window !== 'undefined' ? window.location : null
    return shouldBypassSplashDelay({
      isActiveCall: Boolean(useChatStore.getState().activeCall),
      pathname: loc?.pathname,
      search: loc?.search,
      hash: loc?.hash,
      prefersReducedMotion,
    })
      ? 'done'
      : 'visible'
  })
  const [splashMinReady, setSplashMinReady] = useState(
    () => splashPhase === 'done' || SPLASH_MIN_DURATION_MS <= 0
  )
  const [splashMaxReached, setSplashMaxReached] = useState(false)

  useEffect(() => {
    if (activeCall && splashPhase !== 'done') {
      setSplashPhase('done')
    }
  }, [activeCall, splashPhase])

  useEffect(() => {
    if (splashPhase !== 'visible') return undefined
    const minTimer = SPLASH_MIN_DURATION_MS > 0
      ? setTimeout(() => setSplashMinReady(true), SPLASH_MIN_DURATION_MS)
      : null
    const maxTimer = setTimeout(() => setSplashMaxReached(true), SPLASH_MAX_HOLD_MS)
    return () => {
      if (minTimer) clearTimeout(minTimer)
      clearTimeout(maxTimer)
    }
  }, [splashPhase])

  useEffect(() => {
    if (splashPhase !== 'visible') return undefined
    if (!splashMinReady) return undefined
    if (authHydrating && !splashMaxReached) return undefined
    setSplashPhase('exiting')
    return undefined
  }, [splashPhase, splashMinReady, authHydrating, splashMaxReached])

  useEffect(() => {
    if (splashPhase !== 'exiting') return undefined
    const exitTimer = setTimeout(() => setSplashPhase('done'), SPLASH_EXIT_DURATION_MS)
    return () => clearTimeout(exitTimer)
  }, [splashPhase])

  useEffect(() => {
    const unregisterSafety = registerUpdateSafetyReader(() => {
      const state = useChatStore.getState()
      const groupState = useGroupCallStore.getState()
      return {
        hasActiveCall: Boolean(state.activeCall || groupState?.session || groupState?.incoming),
        isSending: Boolean(state.sending) ||
          ['preparing', 'uploading', 'posting'].includes(useStatusUpload.getState().phase),
      }
    })
    const unsubscribeSw = subscribeSwUpdate(setSwUpdate)
    const unsubscribeApk = IS_PLAY_BUILD ? null : subscribeApkUpdate(setApkUpdate)
    return () => {
      unsubscribeSw()
      unsubscribeApk?.()
      unregisterSafety()
    }
  }, [])

  // Check for native Android APK updates on startup, resume, and reconnect
  // without blocking initial render or interrupting calls.
  useEffect(() => {
    if (IS_PLAY_BUILD || !isCapacitorNative()) return undefined
    const startupTimer = setTimeout(() => {
      checkForApkUpdate().catch(() => {})
    }, 1800)

    const onVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        checkForApkUpdate().catch(() => {})
      }
    }
    const onOnline = () => {
      checkForApkUpdate().catch(() => {})
    }

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('online', onOnline)

    let appStateHandle = null
    let mounted = true
    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        const handle = await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) checkForApkUpdate().catch(() => {})
        })
        if (mounted) appStateHandle = handle
        else handle.remove().catch(() => {})
      } catch {
        /* ignore if plugin unavailable */
      }
    })()

    return () => {
      mounted = false
      clearTimeout(startupTimer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('online', onOnline)
      if (appStateHandle) appStateHandle.remove().catch(() => {})
    }
  }, [])

  // Restore in-memory access token from HttpOnly refresh cookie (or migrate
  // legacy localStorage tokens once) on initial boot.
  useEffect(() => {
    hydrateChatSession()
  }, [hydrateChatSession])

  // Warm the landing route chunk in parallel with auth hydration so /chat (or /login)
  // doesn't hit a second splash waterfall once authHydrating clears.
  useEffect(() => {
    const path = typeof window !== 'undefined'
      ? String(window.location.pathname || '/').toLowerCase()
      : '/'
    if (hasChatSessionHint()) {
      import('./pages/ChatConversation').catch(() => {})
    } else if (path === '/' || path === '/login' || path === '/chat/login' || path === '/chat/invite') {
      import('./pages/ChatLogin').catch(() => {})
    }
  }, [])

  // Recover session automatically when connectivity returns, app resumes, or
  // while waiting on a transient launch failure (never force-logout on offline/5xx).
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const tryRecover = () => {
      const st = useChatStore.getState()
      if (!st.chatToken && !chatRestoreBlocked() && (hasChatSessionHint() || isCapacitorNative())) {
        st.hydrateChatSession()
      } else if (st.chatToken) {
        maybeKeepChatSessionAlive().catch(() => {})
      }
    }
    const handleVisibility = () => {
      if (typeof document !== 'undefined' && !document.hidden) tryRecover()
    }
    const keepAliveTimer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) {
        maybeKeepChatSessionAlive().catch(() => {})
      }
    }, 60 * 60 * 1000)
    window.addEventListener('online', tryRecover)
    document.addEventListener('visibilitychange', handleVisibility)
    return () => {
      clearInterval(keepAliveTimer)
      window.removeEventListener('online', tryRecover)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [])

  useEffect(() => {
    if (!sessionReconnectPending) {
      setConfirmReconnectSignOut(false)
      setReconnectAttempt(0)
    }
  }, [sessionReconnectPending])

  // Auto-retry must keep firing while pending, not once: a failed retry
  // leaves sessionReconnectPending=true (unchanged), so a one-shot timeout
  // keyed on that boolean never re-arms and the reconnect screen would sit
  // forever even after the backend/network recovers. Retries use capped
  // backoff (5s doubling to 30s). Count actual online retries and let
  // each finish before starting the next delay.
  useEffect(() => {
    if (!sessionReconnectPending || chatToken) return undefined
    let cancelled = false
    let timer = null
    let attempt = 0
    const schedule = () => {
      if (cancelled) return
      const delay = Math.min(5000 * 2 ** attempt, 30000)
      timer = setTimeout(async () => {
        if (cancelled) return
        if (typeof navigator === 'undefined' || navigator.onLine !== false) {
          attempt += 1
          setReconnectAttempt(attempt)
          if (await hydrateChatSession()) return
        }
        schedule()
      }, delay)
    }
    schedule()
    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
    }
  }, [sessionReconnectPending, chatToken, hydrateChatSession])

  // Cross-tab logout propagation (no tokens ever travel over BroadcastChannel).
  useEffect(() => {
    let channel = null
    const onLogout = () => {
      const state = useChatStore.getState()
      if (!hasStoredChatSessionHint() && (state.chatToken || state.authHydrating || state.sessionReconnectPending)) {
        chatLogout(false)
      }
    }
    const onStorage = event => {
      if (event.key === SESSION_HINT_KEY && event.newValue === '0') onLogout()
    }
    window.addEventListener('storage', onStorage)
    try {
      channel = new BroadcastChannel('jdlx_chat_auth')
      channel.onmessage = (event) => {
        if (event?.data?.type === 'logout') onLogout()
      }
    } catch {
      /* storage events still propagate logout */
    }
    return () => {
      window.removeEventListener('storage', onStorage)
      try {
        channel?.close()
      } catch {
        /* ignore */
      }
    }
  }, [chatLogout])

  // Load the official room branding once (Fetch official chat name & logo)
  useEffect(() => {
    fetchChatBranding()
  }, [fetchChatBranding])

  // While maintenance mode is on, poll branding so the app recovers on its
  // own within seconds of an admin switching it off (no manual reopen).
  useEffect(() => {
    if (!maintenanceEnabled) return undefined
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || !document.hidden) fetchChatBranding()
    }, 20000)
    return () => clearInterval(timer)
  }, [maintenanceEnabled, fetchChatBranding])

  // Start contact discovery and alerts only for a signed-in chat session.
  // The WebView asks for camera/mic when the user actually starts capture.
  useEffect(() => {
    if (!isCapacitorNative() || !chatToken || !chatUser?.id || !termsAccepted) return
    ensureStartupPermissions().catch(() => {})
  }, [chatToken, chatUser?.id, termsAccepted])

  // Initialize native Capacitor plugins (splash screen, status bar, keyboard).
  // Runs once on app open; no-op on web.
  useEffect(() => {
    if (!isCapacitorNative()) return
    initNativePlugins().catch(() => {})
  }, [])

  // Wire the ad manager's viewport/resume listeners. This does NOT
  // fetch the remote ads config or initialize the SDK — both happen lazily
  // on the first eligible screen (chat list / about), never at app start.
  useEffect(() => {
    initAds()
  }, [])

  // Initialize deep link handler (jdlxchat:// URLs).
  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    return initDeepLinkHandler()
  }, [])

  // Initialize Sentry crash reporting (no-op if VITE_SENTRY_DSN not set),
  // then forward any native Android crash reports saved on-device.
  // Both are fail-safe and never block or break startup.
  useEffect(() => {
    initSentry()
    flushPendingNativeCrashes().catch(() => {})
  }, [])

  // Initialize offline request queue — retries failed requests when back online.
  useEffect(() => initOfflineQueue(), [])

  // Private Realtime channels: fetch the short-lived Supabase JWT once per
  // session. No-op when VITE_SUPABASE_PRIVATE_CHANNELS is not enabled.
  useEffect(() => {
    if (!chatToken || !chatUser?.id) return undefined
    initRealtimeAuth().catch(() => {})
    return undefined
  }, [chatToken, chatUser?.id, initRealtimeAuth])

  // Native FCM registration (no-op on the web). The token is re-reported on
  // every login/account switch so pushes always target the current chat user.
  useEffect(() => {
    if (!chatToken || !chatUser?.id || !termsAccepted) return undefined
    let cancelled = false
    const uid = chatUser.id
    const isPaused = () =>
      readPushPausedPref(typeof localStorage !== 'undefined' ? localStorage : null, uid)
    if (!isPaused()) {
      initChatNativePush({ userId: uid }).then(() => {
        if (!cancelled) syncChatPushToken({ userId: uid })
      })
    }
    const onOnline = () => {
      if (!cancelled && !isPaused()) {
        initChatNativePush({ userId: uid }).then(() => {
          if (!cancelled) syncChatPushToken({ userId: uid })
        })
      }
    }
    window.addEventListener('online', onOnline)
    return () => {
      cancelled = true
      window.removeEventListener('online', onOnline)
    }
  }, [chatToken, chatUser?.id, termsAccepted])

  // The native incoming-call screen can answer/decline while the WebView is
  // dead, so keep the current token, API base, and UI preference synced natively.
  useEffect(() => {
    if (!isCapacitorNative()) return
    const fullScreenCallUi = isFullScreenCallUiEnabled()
    const lockScreenCall = isLockScreenCallEnabled()
    const notificationPreview = readNotificationPreviewPref(
      typeof localStorage !== 'undefined' ? localStorage : null,
      chatUser?.id
    )
    syncNativeFullScreenCallUi(fullScreenCallUi)
    if (chatToken) {
      configureNativeCalls({
        token: chatToken,
        userId: chatUser?.id,
        apiBaseUrl: API_BASE_URL,
        fullScreenCallUi,
        lockScreenCall,
        notificationPreview,
        // Keep the native incoming-call activity on the same theme as the
        // WebView (synced pref; the native screen defaults to dark).
        chatTheme: resolvedChatTheme === 'light' ? 'light' : 'dark',
      })
    } else {
      clearNativeCalls({ keepNicknameSnapshot: authHydrating })
    }
  }, [chatToken, chatUser?.id, authHydrating, resolvedChatTheme])

  // Follow the OS appearance while the saved preference is "system".
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const media = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => setSystemPrefersDark(media.matches)
    sync()
    if (typeof media.addEventListener === 'function') {
      media.addEventListener('change', sync)
      return () => media.removeEventListener('change', sync)
    }
    media.addListener(sync)
    return () => media.removeListener(sync)
  }, [setSystemPrefersDark])

  // Keep global visual-viewport vars synced on :root and keep non-composer text inputs
  // / textareas visible above the mobile soft keyboard across all modals & routes.
  useEffect(() => {
    document.documentElement.classList.toggle('jdlx-native-apk', isCapacitorNative())
    return installGlobalMobileKeyboardViewportFix()
  }, [])

  // Keep <html>/<body> & native status bar in sync for Bright/Dark variants.
  const lastAppearance = useRef(resolvedChatTheme)
  useLayoutEffect(() => {
    const root = document.documentElement
    const isDark = resolvedChatTheme === 'dark'
    // Arm the color transitions before the browser paints the new classes.
    // Avoid animating the initial appearance or leaving transitions on during chat.
    let timer
    if (lastAppearance.current !== resolvedChatTheme && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      root.classList.add('chat-theme-changing')
      timer = setTimeout(() => root.classList.remove('chat-theme-changing'), 360)
    }
    lastAppearance.current = resolvedChatTheme
    root.classList.toggle('dark', isDark)
    root.classList.toggle('light', !isDark)
    root.style.colorScheme = isDark ? 'dark' : 'light'
    document.body.classList.toggle('official-chat-dark', isDark)
    document.body.classList.toggle('light', !isDark)
    syncNativeTheme(isDark).catch(() => {})
    const metas = document.querySelectorAll('meta[name="theme-color"]')
    metas.forEach((m) => m.setAttribute('content', isDark ? '#090a0c' : '#f6f7f9'))
    const appleStatusMeta = document.querySelector('meta[name="apple-mobile-web-app-status-bar-style"]')
    if (appleStatusMeta) {
      appleStatusMeta.setAttribute('content', isDark ? 'black' : 'default')
    }
    return () => {
      clearTimeout(timer)
      root.classList.remove('chat-theme-changing')
    }
  }, [resolvedChatTheme])

  const isChatAuthed = Boolean(chatToken && chatUser)
  const canEnterWorkspace = Boolean(isChatAuthed || (offlineSession && chatUser))
  const { tap: notificationTap, queue: queueNotificationTap } = useNotificationTaps(
    chatUser?.id, authHydrating || sessionReconnectPending
  )
  const isDark = resolvedChatTheme === 'dark'
  const splashStatusText = resolveSplashStatusText({
    authHydrating,
    sessionReconnectPending,
    isNative: isCapacitorNative(),
  })
  const routeFallback = (
    <PageLoader
      isDark={isDark}
      label={
        sessionReconnectPending
          ? 'Reconnecting…'
          : authHydrating
            ? 'Checking session…'
            : 'Loading…'
      }
      allowRetry
    />
  )

  const sessionReconnectScreen = (
    <div
      role="status"
      aria-live="polite"
      aria-busy="true"
      className={`min-h-[100dvh] flex flex-col items-center justify-center gap-4 px-6 text-center ${
        isDark ? 'bg-[#090a0c] text-white' : 'bg-[#f6f7f9] text-slate-900'
      }`}
    >
      <CircularSpinner size="lg" tone="accent" isDark={isDark} />
      <div className="space-y-1 max-w-xs">
        <p className="text-sm font-semibold">Reconnecting your session…</p>
        <p className={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
          We can’t reach chat right now. We’ll retry automatically.
        </p>
        {reconnectAttempt > 0 && (
          <p className={`text-[11px] ${isDark ? 'text-zinc-500' : 'text-slate-400'}`}>
            Still trying… (attempt {reconnectAttempt})
          </p>
        )}
      </div>
      <div className="flex items-center gap-2.5 pt-1">
        <button
          type="button"
          disabled={retryingSession}
          onClick={async () => {
            setRetryingSession(true)
            try {
              await hydrateChatSession()
            } finally {
              setRetryingSession(false)
            }
          }}
          className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 text-xs px-4 py-2 min-h-[38px]"
        >
          {retryingSession && <CircularSpinner size="xs" tone="current" isDark={isDark} />}
          <span>{retryingSession ? 'Connecting…' : 'Retry now'}</span>
        </button>
        {!confirmReconnectSignOut ? (
          <button
            type="button"
            onClick={() => setConfirmReconnectSignOut(true)}
            className="ui-btn ui-btn-secondary text-xs px-4 py-2 min-h-[38px]"
          >
            Sign in again
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setConfirmReconnectSignOut(false)
              chatLogout(false, 'device')
            }}
            className="ui-btn text-xs px-4 py-2 min-h-[38px] bg-rose-500 text-white hover:bg-rose-600"
          >
            Confirm Sign Out
          </button>
        )}
      </div>
    </div>
  )

  // Panel maintenance mode gate. Only chat/auth surfaces are gated below;
  // legal and support pages stay reachable. (The admin panel is a separate
  // app on its own origin, so maintenance here never locks the operator out.)
  const maintenanceScreen = (
    <div
      role="status"
      aria-live="polite"
      className={`min-h-[100dvh] flex flex-col items-center justify-center gap-4 px-6 text-center ${
        isDark ? 'bg-[#090a0c] text-white' : 'bg-[#f6f7f9] text-slate-900'
      }`}
    >
      <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center overflow-hidden ${isDark ? 'border-white/10 bg-[#141519]' : 'border-slate-200 bg-white shadow-sm'}`}>
        <img src={officialChatLogo || '/logo192.png'} alt="" className="w-full h-full object-contain" />
      </div>
      <div className="space-y-1 max-w-xs">
        <p className="text-sm font-semibold">We&apos;re doing maintenance</p>
        <p className={`text-xs ${isDark ? 'text-zinc-400' : 'text-slate-500'}`}>
          {maintenanceMessage || 'JDLX Chat is temporarily down for maintenance. Please try again shortly.'}
        </p>
      </div>
      <button
        type="button"
        disabled={checkingMaintenance}
        onClick={async () => {
          setCheckingMaintenance(true)
          try {
            await fetchChatBranding()
          } finally {
            setCheckingMaintenance(false)
          }
        }}
        className="ui-btn ui-btn-primary inline-flex items-center gap-1.5 text-xs px-4 py-2 min-h-[38px] disabled:opacity-65"
      >
        {checkingMaintenance && <CircularSpinner size="xs" tone="current" isDark={isDark} />}
        <span>{checkingMaintenance ? 'Checking…' : 'Check again'}</span>
      </button>
    </div>
  )

  const gated = (element) => (maintenanceEnabled ? maintenanceScreen : element)

  return (
    <Router>
      <AdsRouteSync />
      <NativeBackHandler isChatAuthed={canEnterWorkspace} termsAccepted={termsAccepted} />
      {/* Chat-styled toast notifications */}
      <Toaster
        position="top-center"
        containerStyle={{
          zIndex: 9999999,
          top: 'max(0.75rem, env(safe-area-inset-top, 0px))'
        }}
        toastOptions={{
          duration: 3200,
          style: {
            background: isDark ? '#14171b' : '#ffffff',
            color: isDark ? '#f4f5f7' : '#101828',
            border: `1px solid ${isDark ? 'rgba(255,255,255,0.1)' : '#e4e7ec'}`,
            borderRadius: '12px',
            boxShadow: isDark ? '0 18px 40px -20px rgba(0,0,0,0.9)' : '0 16px 36px -22px rgba(16,24,40,0.35)',
            padding: '10px 14px',
            fontSize: '13px',
            fontWeight: 500,
            maxWidth: '400px'
          },
          success: { iconTheme: { primary: '#e0a92b', secondary: '#14171b' } },
          error: { iconTheme: { primary: '#dc2626', secondary: '#ffffff' } }
        }}
      />

      {authHydrating ? routeFallback : (
      <RouteBoundary fallback={routeFallback}>
      <WorkspaceHost
        isChatAuthed={canEnterWorkspace}
        termsAccepted={termsAccepted}
        maintenanceEnabled={maintenanceEnabled}
        sessionReconnectPending={sessionReconnectPending}
        chatUserId={chatUser?.id}
        notificationTap={notificationTap}
        queueNotificationTap={queueNotificationTap}
        maintenanceScreen={maintenanceScreen}
        sessionReconnectScreen={sessionReconnectScreen}
      />
      <Routes>
        {/* Direct Root Route: instant landing on /chat when logged in, without flashing /login */}
        <Route
          path="/"
          element={
            canEnterWorkspace ? (
              !termsAccepted ? <Navigate to="/terms" replace /> : <Navigate to={
                notificationTap?.home || (notificationTap?.roomId ? '/chat' : resolveDefaultHomeRoute(chatUser?.id))
              } replace />
            ) : sessionReconnectPending ? (
              maintenanceEnabled ? maintenanceScreen : sessionReconnectScreen
            ) : (
              <Navigate to="/login" replace />
            )
          }
        />

        <Route path="/login" element={gated(<ChatLogin />)} />
        {/* Alias kept for backend OAuth error redirects (/chat/login?error=...) */}
        <Route path="/chat/login" element={gated(<ChatLogin />)} />

        <Route path="/terms" element={<TermsAndConditions />} />
        <Route path="/about" element={<AboutApp />} />
        <Route path="/privacy" element={<PrivacyPolicy />} />
        <Route path="/grievance" element={<GrievanceRedressal />} />
        <Route path="/child-safety" element={<ChildSafety />} />
        <Route path="/account-deletion-policy" element={<AccountDeletionPolicy />} />
        <Route path="/delete-account" element={<DeleteAccount />} />
        <Route path="/support" element={<SupportCenter />} />

        {/* Rendered persistently by WorkspaceHost above to preserve chat state */}
        <Route path="/chat" element={null} />
        <Route path="/vibe" element={null} />

        {/* Invite entry (@username deep link lands here) — login page reads the
            ?ref= param itself */}
        <Route path="/chat/invite" element={gated(<ChatLogin />)} />

        {/* Admin panel lives in the standalone JDLX CHAT ADMIN PANEL app (admin-panel/) */}

        {/* Default → login */}
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </RouteBoundary>
      )}

      {/* Keep the consent screen usable before asking about recovery. */}
      {isChatAuthed && termsAccepted && (
        <Suspense fallback={null}>
          <RecoveryPinModal key={chatUser.id} />
          {!authHydrating && !maintenanceEnabled && (
            <BirthdayDialogs key={chatUser.id} user={chatUser} isLight={!isDark} suppressed={hasAnyActiveCall} />
          )}
        </Suspense>
      )}

      {/* Native Android APK update notification banner & changelog modal */}
      {!IS_PLAY_BUILD && <ApkUpdatePrompt apkState={apkUpdate} activeCall={hasAnyActiveCall} isDark={isDark} />}

      {/* Explicit, non-disruptive PWA update prompt (never interrupts calls, sends, or forms) */}
      {swUpdate.available && !hasAnyActiveCall && (
        <div
          role="status"
          aria-live="polite"
          style={{
            top: 'max(0.75rem, env(safe-area-inset-top, 0px))',
          }}
          className="chat-update-banner fixed inset-x-0 z-[9999998] flex justify-center px-3 pointer-events-none"
        >
          <div
            className={`pointer-events-auto flex items-center gap-2.5 rounded-2xl border px-3.5 py-2 shadow-2xl backdrop-blur-xl text-xs font-medium max-w-md ${
              isDark
                ? 'bg-[#14171b]/95 border-amber-500/35 text-zinc-100 shadow-black/80'
                : 'bg-white/95 border-slate-200 text-slate-900 shadow-slate-300/60'
            }`}
          >
            <span className="h-2 w-2 rounded-full bg-amber-400 shrink-0" />
            <span className="truncate">Update ready for JDLX Chat</span>
            <button
              type="button"
              disabled={swUpdate.applying || Boolean(sending)}
              onClick={() => {
                const res = applySwUpdate()
                if (!res.applied && (res.reason === 'active_call' || res.reason === 'sending')) {
                  toast('Wait for the call, message or status upload to finish before updating', { id: 'sw-update-busy' })
                }
              }}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-amber-400 px-2.5 py-1 text-[11px] font-bold text-[#171204] hover:bg-amber-300 active:scale-95 transition cursor-pointer disabled:opacity-60"
            >
              {swUpdate.applying && <CircularSpinner size="xs" tone="current" isDark={false} />}
              <span>{swUpdate.applying ? 'Updating…' : 'Update'}</span>
            </button>
            <button
              type="button"
              onClick={() => dismissSwUpdate()}
              aria-label="Dismiss update notification"
              className={`shrink-0 rounded-lg px-1.5 py-1 text-[11px] font-semibold cursor-pointer transition ${
                isDark ? 'text-zinc-400 hover:bg-white/10 hover:text-white' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
              }`}
            >
              Later
            </button>
          </div>
        </div>
      )}
      {splashPhase !== 'done' && (
        <LaunchSplashScreen
          isDark={isDark}
          isExiting={splashPhase === 'exiting'}
          statusText={splashStatusText}
        />
      )}
      <RouteBuddyHost
        userId={chatUser?.id ?? null}
        isLight={!isDark}
        suppressed={Boolean(splashPhase !== 'done' || authHydrating || maintenanceEnabled || hasAnyActiveCall)}
      />
    </Router>
  )
}

export default App
