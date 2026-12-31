import { useState, useEffect, useRef, useCallback } from 'react'
import { useNavigate, useLocation, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { ArrowLeft, Loader2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import LegalContent from './LegalContent'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'
import { executePolicyAccept, resolvePostAcceptTarget } from '../utils/legalAcceptHelper'

const loadChatConversation = () => import('../pages/ChatConversation')
const loadChatLogin = () => import('../pages/ChatLogin')

export default function LegalPolicyPage({
  title,
  subtitle,
  icon: Icon,
  brandingField,
  defaultContent,
  contentId,
  checkboxId,
  primaryLabel,
  companionLabel,
  companionTo,
  readErrorMessage,
  acceptToastMessage,
  idleButtonLabel,
  scrollHint,
  onReturnToSignup,
}) {
  const navigate = useNavigate()
  const location = useLocation()
  const {
    officialChatName,
    officialChatLogo,
    supportEmail: storeSupportEmail,
    resolvedChatTheme,
    termsAccepted,
    acceptTerms,
    chatToken,
    chatUser,
  } = useChatStore(useShallow((state) => ({
    officialChatName: state.officialChatName,
    officialChatLogo: state.officialChatLogo,
    supportEmail: state.supportEmail,
    resolvedChatTheme: state.resolvedChatTheme,
    termsAccepted: state.termsAccepted,
    acceptTerms: state.acceptTerms,
    chatToken: state.chatToken,
    chatUser: state.chatUser,
  })))

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const activeSupportEmail = storeSupportEmail || DEFAULT_SUPPORT_EMAIL
  const isChatAuthed = Boolean(chatToken && chatUser?.id)

  const contentRef = useRef(null)
  const mountedRef = useRef(true)
  const submittingRef = useRef(false)
  const preloadPromiseRef = useRef(null)
  const [scrolled, setScrolled] = useState(Boolean(termsAccepted))
  const [accepted, setAccepted] = useState(Boolean(termsAccepted))
  const [customPolicyContent, setCustomPolicyContent] = useState('')
  const policyContent = (customPolicyContent || defaultContent).replaceAll('support@jdlxmobile.in', activeSupportEmail)
  const [contentLoaded, setContentLoaded] = useState(false)
  const [isContinuing, setIsContinuing] = useState(false)

  useEffect(() => {
    mountedRef.current = true
    return () => { mountedRef.current = false }
  }, [])

  useEffect(() => {
    let active = true
    ;(async () => {
      try {
        const res = await apiFetch('/chat/branding', {
          headers: { Accept: 'application/json' },
          timeoutMs: 3500,
        })
        if (res.ok) {
          const json = await res.json()
          const data = json?.data || {}
          if (active && typeof data.support_email === 'string' && data.support_email.trim()) {
            useChatStore.setState({ supportEmail: data.support_email.trim() })
          }
          const remoteText = data[brandingField]
          if (active && typeof remoteText === 'string' && remoteText.trim()) {
            setCustomPolicyContent(remoteText)
          } else if (active) {
            setCustomPolicyContent('')
          }
        }
      } catch {
        /* fall back to built-in policy copy */
      } finally {
        if (active) setContentLoaded(true)
      }
    })()
    return () => { active = false }
  }, [brandingField])

  const getPreloadPromise = useCallback(() => {
    if (!preloadPromiseRef.current) {
      const loader = isChatAuthed ? loadChatConversation : loadChatLogin
      preloadPromiseRef.current = loader().catch((err) => {
        preloadPromiseRef.current = null
        throw err
      })
    }
    return preloadPromiseRef.current
  }, [isChatAuthed])

  useEffect(() => {
    if (!contentLoaded) return
    // Warm up the destination route chunk while reading so tapping Continue transitions smoothly.
    getPreloadPromise().catch(() => {})
  }, [contentLoaded, getPreloadPromise])

  const updateScrollState = useCallback(() => {
    const el = contentRef.current
    if (!el) return
    const fitsWithoutScroll = el.scrollHeight <= el.clientHeight + 12
    const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 16
    if (fitsWithoutScroll || atBottom) {
      setScrolled(true)
    }
  }, [])

  useEffect(() => {
    if (!contentLoaded) return
    const frame = requestAnimationFrame(updateScrollState)
    window.addEventListener('resize', updateScrollState)
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener('resize', updateScrollState)
    }
  }, [contentLoaded, policyContent, updateScrollState])

  const handleBack = () => {
    if (onReturnToSignup) return onReturnToSignup()
    if (submittingRef.current || isContinuing) return
    if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate(isChatAuthed ? '/chat' : '/login')
    }
  }

  const handleAccept = async () => {
    await executePolicyAccept({
      isLocked: () => submittingRef.current,
      canAccept: () => (scrolled || termsAccepted) && accepted,
      preload: getPreloadPromise,
      setLocked: (next) => {
        submittingRef.current = next
        setIsContinuing(next)
      },
      isMounted: () => mountedRef.current,
      onCannotAccept: () => {
        if (!scrolled && !termsAccepted) {
          toast.error(readErrorMessage)
        }
      },
      onAccepted: () => {
        acceptTerms()
        setAccepted(true)
        toast.success(typeof acceptToastMessage === 'function' ? acceptToastMessage(chatBrandName) : acceptToastMessage)
        const target = resolvePostAcceptTarget({ isChatAuthed, from: location.state?.from })
        navigate(target, { replace: true })
      },
      onError: () => {
        toast.error('Could not load chat screen. Check your connection and try again.')
      },
    })
  }

  const resolvedSubtitle = typeof subtitle === 'function' ? subtitle(chatBrandName) : subtitle

  return (
    <div className={`app-scroll-root w-full font-sans select-text transition-colors duration-200 ${
      isLight ? 'bg-[#f6f7f9] text-slate-900' : 'official-chat-dark dark bg-[#090a0c] text-white'
    }`}>
      <header className={`sticky top-0 z-30 w-full border-b px-3.5 pt-[max(0.85rem,env(safe-area-inset-top))] pb-2.5 transition-colors duration-200 sm:px-6 ${
        isLight ? 'bg-white/95 border-slate-200/90 backdrop-blur' : 'bg-[#090a0c]/95 border-white/[0.08] backdrop-blur'
      }`}>
        <div className="mx-auto flex w-full max-w-[440px] items-center justify-between gap-2.5">
          <button
            type="button"
            onClick={handleBack}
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
                {title}
              </p>
              <p className={`mt-0.5 flex items-center gap-1 text-[10.5px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                {Icon && <Icon className="h-2.5 w-2.5 shrink-0 text-amber-500" />}
                <span>{resolvedSubtitle}</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-3.5 sm:px-6">
        <main className="flex w-full flex-1 flex-col pt-4 sm:pt-6 pb-4 sm:pb-8">
          {!contentLoaded && (
            <div className="flex h-[60vh] items-center justify-center">
              <div className={`w-6 h-6 rounded-full border-2 border-t-transparent animate-spin ${isLight ? 'border-slate-300 border-t-[#c98a04]' : 'border-white/15 border-t-[#f0b429]'}`} />
            </div>
          )}

          {contentLoaded && (
            <div
              ref={contentRef}
              id={contentId}
              onScroll={updateScrollState}
              className={`flex-1 overflow-y-auto pr-1 space-y-6 border rounded-2xl p-4 sm:p-6 min-h-[55vh] max-h-[60vh] transition-colors ${
                isLight
                  ? 'border-slate-200/90 bg-white/80 shadow-sm shadow-slate-200/60'
                  : 'border-white/[0.08] bg-[#0f1114]/80 shadow-2xl backdrop-blur-sm'
              }`}
            >
              <LegalContent text={policyContent} isLight={isLight} />
              {brandingField === 'official_chat_privacy_text' && (
                <div className="flex flex-wrap gap-4 text-xs font-semibold underline underline-offset-4">
                  <Link to="/delete-account">Delete your account</Link>
                  <Link to="/account-deletion-policy">Data retention</Link>
                  <a href="https://www.start.io/policy/privacy-policy/" target="_blank" rel="noopener noreferrer">
                    Start.io privacy policy
                  </a>
                </div>
              )}
            </div>
          )}

          {onReturnToSignup ? (
            <button type="button" className="ui-btn ui-btn-primary mt-5 w-full" onClick={onReturnToSignup}>
              Back to registration
            </button>
          ) : <>
          {contentLoaded && (
            <div className={`mt-6 flex items-start gap-3 border-t pt-4 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <input
                type="checkbox"
                id={checkboxId}
                checked={accepted}
                onChange={(e) => setAccepted(e.target.checked)}
                disabled={(!scrolled && !termsAccepted) || isContinuing}
                className={`mt-1 h-4 w-4 shrink-0 rounded border transition-colors ${
                  isLight ? 'text-amber-600 border-slate-300 focus:ring-amber-500' : 'text-amber-500 border-white/[0.2] focus:ring-amber-500'
                }`}
              />
              <label htmlFor={checkboxId} className={`text-xs leading-relaxed cursor-pointer select-none ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                I have read and agree to the <span className="font-semibold">{primaryLabel}</span> and{' '}
                <Link
                  to={companionTo}
                  aria-disabled={isContinuing}
                  tabIndex={isContinuing ? -1 : undefined}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (isContinuing || submittingRef.current) e.preventDefault()
                  }}
                  className={`font-semibold underline underline-offset-2 hover:text-amber-500 ${isContinuing ? 'pointer-events-none opacity-60' : ''}`}
                >
                  {companionLabel}
                </Link>.
              </label>
            </div>
          )}

          {contentLoaded && (
            <button
              type="button"
              onClick={handleAccept}
              disabled={!accepted || isContinuing}
              aria-busy={isContinuing}
              className={`mt-5 w-full touch-manipulation ui-btn ui-btn-primary ${
                !accepted || isContinuing ? 'opacity-65 cursor-not-allowed' : ''
              }`}
            >
              {isContinuing ? (
                <span className="inline-flex items-center justify-center gap-2">
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>{isChatAuthed ? 'Opening chat…' : 'Continuing…'}</span>
                </span>
              ) : (
                accepted ? 'I Accept & Continue' : idleButtonLabel
              )}
            </button>
          )}

          {contentLoaded && !scrolled && !termsAccepted && (
            <p className={`mt-2 text-[10px] text-center ${isLight ? 'text-rose-500' : 'text-rose-400'}`}>
              {scrollHint}
            </p>
          )}

          <div className="mt-5 flex items-center justify-center gap-3 text-[11px]">
            <Link
              to={companionTo}
              aria-disabled={isContinuing}
              tabIndex={isContinuing ? -1 : undefined}
              onClick={(e) => {
                if (isContinuing || submittingRef.current) e.preventDefault()
              }}
              className={`underline underline-offset-2 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'} ${isContinuing ? 'pointer-events-none opacity-60' : ''}`}
            >
              {companionLabel}
            </Link>
            <span className={isLight ? 'text-slate-300' : 'text-zinc-700'}>·</span>
            <Link
              to="/about"
              aria-disabled={isContinuing}
              tabIndex={isContinuing ? -1 : undefined}
              onClick={(e) => {
                if (isContinuing || submittingRef.current) e.preventDefault()
              }}
              className={`underline underline-offset-2 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'} ${isContinuing ? 'pointer-events-none opacity-60' : ''}`}
            >
              About {chatBrandName}
            </Link>
          </div>
          </>}
        </main>
      </div>
    </div>
  )
}
