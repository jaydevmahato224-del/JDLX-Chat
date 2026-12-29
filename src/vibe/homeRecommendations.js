import { isNonstopTrack } from './vibeHelpers.js'

const placeholders = new Set(['none', 'null', 'other', 'unknown', 'unknown artist', 'independent artist', 'various artists', 'n/a'])
const broadGenres = new Set(['music', 'songs', 'bollywood', 'indian', 'international', 'hindi', 'english', 'mixed'])

function clean(value) {
  const text = String(value || '').trim().toLowerCase().replace(/[-_‐‑–—\s]+/g, ' ')
  return placeholders.has(text) ? '' : text
}

// A broad category can contain very different sounds. Explicit style cues in
// a title (e.g. a rap version of a ballad) take priority over generic tags.
function styleOf(text) {
  if (/\b(hip ?hop|rap|rapper|trap|drill|phonk)\b|हिप हॉप|रैप/.test(text)) return 'rap'
  if (/\b(metal|hard rock|hardcore)\b/.test(text)) return 'heavy'
  if (/\b(edm|dubstep|techno|dj|club|dance|party|workout|bass boosted|energetic|energy|upbeat|high tempo)\b/.test(text)) return 'upbeat'
  if (/\b(soft|gentle|slow|slowed|lo ?fi|chill|calm|quiet|acoustic|soothing|relaxing|ambient|sleep|peaceful|meditation|mellow|romantic|soulful|unplugged|sukoon|sad|ballad)\b|सुकून|शांत/.test(text)) return 'gentle'
  return ''
}

function describe(track) {
  const genre = clean(track.genre)
  const mood = clean(track.mood)
  const category = clean(track.category_slug)
  const region = clean(track.region_tag)
  const title = clean(track.title)
  const style = styleOf([title, genre, mood, category, region].join(' '))
  const specific = !broadGenres.has(genre) ? genre : ''
  const titleGenre = title.match(/\b(lo ?fi|ghazal|sufi|classical|bhajan|folk|jazz|qawwali|instrumental)\b/)?.[0]
  return {
    track, genre: specific || titleGenre, mood, category, region, style,
    artist: clean(track.artist_name), language: clean(track.language),
    // The server ranks rather than filters on this hint. Always check each result below.
    hint: (specific && track.genre) || (mood && track.mood) || titleGenre || style || (region && track.region_tag),
  }
}

function clashes(a, b) {
  if (a.style === b.style) return false
  return Boolean((a.style && b.style) || a.style === 'rap' || b.style === 'rap')
}

function similarity(a, b) {
  if (clashes(a, b)) return 0
  const genre = a.genre && a.genre === b.genre
  const mood = a.mood && a.mood === b.mood
  const style = a.style && a.style === b.style
  // Neither a shared artist, language, nor a catalogue bucket establishes a match.
  if (!genre && !mood && !style) return 0
  if (!genre && a.genre && b.genre && !style) return 0
  if (!genre && !mood && style && a.style === 'upbeat') return 0
  return (genre ? 6 : 0) + (mood ? 4 : 0) + (style ? 4 : 0)
    + (a.artist && a.artist === b.artist ? 3 : 0)
    + (a.category && a.category === b.category ? 2 : 0)
    + (a.region && a.region === b.region ? 1 : 0)
    + (a.language && a.language === b.language ? 1 : 0)
}

export function relatedHint(track) {
  return describe(track).hint
}

export function relatedTracks(track, candidates) {
  const seed = describe(track)
  const seen = new Set([track.id])
  const matches = []
  for (const candidate of candidates) {
    if (seen.has(candidate.id)) continue
    seen.add(candidate.id)
    const score = similarity(seed, describe(candidate))
    if (score) matches.push({ track: candidate, score })
  }
  return matches.sort((a, b) => b.score - a.score).map(match => match.track)
}

