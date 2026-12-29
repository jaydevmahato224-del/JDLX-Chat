import { useEffect, useState } from 'react'
import { ChevronRight, MoreHorizontal, Play, Search } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import VibeArtwork from './VibeArtwork'
import { fetchVibeTracks } from './vibeApi'
import { supportsYouTubeUse } from './socialCore'

const tags = { fresh: 'fresh', chilling: 'chill', sleepy: 'relaxing', busy: 'focus', energetic: 'energetic',
  stressed: 'calm', need_space: 'lofi', happy: 'happy', low: 'relaxing', celebrating: 'dance', vibing: 'groove' }

export default function TrackPicker({ use, mood, choose, light, favourites, together, busy, onPlay }) {
  const [onlyLyrics, setOnlyLyrics] = useState(false)
  const lyrics = Boolean(together && onlyLyrics)
  const [query, setQuery] = useState('')
  const [page, setPage] = useState(1)
  const [result, setResult] = useState({})
  const [reload, setReload] = useState(0)
  const youtubeEnabled = useChatStore(s => Boolean(s.featureFlags?.music_youtube))
  const youtubeSupportedForUse = supportsYouTubeUse(use)
  const tag = !query && mood && (tags[mood.mood_key] || mood.mood_key)
  useEffect(() => {
    const ctrl = new AbortController()
    setResult({})
    const timer = setTimeout(async () => {
      try {
        const data = await fetchVibeTracks({
          q: query,
          use,
          lyrics,
          recommend: tag,
          ids: favourites,
          providers: youtubeEnabled && youtubeSupportedForUse ? ['b2', 'youtube'] : undefined,
          limit: 12,
          page,
          signal: ctrl.signal,
        })
        if (!ctrl.signal.aborted) setResult(data)
      } catch (e) {
        if (!ctrl.signal.aborted) setResult({ error: e.message })
      }
    }, query ? 280 : 0)
    return () => { clearTimeout(timer); ctrl.abort() }
  }, [use, query, page, tag, reload, favourites, lyrics, youtubeEnabled, youtubeSupportedForUse])
  return <div className="vs-picker vs-theme" data-theme={light ? 'light' : 'dark'}>
    <label className="vs-field"><Search size={17} /><input type="search" placeholder="Search music" aria-label="Search music"
      value={query} onChange={e => { setQuery(e.target.value); setPage(1) }} /></label>
    {together && <label className="vt-option"><input type="checkbox" checked={lyrics}
      onChange={e => { setOnlyLyrics(e.target.checked); setPage(1) }} /> Only songs with synced lyrics</label>}
    {tag && <div className="vs-label">{mood.emoji} For {mood.label} · {tag} first</div>}
    {result.error ? <button type="button" className="vs-link" onClick={() => setReload(n => n+1)}>{result.error} · Retry</button>
      : !result.tracks ? <small role="status">Finding music…</small> : !result.tracks.length
        ? use === 'listen' && !query && page === 1
          ? <div className="vt-empty" role="status">
            <strong>{lyrics ? 'No songs with synced lyrics yet' : 'No songs approved for shared listening yet'}</strong>
            <small>{lyrics ? 'You can still listen together without lyrics.' : 'Songs will appear here when they’re approved for listening together.'}</small>
            <button type="button" className="vs-link" onClick={() => lyrics ? setOnlyLyrics(false) : setReload(n => n+1)}>
              {lyrics ? 'Show all eligible songs' : 'Check again'}
            </button>
          </div>
          : <small role="status">No matching songs available for this use.</small> : result.tracks.map(t =>
          <div key={t.id} className="vs-row">
            <button type="button" className="vs-option" disabled={busy}
              onClick={() => onPlay ? onPlay(t, result.tracks) : choose(t)}>
              <VibeArtwork size="mini" title={t.title} src={t.cover_url} />
              <span className="vs-copy"><strong>{t.title}</strong><small>{t.artist_name}{t.mood && ' · ' + t.mood}</small></span>
              {onPlay ? <Play size={16} /> : <ChevronRight size={16} />}
            </button>
            {onPlay && <button type="button" className="vs-icon" disabled={busy}
              aria-label={`More actions for ${t.title}`} onClick={() => choose(t)}><MoreHorizontal size={19} /></button>}
          </div>)}
    <div className="vs-row">
      {page > 1 && <button type="button" className="vs-link" onClick={() => setPage(page-1)}>Previous</button>}
      {result.tracks?.length === 12 && <button type="button" className="vs-link" onClick={() => setPage(page+1)}>More songs</button>}
    </div>
  </div>
}
