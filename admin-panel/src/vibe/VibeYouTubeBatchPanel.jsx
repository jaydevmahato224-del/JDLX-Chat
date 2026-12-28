import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  ListPlus,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Square,
  Upload,
} from 'lucide-react'
import {
  createVibeYouTubeBatch,
  formatDurationMs,
  lookupVibeYouTubeBatch,
} from './vibeAdminApi'

const CARD_CLS = 'rounded-2xl border border-white/10 bg-[#0f1114] p-4 md:p-5'
const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/60'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-black hover:bg-amber-400 transition disabled:opacity-50 cursor-pointer'
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition disabled:opacity-50 cursor-pointer'

const SAVE_CHUNK_SIZE = 50

export default function VibeYouTubeBatchPanel({
  canImport,
  categories,
  regionOptions,
  licenseOptions,
  importsEnabled = true,
  onCreated,
  onNavigateTab,
  onNotify,
  onRefreshJobs,
}) {
  const [sourceMode, setSourceMode] = useState('playlist') // 'playlist' | 'links'
  const [playlistUrl, setPlaylistUrl] = useState('')
  const [maxItems, setMaxItems] = useState(500)
  const [rawLinks, setRawLinks] = useState('')

  const [categorySlug, setCategorySlug] = useState('')
  const [regionTag, setRegionTag] = useState('auto')
  const [genre, setGenre] = useState('')
  const [mood, setMood] = useState('')
  const [language, setLanguage] = useState('')
  const [licenseCode, setLicenseCode] = useState('original')
  const [rightsNotes, setRightsNotes] = useState('')

  const [fetching, setFetching] = useState(false)
  const [preview, setPreview] = useState(null) // { items, duplicates, skipped, stats, api_configured }
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [filterText, setFilterText] = useState('')
  const [saving, setSaving] = useState(false)
  const [progress, setProgress] = useState({ done: 0, total: 0 })
  const [saveSummary, setSaveSummary] = useState(null)
  const cancelRef = useRef(false)

  const items = preview?.items || []
  const filteredItems = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return items
    return items.filter((it) =>
      String(it.title || '').toLowerCase().includes(q)
      || String(it.artist_name || '').toLowerCase().includes(q)
      || String(it.video_id || '').toLowerCase().includes(q)
    )
  }, [items, filterText])

  const selectedList = useMemo(
    () => items.filter((it) => selectedIds.has(it.video_id)),
    [items, selectedIds]
  )

  const handleFetchPreview = async (e) => {
    e.preventDefault()
    if (!canImport) {
      onNotify?.('error', 'Your role does not have vibe.import permission.')
      return
    }
    const payload = sourceMode === 'playlist'
      ? { playlist_url: playlistUrl.trim(), max_items: Number(maxItems) || 500 }
      : { raw_text: rawLinks }

    if (sourceMode === 'playlist' && !playlistUrl.trim()) {
      onNotify?.('error', 'Paste a YouTube playlist HTTPS URL or playlist ID.')
      return
    }
    if (sourceMode === 'links' && !rawLinks.trim()) {
      onNotify?.('error', 'Paste one or more YouTube links or 11-character video IDs.')
      return
    }

    setFetching(true)
    setSaveSummary(null)
    const res = await lookupVibeYouTubeBatch(payload)
    setFetching(false)
    if (!res.success || !res.data) {
      onNotify?.('error', res.error || 'Could not fetch YouTube batch preview.')
      return
    }
    const nextItems = Array.isArray(res.data.items) ? res.data.items : []
    setPreview(res.data)
    setSelectedIds(new Set(nextItems.map((it) => it.video_id)))
    setFilterText('')
    if (nextItems.length > 0) {
      onNotify?.(
        'success',
        `Loaded ${nextItems.length} ready track${nextItems.length === 1 ? '' : 's'} (${res.data.stats?.duplicates || 0} duplicates, ${res.data.stats?.skipped || 0} skipped).`
      )
    } else {
      onNotify?.('info', 'No new ready videos found (check duplicates or skipped reasons below).')
    }
  }

  const updateRowField = (videoId, key, value) => {
    setPreview((prev) => {
      if (!prev) return prev
      return {
        ...prev,
        items: prev.items.map((it) => (it.video_id === videoId ? { ...it, [key]: value } : it)),
      }
    })
  }

  const toggleRow = (videoId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(videoId)) next.delete(videoId)
      else next.add(videoId)
      return next
    })
  }

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      filteredItems.forEach((it) => next.add(it.video_id))
      return next
    })
  }

  const clearSelection = () => {
    setSelectedIds(new Set())
  }

  const handleSaveBatch = async () => {
    if (!canImport) {
      onNotify?.('error', 'Your role does not have vibe.import permission.')
      return
    }
    if (!importsEnabled) {
      onNotify?.('error', 'Music imports are currently paused in Vibe Settings.')
      return
    }
    const validSelected = selectedList.filter((it) => String(it.title || '').trim() && String(it.artist_name || it.channel_title || '').trim())
    const missingMeta = selectedList.length - validSelected.length
    if (validSelected.length === 0) {
      onNotify?.('error', 'Selected items need both title and artist name before saving.')
      return
    }

    const defaults = {
      region_tag: regionTag,
      license_code: licenseCode,
    }
    if (categorySlug) defaults.category_slug = categorySlug
    if (genre.trim()) defaults.genre = genre.trim()
    if (mood.trim()) defaults.mood = mood.trim()
    if (language.trim()) defaults.language = language.trim()
    if (rightsNotes.trim()) defaults.rights_notes = rightsNotes.trim()

    cancelRef.current = false
    setSaving(true)
    setSaveSummary(null)
    setProgress({ done: 0, total: validSelected.length })

    let addedCount = 0
    let duplicateCount = 0
    let failedCount = missingMeta
    const addedIds = new Set()
    const failedMessages = []

    for (let offset = 0; offset < validSelected.length; offset += SAVE_CHUNK_SIZE) {
      if (cancelRef.current) break
      const chunk = validSelected.slice(offset, offset + SAVE_CHUNK_SIZE).map((it) => ({
        video_id: it.video_id,
        title: String(it.title || '').trim(),
        artist_name: String(it.artist_name || it.channel_title || '').trim(),
        channel_title: it.channel_title || undefined,
        duration_ms: typeof it.duration_ms === 'number' ? it.duration_ms : undefined,
        thumbnail_url: it.thumbnail_url || undefined,
        description: it.description || undefined,
        tags: Array.isArray(it.tags) ? it.tags : undefined,
        category_id: it.category_id || undefined,
        language: it.language || undefined,
        api_status: it.api_status || 'not_checked',
        privacy_status: it.privacy_status || undefined,
        embeddable: typeof it.embeddable === 'boolean' ? it.embeddable : undefined,
        region_restricted: Boolean(it.region_restricted),
        blocked_regions: Array.isArray(it.blocked_regions) ? it.blocked_regions : undefined,
        allowed_regions: Array.isArray(it.allowed_regions) ? it.allowed_regions : undefined,
        age_restricted: Boolean(it.age_restricted),
        made_for_kids: Boolean(it.made_for_kids),
        licensed_content: Boolean(it.licensed_content),
        yt_license: it.yt_license || undefined,
      }))

      const res = await createVibeYouTubeBatch({ items: chunk, defaults })
      if (!res.success || !res.data) {
        failedCount += chunk.length
        failedMessages.push(res.error || 'Chunk failed.')
      } else {
        addedCount += Number(res.data.summary?.added_count || 0)
        duplicateCount += Number(res.data.summary?.duplicate_count || 0)
        failedCount += Number(res.data.summary?.failed_count || 0)
        for (const a of res.data.added || []) addedIds.add(a.video_id)
        for (const f of res.data.failed || []) {
          if (failedMessages.length < 5) failedMessages.push(`${f.video_id || 'row'}: ${f.message}`)
        }
      }
      setProgress({ done: Math.min(offset + chunk.length, validSelected.length), total: validSelected.length })
    }

    setSaving(false)
    setSaveSummary({
      addedCount,
      duplicateCount,
      failedCount,
      cancelled: cancelRef.current,
      failedMessages,
    })
    if (addedIds.size > 0) {
      setPreview((prev) => (prev ? { ...prev, items: prev.items.filter((it) => !addedIds.has(it.video_id)) } : prev))
      setSelectedIds((prev) => {
        const next = new Set(prev)
        addedIds.forEach((id) => next.delete(id))
        return next
      })
      onCreated?.()
      onRefreshJobs?.()
    }
    onNotify?.(
      addedCount > 0 ? 'success' : 'info',
      `Batch complete: ${addedCount} added to Pending Review, ${duplicateCount} duplicates skipped, ${failedCount} failed.`
    )
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-white">Batch Import from YouTube</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Import up to <strong>500 videos</strong> at once from a YouTube playlist or pasted links using official YouTube Data API batching (<strong>~1 quota unit per 50 songs</strong>).
              Every track enters <strong>Pending Review / Unverified</strong> — you verify rights &amp; publish manually.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 text-[11px] font-bold text-sky-300">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> Manual verify · No audio download
          </span>
        </div>

        <form onSubmit={handleFetchPreview} className="mt-4 space-y-4">
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={sourceMode === 'playlist' ? BTN_PRIMARY : BTN_SECONDARY}
              onClick={() => setSourceMode('playlist')}
              disabled={fetching || saving}
            >
              <ListPlus className="w-3.5 h-3.5" /> Playlist URL (up to 500)
            </button>
            <button
              type="button"
              className={sourceMode === 'links' ? BTN_PRIMARY : BTN_SECONDARY}
              onClick={() => setSourceMode('links')}
              disabled={fetching || saving}
            >
              <Upload className="w-3.5 h-3.5" /> Paste Multiple Links / IDs
            </button>
          </div>

          {sourceMode === 'playlist' ? (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_140px] gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1" htmlFor="vibe-yt-playlist">
                  YouTube Playlist URL or ID *
                </label>
                <input
                  id="vibe-yt-playlist"
                  className={INPUT_CLS}
                  value={playlistUrl}
                  onChange={(e) => setPlaylistUrl(e.target.value)}
                  placeholder="https://www.youtube.com/playlist?list=PL... or PL..."
                  maxLength={500}
                  disabled={fetching || saving || !canImport}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1" htmlFor="vibe-yt-max">
                  Max Songs
                </label>
                <input
                  id="vibe-yt-max"
                  type="number"
                  min={1}
                  max={500}
                  className={INPUT_CLS}
                  value={maxItems}
                  onChange={(e) => setMaxItems(Math.max(1, Math.min(500, Number(e.target.value) || 500)))}
                  disabled={fetching || saving || !canImport}
                />
              </div>
            </div>
          ) : (
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1" htmlFor="vibe-yt-links">
                Paste YouTube URLs or 11-Character Video IDs (one per line, or comma-separated, max 500)
              </label>
              <textarea
                id="vibe-yt-links"
                rows={6}
                className={`${INPUT_CLS} font-mono text-xs`}
                value={rawLinks}
                onChange={(e) => setRawLinks(e.target.value)}
                placeholder={'https://www.youtube.com/watch?v=dQw4w9WgXcQ\nhttps://youtu.be/aB3_-9xYz01\nZz987654321'}
                disabled={fetching || saving || !canImport}
              />
            </div>
          )}

          <div className="rounded-2xl border border-white/10 bg-[#0a0c0f] p-4 space-y-3">
            <p className="text-xs font-black uppercase tracking-wider text-amber-400">
              Defaults Applied to Every Track in This Batch
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Category</label>
                <select className={INPUT_CLS} value={categorySlug} onChange={(e) => setCategorySlug(e.target.value)} disabled={saving || !canImport}>
                  <option value="">(auto by style tag)</option>
                  {(categories || []).map((c) => (
                    <option key={c.slug} value={c.slug}>{c.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Style / Region Tag</label>
                <select className={INPUT_CLS} value={regionTag} onChange={(e) => setRegionTag(e.target.value)} disabled={saving || !canImport}>
                  <option value="auto">Auto-detect from YouTube metadata (Recommended)</option>
                  {regionOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">License Type (still unverified)</label>
                <select className={INPUT_CLS} value={licenseCode} onChange={(e) => setLicenseCode(e.target.value)} disabled={saving || !canImport}>
                  {licenseOptions.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Genre (optional)</label>
                <input className={INPUT_CLS} maxLength={40} value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="e.g. Lo-Fi, Punjabi, Bollywood" disabled={saving || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Mood (optional)</label>
                <input className={INPUT_CLS} maxLength={40} value={mood} onChange={(e) => setMood(e.target.value)} placeholder="e.g. Chill, Party, Focus" disabled={saving || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Language (fallback)</label>
                <input className={INPUT_CLS} maxLength={40} value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. Hindi, Punjabi, English" disabled={saving || !canImport} />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Batch Verification Notes (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={rightsNotes} onChange={(e) => setRightsNotes(e.target.value)} placeholder="Source playlist / notes for reviewer" disabled={saving || !canImport} />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button type="submit" className={BTN_PRIMARY} disabled={fetching || saving || !canImport}>
              {fetching ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
              {fetching ? 'Fetching from YouTube…' : 'Fetch Preview'}
            </button>
          </div>
        </form>
      </div>

      {saveSummary && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2.5">
          <div className="flex items-start gap-2">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-200 space-y-1">
              <p className="font-black text-sm">
                {saveSummary.cancelled ? 'Batch paused — saved so far' : 'Batch import finished'}
              </p>
              <p>
                Added to Pending Review: <strong>{saveSummary.addedCount}</strong> · Duplicates skipped: <strong>{saveSummary.duplicateCount}</strong> · Failed: <strong>{saveSummary.failedCount}</strong>
              </p>
              {saveSummary.failedMessages.length > 0 && (
                <p className="text-amber-300">{saveSummary.failedMessages.join(' | ')}</p>
              )}
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={BTN_PRIMARY} onClick={() => onNavigateTab?.('licenses')}>
              <ShieldCheck className="w-3.5 h-3.5" /> Verify Licenses Now
            </button>
            <button type="button" className={BTN_SECONDARY} onClick={() => onNavigateTab?.('tracks')}>
              View in Tracks
            </button>
          </div>
        </div>
      )}

      {preview && (
        <div className={CARD_CLS}>
          <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 font-bold text-emerald-300">
                Ready: {items.length}
              </span>
              <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-1 font-bold text-slate-300">
                Duplicates: {preview.stats?.duplicates || 0}
              </span>
              <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 font-bold text-amber-300">
                Skipped: {preview.stats?.skipped || 0}
              </span>
              <span className="rounded-full border border-sky-500/30 bg-sky-500/10 px-2.5 py-1 font-bold text-sky-300">
                API calls: {preview.stats?.api_calls || 0}
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                className={`${INPUT_CLS} !w-44 !py-1.5 text-xs`}
                placeholder="Filter preview…"
                value={filterText}
                onChange={(e) => setFilterText(e.target.value)}
              />
              <button type="button" className={BTN_SECONDARY} onClick={selectAllVisible} disabled={saving}>Select All</button>
              <button type="button" className={BTN_SECONDARY} onClick={clearSelection} disabled={saving}>Clear</button>
            </div>
          </div>

          {!preview.api_configured && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span><code>YOUTUBE_API_KEY</code> is not configured — fill Title &amp; Artist manually below before saving.</span>
            </div>
          )}

          {preview.stats?.quota_exceeded && (
            <div className="mb-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Daily YouTube API lookup cap reached partway through. Remaining items were skipped.</span>
            </div>
          )}

          {preview.stats?.truncated && (
            <div className="mb-3 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-xs text-sky-200">
              Playlist has more than {maxItems} videos (total reported: {preview.total_results || '500+'}). Loaded the first {preview.stats.requested}.
            </div>
          )}

          <div className="max-h-[420px] overflow-auto rounded-xl border border-white/10">
            <table className="w-full min-w-[640px] text-left text-xs">
              <thead className="sticky top-0 bg-[#14171c] text-slate-400 border-b border-white/10">
                <tr>
                  <th className="p-2.5 w-10">Pick</th>
                  <th className="p-2.5">Title</th>
                  <th className="p-2.5">Artist / Channel</th>
                  <th className="p-2.5 w-20">Time</th>
                  <th className="p-2.5 w-28">Checks</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {filteredItems.map((it) => {
                  const checked = selectedIds.has(it.video_id)
                  return (
                    <tr key={it.video_id} className={checked ? 'bg-amber-500/[0.04]' : 'opacity-65'}>
                      <td className="p-2.5 align-top">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRow(it.video_id)}
                          disabled={saving}
                          aria-label={`Select ${it.title || it.video_id}`}
                        />
                      </td>
                      <td className="p-2.5 align-top">
                        <div className="flex items-start gap-2">
                          {it.thumbnail_url && (
                            <img src={it.thumbnail_url} alt="" className="w-12 h-8 rounded object-cover shrink-0 bg-black" loading="lazy" />
                          )}
                          <div className="min-w-0 flex-1 space-y-1">
                            <input
                              className="w-full rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-slate-100 outline-none focus:border-amber-500/60"
                              value={it.title}
                              onChange={(e) => updateRowField(it.video_id, 'title', e.target.value)}
                              placeholder="Required title"
                              disabled={saving}
                            />
                            <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                              <span className="font-mono text-slate-500">{it.video_id}</span>
                              {it.language && <span className="rounded bg-white/5 px-1.5 py-0.5 text-slate-300">{it.language}</span>}
                              {Array.isArray(it.tags) && it.tags.length > 0 && (
                                <span className="rounded bg-sky-500/15 px-1.5 py-0.5 font-bold text-sky-300">{it.tags.length} tags</span>
                              )}
                              {it.description && (
                                <span className="rounded bg-emerald-500/10 px-1.5 py-0.5 font-bold text-emerald-300">Desc ✓</span>
                              )}
                              {it.classification_matched && it.classification_label && (
                                <span
                                  className="rounded bg-violet-500/20 border border-violet-400/30 px-1.5 py-0.5 font-bold text-violet-200"
                                  title={it.classification_reason ? `Detected via ${it.classification_reason}` : 'Auto-detected category'}
                                >
                                  → {it.classification_label}
                                </span>
                              )}
                            </div>
                            {((Array.isArray(it.tags) && it.tags.length > 0) || it.description) && (
                              <details className="text-[10px] text-slate-400 pt-0.5">
                                <summary className="cursor-pointer text-amber-300/90 hover:underline">Auto-filled details</summary>
                                <div className="mt-1 space-y-1 rounded-lg border border-white/10 bg-[#0a0c0f] p-2">
                                  {Array.isArray(it.tags) && it.tags.length > 0 && (
                                    <p><strong className="text-slate-200">Tags:</strong> {it.tags.slice(0, 15).join(', ')}{it.tags.length > 15 ? ` +${it.tags.length - 15}` : ''}</p>
                                  )}
                                  {it.description && (
                                    <p className="line-clamp-3 whitespace-pre-wrap"><strong className="text-slate-200">Desc:</strong> {it.description}</p>
                                  )}
                                </div>
                              </details>
                            )}
                          </div>
                        </div>
                      </td>
                      <td className="p-2.5 align-top">
                        <input
                          className="w-full rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-slate-100 outline-none focus:border-amber-500/60"
                          value={it.artist_name}
                          onChange={(e) => updateRowField(it.video_id, 'artist_name', e.target.value)}
                          placeholder="Required artist"
                          disabled={saving}
                        />
                      </td>
                      <td className="p-2.5 align-top tabular-nums text-slate-300">
                        {formatDurationMs(it.duration_ms)}
                      </td>
                      <td className="p-2.5 align-top space-y-1">
                        {it.api_status === 'verified' ? (
                          <span className="inline-block rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-bold text-emerald-300">Embed OK</span>
                        ) : (
                          <span className="inline-block rounded bg-slate-500/20 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">Manual</span>
                        )}
                        {it.region_restricted && <span className="block text-[10px] text-amber-300">Region limited</span>}
                        {it.age_restricted && <span className="block text-[10px] text-amber-300">Age gated</span>}
                        {it.live_broadcast_content && it.live_broadcast_content !== 'none' && (
                          <span className="block text-[10px] text-amber-300">{it.live_broadcast_content}</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
                {filteredItems.length === 0 && (
                  <tr><td colSpan={5} className="p-6 text-center text-slate-500">No items match this filter.</td></tr>
                )}
              </tbody>
            </table>
          </div>

          {saving && (
            <div className="mt-3 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-amber-300">
                <span>Saving to Pending Review… {progress.done} / {progress.total}</span>
                <button type="button" className="inline-flex items-center gap-1 text-rose-300 hover:underline cursor-pointer" onClick={() => { cancelRef.current = true }}>
                  <Square className="w-3 h-3" /> Stop after current chunk
                </button>
              </div>
              <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                <div
                  className="h-full bg-amber-400 transition-all duration-200"
                  style={{ width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%` }}
                />
              </div>
            </div>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              All selected entries start as <strong>Pending Review / Unverified</strong>. Verify &amp; publish manually after import.
            </p>
            <button
              type="button"
              className={BTN_PRIMARY}
              disabled={saving || !canImport || !importsEnabled || selectedList.length === 0}
              onClick={handleSaveBatch}
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListPlus className="w-3.5 h-3.5" />}
              {saving ? 'Saving batch…' : `Import Selected (${selectedList.length}) to Pending Review`}
            </button>
          </div>

          {preview.skipped?.length > 0 && (
            <details className="mt-4 rounded-xl border border-white/10 bg-[#0a0c0f] p-3 text-xs">
              <summary className="cursor-pointer font-bold text-amber-300">
                Skipped / Unavailable ({preview.skipped.length})
              </summary>
              <ul className="mt-2 space-y-1 text-slate-400 max-h-40 overflow-auto">
                {preview.skipped.slice(0, 100).map((sk, idx) => (
                  <li key={`${sk.input}-${idx}`} className="font-mono text-[11px]">
                    {sk.input}: <span className="text-amber-200">{sk.code}</span> — {sk.message}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </div>
  )
}
