import { lazy, Suspense, useState, useEffect, useRef, useCallback } from 'react'
import { IS_ANDROID_BUILD, IS_PLAY_BUILD } from '../utils/androidDistribution'
import { resolveDefaultHomeRoute } from '../vibe/vibeNavHelpers'
import { useNavigate, Link, useSearchParams, useLocation } from 'react-router-dom'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  ShieldCheck,
  Lock,
  ArrowRight,
  ArrowLeft,
  AlertCircle,
  AtSign,
  User,
  X,
  Smartphone,
  Eye,
  EyeOff,
  Sun,
  Moon,
  Monitor,
  Mail,
  CheckCircle,
  XCircle,
  UserPlus,
  Users,
  LogIn,
  Loader2,
  Download,
  KeyRound,
  Check,
  Music2,
  PhoneCall,
  MessageCircle,
  Sparkles,
} from 'lucide-react'
import '../welcomeAuth.css'
import { useShallow } from 'zustand/react/shallow'
import { useChatStore } from '../store/useChatStore'
import { API_BASE_URL, isCapacitorNative } from '../config'
import { CHAT_WEBSITE } from '../utils/chatWebsite'
import { apiFetch, prepareChatSignIn } from '../utils/apiFetch'
import {
  authFailureMessage,
  executeAuthSubmission,
  mapOAuthErrorMessage,
  parseOAuthCallbackParams,
  sanitizeUsernameInput,
} from '../utils/authSessionHelpers'
import {
  GENDER_OPTIONS,
  getPasswordRequirements,
  getPasswordStrength,
  getPasswordPolicyError,
  normalizeIndianPhoneDigits,
  formatIndianPhone,
  getIdentifierType,
} from '../utils/loginFormHelpers'
import { useScreenProtection } from '../utils/screenProtection'
import { isIOSDevice, IOS_THEME_LOCK_NOTICE } from '../utils/platformCapabilities'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import AppOnlyFeatureNotice from '../components/AppOnlyFeatureNotice'
import GuardianHelp from '../components/GuardianHelp'
import toast from 'react-hot-toast'

const OAUTH_VERIFIER_KEY = 'jdlx_chat_oauth_verifier'
const OAUTH_WEB_VERIFIER_KEY = 'jdlx_chat_oauth_web_verifier'
const TermsAndConditions = lazy(() => import('./TermsAndConditions'))
const PrivacyPolicy = lazy(() => import('./PrivacyPolicy'))

function base64Url(bytes) {
  let binary = ''
  bytes.forEach((b) => { binary += String.fromCharCode(b) })
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function createPkcePair() {
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)))
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
  return { verifier, challenge: base64Url(new Uint8Array(digest)) }
}

async function exchangeOAuthHandoff(code, verifier) {
  const data = await executeAuthSubmission(
    apiFetch,
    '/chat/auth/exchange-handoff',
    { code, verifier },
    'Could not complete Google sign-in.',
    { retryOnTransient: false }
  )
  await prepareChatSignIn(data)
  return data
}

function parseGoogleTicket(ticket) {
  try {
    const part = String(ticket || '').split('.')[1] || ''
    const padded = part.replace(/-/g, '+').replace(/_/g, '/')
      .padEnd(Math.ceil(part.length / 4) * 4, '=')
    return JSON.parse(decodeURIComponent(escape(atob(padded))))
  } catch {
    return null
  }
}

// Read-only initial check so the very first frame after Google redirects back
// to /login?code=... renders the loading screen with zero flash of Welcome UI.
function hasPendingWebGoogleCodeExchange() {
  try {
    if (typeof window === 'undefined') return false
    const webVerifier = sessionStorage.getItem(OAUTH_WEB_VERIFIER_KEY) || ''
    if (!webVerifier) return false
    const parsed = parseOAuthCallbackParams(window.location.search, {
      verifier: webVerifier,
    })
    return parsed.type === 'code_exchange'
  } catch {
    return false
  }
}

const GoogleIcon = () => (
  <svg className="h-5 w-5 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
    <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
    <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
    <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
    <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 4.53 2.18 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
  </svg>
)

function IdentifierKindIcon({ kind, className }) {
  if (kind === 'email') return <Mail className={className} />
  if (kind === 'phone') return <Smartphone className={className} />
  if (kind === 'username') return <AtSign className={className} />
  return <User className={className} />
}

function moveChoice(event) {
  if (event.altKey || event.metaKey || event.ctrlKey) return
  const { key, currentTarget, target } = event
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(key)) return
  const choices = Array.from(currentTarget.querySelectorAll('button:enabled'))
  const index = choices.indexOf(target)
  if (index < 0) return
  event.preventDefault()
  const delta = key === 'ArrowLeft' || key === 'ArrowUp' ? -1 : 1
  const next = key === 'Home' ? 0 : key === 'End' ? choices.length - 1 : (index + delta + choices.length) % choices.length
  choices[next].focus()
  choices[next].click()
}

function PasswordInputField({
  id,
  label,
  value,
  onChange,
  showPassword,
  onToggleVisibility,
  autoComplete,
  placeholder,
  isLight,
  badge = null,
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="field-label flex items-center gap-1.5">
          <Lock className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
          <span>{label}</span>
        </label>
        {badge}
      </div>
      <div className="relative flex items-center">
        <input
          id={id}
          type={showPassword ? 'text' : 'password'}
          autoComplete={autoComplete}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          aria-label={label}
          placeholder={placeholder}
          value={value}
          onChange={onChange}
          className="ui-input pr-12"
          required
        />
        <button
          type="button"
          onClick={onToggleVisibility}
          aria-label={showPassword ? `Hide ${label.toLowerCase()}` : `Show ${label.toLowerCase()}`}
          title={showPassword ? 'Hide password' : 'Show password'}
          className={`absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl transition-colors ${
            isLight
              ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-700'
              : 'text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100'
          }`}
        >
          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </div>
    </div>
  )
}

function PasswordStrengthIndicator({ password, isLight }) {
  const reqs = getPasswordRequirements(password)
  const strength = getPasswordStrength(password)
  const checklist = [
    { ok: reqs.minLength, label: '8+ chars' },
    { ok: reqs.hasUpper, label: 'A-Z' },
    { ok: reqs.hasLower, label: 'a-z' },
    { ok: reqs.hasNumber, label: '0-9' },
  ]

  return (
    <div className="space-y-2 pt-1">
      {/* Live requirement pills so mobile users see rules before tapping submit */}
      <div className="flex flex-wrap gap-1.5" aria-label="Password requirements">
        {checklist.map((item) => (
          <span
            key={item.label}
            aria-label={item.label + (item.ok ? ' met' : ' required')}
            className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10.5px] font-semibold transition-colors ${
              item.ok
                ? isLight
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                : isLight
                  ? 'border-slate-200 bg-slate-50 text-slate-500'
                  : 'border-white/[0.08] bg-white/[0.03] text-zinc-400'
            }`}
          >
            {item.ok
              ? <Check className="h-3 w-3 shrink-0" />
              : <span className={`h-1.5 w-1.5 rounded-full ${isLight ? 'bg-slate-300' : 'bg-zinc-600'}`} />}
            <span>{item.label}</span>
          </span>
        ))}
      </div>

      {password.length > 0 && (
        <div className="space-y-1 animate-fade-in">
          <div className="flex items-center justify-between text-[10.5px] font-semibold">
            <span className={isLight ? 'text-slate-500' : 'text-zinc-400'}>
              Password strength
            </span>
            <span className={strength.textColor}>{strength.label}</span>
          </div>
          <div className="grid h-1.5 grid-cols-4 gap-1.5">
            {[1, 2, 3, 4].map((step) => (
              <div
                key={step}
                className={`h-full rounded-full transition-all duration-300 ${
                  step <= strength.score
                    ? strength.color
                    : isLight ? 'bg-slate-200' : 'bg-zinc-800'
                }`}
              />
            ))}
          </div>
          <p aria-live="polite" className={`text-[11px] ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
            {strength.hint}
          </p>
        </div>
      )}
    </div>
  )
}

