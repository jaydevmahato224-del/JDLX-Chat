import { apiFetch } from './apiFetch'

const OFFLINE_QUEUE_KEY = 'jdlx_offline_queue'
const MAX_QUEUE_SIZE = 100
const MAX_RETRY_ATTEMPTS = 5

let queue = []
let processing = false
let onlineListeners = []

/**
 * Load the offline queue from localStorage.
 */
function loadQueue() {
  if (typeof window === 'undefined') return
  try {
    const raw = localStorage.getItem(OFFLINE_QUEUE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    queue = Array.isArray(parsed) ? parsed : []
  } catch {
    queue = []
  }
}

/**
 * Save the offline queue to localStorage.
 */
function saveQueue() {
  if (typeof window === 'undefined') return
  try {
    localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(queue.slice(0, MAX_QUEUE_SIZE)))
  } catch {}
}

/**
 * Add a request to the offline queue.
 */
export function enqueueRequest(request, userId = null) {
  const safeHeaders = {}
  if (request?.headers && typeof request.headers === 'object') {
    for (const [k, v] of Object.entries(request.headers)) {
      if (k.toLowerCase() !== 'authorization') safeHeaders[k] = v
    }
  }
  const item = {
    ...request,
    headers: safeHeaders,
    userId: userId != null ? String(userId) : null,
    id: Math.random().toString(36).slice(2),
    attempts: 0,
    createdAt: Date.now(),
  }
  queue.push(item)
  saveQueue()
  processQueue()
}

export function clearOfflineQueue() {
  queue = []
  saveQueue()
}

/**
 * Get the current offline queue length.
 */
export function getOfflineQueueLength() {
  return queue.length
}

/**
 * Subscribe to online/offline status changes.
 */
export function onOnlineChange(cb) {
  onlineListeners.push(cb)
  return () => {
    onlineListeners = onlineListeners.filter((l) => l !== cb)
  }
}

/**
 * Process the offline queue — retry all pending requests.
 */
async function processQueue() {
  if (processing || queue.length === 0) return
  if (typeof navigator !== 'undefined' && !navigator.onLine) return

  processing = true
  const batch = queue.splice(0, queue.length)
  const remaining = []

  for (const item of batch) {
    try {
      const res = await apiFetch(item.endpoint, {
        method: item.method,
        headers: { 'Content-Type': 'application/json', ...item.headers },
        body: item.body ? JSON.stringify(item.body) : undefined,
        timeoutMs: item.timeoutMs,
      })

      if (res.ok || (res.status >= 400 && res.status < 500 && res.status !== 401 && res.status !== 429)) {
        // Success or permanent client error — don't retry
        continue
      }

      // Transient auth/rate-limit/server error — retry later
      item.attempts += 1
      if (item.attempts < MAX_RETRY_ATTEMPTS) {
        remaining.push(item)
      }
    } catch {
      item.attempts += 1
      if (item.attempts < MAX_RETRY_ATTEMPTS) {
        remaining.push(item)
      }
    }
  }

  queue = [...remaining, ...queue]
  saveQueue()
  processing = false
}

let offlineQueueInitialized = false

/**
 * Initialize the offline queue — load from storage and set up online listener.
 */
export function initOfflineQueue() {
  if (offlineQueueInitialized) return undefined
  offlineQueueInitialized = true
  loadQueue()

  if (typeof window !== 'undefined') {
    const handleOnline = () => {
      onlineListeners.forEach((cb) => cb(true))
      processQueue()
    }
    const handleOffline = () => {
      onlineListeners.forEach((cb) => cb(false))
    }

    window.addEventListener('online', handleOnline)
    window.addEventListener('offline', handleOffline)

    // Process queue immediately if online
    if (navigator.onLine) {
      processQueue()
    }
    return () => {
      offlineQueueInitialized = false
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('offline', handleOffline)
    }
  }
  return () => {
    offlineQueueInitialized = false
  }
}
