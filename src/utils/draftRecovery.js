// A pending send owns the empty draft in its room until the next edit,
// send, room clear or account change. A late result can only claim it once.
export function createDraftRecovery() {
  const pending = new Map()
  return {
    begin(roomId) {
      const key = String(roomId)
      const attempt = Symbol()
      pending.set(key, attempt)
      return function finish() {
        if (pending.get(key) !== attempt) return false
        pending.delete(key)
        return true
      }
    },
    cancel(roomId) { pending.delete(String(roomId)) },
    clear() { pending.clear() },
  }
}
