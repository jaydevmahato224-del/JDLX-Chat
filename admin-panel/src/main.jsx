import React from 'react'
import ReactDOM from 'react-dom/client'
import AdminPanel from './AdminPanel.jsx'
import InstallPrompt from './InstallPrompt.jsx'
import './index.css'

// PWA service worker (production only; failures must never affect the app).
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {})
  })
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AdminPanel />
    <InstallPrompt />
  </React.StrictMode>,
)
