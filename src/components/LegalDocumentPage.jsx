import { useState, useEffect } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { ArrowLeft } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const LEGAL_LINKS = [
  { to: '/terms', label: 'Terms' },
  { to: '/privacy', label: 'Privacy' },
  { to: '/support', label: 'Support' },
  { to: '/grievance', label: 'Grievance' },
  { to: '/child-safety', label: 'Child Safety' },
  { to: '/account-deletion-policy', label: 'Data Deletion' },
  { to: '/delete-account', label: 'Delete Account' },
]

export default function LegalDocumentPage({
  title,
  subtitle,
  icon: Icon,
  brandingField,
  defaultContent,
  contentId,
  brandingExtraKeys = [],
  renderExtra,
}) {
  const navigate = useNavigate()
  const { officialChatName, officialChatLogo, supportEmail: storeSupportEmail, resolvedChatTheme, termsAccepted } = useChatStore(
    useShallow((state) => ({
      officialChatName: state.officialChatName,
      officialChatLogo: state.officialChatLogo,
      supportEmail: state.supportEmail,
      resolvedChatTheme: state.resolvedChatTheme,
      termsAccepted: state.termsAccepted,
    })),
  )

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const activeSupportEmail = storeSupportEmail || DEFAULT_SUPPORT_EMAIL
  const [customPolicyContent, setCustomPolicyContent] = useState('')
  const policyContent = (customPolicyContent || defaultContent).replaceAll('support@jdlxmobile.in', activeSupportEmail)
  const [brandingExtras, setBrandingExtras] = useState({})
  const [contentLoaded, setContentLoaded] = useState(false)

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
          if (active && brandingField && typeof data[brandingField] === 'string' && data[brandingField].trim()) {
            setCustomPolicyContent(data[brandingField])
          } else if (active) {
            setCustomPolicyContent('')
          }
          if (active) {
            const extras = {}
            brandingExtraKeys.forEach((key) => {
              if (typeof data[key] === 'string' && data[key].trim()) extras[key] = data[key].trim()
            })
            setBrandingExtras(extras)
          }
        }
      } catch {
        /* fall back to built-in copy */
      } finally {
        if (active) setContentLoaded(true)
      }
    })()
    return () => { active = false }
  }, [brandingField, brandingExtraKeys])

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1)
    } else {
      navigate(termsAccepted ? '/chat' : '/login')
    }
  }

  return (
    // The app shell locks html/body/#root scrolling, so this page must be its
    // own scroll container or the policy text below the fold is unreachable.
    <div className={`h-[100dvh] max-h-[100dvh] w-full overflow-x-hidden overflow-y-auto overscroll-contain font-sans select-text transition-colors duration-200 ${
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
                <span>{typeof subtitle === 'function' ? subtitle(chatBrandName) : subtitle}</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-3.5 sm:px-6 pb-[env(safe-area-inset-bottom)]">
        <main className="flex w-full flex-1 flex-col pt-4 sm:pt-6 pb-4 sm:pb-8">
          {!contentLoaded && (
            <div className="flex h-[60vh] items-center justify-center">
              <div className={`w-6 h-6 rounded-full border-2 border-t-transparent animate-spin ${isLight ? 'border-slate-300 border-t-[#c98a04]' : 'border-white/15 border-t-[#f0b429]'}`} />
            </div>
          )}

          {contentLoaded && (
            <div
              id={contentId}
              className={`space-y-6 border rounded-2xl p-4 sm:p-6 transition-colors ${
                isLight
                  ? 'border-slate-200/90 bg-white/80 shadow-sm shadow-slate-200/60'
                  : 'border-white/[0.08] bg-[#0f1114]/80 shadow-2xl backdrop-blur-sm'
              }`}
            >
              {policyContent.split('\n\n').map((block, i) => {
                const trimmed = block.trim()
                if (!trimmed) return null
                const isHeading = trimmed.startsWith('#')
                const clean = isHeading ? trimmed.replace(/^#+\s*/, '') : trimmed
                return (
                  <section key={i} className="space-y-2 text-[12.5px] leading-relaxed">
                    {isHeading ? (
                      <p className={`font-semibold text-base ${isLight ? 'text-slate-900' : 'text-white'}`}>{clean}</p>
                    ) : (
                      <p className={`whitespace-pre-line ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>{clean}</p>
                    )}
                  </section>
                )
              })}
            </div>
          )}

          {contentLoaded && renderExtra && renderExtra(brandingExtras, { isLight })}

          <div className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[11px]">
            {LEGAL_LINKS.map((link) => (
              <Link
                key={link.to}
                to={link.to}
                className={`underline underline-offset-2 ${isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'}`}
              >
                {link.label}
              </Link>
            ))}
          </div>
        </main>
      </div>
    </div>
  )
}
