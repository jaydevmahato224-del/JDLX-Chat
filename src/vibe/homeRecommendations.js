import { isNonstopTrack } from './vibeHelpers.js'

const placeholders = new Set(['none', 'null', 'other', 'unknown', 'unknown artist', 'independent artist', 'various artists', 'n/a', 'untitled track'])
const broadGenres = new Set(['music', 'song', 'songs', 'bollywood', 'indian', 'international', 'hindi', 'english', 'mixed', 'general'])

function clean(value) {
  const text = String(value || '').trim().toLowerCase().replace(/[-_‐‑–—\s]+/g, ' ')
  return placeholders.has(text) ? '' : text
}

// Check the actual version before trusting broad or auto-assigned tags.
function styleOf(text) {
  if (/\b(hip[ ./]?hop|rap|rapper|rapping|trap|drill|phonk|dhh)\b|हिप ?हॉप|रैप/.test(text)) return 'rap'
  if (/\b(metal|hard rock|hardcore|aggressive|heavy metal|metalcore)\b/.test(text)) return 'heavy'
  if (/\b(edm|dubstep|techno|dj|club|dance|party|workout|bass boosted|hard bass|energetic|energy|upbeat|high tempo|trance|bhangra|garba)\b|डीजे|पार्टी/.test(text)) return 'upbeat'
  if (/\b(soft|gentle|slow|slowed|lo ?fi|chill|chilled|calm|quiet|acoustic|soothing|relaxing|ambient|sleep|peaceful|meditation|mellow|romantic|romance|soulful|unplugged|sukoon|sad|ballad|heartbreak|ghazal|lullaby|love song)\b|सुकून|शांत|ग़?ज़?ल/.test(text)) return 'gentle'
  return ''
}

// An uploader may be a record label with thousands of unrelated songs.
function artistName(value) {
  const name = clean(value).replace(/ topic$/, '')
  return /\b(records?|entertainment|music|studios?|vevo|t series|youtube)\b/.test(name) ? '' : name
}

// Some video imports list the label as artist and have no genre or mood.
// Match complete credit names, never individual words from a song title.
function titleCredits(title) {
  return String(title || '').split('|').slice(1).flatMap(part => part.split(/[,;&]/))
    .map(artistName).filter(name => /^[\p{L}\p{M}]+(?: [\p{L}\p{M}]+){1,2}$/u.test(name)
      && !/\b(full|hd|new|official|song|songs|video|audio|lyrics|lyric|lyrical|version|hits|remix|bollywood|hindi)\b/.test(name))
}

