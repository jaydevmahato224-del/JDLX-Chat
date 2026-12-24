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
  return [...tracks.filter(track => track.is_featured), ...tracks.filter(track => !track.is_featured)].slice(0, 5)
}

// Use the same visual identity across the catalogue, queue and full player.
export function sleeveIndex(title) {
  let seed = 0
  for (const letter of title || '') seed = (seed * 31 + letter.codePointAt(0)) >>> 0
  return seed % 12
}
