import { CHAT_WEBSITE, CHAT_WEBSITE_HOST } from './chatWebsite.js'
import { IS_PLAY_BUILD, PLAY_RELEASE } from './androidDistribution.js'

// Backend base for panel APK overrides. Resolved locally (not via
// config.js) so this module stays importable in plain Node tests.
function resolveChatApiBaseUrl() {
  const configured = (
    import.meta.env?.VITE_CHAT_API_BASE_URL ||
    import.meta.env?.VITE_API_BASE_URL ||
    ''
  ).trim().replace(/\/+$/, '')
  return configured || 'https://jdlx-chat-production.up.railway.app/api'
}

export const APK_DISMISSED_VERSION_KEY = 'jdlx_apk_dismissed_version_code'
export const DEFAULT_APK_RELEASE_URL = IS_PLAY_BUILD ? '' : `${CHAT_WEBSITE}/downloads/apk-release.json`
export const DEFAULT_APK_DOWNLOAD_URL = IS_PLAY_BUILD ? '' : `${CHAT_WEBSITE}/downloads/official-chat.apk`
export const APK_CHECK_COOLDOWN_MS = 30 * 60 * 1000
export const BUNDLED_APK_FALLBACK = Object.freeze(PLAY_RELEASE || {
  versionName: '1.2.40',
  versionCode: 43,
})

const TRUSTED_APK_HOSTS = new Set([
  CHAT_WEBSITE_HOST,
  'chat.jdlxmobile.in',
  'www.chat.jdlxmobile.in',
  'jdlx-chat-production.up.railway.app',
])
const APK_SHA256_RE = /^[0-9a-f]{64}$/i

export function normalizeApkSha256(value) {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim().toLowerCase()
  return APK_SHA256_RE.test(trimmed) ? trimmed : ''
}

const listeners = new Set()
let inFlightCheck = null

let updateState = {
  checking: false,
  checkedAt: 0,
  available: false,
  forceUpdate: false,
  bannerDismissed: false,
  detailsOpen: false,
  downloading: false,
  downloadStarted: false,
  error: '',
  installed: {
    versionName: BUNDLED_APK_FALLBACK.versionName,
    versionCode: BUNDLED_APK_FALLBACK.versionCode,
  },
  release: null,
}

function emitState() {
  const snapshot = getApkUpdateSnapshot()
  listeners.forEach((fn) => {
    try {
      fn(snapshot)
    } catch {
      /* ignore listener errors */
    }
  })
}

function setState(patch) {
  updateState = { ...updateState, ...patch }
  emitState()
}

export function getApkUpdateSnapshot() {
  return { ...updateState }
}

export function subscribeApkUpdate(listener) {
  if (typeof listener !== 'function') return () => {}
  listeners.add(listener)
  listener(getApkUpdateSnapshot())
  return () => {
    listeners.delete(listener)
  }
}

export function compareVersionNames(remoteName, installedName) {
  const parse = (val) =>
    String(val || '')
      .trim()
      .replace(/^v/i, '')
      .split('.')
      .map((part) => {
        const n = Number.parseInt(part.replace(/[^0-9].*$/, ''), 10)
        return Number.isFinite(n) && n >= 0 ? n : 0
      })

  const a = parse(remoteName)
  const b = parse(installedName)
  const len = Math.max(a.length, b.length)
  for (let i = 0; i < len; i += 1) {
    const av = a[i] ?? 0
    const bv = b[i] ?? 0
    if (av > bv) return 1
    if (av < bv) return -1
  }
  return 0
}

