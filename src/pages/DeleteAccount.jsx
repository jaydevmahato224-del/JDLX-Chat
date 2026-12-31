import { useState } from 'react'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { ArrowLeft, AlertTriangle, Loader2, ShieldCheck, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const CONFIRM_PHRASE = 'DELETE'

export default function DeleteAccount() {
  const navigate = useNavigate()
  const {
    officialChatName,
    officialChatLogo,
    supportEmail,
    resolvedChatTheme,
    chatToken,
    chatUser,
    chatLogout,
  } = useChatStore(useShallow((state) => ({
    officialChatName: state.officialChatName,
    officialChatLogo: state.officialChatLogo,
    supportEmail: state.supportEmail,
    resolvedChatTheme: state.resolvedChatTheme,
    chatToken: state.chatToken,
    chatUser: state.chatUser,
    chatLogout: state.chatLogout,
  })))

  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const contactEmail = supportEmail || DEFAULT_SUPPORT_EMAIL
  const isAuthed = Boolean(chatToken && chatUser?.id)

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [confirmText, setConfirmText] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [deleted, setDeleted] = useState(false)

  const accountLabel = chatUser?.username
    ? `@${chatUser.username}`
    : chatUser?.email || chatUser?.phone || chatUser?.name || 'your account'

  const canSubmit = confirmText.trim().toUpperCase() === CONFIRM_PHRASE && !submitting

  const handleSubmit = async (event) => {
    event.preventDefault()
    if (!canSubmit) return
    setError('')
    setSubmitting(true)
    try {
      const endpoint = isAuthed ? '/chat/profile' : '/chat/auth/delete-account'
      const payload = isAuthed
        ? { confirm: CONFIRM_PHRASE, password }
        : { identifier: identifier.trim(), password, confirm: CONFIRM_PHRASE }
      const res = await apiFetch(endpoint, {
        method: isAuthed ? 'DELETE' : 'POST',
        body: JSON.stringify(payload),
        timeoutMs: 25000,
      })
      let json = {}
      try {
        json = await res.json()
      } catch {
        json = {}
      }
      if (!res.ok || json?.success !== true) {
        throw new Error(json?.error || json?.message || 'Could not delete the account. Please try again.')
      }
      if (isAuthed) {
        if (useChatStore.getState().chatUser?.id !== chatUser.id) return
        toast.success('Your account has been deleted.')
        chatLogout(true)
        navigate('/login', { replace: true })
        return
      }
      setPassword('')
      setIdentifier('')
      setDeleted(true)
    } catch (err) {
      setError(err?.message || 'Could not delete the account. Please try again.')
    } finally {
      setSubmitting(false)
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
            onClick={() => ((window.history.state?.idx ?? 0) > 0 ? navigate(-1) : navigate(isAuthed ? '/chat' : '/login'))}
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
                Delete Account
              </p>
              <p className={`mt-0.5 flex items-center gap-1 text-[10.5px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                <Trash2 className="h-2.5 w-2.5 shrink-0 text-rose-500" />
                <span>Permanent account & data deletion</span>
              </p>
            </div>
          </div>
        </div>
      </header>

      <div className="mx-auto flex w-full max-w-[440px] flex-1 flex-col px-3.5 sm:px-6 pb-[env(safe-area-inset-bottom)]">
        <main className="flex w-full flex-1 flex-col pt-4 sm:pt-6 pb-4 sm:pb-8">
          {deleted ? (
            <div className={`rounded-2xl border p-5 sm:p-6 text-center space-y-3 ${
              isLight ? 'border-emerald-200 bg-emerald-50/70' : 'border-emerald-500/20 bg-emerald-500/[0.06]'
            }`}>
              <ShieldCheck className={`mx-auto h-10 w-10 ${isLight ? 'text-emerald-600' : 'text-emerald-400'}`} />
              <p className={`text-base font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Account deleted
              </p>
              <p className={`text-[12.5px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                Your {chatBrandName} account has been deleted. See the deletion policy for retention exceptions.
              </p>
              <Link to="/login" className="ui-btn ui-btn-primary mt-2 inline-flex w-full items-center justify-center">
                Back to Sign In
              </Link>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className={`rounded-2xl border p-4 sm:p-6 space-y-4 ${
              isLight
                ? 'border-slate-200/90 bg-white/80 shadow-sm shadow-slate-200/60'
                : 'border-white/[0.08] bg-[#0f1114]/80 shadow-2xl backdrop-blur-sm'
            }`}>
              <div className={`flex items-start gap-2.5 rounded-xl border p-3 ${
                isLight ? 'border-rose-200 bg-rose-50/70' : 'border-rose-500/20 bg-rose-500/[0.07]'
              }`}>
                <AlertTriangle className={`mt-0.5 h-4 w-4 shrink-0 ${isLight ? 'text-rose-600' : 'text-rose-400'}`} />
                <p className={`text-[11.5px] leading-relaxed ${isLight ? 'text-rose-700' : 'text-rose-300'}`}>
                  This permanently deletes your {chatBrandName} profile, direct chats, your group messages, synced contacts, statuses,
                  memories, settings and notification tokens. This action cannot be undone.
                  <Link to="/account-deletion-policy" className="ml-1 font-semibold underline underline-offset-2">
                    What gets deleted?
                  </Link>
                </p>
              </div>

              {!isAuthed && (
                <p className="text-xs leading-relaxed">
                  Signed up through Google without a password? <Link to="/login" className="underline">Sign in with Google</Link>
                  {' '}and return to About → Delete Account, or email{' '}
                  <a className="underline break-all" href={`mailto:${contactEmail}?subject=JDLX%20Chat%20account%20deletion`}>{contactEmail}</a>
                  {' '}to request deletion. Never send a password, recovery PIN or sign-in code.
                </p>
              )}
              {isAuthed ? (
                <div className={`rounded-xl border p-3 text-[12px] ${isLight ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-white/[0.07] bg-[#18181b] text-zinc-400'}`}>
                  Signed in as <span className={`font-semibold ${isLight ? 'text-slate-900' : 'text-white'}`}>{accountLabel}</span>
                </div>
              ) : (
                <label className="block space-y-1.5">
                  <span className={`text-[11.5px] font-semibold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                    Username, email, or mobile number
                  </span>
                  <input
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    autoComplete="username"
                    required
                    placeholder="e.g. your_username or 9876543210"
                    className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition-colors ${
                      isLight
                        ? 'border-slate-300 bg-white text-slate-900 focus:border-rose-400'
                        : 'border-white/10 bg-[#14171b] text-white focus:border-rose-500/60'
                    }`}
                  />
                </label>
              )}

              <label className="block space-y-1.5">
                <span className={`text-[11.5px] font-semibold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  Password
                </span>
                <input
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                  required={!isAuthed}
                  placeholder="Enter your account password"
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm outline-none transition-colors ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-900 focus:border-rose-400'
                      : 'border-white/10 bg-[#14171b] text-white focus:border-rose-500/60'
                  }`}
                />
                {isAuthed && (
                  <span className={`block text-[10.5px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                    Required for password accounts. Google-only sign-ins can leave this blank.
                  </span>
                )}
              </label>

              <label className="block space-y-1.5">
                <span className={`text-[11.5px] font-semibold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  Type <span className="font-mono">{CONFIRM_PHRASE}</span> to confirm
                </span>
                <input
                  type="text"
                  value={confirmText}
                  onChange={(e) => setConfirmText(e.target.value)}
                  autoComplete="off"
                  autoCapitalize="characters"
                  required
                  placeholder={CONFIRM_PHRASE}
                  className={`w-full rounded-xl border px-3 py-2.5 text-sm font-mono outline-none transition-colors ${
                    isLight
                      ? 'border-slate-300 bg-white text-slate-900 focus:border-rose-400'
                      : 'border-white/10 bg-[#14171b] text-white focus:border-rose-500/60'
                  }`}
                />
              </label>

              {error && (
                <p className={`text-[11.5px] font-medium ${isLight ? 'text-rose-600' : 'text-rose-400'}`}>
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={!canSubmit}
                aria-busy={submitting}
                className={`w-full touch-manipulation rounded-xl px-4 py-3 text-sm font-black text-white transition-colors ${
                  canSubmit ? 'bg-rose-600 hover:bg-rose-700' : 'cursor-not-allowed bg-rose-600/50'
                }`}
              >
                {submitting ? (
                  <span className="inline-flex items-center justify-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Deleting account…</span>
                  </span>
                ) : (
                  'Permanently Delete My Account'
                )}
              </button>

              <p className={`text-center text-[10.5px] leading-relaxed ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                Prefer email? Send a deletion request to{' '}
                <a href={`mailto:${contactEmail}`} className="font-semibold underline underline-offset-2">
                  {contactEmail}
                </a>
                . See our{' '}
                <Link to="/account-deletion-policy" className="font-semibold underline underline-offset-2">
                  Account &amp; Data Deletion Policy
                </Link>
                .
              </p>
            </form>
          )}
        </main>
      </div>
    </div>
  )
}
