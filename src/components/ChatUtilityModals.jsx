import { memo, useState } from 'react'
import { PLAY_LISTING, IS_PLAY_BUILD } from '../utils/androidDistribution'
import {
  AlertTriangle,
  Ban,
  Check,
  Download,
  Image as ImageIcon,
  Lock,
  LogOut,
  ShieldAlert,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { SheetGrabHandle } from './SwipeableConversationRow'
import {
  backdropMotionClass,
  modalMotionClass,
  sheetModalMotionClass,
} from '../hooks/useAnimatedPresence'
import { triggerHaptic } from '../utils/haptics'
import { useChatStore } from '../store/useChatStore'

export const ViewportDragOverlay = memo(function ViewportDragOverlay({
  presence,
  activeConversation,
  getContactDisplayName,
}) {
  const conv = activeConversation || presence?.data
  if (!presence?.mounted || !conv) return null

  return (
    <div className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex flex-col items-center justify-center p-6 select-none pointer-events-none ${backdropMotionClass(presence.isClosing)}`}>
      <div className={`w-full max-w-md border-2 border-dashed border-[#facc15] bg-[#18181b]/95 rounded-3xl p-8 flex flex-col items-center justify-center gap-4 text-center shadow-2xl shadow-yellow-500/25 ${modalMotionClass(presence.isClosing)}`}>
        <div className="w-20 h-20 rounded-3xl bg-yellow-400/10 border border-yellow-400/30 flex items-center justify-center text-[#facc15] animate-bounce">
          <Upload className="w-10 h-10 stroke-[2.2]" />
        </div>
        <div className="space-y-1.5">
          <h3 className="text-lg font-black text-white tracking-tight">Drop photos to send</h3>
          <p className="text-xs text-zinc-400 font-medium max-w-xs">
            Drop your image here to preview, crop, add captions, and send to{' '}
            <span className="text-[#facc15] font-bold">
              {getContactDisplayName(conv) || 'chat'}
            </span>
          </p>
        </div>
        <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-[11px] text-zinc-300 font-mono">
          <ImageIcon className="w-3.5 h-3.5 text-[#facc15]" />
          <span>Supports JPG, PNG, WEBP, GIF, PDF</span>
        </div>
      </div>
    </div>
  )
})

export const PwaInstallModal = memo(function PwaInstallModal({
  presence,
  pwaDialogRef,
  isLight,
  deferredPrompt,
  setDeferredPrompt,
  setIsPwaInstalled,
  onClose,
}) {
  const officialChatLogo = useChatStore((s) => s.officialChatLogo)
  if (!presence?.mounted) return null

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={pwaDialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Install app"
        tabIndex={-1}
        className={`w-full max-w-sm rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl p-5 sm:p-6 space-y-4 ${sheetModalMotionClass(presence.isClosing, 'sm')} pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        <div className="flex items-center justify-between pb-1 border-b border-inherit">
          <span className="text-xs font-black uppercase tracking-wider text-[#facc15]">Install App</span>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              onClose()
            }}
            title="Close install dialog"
            aria-label="Close install dialog"
            className="rounded-xl p-1 opacity-60 transition hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="text-center space-y-2">
          <div className="w-16 h-16 mx-auto rounded-2xl bg-gradient-to-tr from-[#facc15] to-[#eab308] p-0.5 flex items-center justify-center text-[#09090b] shadow-lg shadow-yellow-500/20 font-black text-2xl overflow-hidden">
            <div className="w-full h-full rounded-[14px] bg-[#09090b] flex items-center justify-center overflow-hidden">
              <img src={officialChatLogo || '/logo192.png'} alt="JDLX Chat" className="w-full h-full object-contain rounded-[14px]" />
            </div>
          </div>
          <div>
            <h3 className="text-base font-black">Get JDLX Chat App</h3>
            <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
              Install for the fastest experience, instant push alerts, and direct home screen access.
            </p>
          </div>
        </div>

        {deferredPrompt ? (
          <button
            type="button"
            onClick={async () => {
              try {
                await deferredPrompt.prompt()
                const choice = await deferredPrompt.userChoice
                if (choice?.outcome === 'accepted') {
                  setDeferredPrompt(null)
                  setIsPwaInstalled(true)
                  onClose()
                }
              } catch {}
            }}
            className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs shadow-md shadow-yellow-500/20 active:scale-98 transition flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Install JDLX Chat Now</span>
          </button>
        ) : /iphone|ipad|ipod/i.test(navigator?.userAgent || '') ? (
          <div className={`p-3.5 rounded-2xl border text-xs space-y-2 text-left ${
            isLight ? 'bg-amber-50/70 border-amber-200 text-amber-900' : 'bg-yellow-500/10 border-yellow-500/30 text-zinc-200'
          }`}>
            <p className="font-bold">To install on iOS Safari:</p>
            <ol className="list-decimal list-inside space-y-1 text-[11px] opacity-90">
              <li>Tap the <strong>Share</strong> button (⎋) at bottom of Safari</li>
              <li>Scroll down and tap <strong>Add to Home Screen</strong> (⊞)</li>
              <li>Tap <strong>Add</strong> at top-right to launch standalone</li>
            </ol>
          </div>
        ) : IS_PLAY_BUILD ? (
          <a href={PLAY_LISTING} target="_blank" rel="noopener noreferrer" className="text-amber-500 font-semibold">
            Open Google Play
          </a>
        ) : (
          <div className="space-y-2">
            <a
              href="/downloads/official-chat.apk"
              download="official-chat.apk"
              className="w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs shadow-md shadow-yellow-500/20 active:scale-98 transition flex items-center justify-center gap-2 cursor-pointer text-center"
            >
              <Download className="w-4 h-4" />
              <span>Download Android APK</span>
            </a>
            <p className="text-[10px] text-center opacity-60">
              Or tap browser menu (⋮) &gt; "Add to Home screen" / "Install app"
            </p>
          </div>
        )}
      </div>
    </div>
  )
})

export const ConfirmActionDialog = memo(function ConfirmActionDialog({
  presence,
  confirmDialog,
  confirmDialogRef,
  isLight,
  onClose,
}) {
  const active = confirmDialog || presence?.data
  if (!presence?.mounted || !active) return null

  return (
    <ConfirmActionDialogContent
      key={`${active.title || ''}|${active.message || ''}|${active.checkboxLabel || ''}|${Boolean(active.checkboxDefaultChecked)}`}
      presence={presence}
      active={active}
      confirmDialogRef={confirmDialogRef}
      isLight={isLight}
      onClose={onClose}
    />
  )
})

const ConfirmActionDialogContent = memo(function ConfirmActionDialogContent({
  presence,
  active,
  confirmDialogRef,
  isLight,
  onClose,
}) {
  const [checkboxChecked, setCheckboxChecked] = useState(Boolean(active.checkboxDefaultChecked))
  // Optional promise-style dialogs (e.g. video compress confirm) resolve on
  // cancel too; dialogs without onCancel keep the exact previous behaviour.
  const handleCancel = () => {
    active.onCancel?.()
    onClose()
  }

  return (
    <div
      role="presentation"
      onClick={handleCancel}
      className={`fixed inset-0 z-[70] bg-black/75 backdrop-blur-md flex items-center justify-center p-4 ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="confirm-dialog-title"
        aria-describedby="confirm-dialog-message"
        ref={confirmDialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-sm rounded-[28px] border p-5 sm:p-6 space-y-5 shadow-2xl ${modalMotionClass(presence.isClosing)} origin-center relative overflow-hidden ${
          isLight
            ? 'bg-white/95 border-slate-200 text-slate-900 shadow-slate-900/15'
            : 'bg-[#141418]/95 border-[#282830] text-white shadow-black/90'
        }`}
      >
        <div className={`absolute -top-12 -left-12 w-36 h-36 rounded-full blur-3xl pointer-events-none -z-10 ${
          active.destructive ? 'bg-rose-500/25' : 'bg-amber-500/25'
        }`} />

        <button
          type="button"
          onClick={handleCancel}
          className={`absolute top-4 right-4 p-1.5 rounded-xl transition cursor-pointer ${
            isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
          }`}
          title="Cancel (Esc)"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="flex items-start gap-3.5">
          <div className={`w-12 h-12 rounded-2xl flex items-center justify-center shrink-0 border shadow-xs ${
            active.destructive
              ? 'bg-rose-500/15 text-rose-500 border-rose-500/30 shadow-rose-500/10'
              : 'bg-amber-500/15 text-amber-500 dark:text-[#facc15] border-amber-500/30 shadow-yellow-500/10'
          }`}>
            {active.icon === 'ban' ? (
              <Ban className="w-6 h-6 stroke-[2.2]" />
            ) : active.icon === 'logout' ? (
              <LogOut className="w-6 h-6 stroke-[2.2]" />
            ) : active.icon === 'check' ? (
              <Check className="w-6 h-6 stroke-[2.4]" />
            ) : active.destructive ? (
              <Trash2 className="w-6 h-6 stroke-[2.2]" />
            ) : (
              <AlertTriangle className="w-6 h-6 stroke-[2.2]" />
            )}
          </div>

          <div className="space-y-1 pt-0.5 min-w-0 pr-6">
            <h3 id="confirm-dialog-title" className="text-base font-black tracking-tight leading-snug">
              {active.title || 'Are you sure?'}
            </h3>
            <p id="confirm-dialog-message" className={`text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
              {active.message}
            </p>
          </div>
        </div>

        {active.checkboxLabel && (
          <label className={`flex items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs cursor-pointer select-none ${
            isLight
              ? 'bg-slate-50 border-slate-200 text-slate-700'
              : 'bg-white/[0.03] border-white/10 text-zinc-300'
          }`}>
            <input
              type="checkbox"
              checked={checkboxChecked}
              onChange={(e) => setCheckboxChecked(e.target.checked)}
              className="mt-0.5 h-3.5 w-3.5 rounded accent-rose-500 cursor-pointer shrink-0"
            />
            <span className="leading-snug font-medium">{active.checkboxLabel}</span>
          </label>
        )}

        <div className="flex items-center gap-2.5 pt-1">
          <button
            type="button"
            autoFocus
            onClick={handleCancel}
            className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold border transition-all active:scale-95 cursor-pointer text-center ${
              isLight
                ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c36] text-zinc-300'
            }`}
          >
            {active.cancelLabel || 'Cancel'}
          </button>
          <button
            type="button"
            onClick={() => {
              const action = active.onConfirm
              const selected = checkboxChecked
              onClose()
              if (action) {
                Promise.resolve().then(() => action({ checkboxChecked: selected })).catch((err) => {
                  console.warn('Confirm action failed:', err)
                  toast.error('Something went wrong. Please try again.')
                })
              }
            }}
            className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-black transition-all active:scale-95 cursor-pointer flex items-center justify-center gap-1.5 shadow-md ${
              active.destructive
                ? 'bg-gradient-to-r from-rose-600 to-rose-700 hover:from-rose-500 hover:to-rose-600 text-white shadow-rose-600/25'
                : 'bg-gradient-to-r from-[#facc15] to-[#eab308] hover:from-amber-400 hover:to-amber-500 text-black shadow-yellow-500/25'
            }`}
          >
            <span>{active.confirmLabel || 'Confirm'}</span>
          </button>
        </div>
      </div>
    </div>
  )
})

export const PrivacyShieldOverlay = memo(function PrivacyShieldOverlay({ show, onDismiss }) {
  if (!show) return null

  return (
    <div
      onClick={onDismiss}
      role="alert"
      aria-live="assertive"
      className="fixed inset-0 z-[999999] flex flex-col items-center justify-center p-6 text-center select-none bg-[#090a0c]/98 backdrop-blur-2xl animate-in fade-in duration-75 cursor-pointer"
    >
      <div className="relative mb-5 flex items-center justify-center">
        <div className="absolute -inset-4 rounded-full bg-gradient-to-tr from-amber-500/30 to-yellow-400/20 blur-xl animate-pulse" />
        <div className="relative w-20 h-20 rounded-3xl bg-amber-500/15 border-2 border-yellow-500/40 text-[#facc15] flex items-center justify-center shadow-2xl shadow-yellow-500/20">
          <ShieldAlert className="w-10 h-10" />
        </div>
      </div>

      <div className="inline-flex items-center gap-2 px-3.5 py-1 rounded-full bg-yellow-500/15 border border-yellow-500/30 text-[#facc15] text-[11px] font-black uppercase tracking-wider mb-3">
        <Lock className="w-3.5 h-3.5" />
        <span>Screenshot &amp; Screen Capture Restricted</span>
      </div>

      <h2 className="text-xl sm:text-2xl font-black text-white max-w-md tracking-tight">
        JDLX Privacy Shield Active
      </h2>

      <p className="text-xs sm:text-sm text-zinc-400 max-w-sm mt-2 leading-relaxed">
        This chat, profile and media are protected. Screen capture, snipping tool, and unauthorized recordings are blocked to safeguard privacy.
      </p>

      <div className="mt-6 flex items-center gap-2 px-4 py-2 rounded-xl bg-white/5 border border-white/10 text-xs text-zinc-300 font-medium hover:bg-white/10 transition">
        <span>Click anywhere to resume</span>
      </div>
    </div>
  )
})