export function isTrustedApkDownloadUrl(rawUrl, baseOrigin = '') {
  if (!rawUrl || typeof rawUrl !== 'string') return false
  const trimmed = rawUrl.trim()
  if (!trimmed || trimmed.length > 500) return false
  try {
    const parsed = baseOrigin ? new URL(trimmed, baseOrigin) : new URL(trimmed)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    if (parsed.username || parsed.password) return false
    if (parsed.protocol === 'http:' && parsed.hostname !== 'localhost' && parsed.hostname !== '127.0.0.1') {
      return false
    }
    const host = parsed.hostname.toLowerCase()
    if (baseOrigin) {
      const baseHost = new URL(baseOrigin).hostname.toLowerCase()
      if (host === baseHost && parsed.pathname.endsWith('.apk')) return true
    }
    if (TRUSTED_APK_HOSTS.has(host)) {
      return parsed.pathname.endsWith('.apk') || parsed.pathname === '/api/chat/download/apk'
    }
    return false
  } catch {
    return false
  }
}

export function normalizeApkHighlights(raw) {
  if (Array.isArray(raw?.highlights) && raw.highlights.length > 0) {
    return raw.highlights
      .map((item) => {
        if (typeof item === 'string') {
          const text = item.trim()
          return text ? { category: 'Improvement', title: text, description: '' } : null
        }
        if (!item || typeof item !== 'object') return null
        const title = String(item.title || '').trim()
        const description = String(item.description || '').trim()
        const category = String(item.category || 'Improvement').trim() || 'Improvement'
        if (!title && !description) return null
        return {
          category,
          title: title || category,
          description,
        }
      })
      .filter(Boolean)
  }

  if (typeof raw?.releaseNotes === 'string' && raw.releaseNotes.trim()) {
    return raw.releaseNotes
      .split(/\r?\n|•|·/)
      .map((s) => s.replace(/^[-*\s]+/, '').trim())
      .filter(Boolean)
      .map((line) => ({ category: 'Improvement', title: line, description: '' }))
  }

  return []
}

export function normalizeApkReleaseInfo(raw) {
  if (!raw || typeof raw !== 'object') return null
  const versionCode = Number.parseInt(String(raw.versionCode ?? ''), 10)
  const versionName = String(raw.versionName || '').trim()
  if (!Number.isFinite(versionCode) && !versionName) return null

  const cleanVersionCode = Number.isFinite(versionCode) && versionCode > 0 ? versionCode : 0
  const downloadUrl = isTrustedApkDownloadUrl(raw.downloadUrl)
    ? raw.downloadUrl.trim()
    : isTrustedApkDownloadUrl(raw.fallbackDownloadUrl)
      ? raw.fallbackDownloadUrl.trim()
      : DEFAULT_APK_DOWNLOAD_URL

  const sizeBytesRaw = Number(raw.sizeBytes)
  const sizeBytes = Number.isFinite(sizeBytesRaw) && sizeBytesRaw > 0 ? sizeBytesRaw : 0
  const highlights = normalizeApkHighlights(raw)

  return {
    appId: String(raw.appId || 'in.jdlxmobile.chat'),
    versionName: versionName || String(cleanVersionCode || '1.0.0'),
    versionCode: cleanVersionCode,
    channel: String(raw.channel || 'production'),
    releaseTitle: String(raw.releaseTitle || `JDLX Chat v${versionName || cleanVersionCode}`).trim(),
    releasedAt: raw.releasedAt ? String(raw.releasedAt).trim() : '',
    sizeBytes,
    sha256: normalizeApkSha256(raw.sha256),
    minSupportedVersionCode: Number.parseInt(String(raw.minSupportedVersionCode ?? 0), 10) || 0,
    forceUpdate: Boolean(raw.forceUpdate),
    downloadUrl,
    fallbackDownloadUrl: isTrustedApkDownloadUrl(raw.fallbackDownloadUrl)
      ? raw.fallbackDownloadUrl.trim()
      : DEFAULT_APK_DOWNLOAD_URL,
    summary: String(raw.summary || '').trim(),
    highlights,
  }
}

export function isApkUpdateAvailable({ installedVersionCode, installedVersionName, remoteRelease }) {
  if (!remoteRelease) return false
  const instCode = Number.parseInt(String(installedVersionCode ?? ''), 10)
  const remCode = Number.parseInt(String(remoteRelease.versionCode ?? ''), 10)

  if (Number.isFinite(instCode) && instCode > 0 && Number.isFinite(remCode) && remCode > 0) {
    if (remCode !== instCode) return remCode > instCode
  }
  if (remoteRelease.versionName && installedVersionName) {
    return compareVersionNames(remoteRelease.versionName, installedVersionName) > 0
  }
  return false
}

