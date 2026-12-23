import { useCallback, useEffect, useRef, useState } from 'react'
import { Delete, KeyRound, Loader2, Lock, LogOut } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import {
  APP_LOCK_MAX_ATTEMPTS,
  checkBiometricAvailable,
  getPinLockoutState,
  isBiometricUnlockEnabled,
  recordPinFailure,
  resetPinLockout,
  unlockAppLock,
  verifyAppLockPin,
  verifyBiometric,
} from '../utils/appLock'

/**
 * Shared PIN dots + numeric keypad used by the lock screen and the PIN
 * setup/change modal. `onKey` receives '0'..'9' or 'back'.
 */
export function AppLockPinPad({ value, onKey, disabled = false, light = false }) {
  const slots = Math.min(6, Math.max(4, value.length))
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '', '0', 'back']
  return (
    <div className="w-full max-w-[240px]">
      <div className="mb-5 flex items-center justify-center gap-2.5" aria-hidden="true">
        {Array.from({ length: slots }, (_, i) => (
          <span
            key={i}
            className={`h-3 w-3 rounded-full border transition-colors ${
              i < value.length
                ? 'border-amber-400 bg-amber-400'
                : light ? 'border-slate-300 bg-transparent' : 'border-zinc-600 bg-transparent'
            }`}
          />
        ))}
      </div>
      <div className="grid grid-cols-3 gap-2.5">
        {keys.map((key, index) => {
          if (key === '') return <span key={`empty-${index}`} />
          const isBack = key === 'back'
          return (
            <button
              key={key}
              type="button"
              disabled={disabled}
              aria-label={isBack ? 'Delete digit' : `Digit ${key}`}
              onClick={() => onKey(key)}
              className={`flex h-14 items-center justify-center rounded-2xl border text-xl font-semibold transition-all active:scale-95 disabled:opacity-40 cursor-pointer ${
                light
                  ? 'border-slate-200 bg-slate-100 text-slate-800 hover:bg-slate-200'
                  : 'border-white/10 bg-white/[0.06] text-zinc-100 hover:bg-white/10'
              }`}
            >
              {isBack ? <Delete className={`h-5 w-5 ${light ? 'text-slate-500' : 'text-zinc-400'}`} /> : key}
            </button>
          )
        })}
      </div>
    </div>
  )
}

/**
 * Full-screen App Lock gate. Rendered above the chat UI (z-100) but below
 * the call surfaces (CallScreen z-115, IncomingCallModal z-110), so an
 * incoming call can still be answered while locked; the chat underneath
 * stays mounted and its watcher keeps working. Escape/back never dismiss
 * this screen — only a correct PIN, a biometric match, or signing out.
 */