// Only currently available catalogue rows can provide listening signals.
// The history stores IDs and counts, never media URLs or a separate profile.
export function listeningProfile(plays, catalogue, resolved) {
  const available = new Map([...resolved, ...catalogue].map(track => [track.id, track]))
  const heard = new Set()
  const listens = []
  const hints = new Map()
  plays.forEach(({ id, plays: count }, index) => {
    heard.add(id)
    const track = available.get(id)
    if (!track) return
    // Newest first, with diminishing returns for repeated listens.
    const strength = (1 + Math.log2(Math.min(count, 32))) / (1 + index / 10)
    const seed = describe(track)
    listens.push({ seed, strength })
  })
  // Let a listener change mood. Older plays still rank compatible songs,
  // but one old rap play shouldn't fill out a current acoustic session.
  const latest = listens[0]?.seed
  const active = latest?.style ? listens.filter(({ seed }) => !clashes(latest, seed)) : listens
  for (const { seed, strength } of active) {
    if (seed.hint) hints.set(seed.hint, (hints.get(seed.hint) || 0) + strength)
  }
  const hint = [...hints].sort((a, b) => b[1] - a[1])[0]?.[0]
  return { heard, listens, active, hint }
}

export function homeSections(catalogue, extra, profile, selection) {
  const { heard, listens, active } = profile
  const latest = listens[0]?.seed
  const seen = new Set(heard)
  const ranked = []
  for (const track of [...catalogue, ...extra]) {
    if (seen.has(track.id) || isNonstopTrack(track)) continue
    seen.add(track.id)
    const candidate = describe(track)
    if (latest?.style && clashes(latest, candidate)) continue
    const score = active.reduce((sum, { seed, strength }) => sum + strength * similarity(seed, candidate), 0)
    if (!listens.length || score > 0) ranked.push({ track, score })
  }
  ranked.sort((a, b) => b.score - a.score || Number(!!b.track.is_featured) - Number(!!a.track.is_featured))
  const replays = [...listens].sort((a, b) => b.strength - a.strength).map(item => item.seed.track)

  // Give both rows strong matches. In a tiny catalogue prefer a familiar
  // track over padding a personal row with unrelated popular releases.
  const candidates = ranked.map(item => item.track)
  if (candidates.length < 2) {
    const familiar = replays.filter(track => !isNonstopTrack(track) &&
      (track.id === latest.track.id || similarity(latest, describe(track)) > 0))
    candidates.push(...familiar.slice(0, 2 - candidates.length))
  }
  const count = candidates.length >= 10 ? Math.min(14, candidates.length - 2) : candidates.length
  const leading = candidates.slice(0, count)
  const suggested = leading.filter((_, index) => index % 2 === 0 || index >= 12)
  const picks = leading.filter((_, index) => index % 2 === 1 && index < 12)
  const remaining = candidates.slice(count)

  // Recording a play moves the song into history immediately. Keep its pause
  // control in the spot the listener just tapped while it is still current.
  const selected = selection && replays.find(track => track.id === selection.id)
  if (selected && !leading.includes(selected)) {
    const target = selection.shelf === 'picks' ? picks : suggested
    target.splice(selection.index, 0, selected)
    if (target.length > (target === picks ? 6 : 8)) remaining.unshift(target.pop())
  }

  const used = new Set([...suggested, ...picks].map(track => track.id))
  const again = replays.filter(track => !used.has(track.id)).slice(0, 8)
  const recent = latest?.track
  const related = recent ? relatedTracks(recent, remaining) : []
  const rows = [
    { id: 'suggested', title: 'Suggested Songs', tracks: suggested,
      subtitle: listens.length ? 'Based on your listening history' : 'Featured and new on Vibe' },
    { id: 'picks', title: 'Top Picks', tracks: picks },
    { id: 'again', title: 'Play It Again', tracks: again },
    related.length >= 2
      ? { id: 'related', title: 'More like ' + recent.title, tracks: related.slice(0, 8) }
      : { id: 'discover', title: heard.size ? 'New to You' : 'Discover More', tracks: remaining.slice(0, 8) },
  ]
  return rows.filter(row => row.tracks.length)
}