export default function ChatLogin() {
  const navigate = useNavigate()
  const location = useLocation()
  const [searchParams] = useSearchParams()
  // In-app entry point for signed-in users: /login?change-password=1 opens the
  // change-password tab instead of bouncing them straight back to /chat.
  const wantsPasswordChange =
    searchParams.get('change-password') === '1' || searchParams.get('mode') === 'changepassword'

  // Login screen is part of the protected surface too (blank capture shield).
  useScreenProtection('login', true)

  // Warm the chat bundle while the user is still on the login screen so the
  // post-login transition does not wait on the lazy route download. Runs idle,
  // fails silently, and the route's own import() stays the source of truth.
  useEffect(() => {
    const timer = setTimeout(() => {
      import('./ChatConversation.jsx').catch(() => {})
    }, 1500)
    return () => clearTimeout(timer)
  }, [])

  const {
    chatToken,
    chatUser,
    chatTheme,
    resolvedChatTheme,
    officialChatName,
    officialChatLogo,
    registrationEnabled,
    fetchChatBranding,
    toggleChatTheme,
    loginWithPassword,
    registerWithPassword,
    changeChatPassword,
    checkUsernameAvailability,
    completeGoogleSignup,
    setChatAuth,
    loading,
    acceptTerms,
    termsAccepted,
  } = useChatStore(useShallow((state) => ({
    chatToken: state.chatToken, chatUser: state.chatUser, chatTheme: state.chatTheme,
    resolvedChatTheme: state.resolvedChatTheme, officialChatName: state.officialChatName,
    officialChatLogo: state.officialChatLogo, registrationEnabled: state.registrationEnabled,
    fetchChatBranding: state.fetchChatBranding, toggleChatTheme: state.toggleChatTheme,
    loginWithPassword: state.loginWithPassword, registerWithPassword: state.registerWithPassword,
    changeChatPassword: state.changeChatPassword, checkUsernameAvailability: state.checkUsernameAvailability,
    completeGoogleSignup: state.completeGoogleSignup, setChatAuth: state.setChatAuth,
    loading: state.loading, acceptTerms: state.acceptTerms, termsAccepted: state.termsAccepted,
  })))

  useEffect(() => {
    fetchChatBranding()
  }, [fetchChatBranding])

  // Invite deep link: /chat/login?ref=@username. Keep the handle across the
  // login/registration (and OAuth redirect) so ChatConversation can open the
  // inviter's direct chat once the user is authenticated.
  const [inviteRef, setInviteRef] = useState('')
  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search)
      const ref = (params.get('ref') || params.get('invite') || '')
        .trim()
        .replace(/^@+/, '')
        .slice(0, 40)
      if (ref.length < 3) return
      localStorage.setItem('jdlx_chat_pending_invite', ref)
      setInviteRef(ref)
    } catch {
      // Ignore storage/URL parsing failures; normal login still works.
    }
  }, [])

  // Let registration finish accepting terms before picking the destination.
  const submittingRef = useRef(false)
  const [submitting, setSubmitting] = useState(false)
  useEffect(() => {
    if (!chatToken || !chatUser?.id || wantsPasswordChange || submitting) return
    navigate(termsAccepted ? resolveDefaultHomeRoute(chatUser?.id) : '/terms', { replace: true })
  }, [chatToken, chatUser?.id, wantsPasswordChange, termsAccepted, submitting, navigate])

  const isIOS = isIOSDevice()
  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const registrationClosed = registrationEnabled === false
  const themeLabel = isIOS ? 'Dark (iOS)' : (chatTheme === 'system' ? 'System' : chatTheme === 'light' ? 'Light' : 'Dark')
  const [showIosThemeNotice, setShowIosThemeNotice] = useState(false)

  useEffect(() => {
    if (!showIosThemeNotice || !isCapacitorNative()) return undefined
    return registerNativeBackHandler(() => {
      setShowIosThemeNotice(false)
      return true
    })
  }, [showIosThemeNotice])

  // Tab mode: 'welcome' | 'signin' | 'register' | 'changepassword' (default: 'welcome')
  const [authMode, setAuthMode] = useState(() => {
    if (!wantsPasswordChange) return 'welcome'
    return chatToken ? 'changepassword' : 'signin'
  })
  const [errorMsg, setErrorMsg] = useState('')
  // Google OAuth phase: null | 'opening' | 'verifying' | 'finishing'
  const [googleAuthPhase, setGoogleAuthPhase] = useState(() => (
    hasPendingWebGoogleCodeExchange() ? 'verifying' : null
  ))

  // Open the change-password tab when the signed-in user arrives from the
  // profile drawer. Without a session there is nothing to change, so fall back
  // to the normal sign-in form.
  useEffect(() => {
    if (!wantsPasswordChange) return
    setAuthMode(chatToken ? 'changepassword' : 'signin')
    if (!chatToken) navigate('/login', { replace: true })
  }, [wantsPasswordChange, chatToken, navigate])

  const cardRef = useRef(null)
  const errorRef = useRef(null)
  const authModeMountedRef = useRef(false)

  // A validation error must never render above the user's current scroll
  // position on the long registration form. Bring it into view when it appears.
  useEffect(() => {
    if (!errorMsg || submitting) return
    errorRef.current?.scrollIntoView({ block: 'center' })
  }, [errorMsg, submitting])

  // Switching between Sign in and Create account should show the new form from
  // the top instead of preserving the previous form's scroll offset.
  useEffect(() => {
    if (!authModeMountedRef.current) {
      authModeMountedRef.current = true
      return
    }
    const scrollRoot = cardRef.current?.closest('.app-scroll-root')
    if (scrollRoot && typeof scrollRoot.scrollTo === 'function') {
      scrollRoot.scrollTo({ top: 0 })
    } else {
      cardRef.current?.scrollIntoView({ block: 'start' })
    }
  }, [authMode])

  // Sign In Form States
  const [loginIdentifier, setLoginIdentifier] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [showLoginPassword, setShowLoginPassword] = useState(false)

  // Registration Form States
  const [regFullName, setRegFullName] = useState('')
  const [regUsername, setRegUsername] = useState('')
  const [regEmail, setRegEmail] = useState('')
  const [regPhone, setRegPhone] = useState('')
  const [regGender, setRegGender] = useState('')
  const [regPassword, setRegPassword] = useState('')
  const [showRegPassword, setShowRegPassword] = useState(false)
  // Set when the backend redirects a verified Google identity that has no
  // completed chat profile yet. No account exists until this form is sent.
  const [googleSignupTicket, setGoogleSignupTicket] = useState('')
  const [termsAgreed, setTermsAgreed] = useState(false)

  // Change Password form states (only shown when already authenticated)
  const [cpCurrentPassword, setCpCurrentPassword] = useState('')
  const [cpNewPassword, setCpNewPassword] = useState('')
  const [cpConfirmPassword, setCpConfirmPassword] = useState('')
  const [cpShowCurrent, setCpShowCurrent] = useState(false)
  const [cpShowNew, setCpShowNew] = useState(false)
  const [cpShowConfirm, setCpShowConfirm] = useState(false)

  const isGoogleOpening = googleAuthPhase === 'opening'
  const isGoogleCallbackPending = googleAuthPhase === 'verifying' || googleAuthPhase === 'finishing'
  const authActionBusy = submitting || loading || Boolean(googleAuthPhase)

  // Keep drafts (including Google signup) in this component only. Only the
  // policy name goes into browser history, so Back restores the same form.
  const policy = authMode === 'register' && location.state?.signupPolicy
  const PolicyPage = policy === '/terms' ? TermsAndConditions : policy === '/privacy' ? PrivacyPolicy : null
  const closePolicy = () => navigate(-1)
  const policyRef = useDialogA11y(Boolean(PolicyPage), closePolicy)
  const readPolicy = (event, path) => {
    if (authMode !== 'register' || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
    event.preventDefault()
    if (!authActionBusy) navigate('#signup-' + path.slice(1), { state: { signupPolicy: path } })
  }

  useEffect(() => {
    const root = document.documentElement
    root.dataset.loginSurface = PolicyPage || isGoogleCallbackPending || showIosThemeNotice
      ? 'dialog' : authMode === 'welcome' ? 'welcome' : 'form'
    return () => { delete root.dataset.loginSurface }
  }, [PolicyPage, authMode, isGoogleCallbackPending, showIosThemeNotice])

  useEffect(() => {
    setShowLoginPassword(false)
    setShowRegPassword(false)
    setCpShowCurrent(false)
    setCpShowNew(false)
    setCpShowConfirm(false)
  }, [authMode, PolicyPage])

  // React StrictMode replays mount effects; a handoff code is single-use, so
  // make sure only the first invocation attempts the exchange.
  const oauthHandoffHandledRef = useRef(false)

  // Reset inline Google button spinner if the user navigates back from Google via bfcache.
  useEffect(() => {
    const handlePageShow = (event) => {
      if (event.persisted) {
        setGoogleAuthPhase((prev) => (prev === 'opening' ? null : prev))
      }
    }
    window.addEventListener('pageshow', handlePageShow)
    return () => window.removeEventListener('pageshow', handlePageShow)
  }, [])

  // Derived inputs: Login identifier detection & Change-password match
  const detectedLoginType = getIdentifierType(loginIdentifier)
  const cpPasswordsMatch = cpConfirmPassword.length > 0 && cpNewPassword === cpConfirmPassword
  const cpPasswordsMismatch = cpConfirmPassword.length > 0 && cpNewPassword !== cpConfirmPassword

  const handlePhoneChange = (e) => {
    setErrorMsg('')
    setRegPhone(normalizeIndianPhoneDigits(e.target.value))
  }

  // Real-time username check state
  const [usernameStatus, setUsernameStatus] = useState({
    checking: false,
    available: null,
    message: ''
  })
  const debounceTimerRef = useRef(null)
  // Monotonic id for availability checks: a slow response for an older handle
  // must never overwrite the status of the handle currently in the input.
  const usernameCheckSeqRef = useRef(0)

  useEffect(() => () => {
    if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current)
    usernameCheckSeqRef.current += 1
  }, [])

  const resetSignup = useCallback(() => {
    clearTimeout(debounceTimerRef.current)
    usernameCheckSeqRef.current += 1
    setUsernameStatus({ checking: false, available: null, message: '' })
    setGoogleSignupTicket('')
    setRegFullName('')
    setRegEmail('')
    setRegUsername('')
    setRegPhone('')
    setRegGender('')
    setRegPassword('')
    setShowRegPassword(false)
    setTermsAgreed(false)
  }, [])

  const switchAuthMode = useCallback((nextMode) => {
    if (authActionBusy) return
    if (googleSignupTicket && nextMode !== 'register') resetSignup()
    setAuthMode(nextMode === 'register' && registrationClosed ? 'signin' : nextMode)
    setErrorMsg('')
  }, [authActionBusy, googleSignupTicket, registrationClosed, resetSignup])

  // Branding may arrive after someone has already tapped Create account.
  useEffect(() => {
    if (registrationClosed && authMode === 'register' && !submitting) {
      resetSignup()
      setAuthMode('signin')
      setErrorMsg('')
    }
  }, [registrationClosed, authMode, submitting, resetSignup])

  useEffect(() => {
    if (!isCapacitorNative() || showIosThemeNotice) return undefined
    if (PolicyPage) return registerNativeBackHandler(() => { navigate(-1); return true })
    if (authActionBusy) return registerNativeBackHandler(() => true)
    if ((authMode !== 'signin' && authMode !== 'register') || wantsPasswordChange) return undefined
    return registerNativeBackHandler(() => {
      switchAuthMode(googleSignupTicket ? 'signin' : 'welcome')
      return true
    })
  }, [authMode, googleSignupTicket, wantsPasswordChange, authActionBusy, switchAuthMode, PolicyPage, navigate, showIosThemeNotice])

  const beginGoogleSignup = useCallback((ticket) => {
    const payload = parseGoogleTicket(ticket)
    setGoogleAuthPhase(null)
    resetSignup()
    setErrorMsg('')
    if (useChatStore.getState().registrationEnabled === false) {
      setAuthMode('signin')
      return
    }
    if (typeof payload?.email !== 'string' || !payload.email.trim()) {
      setAuthMode('signin')
      setErrorMsg('Could not read the Google sign-up details. Please try again.')
      return
    }
    setGoogleSignupTicket(ticket)
    setRegFullName(typeof payload.name === 'string' ? payload.name : '')
    setRegEmail(payload.email.trim())
    setAuthMode('register')
  }, [resetSignup])

  // 1. Consume Google OAuth redirect parameters if returning from Google
  useEffect(() => {
    try {
      let webVerifier = ''
      try {
        webVerifier = sessionStorage.getItem(OAUTH_WEB_VERIFIER_KEY) || ''
      } catch {
        webVerifier = ''
      }

      const parsed = parseOAuthCallbackParams(window.location.search, {
        verifier: webVerifier,
      })
      if (parsed.type === 'none') return

      if (parsed.type === 'google_signup') {
        beginGoogleSignup(parsed.ticket)
        if (parsed.stripUrl) {
          window.history.replaceState(window.history.state || {}, document.title, window.location.pathname)
        }
        return
      }

      if (parsed.type === 'code_exchange') {
        if (oauthHandoffHandledRef.current) return
        oauthHandoffHandledRef.current = true

        Promise.resolve().then(() => {
          setGoogleAuthPhase((prev) => (prev === 'finishing' ? prev : 'verifying'))
        })

        try {
          sessionStorage.removeItem(OAUTH_WEB_VERIFIER_KEY)
        } catch {
          /* ignore */
        }
        if (parsed.stripUrl) {
          window.history.replaceState(window.history.state || {}, document.title, window.location.pathname)
        }

        exchangeOAuthHandoff(parsed.code, parsed.verifier)
          .then((data) => {
            if (!data?.chat_token || !data?.user?.id) {
              throw new Error('Invalid sign-in response. Please try again.')
            }
            setGoogleAuthPhase('finishing')
            setChatAuth(data.chat_token, data.user, null)
            try {
              sessionStorage.setItem('jdlx_post_oauth_guard', '1')
            } catch {
              /* ignore */
            }
            toast.success(`Welcome to ${chatBrandName}, ${data.user?.name || 'User'}!`, { icon: '💬' })
          })
          .catch((e) => {
            setGoogleAuthPhase(null)
            setErrorMsg(authFailureMessage(e, 'Could not complete Google sign-in. Please try again.'))
          })
        return
      }

      if (parsed.type === 'error') {
        if (parsed.stripUrl) {
          window.history.replaceState(window.history.state || {}, document.title, window.location.pathname)
        }
        Promise.resolve().then(() => {
          setGoogleAuthPhase(null)
          setErrorMsg(parsed.message)
        })
      }
    } catch (e) {
      console.warn('OAuth callback parse error in ChatLogin:', e)
    }
  }, [setChatAuth, chatBrandName, beginGoogleSignup])

  // 1b. Native Google OAuth returns from a Chrome Custom Tab through
  // `jdlxchat://auth?code=...` (code only, never the session token).
  const lastNativeCallback = useRef(null)
  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    let listener = null
    let active = true
    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        if (!active) return
        const handleUrl = async ({ url }) => {
          let parsed
          try {
            parsed = new URL(url)
          } catch {
            return
          }
          if (!active || parsed.protocol !== 'jdlxchat:' || parsed.hostname !== 'auth') return
          if (lastNativeCallback.current === url && !parsed.searchParams.has('error')) return
          lastNativeCallback.current = url
          try {
            const { Browser } = await import('@capacitor/browser')
            await Browser.close()
          } catch {
            /* tab may already be closed */
          }

          if (!active) return
          const code = parsed.searchParams.get('code')
          const ticket = parsed.searchParams.get('google_signup')
          const error = parsed.searchParams.get('error')

          if (error) {
            setGoogleAuthPhase(null)
            setErrorMsg(mapOAuthErrorMessage(error))
            return
          }
          if (ticket) {
            beginGoogleSignup(ticket)
            return
          }
          if (!code) return

          let verifier
          try {
            verifier = localStorage.getItem(OAUTH_VERIFIER_KEY)
            localStorage.removeItem(OAUTH_VERIFIER_KEY)
          } catch {
            verifier = null
          }
          if (!verifier) {
            setGoogleAuthPhase(null)
            setErrorMsg('Google sign-in session expired. Please try again.')
            return
          }
          setErrorMsg('')
          setGoogleAuthPhase('verifying')
          try {
            const data = await exchangeOAuthHandoff(code, verifier)
            if (!active) return
            if (!data?.chat_token || !data?.user?.id) {
              throw new Error('Invalid sign-in response. Please try again.')
            }
            const { chat_token, user } = data
            setGoogleAuthPhase('finishing')
            setChatAuth(chat_token, user, null)
            if (wantsPasswordChange) navigate('/login', { replace: true })
            const brand = useChatStore.getState().officialChatName || 'JDLX Chat'
            toast.success(`Welcome to ${brand}, ${user.name || 'User'}!`, { icon: '💬' })
          } catch (e) {
            setGoogleAuthPhase(null)
            setErrorMsg(authFailureMessage(e, 'Could not complete Google sign-in. Please try again.'))
          }
        }

        // The OS may have killed the app while the Custom Tab was open.
        const sub = await App.addListener('appUrlOpen', handleUrl)
        if (!active) {
          sub.remove().catch(() => {})
        } else {
          listener = sub
          const launch = await App.getLaunchUrl()
          if (active && launch?.url && !lastNativeCallback.current) await handleUrl(launch)
        }
      } catch (e) {
        console.warn('Native OAuth listener failed:', e)
      }
    })()
    return () => {
      active = false
      if (listener) {
        listener.remove().catch(() => {})
      }
    }
  }, [setChatAuth, beginGoogleSignup, navigate, wantsPasswordChange])

  // Username live sanitizer: strips email domains safely when `@` or `.tld` is pasted
  const handleUsernameChange = (inputVal) => {
    setErrorMsg('')
    const clean = sanitizeUsernameInput(inputVal)

    setRegUsername(clean)

    // Debounce username availability verification. Bumping the sequence here
    // also invalidates any request already in flight for the previous value.
    const requestId = ++usernameCheckSeqRef.current
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current)
    }

    if (!clean || clean.length < 3) {
      setUsernameStatus({ checking: false, available: null, message: '' })
      return
    }

    setUsernameStatus({ checking: true, available: null, message: 'Checking handle availability...' })

    debounceTimerRef.current = setTimeout(async () => {
      const res = await checkUsernameAvailability(clean)
      // A newer keystroke has superseded this check; drop the stale response.
      if (usernameCheckSeqRef.current !== requestId) return
      if (res?.available && res.sanitized && res.sanitized !== clean) {
        setUsernameStatus({
          checking: false, available: false, message: `Please use @${res.sanitized} as your handle.`,
        })
      } else if (res && res.available) {
        setUsernameStatus({ checking: false, available: true, message: `@${clean} is available!` })
      } else if (res && res.available === false) {
        setUsernameStatus({
          checking: false,
          available: false,
          message: res.message || `@${clean} is unavailable`
        })
      } else {
        // Throttled/unreachable availability check must not block signup:
        // the server still validates the handle on submit.
        setUsernameStatus({
          checking: false,
          available: null,
          message: res?.message || 'Could not verify this handle right now — we will check it when you submit.'
        })
      }
    }, 350)
  }

  // A second Enter / tap can arrive before React disables the submit button.
  const submitOnce = (submit) => async (e) => {
    e.preventDefault()
    if (authActionBusy || submittingRef.current) return
    submittingRef.current = true
    setSubmitting(true)
    setErrorMsg('')
    try {
      await submit()
    } catch {
      setErrorMsg('Could not complete this request. Please try again.')
    } finally {
      submittingRef.current = false
      setSubmitting(false)
    }
  }

  const handleSignInSubmit = submitOnce(async () => {
    const cleanIdentifier = loginIdentifier.trim()
    if (!cleanIdentifier) {
      setErrorMsg('Please enter your username, email or mobile number.')
      return
    }

    if (!loginPassword) {
      setErrorMsg('Please enter your password.')
      return
    }

    const result = await loginWithPassword(cleanIdentifier, loginPassword)
    if (result.success) {
      toast.success(`Welcome back, ${result.user?.name || 'User'}!`)
      if (wantsPasswordChange) navigate(resolveDefaultHomeRoute(result.user?.id), { replace: true })
    } else {
      setErrorMsg(result.error || 'Login failed. Please check your credentials.')
    }
  })

  // Handle Registration submission
  const handleRegisterSubmit = submitOnce(async () => {
    if (registrationClosed) {
      setErrorMsg('New registrations are currently closed. Existing users can sign in as usual.')
      return
    }

    const cleanFullName = regFullName.trim()
    const cleanUsername = regUsername.trim()
    const cleanEmail = regEmail.trim().toLowerCase()
    const cleanPhone = regPhone.replace(/\D/g, '')

    if (!cleanFullName || cleanFullName.length < 2) {
      setErrorMsg('Full Name is mandatory so contacts can identify you.')
      return
    }

    if (cleanUsername.length < 3 || cleanUsername.length > 30 || !/[a-z]/.test(cleanUsername)) {
      setErrorMsg('Use 3–30 characters for your username and include at least one letter.')
      return
    }

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
      setErrorMsg('Please enter a valid email address.')
      return
    }

    if (!cleanPhone) {
      setErrorMsg(
        googleSignupTicket
          ? 'Please enter your 10-digit mobile number to finish Google sign-up.'
          : 'Mobile number is required so your contacts can find you on chat.'
      )
      return
    }

    if (cleanPhone.length !== 10) {
      setErrorMsg('Please enter a valid 10-digit mobile number.')
      return
    }

    if (!regGender) {
      setErrorMsg('Please select your gender.')
      return
    }

    if (!termsAgreed) {
      setErrorMsg('Please accept the Terms & Conditions to create an account.')
      return
    }

    const passwordPolicyError = getPasswordPolicyError(regPassword)
    if (passwordPolicyError) {
      setErrorMsg(passwordPolicyError)
      return
    }

    if (usernameStatus.available === false) {
      setErrorMsg(usernameStatus.message || 'Please choose an available username.')
      return
    }

    const result = googleSignupTicket
      ? await completeGoogleSignup({
          ticket: googleSignupTicket,
          fullName: cleanFullName,
          username: cleanUsername,
          phone: cleanPhone,
          gender: regGender,
          password: regPassword
        })
      : await registerWithPassword({
          fullName: cleanFullName,
          username: cleanUsername,
          email: cleanEmail,
          phone: cleanPhone,
          gender: regGender,
          password: regPassword
        })

    if (result.success) {
      acceptTerms()
      toast.success(googleSignupTicket
        ? `Google account ready! Welcome to ${chatBrandName}, @${cleanUsername}!`
        : `Account created! Welcome to ${chatBrandName}, @${cleanUsername}!`)
      if (wantsPasswordChange) navigate('/chat', { replace: true })
    } else {
      setErrorMsg(result.error || 'Registration failed. Please check your information.')
    }
  })

  // Handle Change Password submission (authenticated user changes own password)
  const handleChangePasswordSubmit = submitOnce(async () => {
    if (!cpCurrentPassword) {
      setErrorMsg('Please enter your current password.')
      return
    }
    if (!cpNewPassword) {
      setErrorMsg('Please enter a new password.')
      return
    }
    if (!cpConfirmPassword) {
      setErrorMsg('Please confirm your new password.')
      return
    }
    if (cpNewPassword !== cpConfirmPassword) {
      setErrorMsg('New password and confirm password do not match.')
      return
    }
    if (cpNewPassword === cpCurrentPassword) {
      setErrorMsg('New password must be different from your current password.')
      return
    }

    const pwPolicyErr = getPasswordPolicyError(cpNewPassword)
    if (pwPolicyErr) {
      setErrorMsg(pwPolicyErr)
      return
    }

    const result = await changeChatPassword({
      currentPassword: cpCurrentPassword,
      newPassword: cpNewPassword,
    })

    if (result.success) {
      toast.success(result.message || 'Password changed successfully. Please sign in again.')
      setCpCurrentPassword('')
      setCpNewPassword('')
      setCpConfirmPassword('')
      setAuthMode('signin')
      setErrorMsg('')
      // Drop ?change-password=1 so the page behaves like a normal sign-in screen.
      if (wantsPasswordChange) navigate('/login', { replace: true })
    } else {
      setErrorMsg(result.error || 'Password change failed. Please try again.')
    }
  })

  // Login with Google — flows through backend Google OAuth for chat_users identity.
  // Inside the APK this MUST run in a Chrome Custom Tab: Google blocks embedded
  // WebViews, so the app sends a PKCE challenge and receives a one-time code.
  const handleGoogleLogin = async () => {
    if (authActionBusy || submittingRef.current) return
    setErrorMsg('')
    setGoogleAuthPhase('opening')
    const backendOrigin = (API_BASE_URL || 'http://localhost:5000/api').replace(/\/api\/?$/, '')

    if (isCapacitorNative()) {
      try {
        const { verifier, challenge } = await createPkcePair()
        localStorage.setItem(OAUTH_VERIFIER_KEY, verifier)
        const returnUrl = 'jdlxchat://auth'
        const authUrl = `${backendOrigin}/login/google?flow=chat&frontend_url=${encodeURIComponent(returnUrl)}&state_challenge=${encodeURIComponent(challenge)}`
        const { Browser } = await import('@capacitor/browser')
        await Browser.open({ url: authUrl })
      } catch (e) {
        console.warn('Could not open Google sign-in:', e)
        setErrorMsg('Could not open Google sign-in. Please try again.')
      } finally {
        setGoogleAuthPhase((prev) => (prev === 'opening' ? null : prev))
      }
      return
    }

    try {
      const { verifier, challenge } = await createPkcePair()
      sessionStorage.setItem(OAUTH_WEB_VERIFIER_KEY, verifier)
      const frontendUrl = window.location.origin
      const authUrl = `${backendOrigin}/login/google?flow=chat&frontend_url=${encodeURIComponent(frontendUrl)}&state_challenge=${encodeURIComponent(challenge)}`
      window.location.replace(authUrl)
    } catch (e) {
      console.warn('Could not start Google sign-in:', e)
      setGoogleAuthPhase(null)
      setErrorMsg('Could not start Google sign-in. Please try again.')
    }
  }

  const handleBackFromPasswordChange = () => {
    setErrorMsg('')
    setCpCurrentPassword('')
    setCpNewPassword('')
    setCpConfirmPassword('')
    if (chatToken) {
      navigate('/chat', { replace: true })
    } else {
      setAuthMode('signin')
      if (wantsPasswordChange) navigate('/login', { replace: true })
    }
  }

  const isNativeApp = isCapacitorNative() || (
    typeof document !== 'undefined' && document.documentElement.classList.contains('jdlx-native-apk')
  )
  const isGoogleFinishing = googleAuthPhase === 'finishing'
  const showGoogleSection = authMode !== 'changepassword' && authMode !== 'welcome' && !googleSignupTicket

  const compositeBoxClass = (extra = '') =>
    `flex min-h-[48px] w-full items-center rounded-2xl border transition-all ${
      isLight
        ? 'border-slate-200/90 bg-white shadow-xs focus-within:border-amber-500 focus-within:ring-[3px] focus-within:ring-amber-500/15'
        : 'border-white/[0.1] bg-white/[0.04] focus-within:border-[#facc15] focus-within:ring-[3px] focus-within:ring-amber-400/15'
    } ${extra}`

  return (<>
    <div
      inert={Boolean(PolicyPage)}
      data-theme={isLight ? 'light' : 'dark'}
      className={`jdlx-login-canvas app-scroll-root relative w-full font-sans select-text transition-colors duration-200 ${
        isLight ? 'text-slate-900' : 'official-chat-dark dark text-white'
      }`}
    >
      {/* Subtle floating theme switch only — no top header bar, pure native APK canvas */}
      <button
        type="button"
        onClick={() => {
          if (isIOS) {
            setShowIosThemeNotice(true)
            return
          }
          toggleChatTheme()
        }}
        data-theme-switch={chatTheme}
        title={isIOS ? 'Obsidian Dark locked on iOS — click for info' : `Theme: ${themeLabel} — click to change`}
        aria-label={isIOS ? 'Dark theme locked on iOS. Click for details.' : `Theme: ${themeLabel}. Click to change.`}
        className={`absolute right-4 top-[max(0.85rem,env(safe-area-inset-top,0px))] z-30 flex h-10 w-10 items-center justify-center rounded-full border backdrop-blur-md transition-all active:scale-95 ${
          isLight
            ? 'border-slate-200/80 bg-white/75 text-slate-700 shadow-xs hover:bg-white'
            : 'border-white/[0.1] bg-white/[0.06] text-zinc-200 hover:bg-white/[0.12]'
        }`}
      >
        {isIOS
          ? <Moon className="h-4 w-4 text-amber-400 stroke-[1.9]" />
          : chatTheme === 'system'
            ? <Monitor className="h-4 w-4 stroke-[1.9]" />
            : chatTheme === 'light'
              ? <Moon className="h-4 w-4 stroke-[1.9]" />
              : <Sun className="h-4 w-4 text-amber-400 stroke-[1.9]" />}
      </button>

      {/* Fill tall screens, but let a long form push the footer down inside the scroll root. */}
      <div className="mx-auto flex min-h-full w-full max-w-[432px] flex-col px-4 pt-[max(0.5rem,env(safe-area-inset-top,0px))] sm:px-6"
        data-welcome={authMode === 'welcome' && !isGoogleCallbackPending}>
        <main className={`flex w-full grow flex-col ${
          isGoogleCallbackPending
            ? 'justify-center py-6'
            : authMode === 'welcome'
              ? 'justify-between pt-1 pb-1 sm:pt-3 sm:pb-2'
              : 'pt-0.5 pb-4 sm:pt-8 sm:pb-6'
        }`}>
          {isGoogleCallbackPending ? (
            <section
              role="status"
              aria-live="polite"
              aria-busy="true"
              aria-label={isGoogleFinishing ? 'Opening your chats' : 'Completing Google sign-in'}
              className="jdlx-auth-enter relative flex w-full flex-1 flex-col items-center justify-center text-center"
            >
              {/* Layered orbital emblem with JDLX logo + Google badge */}
              <div className="relative flex h-[146px] w-[146px] items-center justify-center sm:h-[160px] sm:w-[160px]">
                <div
                  aria-hidden="true"
                  className={`jdlx-welcome-aura pointer-events-none absolute left-1/2 top-1/2 h-44 w-44 -translate-y-1/2 rounded-full blur-3xl ${
                    isLight ? 'bg-amber-300/45' : 'bg-amber-400/[0.2]'
                  }`}
                />
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute h-[126px] w-[126px] rounded-full border-2 ${
                    isLight ? 'border-slate-200/80' : 'border-white/[0.08]'
                  }`}
                />
                <span
                  aria-hidden="true"
                  className="jdlx-oauth-ring pointer-events-none absolute h-[126px] w-[126px] rounded-full border-2 border-transparent border-t-[#facc15] border-r-[#4285F4]/85"
                />
                <span
                  aria-hidden="true"
                  className={`jdlx-oauth-ring-slow pointer-events-none absolute h-[112px] w-[112px] rounded-full border border-transparent ${
                    isLight ? 'border-b-emerald-500/70' : 'border-b-emerald-400/70'
                  }`}
                />

                {/* App emblem */}
                <div className="relative z-10 flex h-[86px] w-[86px] items-center justify-center overflow-hidden rounded-[26px] border-2 border-[#facc15]/45 bg-white p-2 shadow-[0_22px_48px_-14px_rgba(250,204,21,0.3)] sm:h-[94px] sm:w-[94px]">
                  <img
                    src={officialChatLogo || '/logo192.png'}
                    alt={chatBrandName}
                    className="relative z-10 h-full w-full object-contain"
                  />
                  <div
                    aria-hidden="true"
                    className="jdlx-welcome-sheen pointer-events-none absolute inset-y-0 left-0 w-9 bg-gradient-to-r from-transparent via-amber-200/50 to-transparent"
                  />
                </div>

                {/* Google badge docked on bottom-right of emblem */}
                <span
                  aria-hidden="true"
                  className={`absolute bottom-5 right-5 z-20 flex h-9 w-9 items-center justify-center rounded-full shadow-lg ring-4 sm:bottom-6 sm:right-6 ${
                    isLight
                      ? 'bg-white ring-[#f7f8fb] border border-slate-200/80'
                      : 'bg-white ring-[#090a0c]'
                  }`}
                >
                  <GoogleIcon />
                </span>
              </div>

              {/* Status pill */}
              <span className={`mt-3 inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[10.5px] font-bold uppercase tracking-[0.14em] ${
                isLight
                  ? 'border-emerald-200/90 bg-emerald-50/95 text-emerald-700'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}>
                <span className="jdlx-oauth-step-pulse h-1.5 w-1.5 rounded-full bg-emerald-500" />
                <span>{isGoogleFinishing ? 'Almost there' : 'Google account selected'}</span>
              </span>

              <h1 className={`mt-4 text-[25px] font-black leading-tight tracking-tight sm:text-[28px] ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}>
                {isGoogleFinishing ? 'Opening your chats…' : 'Signing you in…'}
              </h1>

              <p className={`mt-2 max-w-[300px] text-[13.5px] leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                {isGoogleFinishing
                  ? 'Your session is ready. Taking you straight to your messages now.'
                  : 'Google verified your account. Securing your private session — you’ll be inside in a moment.'}
              </p>

              {/* Smooth thin progress bar */}
              <div
                aria-hidden="true"
                className={`mt-6 h-1.5 w-full max-w-[268px] overflow-hidden rounded-full ${
                  isLight ? 'bg-slate-200/90' : 'bg-white/[0.09]'
                }`}
              >
                <div
                  className={`h-full rounded-full bg-gradient-to-r from-amber-500 via-[#facc15] to-emerald-400 ${
                    isGoogleFinishing
                      ? 'jdlx-oauth-bar-complete w-full'
                      : 'jdlx-oauth-bar-indeterminate w-full'
                  }`}
                />
              </div>

              {/* Clean 3-step live status trail */}
              <ol className="mt-6 w-full max-w-[280px] space-y-2 text-left">
                {[
                  { label: 'Google account verified', state: 'done' },
                  { label: 'Securing private session', state: isGoogleFinishing ? 'done' : 'active' },
                  { label: 'Opening your chats', state: isGoogleFinishing ? 'active' : 'pending' },
                ].map(({ label, state }) => (
                  <li
                    key={label}
                    className={`flex items-center gap-2.5 rounded-full px-3 py-1.5 text-[12px] font-semibold transition-colors ${
                      state === 'active'
                        ? isLight
                          ? 'bg-amber-50/90 text-amber-900 ring-1 ring-amber-200/80'
                          : 'bg-amber-400/[0.08] text-amber-200 ring-1 ring-amber-400/25'
                        : state === 'done'
                          ? isLight
                            ? 'text-emerald-700'
                            : 'text-emerald-300'
                          : isLight
                            ? 'text-slate-400'
                            : 'text-zinc-500'
                    }`}
                  >
                    {state === 'done' ? (
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/15 text-emerald-400'
                      }`}>
                        <Check className="h-3 w-3 stroke-[2.5]" />
                      </span>
                    ) : state === 'active' ? (
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                        isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-400/15 text-[#facc15]'
                      }`}>
                        <Loader2 className="h-3 w-3 animate-spin" />
                      </span>
                    ) : (
                      <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                        isLight ? 'border-slate-200 bg-white/70' : 'border-white/[0.1] bg-white/[0.03]'
                      }`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${isLight ? 'bg-slate-300' : 'bg-zinc-600'}`} />
                      </span>
                    )}
                    <span className="min-w-0 truncate">{label}</span>
                  </li>
                ))}
              </ol>

              <p className={`mt-6 inline-flex items-center gap-1.5 text-[11px] font-medium ${
                isLight ? 'text-slate-500' : 'text-zinc-500'
              }`}>
                <Lock className="h-3 w-3 shrink-0" />
                <span>Redirecting automatically — please keep this screen open</span>
              </p>
            </section>
          ) : authMode === 'welcome' ? (
            <section
              ref={cardRef}
              aria-label={`Welcome to ${chatBrandName}`}
              className="jdlx-welcome-layout relative flex w-full grow flex-col justify-between gap-4"
            >
              {/* Hero Stage: App logo center + mini elements & feature pills pop out from behind it */}
              <div className="relative flex grow flex-col items-center justify-center text-center">
                <div className="relative flex h-[142px] w-60 shrink-0 items-center justify-center max-[340px]:w-52 sm:h-[154px] sm:w-68">
                  {/* Breathing soft glow strictly behind logo */}
                  <div
                    aria-hidden="true"
                    className={`jdlx-welcome-aura pointer-events-none absolute left-1/2 top-1/2 h-44 w-44 -translate-y-1/2 rounded-full blur-3xl ${
                      isLight ? 'bg-amber-300/45' : 'bg-amber-400/[0.22]'
                    }`}
                  />

                  {/* Floating mini chips popping out radially from BEHIND the logo (z-10 < logo z-20) */}
                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '78px', '--pop-y': '48px', '--pop-delay': '210ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute left-3 top-4 z-10 sm:left-4 sm:top-5"
                  >
                    <span className={`jdlx-welcome-float-a flex h-10 w-10 items-center justify-center rounded-2xl border backdrop-blur-md ${
                      isLight
                        ? 'border-emerald-200/90 bg-white/95 text-emerald-600 shadow-[0_10px_24px_-8px_rgba(16,185,129,0.28)]'
                        : 'border-emerald-400/30 bg-[#141918]/90 text-emerald-400 shadow-[0_12px_26px_-8px_rgba(0,0,0,0.7)]'
                    }`}>
                      <ShieldCheck className="h-[18px] w-[18px] stroke-[2]" />
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '-78px', '--pop-y': '48px', '--pop-delay': '280ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute right-3 top-5 z-10 sm:right-4 sm:top-6"
                  >
                    <span className={`jdlx-welcome-float-b flex h-10 w-10 items-center justify-center rounded-2xl border backdrop-blur-md ${
                      isLight
                        ? 'border-sky-200/90 bg-white/95 text-sky-600 shadow-[0_10px_24px_-8px_rgba(2,132,199,0.24)]'
                        : 'border-sky-400/25 bg-[#121820]/90 text-sky-300 shadow-[0_12px_26px_-8px_rgba(0,0,0,0.7)]'
                    }`}>
                      <PhoneCall className="h-[17px] w-[17px] stroke-[2]" />
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '74px', '--pop-y': '-44px', '--pop-delay': '340ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute bottom-5 left-5 z-10 sm:bottom-6 sm:left-6"
                  >
                    <span className={`jdlx-welcome-float-c flex h-9 w-9 items-center justify-center rounded-xl border backdrop-blur-md ${
                      isLight
                        ? 'border-slate-200 bg-white/95 text-slate-700 shadow-[0_10px_22px_-8px_rgba(15,23,42,0.18)]'
                        : 'border-white/15 bg-[#16181f]/90 text-zinc-200 shadow-[0_12px_26px_-8px_rgba(0,0,0,0.7)]'
                    }`}>
                      <MessageCircle className="h-4 w-4 stroke-[2]" />
                    </span>
                  </span>

                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '-74px', '--pop-y': '-44px', '--pop-delay': '400ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute bottom-4 right-5 z-10 sm:bottom-5 sm:right-6"
                  >
                    <span className={`jdlx-welcome-float-d flex h-10 w-10 items-center justify-center rounded-2xl border backdrop-blur-md ${
                      isLight
                        ? 'border-amber-200/90 bg-white/95 text-amber-600 shadow-[0_10px_24px_-8px_rgba(217,119,6,0.28)]'
                        : 'border-amber-400/35 bg-[#1b1811]/90 text-[#facc15] shadow-[0_12px_26px_-8px_rgba(0,0,0,0.7)]'
                    }`}>
                      <Music2 className="h-[18px] w-[18px] stroke-[2]" />
                    </span>
                  </span>

                  {/* Subtle tiny sparkle accent dots emerging from behind logo */}
                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '56px', '--pop-y': '4px', '--pop-delay': '460ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute left-11 top-[46%] z-10"
                  >
                    <Sparkles className={`h-3.5 w-3.5 ${isLight ? 'text-amber-500/80' : 'text-[#facc15]/80'}`} />
                  </span>
                  <span
                    aria-hidden="true"
                    style={{ '--pop-x': '-54px', '--pop-y': '2px', '--pop-delay': '520ms' }}
                    className="jdlx-welcome-pop pointer-events-none absolute right-9 top-[54%] z-10"
                  >
                    <span className={`block h-2 w-2 rounded-full ${isLight ? 'bg-emerald-500/75' : 'bg-emerald-400/80'}`} />
                  </span>

                  {/* App Logo Emblem (z-20 so all chips literally emerge from behind it) */}
                  <div
                    className={`jdlx-welcome-emblem relative z-20 flex h-[88px] w-[88px] items-center justify-center overflow-hidden rounded-[26px] border-2 p-2 sm:h-[96px] sm:w-[96px] ${
                      isLight
                        ? 'border-amber-300/85 bg-white shadow-[0_22px_48px_-14px_rgba(217,119,6,0.34),0_4px_14px_rgba(15,23,42,0.08)]'
                        : 'border-[#facc15]/45 bg-white shadow-[0_24px_56px_-12px_rgba(250,204,21,0.32),0_8px_24px_rgba(0,0,0,0.6)]'
                    }`}
                  >
                    <img
                      src={officialChatLogo || '/logo192.png'}
                      alt={chatBrandName}
                      className="relative z-10 h-full w-full object-contain"
                    />
                    <div
                      aria-hidden="true"
                      className="jdlx-welcome-sheen pointer-events-none absolute inset-y-0 left-0 w-10 bg-gradient-to-r from-transparent via-amber-200/50 to-transparent"
                    />
                  </div>
                </div>

                {/* Eyebrow */}
                <div className="jdlx-welcome-rise-1 mt-1">
                  <span className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-[0.14em] ${
                    isLight
                      ? 'border-emerald-200/90 bg-emerald-50/90 text-emerald-700'
                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  }`}>
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                    <span>Private &amp; Encrypted</span>
                  </span>
                </div>

                {/* Primary Heading */}
                <h1 className={`jdlx-welcome-rise-1 mt-2.5 text-[27px] font-black leading-[1.12] tracking-tight sm:text-[31px] ${
                  isLight ? 'text-slate-900' : 'text-white'
                }`}>
                  Welcome to{' '}
                  <span className={
                    isLight
                      ? 'bg-gradient-to-r from-amber-600 via-amber-500 to-yellow-600 bg-clip-text text-transparent'
                      : 'bg-gradient-to-r from-yellow-200 via-[#facc15] to-amber-500 bg-clip-text text-transparent'
                  }>
                    {chatBrandName}
                  </span>
                </h1>

                {/* Tagline: Chat with Vibe */}
                <p className={`jdlx-welcome-rise-2 mt-1.5 inline-flex items-center gap-2 text-[14.5px] font-extrabold tracking-tight ${
                  isLight ? 'text-amber-700' : 'text-amber-300'
                }`}>
                  <span className="inline-flex h-3 items-end gap-[2.5px]" aria-hidden="true">
                    <span className={`jdlx-welcome-eq-bar h-2 w-[2.5px] rounded-full ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <span className={`jdlx-welcome-eq-bar h-3 w-[2.5px] rounded-full ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <span className={`jdlx-welcome-eq-bar h-1.5 w-[2.5px] rounded-full ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                  </span>
                  <span>Chat with Vibe</span>
                </p>

                {/* Highlighted features popping out from behind the logo direction */}
                <div className="mt-3.5 flex max-w-full flex-wrap items-center justify-center gap-1.5 sm:gap-2">
                  {[
                    { icon: Lock, label: 'E2EE Chats', x: '76px', y: '-96px', delay: '310ms' },
                    { icon: PhoneCall, label: 'Voice & Video', x: '0px', y: '-102px', delay: '390ms' },
                    { icon: Music2, label: 'Vibe Together', x: '-76px', y: '-96px', delay: '470ms' },
                  ].map(({ icon: Icon, label, x, y, delay }) => (
                    <span
                      key={label}
                      style={{ '--feat-x': x, '--feat-y': y, '--feat-delay': delay }}
                      className={`jdlx-welcome-feat-pop inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-1.5 text-[11px] font-semibold backdrop-blur-md sm:px-3 sm:text-[11.5px] ${
                        isLight
                          ? 'border-slate-200/90 bg-white/85 text-slate-800 shadow-[0_6px_16px_-10px_rgba(15,23,42,0.22)]'
                          : 'border-white/[0.1] bg-white/[0.06] text-zinc-200 shadow-[0_8px_18px_-10px_rgba(0,0,0,0.65)]'
                      }`}
                    >
                      <Icon className={`h-3 w-3 shrink-0 sm:h-3.5 sm:w-3.5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <span>{label}</span>
                    </span>
                  ))}
                </div>
              </div>

              {/* Bottom-anchored native APK action dock */}
              <div className="relative space-y-2.5">
                {/* Invite Referral Banner */}
                {inviteRef && (
                  <div className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[12px] font-medium leading-snug ${
                    isLight
                      ? 'border-amber-200 bg-amber-50/90 text-amber-950'
                      : 'border-amber-500/25 bg-amber-500/[0.09] text-amber-200'
                  }`}>
                    <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                      isLight ? 'bg-amber-200/60 text-amber-800' : 'bg-amber-400/15 text-amber-300'
                    }`}>
                      <UserPlus className="h-3.5 w-3.5" />
                    </div>
                    <span className="min-w-0 break-words">
                      Invited by <strong className="font-semibold">@{inviteRef}</strong>. Log in or create an account to connect.
                    </span>
                  </div>
                )}

                {registrationClosed && (
                  <div className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[12px] font-medium leading-snug ${
                    isLight
                      ? 'border-amber-200 bg-amber-50/90 text-amber-950'
                      : 'border-amber-500/25 bg-amber-500/[0.09] text-amber-200'
                  }`}>
                    <span className="min-w-0 break-words">
                      New registrations are currently closed. Existing users can log in as usual.
                    </span>
                  </div>
                )}

                {/* OAuth / general error banner */}
                {errorMsg && (
                  <div
                    ref={errorRef}
                    role="alert"
                    className={`flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs font-medium animate-shake ${
                      isLight
                        ? 'border-rose-200 bg-rose-50 text-rose-700'
                        : 'border-rose-500/25 bg-rose-500/10 text-rose-300'
                    }`}
                  >
                    <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span className="min-w-0 flex-1 break-words leading-snug">{errorMsg}</span>
                    <button
                      type="button"
                      onClick={() => setErrorMsg('')}
                      aria-label="Dismiss error"
                      className={`-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors ${
                        isLight ? 'hover:bg-rose-100 text-rose-600' : 'hover:bg-rose-500/20 text-rose-300'
                      }`}
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}

                <div className="jdlx-welcome-rise-3 space-y-2">
                  <button
                    type="button"
                    onClick={() => switchAuthMode('signin')}
                    disabled={authActionBusy}
                    className="ui-btn ui-btn-primary min-h-[50px] w-full gap-2 rounded-full text-[15px] font-bold shadow-[0_14px_30px_-10px_rgba(245,158,11,0.58)] transition-transform duration-150 active:scale-[0.985] touch-manipulation"
                  >
                    <LogIn className="h-[18px] w-[18px] shrink-0" />
                    <span>Log in</span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>

                  {!registrationClosed && (
                    <button
                      type="button"
                      onClick={() => switchAuthMode('register')}
                      disabled={authActionBusy}
                      className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-2 rounded-full border text-[14.5px] font-bold backdrop-blur-md transition-all duration-150 active:scale-[0.985] touch-manipulation disabled:opacity-50 ${
                        isLight
                          ? 'border-slate-200/90 bg-white/85 text-slate-900 shadow-xs hover:border-amber-400/70 hover:bg-amber-50/70'
                          : 'border-white/[0.12] bg-white/[0.06] text-white hover:border-amber-400/40 hover:bg-white/[0.1]'
                      }`}
                    >
                      <UserPlus className={`h-[17px] w-[17px] shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-300'}`} />
                      <span>Create account</span>
                    </button>
                  )}

                  <div className="flex items-center gap-3 py-0.5">
                    <div className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-white/[0.09]'}`} />
                    <span className={`text-[10px] font-semibold uppercase tracking-[0.14em] ${
                      isLight ? 'text-slate-400' : 'text-zinc-500'
                    }`}>
                      or
                    </span>
                    <div className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-white/[0.09]'}`} />
                  </div>

                  <button
                    type="button"
                    onClick={handleGoogleLogin}
                    disabled={authActionBusy}
                    aria-busy={isGoogleOpening}
                    className={`flex min-h-[48px] w-full cursor-pointer items-center justify-center gap-3 rounded-full border text-[14px] font-semibold backdrop-blur-md transition-all duration-150 active:scale-[0.985] touch-manipulation disabled:opacity-70 ${
                      isLight
                        ? 'border-slate-200/90 bg-white text-slate-800 shadow-xs hover:bg-slate-50'
                        : 'border-white/[0.12] bg-white/[0.05] text-white hover:bg-white/[0.1]'
                    }`}
                  >
                    {isGoogleOpening ? (
                      <>
                        <Loader2 className={`h-4 w-4 animate-spin shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                        <span>Opening Google…</span>
                      </>
                    ) : (
                      <>
                        <GoogleIcon />
                        <span>Continue with Google</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </section>
          ) : (
          <fieldset
            ref={cardRef}
            disabled={authActionBusy}
            aria-busy={authActionBusy}
            className="jdlx-auth-enter relative m-0 w-full min-w-0 scroll-mt-16 border-0 p-0"
          >
            {/* Native inline top bar inside form column (no sticky page header) */}
            <div className="mb-5">
              <div className="mb-5 flex h-10 items-center justify-between gap-2 pr-12 sm:pr-0">
                {!(wantsPasswordChange && chatToken) && !googleSignupTicket ? (
                  <button
                    type="button"
                    onClick={() => switchAuthMode('welcome')}
                    className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold backdrop-blur-md transition-colors active:scale-95 ${
                      isLight
                        ? 'border-slate-200/90 bg-white/85 text-slate-800 shadow-xs hover:bg-white'
                        : 'border-white/[0.1] bg-white/[0.06] text-zinc-100 hover:bg-white/[0.1]'
                    }`}
                  >
                    <ArrowLeft className="h-4 w-4 shrink-0" />
                    <span>Back</span>
                  </button>
                ) : wantsPasswordChange && chatToken ? (
                  <button
                    type="button"
                    onClick={handleBackFromPasswordChange}
                    className={`inline-flex h-10 cursor-pointer items-center gap-1.5 rounded-full border px-3.5 text-xs font-semibold backdrop-blur-md transition-colors active:scale-95 ${
                      isLight
                        ? 'border-slate-200/90 bg-white/85 text-slate-800 shadow-xs hover:bg-white'
                        : 'border-white/[0.1] bg-white/[0.06] text-zinc-100 hover:bg-white/[0.1]'
                    }`}
                  >
                    <ArrowLeft className="h-4 w-4 shrink-0" />
                    <span>Back to Chat</span>
                  </button>
                ) : (
                  <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10.5px] font-bold uppercase tracking-[0.12em] ${
                    authMode === 'changepassword'
                      ? isLight
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-amber-500/25 bg-amber-500/10 text-amber-300'
                      : isLight
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                        : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  }`}>
                    {authMode === 'changepassword'
                      ? <KeyRound className="h-3 w-3" />
                      : <ShieldCheck className="h-3 w-3" />}
                    <span>
                      {authMode === 'changepassword' ? 'Account security' : 'Google verified'}
                    </span>
                  </span>
                )}

                <div className="flex items-center gap-2">
                  <div className={`h-8 w-8 overflow-hidden rounded-xl border p-0.5 ${
                    isLight ? 'border-slate-200 bg-white shadow-xs' : 'border-[#facc15]/30 bg-white'
                  }`}>
                    <img src={officialChatLogo || '/logo192.png'} alt={chatBrandName} className="h-full w-full object-contain" />
                  </div>
                </div>
              </div>

              <h1 className={`text-[26px] sm:text-[28px] font-black leading-tight tracking-tight ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}>
                {authMode === 'signin'
                  ? 'Welcome back'
                  : authMode === 'changepassword'
                    ? 'Change Password'
                    : googleSignupTicket ? 'Finish Google sign-up' : 'Create your account'}
              </h1>

              <p className={`mt-1.5 text-[13.5px] leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                {authMode === 'signin'
                  ? 'Sign in with your username, email or mobile number to jump right back into your chats.'
                  : authMode === 'changepassword'
                    ? 'Enter your current password and choose a strong new password (8+ chars, uppercase, lowercase and number).'
                    : googleSignupTicket
                      ? 'Google verified your email. Add your handle, mobile number and password to complete your Chat profile.'
                      : 'Set up your unique handle, email and mobile number so contacts can reach you easily.'}
              </p>
            </div>

            {/* Invite Referral Banner */}
            {inviteRef && (
              <div className={`mb-4 flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[12px] font-medium leading-snug ${
                isLight
                  ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                  : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-200'
              }`}>
                <div className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-xl ${
                  isLight ? 'bg-amber-200/60 text-amber-800' : 'bg-amber-400/15 text-amber-300'
                }`}>
                  <UserPlus className="h-3.5 w-3.5" />
                </div>
                <span className="min-w-0 break-words">
                  Invited by <strong className="font-semibold">@{inviteRef}</strong>. Sign in or create an account to connect.
                </span>
              </div>
            )}

            {registrationClosed && (
              <div className={`mb-4 flex items-center gap-2.5 rounded-2xl border px-3.5 py-2.5 text-[12px] font-medium leading-snug ${
                isLight
                  ? 'border-amber-200 bg-amber-50/80 text-amber-950'
                  : 'border-amber-500/25 bg-amber-500/[0.08] text-amber-200'
              }`}>
                <span className="min-w-0 break-words">
                  New registrations are currently closed. Existing users can sign in as usual.
                </span>
              </div>
            )}

            {/* Tactile Segmented Mode Switcher */}
            <div
              role="tablist"
              onKeyDown={moveChoice}
              aria-label="Account actions"
              className={`mb-4 grid ${chatToken ? (registrationClosed ? 'grid-cols-2' : 'grid-cols-3') : (registrationClosed ? 'grid-cols-1' : 'grid-cols-2')} gap-1.5 rounded-2xl p-1.5 ${
                isLight ? 'bg-slate-100/90' : 'bg-white/[0.05]'
              }`}
            >
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'signin'}
                tabIndex={authMode === 'signin' ? 0 : -1}
                onClick={() => switchAuthMode('signin')}
                className={`flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-1.5 py-2 sm:px-2 whitespace-nowrap ${
                  chatToken ? 'text-[11px] min-[390px]:text-xs' : 'text-xs'
                } font-semibold transition-all ${
                  authMode === 'signin'
                    ? isLight
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-[#1f232a] text-amber-300 shadow-sm ring-1 ring-white/10'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <LogIn className={`h-3.5 w-3.5 shrink-0 ${chatToken ? 'hidden min-[400px]:block' : ''}`} />
                <span>Sign in</span>
              </button>

              {!registrationClosed && (
              <button
                type="button"
                role="tab"
                aria-selected={authMode === 'register'}
                tabIndex={authMode === 'register' ? 0 : -1}
                onClick={() => switchAuthMode('register')}
                className={`flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-1.5 py-2 sm:px-2 whitespace-nowrap ${
                  chatToken ? 'text-[11px] min-[390px]:text-xs' : 'text-xs'
                } font-semibold transition-all ${
                  authMode === 'register'
                    ? isLight
                      ? 'bg-white text-slate-900 shadow-sm'
                      : 'bg-[#1f232a] text-amber-300 shadow-sm ring-1 ring-white/10'
                    : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                }`}
              >
                <UserPlus className={`h-3.5 w-3.5 shrink-0 ${chatToken ? 'hidden min-[400px]:block' : ''}`} />
                <span>Create account</span>
              </button>
              )}

              {chatToken && (
                <button
                  type="button"
                  role="tab"
                  aria-selected={authMode === 'changepassword'}
                  tabIndex={authMode === 'changepassword' ? 0 : -1}
                  onClick={() => switchAuthMode('changepassword')}
                  className={`flex min-h-[42px] cursor-pointer items-center justify-center gap-1.5 rounded-xl px-1.5 py-2 sm:px-2 whitespace-nowrap text-[11px] min-[390px]:text-xs font-semibold transition-all ${
                    authMode === 'changepassword'
                      ? isLight
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'bg-[#1f232a] text-amber-300 shadow-sm ring-1 ring-white/10'
                      : isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                  }`}
                >
                  <KeyRound className="hidden h-3.5 w-3.5 shrink-0 min-[400px]:block" />
                  <span className="truncate">Password</span>
                </button>
              )}
            </div>

            {/* Error Alert */}
            {errorMsg && (
              <div
                ref={errorRef}
                role="alert"
                className={`mb-4 flex items-start gap-2.5 rounded-2xl border px-3.5 py-3 text-xs font-medium animate-shake ${
                  isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-700'
                    : 'border-rose-500/25 bg-rose-500/10 text-rose-300'
                }`}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 flex-1 break-words leading-snug">{errorMsg}</span>
                <button
                  type="button"
                  onClick={() => setErrorMsg('')}
                  aria-label="Dismiss error"
                  className={`-mr-1 -mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg transition-colors ${
                    isLight ? 'hover:bg-rose-100 text-rose-600' : 'hover:bg-rose-500/20 text-rose-300'
                  }`}
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {/* TAB 1: SIGN IN FORM */}
            {authMode === 'signin' && (
              <form onSubmit={handleSignInSubmit} className="space-y-3.5">
                {/* Identifier Input */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label htmlFor="login-identifier" className="field-label flex items-center gap-1.5">
                      <IdentifierKindIcon
                        kind={detectedLoginType?.kind}
                        className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}
                      />
                      <span>Username, Email or Mobile</span>
                    </label>
                    {detectedLoginType && (
                      <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] font-bold animate-fade-in ${
                        detectedLoginType.color
                      } ${isLight ? 'bg-slate-100' : 'bg-white/[0.06]'}`}>
                        <CheckCircle className="h-3 w-3 shrink-0" />
                        <span>{detectedLoginType.label}</span>
                      </span>
                    )}
                  </div>

                  <div className={compositeBoxClass('px-3')}>
                    <IdentifierKindIcon
                      kind={detectedLoginType?.kind}
                      className={`mr-2.5 h-4 w-4 shrink-0 ${
                        detectedLoginType
                          ? detectedLoginType.color
                          : isLight ? 'text-slate-400' : 'text-zinc-500'
                      }`}
                    />
                    <input
                      id="login-identifier"
                      type="text"
                      inputMode="text"
                      autoComplete="username"
                      aria-label="Username, email address or mobile number"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck="false"
                      placeholder="@username, email or mobile"
                      value={loginIdentifier}
                      onChange={(e) => {
                        if (errorMsg) setErrorMsg('')
                        setLoginIdentifier(e.target.value)
                      }}
                      className={`min-w-0 flex-1 bg-transparent py-2.5 text-sm font-medium placeholder:font-normal focus:outline-none ${
                        isLight
                          ? 'text-slate-900 placeholder:text-slate-400'
                          : 'text-white placeholder:text-zinc-500'
                      }`}
                      required
                    />
                    {loginIdentifier && (
                      <button
                        type="button"
                        onClick={(event) => {
                          setLoginIdentifier('')
                          setErrorMsg('')
                          event.currentTarget.form?.querySelector('#login-identifier')?.focus()
                        }}
                        aria-label="Clear username, email or mobile"
                        className={`ml-1 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors ${
                          isLight ? 'text-slate-400 hover:bg-slate-100 hover:text-slate-700' : 'text-zinc-400 hover:bg-white/[0.08] hover:text-white'
                        }`}
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* Password Input */}
                <PasswordInputField
                  id="login-password"
                  label="Password"
                  value={loginPassword}
                  onChange={(e) => {
                    if (errorMsg) setErrorMsg('')
                    setLoginPassword(e.target.value)
                  }}
                  showPassword={showLoginPassword}
                  onToggleVisibility={() => setShowLoginPassword((prev) => !prev)}
                  autoComplete="current-password"
                  placeholder="Enter your password"
                  isLight={isLight}
                />

                {/* Sign In Submit Button */}
                <button
                  type="submit"
                  disabled={loading}
                  className="ui-btn ui-btn-primary mt-1 min-h-[48px] w-full rounded-2xl text-[14.5px] font-bold touch-manipulation"
                >
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin text-[#171204]" />
                  ) : (
                    <>
                      <span>Sign in to {chatBrandName}</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>

                {/* Quick Navigation & Support Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  {!registrationClosed && (
                  <button
                    type="button"
                    onClick={() => switchAuthMode('register')}
                    className={`text-xs font-semibold underline-offset-4 transition-colors hover:underline ${
                      isLight ? 'text-amber-700 hover:text-amber-900' : 'text-amber-400 hover:text-amber-300'
                    }`}
                  >
                    Create an account →
                  </button>
                  )}
                  <Link
                    to="/support"
                    className={`text-xs font-medium underline-offset-4 transition-colors hover:underline ${
                      isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Trouble signing in?
                  </Link>
                </div>
              </form>
            )}

            {/* TAB 3: CHANGE PASSWORD FORM */}
            {authMode === 'changepassword' && (
              <form onSubmit={handleChangePasswordSubmit} className="space-y-3.5">
                <div className={`flex items-start gap-2.5 rounded-2xl border p-3 text-[11.5px] leading-relaxed ${
                  isLight
                    ? 'border-amber-200/80 bg-amber-50/70 text-amber-900'
                    : 'border-amber-500/20 bg-amber-500/[0.07] text-amber-200'
                }`}>
                  <KeyRound className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Changing your password signs you out of all devices. You will need to sign in again using your new password.
                  </span>
                </div>

                <PasswordInputField
                  id="cp-current-password"
                  label="Current Password"
                  value={cpCurrentPassword}
                  onChange={(e) => {
                    if (errorMsg) setErrorMsg('')
                    setCpCurrentPassword(e.target.value)
                  }}
                  showPassword={cpShowCurrent}
                  onToggleVisibility={() => setCpShowCurrent((prev) => !prev)}
                  autoComplete="current-password"
                  placeholder="Enter your current password"
                  isLight={isLight}
                />

                <div>
                  <PasswordInputField
                    id="cp-new-password"
                    label="New Password"
                    value={cpNewPassword}
                    onChange={(e) => {
                      if (errorMsg) setErrorMsg('')
                      setCpNewPassword(e.target.value)
                    }}
                    showPassword={cpShowNew}
                    onToggleVisibility={() => setCpShowNew((prev) => !prev)}
                    autoComplete="new-password"
                    placeholder="Min 8 chars (A-Z, a-z, 0-9)"
                    isLight={isLight}
                  />
                  <PasswordStrengthIndicator password={cpNewPassword} isLight={isLight} />
                </div>

                <PasswordInputField
                  id="cp-confirm-password"
                  label="Confirm New Password"
                  value={cpConfirmPassword}
                  onChange={(e) => {
                    if (errorMsg) setErrorMsg('')
                    setCpConfirmPassword(e.target.value)
                  }}
                  showPassword={cpShowConfirm}
                  onToggleVisibility={() => setCpShowConfirm((prev) => !prev)}
                  autoComplete="new-password"
                  placeholder="Re-enter your new password"
                  isLight={isLight}
                  badge={
                    cpPasswordsMatch ? (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-500">
                        <CheckCircle className="h-3 w-3" />
                        <span>Matches</span>
                      </span>
                    ) : cpPasswordsMismatch ? (
                      <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-rose-500">
                        <XCircle className="h-3 w-3" />
                        <span>Does not match</span>
                      </span>
                    ) : null
                  }
                />

                <button
                  type="submit"
                  disabled={loading}
                  className="ui-btn ui-btn-primary mt-1 min-h-[48px] w-full rounded-2xl text-[14px] font-bold touch-manipulation"
                >
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin text-[#171204]" />
                  ) : (
                    <>
                      <span>Change Password &amp; Sign Out Everywhere</span>
                      <Lock className="h-4 w-4" />
                    </>
                  )}
                </button>

                <div className="pt-0.5 text-center">
                  <button
                    type="button"
                    onClick={handleBackFromPasswordChange}
                    className={`inline-flex items-center gap-1 text-xs font-semibold underline-offset-4 transition-colors hover:underline ${
                      isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    <ArrowLeft className="h-3.5 w-3.5" />
                    <span>{chatToken ? 'Back to Chat' : 'Back to Sign in'}</span>
                  </button>
                </div>
              </form>
            )}

            {/* TAB 2: CREATE ACCOUNT FORM */}
            {authMode === 'register' && !registrationClosed && (
              <form onSubmit={handleRegisterSubmit} className="space-y-4">
                {googleSignupTicket && (
                  <div className={`flex items-start gap-2.5 rounded-2xl border p-3 text-[12px] font-medium leading-snug ${
                    isLight
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                      : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
                  }`}>
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>
                      Google account verified. Choose your username, password, mobile number and gender to create your Chat id.
                    </span>
                  </div>
                )}

                {/* Group 1: Public Profile */}
                <div className={`space-y-3 rounded-2xl border p-3.5 ${
                  isLight ? 'border-slate-200/80 bg-slate-50/60' : 'border-white/[0.06] bg-white/[0.02]'
                }`}>
                  <div className={`text-[10.5px] font-bold uppercase tracking-[0.12em] ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    1. Your Profile
                  </div>

                  {/* Full Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="reg-fullname" className="field-label flex items-center gap-1.5">
                      <User className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                      <span>Full Name</span>
                    </label>
                    <input
                      id="reg-fullname"
                      type="text"
                      inputMode="text"
                      autoComplete="name"
                      aria-label="Full name"
                      autoCapitalize="words"
                      autoCorrect="off"
                      placeholder="e.g. Jaydev Mahato"
                      value={regFullName}
                      onChange={(e) => {
                        if (errorMsg) setErrorMsg('')
                        setRegFullName(e.target.value)
                      }}
                      className="ui-input"
                      required
                    />
                  </div>

                  {/* Unique Handle (@username) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="reg-username" className="field-label flex items-center gap-1.5">
                        <AtSign className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                        <span>Unique Handle</span>
                      </label>
                      <span className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        No email domains
                      </span>
                    </div>

                    <div className={compositeBoxClass('overflow-hidden')}>
                      <span className={`flex h-full min-h-[46px] shrink-0 items-center border-r px-3.5 font-black text-sm ${
                        isLight
                          ? 'border-slate-200 bg-slate-50 text-amber-600'
                          : 'border-white/[0.08] bg-white/[0.04] text-[#facc15]'
                      }`}>
                        @
                      </span>
                      <input
                        id="reg-username"
                        type="text"
                        inputMode="text"
                        autoComplete="off"
                        aria-label="Unique username handle"
                        aria-invalid={usernameStatus.available === false}
                        aria-describedby={usernameStatus.message ? 'handle-status' : undefined}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck="false"
                        placeholder="choose_handle"
                        value={regUsername}
                        onChange={(e) => handleUsernameChange(e.target.value)}
                        className={`min-w-0 flex-1 bg-transparent px-3 py-2.5 font-mono text-sm font-medium placeholder:font-normal focus:outline-none ${
                          isLight
                            ? 'text-slate-900 placeholder:text-slate-400'
                            : 'text-white placeholder:text-zinc-500'
                        }`}
                        required
                      />
                      <div className="flex shrink-0 items-center pr-3">
                        {usernameStatus.checking && (
                          <Loader2 className="h-4 w-4 animate-spin text-amber-500" />
                        )}
                        {!usernameStatus.checking && usernameStatus.available === true && (
                          <CheckCircle className="h-4 w-4 text-emerald-500" />
                        )}
                        {!usernameStatus.checking && usernameStatus.available === false && (
                          <XCircle className="h-4 w-4 text-rose-500" />
                        )}
                      </div>
                    </div>

                    {usernameStatus.message && (
                      <p
                        id="handle-status"
                        aria-live="polite"
                        className={`break-words text-[11px] font-medium transition-all ${
                          usernameStatus.available === true
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : usernameStatus.available === false
                              ? 'text-rose-500'
                              : isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}
                      >
                        {usernameStatus.message}
                      </p>
                    )}
                  </div>

                  {/* Gender — Tactile Mobile Pill Selector */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span id="reg-gender-label" className="field-label flex items-center gap-1.5">
                        <Users className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                        <span>Gender</span>
                      </span>
                      {regGender && (
                        <span className="text-[10.5px] font-semibold text-emerald-500">
                          Selected
                        </span>
                      )}
                    </div>
                    <div
                      role="radiogroup"
                      onKeyDown={moveChoice}
                      aria-labelledby="reg-gender-label"
                      className={`grid grid-cols-2 gap-2 rounded-xl ${
                        errorMsg === 'Please select your gender.' ? 'ring-2 ring-rose-500/60 p-1' : ''
                      }`}
                    >
                      {GENDER_OPTIONS.map((opt) => {
                        const selected = regGender === opt.value
                        return (
                          <button
                            key={opt.value}
                            type="button"
                            role="radio"
                            tabIndex={selected || (!regGender && opt === GENDER_OPTIONS[0]) ? 0 : -1}
                            aria-checked={selected}
                            onClick={() => {
                              if (errorMsg) setErrorMsg('')
                              setRegGender(opt.value)
                            }}
                            className={`flex min-h-[42px] items-center justify-between gap-1.5 rounded-xl border px-3 py-2 text-left text-xs font-semibold transition-all ${
                              selected
                                ? isLight
                                  ? 'border-amber-500 bg-amber-50 text-amber-950 shadow-xs'
                                  : 'border-[#facc15] bg-[#facc15]/15 text-amber-200'
                                : isLight
                                  ? 'border-slate-200 bg-white text-slate-700 hover:border-slate-300'
                                  : 'border-white/[0.09] bg-[#14171b] text-zinc-300 hover:border-white/20'
                            }`}
                          >
                            <span className="truncate">{opt.label}</span>
                            {selected && (
                              <Check className={`h-3.5 w-3.5 shrink-0 ${
                                isLight ? 'text-amber-600' : 'text-[#facc15]'
                              }`} />
                            )}
                          </button>
                        )
                      })}
                    </div>
                  </div>
                </div>

                {/* Group 2: Contact & Security */}
                <div className={`space-y-3 rounded-2xl border p-3.5 ${
                  isLight ? 'border-slate-200/80 bg-slate-50/60' : 'border-white/[0.06] bg-white/[0.02]'
                }`}>
                  <div className={`text-[10.5px] font-bold uppercase tracking-[0.12em] ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    2. Contact &amp; Security
                  </div>

                  {/* Email Address */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="reg-email" className="field-label flex items-center gap-1.5">
                        <Mail className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                        <span>Email Address</span>
                      </label>
                      {googleSignupTicket && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-500">
                          <CheckCircle className="h-3 w-3" />
                          <span>Verified by Google</span>
                        </span>
                      )}
                    </div>
                    <input
                      id="reg-email"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      aria-label="Email address"
                      autoCapitalize="none"
                      autoCorrect="off"
                      spellCheck="false"
                      placeholder="you@example.com"
                      value={regEmail}
                      onChange={(e) => {
                        if (errorMsg) setErrorMsg('')
                        setRegEmail(e.target.value)
                      }}
                      readOnly={Boolean(googleSignupTicket)}
                      className={`ui-input ${googleSignupTicket ? 'cursor-not-allowed opacity-75' : ''}`}
                      required
                    />
                  </div>

                  {/* Mobile Number (Indian +91 Composite Input) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="reg-phone" className="field-label flex items-center gap-1.5">
                        <Smartphone className={`h-3.5 w-3.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                        <span>Mobile Number</span>
                      </label>
                      {regPhone.length === 10 && (
                        <span className="inline-flex items-center gap-1 text-[10.5px] font-bold text-emerald-500 animate-fade-in">
                          <CheckCircle className="h-3 w-3" />
                          <span>Valid 10-digit</span>
                        </span>
                      )}
                    </div>

                    <div className={compositeBoxClass(
                      `overflow-hidden ${regPhone.length === 10 ? (isLight ? '!border-emerald-500/70' : '!border-emerald-500/60') : ''}`
                    )}>
                      <div className={`flex h-full min-h-[46px] shrink-0 select-none items-center gap-1.5 border-r px-3 ${
                        isLight
                          ? 'border-slate-200 bg-slate-50 text-slate-800'
                          : 'border-white/[0.08] bg-white/[0.04] text-zinc-200'
                      }`}>
                        <span className="text-sm leading-none" role="img" aria-label="India flag">🇮🇳</span>
                        <span className={`text-xs font-black ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>+91</span>
                      </div>
                      <input
                        id="reg-phone"
                        type="tel"
                        inputMode="numeric"
                        pattern="[0-9 ]*"
                        title="Enter a 10-digit Indian mobile number"
                        aria-label="Indian mobile number"
                        autoComplete="tel-national"
                        placeholder="98765 43210"
                        value={formatIndianPhone(regPhone)}
                        onChange={handlePhoneChange}
                        required
                        className={`min-w-0 flex-1 bg-transparent px-3 py-2.5 text-sm font-medium tracking-wide placeholder:font-normal focus:outline-none ${
                          isLight
                            ? 'text-slate-900 placeholder:text-slate-400'
                            : 'text-white placeholder:text-zinc-500'
                        }`}
                      />
                      {regPhone.length === 10 && (
                        <CheckCircle className="mr-3 h-4 w-4 shrink-0 text-emerald-500 animate-fade-in pointer-events-none" />
                      )}
                    </div>

                    <p className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      10-digit Indian mobile number (e.g. 98765 43210)
                    </p>
                  </div>

                  {/* Create Password + Live Requirements & Strength */}
                  <div>
                    <PasswordInputField
                      id="reg-password"
                      label="Create Password"
                      value={regPassword}
                      onChange={(e) => {
                        if (errorMsg) setErrorMsg('')
                        setRegPassword(e.target.value)
                      }}
                      showPassword={showRegPassword}
                      onToggleVisibility={() => setShowRegPassword((prev) => !prev)}
                      autoComplete="new-password"
                      placeholder="Min 8 chars (A-Z, a-z, 0-9)"
                      isLight={isLight}
                    />
                    <PasswordStrengthIndicator password={regPassword} isLight={isLight} />
                  </div>
                </div>

                {googleSignupTicket && (
                  <button
                    type="button"
                    onClick={() => switchAuthMode('signin')}
                    className={`w-full py-1 text-center text-[11.5px] font-medium hover:underline ${
                      isLight ? 'text-slate-600' : 'text-zinc-400'
                    }`}
                  >
                    Cancel and use a different sign-in method
                  </button>
                )}

                {/* Terms & Conditions Agreement */}
                <label
                  htmlFor="terms-checkbox"
                  className={`flex cursor-pointer select-none items-start gap-3 rounded-2xl border p-3.5 transition-colors ${
                    termsAgreed
                      ? isLight
                        ? 'border-amber-300 bg-amber-50/50'
                        : 'border-amber-400/30 bg-amber-400/[0.06]'
                      : isLight
                        ? 'border-slate-200 bg-slate-50/70 hover:border-slate-300'
                        : 'border-white/[0.08] bg-white/[0.03] hover:border-white/15'
                  }`}
                >
                  <input
                    type="checkbox"
                    id="terms-checkbox"
                    checked={termsAgreed}
                    onChange={(e) => {
                      if (errorMsg) setErrorMsg('')
                      setTermsAgreed(e.target.checked)
                    }}
                    className={`mt-0.5 h-5 w-5 shrink-0 rounded-md accent-amber-500 transition-colors ${
                      isLight ? 'border-slate-300' : 'border-white/20'
                    }`}
                  />
                  <span className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                    I am at least 13 and have parental or guardian permission if under 18. I agree to the{' '}
                    <Link
                      to="/terms"
                      onClick={(e) => readPolicy(e, '/terms')}
                      className="font-semibold underline underline-offset-2 hover:text-amber-500"
                    >
                      Terms &amp; Conditions
                    </Link>{' '}
                    and{' '}
                    <Link
                      to="/privacy"
                      onClick={(e) => readPolicy(e, '/privacy')}
                      className="font-semibold underline underline-offset-2 hover:text-amber-500"
                    >
                      Privacy Policy
                    </Link>.
                  </span>
                </label>

                <GuardianHelp inSignup />

                {/* Register Submit Button */}
                <button
                  type="submit"
                  disabled={loading || !termsAgreed}
                  className={`ui-btn ui-btn-primary min-h-[48px] w-full rounded-2xl text-[14.5px] font-bold touch-manipulation ${
                    !termsAgreed ? 'opacity-50 cursor-not-allowed' : ''
                  }`}
                >
                  {loading ? (
                    <Loader2 className="h-5 w-5 animate-spin text-[#171204]" />
                  ) : (
                    <>
                      <span>Create account &amp; enter chat</span>
                      <ArrowRight className="h-4 w-4" />
                    </>
                  )}
                </button>

                {!termsAgreed && (
                  <p className={`text-center text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                    Tick the Terms &amp; Privacy box above to continue
                  </p>
                )}

                <div className="pt-0.5 text-center">
                  <button
                    type="button"
                    onClick={() => switchAuthMode('signin')}
                    className={`text-xs font-semibold underline-offset-4 transition-colors hover:underline ${
                      isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                    }`}
                  >
                    Already have an account? Sign in →
                  </button>
                </div>
              </form>
            )}

            {/* Google OAuth Section */}
            {showGoogleSection && (
              <>
                <div className="flex items-center gap-3 py-3.5">
                  <div className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-white/[0.08]'}`} />
                  <span className={`text-[10.5px] font-semibold uppercase tracking-[0.14em] ${
                    isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`}>
                    or continue with
                  </span>
                  <div className={`h-px flex-1 ${isLight ? 'bg-slate-200' : 'bg-white/[0.08]'}`} />
                </div>

                <button
                  type="button"
                  onClick={handleGoogleLogin}
                  disabled={authActionBusy}
                  aria-busy={isGoogleOpening}
                  className="ui-btn ui-btn-secondary min-h-[48px] w-full gap-3 rounded-2xl text-sm font-semibold touch-manipulation disabled:opacity-70"
                >
                  {isGoogleOpening ? (
                    <>
                      <Loader2 className={`h-4 w-4 animate-spin shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <span>Opening Google…</span>
                    </>
                  ) : (
                    <>
                      <GoogleIcon />
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>
              </>
            )}

            {/* Security & Account Isolation Guarantee */}
            <div className={`mt-5 space-y-2 border-t pt-4 ${isLight ? 'border-slate-200/90' : 'border-white/[0.07]'}`}>
              <div className={`flex items-start gap-2.5 text-[11.5px] leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                <Lock className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${isLight ? 'text-amber-700' : 'text-amber-400'}`} />
                <span>
                  <strong className={`font-semibold ${isLight ? 'text-slate-900' : 'text-zinc-200'}`}>Isolated account.</strong>{' '}
                  Sign in anytime with your username, email or mobile number and password.
                </span>
              </div>
              <div className={`flex items-center gap-2.5 text-[11px] font-medium ${
                isLight ? 'text-slate-500' : 'text-zinc-500'
              }`}>
                <CheckCircle className={`h-3.5 w-3.5 shrink-0 ${isLight ? 'text-emerald-600' : 'text-emerald-500'}`} />
                <span>Encrypted messaging · Private and secure</span>
              </div>
            </div>
          </fieldset>
          )}

          {/* Web-only Official Android APK Promo Card (strictly hidden inside Android/native APK & Play builds) */}
          {!IS_PLAY_BUILD && !IS_ANDROID_BUILD && !isNativeApp && !isGoogleCallbackPending && authMode !== 'changepassword' && (
            <a
              href="/downloads/official-chat.apk"
              download="official-chat.apk"
              className={`mt-2.5 flex items-center justify-between gap-3 rounded-2xl border px-3 py-2 backdrop-blur-md transition-colors ${
                isLight
                  ? 'border-slate-200/80 bg-white/75 text-slate-800 hover:bg-white shadow-xs'
                  : 'border-white/[0.08] bg-white/[0.04] text-zinc-200 hover:bg-white/[0.08]'
              }`}
            >
              <div className="flex min-w-0 items-center gap-2.5">
                <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                  isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-[#facc15]'
                }`}>
                  <Smartphone className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="truncate text-[11.5px] font-bold">Get the {chatBrandName} Android App</p>
                  <p className={`truncate text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Faster calls &amp; instant push alerts
                  </p>
                </div>
              </div>
              <span className={`inline-flex shrink-0 items-center gap-1 rounded-full px-2.5 py-1 text-[10.5px] font-bold ${
                isLight ? 'bg-slate-900 text-white' : 'bg-[#facc15] text-[#171204]'
              }`}>
                <Download className="h-3 w-3" />
                <span>APK</span>
              </span>
            </a>
          )}
        </main>

        {/* Minimal Footer Links */}
        <footer className={`shrink-0 py-1.5 pb-[max(0.6rem,env(safe-area-inset-bottom,0px))] text-center text-[10.5px] font-medium ${
          isLight ? 'text-slate-500' : 'text-zinc-500'
        }`}>
          <nav aria-label="Legal and support" className="flex flex-wrap items-center justify-center gap-x-0.5 gap-y-0 sm:flex-nowrap sm:whitespace-nowrap">
            {[
              { to: '/terms', label: 'Terms' },
              { to: '/privacy', label: 'Privacy' },
              { to: '/about', label: 'About' },
              { to: '/support', label: 'Support' },
              { to: '/grievance', label: 'Grievance' },
              ...(authMode === 'welcome' ? [{ to: '/child-safety', label: 'Parent help' }] : []),
              { to: '/delete-account', label: 'Delete Account' },
            ].map((item) => (
              <Link
                key={item.to}
                to={item.to}
                onClick={item.to === '/terms' || item.to === '/privacy' ? (e) => readPolicy(e, item.to) : undefined}
                className={`inline-flex min-h-[26px] items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  isLight
                    ? 'text-slate-500 hover:bg-slate-200/60 hover:text-slate-900'
                    : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                {item.label}
              </Link>
            ))}
            <a
              href={CHAT_WEBSITE}
              target="_blank"
              rel="noopener noreferrer"
              className={`inline-flex min-h-[26px] items-center rounded-full px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-200/60 hover:text-slate-900'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              Website
            </a>
          </nav>
        </footer>
      </div>

      <AppOnlyFeatureNotice
        open={showIosThemeNotice}
        eyebrow={IOS_THEME_LOCK_NOTICE.eyebrow}
        featureTitle={IOS_THEME_LOCK_NOTICE.title}
        message={IOS_THEME_LOCK_NOTICE.message}
        detail={IOS_THEME_LOCK_NOTICE.detail}
        onClose={() => setShowIosThemeNotice(false)}
        isLight={isLight}
      />
    </div>
    {PolicyPage && (
      <div role="dialog" aria-modal="true" tabIndex={-1} ref={policyRef}
        aria-label={policy === '/terms' ? 'Terms & Conditions' : 'Privacy Policy'}
        className="fixed inset-0 z-50">
        <Suspense fallback={
          <div className="flex h-full items-center justify-center gap-3 bg-zinc-950 text-white">
            <Loader2 className="h-5 w-5 animate-spin" role="status" aria-label="Loading document" />
            <button type="button" onClick={closePolicy}>Back to registration</button>
          </div>
        }>
          <PolicyPage onReturnToSignup={closePolicy} />
        </Suspense>
      </div>
    )}
  </>)
}
