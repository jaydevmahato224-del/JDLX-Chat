import { Capacitor, registerPlugin } from '@capacitor/core'
import { isCapacitorNative, mediaProxyUrl, resolveMediaUrl } from '../config'
import { waitForStartupPermissions } from './appPermissions'
import { askForAccess, isPermissionError } from './permissionRecovery'
import { withBlurShieldPaused } from './screenProtection'
import { saveWebMedia } from './webMediaSave'
import {
  buildDownloadFetchCandidates,
  buildForcedDownloadUrl,
  dataUrlToBlob,
  downloadMediaType,
  inferDownloadFilename,
  isBackendMediaPathUrl,
  isValidDownloadedBlob,
  readDownloadDestination,
  sanitizeDownloadFilename,
  writeDownloadDestination,
} from './fileDownloadHelpers'

const NativeFileDownload = registerPlugin('FileDownload')

/**
 * Where downloaded images/videos land on Android:
 * - 'gallery' (default): public Pictures/JDLX Chat (or Movies) via MediaStore
 *   — visible in the system Gallery/Photos app. No runtime permission needed
 *   on Android 10+; WRITE_EXTERNAL_STORAGE is requested only below that.
 * - 'app': app-private files (JDLX Chat folder inside the app's own files
 *   area) — invisible to Gallery apps.
 * Non-media files (documents etc.) keep the legacy Downloads behaviour in
 * both modes. The choice lives in fileDownloadHelpers (single source) and
 * is mirrored to the native plugin so the WebView download-listener path
 * honours it too.
 */
export function getDownloadDestination() {
  return readDownloadDestination()
}

export function setDownloadDestination(destination) {
  const dest = writeDownloadDestination(destination)
  if (hasNativeFileDownloadPlugin()) {
    NativeFileDownload.setDownloadDestination({ destination: dest }).catch(() => {})
  }
  return dest
}

function hasNativeFileDownloadPlugin() {
  return (
    isCapacitorNative() &&
    typeof Capacitor?.isPluginAvailable === 'function' &&
    Capacitor.isPluginAvailable('FileDownload')
  )
}

// Both remote downloads and in-memory files (including decrypted photos)
// must stop here on denial, before any share, Downloads or browser fallback.
async function saveNativeFile(destination, mediaType, save) {
  let needsAccess = destination === 'gallery' && Boolean(mediaType)
  for (;;) {
    if (needsAccess) {
      await waitForStartupPermissions()
      let permission
      try {
        permission = await withBlurShieldPaused(() => NativeFileDownload.requestGalleryPermission())
      } catch (err) {
        if (!isPermissionError(err) && err?.code !== 'GALLERY_PERMISSION_DENIED') {
          return { permissionError: true, error: 'Could not check gallery access. Please try again.' }
        }
      }
      if (!permission?.granted) {
        if (!await retryGalleryAccess()) return { cancelled: true }
        continue
      }
    }
    try {
      return await save()
    } catch (err) {
      // Android may recognize more media extensions, or access may have
      // changed between the JS check and the actual write.
      if (err?.code !== 'GALLERY_PERMISSION_DENIED' && !(needsAccess && isPermissionError(err))) throw err
      if (needsAccess && !await retryGalleryAccess()) return { cancelled: true }
      needsAccess = true
    }
  }
}

async function retryGalleryAccess() {
  const choice = await askForAccess('gallery', {
    checkGranted: async () => (await NativeFileDownload.checkGalleryPermission()).granted === true,
  })
  return choice === 'allow'
}

function triggerAnchorDownload(href, filename, { newTab = false } = {}) {
  if (typeof document === 'undefined' || !href) return false
  const a = document.createElement('a')
  a.href = href
  if (filename) a.download = sanitizeDownloadFilename(filename)
  if (newTab) {
    a.target = '_blank'
    a.rel = 'noopener noreferrer'
  }
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  setTimeout(() => {
    a.remove()
  }, 150)
  return true
}

function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onloadend = () => {
      const res = String(reader.result || '')
      const commaIdx = res.indexOf(',')
      if (commaIdx < 0) {
        reject(new Error('Invalid data URL while encoding file'))
        return
      }
      resolve(res.slice(commaIdx + 1))
    }
    reader.onerror = () => reject(reader.error || new Error('Failed to read file data'))
    reader.readAsDataURL(blob)
  })
}

function findLoadedImageElement(url) {
  if (typeof document === 'undefined' || !url) return null
  const imgs = Array.from(document.images || [])
  return imgs.find((el) => (el.currentSrc === url || el.src === url) && el.complete && el.naturalWidth > 0) || null
}

async function extractRenderedImageBlob(url) {
  const img = findLoadedImageElement(url)
  if (!img || typeof document === 'undefined') return null
  try {
    const canvas = document.createElement('canvas')
    canvas.width = img.naturalWidth || img.width
    canvas.height = img.naturalHeight || img.height
    const ctx = canvas.getContext('2d')
    if (!ctx) return null
    ctx.drawImage(img, 0, 0)
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
    return blob && blob.size > 0 ? blob : null
  } catch {
    return null
  }
}

