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
    if (raw) queue = JSON.parse(raw)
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
export function enqueueRequest(request) {
  const item = {
    ...request,
    id: Math.random().toString(36).slice(2),
    attempts: 0,
    createdAt: Date.now(),
  }
  queue.push(item)
  saveQueue()
  processQueue()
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
  const remaining = []

  for (const item of queue) {
    try {
      const res = await apiFetch(item.endpoint, {
        method: item.method,
        headers: { 'Content-Type': 'application/json', ...item.headers },
        body: item.body ? JSON.stringify(item.body) : undefined,
        timeoutMs: item.timeoutMs,
      })

      if (res.ok || (res.status >= 400 && res.status < 500)) {
        // Success or client error — don't retry
        continue
      }

      // Server error — retry later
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

  queue = remaining
  saveQueue()
  processing = false
}

/**
 * Initialize the offline queue — load from storage and set up online listener.
 */
export function initOfflineQueue() {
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
  }
}
