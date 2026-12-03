/**
 * Helpers for preventing rapid multi-tap acceptance on policy screens and
 * preloading the destination route chunk so transitions show immediate feedback.
 */
export function resolvePostAcceptTarget({ isChatAuthed, from } = {}) {
  if (!isChatAuthed) return '/login'
  if (typeof from === 'string' && from.startsWith('/') && !from.startsWith('//')) {
    return from
  }
  return '/chat'
}

export async function executePolicyAccept({
  isLocked,
  canAccept,
  preload,
  setLocked,
  isMounted = () => true,
  onCannotAccept,
  onAccepted,
  onError,
}) {
  if (isLocked?.()) return false
  if (!canAccept?.()) {
    onCannotAccept?.()
    return false
  }

  setLocked?.(true)
  try {
    if (typeof preload === 'function') {
      await preload()
    }
    if (!isMounted()) return false
    onAccepted?.()
    return true
  } catch (err) {
    if (isMounted()) {
      setLocked?.(false)
      onError?.(err)
    }
    return false
  }
}
