import { Capacitor, registerPlugin } from '@capacitor/core'
import { isCapacitorNative } from '../config'
import {
  SHARE_TARGET_MAX_TOTAL_BYTES,
  buildSharedText,
  filterShareConversations,
  summarizeSharedPayload,
} from './shareTargetHelpers'

export {
  SHARE_TARGET_MAX_TOTAL_BYTES,
  buildSharedText,
  filterShareConversations,
  summarizeSharedPayload,
}

const SHARE_TARGET_CACHE = 'jdlx-share-target-temp'
const SHARE_TARGET_META_KEY = '/__share_target__/meta'
const NativeShareIntent = registerPlugin('ShareIntent')
const MAX_TRACKED_SHARE_IDS = 20

let nativeConsumeChain = Promise.resolve()
let shareClearGeneration = 0
const consumedShareIds = new Set()

function rememberConsumedShareId(id) {
  if (!id) return
  consumedShareIds.add(id)
  while (consumedShareIds.size > MAX_TRACKED_SHARE_IDS) {
    const oldest = consumedShareIds.values().next().value
    if (oldest === undefined) break
    consumedShareIds.delete(oldest)
  }
}

function hasNativeSharePlugin() {
  return (
    isCapacitorNative() &&
    typeof Capacitor?.isPluginAvailable === 'function' &&
    Capacitor.isPluginAvailable('ShareIntent')
  )
}

export function deleteNativeStagedPaths(paths) {
  if (!hasNativeSharePlugin() || !Array.isArray(paths) || paths.length === 0) return
  NativeShareIntent.deleteStagedFiles({ paths }).catch(() => {})
}

/**
 * Clear any staged incoming share payload from both PWA cache and native
 * Android cache (called on logout and account switch so Account B never sees
 * Account A's pending share). Serialized onto `nativeConsumeChain` with a
 * generation bump so an in-flight consume aborts cleanly without racing.
 */
export async function clearPendingDeviceShare() {
  shareClearGeneration += 1
  const run = nativeConsumeChain.then(async () => {
    const tasks = []
    if (typeof caches !== 'undefined') {
      tasks.push(caches.delete(SHARE_TARGET_CACHE).catch(() => {}))
    }
    if (hasNativeSharePlugin()) {
      tasks.push(
        NativeShareIntent.clearPendingShare({ deleteFiles: true }).catch(() => {}),
      )
    }
    await Promise.all(tasks)
  })
  nativeConsumeChain = run.catch(() => {})
  return run
}

async function waitForNativePendingShare() {
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const res = await NativeShareIntent.getPendingShare()
    if (res?.share) return res.share
    if (!res?.copying) return null
    await new Promise((r) => setTimeout(r, 120))
  }
  return null
}

async function consumeNativeShareOnce() {
  if (!hasNativeSharePlugin()) return null
  const startGen = shareClearGeneration
  let raw = null
  try {
    raw = await waitForNativePendingShare()
  } catch {
    return null
  }
  if (startGen !== shareClearGeneration) return null
  if (!raw?.id || consumedShareIds.has(raw.id)) return null

  rememberConsumedShareId(raw.id)
  const files = []
  const rawFiles = Array.isArray(raw.files) ? raw.files : []
  let totalBytes = 0
  let skippedBatchLimit = Number(raw.skippedBatchLimit || 0)

  for (const item of rawFiles) {
    if (startGen !== shareClearGeneration) return null
    if (!item?.path) continue
    const declaredSize = Number(item.size || 0)
    if (declaredSize > 0 && totalBytes + declaredSize > SHARE_TARGET_MAX_TOTAL_BYTES) {
      skippedBatchLimit += 1
      NativeShareIntent.deleteStagedFiles({ paths: [item.path] }).catch(() => {})
      continue
    }
    try {
      const fileUrl = Capacitor.convertFileSrc(item.path)
      const resp = await fetch(fileUrl)
      if (!resp.ok) continue
      const blob = await resp.blob()
      if (startGen !== shareClearGeneration) return null
      if (totalBytes + blob.size > SHARE_TARGET_MAX_TOTAL_BYTES) {
        skippedBatchLimit += 1
        continue
      }
      totalBytes += blob.size
      const mimeType = item.mimeType || blob.type || 'application/octet-stream'
      files.push(new File([blob], item.name || `shared_${Date.now()}`, { type: mimeType }))
    } catch {
      /* skip unreadable staged entry */
    } finally {
      // Remove each disk copy immediately once materialized/skipped so disk and
      // WebView heap do not simultaneously hold an entire batch.
      NativeShareIntent.deleteStagedFiles({ paths: [item.path] }).catch(() => {})
    }
  }

  // Wait for native pending slot clear before releasing the consume queue so a
  // replayed retained `shareReceived` listener immediately observes null.
  try {
    await NativeShareIntent.clearPendingShare({ id: raw.id, deleteFiles: false })
  } catch { /* ignore */ }
  if (startGen !== shareClearGeneration) return null

  const skippedOversized = Number(raw.skippedOversized || 0)
  const skippedCount = Number(raw.skippedCount || 0)
  const skippedUnsupported = Number(raw.skippedUnsupported || 0)
  const text = buildSharedText({ title: raw.title, text: raw.text, url: raw.url })
  const hasSkipped = skippedOversized > 0 || skippedBatchLimit > 0 || skippedCount > 0 || skippedUnsupported > 0
  if (!files.length && !text && !hasSkipped) return null
  return {
    id: raw.id,
    source: 'native',
    text,
    files,
    skippedOversized,
    skippedBatchLimit,
    skippedCount,
    skippedUnsupported,
  }
}

