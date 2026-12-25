import { memo, useRef, useState } from 'react'
import { Check, ImagePlus, Lock, Move, RotateCcw, Sun, X } from 'lucide-react'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { CHAT_WALLPAPER_PRESETS } from '../utils/chatUiHelpers'
import { dismissShield, pauseBlurShield } from '../utils/screenProtection'
import { clampPercent, moveWallpaper, prepareWallpaper, WALLPAPER_TYPES } from '../utils/chatWallpaper'
import { triggerHaptic } from '../utils/haptics'
import ChatWallpaper from './ChatWallpaper'
import { SheetGrabHandle } from './SwipeableConversationRow'

function WallpaperPreview({ background, photo, setPhoto, aspect }) {
  const drag = useRef(null)
  const portrait = photo && aspect < 1
  function startDrag(event) {
    if (!photo || !event.isPrimary || event.button !== 0) return
    const img = event.currentTarget.querySelector('img')
    if (!img?.naturalWidth) return
    const { width, height } = event.currentTarget.getBoundingClientRect()
    drag.current = {
      width, height, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight,
      x: photo.x, y: photo.y, left: event.clientX, top: event.clientY,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
  }
  function move(event) {
    if (!drag.current || !event.currentTarget.hasPointerCapture(event.pointerId)) return
    const start = drag.current
    const offset = moveWallpaper(start, event.clientX - start.left, event.clientY - start.top)
    setPhoto({ ...photo, ...offset })
  }
  function nudge(event) {
    const offset = { ArrowLeft: [5, 0], ArrowRight: [-5, 0], ArrowUp: [0, 5], ArrowDown: [0, -5] }[event.key]
    if (!offset || !photo) return
    event.preventDefault()
    setPhoto({ ...photo, x: clampPercent(photo.x + offset[0]), y: clampPercent(photo.y + offset[1]) })
  }
  return (
    <div className={`flex justify-center overflow-hidden rounded-2xl ${photo ? 'bg-black/5 dark:bg-white/[0.035]' : ''}`}>
      <div
        role="group" aria-label={photo ? 'Wallpaper preview. Drag or use arrow keys to reposition.' : 'Wallpaper preview'}
        tabIndex={photo ? 0 : undefined}
        className={`relative isolate flex w-full select-none flex-col justify-center overflow-hidden rounded-2xl ring-1 ring-inset ring-black/10 ${photo ? 'cursor-grab touch-none active:cursor-grabbing' : 'min-h-40'}`}
        style={photo ? { aspectRatio: aspect, maxWidth: `${(portrait ? 244 : 190) * aspect}px` } : undefined}
        onPointerDown={startDrag}
        onPointerMove={move}
        onLostPointerCapture={() => { drag.current = null }}
        onKeyDown={nudge}
      >
        <ChatWallpaper background={background} photo={photo} />
        <div className={`pointer-events-none relative flex flex-col gap-2 ${portrait ? 'p-2 text-[10px]' : 'p-4 text-[13px]'}`}>
          <span className="self-start rounded-2xl rounded-bl-sm bg-white px-3 py-2 text-slate-900 shadow-sm dark:bg-[#1c2026] dark:text-white">
            See you at six?
          </span>
          <span className="self-end rounded-2xl rounded-br-sm bg-[var(--bubble-out)] px-3 py-2 text-[#201804] shadow-sm">
            I'll be there 👋
          </span>
        </div>
      </div>
    </div>
  )
}

export default memo(function WallpaperPickerModal({
  presence, conversation, getContactDisplayName, savedPreset, savedPhoto,
  showDoodle, loading, onApply, onClose, scrollRef,
}) {
  const fileInput = useRef(null)
  const [draftId, setDraftId] = useState(null)
  const [editedPhoto, setPhoto] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const close = () => { if (busy !== 'Saving…') onClose() }
  const dialogRef = useDialogA11y(!presence.isClosing, close, '[aria-label="Close wallpaper settings"]')
  const [aspect] = useState(() => {
    const area = scrollRef.current
    return area?.clientHeight && area.clientWidth ? area.clientWidth / area.clientHeight : 1.6
  })
  const photo = editedPhoto ?? savedPhoto
  const savedId = savedPhoto ? 'photo' : savedPreset.id
  const selectedId = draftId ?? savedId
  const preset = CHAT_WALLPAPER_PRESETS.find(item => item.id === selectedId)
  const usePhoto = selectedId === 'photo' && Boolean(photo)
  const changed = selectedId !== savedId || (usePhoto && editedPhoto !== null)
  const baseClass = showDoodle ? 'chat-wallpaper-doodle' : 'bg-[#f8f9fb] dark:bg-[#0b0d10]'

  function select(id) {
    setDraftId(id)
    setError('')
  }
  async function chooseFile(event) {
    // The native picker has returned and the app is foreground again: clear
    // any blur shield it triggered while covered (WebView focus/visibility
    // return events are not reliable after a picker).
    dismissShield()
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file || busy) return
    setBusy('Preparing…')
    setError('')
    try {
      setPhoto(await prepareWallpaper(file))
      select('photo')
      dialogRef.current?.querySelector('[data-wallpaper-body]')?.scrollTo(0, 0)
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }
  async function apply() {
    if (busy || loading) return
    if (!changed) return onClose()
    setBusy('Saving…')
    try {
      if (await onApply(conversation, selectedId, usePhoto ? photo : null)) onClose()
    } catch (err) {
      setError(err.message)
    } finally {
      setBusy('')
    }
  }

  return (
    <div onClick={close} className={`fixed inset-0 z-[85] flex items-end justify-center bg-black/70 backdrop-blur-md sm:items-center sm:p-4 ${backdropMotionClass(presence.isClosing)}`}>
      <div
        ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Chat wallpaper"
        onClick={e => e.stopPropagation()}
        className={`flex max-h-[94dvh] w-full max-w-md flex-col overflow-hidden rounded-t-3xl border border-black/10 bg-white text-slate-900 shadow-2xl sm:rounded-3xl dark:border-white/10 dark:bg-[#111316] dark:text-white ${sheetModalMotionClass(presence.isClosing)}`}
      >
        <div className="shrink-0 px-5 pt-3 pb-4 sm:pt-5">
          <SheetGrabHandle onDismiss={close} />
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-lg font-bold">Chat wallpaper &amp; theme</h2>
              <p className="truncate text-xs text-slate-500 dark:text-zinc-400">Only for your chat with {getContactDisplayName(conversation)}</p>
            </div>
            <button type="button" aria-label="Close wallpaper settings" onClick={() => { triggerHaptic('light'); close() }}
              className="grid size-10 shrink-0 place-items-center rounded-full bg-black/5 dark:bg-white/5">
              <X size={18} />
            </button>
          </div>
        </div>
        <div data-wallpaper-body="" className="custom-scrollbar min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 pb-5">
          <WallpaperPreview background={preset?.className || baseClass} photo={usePhoto ? photo : null} setPhoto={setPhoto} aspect={aspect} />
          {usePhoto && (
            <div className="space-y-3">
              <p className="flex items-center justify-center gap-1.5 text-xs text-slate-600 dark:text-zinc-400">
                <Move size={14} /> Drag the photo to reposition
              </p>
              <div className="flex items-center gap-3">
                <label className="flex min-w-0 flex-1 items-center gap-2 text-xs font-semibold">
                  <Sun size={16} className="shrink-0" /> Dim
                  <input aria-label="Dim wallpaper" type="range" min="0" max="80" value={photo.dim}
                    className="h-8 min-w-0 flex-1 accent-amber-500" onChange={e => setPhoto({ ...photo, dim: Number(e.target.value) })} />
                  <span className="w-8 tabular-nums">{photo.dim}%</span>
                </label>
                <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-xl border border-black/10 px-3 text-xs font-semibold dark:border-white/10">
                  <input type="checkbox" className="size-4 accent-amber-500" checked={photo.blur} onChange={e => setPhoto({ ...photo, blur: e.target.checked })} />
                  Blur
                </label>
              </div>
            </div>
          )}
          <div>
            <input ref={fileInput} type="file" hidden accept={WALLPAPER_TYPES.join(',')} onChange={chooseFile} onCancel={() => dismissShield()} />
            <div className="flex gap-2">
              {photo && !usePhoto && (
                <button type="button" aria-label="Use selected photo" onClick={() => select('photo')} disabled={Boolean(busy)}
                  className="size-12 shrink-0 overflow-hidden rounded-xl border border-black/10 dark:border-white/20">
                  <img src={photo.image} alt="" className="size-full object-cover" />
                </button>
              )}
              <button type="button" onClick={() => { pauseBlurShield(8000); fileInput.current?.click() }} disabled={Boolean(busy)}
                className="flex min-h-12 flex-1 items-center justify-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 text-sm font-bold text-amber-900 transition-colors hover:bg-amber-500/20 dark:text-amber-300">
                <ImagePlus size={19} /> {photo ? 'Change photo' : 'Choose a photo'}
              </button>
            </div>
            <p className="mt-2 flex items-center justify-center gap-1 text-[11px] text-slate-600 dark:text-zinc-400">
              <Lock size={11} /> Saved only on this device
            </p>
          </div>
          <fieldset disabled={Boolean(busy)}>
            <legend className="mb-2 text-sm font-semibold">Themes</legend>
            <div className="grid grid-cols-4 gap-x-2 gap-y-3">
              {CHAT_WALLPAPER_PRESETS.map(item => {
                const selected = selectedId === item.id
                return (
                  <button key={item.id} type="button" aria-pressed={selected} aria-label={item.label}
                    onClick={() => select(item.id)} className="flex flex-col items-center gap-1.5">
                    <span className={`relative flex h-12 w-full flex-col justify-center gap-1 rounded-xl border px-2 transition-transform active:scale-95 ${item.className || baseClass} ${selected ? 'border-amber-500 ring-2 ring-amber-500' : 'border-black/10 dark:border-white/15'}`}>
                      <span className="h-1.5 w-1/2 rounded-full bg-slate-400/50 dark:bg-white/30" />
                      <span className="h-1.5 w-2/3 self-end rounded-full bg-amber-400" />
                      {selected && <span className="absolute -top-1 -right-1 grid size-5 place-items-center rounded-full bg-amber-400 text-black"><Check size={13} strokeWidth={3} /></span>}
                    </span>
                    <span className="text-[11px] leading-tight font-medium">{item.label}</span>
                  </button>
                )
              })}
            </div>
          </fieldset>
        </div>
        <div className="shrink-0 border-t border-black/10 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] dark:border-white/10">
          {error && <p role="alert" className="mb-2 text-sm text-rose-700 dark:text-rose-300">{error}</p>}
          <div className="flex gap-3">
            <button type="button" disabled={Boolean(busy) || selectedId === 'default'} onClick={() => select('default')}
              className="flex min-h-11 items-center gap-1.5 px-2 text-sm font-semibold disabled:opacity-45">
              <RotateCcw size={15} /> Reset
            </button>
            <button type="button" onClick={apply} disabled={Boolean(busy || loading)}
              className="min-h-11 flex-1 rounded-xl bg-amber-400 px-3 text-sm font-bold text-zinc-950 hover:bg-amber-300 disabled:opacity-60">
              {busy || (loading ? 'Loading…' : changed ? 'Apply wallpaper' : 'Done')}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
