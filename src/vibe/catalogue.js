// Keep the server's ordering. A publication between pages can shift the offset.
export function mergeTracks(previous, next) {
  const seen = new Set(previous.map(track => track.id))
  const result = previous.slice()
  for (const track of next) {
    if (seen.has(track.id)) continue
    seen.add(track.id)
    result.push(track)
  }
  return result
}

// Nonstop is a duration filter. A managed category with the same label
// must use that filter too, even if the current page lists only short songs.
export function categoryItems(categories, showNonstop) {
  const items = [{ id: 'all', label: 'All' }, ...categories]
  if (!showNonstop) return items
  const named = item => [item.id, item.label].some(value => String(value).toLowerCase().replace(/[\s_-]/g, '') === 'nonstop')
  const existing = items.findIndex(named)
  const nonstop = { id: '__nonstop__', label: 'Nonstop', isNonstop: true }
  const others = items.filter(item => !named(item))
  const lofi = others.findIndex(item => item.id === 'lofi' || String(item.label).toLowerCase().replace(/[\s-]/g, '') === 'lofi')
  others.splice(existing >= 0 ? existing : lofi >= 0 ? lofi + 1 : others.length, 0, nonstop)
  return others
}

export function shuffleTracks(tracks, random = Math.random) {
  const result = tracks.slice()
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const old = result[i]
    result[i] = result[j]
    result[j] = old
  }
  return result
}

export function spotlightTracks(tracks) {
  const seen = new Set()
  const picks = []
  const repeats = []
  for (const track of [...tracks.filter(t => t.is_featured), ...tracks.filter(t => !t.is_featured)]) {
    const artist = track.artist_name?.trim().toLowerCase()
    if (artist && seen.has(artist)) repeats.push(track)
    else picks.push(track)
    if (artist) seen.add(artist)
    if (picks.length === 5) break
  }
  return [...picks, ...repeats].slice(0, 5)
}

// Use the same visual identity across the catalogue, queue and full player.
export function sleeveIndex(title) {
  let seed = 0
  for (const letter of title || '') seed = (seed * 31 + letter.codePointAt(0)) >>> 0
  return seed % 12
}