function consumeNativeShare() {
  const run = nativeConsumeChain.then(() => consumeNativeShareOnce(), () => consumeNativeShareOnce())
  nativeConsumeChain = run.catch(() => {})
  return run
}

async function consumePwaShareTarget() {
  if (typeof caches === 'undefined' || typeof window === 'undefined') return null
  const params = new URLSearchParams(window.location.search || '')
  if (params.get('share') !== 'pending') return null

  let cache = null
  try {
    cache = await caches.open(SHARE_TARGET_CACHE)
    const metaResp = await cache.match(SHARE_TARGET_META_KEY)
    if (!metaResp) return null
    const meta = await metaResp.json()
    const files = []
    let totalBytes = 0
    let skippedBatchLimit = Number(meta?.skippedBatchLimit || 0)
    for (const item of Array.isArray(meta?.files) ? meta.files : []) {
      const declaredSize = Number(item?.size || 0)
      if (declaredSize > 0 && totalBytes + declaredSize > SHARE_TARGET_MAX_TOTAL_BYTES) {
        skippedBatchLimit += 1
        cache.delete(item.key).catch(() => {})
        continue
      }
      try {
        const resp = await cache.match(item.key)
        if (!resp) continue
        const blob = await resp.blob()
        if (totalBytes + blob.size > SHARE_TARGET_MAX_TOTAL_BYTES) {
          skippedBatchLimit += 1
          continue
        }
        totalBytes += blob.size
        const mimeType = item.mimeType || blob.type || 'application/octet-stream'
        files.push(new File([blob], item.name || `shared_${Date.now()}`, { type: mimeType }))
      } catch {
        /* skip unreadable entry */
      } finally {
        cache.delete(item.key).catch(() => {})
      }
    }
    const skippedOversized = Number(meta?.skippedOversized || 0)
    const skippedCount = Number(meta?.skippedCount || 0)
    const skippedUnsupported = Number(meta?.skippedUnsupported || 0)
    const text = buildSharedText({ title: meta?.title, text: meta?.text, url: meta?.url })
    const hasSkipped = skippedOversized > 0 || skippedBatchLimit > 0 || skippedCount > 0 || skippedUnsupported > 0
    if (!files.length && !text && !hasSkipped) return null
    return {
      id: meta?.id || `pwa-${Date.now()}`,
      source: 'pwa',
      text,
      files,
      skippedOversized,
      skippedBatchLimit,
      skippedCount,
      skippedUnsupported,
    }
  } catch {
    return null
  } finally {
    // Always wipe ephemeral share cache and strip ?share=pending so reloads never replay.
    if (cache) {
      cache.keys()
        .then((keys) => Promise.all(keys.map((req) => cache.delete(req).catch(() => {}))))
        .catch(() => {})
    }
    try {
      const url = new URL(window.location.href)
      if (url.searchParams.has('share')) {
        url.searchParams.delete('share')
        window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash)
      }
    } catch { /* ignore history errors */ }
  }
}

/**
 * Consume any pending external share payload from Android native Share Sheet
 * or Chrome/Edge PWA Web Share Target.
 */
export async function consumeIncomingShare() {
  const nativeShare = await consumeNativeShare()
  if (nativeShare) return nativeShare
  return consumePwaShareTarget()
}

/**
 * Subscribe to warm-start Android Share Sheet events when app is already open.
 * Returns an unsubscribe cleanup function.
 */
export function subscribeIncomingShare(onShare) {
  if (!hasNativeSharePlugin() || typeof onShare !== 'function') return () => {}
  let active = true
  const subPromise = NativeShareIntent.addListener('shareReceived', () => {
    if (!active) return
    onShare()
  })
  return () => {
    active = false
    Promise.resolve(subPromise).then((handle) => handle?.remove?.()).catch(() => {})
  }
}
