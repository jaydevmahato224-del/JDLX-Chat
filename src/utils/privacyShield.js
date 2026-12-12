import { CHAT_WEBSITE_HOST } from './chatWebsite.js'

/**
 * Privacy Shield client-side URL parsing & local heuristic rules.
 *
 * Privacy guarantee: never scans full conversations or uploads message text.
 * Only inspects a single URL when rendered as a link or tapped by the user.
 */

const SHORTENER_DOMAINS = new Set([
  'bit.ly', 'tinyurl.com', 't.co', 'goo.gl', 'rb.gy', 'cutt.ly',
  'is.gd', 'ow.ly', 'lnkd.in', 'buff.ly', 'shorturl.at', 's.id',
  'linktr.ee', 'tiny.cc', 'v.gd', 't.ly', 'rebrand.ly', 'short.io',
])

const RISKY_TLDS = new Set([
  'tk', 'ml', 'ga', 'cf', 'gq', 'zip', 'mov', 'top', 'click', 'loan', 'work', 'xyz',
])

const LURE_KEYWORDS = [
  'jdlx', 'upi', 'paytm', 'phonepe', 'gpay', 'bhim', 'sbi', 'hdfc', 'icici',
  'axisbank', 'kotak', 'rbi', 'kyc', 'verify', 'login', 'signin', 'wallet',
  'reward', 'prize', 'lottery', 'otp', 'bank', 'whatsapp', 'telegram', 'support',
]

const TRAILING_PUNCT_RE = /[),.!?:;\]]+$/

/**
 * Split a single message string into safe text and http(s) URL segments.
 */
export function splitTextWithUrls(text) {
  if (!text || typeof text !== 'string') return [{ type: 'text', value: text || '' }]
  const urlPattern = /https?:\/\/[^\s<>{}|\\^`"']+/gi
  const segments = []
  let lastIndex = 0
  let match

  while ((match = urlPattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ type: 'text', value: text.slice(lastIndex, match.index) })
    }
    let raw = match[0]
    let trailing = ''
    const punctMatch = raw.match(TRAILING_PUNCT_RE)
    if (punctMatch) {
      trailing = punctMatch[0]
      raw = raw.slice(0, raw.length - trailing.length)
    }
    if (raw) {
      segments.push({ type: 'url', value: raw })
    }
    if (trailing) {
      segments.push({ type: 'text', value: trailing })
    }
    lastIndex = urlPattern.lastIndex
  }

  if (lastIndex < text.length) {
    segments.push({ type: 'text', value: text.slice(lastIndex) })
  }
  const merged = []
  for (const seg of segments) {
    if (seg.type === 'text' && merged.length && merged[merged.length - 1].type === 'text') {
      merged[merged.length - 1].value += seg.value
    } else {
      merged.push(seg)
    }
  }
  return merged.length ? merged : [{ type: 'text', value: text }]
}

export function normalizeDomain(hostname) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '')
  return host.startsWith('www.') && host.length > 4 ? host.slice(4) : host
}

function isIpLiteral(host) {
  const clean = String(host || '').replace(/^\[|\]$/g, '')
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(clean)) return true
  return clean.includes(':')
}

/**
 * Fast local offline/fallback evaluation for a single clicked URL.
 * Never returns "safe" — always returns 'high' | 'caution' | 'unverified'.
 */
export function inspectUrlLocally(rawUrl) {
  let parsed
  try {
    parsed = new URL(String(rawUrl || '').trim())
  } catch {
    return {
      url: String(rawUrl || ''),
      domain: '',
      risk_level: 'high',
      is_shortened: false,
      reasons: ['Invalid or malformed URL structure.'],
      caution_notice: 'No automated check can guarantee a link is 100% safe. Verify before opening.',
    }
  }

  const rawHost = String(parsed.hostname || '').toLowerCase()
  const domain = normalizeDomain(rawHost)
  const reasons = []
  let score = 0
  let isShortened = false

  if (parsed.username || parsed.password || String(parsed.host || '').includes('@')) {
    score += 3
    reasons.push('Link includes "@" credentials which can disguise the real website.')
  }

  if (isIpLiteral(rawHost)) {
    score += 2
    reasons.push('Link points directly to an IP address instead of a verified domain name.')
  }

  if (rawHost.includes('xn--')) {
    score += 2
    reasons.push('Domain uses internationalized Punycode characters (possible lookalike domain).')
  }

  if (SHORTENER_DOMAINS.has(domain) || Array.from(SHORTENER_DOMAINS).some((s) => domain.endsWith(`.${s}`))) {
    isShortened = true
    score += 1
    reasons.push('Shortened link hides the true destination URL until opened.')
  }

  const tld = domain.includes('.') ? domain.split('.').pop() : ''
  const pathLower = String(parsed.pathname || '').toLowerCase()
  const hasLure = LURE_KEYWORDS.some((kw) => domain.includes(kw) || pathLower.includes(kw))

  if (tld && RISKY_TLDS.has(tld)) {
    score += hasLure ? 2 : 1
    reasons.push(`Uses a higher-abuse ".${tld}" domain extension.`)
  }
  const knownBrandHost = rawHost.replace(/\.+$/, '') === CHAT_WEBSITE_HOST
    || domain === 'jdlxmobile.in' || domain.endsWith('.jdlxmobile.in')
  if (hasLure && !knownBrandHost) {
    if (domain.includes('jdlx')) {
      score += 3
      reasons.push('This website uses the JDLX name on an unrecognized domain.')
    } else if (['kyc', 'verify', 'otp', 'prize', 'lottery'].some((w) => domain.includes(w))) {
      score += 2
      reasons.push('Domain contains common verification or reward-scam keywords.')
    }
  }

  if (parsed.protocol === 'http:') {
    score += 1
    reasons.push('Uses unencrypted HTTP instead of HTTPS.')
  }

  const riskLevel = score >= 3 ? 'high' : (score >= 1 || isShortened) ? 'caution' : 'unverified'

  return {
    url: parsed.toString(),
    domain,
    risk_level: riskLevel,
    is_shortened: isShortened,
    reasons,
    caution_notice:
      'No automated check can guarantee a link is 100% safe. Only continue if you trust the sender and recognize the website.',
  }
}
