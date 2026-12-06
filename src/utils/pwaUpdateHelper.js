/**
 * Safe PWA Service Worker update lifecycle & preload recovery helpers.
 *
 * Prevents unexpected auto-reloads on first install, during active WebRTC calls,
 * while sending messages, or on new deployments by holding newly installed
 * service workers in `waiting` until the user explicitly chooses to update.
 */

const swListeners = new Set()
let waitingWorker = null
let dismissedScriptUrl = ''
let applyingUpdate = false
let userRequestedUpdate = false
let boundServiceWorker = false
let updateSafetyReader = () => ({ hasActiveCall: false, isSending: false })

export function canTriggerSwReload({
  hadController = false,
  userRequestedUpdate: requested = false,
  hasActiveCall = false,
  isSending = false,
} = {}) {
  return Boolean(hadController && requested && !hasActiveCall && !isSending)
}

export function canHandlePreloadReload({
  isOnline = true,
  hasActiveCall = false,
  isSending = false,
  lastReloadAt = 0,
  now = Date.now(),
} = {}) {
  if (!isOnline || hasActiveCall || isSending) return false
  if (lastReloadAt && now - lastReloadAt < 15000) return false
  return true
}

export function registerUpdateSafetyReader(reader) {
  updateSafetyReader = typeof reader === 'function'
    ? reader
    : () => ({ hasActiveCall: false, isSending: false })
  return () => {
    updateSafetyReader = () => ({ hasActiveCall: false, isSending: false })
  }
}

export function readUpdateSafetyState() {
  try {
    const res = updateSafetyReader?.()
    return {
      hasActiveCall: Boolean(res?.hasActiveCall),
      isSending: Boolean(res?.isSending),
    }
  } catch {
    return { hasActiveCall: false, isSending: false }
  }
}

export function getSwUpdateSnapshot() {
  const scriptUrl = waitingWorker?.scriptURL || ''
  const visible = Boolean(waitingWorker && scriptUrl !== dismissedScriptUrl)
  return {
    available: visible,
    applying: Boolean(applyingUpdate),
  }
}

function notifySwListeners() {
  const snapshot = getSwUpdateSnapshot()
  swListeners.forEach((listener) => {
    try {
      listener(snapshot)
    } catch {
      /* ignore listener errors */
    }
  })
}

export function subscribeSwUpdate(listener) {
  if (typeof listener !== 'function') return () => {}
  swListeners.add(listener)
  listener(getSwUpdateSnapshot())
  return () => {
    swListeners.delete(listener)
  }
}

function setWaitingWorker(worker) {
  waitingWorker = worker || null
  if (!waitingWorker) {
    applyingUpdate = false
  }
  notifySwListeners()
}

export function dismissSwUpdate() {
  if (waitingWorker?.scriptURL) {
    dismissedScriptUrl = waitingWorker.scriptURL
  }
  notifySwListeners()
}

export function applySwUpdate() {
  const { hasActiveCall, isSending } = readUpdateSafetyState()
  if (hasActiveCall || isSending) {
    return { applied: false, reason: hasActiveCall ? 'active_call' : 'sending' }
  }
  if (!waitingWorker) {
    return { applied: false, reason: 'no_waiting_worker' }
  }

  applyingUpdate = true
  userRequestedUpdate = true
  notifySwListeners()
  try {
    waitingWorker.postMessage({ type: 'SKIP_WAITING' })
    return { applied: true, reason: null }
  } catch {
    applyingUpdate = false
    userRequestedUpdate = false
    notifySwListeners()
    return { applied: false, reason: 'post_message_failed' }
  }
}

export function bindServiceWorkerLifecycle({ navigatorObj, windowObj } = {}) {
  const nav = navigatorObj || (typeof navigator !== 'undefined' ? navigator : null)
  const win = windowObj || (typeof window !== 'undefined' ? window : null)
  if (!nav?.serviceWorker || !win || boundServiceWorker) return () => {}

  boundServiceWorker = true
  const hadController = Boolean(nav.serviceWorker.controller)
  let reloading = false

  const onControllerChange = () => {
    if (reloading) return
    const { hasActiveCall, isSending } = readUpdateSafetyState()
    if (!canTriggerSwReload({ hadController, userRequestedUpdate, hasActiveCall, isSending })) {
      return
    }
    reloading = true
    win.location.reload()
  }

  nav.serviceWorker.addEventListener('controllerchange', onControllerChange)

  let activeReg = null
  const watchInstallingWorker = (worker) => {
    if (!worker) return
    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && nav.serviceWorker.controller) {
        setWaitingWorker(activeReg?.waiting || worker)
      }
    })
  }

  const onLoad = () => {
    nav.serviceWorker
      .register('/sw.js')
      .then((reg) => {
        activeReg = reg
        if (reg.waiting && nav.serviceWorker.controller) {
          setWaitingWorker(reg.waiting)
        }
        reg.addEventListener('updatefound', () => {
          watchInstallingWorker(reg.installing)
        })
        reg.update().catch(() => {})
      })
      .catch((err) => {
        console.warn('JDLX Chat SW registration error:', err)
      })
  }

  const onVisibilityChange = () => {
    if (win.document?.visibilityState === 'visible' && activeReg) {
      activeReg.update().catch(() => {})
    }
  }

  win.addEventListener('load', onLoad)
  win.document?.addEventListener?.('visibilitychange', onVisibilityChange)

  return () => {
    boundServiceWorker = false
    nav.serviceWorker.removeEventListener('controllerchange', onControllerChange)
    win.removeEventListener('load', onLoad)
    win.document?.removeEventListener?.('visibilitychange', onVisibilityChange)
  }
}
