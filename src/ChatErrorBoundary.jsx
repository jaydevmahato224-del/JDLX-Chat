import React from 'react'
import { apiFetch, clearMemoryChatToken, scrubLegacyAuthStorage, setChatSessionHint } from './utils/apiFetch'
import { captureSafeException } from './utils/sentry'
import { useChatStore } from './store/useChatStore'

function getSafeErrorCode(error) {
  const raw = String(error?.name || error?.message || '').toLowerCase()
  if (/chunk|dynamically imported module|preload/i.test(raw)) return 'ERR-ASSET-SYNC'
  if (/failed to fetch|networkerror|load failed/i.test(raw)) return 'ERR-NET'
  if (/quotaexceeded|indexeddb|storage/i.test(raw)) return 'ERR-STORAGE'
  return 'ERR-UI'
}

async function clearStaleShellCaches() {
  try {
    sessionStorage.removeItem('jdlx_chunk_reloaded')
  } catch {}

  const tasks = []
  try {
    if ('caches' in window) {
      tasks.push(
        caches
          .keys()
          .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
          .catch(() => {})
      )
    }
  } catch {}

  try {
    if (typeof navigator !== 'undefined' && navigator.serviceWorker?.getRegistrations) {
      tasks.push(
        navigator.serviceWorker
          .getRegistrations()
          .then((regs) =>
            Promise.all(
              regs.map((reg) =>
                reg.update().catch(() => {}).finally(() => reg.unregister().catch(() => {}))
              )
            )
          )
          .catch(() => {})
      )
    }
  } catch {}

  if (!tasks.length) return
  await Promise.race([
    Promise.all(tasks),
    new Promise((resolve) => setTimeout(resolve, 600)),
  ])
}

export class ChatErrorBoundary extends React.Component {
  constructor(props) {
    super(props)
    this.state = {
      hasError: false,
      error: null,
      safeCode: 'ERR-UI',
      isRecovering: false,
      confirmReset: false,
    }
  }

  static getDerivedStateFromError(error) {
    return {
      hasError: true,
      error,
      safeCode: getSafeErrorCode(error),
    }
  }

  componentDidCatch(error, errorInfo) {
    // Reporting must never interfere with the recovery UI below.
    captureSafeException(error, {
      source: 'react-error-boundary',
      safe_code: getSafeErrorCode(error),
      component_stack: typeof errorInfo?.componentStack === 'string'
        ? errorInfo.componentStack.slice(0, 2000)
        : '',
    })
    if (import.meta.env.DEV) {
      console.error('JDLX Chat Uncaught Render Error:', error, errorInfo)
    } else {
      console.error('JDLX Chat safe recovery triggered:', getSafeErrorCode(error))
    }
  }

  handleReload = async () => {
    if (this.state.isRecovering) return
    this.setState({ isRecovering: true })
    await clearStaleShellCaches()
    window.location.reload()
  }

  handleReset = async () => {
    if (this.state.isRecovering) return
    this.setState({ isRecovering: true })
    await clearStaleShellCaches()
    try {
      apiFetch('/chat/auth/logout', { method: 'POST', body: JSON.stringify({}) }).catch(() => {})
      clearMemoryChatToken()
      setChatSessionHint(false)
      scrubLegacyAuthStorage()
      sessionStorage.clear()
    } catch {}
    window.location.href = '/login'
  }

  render() {
    if (this.state.hasError) {
      const devMessage = import.meta.env.DEV
        ? (this.state.error?.message || String(this.state.error || ''))
        : ''
      const brandLogo = useChatStore.getState().officialChatLogo || '/logo192.png'

      return (
        <div
          role="alert"
          className="fixed inset-0 z-[99999] flex flex-col items-center justify-center bg-[#090a0c] p-6 font-sans text-white select-none"
        >
          <div className="mb-5 flex h-14 w-14 items-center justify-center overflow-hidden rounded-2xl border border-white/10 bg-[#14171b] shadow-2xl">
            <img src={brandLogo} alt="JDLX Chat" className="h-full w-full object-contain" />
          </div>
          <h2 className="mb-1 text-lg font-semibold tracking-tight text-zinc-100">
            Something went wrong
          </h2>
          <p className="mb-5 max-w-sm text-center text-[13px] leading-relaxed text-zinc-400">
            JDLX Chat hit an unexpected display issue. Reload to resume your encrypted session — your chats are safe.
          </p>

          <div className="mb-6 max-w-sm break-all rounded-xl border border-white/10 bg-[#14171b] px-3 py-2 text-center font-mono text-[11px] leading-relaxed text-zinc-500">
            {devMessage || `Reference: ${this.state.safeCode}`}
          </div>

          <div className="flex w-full max-w-sm flex-col gap-2.5 sm:flex-row">
            <button
              type="button"
              onClick={this.handleReload}
              disabled={this.state.isRecovering}
              className="ui-btn ui-btn-primary flex-1 disabled:opacity-60"
            >
              {this.state.isRecovering ? 'Reloading…' : 'Reload Chat'}
            </button>
            {!this.state.confirmReset ? (
              <button
                type="button"
                onClick={() => this.setState({ confirmReset: true })}
                disabled={this.state.isRecovering}
                className="ui-btn ui-btn-secondary flex-1 border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10 disabled:opacity-60"
              >
                Sign Out
              </button>
            ) : (
              <div className="flex flex-1 gap-2">
                <button
                  type="button"
                  onClick={() => this.setState({ confirmReset: false })}
                  disabled={this.state.isRecovering}
                  className="ui-btn ui-btn-secondary flex-1 border-white/15 bg-white/5 text-zinc-300 hover:bg-white/10 disabled:opacity-60 text-xs"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={this.handleReset}
                  disabled={this.state.isRecovering}
                  className="ui-btn flex-1 bg-rose-500 text-white hover:bg-rose-600 disabled:opacity-60 text-xs"
                >
                  Confirm
                </button>
              </div>
            )}
          </div>
        </div>
      )
    }

    return this.props.children
  }
}

export default ChatErrorBoundary
