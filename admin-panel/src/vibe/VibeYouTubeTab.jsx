import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Plus,
  RefreshCw,
  ShieldCheck,
  Video,
} from 'lucide-react'
import { createVibeYouTubeTrack, formatDurationMs, getVibeImportJobs, lookupVibeYouTubeMetadata } from './vibeAdminApi'
import VibeYouTubeBatchPanel from './VibeYouTubeBatchPanel'

const CARD_CLS = 'rounded-2xl border border-white/10 bg-[#0f1114] p-4 md:p-5'
const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/60'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-black hover:bg-amber-400 transition disabled:opacity-50 cursor-pointer'
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition disabled:opacity-50 cursor-pointer'

const YOUTUBE_ID_RE = /^[A-Za-z0-9_-]{11}$/
const ALLOWED_YT_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
])
const SHORT_YT_HOSTS = new Set(['youtu.be', 'www.youtu.be'])

const LICENSE_OPTIONS = [
  { value: 'original', label: 'Original / Direct Commercial License', defaultUrl: '', defaultVersion: '1.0' },
  { value: 'cc0', label: 'CC0 1.0 (Public Domain Dedication)', defaultUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', defaultVersion: '1.0' },
  { value: 'pdm', label: 'Public Domain Mark (PDM 1.0)', defaultUrl: 'https://creativecommons.org/publicdomain/mark/1.0/', defaultVersion: '1.0' },
  { value: 'cc-by', label: 'CC BY 4.0 (Attribution required)', defaultUrl: 'https://creativecommons.org/licenses/by/4.0/', defaultVersion: '4.0' },
]

const REGION_OPTIONS = [
  { value: 'indian_independent', label: 'Indian Indie' },
  { value: 'instrumental', label: 'Indian Instrumental' },
  { value: 'indian_folk', label: 'Regional Folk' },
  { value: 'lofi', label: 'Lo-Fi' },
  { value: 'relaxing', label: 'Relaxing' },
  { value: 'classical', label: 'Classical' },
  { value: 'electronic', label: 'Electronic' },
  { value: 'international', label: 'International' },
  { value: 'other', label: 'Other' },
]

function extractYouTubeVideoId(raw) {
  const cleaned = String(raw || '').trim()
  if (!cleaned) return null
  if (YOUTUBE_ID_RE.test(cleaned)) return cleaned
  try {
    const parsed = new URL(cleaned)
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) return null
    const host = parsed.hostname.toLowerCase()
    const path = parsed.pathname || ''
    if (SHORT_YT_HOSTS.has(host)) {
      const seg = path.replace(/^\//, '')
      return !seg.includes('/') && YOUTUBE_ID_RE.test(seg) ? seg : null
    }
    if (ALLOWED_YT_HOSTS.has(host)) {
      if (path === '/watch') {
        const vals = parsed.searchParams.getAll('v')
        return vals.length === 1 && YOUTUBE_ID_RE.test(vals[0]) ? vals[0] : null
      }
      for (const prefix of ['/embed/', '/shorts/', '/live/']) {
        if (path.startsWith(prefix)) {
          const seg = path.slice(prefix.length)
          return !seg.includes('/') && YOUTUBE_ID_RE.test(seg) ? seg : null
        }
      }
    }
  } catch {
    return null
  }
  return null
}

function parseDurationInputMs(raw) {
  const text = String(raw || '').trim()
  if (!text) return { value: undefined, valid: true }
  if (/^\d+$/.test(text)) {
    const secs = Number(text)
    if (Number.isInteger(secs) && secs >= 0 && secs <= 6 * 3600) {
      return { value: secs * 1000, valid: true }
    }
    return { value: undefined, valid: false }
  }
  const match = /^(?:(\d{1,2}):)?([0-5]?\d):([0-5]\d)$/.exec(text)
  if (!match) return { value: undefined, valid: false }
  const hours = Number(match[1] || 0)
  const mins = Number(match[2] || 0)
  const secs = Number(match[3] || 0)
  const totalSec = hours * 3600 + mins * 60 + secs
  if (totalSec > 6 * 3600) return { value: undefined, valid: false }
  return { value: totalSec * 1000, valid: true }
}

const LANG_LABELS = {
  hi: 'Hindi',
  en: 'English',
  pa: 'Punjabi',
  ta: 'Tamil',
  te: 'Telugu',
  bn: 'Bengali',
  mr: 'Marathi',
  gu: 'Gujarati',
  ur: 'Urdu',
  kn: 'Kannada',
  ml: 'Malayalam',
  or: 'Odia',
  as: 'Assamese',
  es: 'Spanish',
  fr: 'French',
  de: 'German',
  ja: 'Japanese',
  ko: 'Korean',
}

function formatLanguageLabel(raw) {
  const cleaned = String(raw || '').trim()
  if (!cleaned) return ''
  const base = cleaned.split('-')[0].toLowerCase()
  return LANG_LABELS[base] || cleaned
}

function countTags(raw) {
  const seen = new Set()
  String(raw || '')
    .split(/[,;\n]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .forEach((t) => seen.add(t.toLowerCase()))
  return seen.size
}

function getLicensePreset(code) {
  return LICENSE_OPTIONS.find((item) => item.value === code) || LICENSE_OPTIONS[0]
}

export default function VibeYouTubeTab({
  canImport,
  categories,
  importsEnabled = true,
  onCreated,
  onNavigateTab,
  onNotify,
}) {
  const [sourceInput, setSourceInput] = useState('')
  const [title, setTitle] = useState('')
  const [artistName, setArtistName] = useState('')
  const [albumTitle, setAlbumTitle] = useState('')
  const [durationInput, setDurationInput] = useState('')
  const [rightsHolder, setRightsHolder] = useState('')
  const [categorySlug, setCategorySlug] = useState('')
  const [regionTag, setRegionTag] = useState('other')
  const [genre, setGenre] = useState('')
  const [mood, setMood] = useState('')
  const [language, setLanguage] = useState('')
  const [coverUrl, setCoverUrl] = useState('')
  const [description, setDescription] = useState('')
  const [searchTags, setSearchTags] = useState('')

  const [licenseCode, setLicenseCode] = useState('original')
  const [licenseVersion, setLicenseVersion] = useState('1.0')
  const [licenseUrl, setLicenseUrl] = useState('')
  const [sourceLandingUrl, setSourceLandingUrl] = useState('')
  const [attributionText, setAttributionText] = useState('')
  const [rightsNotes, setRightsNotes] = useState('')
  const [compositionConfirmed, setCompositionConfirmed] = useState(false)
  const [recordingConfirmed, setRecordingConfirmed] = useState(false)

  const [submitting, setSubmitting] = useState(false)
  const [lookingUp, setLookingUp] = useState(false)
  const [apiMeta, setApiMeta] = useState(null)
  const [lookupError, setLookupError] = useState('')
  const [createdResult, setCreatedResult] = useState(null)
  const [recentEntries, setRecentEntries] = useState([])
  const [loadingJobs, setLoadingJobs] = useState(false)
  const [entryMode, setEntryMode] = useState('single') // 'single' | 'batch'
  const lastAutoLookupIdRef = useRef('')
  const lookupSeqRef = useRef(0)

  const videoId = useMemo(() => extractYouTubeVideoId(sourceInput), [sourceInput])
  const tagCount = useMemo(() => countTags(searchTags), [searchTags])
  const embedSrc = videoId ? `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&playsinline=1` : ''
  const parsedDuration = useMemo(() => parseDurationInputMs(durationInput), [durationInput])

  const loadRecentEntries = async () => {
    setLoadingJobs(true)
    const res = await getVibeImportJobs({ page: 1, limit: 40 })
    setLoadingJobs(false)
    if (res.success) {
      const ytJobs = (res.data?.jobs || []).filter((j) => j.provider === 'youtube')
      setRecentEntries(ytJobs.slice(0, 15))
    }
  }

  useEffect(() => {
    loadRecentEntries()
  }, [])

  const resetForm = () => {
    setSourceInput('')
    setTitle('')
    setArtistName('')
    setAlbumTitle('')
    setDurationInput('')
    setRightsHolder('')
    setGenre('')
    setMood('')
    setLanguage('')
    setCoverUrl('')
    setDescription('')
    setSearchTags('')
    setLicenseCode('original')
    setLicenseVersion('1.0')
    setLicenseUrl('')
    setSourceLandingUrl('')
    setAttributionText('')
    setRightsNotes('')
    setCompositionConfirmed(false)
    setRecordingConfirmed(false)
    setApiMeta(null)
    setLookupError('')
    setCreatedResult(null)
    lastAutoLookupIdRef.current = ''
    lookupSeqRef.current += 1
    setLookingUp(false)
  }

  const applyFetchedMetadata = (targetVideoId, meta) => {
    setApiMeta(meta)
    const nextTitle = meta.title || ''
    const nextChannel = meta.channel_title || ''
    if (nextTitle) setTitle((prev) => (prev.trim() ? prev : nextTitle))
    if (nextChannel) setArtistName((prev) => (prev.trim() ? prev : nextChannel))
    if (typeof meta.duration_ms === 'number' && meta.duration_ms > 0) {
      setDurationInput((prev) => (prev.trim() ? prev : String(Math.round(meta.duration_ms / 1000))))
    }
    if (meta.thumbnail_url) setCoverUrl((prev) => (prev.trim() ? prev : meta.thumbnail_url))
    if (meta.default_language) {
      const langLabel = formatLanguageLabel(meta.default_language)
      if (langLabel) setLanguage((prev) => (prev.trim() ? prev : langLabel))
    }
    if (meta.description) setDescription((prev) => (prev.trim() ? prev : meta.description))
    if (Array.isArray(meta.tags) && meta.tags.length > 0) {
      const joined = meta.tags.join(', ')
      setSearchTags((prev) => (prev.trim() ? prev : joined))
    }
    if (nextChannel) setRightsHolder((prev) => (prev.trim() ? prev : nextChannel))
    if (targetVideoId) {
      setSourceLandingUrl((prev) => (prev.trim() ? prev : `https://www.youtube.com/watch?v=${targetVideoId}`))
    }
    if (nextTitle && nextChannel) {
      setAttributionText((prev) => (prev.trim() ? prev : `${nextTitle} — ${nextChannel} (YouTube)`))
    }
    const noteParts = []
    if (nextChannel) noteParts.push(`Channel: ${nextChannel}`)
    if (meta.yt_license) noteParts.push(`YouTube license: ${meta.yt_license}`)
    if (noteParts.length > 0) {
      const autoNote = noteParts.join(' · ')
      setRightsNotes((prev) => (prev.trim() ? prev : autoNote))
    }
    if (meta.classification_matched && meta.suggested_region_tag) {
      setRegionTag((prev) => (prev === 'other' || prev === 'auto' ? meta.suggested_region_tag : prev))
      if (meta.suggested_category_slug) {
        setCategorySlug((prev) => (prev || meta.suggested_category_slug))
      }
      if (meta.suggested_genre) {
        setGenre((prev) => (prev.trim() ? prev : meta.suggested_genre))
      }
      if (meta.suggested_mood) {
        setMood((prev) => (prev.trim() ? prev : meta.suggested_mood))
      }
    }
  }

  const handleLookupMetadata = async (targetId = videoId, { silent = false } = {}) => {
    if (!canImport || !targetId) return
    const seq = ++lookupSeqRef.current
    setLookingUp(true)
    setLookupError('')
    const res = await lookupVibeYouTubeMetadata({ video_id: targetId })
    if (lookupSeqRef.current !== seq) return
    setLookingUp(false)
    if (!res.success || !res.data) {
      setApiMeta(null)
      setLookupError(res.error || 'Could not fetch metadata from YouTube API.')
      return
    }
    applyFetchedMetadata(targetId, res.data)
    if (!silent) {
      onNotify?.('success', res.data.cached ? 'Loaded cached YouTube metadata.' : 'Fetched metadata, description & tags from YouTube.')
    }
  }

  useEffect(() => {
    lookupSeqRef.current += 1
    setLookingUp(false)
    if (!videoId || !canImport || lastAutoLookupIdRef.current === videoId) return
    const timer = setTimeout(() => {
      lastAutoLookupIdRef.current = videoId
      handleLookupMetadata(videoId, { silent: true })
    }, 450)
    return () => clearTimeout(timer)
  }, [canImport, videoId]) // eslint-disable-line react-hooks/exhaustive-deps

  const handleLicenseChange = (nextCode) => {
    const preset = getLicensePreset(nextCode)
    setLicenseCode(nextCode)
    setLicenseVersion(preset.defaultVersion)
    setLicenseUrl(preset.defaultUrl)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!canImport) {
      onNotify?.('error', 'Your role does not have vibe.import permission.')
      return
    }
    if (!importsEnabled) {
      onNotify?.('error', 'Music additions are currently paused in Vibe Settings.')
      return
    }
    if (!videoId) {
      onNotify?.('error', 'Enter a valid HTTPS YouTube URL or 11-character video ID.')
      return
    }
    if (!title.trim() || !artistName.trim()) {
      onNotify?.('error', 'Track title and artist name are required.')
      return
    }
    if (!parsedDuration.valid) {
      onNotify?.('error', 'Duration must be seconds (e.g. 210) or mm:ss / hh:mm:ss (max 6 hours).')
      return
    }

    const payload = {
      video_id: videoId,
      title: title.trim(),
      artist_name: artistName.trim(),
      rights_holder: rightsHolder.trim() || artistName.trim(),
      region_tag: regionTag,
      license_code: licenseCode,
      license_version: licenseVersion.trim() || '1.0',
      composition_confirmed: compositionConfirmed,
      recording_confirmed: recordingConfirmed,
    }
    if (albumTitle.trim()) payload.album_title = albumTitle.trim()
    if (categorySlug) payload.category_slug = categorySlug
    if (genre.trim()) payload.genre = genre.trim()
    if (mood.trim()) payload.mood = mood.trim()
    if (language.trim()) payload.language = language.trim()
    if (coverUrl.trim()) payload.cover_url = coverUrl.trim()
    if (description.trim()) payload.description = description.trim()
    if (searchTags.trim()) payload.search_tags = searchTags.trim()
    if (parsedDuration.value !== undefined) payload.duration_ms = parsedDuration.value
    if (licenseUrl.trim()) payload.license_url = licenseUrl.trim()
    if (sourceLandingUrl.trim()) payload.source_landing_url = sourceLandingUrl.trim()
    if (attributionText.trim()) payload.attribution_text = attributionText.trim()
    if (rightsNotes.trim()) payload.rights_notes = rightsNotes.trim()

    setSubmitting(true)
    const res = await createVibeYouTubeTrack(payload)
    setSubmitting(false)

    if (!res.success) {
      onNotify?.('error', res.error || 'Could not save YouTube track entry.')
      loadRecentEntries()
      return
    }

    setCreatedResult(res.data)
    onNotify?.('success', 'YouTube track added as Pending Review. Verify dual rights before publishing.')
    loadRecentEntries()
    onCreated?.()
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-white/10 bg-[#0f1114] p-2">
        <button
          type="button"
          className={entryMode === 'single' ? BTN_PRIMARY : BTN_SECONDARY}
          onClick={() => setEntryMode('single')}
        >
          <Video className="w-3.5 h-3.5" /> Single Track
        </button>
        <button
          type="button"
          className={entryMode === 'batch' ? BTN_PRIMARY : BTN_SECONDARY}
          onClick={() => setEntryMode('batch')}
        >
          <Plus className="w-3.5 h-3.5" /> Batch Import (Playlist / Links, up to 500)
        </button>
      </div>

      {entryMode === 'batch' ? (
        <VibeYouTubeBatchPanel
          canImport={canImport}
          categories={categories}
          regionOptions={REGION_OPTIONS}
          licenseOptions={LICENSE_OPTIONS}
          importsEnabled={importsEnabled}
          onCreated={onCreated}
          onNavigateTab={onNavigateTab}
          onNotify={onNotify}
          onRefreshJobs={loadRecentEntries}
        />
      ) : (
      <div className={CARD_CLS}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-white">Add YouTube Track</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Registers a reference to an official YouTube embed only — <strong>no audio or video is downloaded, extracted, or proxied</strong>.
              Every entry starts as <strong>Pending Review / Unverified</strong> and stays hidden from legacy clients and while <code>music_youtube</code> is OFF.
            </p>
          </div>
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-300">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> Reference only · Manual verification
          </span>
        </div>

        {!canImport && (
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Your admin role does not include <code>vibe.import</code> permission.</span>
          </div>
        )}

        {!importsEnabled && (
          <div className="mt-4 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>Music imports and additions are currently paused in <strong>Vibe Settings</strong>.</span>
          </div>
        )}

        {createdResult && (
          <div className="mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-black text-emerald-200">Added: {createdResult.title}</p>
                <p className="text-xs text-emerald-300/90 mt-0.5">
                  Video ID: <span className="font-mono">{createdResult.video_id}</span> · Duration: {formatDurationMs(createdResult.duration_ms)} · Status: <strong>Pending Review</strong> · License: <strong>Unverified</strong>
                </p>
                <p className="text-[11px] text-slate-400 font-mono mt-1 truncate">Track ID: {createdResult.track_id}</p>
              </div>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={BTN_PRIMARY} onClick={() => onNavigateTab?.('licenses')}>
                <ShieldCheck className="w-3.5 h-3.5" /> Verify License Now
              </button>
              <button type="button" className={BTN_SECONDARY} onClick={() => onNavigateTab?.('tracks')}>
                View in Tracks
              </button>
              <button type="button" className={BTN_SECONDARY} onClick={resetForm}>
                Add Another
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          <div className="space-y-3 rounded-2xl border border-white/10 bg-[#0a0c0f] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-black uppercase tracking-wider text-amber-400" htmlFor="vibe-yt-source">
                YouTube URL or 11-Character Video ID *
              </label>
              {videoId && (
                <a
                  className="inline-flex items-center gap-1 text-[11px] text-amber-400 hover:underline"
                  href={`https://www.youtube.com/watch?v=${videoId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Open on YouTube <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                id="vibe-yt-source"
                className={INPUT_CLS}
                required
                maxLength={500}
                value={sourceInput}
                onChange={(e) => {
                  setSourceInput(e.target.value)
                  setApiMeta(null)
                  setLookupError('')
                }}
                placeholder="https://www.youtube.com/watch?v=dQw4w9WgXcQ or dQw4w9WgXcQ"
                disabled={submitting || !canImport}
              />
              <button
                type="button"
                className={`${BTN_SECONDARY} shrink-0`}
                onClick={() => handleLookupMetadata(videoId, { silent: false })}
                disabled={lookingUp || submitting || !canImport || !videoId}
              >
                <RefreshCw className={`w-3.5 h-3.5 ${lookingUp ? 'animate-spin' : ''}`} />
                {lookingUp ? 'Checking…' : 'Fetch Details'}
              </button>
            </div>
            {lookupError && (
              <p className="text-xs text-amber-300" role="alert">
                {lookupError} — you can still fill fields manually if the video is embeddable.
              </p>
            )}
            {apiMeta && (
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] text-emerald-200 space-y-1">
                <p className="font-bold">
                  API Check: {apiMeta.privacy_status || 'unknown'} · {apiMeta.embeddable ? 'Embeddable' : 'Embed unknown'}
                  {apiMeta.yt_license ? ` · YouTube license: ${apiMeta.yt_license}` : ''}
                  {Array.isArray(apiMeta.tags) ? ` · ${apiMeta.tags.length} tags` : ''}
                  {apiMeta.cached ? ' · cached' : ''}
                </p>
                {apiMeta.region_restricted && (
                  <p className="text-amber-300">
                    Region restrictions reported
                    {apiMeta.blocked_regions?.length ? ` (blocked: ${apiMeta.blocked_regions.slice(0, 8).join(', ')})` : ''}
                    {apiMeta.allowed_regions?.length ? ` (allowed: ${apiMeta.allowed_regions.slice(0, 8).join(', ')})` : ''}.
                  </p>
                )}
                {apiMeta.age_restricted && <p className="text-amber-300">Age-restricted video — may require YouTube sign-in.</p>}
                {apiMeta.live_broadcast_content && apiMeta.live_broadcast_content !== 'none' && (
                  <p className="text-amber-300">Broadcast state: {apiMeta.live_broadcast_content}.</p>
                )}
                <p className="text-slate-300">API check does not verify commercial or dual rights.</p>
              </div>
            )}
            {sourceInput.trim() && !videoId && (
              <p className="text-xs text-rose-300" role="alert">
                Enter an exact 11-character YouTube video ID or a standard HTTPS watch, embed, shorts, live, or youtu.be link.
              </p>
            )}
            {videoId ? (
              <div className="space-y-2 pt-1">
                <p className="text-[11px] text-slate-400">
                  Normalized ID: <code className="text-amber-300">{videoId}</code> · Official privacy-enhanced embed preview
                </p>
                <div className="aspect-video w-full max-w-xl min-w-[200px] min-h-[220px] overflow-hidden rounded-xl border border-white/10 bg-black">
                  <iframe
                    src={embedSrc}
                    title={`YouTube preview for ${videoId}`}
                    className="h-full w-full"
                    loading="lazy"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                  />
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <Video className="w-4 h-4 shrink-0" />
                <span>Paste a valid YouTube URL or ID to preview the official iframe before saving.</span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Track Title *</label>
              <input className={INPUT_CLS} required maxLength={180} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Track title" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Artist Name *</label>
              <input className={INPUT_CLS} required maxLength={140} value={artistName} onChange={(e) => setArtistName(e.target.value)} placeholder="Artist / channel owner" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Duration (mm:ss or seconds)</label>
              <input className={INPUT_CLS} maxLength={12} value={durationInput} onChange={(e) => setDurationInput(e.target.value)} placeholder="e.g. 3:45 or 225" disabled={submitting || !canImport} />
              {!parsedDuration.valid && <p className="mt-1 text-[11px] text-rose-300">Use seconds or mm:ss / hh:mm:ss (max 6h).</p>}
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Album (optional)</label>
              <input className={INPUT_CLS} maxLength={140} value={albumTitle} onChange={(e) => setAlbumTitle(e.target.value)} placeholder="Album or release name" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Category</label>
              <select className={INPUT_CLS} value={categorySlug} onChange={(e) => setCategorySlug(e.target.value)} disabled={submitting || !canImport}>
                <option value="">(auto by style tag)</option>
                {(categories || []).map((c) => (
                  <option key={c.slug} value={c.slug}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Style / Region Tag</label>
              <select className={INPUT_CLS} value={regionTag} onChange={(e) => setRegionTag(e.target.value)} disabled={submitting || !canImport}>
                {REGION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Genre</label>
              <input className={INPUT_CLS} maxLength={40} value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="e.g. Lo-Fi, Acoustic, Classical" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Mood</label>
              <input className={INPUT_CLS} maxLength={40} value={mood} onChange={(e) => setMood(e.target.value)} placeholder="e.g. Calm, Focus, Happy" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Language</label>
              <input className={INPUT_CLS} maxLength={40} value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. Instrumental, Hindi, English" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Artwork HTTPS URL (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={coverUrl} onChange={(e) => setCoverUrl(e.target.value)} placeholder="https://..." disabled={submitting || !canImport} />
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0a0c0f] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-black uppercase tracking-wider text-amber-400">Search Metadata (Auto-filled from YouTube)</p>
              <span className="text-[11px] text-slate-500">Used for search matching only — never auto-verifies rights</span>
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] font-bold text-slate-400" htmlFor="vibe-yt-tags">Search Tags (comma-separated)</label>
                <span className="text-[11px] text-slate-500 tabular-nums">{tagCount} / 30 tags</span>
              </div>
              <input
                id="vibe-yt-tags"
                className={INPUT_CLS}
                maxLength={1000}
                value={searchTags}
                onChange={(e) => setSearchTags(e.target.value)}
                placeholder="e.g. hindi, lofi, lyrics, acoustic, 7alfaaz"
                disabled={submitting || !canImport}
              />
            </div>
            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="block text-[11px] font-bold text-slate-400" htmlFor="vibe-yt-description">Description (for search matching)</label>
                <span className="text-[11px] text-slate-500 tabular-nums">{description.length} / 2000</span>
              </div>
              <textarea
                id="vibe-yt-description"
                rows={4}
                className={INPUT_CLS}
                maxLength={2000}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Auto-filled from YouTube video description when available"
                disabled={submitting || !canImport}
              />
            </div>
          </div>

          <div className="rounded-2xl border border-white/10 bg-[#0a0c0f] p-4 space-y-3">
            <p className="text-xs font-black uppercase tracking-wider text-amber-400">Rights &amp; License Metadata (Not Auto-Verified)</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">License Type</label>
                <select className={INPUT_CLS} value={licenseCode} onChange={(e) => handleLicenseChange(e.target.value)} disabled={submitting || !canImport}>
                  {LICENSE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Rights Holder</label>
                <input className={INPUT_CLS} maxLength={140} value={rightsHolder} onChange={(e) => setRightsHolder(e.target.value)} placeholder="Defaults to Artist Name" disabled={submitting || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">License URL (HTTPS, optional)</label>
                <input className={INPUT_CLS} maxLength={400} value={licenseUrl} onChange={(e) => setLicenseUrl(e.target.value)} placeholder="https://..." disabled={submitting || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Source / Proof URL (optional)</label>
                <input className={INPUT_CLS} maxLength={400} value={sourceLandingUrl} onChange={(e) => setSourceLandingUrl(e.target.value)} placeholder="Defaults to canonical watch URL" disabled={submitting || !canImport} />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Attribution Text (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={attributionText} onChange={(e) => setAttributionText(e.target.value)} placeholder="Credit shown with the track" disabled={submitting || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Verification Notes (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={rightsNotes} onChange={(e) => setRightsNotes(e.target.value)} placeholder="Document license source for reviewer" disabled={submitting || !canImport} />
            </div>
            <div className="space-y-2 pt-1 text-xs text-slate-200">
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={compositionConfirmed} onChange={(e) => setCompositionConfirmed(e.target.checked)} disabled={submitting || !canImport} />
                <span>Note: I reviewed <strong>composition</strong> rights for this YouTube video (still requires separate admin verification).</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={recordingConfirmed} onChange={(e) => setRecordingConfirmed(e.target.checked)} disabled={submitting || !canImport} />
                <span>Note: I reviewed <strong>recording</strong> &amp; embeddability permissions (still requires separate admin verification).</span>
              </label>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              Entries always start as <strong>Pending Review / Unverified</strong>. Publishing requires separate dual-rights verification.
            </p>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button type="button" className={BTN_SECONDARY} disabled={submitting} onClick={resetForm}>
                Reset
              </button>
              <button
                type="submit"
                className={BTN_PRIMARY}
                disabled={submitting || !canImport || !importsEnabled || !videoId || !parsedDuration.valid}
              >
                <Plus className="w-3.5 h-3.5" />
                {submitting ? 'Saving…' : 'Add YouTube to Pending Review'}
              </button>
            </div>
          </div>
        </form>
      </div>
      )}

      <div className={CARD_CLS}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-black text-white">Recent YouTube Entries ({recentEntries.length})</h4>
          <button type="button" className={`${BTN_SECONDARY} shrink-0`} onClick={loadRecentEntries} disabled={loadingJobs}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingJobs ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400">
                <th className="py-2 pr-3">Track / Video ID</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {recentEntries.map((job) => (
                <tr key={job.id}>
                  <td className="py-2.5 pr-3">
                    <p className="font-bold text-white">{job.track_title || job.provider_track_id}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{job.provider_track_id}</p>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-200">{String(job.state || '').replace(/_/g, ' ')}</td>
                  <td className="py-2.5 text-rose-300 max-w-xs truncate">{job.error_message || '—'}</td>
                </tr>
              ))}
              {recentEntries.length === 0 && (
                <tr><td colSpan={3} className="py-6 text-center text-slate-500">No YouTube entries yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