function describe(track) {
  const genre = clean(track.genre)
  const rawMood = clean(track.mood)
  const mood = broadGenres.has(rawMood) ? '' : rawMood
  const category = clean(track.category_slug)
  const region = clean(track.region_tag)
  const title = clean(track.title)
  const artist = clean(track.artist_name).replace(/ topic$/, '')
  const album = clean(track.album_title || title.match(/\bfrom ["“]([^"”]+)["”]/)?.[1])
  const credits = titleCredits(track.title)
  const specific = broadGenres.has(genre) ? '' : genre
  const titleGenre = title.match(/\b(lo ?fi|ghazal|sufi|classical|bhajan|folk|jazz|qawwali|instrumental|acoustic|unplugged|slowed|romantic|rap|hip ?hop|sad)\b/)?.[0]
  const inferred = titleGenre || [category, region].find(value =>
    /^(lo ?fi|classical|instrumental|relaxing|ghazal|jazz|sufi|indian folk)$/.test(value))
  // A library category can cover several sounds. Treat it as a fallback,
  // so a quiet acoustic version in a dance collection stays acoustic.
  const style = styleOf([title, genre, mood].join(' ')) || styleOf([category, region].join(' '))
  const slowed = /\b(slowed|reverb)\b/.test(title)
  const lofi = slowed || /\blo ?fi\b/.test([title, genre, mood, category].join(' '))
  // The catalogue's recommend parameter ranks mood, genre and region only.
  // For untagged uploads use its indexed text search or managed category.
  const recommend = (specific && track.genre) || (mood && track.mood) ||
    (region && (styleOf(region) || inferred === region) && track.region_tag)
  const categorySlug = !recommend && (styleOf(category) || inferred === category) ? track.category_slug : ''
  const cue = title.match(/\b(soft|calm|chill|soothing|gentle|ambient|sleep|dance|party|dj)\b/)?.[0]
  const q = titleGenre || cue || album || artistName(artist) || credits[0]
  // Ranking only by a broad genre can bury the relevant mood beyond the
  // first pages. Ask the catalogue to surface that mood when it is known.
  const rankBy = style && styleOf(mood) === style && !styleOf(genre) ? track.mood : recommend
  const query = rankBy ? { recommend: rankBy } : categorySlug ? { categorySlug } : q ? { q } :
    style ? { recommend: style } : null
  return {
    track, genre: specific || inferred, mood, category, region, style, artist, album, credits, slowed, lofi,
    language: clean(track.language),
    hint: recommend || categorySlug || q || style,
    query,
  }
}

function clashes(a, b) {
  if (a.style === b.style) return false
  return Boolean((a.style && b.style) || a.style === 'rap' || b.style === 'rap')
}

function similarity(a, b) {
  if (clashes(a, b)) return 0
  // Slowed edits are often auto-tagged Chill. They are not evidence of
  // a preference for the original singer or the original recording.
  if (b.slowed && !a.lofi) return 0
  const genre = a.genre && a.genre === b.genre
  const mood = a.mood && a.mood === b.mood
  const style = a.style && a.style === b.style
  const album = a.album && a.album === b.album
  const sameChannel = a.artist && a.artist === b.artist
  const artist = sameChannel && artistName(a.artist)
  const credit = a.credits.some(name => name === b.artist || b.credits.includes(name)) || b.credits.includes(a.artist)
  if (a.style !== b.style && !album && !credit && !artist) return 0
  // A shared language, label or catalogue bucket is never enough. With
  // missing tags, prefer the same album or artist only for comparable tracks.
  if (!genre && !mood && !style) {
    if (a.style || b.style || (a.genre && b.genre) || (a.mood && b.mood)) return 0
    if (!album && !credit && !artist) return 0
  }
  if (!genre && a.genre && b.genre && !style) return 0
  if (!genre && !mood && style && a.style === 'upbeat') return 0
  return (genre ? 6 : 0) + (mood ? 4 : 0) + (style ? 4 : 0)
    + (artist ? 3 : sameChannel ? 0.5 : 0) + (album ? 4 : 0) + (credit ? 4 : 0)
    + (a.lofi && b.lofi ? 3 : 0)
    + (a.category && a.category === b.category ? 2 : 0)
    + (a.region && a.region === b.region ? 1 : 0)
    + (a.language && a.language === b.language ? 1 : 0)
}

export function relatedHint(track) {
  return describe(track).hint
}

export function relatedQuery(track) {
  return describe(track).query
}

export function recording(track) {
  return track.youtube_video_id ? 'video:' + track.youtube_video_id : track.id
}

export function relatedTracks(track, candidates) {
  const seed = describe(track)
  const seen = new Set([recording(track)])
  const matches = []
  for (const candidate of candidates) {
    if (!candidate?.id || candidate.id === track.id || candidate.social ||
        isNonstopTrack(candidate) !== isNonstopTrack(track) || seen.has(recording(candidate))) continue
    const score = similarity(seed, describe(candidate))
    if (score) {
      seen.add(recording(candidate))
      matches.push({ track: candidate, score })
    }
  }
  return matches.sort((a, b) => b.score - a.score).map(match => match.track)
}

// Selecting a related song is a Play Next action, even if that recording
// already appears earlier or later in the queue. Preserve Previous and every
// pending choice. Suggest a short continuation only when there isn't one.
export function relatedQueue({ queue, currentIndex }, selected, matches) {
  const selectedKey = recording(selected)
  const keep = item => item.id !== selected.id && recording(item) !== selectedKey
  const before = queue.slice(0, currentIndex + 1).filter(keep)
  const pending = queue.slice(currentIndex + 1).filter(keep)
  const played = new Set(before.map(recording))
  const compatible = new Set(relatedTracks(selected, pending).map(recording))
  const follow = compatible.size ? pending.filter(item => compatible.has(recording(item))) :
    relatedTracks(selected, matches).filter(item => !played.has(recording(item))).slice(0, 6)
  return [...before, selected, ...follow, ...pending.filter(item => !compatible.has(recording(item)))]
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
    const strength = (1 + Math.log2(Math.min(count, 32))) / (1 + index / 10)
    listens.push({ seed: describe(track), strength })
  })
  // A track without reliable tags must not erase the last known mood.
  const latest = listens[0]?.seed
  const mood = listens.find(({ seed }) => seed.style)?.seed
  const active = mood ? listens.filter(({ seed }) => !clashes(mood, seed)) : listens
  for (const { seed, strength } of active) {
    if (seed.hint) hints.set(seed.hint, (hints.get(seed.hint) || 0) + strength)
  }
  const hint = [...hints].sort((a, b) => b[1] - a[1])[0]?.[0]
  const primary = latest?.style && latest.query ? latest : active.find(({ seed }) => seed.hint === hint)?.seed
  // Ask for a small set of public catalogue terms. Listening counts and
  // the full history stay on the device. Old APIs still understand recommend.
  const frequent = [...active].sort((a, b) => b.strength - a.strength)
  const seeds = [primary, ...frequent.map(item => item.seed)].filter(Boolean)
  const terms = new Set()
  for (const seed of seeds) {
    for (const term of [seed.credits[0], artistName(seed.artist), seed.album, seed.query?.recommend,
      seed.query?.categorySlug, seed.query?.q, seed.genre, seed.mood]) {
      if (term && terms.size < 6) terms.add(term.trim().toLowerCase())
    }
    if (terms.size >= 6) break
  }
  const query = primary?.query && terms.size ? { recommend: primary.query.recommend, mix: [...terms] } : primary?.query
  const signature = active.slice(0, 8).map(({ seed }) => seed.track.id).join('|')
  return { heard, listens, active, mood, hint: primary?.hint, query, signature }
}

