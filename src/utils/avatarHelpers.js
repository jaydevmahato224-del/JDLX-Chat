/**
 * Pure URL resolution and retry-candidate helpers for user avatars and
 * uploaded chat media. Kept framework-free so Node tests can verify it directly.
 */

export function normalizeMediaValue(value) {
  if (!value || typeof value !== 'string') return ''
  const trimmed = value.trim()
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return ''
  return trimmed
}

/**
 * Resolve a stored media path ("/static/uploads/x.png") to an absolute URL.
 * Absolute http(s), blob, and data URLs pass through untouched.
 */
export function resolveMediaUrlWithOrigin(value, backendOrigin) {
  const trimmed = normalizeMediaValue(value)
  if (!trimmed) return ''
  if (/^(https?|blob|data):/i.test(trimmed)) return trimmed
  const base = trimmed.startsWith('/') ? '' : '/'
  return `${backendOrigin}${base}${trimmed}`
}

/**
 * Build the backend DB-backed /api/media-proxy URL while preserving signed `?m=` tokens.
 */
export function buildMediaProxyUrl(value, backendOrigin, apiBaseUrl) {
  const trimmed = normalizeMediaValue(value)
  if (!trimmed || /^(blob|data):/i.test(trimmed)) return ''
  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : resolveMediaUrlWithOrigin(trimmed, backendOrigin)
  if (!/^https?:\/\//i.test(normalized)) return ''
  const [withoutHash] = normalized.split('#')
  const [pathOnly, query = ''] = withoutHash.split('?')
  const base = pathOnly.split('/').filter(Boolean).pop() || ''
  if (!base || !base.includes('.')) return ''
  const sig = new URLSearchParams(query).get('m')
  const suffix = sig ? `?m=${encodeURIComponent(sig)}` : ''
  return `${apiBaseUrl}/media-proxy/${encodeURIComponent(base)}${suffix}`
}

/**
 * Return a proxy fallback URL only for `/static/uploads/` assets (including
 * legacy host URLs), avoiding unnecessary proxy hits for external CDNs.
 */
export function buildUploadProxyFallbackUrl(value, backendOrigin, apiBaseUrl) {
  const resolved = resolveMediaUrlWithOrigin(value, backendOrigin)
  if (!resolved || /^(blob|data):/i.test(resolved)) return ''
  if (/\/api\/media-proxy\//i.test(resolved)) return ''
  if (!/\/static\/uploads\//i.test(resolved)) return ''
  const proxied = buildMediaProxyUrl(resolved, backendOrigin, apiBaseUrl)
  return proxied && proxied !== resolved ? proxied : ''
}

/**
 * Ordered retry candidates for chat message photos.
 *
 * The first candidate keeps the stored signed URL untouched. When that load
 * fails we retry the same file without its `?m=` token (the server still serves
 * persisted media unsigned, so an aged-out signature no longer hides the photo),
 * then through the DB-backed media proxy — again with and without the token.
 */
export function buildChatPhotoFallbackCandidates(value, backendOrigin, apiBaseUrl) {
  const primary = resolveMediaUrlWithOrigin(value, backendOrigin)
  if (!primary) return []
  if (/^(blob|data):/i.test(primary)) return [primary]
  const out = [primary]
  const push = (url) => {
    if (url && !out.includes(url)) out.push(url)
  }
  let unsigned = ''
  try {
    const parsed = new URL(primary)
    if (parsed.searchParams.has('m')) {
      parsed.searchParams.delete('m')
      unsigned = parsed.toString()
      push(unsigned)
    }
  } catch {
    /* Opaque/relative URL: the resolved candidate is all we have. */
  }
  push(buildUploadProxyFallbackUrl(primary, backendOrigin, apiBaseUrl))
  if (unsigned) push(buildUploadProxyFallbackUrl(unsigned, backendOrigin, apiBaseUrl))
  return out
}

export function shouldUseSameOriginMediaProxy({
  hostname = '',
  origin = '',
  backendOrigin = '',
  isNative = false,
} = {}) {
  if (isNative) return false
  if (origin && backendOrigin && origin === backendOrigin) return false
  const host = String(hostname || '').toLowerCase()
  return (
    host.endsWith('.vercel.app') ||
    host === 'chat.jdlxmobile.in' ||
    host === 'jdlxmobile.in' ||
    host === 'www.jdlxmobile.in'
  )
}

export const AVATAR_RECOVERY_DELAYS_MS = [3000, 8000, 20000, 45000]

export function resolveCustomTeamLogo(logo, bundledLogo = '/logo192.png') {
  const clean = normalizeMediaValue(logo)
  if (!clean || clean === bundledLogo) return ''
  return clean
}

/**
 * Ordered list of image URLs to try for an avatar/upload before falling back
 * to initials/placeholder UI.
 */
export function buildImageFallbackCandidates(value, backendOrigin, apiBaseUrl, options = {}) {
  const primary = resolveMediaUrlWithOrigin(value, backendOrigin)
  if (!primary) return []
  const out = [primary]
  const proxy = buildUploadProxyFallbackUrl(primary, backendOrigin, apiBaseUrl)
  if (proxy && proxy !== primary) out.push(proxy)
  if (shouldUseSameOriginMediaProxy({ ...options, backendOrigin })) {
    const sameOriginProxy = buildUploadProxyFallbackUrl(primary, backendOrigin, '/api')
    if (sameOriginProxy && !out.includes(sameOriginProxy)) {
      out.push(sameOriginProxy)
    }
  }
  return out
}
