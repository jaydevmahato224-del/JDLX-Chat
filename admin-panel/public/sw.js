// Minimal PWA service worker for JDLX CHAT ADMIN PANEL.
// Purpose: make the panel installable and resilient on flaky mobile networks.
// It never caches cross-origin API traffic (backend data stays network-only).
const CACHE = 'jdlx-admin-v1'

self.addEventListener('install', () => {
  self.skipWaiting()
})

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys()
      await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)))
      await self.clients.claim()
    })(),
  )
})

self.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    // Network-first for the app shell so new deploys surface immediately;
    // fall back to the cached shell when the network is unavailable.
    event.respondWith(
      (async () => {
        try {
          return await fetch(request)
        } catch {
          const cache = await caches.open(CACHE)
          const hit = await cache.match('/index.html')
          return hit || Response.error()
        }
      })(),
    )
    return
  }

  // Same-origin static assets: cache-first, then network (and cache).
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE)
      const hit = await cache.match(request)
      if (hit) return hit
      const fresh = await fetch(request)
      if (fresh.ok) cache.put(request, fresh.clone())
      return fresh
    })(),
  )
})