export function formatApkSizeMb(sizeBytes) {
  const num = Number(sizeBytes)
  if (!Number.isFinite(num) || num <= 0) return ''
  const mb = num / (1024 * 1024)
  return `${mb.toFixed(mb >= 10 ? 1 : 2)} MB`
}

export function readDismissedApkVersionCode(storage = getLocalStorageSafe()) {
  if (!storage) return 0
  try {
    const parsed = Number.parseInt(String(storage.getItem(APK_DISMISSED_VERSION_KEY) || ''), 10)
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0
  } catch {
    return 0
  }
}

export function persistDismissedApkVersionCode(versionCode, storage = getLocalStorageSafe()) {
  if (!storage || !versionCode) return
  try {
    storage.setItem(APK_DISMISSED_VERSION_KEY, String(versionCode))
  } catch {
    /* ignore storage blocked */
  }
}

export function shouldShowApkBanner({ available, forceUpdate, remoteVersionCode, dismissedVersionCode }) {
  if (!available) return false
  if (forceUpdate) return true
  const rem = Number(remoteVersionCode) || 0
  const dis = Number(dismissedVersionCode) || 0
  return rem > 0 && dis !== rem
}

function getLocalStorageSafe() {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null
  } catch {
    return null
  }
}

function isCapacitorAndroidNative() {
  if (typeof window === 'undefined') return false
  const cap = window.Capacitor
  if (!cap?.isNativePlatform?.()) return false
  if (typeof cap.getPlatform === 'function') {
    return cap.getPlatform() === 'android'
  }
  return true
}

export async function getInstalledApkInfo() {
  if (isCapacitorAndroidNative()) {
    try {
      const { App } = await import('@capacitor/app')
      const info = await App.getInfo()
      const versionCode = Number.parseInt(String(info?.build || ''), 10)
      const versionName = String(info?.version || '').trim()
      if ((Number.isFinite(versionCode) && versionCode > 0) || versionName) {
        return {
          versionName: versionName || BUNDLED_APK_FALLBACK.versionName,
          versionCode: Number.isFinite(versionCode) && versionCode > 0 ? versionCode : BUNDLED_APK_FALLBACK.versionCode,
        }
      }
    } catch {
      /* fallback below */
    }
  }
  return { ...BUNDLED_APK_FALLBACK }
}

function resolveReleaseMetadataUrls() {
  const configured =
    typeof import.meta !== 'undefined' && import.meta.env?.VITE_APK_RELEASE_URL
      ? String(import.meta.env.VITE_APK_RELEASE_URL).trim()
      : ''
  const urls = []
  if (configured) urls.push(configured)
  if (!isCapacitorAndroidNative() && typeof window !== 'undefined' && window.location?.origin) {
    urls.push(`${window.location.origin}/downloads/apk-release.json`)
  }
  if (!urls.includes(DEFAULT_APK_RELEASE_URL)) {
    urls.push(DEFAULT_APK_RELEASE_URL)
  }
  return urls
}

export async function fetchLatestApkRelease({ urls = resolveReleaseMetadataUrls(), timeoutMs = 10000 } = {}) {
  const cacheBust = Math.floor(Date.now() / 60000)
  let lastError = null

  for (const baseUrl of urls) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const sep = baseUrl.includes('?') ? '&' : '?'
      const res = await fetch(`${baseUrl}${sep}t=${cacheBust}`, {
        method: 'GET',
        cache: 'no-store',
        credentials: 'omit',
        headers: { Accept: 'application/json' },
        signal: controller.signal,
      })
      if (!res.ok) {
        lastError = new Error(`Update check returned HTTP ${res.status}`)
        continue
      }
      const raw = await res.json()
      const parsed = normalizeApkReleaseInfo(raw)
      if (parsed) return parsed
      lastError = new Error('Invalid APK update metadata')
    } catch (err) {
      lastError = err
    } finally {
      clearTimeout(timer)
    }
  }

  throw lastError || new Error('Could not check for APK updates')
}