async function fetchMediaBlob(resolvedUrl) {
  const candidates = buildDownloadFetchCandidates(resolvedUrl, mediaProxyUrl(resolvedUrl))
  let lastError = null

  for (const candidate of candidates) {
    try {
      const isLocalScheme = /^(blob|data):/i.test(candidate)
      const res = await fetch(
        candidate,
        isLocalScheme ? undefined : { mode: 'cors', credentials: 'omit' }
      )
      if (!res.ok) {
        lastError = new Error(`Download failed (${res.status})`)
        continue
      }
      const contentType = res.headers?.get?.('content-type') || ''
      const blob = await res.blob()
      if (!isValidDownloadedBlob(blob, contentType)) {
        lastError = new Error('Received unexpected response instead of file')
        continue
      }
      return { blob, mimeType: blob.type || contentType || '' }
    } catch (err) {
      lastError = err
    }
  }

  throw lastError || new Error('Could not fetch media file')
}

/**
 * Save an already-constructed Blob (e.g., JSON export, locally recorded clip)
 * across Web browsers, Desktop PWAs, and Capacitor Android builds.
 */
export async function saveBlobCrossPlatform({ blob, filename, mimeType = '' }) {
  if (!blob?.size) return { ok: false, error: 'Nothing to save' }
  const finalMime = mimeType || blob.type || 'application/octet-stream'
  const finalName = inferDownloadFilename({
    customName: filename,
    mimeType: finalMime,
    fallbackPrefix: 'JDLX_Export',
  })
  const mediaType = downloadMediaType(finalMime, finalName)

  if (isCapacitorNative()) {
    if (hasNativeFileDownloadPlugin()) {
      const destination = getDownloadDestination()
      try {
        const res = await saveNativeFile(destination, mediaType, async () => NativeFileDownload.saveBase64File({
          base64: await blobToBase64(blob),
          filename: finalName,
          mimeType: mediaType || finalMime,
          destination,
        }))
        if (res?.cancelled || res?.error) return { ok: false, ...res }
        return { ok: true, method: 'native_base64', filename: finalName, savedTo: res?.savedTo, detail: res }
      } catch (err) {
        console.warn('Native base64 save failed:', err)
      }
    }

    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof File === 'function') {
      try {
        const file = new File([blob], finalName, { type: finalMime })
        if (!navigator.canShare || navigator.canShare({ files: [file] })) {
          await navigator.share({ files: [file], title: finalName })
          return { ok: true, method: 'native_share', filename: finalName }
        }
      } catch (err) {
        if (err?.name === 'AbortError') return { ok: false, cancelled: true }
      }
    }

    return { ok: false, error: 'File export requires an updated app build on Android' }
  }

  const download = () => downloadBrowserBlob(blob, finalName)
  if (mediaType) return saveWebMedia({ blob, filename: finalName, mimeType: mediaType, download })
  return download()
}

function downloadBrowserBlob(blob, finalName) {
  const blobUrl = URL.createObjectURL(blob)
  try {
    triggerAnchorDownload(blobUrl, finalName)
    setTimeout(() => {
      try { URL.revokeObjectURL(blobUrl) } catch {}
    }, 5000)
    return { ok: true, method: 'blob', filename: finalName }
  } catch (err) {
    try { URL.revokeObjectURL(blobUrl) } catch {}
    return { ok: false, error: err?.message || 'Browser blocked file download' }
  }
}

/**
 * Download media or document URL reliably across WebApp, Desktop PWA, and Android APK.
 */
