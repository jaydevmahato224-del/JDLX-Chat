import { useEffect, useState } from 'react'
import { useDialogA11y } from '../hooks/useDialogA11y'

// Load each sheet on first open, then keep passing open/close transitions to it.
// The sheets use those transitions for filter state, media cleanup and animations.
export default function DeferredChatDialog({ load, label, open, onClose, ...props }) {
  const [Dialog, setDialog] = useState(null)
  const [failed, setFailed] = useState(false)
  const dialogRef = useDialogA11y(open && !Dialog, onClose)

  useEffect(() => {
    if (!open || Dialog) return
    let active = true
    setFailed(false)
    load().then((module) => {
      if (!module?.default) throw new Error('Dialog unavailable')
      if (active) setDialog(() => module.default)
    }).catch(() => {
      if (active) setFailed(true)
    })
    return () => { active = false }
  }, [load, open, Dialog])

  if (Dialog) return <Dialog open={open} onClose={onClose} {...props} />
  if (!open) return null
  return (
    <div className="fixed inset-0 z-[150] flex items-center justify-center bg-black/60 p-4">
      <div ref={dialogRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className="rounded-2xl bg-white p-5 text-center text-sm text-zinc-900 shadow-xl dark:bg-zinc-900 dark:text-white">
        <p role="status">{failed ? `Couldn’t load ${label}. Check your connection and try again.` : `Loading ${label}…`}</p>
        <button type="button" className="mt-3 rounded-lg px-3 py-2 font-semibold" onClick={onClose}>Close</button>
      </div>
    </div>
  )
}