export default function AppLockScreen() {
  const officialChatLogo = useChatStore((s) => s.officialChatLogo)
  const chatLogout = useChatStore((s) => s.chatLogout)
  const setAppLockUnlocked = useChatStore((s) => s.setAppLockUnlocked)
  const disableAppLock = useChatStore((s) => s.disableAppLock)
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [attempts, setAttempts] = useState(() => getPinLockoutState().attempts)
  const [lockoutUntil, setLockoutUntil] = useState(() => getPinLockoutState().lockoutUntil)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const [submitting, setSubmitting] = useState(false)
  const [biometricBusy, setBiometricBusy] = useState(false)
  const [biometricAvailable, setBiometricAvailable] = useState(false)
  const [biometricPref] = useState(() => isBiometricUnlockEnabled())
  const [resetArmed, setResetArmed] = useState(false)
  const pinRef = useRef('')
  pinRef.current = pin

  const lockedOut = lockoutUntil > nowTick
  const lockoutSeconds = lockedOut ? Math.ceil((lockoutUntil - nowTick) / 1000) : 0

  useEffect(() => {
    let cancelled = false
    checkBiometricAvailable()
      .then((result) => {
        if (!cancelled) setBiometricAvailable(Boolean(result?.available))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!lockedOut) return undefined
    const timer = setInterval(() => setNowTick(Date.now()), 250)
    return () => clearInterval(timer)
  }, [lockedOut])

  useEffect(() => {
    if (!resetArmed) return undefined
    const timer = setTimeout(() => setResetArmed(false), 5000)
    return () => clearTimeout(timer)
  }, [resetArmed])

  const handleUnlocked = useCallback(() => {
    resetPinLockout()
    unlockAppLock()
    setAppLockUnlocked(true)
  }, [setAppLockUnlocked])

  const submitPin = useCallback(async (candidate) => {
    if (submitting || Math.max(lockoutUntil, getPinLockoutState().lockoutUntil) > Date.now()) return
    if (!candidate || candidate.length < 4) {
      setError('Enter your 4–6 digit PIN')
      return
    }
    setSubmitting(true)
    setError('')
    try {
      const ok = await verifyAppLockPin(candidate)
      if (ok) {
        handleUnlocked()
        return
      }
      const res = recordPinFailure()
      setAttempts(res.attempts)
      setPin('')
      if (res.lockedOut) {
        setLockoutUntil(res.lockoutUntil)
        setNowTick(Date.now())
        setError('Too many incorrect attempts. Wait 30 seconds and try again.')
      } else {
        setError(`Incorrect PIN. ${APP_LOCK_MAX_ATTEMPTS - res.attempts} attempt${APP_LOCK_MAX_ATTEMPTS - res.attempts === 1 ? '' : 's'} left.`)
      }
    } finally {
      setSubmitting(false)
    }
  }, [handleUnlocked, lockoutUntil, submitting])

  const handleKey = useCallback((key) => {
    if (lockedOut || submitting) return
    setError('')
    if (key === 'back') {
      setPin((prev) => prev.slice(0, -1))
      return
    }
    setPin((prev) => (prev.length >= 6 ? prev : prev + key))
  }, [lockedOut, submitting])

  // Physical keyboard support (desktop testing / hardware keyboards).
  useEffect(() => {
    const onKeyDown = (event) => {
      if (/^[0-9]$/.test(event.key)) handleKey(event.key)
      else if (event.key === 'Backspace') handleKey('back')
      else if (event.key === 'Enter') submitPin(pinRef.current)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [handleKey, submitPin])

  const handleBiometric = async () => {
    if (biometricBusy || lockedOut) return
    setBiometricBusy(true)
    setError('')
    try {
      const ok = await verifyBiometric('Unlock JDLX Chat')
      if (ok) {
        handleUnlocked()
      } else {
        setError('Fingerprint not recognized. Enter your PIN.')
      }
    } finally {
      setBiometricBusy(false)
    }
  }

  const canSubmit = pin.length >= 4 && !submitting && !lockedOut

  return (
    <div
      role="alertdialog"
      aria-label="JDLX Chat is locked"
      className="fixed inset-0 z-[100] vv-fullscreen-lock flex flex-col items-center justify-center bg-[#090a0c] px-6 py-8 font-sans text-white select-none overflow-y-auto"
    >
      <div className="mb-5 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#14171b] shadow-2xl">
        <img src={officialChatLogo || '/logo192.png'} alt="JDLX Chat" className="h-full w-full object-contain" />
      </div>

      <div className="mb-2 flex items-center gap-2 text-amber-400">
        <Lock className="h-4 w-4" />
        <span className="text-[11px] font-black uppercase tracking-[0.18em]">App Locked</span>
      </div>
      <h2 className="mb-1 text-lg font-semibold tracking-tight text-zinc-100">JDLX Chat is locked</h2>
      <p className="mb-6 max-w-xs text-center text-[13px] leading-relaxed text-zinc-400">
        Enter your PIN to continue{biometricAvailable && biometricPref ? ', or use your fingerprint' : ''}.
      </p>

      <AppLockPinPad value={pin} onKey={handleKey} disabled={lockedOut || submitting} />

      <div className="mt-4 flex h-5 items-center" aria-live="polite">
        {lockedOut ? (
          <p className="text-xs font-semibold text-rose-400">Locked for {lockoutSeconds}s — too many incorrect attempts</p>
        ) : error ? (
          <p className="text-xs font-semibold text-rose-400">{error}</p>
        ) : attempts > 0 ? (
          <p className="text-xs text-zinc-500">{APP_LOCK_MAX_ATTEMPTS - attempts} attempts remaining</p>
        ) : null}
      </div>

      <button
        type="button"
        disabled={!canSubmit}
        onClick={() => submitPin(pin)}
        className="ui-btn ui-btn-primary mt-2 w-full max-w-[240px] disabled:opacity-50"
      >
        {submitting ? (
          <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Unlocking…</span>
        ) : (
          'Unlock'
        )}
      </button>

      {biometricPref && biometricAvailable && (
        <button
          type="button"
          disabled={biometricBusy || lockedOut}
          onClick={handleBiometric}
          className="mt-3 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-4 py-2 text-[13px] font-semibold text-zinc-200 transition-colors hover:bg-white/10 disabled:opacity-50 cursor-pointer"
        >
          {biometricBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4 text-amber-400" />}
          Use fingerprint / face unlock
        </button>
      )}

      <button
        type="button"
        onClick={() => chatLogout(true)}
        className="mt-8 inline-flex items-center gap-1.5 text-xs font-semibold text-zinc-500 transition-colors hover:text-zinc-300 cursor-pointer"
      >
        <LogOut className="h-3.5 w-3.5" />
        Sign out instead
      </button>

      <button
        type="button"
        onClick={() => {
          if (!resetArmed) {
            setResetArmed(true)
            return
          }
          // Forgotten-PIN recovery: reset requires the account password at
          // the next sign-in, so a casual device holder cannot get in this
          // way — but the owner is never permanently locked out.
          disableAppLock()
          chatLogout(true)
        }}
        className={`mt-3 text-[11px] font-semibold transition-colors cursor-pointer ${
          resetArmed ? 'text-rose-400' : 'text-zinc-600 hover:text-zinc-400'
        }`}
      >
        {resetArmed ? 'Tap again to reset App Lock and sign out' : 'Forgot PIN? Reset App Lock'}
      </button>

      <p className="mt-2 max-w-[280px] text-center text-[10px] leading-relaxed text-zinc-600">
        Resetting removes the PIN from this device. Your chats stay safe on your account.
      </p>
    </div>
  )
}