/**
 * Merge panel-set APK overrides (GET /chat/apk-release) over the static
 * release metadata. Only keys the panel actually set are present in the
 * payload, and every value is re-validated here: versions must be sane
 * numbers/strings and the download URL must pass the same trusted-host
 * check as shipped metadata. Pure — unit-testable without network.
 */
export function mergeApkReleaseOverrides(remote, overrides) {
  if (!remote || !overrides || typeof overrides !== 'object') return remote
  const next = { ...remote }
  const versionCode = Number.parseInt(String(overrides.versionCode ?? ''), 10)
  if (Number.isFinite(versionCode) && versionCode > 0) next.versionCode = versionCode
  if (typeof overrides.versionName === 'string' && overrides.versionName.trim()) {
    next.versionName = overrides.versionName.trim()
  }
  const minCode = Number.parseInt(String(overrides.minSupportedVersionCode ?? ''), 10)
  if (Number.isFinite(minCode) && minCode >= 0) next.minSupportedVersionCode = minCode
  if (typeof overrides.forceUpdate === 'boolean') next.forceUpdate = overrides.forceUpdate
  if (
    typeof overrides.downloadUrl === 'string'
    && overrides.downloadUrl.trim()
    && isTrustedApkDownloadUrl(overrides.downloadUrl.trim())
  ) {
    next.downloadUrl = overrides.downloadUrl.trim()
  }
  const normalizedSha = normalizeApkSha256(overrides.sha256)
  if (normalizedSha) next.sha256 = normalizedSha
  if (overrides.checksumMismatch === true) next.checksumMismatch = true
  return next
}

export async function fetchApkReleaseOverrides() {
  try {
    const res = await fetch(`${resolveChatApiBaseUrl()}/chat/apk-release`, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      headers: { Accept: 'application/json' },
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(5000) : undefined,
    })
    if (!res.ok) return null
    const json = await res.json()
    return json && typeof json === 'object' && !Array.isArray(json) ? json : null
  } catch {
    return null
  }
}

export async function checkForApkUpdate({
  force = false,
  respectCooldown = true,
  allowWebCheck = false,
} = {}) {
  if (IS_PLAY_BUILD || (!allowWebCheck && !isCapacitorAndroidNative())) {
    return getApkUpdateSnapshot()
  }
  if (inFlightCheck) return inFlightCheck

  const now = Date.now()
  if (
    !force &&
    respectCooldown &&
    updateState.checkedAt > 0 &&
    now - updateState.checkedAt < APK_CHECK_COOLDOWN_MS
  ) {
    return getApkUpdateSnapshot()
  }

  inFlightCheck = (async () => {
    setState({ checking: true, error: '' })
    try {
      const installed = await getInstalledApkInfo()
      const [staticRemote, overrides] = await Promise.all([
        fetchLatestApkRelease(),
        fetchApkReleaseOverrides(),
      ])
      const remote = mergeApkReleaseOverrides(staticRemote, overrides)
      const available = isApkUpdateAvailable({
        installedVersionCode: installed.versionCode,
        installedVersionName: installed.versionName,
        remoteRelease: remote,
      })
      const forceUpdate = Boolean(
        available &&
          (remote.forceUpdate ||
            (remote.minSupportedVersionCode > 0 && installed.versionCode < remote.minSupportedVersionCode))
      )
      const dismissedCode = readDismissedApkVersionCode()
      const showBanner = shouldShowApkBanner({
        available,
        forceUpdate,
        remoteVersionCode: remote.versionCode,
        dismissedVersionCode: dismissedCode,
      })

      setState({
        checking: false,
        checkedAt: Date.now(),
        available,
        forceUpdate,
        bannerDismissed: !showBanner,
        error: '',
        installed,
        release: remote,
      })
    } catch (err) {
      setState({
        checking: false,
        error: force ? (err?.message || 'Could not check for updates right now.') : '',
      })
    } finally {
      inFlightCheck = null
    }
    return getApkUpdateSnapshot()
  })()

  return inFlightCheck
}

