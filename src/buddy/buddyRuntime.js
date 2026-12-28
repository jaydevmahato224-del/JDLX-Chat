import { isOwnChatMessage } from '../utils/messageSender.js'
import { detectSweetKeywordKind } from './buddyEngine.js'

// Rows are ordered from top to bottom. Locate the visible slice even when
// the user has scrolled far back, without measuring the entire history.
export function collectVisibleBubbles(container, containerRect) {
  if (!container || !containerRect) return []
  const nodes = container.querySelectorAll('[data-message-bubble="true"]')
  let start = 0
  let end = nodes.length
  while (start < end) {
    const middle = Math.floor((start + end) / 2)
    if (nodes[middle].getBoundingClientRect().bottom <= containerRect.top) start = middle + 1
    else end = middle
  }
  const midX = containerRect.left + containerRect.width / 2
  const visible = []
  for (let i = start; i < nodes.length; i++) {
    const rect = nodes[i].getBoundingClientRect()
    if (rect.top >= containerRect.bottom) break
    const id = nodes[i].dataset.messageId
    if (!id || rect.width <= 0 || rect.height <= 0 || rect.bottom <= containerRect.top) continue
    visible.push({ id, rect, side: rect.left + rect.width / 2 >= midX ? 'right' : 'left' })
  }
  return visible
}

// Keep message contents out of the companion. Only check authorship on the
// last message and on rows that could still be sending.
export function buddyMessageMeta(messages, userId, username) {
  const last = Array.isArray(messages) && messages.at(-1)
  if (!last) return { lastMessageMeta: null, sendStatusMeta: null }
  const isMine = isOwnChatMessage(last, userId, username)
  const lastOutFailed = Boolean(isMine && (last._failed || last._uploadFailed))
  const readable = !last.deleted && !last._locked && last.message_type !== 'deleted'
  let pendingId = null
  let pendingCount = 0
  let isUploading = false
  for (let i = messages.length - 1; i >= 0; i--) {
    const row = messages[i]
    if (!row || row._failed || row._uploadFailed) continue
    if (!row._pending && !row._uploading && !(typeof row.id === 'number' && row.id < 0)) continue
    if (!isOwnChatMessage(row, userId, username)) continue
    pendingCount++
    if (pendingId == null) {
      pendingId = row.id
      isUploading = Boolean(row._uploading)
    }
  }
  return {
    lastMessageMeta: {
      id: last.id ?? null, isMine, count: messages.length,
      sweetKind: readable ? detectSweetKeywordKind(last.message) : null,
    },
    sendStatusMeta: { pendingId, isUploading, pendingCount, lastOutFailed, failedId: lastOutFailed ? last.id ?? null : null },
  }
}

// The WebView can stay visible while the Android activity is inactive.
// A late plugin registration must also be cleaned up after navigation.
export function watchBuddyVisibility(doc, notify, loadApp) {
  let disposed = false
  let active = true
  let handle
  const sync = () => {
    if (!disposed) notify(active && doc.visibilityState !== 'hidden')
  }
  doc.addEventListener('visibilitychange', sync)
  sync()
  if (loadApp) {
    loadApp().then(async ({ App }) => {
      if (disposed) return
      let received = false
      const update = ({ isActive }) => {
        received = true
        active = isActive
        sync()
      }
      handle = await App.addListener('appStateChange', update)
      if (disposed) return handle.remove()
      const state = await App.getState()
      if (!received && !disposed) update(state)
    }).catch(() => { /* document visibility still works without the plugin */ })
  }
  return () => {
    disposed = true
    doc.removeEventListener('visibilitychange', sync)
    handle?.remove().catch(() => {})
  }
}

// A keyboard transition can trigger several resize/scroll notifications
// before the same frame. Read geometry only after the last notification.
export function oncePerFrame(callback) {
  let frame = null
  const schedule = () => {
    if (frame != null) return
    frame = requestAnimationFrame(() => {
      frame = null
      callback()
    })
  }
  schedule.cancel = () => {
    if (frame != null) cancelAnimationFrame(frame)
    frame = null
  }
  return schedule
}
