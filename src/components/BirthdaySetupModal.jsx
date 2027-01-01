import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertCircle, Cake, Check, Loader2, Lock, Sparkles, X } from 'lucide-react'
import toast from 'react-hot-toast'
import JdlxBuddySvg from './buddy/JdlxBuddySvg'
import DateOfBirthFields from './DateOfBirthFields'
import GuardianHelp from './GuardianHelp'
import { useBuddyPrefs } from '../buddy/useBuddyPrefs'
import { resolveEffectiveMotion } from '../buddy/buddyEngine'
import { useChatStore } from '../store/useChatStore'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { triggerHaptic } from '../utils/haptics'
import {
  formatBirthdayCountdown,
  getDaysUntilNextBirthday,
  shouldShowDobSetupPrompt,
  snoozeDobSetupPrompt,
  validateSignupDob,
} from '../utils/birthdayWish'

/**
 * Friendly, non-blocking prompt for already-registered users whose profile
 * does not have a date_of_birth yet.
 *
 * - Never interrupts calls, Terms acceptance, or other open dialogs.
 * - Snoozes for 7 days on "Maybe later" / dismiss.
 * - Enforces the exact same 13+ eligibility & 13–17 parental permission rules
 *   as signup and persists privately via PUT /chat/profile.
 * - If the saved birthday is today, immediately opens the full-screen wish!
 */
