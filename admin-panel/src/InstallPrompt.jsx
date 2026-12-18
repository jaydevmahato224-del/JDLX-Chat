import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'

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
      style={{ marginBottom: 'env(safe-area-inset-bottom)' }}
      className="fixed bottom-4 right-4 z-[9999] flex items-center gap-2 rounded-full bg-amber-500 px-4 py-3 text-sm font-black text-black shadow-2xl transition-transform active:scale-[0.98]"
    >
      <Download className="w-4 h-4" />
      Install app
    </button>
  )
}
