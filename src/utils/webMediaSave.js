import { isIOSDevice } from './iosPlatformHelpers.js'
import { askForAccess, isPermissionError } from './permissionRecovery.js'
import { withBlurShieldPaused } from './screenProtection.js'

// The web has no Gallery permission. Request access to just the selected
// file where possible. A share target decides what to do with a shared file.
export async function saveWebMedia({ blob, filename, mimeType, download }) {
  const nav = navigator
  const ios = isIOSDevice(nav)
  const mobile = ios || /Android/i.test(nav.userAgent) || nav.userAgentData?.mobile
  const installed = nav.standalone || window.matchMedia?.('(display-mode: standalone)')?.matches
  if (!mobile && !installed) return download()

  const video = mimeType.startsWith('video/')
  const noun = video ? 'video' : 'photo'
  const folder = video ? 'Movies' : 'Pictures'
  const picker = typeof window.showSaveFilePicker === 'function'
  let file
  if (!picker && nav.share && nav.canShare && typeof File === 'function') {
    try {
      const candidate = new File([blob], filename, { type: mimeType })
      if (nav.canShare({ files: [candidate] })) file = candidate
    } catch { /* No file sharing on this browser. */ }
  }

  if (!picker && !file) {
    if (!mobile) return download()
    const decision = await askForAccess('gallery', {
      title: `Download ${noun}`,
      detail: `This browser can only download the ${noun}. You can move it from Downloads to ${folder} in your Files app.`,
      primary: 'Download',
    })
    return decision === 'allow' ? download() : { ok: false, cancelled: true }
  }

  const guidance = picker
    ? `Select ${folder} on your device and tap Save.`
    : ios
      ? `Choose “Save ${video ? 'Video' : 'Image'}” in the share sheet to add it to Photos.`
      : `Choose a Photos or Files app in the share sheet to save this ${noun} on your device.`

  // Fetching or decrypting a file can outlast the original user gesture.
  // A new tap lets the picker/share sheet open with the prepared bytes.
  let prompt = (!picker || nav.userActivation?.isActive === false)
    ? { title: `Save ${noun}`, detail: guidance, primary: picker ? 'Choose folder' : 'Open share sheet' }
    : null
  for (;;) {
    if (prompt) {
      const decision = await askForAccess('gallery', { ...prompt, download: true })
      if (decision === 'download') return download()
      if (decision !== 'allow') return { ok: false, cancelled: true }
    }
    try {
      if (!picker) {
        await withBlurShieldPaused(() => nav.share({ files: [file] }))
        return { ok: true, method: 'web_share', filename }
      }
      const handle = await withBlurShieldPaused(() => window.showSaveFilePicker({
        suggestedName: filename,
        startIn: video ? 'videos' : 'pictures',
      }))
      const writer = await handle.createWritable()
      try {
        await writer.write(blob)
        await writer.close()
      } catch (err) {
        try { await writer.abort() } catch {}
        throw err
      }
      return { ok: true, method: 'web_picker', filename: handle.name || filename }
    } catch (err) {
      if (err?.name === 'AbortError') return { ok: false, cancelled: true }
      const denied = isPermissionError(err)
      prompt = {
        denied: true,
        title: denied ? 'Save access blocked' : `Could not save ${noun}`,
        detail: denied
          ? `Tap Allow to retry. If blocked, check your browser or device settings. ${guidance}`
          : `Check available storage or try a different destination. ${guidance}`,
        primary: denied ? 'Allow' : 'Try again',
      }
    }
  }
}