export function openApkUpdateDetails() {
  setState({ detailsOpen: true })
}

export function closeApkUpdateDetails() {
  if (updateState.forceUpdate && updateState.available) {
    setState({ detailsOpen: false })
    return
  }
  setState({ detailsOpen: false })
}

export function dismissApkUpdateBanner() {
  if (updateState.forceUpdate && updateState.available) {
    return
  }
  const code = updateState.release?.versionCode
  if (code) persistDismissedApkVersionCode(code)
  setState({ bannerDismissed: true, detailsOpen: false })
}

function toUint8View(bytesOrBuffer) {
  if (bytesOrBuffer instanceof Uint8Array) return bytesOrBuffer
  if (bytesOrBuffer instanceof ArrayBuffer) return new Uint8Array(bytesOrBuffer)
  if (ArrayBuffer.isView(bytesOrBuffer)) {
    return new Uint8Array(bytesOrBuffer.buffer, bytesOrBuffer.byteOffset, bytesOrBuffer.byteLength)
  }
  throw new TypeError('Expected ArrayBuffer or TypedArray bytes')
}

export async function computeBufferSha256Hex(bytesOrBuffer) {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) {
    throw new Error('SHA-256 verification unavailable in this environment')
  }
  const view = toUint8View(bytesOrBuffer)
  const digest = await subtle.digest('SHA-256', view)
  const arr = new Uint8Array(digest)
  let hex = ''
  for (let i = 0; i < arr.length; i += 1) {
    hex += arr[i].toString(16).padStart(2, '0')
  }
  return hex
}

export async function verifyApkBytesSha256(bytesOrBuffer, expectedSha256, { requireExpected = false } = {}) {
  const expected = normalizeApkSha256(expectedSha256)
  if (!expected) {
    return {
      verified: !requireExpected,
      skipped: !requireExpected,
      expected: '',
      actual: '',
      reason: 'missing_expected_sha256',
    }
  }
  if (!globalThis.crypto?.subtle) {
    return {
      verified: false,
      skipped: false,
      expected,
      actual: '',
      reason: 'crypto_subtle_unavailable',
    }
  }
  const actual = await computeBufferSha256Hex(bytesOrBuffer)
  const matched = actual === expected
  return {
    verified: matched,
    skipped: false,
    expected,
    actual,
    reason: matched ? 'matched' : 'sha256_mismatch',
  }
}

export async function downloadVerifiedApkBytes(
  targetUrl,
  expectedSha256,
  { fetchImpl = globalThis.fetch, timeoutMs = 120000 } = {},
) {
  const baseOrigin = typeof window !== 'undefined' ? window.location?.origin || '' : ''
  if (IS_PLAY_BUILD) throw new Error('Updates are managed by Google Play.')
  if (!isTrustedApkDownloadUrl(targetUrl, baseOrigin)) {
    throw new Error('Untrusted APK download URL')
  }
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable')
  }
  const expected = normalizeApkSha256(expectedSha256)
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null
  try {
    const res = await fetchImpl(targetUrl, {
      method: 'GET',
      cache: 'no-store',
      credentials: 'omit',
      signal: controller ? controller.signal : undefined,
    })
    if (!res.ok) {
      const err = new Error(
        res.status === 503
          ? 'Server refused APK download due to checksum verification failure.'
          : `APK download returned HTTP ${res.status}`,
      )
      if (res.status === 503) err.code = 'APK_SERVER_INTEGRITY_FAILED'
      throw err
    }
    const headerSha = normalizeApkSha256(res.headers?.get?.('x-content-sha256'))
    if (expected && headerSha && headerSha !== expected) {
      const mismatchErr = new Error('APK security check failed (server checksum header mismatch). Download blocked.')
      mismatchErr.code = 'APK_SHA256_MISMATCH'
      mismatchErr.expected = expected
      mismatchErr.actual = headerSha
      throw mismatchErr
    }
    const buffer = await res.arrayBuffer()
    if (!buffer || buffer.byteLength <= 0) {
      const emptyErr = new Error('Downloaded APK payload is empty')
      emptyErr.code = 'APK_SHA256_MISMATCH'
      throw emptyErr
    }
    const check = await verifyApkBytesSha256(buffer, expected, { requireExpected: Boolean(expected) })
    if (!check.verified) {
      const verifyErr = new Error('APK security check failed (SHA-256 checksum mismatch). Download blocked.')
      verifyErr.code = 'APK_SHA256_MISMATCH'
      verifyErr.expected = check.expected
      verifyErr.actual = check.actual
      throw verifyErr
    }
    return {
      buffer,
      sha256: check.actual,
      verified: Boolean(!check.skipped && check.verified),
    }
  } finally {
    if (timer) clearTimeout(timer)
  }
}

