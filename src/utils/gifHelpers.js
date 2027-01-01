import { API_BASE_URL } from '../config'

const RECENT_GIFS_PREFIX = 'jdlx_recent_gifs_v1:'
const MAX_RECENT_GIFS = 18

export const GIF_MOOD_CHIPS = [
  { id: 'trending', label: 'Trending', query: '' },
  { id: 'recent', label: 'Recent', query: '' },
  { id: 'haha', label: 'Haha', query: 'laughing funny' },
  { id: 'love', label: 'Love', query: 'love heart cute' },
  { id: 'hi', label: 'Hi', query: 'hello wave hi' },
  { id: 'party', label: 'Party', query: 'party celebrate' },
  { id: 'clap', label: 'Clap', query: 'applause clap' },
  { id: 'dance', label: 'Dance', query: 'happy dance' },
  { id: 'sad', label: 'Sad', query: 'sad crying' },
  { id: 'wow', label: 'Wow', query: 'wow shocked' },
  { id: 'ok', label: 'OK', query: 'thumbs up ok' },
]

function isSafeGifUrl(raw) {
  try {
    const u = new URL(String(raw || ''))
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    return (
      host === 'media.tenor.com' ||
      host === 'c.tenor.com' ||
      host.endsWith('.tenor.com') ||
      host === 'media.giphy.com' ||
      host === 'i.giphy.com' ||
      host.endsWith('.giphy.com')
    )
  } catch {
    return false
  }
}

export function readRecentGifs(userId) {
  if (!userId || typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(`${RECENT_GIFS_PREFIX}${userId}`)
    const list = raw ? JSON.parse(raw) : []
    if (!Array.isArray(list)) return []
    return list
      .filter((item) => item && typeof item.url === 'string' && isSafeGifUrl(item.url))
      .slice(0, MAX_RECENT_GIFS)
  } catch {
    return []
  }
}

export function saveRecentGif(userId, item) {
  if (!userId || !item?.url || !isSafeGifUrl(item.url) || typeof window === 'undefined') return
  try {
    const clean = {
      id: String(item.id || item.url).slice(0, 120),
      title: String(item.title || 'GIF').slice(0, 80),
      url: item.url,
      preview_url: isSafeGifUrl(item.preview_url) ? item.preview_url : item.url,
      width: Number(item.width || 0),
      height: Number(item.height || 0),
      provider: item.provider === 'giphy' ? 'giphy' : 'tenor',
    }
    const existing = readRecentGifs(userId).filter((r) => r.url !== clean.url)
    window.localStorage.setItem(
      `${RECENT_GIFS_PREFIX}${userId}`,
      JSON.stringify([clean, ...existing].slice(0, MAX_RECENT_GIFS))
    )
  } catch {
    /* ignore storage quota failures */
  }
}

export async function searchChatGifs({ query = '', limit = 24, token, signal } = {}) {
  const params = new URLSearchParams({ limit: String(limit) })
  if (query && query.trim()) params.set('q', query.trim().slice(0, 80))
  const res = await fetch(`${API_BASE_URL}/chat/gifs/search?${params.toString()}`, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    signal,
  })
  const json = await res.json().catch(() => null)
  if (!res.ok) {
    throw new Error(json?.message || 'Could not load GIFs')
  }
  return json?.data || { configured: false, provider: null, items: [] }
}

export async function fetchChatGifAsFile(item, token) {
  if (!item?.url || !isSafeGifUrl(item.url)) {
    throw new Error('Invalid GIF link')
  }
  const params = new URLSearchParams({ url: item.url })
  const res = await fetch(`${API_BASE_URL}/chat/gifs/fetch?${params.toString()}`, {
    method: 'GET',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  })
  if (!res.ok) {
    const json = await res.json().catch(() => null)
    throw new Error(json?.message || 'Could not download GIF')
  }
  const blob = await res.blob()
  if (!blob || blob.size === 0) {
    throw new Error('Downloaded GIF was empty')
  }
  const safeName = String(item.title || 'animated')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32) || 'animated'
  return new File([blob], `${safeName}.gif`, { type: 'image/gif' })
}
