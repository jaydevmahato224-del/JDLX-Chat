import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, ArrowLeft, Fingerprint, Loader2, Lock, LockOpen, X } from 'lucide-react'
import {
  APP_LOCK_MAX_ATTEMPTS,
  checkBiometricAvailable,
  getPinLockoutState,
  hasAppLockPin,
  isBiometricUnlockEnabled,
  recordPinFailure,
  resetPinLockout,
  verifyAppLockPin,
  verifyBiometric,
} from '../utils/appLock'
import { unlockChatInSession } from '../utils/chatLock'
import { useChatStore } from '../store/useChatStore'
import { useDialogA11y } from '../hooks/useDialogA11y'
import AvatarImage from './AvatarImage'

/**
 * Full-pane gate shown instead of a locked chat's messages. Unlock uses
 * the same credential as App Lock: biometric when the user enabled it
 * (prompted automatically on open, WhatsApp-style), otherwise the app
 * PIN. Success only unlocks this room for the current app session.
 */
export default function ChatLockGate({
  conv,
  title,
  isLight,
  onClose,
  onUnlocked,
  onSetupPin,
  onRemoveLock,
}) {
  const roomId = conv?.id
  const storeHasPin = useChatStore((s) => s.appLockPin)
  const pinConfigured = Boolean(storeHasPin || hasAppLockPin())
  const [pin, setPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [shaking, setShaking] = useState(false)
  const pinCheckInFlightRef = useRef(false)
  const [biometricOffered, setBiometricOffered] = useState(false)
  const [lockoutUntil, setLockoutUntil] = useState(() => getPinLockoutState().lockoutUntil)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const attemptedRef = useRef(false)
  const mountedRef = useRef(true)
  const lockedOut = lockoutUntil > nowTick
  const lockoutSeconds = lockedOut ? Math.ceil((lockoutUntil - nowTick) / 1000) : 0

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!lockedOut) return undefined
    const id = setInterval(() => setNowTick(Date.now()), 250)
    return () => clearInterval(id)
  }, [lockedOut])

  useEffect(() => {
    if (!onClose) return undefined
    const onKeyDown = (e) => {
      if (e.key === 'Escape' && !busy) {
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, busy])

  const tryBiometric = useCallback(async () => {
    if (!roomId || !pinConfigured || !isBiometricUnlockEnabled()) return false
    if (getPinLockoutState().lockoutUntil > Date.now()) return false
    const { available } = await checkBiometricAvailable()
    if (!available || !mountedRef.current) return false
    setBiometricOffered(true)
    const ok = await verifyBiometric('Unlock this chat')
    if (ok && mountedRef.current) {
      resetPinLockout()
      unlockChatInSession(roomId)
      onUnlocked?.(conv)
    }
    return ok
  }, [roomId, pinConfigured, conv, onUnlocked])

  // Prompt fingerprint/face as soon as the gate appears (once per mount).
  useEffect(() => {
    if (!pinConfigured || attemptedRef.current) return undefined
    attemptedRef.current = true
    tryBiometric().catch(() => {})
    return undefined
  }, [pinConfigured, tryBiometric])

  // Shared PIN verification for both gate actions (session unlock and
  // permanent lock removal). Removal is never offered without the same
  // credential check — including lockout accounting — as unlocking.
  // `candidatePin` is explicit so auto-submit from the change handler can
  // verify the just-typed value before React state has committed it.
  const verifyEnteredPin = async (candidatePin = pin) => {
    if (!pinConfigured || busy || pinCheckInFlightRef.current || !candidatePin || Math.max(lockoutUntil, getPinLockoutState().lockoutUntil) > Date.now()) return false
    pinCheckInFlightRef.current = true
    setBusy(true)
    setError('')
    try {
      const ok = await verifyAppLockPin(candidatePin)
      if (!mountedRef.current) return false
      if (ok) {
        resetPinLockout()
        return true
      }
      const res = recordPinFailure()
      setPin((cur) => (cur === candidatePin ? '' : cur))
      setShaking(true)
      if (res.lockedOut) {
        setLockoutUntil(res.lockoutUntil)
        setNowTick(Date.now())
        setError('Too many incorrect attempts. Wait 30 seconds and try again.')
      } else {
        setError(`Incorrect PIN. ${APP_LOCK_MAX_ATTEMPTS - res.attempts} attempt${APP_LOCK_MAX_ATTEMPTS - res.attempts === 1 ? '' : 's'} left.`)
      }
      return false
    } catch {
      if (mountedRef.current) {
        setError('Could not verify PIN. Try again.')
        setShaking(true)
      }
      return false
    } finally {
      pinCheckInFlightRef.current = false
      if (mountedRef.current) setBusy(false)
    }
  }

  const completeSessionUnlock = () => {
    unlockChatInSession(roomId)
    setPin('')
    onUnlocked?.(conv)
  }

  // Auto-submit for a complete entry (manual tap shares this path). If a
  // silent probe is mid-flight, retry once it settles instead of dropping
  // the submission.
  const autoSubmitPin = async (candidatePin) => {
    if (pinCheckInFlightRef.current) {
      setTimeout(() => { if (mountedRef.current) void autoSubmitPin(candidatePin) }, 40)
      return
    }
    if (!(await verifyEnteredPin(candidatePin))) return
    completeSessionUnlock()
  }

  // Silent check while the user may still be typing a 5–6 digit PIN: a match
  // opens the chat instantly; a mismatch is ignored (no attempt recorded, no
  // error shown) because the entry is not finished yet. Recorded lockout
  // accounting is unchanged — it applies to auto-submit at 6 digits and to
  // every manual Unlock tap.
  const probeEnteredPin = async (candidatePin) => {
    if (!pinConfigured || pinCheckInFlightRef.current || busy || lockedOut) return
    pinCheckInFlightRef.current = true
    try {
      const ok = await verifyAppLockPin(candidatePin)
      if (!ok || !mountedRef.current) return
      if (getPinLockoutState().lockoutUntil > Date.now()) return
      resetPinLockout()
      completeSessionUnlock()
    } catch {
      /* silent probe: manual unlock remains available */
    } finally {
      pinCheckInFlightRef.current = false
    }
  }

  const handlePinChange = (e) => {
    const next = e.target.value.replace(/\D/g, '').slice(0, 6)
    setPin(next)
    setError('')
    if (!pinConfigured || next.length < 4 || lockedOut) return
    if (next.length === 6) void autoSubmitPin(next)
    else void probeEnteredPin(next)
  }

  const submitPin = async (e) => {
    e.preventDefault()
    void autoSubmitPin(pin)
  }

  const removeLockWithPin = async () => {
    if (!(await verifyEnteredPin())) return
    setPin('')
    onRemoveLock?.(conv)
  }

  const avatarSrc = conv?.contact_avatar || conv?.other_user?.profile_image || conv?.avatar || ''
  const displayName = title || conv?.contact_name || conv?.other_user?.name || 'Chat'
  const initial = displayName.trim() ? displayName.trim().charAt(0).toUpperCase() : ''

  return (
    <div
      className={`fixed inset-0 z-[90] vv-fullscreen-lock overflow-y-auto ${
        isLight ? 'bg-[#f6f7f9] text-slate-900' : 'bg-[#090a0c] text-white'
      }`}
      style={{ paddingBottom: 'var(--app-keyboard-inset, 0px)' }}
      role="dialog"
      aria-modal="true"
      aria-label="Locked chat"
    >
      <div className="relative flex min-h-full w-full flex-col items-center justify-center px-6 py-10">
      {onClose && (
        <button
          type="button"
          onClick={onClose}
          disabled={busy}
          aria-label="Back to chats"
          className={`absolute left-4 top-[max(1rem,env(safe-area-inset-top,0px))] h-10 w-10 rounded-full flex items-center justify-center transition active:scale-95 disabled:opacity-50 cursor-pointer ${
            isLight ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
          }`}
        >
          <ArrowLeft size={18} />
        </button>
      )}

      <div className="relative">
        <div className={`h-24 w-24 overflow-hidden rounded-full border-2 flex items-center justify-center ${
          isLight ? 'border-slate-200 bg-white' : 'border-white/10 bg-[#121419]'
        }`}>
          <AvatarImage
            src={avatarSrc}
            loading="eager"
            className="h-full w-full object-cover"
            fallback={<span className="text-3xl font-black text-amber-400">{initial || <Lock size={30} />}</span>}
          />
        </div>
        <span className="absolute -bottom-1 -right-1 h-8 w-8 rounded-full bg-amber-400 text-black flex items-center justify-center shadow-lg">
          <Lock size={15} />
        </span>
      </div>

      <h2 className="mt-5 max-w-full truncate px-2 text-center text-xl font-black">{displayName}</h2>

      {!pinConfigured ? (
        <div className="mt-2 flex w-full max-w-[280px] flex-col items-center gap-3">
          <p className={`text-center text-[13px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            Your App Lock PIN was removed or reset on this device. Set a new PIN or remove this chat&apos;s lock.
          </p>
          {onSetupPin && (
            <button
              type="button"
              onClick={onSetupPin}
              className="mt-2 min-h-11 w-full rounded-full bg-amber-400 px-4 text-[13px] font-black text-black flex items-center justify-center gap-2 active:scale-95 transition cursor-pointer"
            >
              <Lock size={15} />
              Set a new PIN
            </button>
          )}
          {onRemoveLock && (
            <button
              type="button"
              onClick={() => onRemoveLock(conv)}
              className={`min-h-11 w-full rounded-full border px-4 text-[13px] font-bold flex items-center justify-center active:scale-95 transition cursor-pointer ${
                isLight ? 'border-slate-300 bg-white text-slate-800 hover:bg-slate-100' : 'border-white/15 bg-white/5 text-zinc-200 hover:bg-white/10'
              }`}
            >
              Remove lock
            </button>
          )}
        </div>
      ) : (
        <>
          <p className={`mt-1 text-center text-[13px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            This chat is locked
          </p>

          <form onSubmit={submitPin} className="mt-6 flex w-full max-w-[280px] flex-col items-center gap-3">
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              aria-label="App PIN"
              placeholder="Enter your PIN"
              value={pin}
              disabled={busy || lockedOut}
              onChange={handlePinChange}
              onAnimationEnd={() => setShaking(false)}
              className={`min-h-11 w-full rounded-xl border bg-transparent px-3 text-center text-base tracking-[0.3em] outline-none focus:border-amber-500 ${shaking ? 'animate-shake ' : ''}${
                isLight ? 'border-slate-300' : 'border-white/15'
              }`}
            />
            {error ? (
              <p role="alert" className="flex items-center justify-center gap-1.5 text-center text-[12px] font-semibold text-rose-500">
                <AlertCircle size={13} className="shrink-0" />
                <span>{error}</span>
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy || lockedOut || pin.length < 4}
              className="min-h-11 w-full rounded-full bg-amber-400 px-4 text-[13px] font-black text-black flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-50"
            >
              {busy ? <Loader2 size={16} className="animate-spin" /> : <Lock size={15} />}
              {lockedOut ? `Wait ${lockoutSeconds}s` : 'Unlock chat'}
            </button>
            {biometricOffered ? (
              <button
                type="button"
                disabled={busy || lockedOut}
                onClick={() => { setError(''); tryBiometric().catch(() => {}) }}
                className={`flex items-center gap-2 text-[12px] font-bold active:scale-95 transition disabled:opacity-50 ${
                  isLight ? 'text-slate-600' : 'text-zinc-300'
                }`}
              >
                <Fingerprint size={16} />
                Use fingerprint
              </button>
            ) : null}
          </form>
          {onRemoveLock && (
            <button
              type="button"
              disabled={busy || lockedOut || pin.length < 4}
              onClick={removeLockWithPin}
              title="Enter your PIN above, then remove this chat's lock permanently"
              className={`mt-3 flex items-center gap-1.5 text-[12px] font-bold active:scale-95 transition disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer ${
                isLight ? 'text-slate-600 hover:text-slate-900' : 'text-zinc-300 hover:text-white'
              }`}
            >
              <LockOpen size={14} />
              Remove lock
            </button>
          )}
        </>
      )}
      </div>
    </div>
  )
}

/**
 * One-time PIN creation for users who lock their first chat before ever
 * setting an app-lock PIN. Stores the same salted hash App Lock verifies
 * against (without turning the global app lock on by itself).
 */
export function ChatLockPinSetupSheet({ open, onClose, isLight, onSaved, submitLabel = 'Lock chat' }) {
  const [pin, setPin] = useState('')
  const [confirmPin, setConfirmPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const setAppLockPinInStore = useChatStore((s) => s.setAppLockPin)

  const dialogRef = useDialogA11y(open, () => {
    if (!busy) onClose?.()
  })

  useEffect(() => {
    if (!open) {
      setPin('')
      setConfirmPin('')
      setError('')
      setBusy(false)
    }
  }, [open])

  if (!open) return null

  const panelClass = isLight
    ? 'bg-white text-slate-900 border-slate-200'
    : 'bg-[#14161a] text-zinc-100 border-white/10'
  const inputClass = `min-h-11 w-full rounded-xl border bg-transparent px-3 text-center text-base tracking-[0.3em] outline-none focus:border-amber-500 ${
    isLight ? 'border-slate-300' : 'border-white/15'
  }`

  const submit = async (e) => {
    e.preventDefault()
    if (busy) return
    if (!/^\d{4,6}$/.test(pin)) {
      setError('PIN must be 4 to 6 digits')
      return
    }
    if (pin !== confirmPin) {
      setError('PINs do not match')
      return
    }
    setBusy(true)
    setError('')
    try {
      const ok = await setAppLockPinInStore(pin)
      if (!ok) {
        setError('Could not save this PIN. Try again.')
        return
      }
      setPin('')
      setConfirmPin('')
      onSaved?.()
      onClose?.()
    } catch {
      setError('Could not save this PIN. Try again.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="fixed inset-0 z-[120] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Set PIN for chat lock">
      <button
        type="button"
        aria-label="Close"
        className={`absolute inset-0 ${isLight ? 'bg-black/40' : 'bg-black/70'}`}
        onClick={() => { if (!busy) onClose?.() }}
      />
      <div
        ref={dialogRef}
        tabIndex={-1}
        className={`relative w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ${panelClass}`}
      >
        <button
          type="button"
          aria-label="Close"
          disabled={busy}
          onClick={onClose}
          className={`absolute right-4 top-4 h-8 w-8 rounded-full flex items-center justify-center active:scale-95 disabled:opacity-50 ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-zinc-200'}`}
        >
          <X size={16} />
        </button>
        <div className="flex items-center gap-3">
          <span className="h-11 w-11 shrink-0 rounded-full bg-amber-400 text-black flex items-center justify-center shadow">
            <Lock size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-black leading-tight">Set a PIN to lock chats</h2>
            <p className={`text-[12px] leading-tight ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              You will use this PIN to unlock locked chats.
            </p>
          </div>
        </div>
        <form onSubmit={submit} className="mt-5 flex flex-col gap-3">
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            aria-label="New PIN"
            placeholder="New PIN (4-6 digits)"
            value={pin}
            disabled={busy}
            onChange={(e) => { setPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }}
            className={inputClass}
          />
          <input
            type="password"
            inputMode="numeric"
            autoComplete="new-password"
            aria-label="Confirm PIN"
            placeholder="Confirm PIN"
            value={confirmPin}
            disabled={busy}
            onChange={(e) => { setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6)); setError('') }}
            className={inputClass}
          />
          {error ? (
            <p role="alert" className="text-center text-[12px] font-semibold text-rose-500">{error}</p>
          ) : null}
          <button
            type="submit"
            disabled={busy || pin.length < 4 || confirmPin.length < 4}
            className="min-h-11 w-full rounded-full bg-amber-400 px-4 text-[13px] font-black text-black flex items-center justify-center gap-2 active:scale-95 transition disabled:opacity-50"
          >
            {busy ? <Loader2 size={16} className="animate-spin" /> : null}
            {submitLabel}
          </button>
        </form>
      </div>
    </div>
  )
}