// Equal tags are common in bulk imports. Give each listening profile a
// repeatable ordering, independent of the order the server returned rows.
function tieBreaker(profile, track) {
  let n = 0
  for (const ch of profile.signature + '|' + recording(track)) n = Math.imul(31, n) + ch.charCodeAt(0) | 0
  return Math.imul(n ^ (n >>> 16), 0x9e3779b1) >>> 0
}

function preference(profile, candidate) {
  if (profile.mood && clashes(profile.mood, candidate)) return 0
  return profile.active.reduce((sum, { seed, strength }) => sum + strength * similarity(seed, candidate), 0)
}

// The selected music filter is local to Home. Only catalogue tags are sent
// with the request, never the listener's check-in or their personal note.
export const MUSIC_MOODS = [
  ['chill', 'Chill', ['chill', 'soft', 'acoustic', 'calm', 'relaxing', 'ambient']],
  ['lofi', 'Lo-Fi', ['lo-fi', 'lofi', 'slowed', 'reverb']],
  ['romantic', 'Romantic', ['romantic', 'romance', 'love', 'ishq', 'pyaar']],
  ['focus', 'Focus', ['focus', 'instrumental', 'study', 'piano', 'classical']],
  ['happy', 'Happy', ['happy', 'fresh', 'cheerful', 'feel good', 'joyful']],
  ['sad', 'Sad', ['sad', 'heartbreak', 'heartbroken', 'melancholy']],
  ['party', 'Party', ['dance', 'party', 'energy', 'energetic', 'dj', 'electronic']],
  ['rap', 'Hip-Hop', ['hip hop', 'hip-hop', 'rap', 'trap', 'drill']],
  ['heavy', 'Heavy', ['metal', 'hard rock', 'heavy', 'hardcore']],
].map(([id, label, mix]) => ({ id, label, query: { recommend: mix[0], mix } }))

const dailyMusic = {
  fresh: 'happy', happy: 'happy', celebrating: 'party', energetic: 'party', busy: 'focus',
  stressed: 'chill', sleepy: 'chill', chilling: 'chill', need_space: 'lofi', low: 'chill',
}

