import { useCallback, useEffect, useState } from 'react'
import { Loader2, Lock, X } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { verifyAppLockPin } from '../utils/appLock'
import { AppLockPinPad } from './AppLockScreen'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import {
  backdropMotionClass,
  sheetModalMotionClass,
  useAnimatedPresence,
} from '../hooks/useAnimatedPresence'

const STEP_COPY = {
  setupNew: {
    title: 'Set App Lock PIN',
    desc: 'Choose a 4–6 digit PIN. You will enter it when the app opens and after 30 seconds away.',
    action: 'Continue',
  },
  setupConfirm: {
    title: 'Confirm your PIN',
    desc: 'Enter the same PIN again to confirm.',
    action: 'Set PIN & Enable',
  },
  current: {
    title: 'Enter your current PIN',
    desc: 'Verify your current App Lock PIN to continue.',
    action: 'Continue',
  },
  changeNew: {
    title: 'Set a new PIN',
    desc: 'Choose a new 4–6 digit App Lock PIN.',
    action: 'Continue',
  },
  changeConfirm: {
    title: 'Confirm the new PIN',
    desc: 'Enter the new PIN again to confirm.',
    action: 'Update PIN',
  },
  disable: {
    title: 'Disable App Lock',
    desc: 'Enter your current PIN to turn App Lock off. The PIN will be removed from this device.',
    action: 'Verify & Disable',
  },
}

/**
 * PIN entry modal for App Lock settings flows:
 *  - mode 'setup':   pick + confirm a PIN, then enable the lock
 *  - mode 'disable': verify the current PIN, then remove lock + PIN
 *  - mode 'change':  verify current, then pick + confirm a new PIN
 * Calls onSuccess(kind) once the store action has completed; the parent
 * owns closing the modal and showing confirmation feedback.
 */
export default function AppLockPinModal({ mode, isLight = false, onClose, onSuccess }) {
  const enableAppLockWithPin = useChatStore((s) => s.enableAppLockWithPin)
  const disableAppLock = useChatStore((s) => s.disableAppLock)
  const setAppLockPin = useChatStore((s) => s.setAppLockPin)

  const [step, setStep] = useState(mode === 'setup' ? 'setupNew' : 'current')
  const [pin, setPin] = useState('')
  const [firstPin, setFirstPin] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const presence = useAnimatedPresence(Boolean(mode), 290)
  const dialogRef = useDialogA11y(Boolean(mode), () => {
    if (!busy) onClose?.()
  })

  useEffect(() => registerNativeBackHandler(() => {
    if (!busy) onClose?.()
    return true
  }), [busy, onClose])

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.defaultPrevented || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return
      // A focused keypad button already receives a native click on Enter.
      if (event.key === 'Enter' && event.target?.closest?.('button')) return
      if (/^[0-9]$/.test(event.key) || event.key === 'Backspace') {
        event.preventDefault()
        // While typing, Enter should submit this step, even if the close
        // button received initial dialog focus.
        dialogRef.current?.focus({ preventScroll: true })
        handleKey(event.key === 'Backspace' ? 'back' : event.key)
      } else if (event.key === 'Enter' && !event.repeat) {
        event.preventDefault()
        handleSubmit()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
    // handleKey/handleSubmit are re-created per render; the listener always
    // calls the latest via closure refresh on each render dependency change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pin, step, busy, firstPin])

  const handleKey = useCallback((key) => {
    if (busy) return
    setError('')
    if (key === 'back') {
      setPin((prev) => prev.slice(0, -1))
      return
    }
    setPin((prev) => (prev.length >= 6 ? prev : prev + key))
  }, [busy])

  const fail = (message) => {
    setError(message)
    setPin('')
  }

  const handleSubmit = async () => {
    if (busy) return
    if (step === 'current') {
      if (pin.length < 4) {
        setError('Enter your 4–6 digit PIN')
        return
      }
      setBusy(true)
      setError('')
      let ok = false
      try {
        ok = await verifyAppLockPin(pin)
      } catch {
        ok = false
      }
      setBusy(false)
      if (!ok) {
        fail('Incorrect PIN')
        return
      }
      if (mode === 'disable') {
        disableAppLock()
        onSuccess?.('disabled')
        return
      }
      setPin('')
      setFirstPin('')
      setStep('changeNew')
      return
    }

    if (step === 'setupNew' || step === 'changeNew') {
      if (pin.length < 4) {
        setError('PIN must be at least 4 digits')
        return
      }
      setFirstPin(pin)
      setPin('')
      setError('')
      setStep(step === 'setupNew' ? 'setupConfirm' : 'changeConfirm')
      return
    }

    // setupConfirm / changeConfirm
    if (pin.length < 4) {
      setError('Enter your 4–6 digit PIN')
      return
    }
    if (pin !== firstPin) {
      setFirstPin('')
      setPin('')
      setError('PINs do not match. Start again.')
      setStep(step === 'setupConfirm' ? 'setupNew' : 'changeNew')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (step === 'setupConfirm') {
        const ok = await enableAppLockWithPin(pin)
        if (!ok) {
          fail('Could not save the PIN on this device')
          return
        }
        onSuccess?.('enabled')
      } else {
        const ok = await setAppLockPin(pin)
        if (!ok) {
          fail('Could not save the PIN on this device')
          return
        }
        onSuccess?.('changed')
      }
    } finally {
      setBusy(false)
    }
  }

  if (!presence.mounted) return null

  const copy = mode === 'disable' ? STEP_COPY.disable : (STEP_COPY[step] || STEP_COPY.setupNew)
  const canSubmit = pin.length >= 4 && !busy

  return (
    <div
      onClick={() => { if (!busy) onClose?.() }}
      className={`fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-sm ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label={copy.title}
        tabIndex={-1}
        className={`w-full max-w-sm max-h-[92dvh] overflow-y-auto custom-scrollbar rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b flex flex-col items-center px-5 sm:px-6 pt-2 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${sheetModalMotionClass(presence.isClosing, 'sm')} ${isLight ? 'bg-white border-slate-200' : 'bg-[#121214] border-white/[0.07]'}`}
      >
        <SheetGrabHandle onDismiss={() => { if (!busy) onClose?.() }} />

        <div className="mb-1 flex w-full items-center justify-between">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500/15 text-amber-400">
            <Lock className="h-4 w-4" />
          </span>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Close"
            className={`shrink-0 rounded-full p-1.5 transition-colors disabled:opacity-40 cursor-pointer ${isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-white/10'}`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <h3 className={`mb-1 text-center text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>{copy.title}</h3>
        <p className={`mb-5 max-w-[280px] text-center text-xs leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>{copy.desc}</p>

        <AppLockPinPad value={pin} onKey={handleKey} disabled={busy} light={isLight} />

        <div className="mt-3 flex h-5 items-center" aria-live="polite">
          {error && <p className="text-xs font-semibold text-rose-400">{error}</p>}
        </div>

        <button
          type="button"
          disabled={!canSubmit}
          onClick={handleSubmit}
          className="ui-btn ui-btn-primary mt-1 w-full max-w-[240px] disabled:opacity-50"
        >
          {busy ? (
            <span className="inline-flex items-center gap-2"><Loader2 className="h-4 w-4 animate-spin" /> Working…</span>
          ) : (
            copy.action
          )}
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={onClose}
          className={`mt-2 text-xs font-semibold transition-colors disabled:opacity-40 cursor-pointer ${isLight ? 'text-slate-400 hover:text-slate-600' : 'text-zinc-500 hover:text-zinc-300'}`}
        >
          Cancel
        </button>
      </div>
    </div>
  )
}
