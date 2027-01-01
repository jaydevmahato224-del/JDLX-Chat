import { useEffect, useState } from 'react'
import { Download, X } from 'lucide-react'

/**
 * Floating "Install app" button driven by the browser's beforeinstallprompt
 * event. Renders nothing until the browser offers installation, and nothing
 * again once installed — the panel itself is completely unaffected.
 */
export default function InstallPrompt() {
  const [deferredPrompt, setDeferredPrompt] = useState(null)

  useEffect(() => {
    const onBeforeInstall = (event) => {
      event.preventDefault()
      setDeferredPrompt(event)
    }
    const onInstalled = () => setDeferredPrompt(null)
    window.addEventListener('beforeinstallprompt', onBeforeInstall)
    window.addEventListener('appinstalled', onInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall)
      window.removeEventListener('appinstalled', onInstalled)
    }
  }, [])

  if (!deferredPrompt) return null

  return (
    <div
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-4 right-3 md:right-4 z-40 flex items-center rounded-full bg-amber-500 text-black shadow-2xl border border-amber-300/40"
    >
      <button
        type="button"
        onClick={async () => {
          try {
            await deferredPrompt.prompt()
            await deferredPrompt.userChoice
          } catch {
            // Dismissal/failure: simply hide the button for this session.
          }
          setDeferredPrompt(null)
        }}
        className="flex items-center gap-2 pl-4 pr-2.5 py-2.5 text-xs sm:text-sm font-black transition-transform active:scale-[0.98] cursor-pointer"
      >
        <Download className="w-4 h-4" />
        Install app
      </button>
      <button
        type="button"
        onClick={() => setDeferredPrompt(null)}
        aria-label="Dismiss install prompt"
        className="pr-3 pl-1 py-2.5 text-black/70 hover:text-black cursor-pointer"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  )
}