function musicMood(seed) {
  const text = [clean(seed.track.title), seed.mood, seed.genre].join(' ')
  if (seed.style === 'rap' || seed.style === 'heavy') return seed.style
  if (seed.style === 'upbeat' || /\b(electronic|groove)\b/.test(text)) return 'party'
  if (seed.lofi) return 'lofi'
  if (/\b(sad|heartbreak|heartbroken|melancholy)\b|दर्द|उदास/.test(text)) return 'sad'
  if (/\b(romantic|romance|love|ishq|pyaar|pyar)\b|इश्क|प्यार/.test(text)) return 'romantic'
  if (/\b(happy|fresh|cheerful|feel good|joyful)\b/.test(text)) return 'happy'
  if (/\b(focus|instrumental|study|piano|classical)\b/.test(text)) return 'focus'
  return seed.style === 'gentle' ? 'chill' : null
}

export function defaultMusicMood(profile, checkin, catalogue) {
  if (Object.hasOwn(dailyMusic, checkin)) return dailyMusic[checkin]
  for (const { seed } of profile.listens) {
    const mood = musicMood(seed)
    if (mood) return mood
  }
  for (const track of catalogue) {
    const mood = musicMood(describe(track))
    if (mood) return mood
  }
  return 'chill'
}

export function moodTracks(id, candidates, profile, visible) {
  const seen = new Set()
  const matches = []
  for (const track of candidates) {
    if (track.social || isNonstopTrack(track) || seen.has(recording(track))) continue
    seen.add(recording(track))
    const candidate = describe(track)
    if (musicMood(candidate) !== id) continue
    matches.push({
      track, shown: visible.has(recording(track)), heard: profile.heard.has(track.id),
      score: preference(profile, candidate), tie: tieBreaker(profile, track),
    })
  }
  return matches.sort((a, b) => a.shown - b.shown || a.heard - b.heard || b.score - a.score || a.tie - b.tie)
    .map(item => item.track)
}

// Explore includes every eligible recording. Mix each page separately so
// loading the next page never moves songs above the listener's scroll position.
export function exploreTracks(tracks, profile, pageSize = 24, firstBatch = pageSize) {
  const ordered = []
  while (ordered.length < tracks.length) {
    const offset = ordered.length
    const size = offset === 0 && firstBatch > 0 ? firstBatch : Math.max(1, pageSize)
    const page = tracks.slice(offset, offset + size).map(track => {
      const candidate = describe(track)
      return {
        track, artist: candidate.artist, genre: candidate.genre || candidate.category,
        score: preference(profile, candidate) * (profile.heard.has(track.id) ? 0.5 : 1),
        tie: tieBreaker(profile, track),
      }
    })
    const artists = new Map()
    const genres = new Map()
    const rank = (a, b) => b.score - a.score || Number(b.track.is_featured) - Number(a.track.is_featured) || a.tie - b.tie
    page.sort(rank)
    for (const item of page) {
      const repeats = artists.get(item.artist) || 0
      const similar = genres.get(item.genre) || 0
      item.round = repeats
      item.group = Math.floor(similar / 3)
      if (item.artist) artists.set(item.artist, repeats + 1)
      if (item.genre) genres.set(item.genre, similar + 1)
    }
    page.sort((a, b) => a.round - b.round || a.group - b.group || rank(a, b))
    ordered.push(...page.map(item => item.track))
  }
  return ordered
}

// A repeated artist can still rank highly, but a single upload batch
// shouldn't take every slot when comparable alternatives are available.
function choose(ranked, used, counts, score) {
  let best
  let value = -1
  for (const item of ranked) {
    if (used.has(recording(item.track))) continue
    const adjusted = score(item) / (1 + (counts.get(item.artist) || 0) * 0.28)
    if (adjusted > value) {
      best = item
      value = adjusted
    }
  }
  if (best.artist) counts.set(best.artist, (counts.get(best.artist) || 0) + 1)
  return best.track
}