function triggerAnchorDownload(href, filename) {
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  a.rel = 'noopener noreferrer'
  a.style.display = 'none'
  document.body.appendChild(a)
  a.click()
  const removeTimer = setTimeout(() => a.remove(), 150)
  removeTimer?.unref?.()
}

export async function triggerApkDownload(release = updateState.release, { fetchImpl = globalThis.fetch } = {}) {
  if (IS_PLAY_BUILD) return { started: false, verified: false, method: 'blocked', error: 'Updates are managed by Google Play.' }
  const baseOrigin = typeof window !== 'undefined' ? window.location?.origin || '' : ''
  const targetUrl = isTrustedApkDownloadUrl(release?.downloadUrl, baseOrigin)
    ? release.downloadUrl
    : DEFAULT_APK_DOWNLOAD_URL
  const expectedSha = normalizeApkSha256(release?.sha256)
  const filename = release?.versionName
    ? `official-chat-v${release.versionName.replace(/[^A-Za-z0-9._-]/g, '_')}.apk`
    : 'official-chat.apk'

  if (release?.checksumMismatch) {
    const mismatchMsg = 'APK release metadata checksum does not match the server binary. Download blocked.'
    setState({ downloading: false, downloadStarted: false, error: mismatchMsg })
    return { started: false, verified: false, error: mismatchMsg, method: 'blocked' }
  }

  setState({ downloading: true, error: '' })
  try {
    if (isCapacitorAndroidNative()) {
      const { Capacitor, registerPlugin } = await import('@capacitor/core')
      if (typeof Capacitor?.isPluginAvailable === 'function' && Capacitor.isPluginAvailable('FileDownload')) {
        try {
          const FileDownload = registerPlugin('FileDownload')
          // Bound the native call cleanly (allow extra time when native side verifies SHA-256).
          const pluginTimeoutMs = expectedSha ? 120000 : 20000
          const pluginRes = await Promise.race([
            FileDownload.downloadUrl({
              url: targetUrl,
              filename,
              mimeType: 'application/vnd.android.package-archive',
              ...(expectedSha ? { expectedSha256: expectedSha } : {}),
            }),
            new Promise((_, reject) => setTimeout(() => reject(new Error('download-timeout')), pluginTimeoutMs)),
          ])
          setState({ downloading: false, downloadStarted: true })
          return {
            started: true,
            method: 'native_download_manager',
            filename,
            verified: Boolean(pluginRes?.verified),
            sha256: normalizeApkSha256(pluginRes?.sha256 || '') || undefined,
          }
        } catch (err) {
          const msg = String(err?.message || '')
          if (/checksum mismatch|verification failed|integrity/i.test(msg)) {
            setState({ downloading: false, downloadStarted: false, error: msg })
            return { started: false, verified: false, error: msg, method: 'native_download_manager' }
          }
          console.warn('FileDownload.downloadUrl failed for APK update, trying verified fallback:', err)
        }
      }

      if (expectedSha && typeof fetchImpl === 'function' && globalThis.crypto?.subtle && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function') {
        try {
          const { buffer, sha256 } = await downloadVerifiedApkBytes(targetUrl, expectedSha, { fetchImpl })
          if (typeof document !== 'undefined') {
            const blobUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.android.package-archive' }))
            triggerAnchorDownload(blobUrl, filename)
            const revokeTimer = setTimeout(() => URL.revokeObjectURL(blobUrl), 60000)
            revokeTimer?.unref?.()
            setState({ downloading: false, downloadStarted: true })
            return { started: true, verified: true, sha256, method: 'verified_blob', filename }
          }
        } catch (verifyErr) {
          if (verifyErr?.code === 'APK_SHA256_MISMATCH' || verifyErr?.code === 'APK_SERVER_INTEGRITY_FAILED') {
            setState({ downloading: false, downloadStarted: false, error: verifyErr.message })
            return { started: false, verified: false, error: verifyErr.message, method: 'verified_blob' }
          }
        }
      }

      // Anchor download fallback: inside the APK WebView this hits the native
      // download listener (DownloadManager) when FileDownload or CORS blob read
      // isn't available on legacy shells (must never crash the app).
      if (typeof document !== 'undefined') {
        try {
          triggerAnchorDownload(targetUrl, filename)
          setState({ downloading: false, downloadStarted: true })
          return { started: true, verified: false, method: 'anchor', filename }
        } catch (anchorErr) {
          console.warn('Anchor APK download failed:', anchorErr)
        }
      }
      // NOTE: no Browser/Custom-Tab hand-off here on purpose — opening an
      // external browser activity from the update tap has crashed the app
      // on some OEM builds.
    }

    if (expectedSha && typeof fetchImpl === 'function' && globalThis.crypto?.subtle && typeof Blob !== 'undefined' && typeof URL?.createObjectURL === 'function' && typeof document !== 'undefined') {
      try {
        const { buffer, sha256 } = await downloadVerifiedApkBytes(targetUrl, expectedSha, { fetchImpl })
        const blobUrl = URL.createObjectURL(new Blob([buffer], { type: 'application/vnd.android.package-archive' }))
        triggerAnchorDownload(blobUrl, filename)
        const revokeTimer = setTimeout(() => URL.revokeObjectURL(blobUrl), 60000)
        revokeTimer?.unref?.()
        setState({ downloading: false, downloadStarted: true })
        return { started: true, verified: true, sha256, method: 'verified_blob', filename }
      } catch (verifyErr) {
        if (verifyErr?.code === 'APK_SHA256_MISMATCH' || verifyErr?.code === 'APK_SERVER_INTEGRITY_FAILED') {
          setState({ downloading: false, downloadStarted: false, error: verifyErr.message })
          return { started: false, verified: false, error: verifyErr.message, method: 'verified_blob' }
        }
        console.warn('Verified blob APK download failed, falling back to browser download:', verifyErr)
      }
    }

    if (typeof document !== 'undefined') {
      triggerAnchorDownload(targetUrl, filename)
      setState({ downloading: false, downloadStarted: true })
      return { started: true, verified: false, method: 'anchor', filename }
    }

    const manualError = `Could not start the download automatically. Please open ${targetUrl} in your browser to update.`
    setState({ downloading: false, error: manualError })
    return { started: false, error: manualError, method: 'none' }
  } catch (err) {
    setState({ downloading: false, error: err?.message || 'Could not start APK download.' })
    return { started: false, error: err?.message }
  }
}

export function resetApkUpdateStateForTests() {
  inFlightCheck = null
  updateState = {
    checking: false,
    checkedAt: 0,
    available: false,
    forceUpdate: false,
    bannerDismissed: false,
    detailsOpen: false,
    downloading: false,
    downloadStarted: false,
    error: '',
    installed: {
      versionName: BUNDLED_APK_FALLBACK.versionName,
      versionCode: BUNDLED_APK_FALLBACK.versionCode,
    },
    release: null,
  }
}
