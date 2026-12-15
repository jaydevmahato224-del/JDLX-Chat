import { create } from 'zustand'
import toast from 'react-hot-toast'
import { useChatStore } from './useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { compressImageForChat } from '../utils/imageCompression'
import { normalizeUploadFilename } from '../utils/uploadHelpers'
import { STATUS_VIDEO_TARGET_BYTES } from '../utils/statusVideo'
import { triggerHaptic } from '../utils/haptics'
import { sameId } from '../utils/ids'

// Keep files in memory only. Frequent progress updates should render just
// the rings, never every subscriber to the main chat store.
const idle = { phase: 'idle', progress: 0, error: '' }
export const useStatusUpload = create(() => idle)
let job = null

function reset() {
  job?.controller.abort()
  job?.unsubscribe()
  job = null
  useStatusUpload.setState(idle)
}

export function dismissStatusUpload() {
  if (useStatusUpload.getState().phase === 'failed') reset()
}

export function getFailedStatusDraft() {
  return useStatusUpload.getState().phase === 'failed' ? job?.draft : null
}

function prepareVideo({ file, clip, crop }, signal, onProgress) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../utils/statusVideoWorker.js', import.meta.url), { type: 'module' })
    const stop = () => {
      clearTimeout(timer)
      signal.removeEventListener('abort', fail)
      worker.terminate()
    }
    const fail = () => {
      stop()
      reject(new Error('Could not prepare video with its audio. Try a shorter clip or a different file.'))
    }
    const timer = setTimeout(fail, 10 * 60 * 1000)
    signal.addEventListener('abort', fail, { once: true })
    worker.onerror = worker.onmessageerror = fail
    worker.onmessage = ({ data }) => {
      if (data.failed) return fail()
      if (!data.result) return onProgress(data.progress / 100)
      stop()
      resolve(data.result)
    }
    try { worker.postMessage({ file, clip, crop }) } catch { fail() }
  })
}

async function publish({ draft, controller }) {
  const { file, payload, crop, clip } = draft
  const kind = payload.status_type
  const { signal } = controller
  function report(phase, value) {
    if (signal.aborted) return
    const prev = useStatusUpload.getState()
    const progress = Math.max(prev.progress, Math.round(value))
    if (progress !== prev.progress || phase !== prev.phase) useStatusUpload.setState({ phase, progress })
  }

  let mediaUrl = null
  if (file) {
    let uploadFile = file
    let prepared = 0
    if (kind === 'image') {
      try { uploadFile = await compressImageForChat(file) } catch { /* use original */ }
      prepared = 10
    } else if (clip || crop?.ratio || file.size > STATUS_VIDEO_TARGET_BYTES) {
      prepared = 60
      uploadFile = await prepareVideo(draft, signal, (ratio) => report('preparing', ratio * prepared))
    }
    if (signal.aborted) return
    const formData = new FormData()
    formData.append('file', uploadFile, normalizeUploadFilename(uploadFile, kind))
    formData.append('kind', kind)
    formData.append('scope', 'status')
    report('uploading', prepared)
    const res = await apiFetch('/chat/upload', {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + useChatStore.getState().chatToken },
      body: formData,
      signal,
      timeoutMs: kind === 'video' ? 120000 : 45000,
      onUploadProgress: (ratio) => report('uploading', prepared + ratio * (95 - prepared)),
    })
    const json = await res.json().catch(() => null)
    if (!res.ok || !json?.success || !json.data?.url) {
      throw new Error(json?.message || 'Could not upload this status.')
    }
    mediaUrl = json.data.url
  }
  if (signal.aborted) return
  report('posting', file ? 98 : 0)
  const result = await useChatStore.getState().createStatus({ ...payload, media_url: mediaUrl }, signal)
  if (signal.aborted) return
  if (!result.success) throw new Error(result.error || 'Could not post status.')
  report('done', 100)
  job.draft = null
  triggerHaptic('medium')
  toast.success('Status posted for 24 hours')
  setTimeout(() => { if (!signal.aborted) reset() }, 1200)
}

export function startStatusUpload(draft) {
  const { chatUser, chatToken } = useChatStore.getState()
  if (!chatUser?.id || !chatToken) {
    toast.error('Sign in to post your status.')
    return false
  }
  if (job && !['failed', 'done'].includes(useStatusUpload.getState().phase)) {
    toast('Your status is still uploading.')
    return false
  }
  if (job) reset()
  const controller = new AbortController()
  const unsubscribe = useChatStore.subscribe((state) => {
    if (!sameId(state.chatUser?.id, chatUser.id) || !state.chatToken) reset()
  })
  job = { draft, controller, unsubscribe }
  useStatusUpload.setState({ phase: 'preparing', progress: 0, error: '' })
  publish(job).catch((err) => {
    if (controller.signal.aborted) return
    const error = err?.message || 'Status upload failed.'
    useStatusUpload.setState({ phase: 'failed', error })
    toast.error(error + ' Tap Your status to review and retry.')
  })
  return true
}
