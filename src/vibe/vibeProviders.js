// Stable values double as request dependencies and cache keys. An omitted
// provider list retains the original audio protocol for older backends.
const mixed = Object.freeze(['b2', 'youtube'])
const video = Object.freeze(['youtube'])
const audio = Object.freeze(['b2'])
const none = Object.freeze([])

export function vibeProviders(flags, audioOnly = false) {
  if (flags?.vibe_youtube_only) return !audioOnly && flags.music_youtube ? video : none
  if (audioOnly) return audio
  return flags?.music_youtube ? mixed : undefined
}

export function acceptsTrack(providers, track) {
  const provider = track?.playback_provider || 'b2'
  return Boolean(track && (providers === undefined ? provider === 'b2' : providers.includes(provider)))
}
