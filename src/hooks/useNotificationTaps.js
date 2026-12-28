import { useCallback, useEffect, useMemo, useState } from 'react'
import { useChatStore } from '../store/useChatStore'
import { consumePendingDeepLink, onDeepLink } from '../utils/deepLink'
import { consumePendingChatPushNav } from '../utils/nativePush'
import { parseNotificationTap, resolveNotificationTap, subscribeNotificationTap } from '../utils/notificationNavigation'

function initialTap() {
  if (typeof window === 'undefined') return null
  const target = parseNotificationTap(window.location.href, window.location.origin, 'launch')
  return target ? { target, launch: true, owner: useChatStore.getState().chatUser?.id } : null
}

// Stay mounted above the lazy workspace. A tap during session restoration or
// on a secondary page waits for the authenticated workspace to accept it.
export function useNotificationTaps(userId, restoring) {
  const [pending, setPending] = useState(initialTap)
  const queue = useCallback((target, owner = useChatStore.getState().chatUser?.id) => {
    if (target) setPending({ target, owner })
  }, [])
  const consume = useCallback(ticket => {
    setPending(current => current === ticket ? null : current)
  }, [])

  useEffect(() => {
    const accept = (url, source) => queue(parseNotificationTap(url, window.location.origin, source))
    const fromWorker = event => {
      if (event.data?.type === 'JDLX_CHAT_FOREGROUND_PUSH') {
        window.dispatchEvent(new CustomEvent('jdlx:foreground-push', { cancelable: true, detail: event.data.detail }))
      }
      if (event.data?.type === 'JDLX_CHAT_OPEN_REQUESTS') queue({ open: 'requests' })
      if (event.data?.type === 'JDLX_CHAT_OPEN_URL') accept(event.data.url)
    }
    const fromPush = event => accept(consumePendingChatPushNav() || event?.detail?.url)
    const fromNative = () => accept(consumePendingDeepLink(), 'native')
    const unsubscribe = onDeepLink(fromNative)
    navigator.serviceWorker?.addEventListener('message', fromWorker)
    window.addEventListener('jdlx:chat-push-nav', fromPush)
    fromPush()
    fromNative()
    return () => {
      unsubscribe()
      navigator.serviceWorker?.removeEventListener('message', fromWorker)
      window.removeEventListener('jdlx:chat-push-nav', fromPush)
    }
  }, [queue])

  const wrongAccount = pending?.owner != null && String(pending.owner) !== String(userId)
  useEffect(() => {
    if (!pending) return
    if (wrongAccount || (!restoring && !userId)) {
      consume(pending)
      return
    }
    if (!userId) return
    if (pending.owner == null) {
      setPending(current => current === pending ? { ...pending, owner: userId } : current)
      return
    }
    // Preferences may change in another tab while this tap waits behind App Lock.
    return subscribeNotificationTap(userId, () => {
      setPending(current => current === pending ? { ...pending } : current)
    })
  }, [pending, wrongAccount, restoring, userId, consume])

  const tap = useMemo(() => {
    if (!pending || !userId || wrongAccount) return null
    const target = resolveNotificationTap(pending.target, userId)
    return { ...target, launch: pending.launch, consume: () => consume(pending) }
  }, [pending, userId, wrongAccount, consume])
  return { tap, queue }
}
