import { createPortal } from 'react-dom'
import { Loader2, Navigation } from 'lucide-react'

/**
 * "Open in Maps" chooser for a location bubble: lists the map apps this
 * device actually has (detected natively on Android, web maps elsewhere).
 * Rendered through a portal so bubble entrance animations/transforms can
 * never trap the fixed overlay.
 */
export default function MapAppPickerSheet({
  open,
  onClose,
  isLight,
  apps,
  loading,
  onPick,
}) {
  if (!open) return null

  const panelClass = isLight
    ? 'bg-white text-slate-900 border-slate-200'
    : 'bg-[#14161a] text-zinc-100 border-white/10'
  const rowClass = `w-full flex items-center gap-3 rounded-2xl border px-3.5 py-3 text-left transition active:scale-[0.99] cursor-pointer ${
    isLight ? 'border-slate-200 bg-slate-50 hover:bg-slate-100' : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08]'
  }`

  return createPortal(
    <div className="fixed inset-0 z-[130] flex items-end sm:items-center justify-center" role="dialog" aria-modal="true" aria-label="Open in Maps">
      <button
        type="button"
        aria-label="Close"
        className={`absolute inset-0 ${isLight ? 'bg-black/40' : 'bg-black/70'}`}
        onClick={onClose}
      />
      <div className={`relative w-full sm:max-w-sm rounded-t-3xl sm:rounded-3xl border shadow-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] ${panelClass}`}>
        <div className="flex items-center gap-3">
          <span className="h-11 w-11 shrink-0 rounded-full bg-gradient-to-br from-blue-500 to-sky-400 text-white flex items-center justify-center shadow">
            <Navigation size={20} />
          </span>
          <div className="min-w-0">
            <h2 className="text-[16px] font-black leading-tight">Open in Maps</h2>
            <p className={`text-[12px] leading-tight ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              Choose an app on this device
            </p>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2">
          {loading ? (
            <div className={`flex items-center gap-2.5 rounded-2xl border px-3.5 py-4 text-[13px] font-semibold ${isLight ? 'border-slate-200 bg-slate-50 text-slate-600' : 'border-white/10 bg-white/[0.04] text-zinc-300'}`}>
              <Loader2 size={16} className="animate-spin shrink-0" />
              Finding maps on your device…
            </div>
          ) : (apps || []).map((entry) => (
            <button
              key={entry.id}
              type="button"
              className={rowClass}
              onClick={() => onPick(entry)}
            >
              <span className={`h-9 w-9 shrink-0 rounded-full flex items-center justify-center text-[13px] font-black ${
                entry.type === 'android-package'
                  ? 'bg-blue-500/15 text-blue-500'
                  : 'bg-slate-500/15 text-slate-500 dark:text-zinc-300'
              }`}>
                {(entry.label || '?').trim().charAt(0).toUpperCase() || '?'}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13px] font-bold truncate">{entry.label}</span>
                <span className={`block text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {entry.type === 'android-package' ? 'Installed on this device' : 'Opens in browser'}
                </span>
              </span>
              <Navigation size={15} className={isLight ? 'text-slate-400 shrink-0' : 'text-zinc-500 shrink-0'} />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className={`mt-4 w-full min-h-11 rounded-full border text-[13px] font-bold active:scale-95 transition ${isLight ? 'border-slate-200 text-slate-700' : 'border-white/10 text-zinc-200'}`}
        >
          Cancel
        </button>
      </div>
    </div>,
    document.body,
  )
}
