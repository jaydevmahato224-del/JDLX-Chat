import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.jsx'
import ChatErrorBoundary from './ChatErrorBoundary.jsx'
import './index.css'
import {
  bindServiceWorkerLifecycle,
  canHandlePreloadReload,
  readUpdateSafetyState,
} from './utils/pwaUpdateHelper.js'

// Standalone JDLX Official Chat app — completely separate from the storefront.
// This document/app shares zero auth state with jdlxmobile.in.

// Auto-heal dynamic chunk preload errors (prevents blank screen after new bundle builds).
// Guard against reload loops, active WebRTC calls, or in-flight message sends.
const CHUNK_RELOAD_KEY = 'jdlx_chunk_reloaded'
window.addEventListener('vite:preloadError', (event) => {
  let lastReload = 0
  try {
    lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0)
  } catch {
    lastReload = 0
  }
  const { hasActiveCall, isSending } = readUpdateSafetyState()
  if (
    !canHandlePreloadReload({
      isOnline: navigator.onLine !== false,
      hasActiveCall,
      isSending,
      lastReloadAt: lastReload,
    })
  ) {
    return
  }
  event.preventDefault()
  try {
    sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
  } catch {
    // sessionStorage unavailable (private mode/quota): still attempt one reload.
  }
  window.location.reload()
})

if ('serviceWorker' in navigator && !import.meta.env.PROD) {
  // In development, automatically unregister any stale service workers to ensure 100% fresh Vite HMR
  navigator.serviceWorker.getRegistrations().then((registrations) => {
    for (const registration of registrations) {
      registration.unregister().catch(() => {})
    }
  }).catch(() => {})
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  bindServiceWorkerLifecycle()
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <ChatErrorBoundary>
      <App />
    </ChatErrorBoundary>
  </React.StrictMode>,
)