export async function downloadMediaUrl({
  url,
  customName = '',
  fallbackPrefix = 'JDLX_Photo',
  fallbackUrl = '',
} = {}) {
  const resolvedUrl = resolveMediaUrl(url)
  if (!resolvedUrl || !/^(https?|blob|data):/i.test(resolvedUrl)) {
    return { ok: false, error: 'Invalid file URL' }
  }

  const initialName = inferDownloadFilename({
    url: resolvedUrl,
    customName,
    fallbackPrefix,
  })

  // 1a. Data URLs decode cleanly in-memory without invoking fetch() or CSP connect-src
  if (/^data:/i.test(resolvedUrl)) {
    const decoded = dataUrlToBlob(resolvedUrl)
    if (decoded && decoded.size > 0) {
      const exactName = inferDownloadFilename({
        url: resolvedUrl,
        customName,
        mimeType: decoded.type,
        fallbackPrefix,
      })
      return await saveBlobCrossPlatform({ blob: decoded, filename: exactName, mimeType: decoded.type })
    }
    return { ok: false, error: 'Could not decode embedded file' }
  }

  // 1b. Blob URLs live in memory; if fetch() is blocked by CSP or the blob expired,
  // recover cleanly via anchor download (desktop/web), canvas capture, or remote fallbackUrl.
  if (/^blob:/i.test(resolvedUrl)) {
    try {
      const { blob, mimeType } = await fetchMediaBlob(resolvedUrl)
      const exactName = inferDownloadFilename({
        url: resolvedUrl,
        customName,
        mimeType,
        fallbackPrefix,
      })
      return saveBlobCrossPlatform({ blob, filename: exactName, mimeType })
    } catch {
      const hasLiveImage = Boolean(findLoadedImageElement(resolvedUrl))
      if (hasLiveImage) {
        const renderedBlob = await extractRenderedImageBlob(resolvedUrl)
        if (renderedBlob) {
          const exactName = inferDownloadFilename({
            url: resolvedUrl,
            customName,
            mimeType: renderedBlob.type,
            fallbackPrefix,
          })
          return await saveBlobCrossPlatform({ blob: renderedBlob, filename: exactName, mimeType: renderedBlob.type })
        }
      }
      const resolvedFallback = resolveMediaUrl(fallbackUrl)
      if (resolvedFallback && /^https?:/i.test(resolvedFallback)) {
        return await downloadMediaUrl({
          url: resolvedFallback,
          customName,
          fallbackPrefix,
        })
      }
      if (!isCapacitorNative()) {
        triggerAnchorDownload(resolvedUrl, initialName, { newTab: false })
        return { ok: true, method: 'blob_anchor', filename: initialName }
      }
      return { ok: false, error: 'Could not save file. Please reopen and try again.' }
    }
  }

  // 2. Capacitor Android Native APK
  if (isCapacitorNative()) {
    const forcedUrl = buildForcedDownloadUrl(resolvedUrl, initialName)
    if (hasNativeFileDownloadPlugin()) {
      const destination = getDownloadDestination()
      try {
        const mediaType = downloadMediaType('', initialName)
        const result = await saveNativeFile(destination, mediaType, () => NativeFileDownload.downloadUrl({
          url: forcedUrl,
          filename: initialName,
          mimeType: mediaType,
          destination,
        }))
        if (result?.cancelled || result?.error) return { ok: false, ...result }
        return {
          ok: true,
          method: 'native_download_manager',
          filename: result?.filename || initialName,
          savedTo: result?.savedTo,
          queued: result?.queued,
        }
      } catch (err) {
        console.warn('Native DownloadManager fallback to fetch:', err)
      }
    }

    // Try fetching + saving via base64/Share before falling back to system Browser
    try {
      const { blob, mimeType } = await fetchMediaBlob(resolvedUrl)
      const exactName = inferDownloadFilename({
        url: resolvedUrl,
        customName,
        mimeType,
        fallbackPrefix,
      })
      const saved = await saveBlobCrossPlatform({ blob, filename: exactName, mimeType })
      if (saved.ok || saved.cancelled || saved.permissionError) return saved
    } catch {
      /* ignore and fall back to external browser */
    }

    try {
      const { Browser } = await import('@capacitor/browser')
      if (Browser?.open) {
        await Browser.open({ url: forcedUrl })
        return { ok: true, method: 'capacitor_browser', filename: initialName }
      }
    } catch (err) {
      return { ok: false, error: err?.message || 'Could not open download' }
    }
  }

  // 3. WebApp & Desktop Browser / Installed PWA
  try {
    const { blob, mimeType } = await fetchMediaBlob(resolvedUrl)
    const exactName = inferDownloadFilename({
      url: resolvedUrl,
      customName,
      mimeType,
      fallbackPrefix,
    })
    // Only fetch failures may fall back to a URL. A rejected save must
    // never start a separate browser download.
    return saveBlobCrossPlatform({ blob, filename: exactName, mimeType })
  } catch (err) {
    // CORS or upstream restriction fallback:
    // For first-party backend URLs or proxy-able URLs, `?download=1` returns
    // `Content-Disposition: attachment`, so same-window anchor triggers a real file save
    // in Chrome / Edge / Safari / Desktop PWA without opening a stray blank tab.
    const proxyUrl = mediaProxyUrl(resolvedUrl)
    const backendTarget = isBackendMediaPathUrl(resolvedUrl) ? resolvedUrl : proxyUrl
    if (backendTarget) {
      const forcedBackendUrl = buildForcedDownloadUrl(backendTarget, initialName)
      triggerAnchorDownload(forcedBackendUrl, initialName, { newTab: false })
      return { ok: true, method: 'content_disposition', filename: initialName }
    }

    // Third-party cross-origin URL without CORS and without proxy filename match
    console.warn('Cross-origin direct open fallback:', err)
    triggerAnchorDownload(resolvedUrl, initialName, { newTab: true })
    return { ok: true, method: 'external_tab', filename: initialName }
  }
}