const BirthdaySetupModal = memo(function BirthdaySetupModal({
  user,
  isLight = false,
  suppressed = false,
}) {
  const updateChatProfile = useChatStore((s) => s.updateChatProfile)
  const { prefs } = useBuddyPrefs(user?.id ?? null)
  const [open, setOpen] = useState(false)
  const [closing, setClosing] = useState(false)
  const [dob, setDob] = useState('')
  const [parentPermission, setParentPermission] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedBurst, setSavedBurst] = useState(false)
  const [errorMsg, setErrorMsg] = useState('')
  const [prefersReduced, setPrefersReduced] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  })

  const closeTimerRef = useRef(null)
  const userId = user?.id
  const savedDob = user?.date_of_birth

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (e) => setPrefersReduced(Boolean(e.matches))
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  useEffect(() => () => {
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
  }, [])

  // Show politely after mount when user has no DOB, not snoozed, and no other modal is open.
  useEffect(() => {
    if (suppressed || !userId || (savedDob && !saving && !savedBurst)) {
      setOpen(false)
      return undefined
    }
    const profile = { id: userId, date_of_birth: savedDob }
    if (open || !shouldShowDobSetupPrompt({ user: profile })) return undefined

    let attempts = 0
    let timer = null
    const tryOpen = () => {
      if (!shouldShowDobSetupPrompt({ user: profile })) return
      const otherDialogOpen = document.querySelector('[role="dialog"], [role="alertdialog"]')
      if (otherDialogOpen) {
        attempts += 1
        if (attempts < 6) {
          timer = setTimeout(tryOpen, 4000)
        }
        return
      }
      setClosing(false)
      setErrorMsg('')
      setSavedBurst(false)
      setOpen(true)
    }

    timer = setTimeout(tryOpen, 1800)
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [suppressed, userId, savedDob, open, saving, savedBurst])

  const closeSmooth = useCallback(() => {
    setClosing(true)
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current)
    closeTimerRef.current = setTimeout(() => {
      setOpen(false)
      setClosing(false)
      closeTimerRef.current = null
    }, 210)
  }, [])

  const handleSnooze = useCallback(() => {
    if (saving || savedBurst || closing) return
    snoozeDobSetupPrompt(userId)
    closeSmooth()
  }, [saving, savedBurst, closing, userId, closeSmooth])

  // BirthdayWishModal observes the saved profile. No second replay event is
  // needed, and a delayed callback must never follow an account switch.
  useEffect(() => {
    if (!savedBurst) return undefined
    const timer = setTimeout(closeSmooth, 720)
    return () => clearTimeout(timer)
  }, [savedBurst, closeSmooth])

  const dialogRef = useDialogA11y(open, handleSnooze)
  useEffect(() => {
    if (!open) return undefined
    return registerNativeBackHandler(() => {
      handleSnooze()
      return true
    })
  }, [open, handleSnooze])

  const dobStatus = useMemo(() => (dob ? validateSignupDob(dob) : null), [dob])
  const countdownDays = useMemo(
    () => (dobStatus?.valid ? getDaysUntilNextBirthday(dobStatus.iso) : null),
    [dobStatus]
  )
  const firstName = useMemo(() => {
    const clean = String(user?.name || '').trim().split(/\s+/)[0] || ''
    return clean.length > 16 ? clean.slice(0, 16) : clean
  }, [user?.name])

  const effectiveMotion = resolveEffectiveMotion(prefs?.motionIntensity || 'normal', prefersReduced)
  const motionPaused = effectiveMotion === 'off'

  const buddyMood = useMemo(() => {
    if (savedBurst) {
      return {
        state: 'love',
        expression: 'excited',
        line: 'Yay! Birthday saved — I will remember your special day!',
      }
    }
    if (dobStatus?.blockedUnder13) {
      return {
        state: 'innocent',
        expression: 'curious',
        line: 'Sorry, children under 13 cannot use JDLX Chat, even with permission.',
      }
    }
    if (dobStatus?.valid && dobStatus.requiresParentPermission && !parentPermission) {
      return {
        state: 'guide',
        expression: 'happy',
        line: 'Please confirm parent or guardian permission to save your birthday.',
      }
    }
    if (dobStatus?.valid) {
      const label = countdownDays === 0 ? 'Happy Birthday today!!' : `Birthday countdown: ${formatBirthdayCountdown(countdownDays)}!`
      return {
        state: 'celebrate',
        expression: 'excited',
        line: `Got it! ${label}`,
      }
    }
    return {
      state: 'greet',
      expression: 'happy',
      line: firstName
        ? `Hey ${firstName}! Add your birthday so I can send you a special wish!`
        : 'Hey! Add your birthday so I can send you a special wish!',
    }
  }, [savedBurst, dobStatus, parentPermission, countdownDays, firstName])

  const handleSave = async (e) => {
    e.preventDefault()
    if (saving || savedBurst || closing) return
    setErrorMsg('')
    const check = validateSignupDob(dob)
    if (!check.valid) {
      setErrorMsg(check.error)
      return
    }
    if (check.requiresParentPermission && !parentPermission) {
      setErrorMsg('Please confirm you have parent or guardian permission to continue.')
      return
    }

    setSaving(true)
    try {
      const res = await updateChatProfile({
        date_of_birth: check.iso,
        ...(check.requiresParentPermission ? { parental_permission: parentPermission } : {}),
      })
      if (!res?.success) {
        setErrorMsg(res?.error || 'Could not save your birthday. Please try again.')
        return
      }
      triggerHaptic('medium')
      setSavedBurst(true)
      toast.success('Birthday saved! Buddy will wish you on your special day.')
    } catch {
      setErrorMsg('Could not save your birthday. Please try again.')
    } finally {
      setSaving(false)
    }
  }

  if (!open || !user?.id) return null

  const busy = saving || savedBurst || closing
  const saveDisabled =
    busy ||
    !dobStatus?.valid ||
    (dobStatus?.requiresParentPermission && !parentPermission)

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-labelledby="dob-setup-title"
      className="jdlx-dob-backdrop fixed inset-0 z-[9999990] flex items-end justify-center bg-black/55 p-3 pb-[max(0.9rem,env(safe-area-inset-bottom,0px))] backdrop-blur-sm sm:items-center sm:p-5"
      onClick={(e) => {
        if (e.target === e.currentTarget && !saving) handleSnooze()
      }}
    >
      <div
        data-closing={closing ? 'true' : 'false'}
        className={`jdlx-dob-card relative max-h-full w-full max-w-[408px] overflow-y-auto overscroll-contain rounded-[28px] border p-5 sm:p-6 ${
          isLight
            ? 'border-amber-200/90 bg-white/97 text-slate-900 shadow-[0_28px_70px_-18px_rgba(15,23,42,0.32)]'
            : 'border-amber-400/25 bg-[#12141a]/97 text-white shadow-[0_32px_80px_-18px_rgba(0,0,0,0.88)]'
        }`}
      >
        {/* Close button */}
        <button
          type="button"
          onClick={handleSnooze}
          disabled={busy}
          aria-label="Remind me later"
          className={`absolute right-4 top-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full border transition-colors ${
            isLight
              ? 'border-slate-200 bg-slate-50 text-slate-500 hover:bg-slate-100 hover:text-slate-800'
              : 'border-white/10 bg-white/[0.06] text-zinc-400 hover:bg-white/[0.12] hover:text-white'
          }`}
        >
          <X className="h-4 w-4" />
        </button>

        {/* Celebratory Buddy + speech pill */}
        <div className="mb-4 flex items-center gap-3 pr-8">
          <div className={`relative flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${
            isLight ? 'bg-amber-100/80' : 'bg-amber-400/[0.12]'
          }`}>
            {savedBurst && (
              <span
                aria-hidden="true"
                className="jdlx-dob-spark pointer-events-none absolute -top-2 right-0 text-amber-400"
              >
                <Sparkles className="h-4 w-4" />
              </span>
            )}
            <JdlxBuddySvg
              state={buddyMood.state}
              expression={buddyMood.expression}
              costumeId={prefs?.costumeId || 'classic_gold'}
              motionIntensity={effectiveMotion}
              facing="right"
              size={48}
              paused={motionPaused}
              decorative
            />
          </div>

          <div
            role="status"
            aria-live="polite"
            className={`min-w-0 flex-1 rounded-2xl border px-3 py-2 text-[12px] font-medium leading-snug ${
              savedBurst
                ? isLight
                  ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                : dobStatus?.blockedUnder13
                  ? isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                  : isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-700'
                    : 'border-white/[0.09] bg-white/[0.05] text-zinc-200'
            }`}
          >
            {buddyMood.line}
          </div>
        </div>

        <h2
          id="dob-setup-title"
          className={`text-[21px] font-black leading-tight tracking-tight ${
            isLight ? 'text-slate-900' : 'text-white'
          }`}
        >
          Add your birthday
        </h2>
        <p className={`mt-1 text-[12.5px] leading-snug ${
          isLight ? 'text-slate-500' : 'text-zinc-400'
        }`}>
          Update it anytime from Profile Settings.
        </p>

        <form onSubmit={handleSave} aria-busy={saving} inert={busy} className="mt-4 space-y-3.5">
          <DateOfBirthFields
            idPrefix="setup-dob"
            value={dob}
            isLight={isLight}
            onChange={(iso) => {
              setErrorMsg('')
              setDob(iso)
              setParentPermission(false)
            }}
          />

          {dobStatus?.valid && !dobStatus.requiresParentPermission && (
            <div className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 text-xs font-semibold ${
              isLight
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-emerald-500/25 bg-emerald-500/10 text-emerald-300'
            }`}>
              <span className="inline-flex items-center gap-1.5">
                <Cake className="h-4 w-4 shrink-0" />
                <span>{dobStatus.age} years old</span>
              </span>
              {countdownDays !== null && (
                <span className={`rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                  isLight ? 'bg-white text-emerald-700' : 'bg-emerald-500/20 text-emerald-200'
                }`}>
                  {formatBirthdayCountdown(countdownDays)}
                </span>
              )}
            </div>
          )}

          {dobStatus?.valid && dobStatus.requiresParentPermission && (
            <div className="space-y-2">
              <div className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2 text-xs font-semibold ${
                isLight
                  ? 'border-amber-200 bg-amber-50 text-amber-900'
                  : 'border-amber-400/30 bg-amber-400/10 text-amber-200'
              }`}>
                <span className="inline-flex items-center gap-1.5">
                  <Cake className="h-4 w-4 shrink-0" />
                  <span>{dobStatus.age} years old · Parent permission</span>
                </span>
              </div>
              <label
                htmlFor="setup-parent-permission"
                className={`flex cursor-pointer select-none items-start gap-2.5 rounded-2xl border p-3 text-xs transition-colors ${
                  parentPermission
                    ? isLight
                      ? 'border-emerald-300 bg-emerald-50/70 text-emerald-950'
                      : 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100'
                    : isLight
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-white/[0.1] bg-white/[0.04] text-zinc-200'
                }`}
              >
                <input
                  id="setup-parent-permission"
                  type="checkbox"
                  checked={parentPermission}
                  onChange={(e) => {
                    setErrorMsg('')
                    setParentPermission(e.target.checked)
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-amber-500"
                />
                <span className="leading-snug">
                  I confirm I have my parent or guardian&apos;s permission and supervision to use JDLX Chat.
                </span>
              </label>
            </div>
          )}

          {dobStatus?.blockedUnder13 && (
            <div className="space-y-2.5">
              <div
                role="alert"
                className={`flex items-start gap-2 rounded-2xl border p-3 text-xs font-medium leading-snug ${
                  isLight
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Children under 13 cannot create or use a JDLX Chat account, even with parent or guardian permission.
                </span>
              </div>
              <GuardianHelp inSignup />
            </div>
          )}

          {dobStatus && !dobStatus.valid && !dobStatus.blockedUnder13 && (
            <p role="alert" className="text-xs font-semibold text-rose-500">{dobStatus.error}</p>
          )}
          {errorMsg && (
            <p role="alert" className="text-xs font-semibold text-rose-500">
              {errorMsg}
            </p>
          )}

          <p className={`flex items-center gap-1.5 text-[11px] font-medium ${
            isLight ? 'text-slate-500' : 'text-zinc-500'
          }`}>
            <Lock className="h-3 w-3 shrink-0" />
            <span>Private — only visible to you for birthday wishes.</span>
          </p>

          <div className="flex flex-col gap-2 pt-0.5">
            <button
              type="submit"
              disabled={saveDisabled}
              className={`ui-btn ui-btn-primary min-h-[48px] w-full rounded-full text-[14.5px] font-bold shadow-[0_12px_26px_-10px_rgba(245,158,11,0.52)] touch-manipulation ${
                saveDisabled ? 'cursor-not-allowed opacity-55' : ''
              }`}
            >
              {saving ? (
                <Loader2 className="h-4 w-4 animate-spin text-[#171204]" />
              ) : savedBurst ? (
                <>
                  <Check className="h-4 w-4 stroke-[2.6]" />
                  <span>Birthday Saved!</span>
                </>
              ) : (
                <>
                  <Cake className="h-4 w-4" />
                  <span>Save Birthday</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={handleSnooze}
              disabled={saving}
              className={`min-h-[38px] w-full cursor-pointer rounded-full text-xs font-semibold transition-colors ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              Maybe later
            </button>
          </div>
        </form>
      </div>
    </div>
  )
})

export default BirthdaySetupModal
