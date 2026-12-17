import { isTeamSystemIdentity } from './cacheSanitizers.js'

// One instance per signed-in social poll loop. A local edit or another fetch
// replacing any list invalidates the token, even during a long poll.
export function createRosterSync() {
  let last = null
  function requestToken(state) {
    return last && last.friends === state.friends &&
      last.incomingRequests === state.incomingRequests &&
      last.outgoingRequests === state.outgoingRequests &&
      last.pendingRequestsCount === state.pendingRequestsCount
      ? last.token : 'initial'
  }

  function apply(data, state, requested) {
    const revision = data.revision || state.socialRealtimeRevision
    if (data.roster_unchanged === true) {
      if (!last || data.roster !== requested || requestToken(state) !== requested) last = null
      return revision === state.socialRealtimeRevision ? null : { socialRealtimeRevision: revision }
    }
    // Older servers always return all three lists without a token. A partial
    // response must never be interpreted as removal of friends or requests.
    if (![data.friends, data.incoming_requests, data.outgoing_requests].every(Array.isArray)) {
      last = null
      return null
    }
    const visible = (entry) => !isTeamSystemIdentity(entry)
    const incomingRequests = data.incoming_requests.filter(visible)
    const lists = {
      friends: data.friends.filter(visible),
      incomingRequests,
      outgoingRequests: data.outgoing_requests.filter(visible),
      pendingRequestsCount: incomingRequests.length,
    }
    last = typeof data.roster === 'string' && /^[a-f0-9]{24}$/.test(data.roster)
      ? { ...lists, token: data.roster } : null
    return { ...lists, socialRealtimeRevision: revision }
  }
  return { requestToken, apply }
}

// Re-read hints after network changes. WebViews without the Network
// Information API can still adapt after a request times out.
let slowUntil = 0
export function noteChatTimeout() {
  slowUntil = Date.now() + 60000
}

export function chatTimeoutMs(kind, connection = globalThis.navigator?.connection) {
  const slow = Date.now() < slowUntil || connection?.saveData ||
    ['slow-2g', '2g'].includes(connection?.effectiveType) || connection?.rtt >= 600 ||
    (connection?.downlink > 0 && connection.downlink < 0.7)
  if (kind === 'poll') return slow ? 18000 : 8000
  return slow ? 40000 : 20000
}

// Don't spend the existing single retry immediately while the radio is
// offline. Bound the wait even if the WebView never fires an online event.
export function waitForChatReconnect(maxMs = 8000) {
  const target = globalThis.window
  if (globalThis.navigator?.onLine !== false || !target?.addEventListener) return Promise.resolve()
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer)
      target.removeEventListener('online', finish)
      resolve()
    }
    const timer = setTimeout(finish, maxMs)
    target.addEventListener('online', finish)
    if (globalThis.navigator?.onLine !== false) finish()
  })
}
