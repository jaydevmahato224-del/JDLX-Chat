import { CHAT_WEBSITE } from './chatWebsite.js'

// A public, fixed destination supplied by the publisher. Do not append chat,
// account, referral or device data. The browser contacts it only on click.
export function parseSponsoredLink(value) {
  return typeof value === 'string' && /^https:\/\/uplcm\.com\/4\/[1-9][0-9]*$/.test(value) ? value : ''
}

// Verification lives in index.html. Only a separate Direct Link activates ads.
export function monetagHeadTags(env) {
  // The default is the public JDLX website zone. An explicit empty override
  // switches off the website independently of the Android server flags.
  const link = (env.MONETAG_SMARTLINK ?? 'https://uplcm.com/4/12481716').trim()
  if (!link) return []
  const href = parseSponsoredLink(link)
  if (!href) throw new Error('MONETAG_SMARTLINK expects https://uplcm.com/4/<zone ID>')
  return [{ tag: 'meta', attrs: { name: 'jdlx-sponsored-link', content: href } }]
}

export function getWebsiteAdLink() {
  if (typeof window === 'undefined' || window.location?.origin !== CHAT_WEBSITE) return ''
  return parseSponsoredLink(document.head?.querySelector('meta[name="jdlx-sponsored-link"]')?.content)
}