export function homeSections(catalogue, extra, profile, selection) {
  const { heard, listens, active } = profile
  // A label and a region alone tell us nothing about the sound. Keep discovery
  // available until a play supplies a usable signal, and label it accordingly.
  const personalized = active.some(({ seed }) => seed.query)
  const latest = listens[0]?.seed
  const seen = new Set(listens.map(({ seed }) => recording(seed.track)))
  const ranked = []
  for (const track of [...catalogue, ...extra]) {
    if (track.social || heard.has(track.id) || seen.has(recording(track)) || isNonstopTrack(track)) continue
    seen.add(recording(track))
    const candidate = describe(track)
    const score = preference(profile, candidate)
    if (!personalized || score > 0) ranked.push({
      track, artist: candidate.artist, score, recent: latest ? similarity(latest, candidate) : 0,
      tie: personalized ? tieBreaker(profile, track) : 0,
    })
  }
  const featured = (a, b) => Number(!!b.track.is_featured) - Number(!!a.track.is_featured)
  // Suggestions favour the current song. Top Picks independently ranks
  // recurring preferences. Featured order is only used for cold starts.
  const tie = (a, b) => personalized ? a.tie - b.tie || a.track.id.localeCompare(b.track.id) : featured(a, b)
  const suggestions = [...ranked].sort((a, b) => (b.score + b.recent) - (a.score + a.recent) || tie(a, b))
  const favourites = [...ranked].sort((a, b) => b.score - a.score || tie(a, b))
  const replays = [...listens].sort((a, b) => b.strength - a.strength).map(item => item.seed.track)
  const count = ranked.length >= 10 ? Math.min(14, ranked.length - 2) : ranked.length
  const suggested = []
  const picks = []
  const used = new Set()
  const suggestionCounts = new Map()
  const pickCounts = new Map()
  const add = (target, track) => {
    used.add(recording(track))
    target.push(track)
  }
  for (let i = 0; i < count; i++) {
    const top = i % 2 === 1 && i < 12
    const best = top ? choose(favourites, used, pickCounts, item => item.score)
      : choose(suggestions, used, suggestionCounts, item => item.score + item.recent)
    add(top ? picks : suggested, best)
  }
  // In small catalogues use compatible replays before dropping a row.
  if (count < 2) {
    for (const track of replays) {
      if (used.size >= 2) break
      if (isNonstopTrack(track) || used.has(recording(track))) continue
      if (track.id === latest.track.id || similarity(latest, describe(track))) add(suggested.length ? picks : suggested, track)
    }
  }

  // Keep the current card in its original shelf when a play enters history.
  const selected = selection && replays.find(track => track.id === selection.id)
  if (selected && !used.has(recording(selected))) {
    const target = selection.shelf === 'picks' ? picks : suggested
    const limit = target === picks ? 6 : 8
    target.splice(Math.min(selection.index, limit - 1), 0, selected)
    used.add(recording(selected))
    if (target.length > limit) used.delete(recording(target.pop()))
  }

  const remaining = suggestions.map(item => item.track).filter(track => !used.has(recording(track)))
  const again = []
  for (const track of replays) {
    if (again.length >= 8) break
    if (!isNonstopTrack(track) && !used.has(recording(track))) add(again, track)
  }
  const recent = latest?.track
  const related = recent ? relatedTracks(recent, remaining) : []
  const first = new Set(suggested.map(recording))
  const allTracks = [...suggested, ...suggestions.map(item => item.track).filter(track => !first.has(recording(track)))]
  const rows = [
    { id: 'suggested', title: 'Suggested Songs', tracks: suggested, allTracks,
      subtitle: personalized ? 'Based on your listening history' : 'Featured and new on Vibe' },
    { id: 'picks', title: 'Top Picks', tracks: picks },
    { id: 'again', title: 'Play It Again', tracks: again },
    related.length >= 2
      ? { id: 'related', title: 'More like ' + recent.title, tracks: related.slice(0, 8) }
      : { id: 'discover', title: heard.size ? 'New to You' : 'Discover More', tracks: remaining.slice(0, 8) },
  ]
  return rows.filter(row => row.tracks.length)
}
