import { useEffect, useRef, useState } from 'react'
import {
  CheckCircle2,
  Download,
  ExternalLink,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Star,
  Trash2,
  Edit3,
  X,
  Database,
  HardDrive,
} from 'lucide-react'
import {
  deleteVibeTrack,
  formatBytes,
  formatDurationMs,
  getVibeImportJobs,
  getVibeOpenverseTrack,
  getVibeTracks,
  importVibeOpenverseTrack,
  previewVibeTrack,
  retryVibeImportJob,
  reviewVibeTrack,
  searchVibeOpenverse,
  updateVibeTrack,
  verifyVibeTrackLicense,
} from './vibeAdminApi'

const CARD_CLS = 'rounded-2xl border border-white/10 bg-[#0f1114] p-4 md:p-5'
const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/60'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-black text-black hover:bg-amber-400 transition disabled:opacity-50 cursor-pointer'
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition disabled:opacity-50 cursor-pointer'
const BTN_DANGER =
  'inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/20 transition disabled:opacity-50 cursor-pointer'

const STATUS_BADGE = {
  published: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  approved: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
  pending_review: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  rejected: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  archived: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
  verified: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  unverified: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  revoked: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
  awaiting_approval: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
  failed: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
}

function Badge({ value }) {
  const key = String(value || '').toLowerCase()
  return (
    <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_BADGE[key] || 'border-white/10 text-slate-300'}`}>
      {String(value || 'unknown').replace(/_/g, ' ')}
    </span>
  )
}

function StatCard({ label, value, hint, accent = 'text-white' }) {
  return (
    <div className={`${CARD_CLS} min-w-0`}>
      <p className="text-[11px] sm:text-xs font-bold uppercase tracking-wider text-slate-400 break-words">{label}</p>
      <p className={`mt-2 text-xl sm:text-2xl font-black tabular-nums break-words ${accent}`}>{value}</p>
      {hint && <p className="mt-1 text-[11px] text-slate-500 break-words">{hint}</p>}
    </div>
  )
}

// ── 1. Overview Tab ──
export function VibeOverviewTab({ overview, statusData, loading, onRefresh, onNavigateTab }) {
  const tracks = overview?.tracks || {}
  const streams = overview?.streams || {}
  const storage = overview?.storage || {}
  const ovQuota = statusData?.openverse?.quota || overview?.openverse?.quota || {}
  const dbOk = statusData?.database?.reachable
  const b2Ok = statusData?.backblaze_b2?.reachable

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-black text-white">Overview</h3>
          <p className="text-xs text-slate-400">Real database metrics only — clearly labeled measured vs estimated.</p>
        </div>
        <button type="button" className={BTN_SECONDARY} onClick={onRefresh} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <StatCard label="Total Tracks" value={tracks.total ?? '—'} hint="Measured (Vibe DB)" />
        <StatCard label="Published" value={tracks.published ?? '—'} hint="Live & verified" accent="text-emerald-400" />
        <StatCard label="Pending Review" value={tracks.pending_review ?? '—'} hint="Needs rights check" accent="text-amber-400" />
        <StatCard label="Rejected" value={tracks.rejected ?? '—'} hint="Blocked / revoked" accent="text-rose-400" />
        <StatCard label="Stream URLs Issued" value={streams.total_stream_urls_issued ?? '—'} hint="Estimated plays (no personal ID)" />
        <StatCard label="Audio Storage" value={formatBytes(storage.audio_bytes_measured)} hint="Measured (DB object sizes)" />
        <StatCard label="Bandwidth Today" value={formatBytes(streams.estimated_bandwidth_today_bytes)} hint="Estimated (URL issuance)" />
        <StatCard
          label="Openverse Quota"
          value={ovQuota.last_rate_headers?.['x-ratelimit-available-anon_search'] ?? `${overview?.openverse?.cached_searches_today ?? 0}/${ovQuota.local_daily_search_cap ?? 8}`}
          hint={`Mode: ${ovQuota.mode || 'anonymous'} (cached in Turso)`}
        />
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={CARD_CLS}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <Database className="w-5 h-5 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">Vibe Turso Database</p>
                <p className="text-xs text-slate-400 break-words">Isolated from JDLX Chat DB</p>
              </div>
            </div>
            <Badge value={dbOk === true ? 'verified' : dbOk === false ? 'failed' : 'unverified'} />
          </div>
        </div>

        <div className={CARD_CLS}>
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <HardDrive className="w-5 h-5 shrink-0 text-amber-400" />
              <div className="min-w-0">
                <p className="text-sm font-bold text-white">Private Backblaze B2</p>
                <p className="text-xs text-slate-400 break-words">
                  {statusData?.backblaze_b2?.bucket || 'jdlx-vibe-audio'} ({statusData?.backblaze_b2?.region || 'eu-central-003'})
                </p>
              </div>
            </div>
            <Badge value={b2Ok === true ? 'verified' : b2Ok === false ? 'failed' : 'unverified'} />
          </div>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} onClick={() => onNavigateTab('upload')}>Upload Music</button>
        <button type="button" className={BTN_SECONDARY} onClick={() => onNavigateTab('discover')}>Discover CC0 Music</button>
        <button type="button" className={BTN_SECONDARY} onClick={() => onNavigateTab('licenses')}>Verify Licenses</button>
        <button type="button" className={BTN_SECONDARY} onClick={() => onNavigateTab('tracks')}>Manage Tracks</button>
      </div>
    </div>
  )
}

// ── 2. Discover Music Tab ──
export function VibeDiscoverTab({ canImport, categories, onImported, onNotify }) {
  const [query, setQuery] = useState('')
  const [preset, setPreset] = useState('indian_independent')
  const [source, setSource] = useState('')
  const [minDur, setMinDur] = useState('30')
  const [maxDur, setMaxDur] = useState('')
  const [loading, setLoading] = useState(false)
  const [results, setResults] = useState([])
  const [metaInfo, setMetaInfo] = useState(null)
  const [selectedDetail, setSelectedDetail] = useState(null)
  const [importingId, setImportingId] = useState(null)
  const [targetRegion, setTargetRegion] = useState('instrumental')
  const [targetCategory, setTargetCategory] = useState('desi-instrumental')

  const runSearch = async () => {
    setLoading(true)
    const res = await searchVibeOpenverse({
      q: query.trim() || undefined,
      preset: query.trim() ? undefined : preset,
      source: source || undefined,
      min_duration_s: minDur || undefined,
      max_duration_s: maxDur || undefined,
      page: 1,
      page_size: 10,
    })
    setLoading(false)
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    setResults(res.data?.results || [])
    setMetaInfo(res.data)
  }

  const handleInspect = async (oid) => {
    const res = await getVibeOpenverseTrack(oid)
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    setSelectedDetail(res.data)
  }

  const handleImport = async (oid) => {
    setImportingId(oid)
    const res = await importVibeOpenverseTrack({
      openverse_id: oid,
      region_tag: targetRegion,
      category_slug: targetCategory || undefined,
    })
    setImportingId(null)
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    onNotify('success', 'Track imported as Pending Review. Verify both composition and recording rights before publishing.')
    onImported?.()
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <h3 className="text-lg font-black text-white">Discover Music (Openverse CC0 / Public Domain)</h3>
        <p className="text-xs text-slate-400 mt-0.5">
          Searches are cached in Turso to protect Openverse&apos;s anonymous 10/day search limit. Provider labels alone never mark tracks verified.
        </p>

        <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
          <input
            className={`${INPUT_CLS} lg:col-span-2`}
            placeholder="Track name, artist, or style (leave empty to use preset)"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <select className={INPUT_CLS} value={preset} onChange={(e) => setPreset(e.target.value)}>
            <option value="indian_independent">Preset: Indian Instrumental</option>
            <option value="indian_folk">Preset: Indian Folk</option>
            <option value="instrumental">Preset: Flute / Sitar / Tabla</option>
            <option value="relaxing">Preset: Relaxing Tanpura / Ambient</option>
          </select>
          <select className={INPUT_CLS} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">All Sources</option>
            <option value="freesound">Freesound</option>
            <option value="jamendo">Jamendo</option>
          </select>
          <button type="button" className={BTN_PRIMARY} onClick={runSearch} disabled={loading || !canImport}>
            <Search className="w-3.5 h-3.5" /> {loading ? 'Searching…' : 'Search'}
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center gap-2.5 text-xs text-slate-400">
          <label className="flex items-center gap-1.5">
            Min sec
            <input type="number" inputMode="numeric" className="w-16 rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-white" value={minDur} onChange={(e) => setMinDur(e.target.value)} />
          </label>
          <label className="flex items-center gap-1.5">
            Max sec
            <input type="number" inputMode="numeric" className="w-16 rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-white" value={maxDur} onChange={(e) => setMaxDur(e.target.value)} />
          </label>
          <label className="flex min-w-0 max-w-full items-center gap-1.5">
            Import tag
            <select className="min-w-0 max-w-[calc(100%-5rem)] rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-white" value={targetRegion} onChange={(e) => setTargetRegion(e.target.value)}>
              <option value="instrumental">instrumental</option>
              <option value="indian_independent">indian_independent</option>
              <option value="indian_folk">indian_folk</option>
              <option value="relaxing">relaxing</option>
              <option value="lofi">lofi</option>
              <option value="classical">classical</option>
              <option value="electronic">electronic</option>
              <option value="international">international</option>
            </select>
          </label>
          <label className="flex min-w-0 max-w-full items-center gap-1.5">
            Category
            <select className="min-w-0 max-w-[calc(100%-5rem)] rounded-lg border border-white/10 bg-[#0a0c0f] px-2 py-1 text-xs text-white" value={targetCategory} onChange={(e) => setTargetCategory(e.target.value)}>
              <option value="">(none)</option>
              {(categories || []).map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>
          </label>
          {metaInfo && (
            <span className="ml-auto text-[11px] text-amber-300">
              {metaInfo.cached ? 'Served from Turso cache' : 'Live Openverse hit'} · {metaInfo.result_count} total
            </span>
          )}
        </div>
      </div>

      {!canImport && (
        <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-200">
          Your role does not include <code>vibe.import</code> permission. Discovery and imports are disabled server-side.
        </div>
      )}

      {selectedDetail && (
        <div className={`${CARD_CLS} border-amber-500/40`}>
          <div className="flex flex-wrap items-start justify-between gap-2 sm:gap-3">
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-400 uppercase">Source License Check</p>
              <p className="text-base font-black text-white mt-0.5 break-words">{selectedDetail.track?.title}</p>
              <p className="text-xs text-slate-400 break-words">
                {selectedDetail.track?.creator || 'Unknown artist'} · {selectedDetail.track?.license?.toUpperCase()} {selectedDetail.track?.license_version}
              </p>
            </div>
            <button type="button" className={`${BTN_SECONDARY} shrink-0`} onClick={() => setSelectedDetail(null)}>
              <X className="w-3.5 h-3.5" /> Close
            </button>
          </div>
          <p className="mt-2 text-xs text-slate-300 break-words">{selectedDetail.license_check?.verification_notes}</p>
          <div className="mt-3 flex flex-wrap gap-3 text-xs">
            {selectedDetail.track?.foreign_landing_url && (
              <a className="inline-flex items-center gap-1 text-amber-400 hover:underline" href={selectedDetail.track.foreign_landing_url} target="_blank" rel="noopener noreferrer">
                Original Source <ExternalLink className="w-3 h-3" />
              </a>
            )}
            {selectedDetail.track?.license_url && (
              <a className="inline-flex items-center gap-1 text-amber-400 hover:underline" href={selectedDetail.track.license_url} target="_blank" rel="noopener noreferrer">
                License URL <ExternalLink className="w-3 h-3" />
              </a>
            )}
          </div>
        </div>
      )}

      <div className="space-y-2.5">
        {results.map((item) => (
          <div key={item.openverse_id} className={`${CARD_CLS} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white truncate">{item.title}</p>
              <p className="text-xs text-slate-400 mt-0.5">
                {item.creator || 'Unknown'} · {formatDurationMs(item.duration_ms)} · {item.source} · {item.license?.toUpperCase()} {item.license_version}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-3 text-[11px]">
                {item.foreign_landing_url && (
                  <a className="inline-flex items-center gap-1 text-amber-400 hover:underline" href={item.foreign_landing_url} target="_blank" rel="noopener noreferrer">
                    Source <ExternalLink className="w-3 h-3" />
                  </a>
                )}
                {item.license_url && (
                  <a className="inline-flex items-center gap-1 text-slate-300 hover:underline" href={item.license_url} target="_blank" rel="noopener noreferrer">
                    License <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
            <div className="flex w-full shrink-0 flex-wrap gap-2 sm:w-auto">
              <button type="button" className={BTN_SECONDARY} onClick={() => handleInspect(item.openverse_id)}>
                Check Source
              </button>
              <button type="button" className={BTN_PRIMARY} disabled={!canImport || importingId === item.openverse_id} onClick={() => handleImport(item.openverse_id)}>
                <Download className="w-3.5 h-3.5" /> {importingId === item.openverse_id ? 'Importing…' : 'Import Track'}
              </button>
            </div>
          </div>
        ))}
        {!loading && results.length === 0 && (
          <div className={`${CARD_CLS} text-center text-xs text-slate-400 py-8`}>
            Run a search above to discover CC0 / Public Domain candidates.
          </div>
        )}
      </div>
    </div>
  )
}

// ── 3. Music Importer Tab ──
export function VibeImporterTab({ canImport, categories, onNotify }) {
  const [jobs, setJobs] = useState([])
  const [loading, setLoading] = useState(false)
  const [openverseId, setOpenverseId] = useState('')
  const [regionTag, setRegionTag] = useState('instrumental')
  const [categorySlug, setCategorySlug] = useState('desi-instrumental')
  const [retrying, setRetrying] = useState(null)

  const loadJobs = async () => {
    setLoading(true)
    const res = await getVibeImportJobs({ page: 1, limit: 30 })
    setLoading(false)
    if (res.success) setJobs(res.data?.jobs || [])
    else onNotify('error', res.error)
  }

  useEffect(() => {
    loadJobs()
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const handleManualUuidImport = async (e) => {
    e.preventDefault()
    if (!openverseId.trim()) return
    const res = await importVibeOpenverseTrack({
      openverse_id: openverseId.trim(),
      region_tag: regionTag,
      category_slug: categorySlug || undefined,
    })
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    setOpenverseId('')
    onNotify('success', 'Imported single Openverse UUID into Pending Review.')
    loadJobs()
  }

  const handleRetry = async (jobId) => {
    setRetrying(jobId)
    const res = await retryVibeImportJob(jobId)
    setRetrying(null)
    if (!res.success) onNotify('error', res.error)
    else {
      onNotify('success', 'Retry succeeded — track is awaiting approval.')
      loadJobs()
    }
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <h3 className="text-lg font-black text-white">Controlled Music Importer</h3>
        <p className="text-xs text-slate-400 mt-0.5">
          Workflow: <strong>Discover → License Verification → Import → Review → Publish</strong>. Arbitrary URLs and bulk auto-publishing are strictly blocked.
        </p>

        <form onSubmit={handleManualUuidImport} className="mt-4 grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input
            className={`${INPUT_CLS} sm:col-span-2`}
            placeholder="Approved Openverse Track UUID only"
            value={openverseId}
            onChange={(e) => setOpenverseId(e.target.value)}
            disabled={!canImport}
          />
          <select className={INPUT_CLS} value={categorySlug} onChange={(e) => setCategorySlug(e.target.value)}>
            {(categories || []).map((c) => (
              <option key={c.slug} value={c.slug}>{c.name}</option>
            ))}
          </select>
          <button type="submit" className={BTN_PRIMARY} disabled={!canImport || !openverseId.trim()}>
            <Download className="w-3.5 h-3.5" /> Import UUID
          </button>
          <select className={`${INPUT_CLS} sm:col-span-2`} value={regionTag} onChange={(e) => setRegionTag(e.target.value)}>
            <option value="instrumental">Indian Instrumental</option>
            <option value="indian_independent">Indian Indie</option>
            <option value="indian_folk">Regional Folk</option>
            <option value="relaxing">Relaxing</option>
            <option value="lofi">Lo-Fi</option>
            <option value="classical">Classical</option>
            <option value="electronic">Electronic</option>
            <option value="international">International</option>
          </select>
        </form>
      </div>

      <div className={CARD_CLS}>
        <div className="flex items-center justify-between mb-3">
          <h4 className="text-sm font-black text-white">Recent Import Jobs ({jobs.length})</h4>
          <button type="button" className={BTN_SECONDARY} onClick={loadJobs} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>

        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[620px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400">
                <th className="py-2 pr-3">Openverse ID / Track</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2 pr-3">Size</th>
                <th className="py-2 pr-3">Error</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {jobs.map((job) => (
                <tr key={job.id}>
                  <td className="py-2.5 pr-3">
                    <p className="font-bold text-white">{job.track_title || job.provider_track_id}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{job.provider_track_id}</p>
                  </td>
                  <td className="py-2.5 pr-3"><Badge value={job.state} /></td>
                  <td className="py-2.5 pr-3 text-slate-300 tabular-nums">{formatBytes(job.bytes_downloaded)}</td>
                  <td className="py-2.5 pr-3 text-rose-300 max-w-xs truncate">{job.error_message || '—'}</td>
                  <td className="py-2.5 text-right">
                    {job.state === 'failed' && canImport && (
                      <button type="button" className={BTN_SECONDARY} disabled={retrying === job.id} onClick={() => handleRetry(job.id)}>
                        <RotateCcw className="w-3 h-3" /> Retry
                      </button>
                    )}
                  </td>
                </tr>
              ))}
              {jobs.length === 0 && (
                <tr><td colSpan={5} className="py-6 text-center text-slate-500">No import jobs recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}

// ── 4. Track Management Tab ──
export function VibeTracksTab({ canPublish, canVerify, canDelete, categories, onOpenLicenseVerify, onNotify }) {
  const [tracks, setTracks] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [sort, setSort] = useState('newest')
  const [loading, setLoading] = useState(false)
  const [preview, setPreview] = useState(null)
  const [editing, setEditing] = useState(null)
  const [confirmDelete, setConfirmDelete] = useState(null)

  const load = async (nextPage = page, qVal = search) => {
    setLoading(true)
    const res = await getVibeTracks({
      page: nextPage,
      limit: 20,
      q: qVal.trim() || undefined,
      status: statusFilter || undefined,
      sort,
    })
    setLoading(false)
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    setTracks(res.data?.tracks || [])
    setTotal(res.data?.total || 0)
  }

  useEffect(() => {
    const t = setTimeout(() => {
      setPage(1)
      load(1, search)
    }, 250)
    return () => clearTimeout(t)
  }, [search, statusFilter, sort]) // eslint-disable-line react-hooks/exhaustive-deps

  const handlePreview = async (track) => {
    if (preview?.trackId === track.id) {
      setPreview(null)
      return
    }
    if (track.source_provider === 'youtube' && /^[A-Za-z0-9_-]{11}$/.test(track.source_track_id || '')) {
      setPreview({
        trackId: track.id,
        title: track.title,
        provider: 'youtube',
        videoId: track.source_track_id,
      })
      return
    }
    const res = await previewVibeTrack(track.id)
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    setPreview({ trackId: track.id, title: track.title, provider: 'b2', url: res.data.stream_url })
  }

  const handleReview = async (trackId, action) => {
    const res = await reviewVibeTrack(trackId, { action })
    if (!res.success) onNotify('error', res.error)
    else {
      onNotify('success', `Track action "${action}" applied.`)
      load()
    }
  }

  const handleToggleFeatured = async (track) => {
    const res = await updateVibeTrack(track.id, { is_featured: !track.is_featured })
    if (!res.success) onNotify('error', res.error)
    else load()
  }

  const handleSaveEdit = async (e) => {
    e.preventDefault()
    if (!editing) return
    const res = await updateVibeTrack(editing.id, {
      title: editing.title,
      artist_name: editing.artist_name,
      genre: editing.genre,
      language: editing.language,
      region_tag: editing.region_tag,
      category_slug: editing.category_slug,
      cover_url: editing.cover_url,
      search_tags: editing.search_tags,
      description: editing.description,
    })
    if (!res.success) {
      onNotify('error', res.error)
      return
    }
    onNotify('success', 'Track metadata updated.')
    setEditing(null)
    load()
  }

  const handleDeleteConfirmed = async () => {
    if (!confirmDelete) return
    const res = await deleteVibeTrack(confirmDelete.id)
    if (!res.success) onNotify('error', res.error)
    else {
      onNotify('success', 'Track removed from catalogue and private B2.')
      setConfirmDelete(null)
      if (preview?.trackId === confirmDelete.id) setPreview(null)
      load()
    }
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
          <input className={`${INPUT_CLS} sm:col-span-2`} placeholder="Search title or artist..." value={search} onChange={(e) => setSearch(e.target.value)} />
          <select className={INPUT_CLS} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All Statuses</option>
            <option value="pending_review">Pending Review</option>
            <option value="approved">Approved</option>
            <option value="published">Published</option>
            <option value="rejected">Rejected</option>
            <option value="archived">Archived</option>
          </select>
          <select className={INPUT_CLS} value={sort} onChange={(e) => setSort(e.target.value)}>
            <option value="newest">Newest</option>
            <option value="oldest">Oldest</option>
            <option value="title">Title A–Z</option>
            <option value="duration">Duration</option>
            <option value="featured">Featured First</option>
          </select>
        </div>

        {preview && (
          <div className="mt-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 flex flex-col sm:flex-row sm:items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-amber-300 truncate">
                {preview.provider === 'youtube'
                  ? `YouTube Preview (${preview.videoId}): ${preview.title}`
                  : `Secure Preview (no downloads): ${preview.title}`}
              </p>
              {preview.provider === 'youtube' ? (
                <div className="mt-2 aspect-video w-full max-w-xl min-w-[200px] min-h-[220px] overflow-hidden rounded-xl border border-white/10 bg-black">
                  <iframe
                    src={`https://www.youtube-nocookie.com/embed/${preview.videoId}?rel=0&playsinline=1`}
                    title={`YouTube preview for ${preview.title}`}
                    className="h-full w-full"
                    loading="lazy"
                    referrerPolicy="strict-origin-when-cross-origin"
                    allow="encrypted-media; picture-in-picture; fullscreen"
                    allowFullScreen
                  />
                </div>
              ) : (
                <audio src={preview.url} controls controlsList="nodownload noplaybackrate" className="mt-2 w-full h-9" />
              )}
            </div>
            <button type="button" className={`${BTN_SECONDARY} shrink-0`} onClick={() => setPreview(null)}>
              <X className="w-3.5 h-3.5" /> Close
            </button>
          </div>
        )}
      </div>

      <div className="space-y-2.5">
        {tracks.map((track) => (
          <div key={track.id} className={`${CARD_CLS} flex flex-col lg:flex-row lg:items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-white truncate">{track.title}</p>
                {track.source_provider === 'youtube' && (
                  <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                    YouTube
                  </span>
                )}
                <Badge value={track.status} />
                <Badge value={track.license_status} />
                {Boolean(track.is_featured) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    <Star className="w-3 h-3" /> Featured
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1">
                {track.artist_name || 'Unknown'} · {formatDurationMs(track.duration_ms)} ·{' '}
                {track.source_provider === 'youtube'
                  ? `YouTube (${track.source_track_id || 'invalid'})`
                  : formatBytes(track.audio_size_bytes)}{' '}
                · {track.category_slug || track.region_tag || 'other'}
                {track.search_tags ? ` · ${track.search_tags.split(',').filter((t) => t.trim()).length} tags` : ''}
              </p>
            </div>
            <div className="flex w-full flex-wrap gap-1.5 shrink-0 lg:w-auto">
              <button type="button" className={BTN_SECONDARY} onClick={() => handlePreview(track)}>
                {preview?.trackId === track.id ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />} Preview
              </button>
              {canPublish && (
                <>
                  <button type="button" className={BTN_SECONDARY} onClick={() => setEditing({ ...track })}>
                    <Edit3 className="w-3.5 h-3.5" /> Edit
                  </button>
                  <button type="button" className={BTN_SECONDARY} onClick={() => handleToggleFeatured(track)}>
                    <Star className={`w-3.5 h-3.5 ${track.is_featured ? 'text-amber-400' : ''}`} />
                  </button>
                  {track.status !== 'published' ? (
                    track.license_status !== 'verified' && canVerify && onOpenLicenseVerify ? (
                      <button type="button" className={BTN_PRIMARY} onClick={() => onOpenLicenseVerify(track.id)}>
                        <ShieldCheck className="w-3.5 h-3.5" /> Verify License
                      </button>
                    ) : (
                      <button type="button" className={BTN_PRIMARY} onClick={() => handleReview(track.id, 'publish')}>
                        Publish
                      </button>
                    )
                  ) : (
                    <button type="button" className={BTN_SECONDARY} onClick={() => handleReview(track.id, 'unpublish')}>
                      Unpublish
                    </button>
                  )}
                  {track.status !== 'archived' && (
                    <button type="button" className={BTN_SECONDARY} onClick={() => handleReview(track.id, 'archive')}>
                      Archive
                    </button>
                  )}
                </>
              )}
              {canDelete && track.status !== 'published' && (
                <button type="button" className={BTN_DANGER} onClick={() => setConfirmDelete(track)}>
                  <Trash2 className="w-3.5 h-3.5" /> Delete
                </button>
              )}
            </div>
          </div>
        ))}
        {!loading && tracks.length === 0 && (
          <div className={`${CARD_CLS} py-8 text-center text-xs text-slate-500`}>No tracks match the current filter.</div>
        )}
      </div>

      {total > 20 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>Total: {total}</span>
          <div className="flex gap-2">
            <button type="button" className={BTN_SECONDARY} disabled={page <= 1} onClick={() => { setPage(page - 1); load(page - 1) }}>Prev</button>
            <button type="button" className={BTN_SECONDARY} disabled={page * 20 >= total} onClick={() => { setPage(page + 1); load(page + 1) }}>Next</button>
          </div>
        </div>
      )}

      {editing && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4">
          <form onSubmit={handleSaveEdit} className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/10 bg-[#0f1114] p-4 sm:p-5 space-y-3">
            <div className="flex items-center justify-between">
              <h4 className="text-base font-black text-white">Edit Track Metadata</h4>
              <button type="button" onClick={() => setEditing(null)} className="text-slate-400 hover:text-white"><X className="w-4 h-4" /></button>
            </div>
            <input className={INPUT_CLS} placeholder="Title" value={editing.title || ''} onChange={(e) => setEditing({ ...editing, title: e.target.value })} required />
            <input className={INPUT_CLS} placeholder="Artist" value={editing.artist_name || ''} onChange={(e) => setEditing({ ...editing, artist_name: e.target.value })} />
            <input className={INPUT_CLS} placeholder="Genre" value={editing.genre || ''} onChange={(e) => setEditing({ ...editing, genre: e.target.value })} />
            <input className={INPUT_CLS} placeholder="Language (optional)" value={editing.language || ''} onChange={(e) => setEditing({ ...editing, language: e.target.value })} />
            <input className={INPUT_CLS} placeholder="Approved HTTPS Artwork URL (optional)" value={editing.cover_url || ''} onChange={(e) => setEditing({ ...editing, cover_url: e.target.value })} />
            <input className={INPUT_CLS} maxLength={1000} placeholder="Search tags (comma-separated)" value={editing.search_tags || ''} onChange={(e) => setEditing({ ...editing, search_tags: e.target.value })} />
            <textarea className={INPUT_CLS} rows={3} maxLength={2000} placeholder="Description (for search metadata)" value={editing.description || ''} onChange={(e) => setEditing({ ...editing, description: e.target.value })} />
            <select className={INPUT_CLS} value={editing.category_slug || ''} onChange={(e) => setEditing({ ...editing, category_slug: e.target.value })}>
              <option value="">(no category)</option>
              {(categories || []).map((c) => (
                <option key={c.slug} value={c.slug}>{c.name}</option>
              ))}
            </select>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className={BTN_SECONDARY} onClick={() => setEditing(null)}>Cancel</button>
              <button type="submit" className={BTN_PRIMARY}>Save Changes</button>
            </div>
          </form>
        </div>
      )}

      {confirmDelete && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4">
          <div className="max-h-[90dvh] w-full max-w-sm overflow-y-auto rounded-2xl border border-rose-500/30 bg-[#0f1114] p-4 sm:p-5 space-y-3">
            <h4 className="text-base font-black text-white">Delete Track?</h4>
            <p className="text-xs text-slate-300">
              Permanently remove <strong>{confirmDelete.title}</strong> and its private Backblaze B2 audio file? This cannot be undone.
            </p>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className={BTN_SECONDARY} onClick={() => setConfirmDelete(null)}>Cancel</button>
              <button type="button" className={BTN_DANGER} onClick={handleDeleteConfirmed}>Confirm Delete</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 5. License Verification Tab (Fast & Safe Manual Review) ──
export function VibeLicensesTab({ canVerify, canPublish = false, categories = [], focusTrackId, onClearFocus, onNotify }) {
  const [tracks, setTracks] = useState([])
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [filter, setFilter] = useState('unverified')
  const [categoryFilter, setCategoryFilter] = useState('')
  const [searchInput, setSearchInput] = useState('')
  const [query, setQuery] = useState('')
  const [drafts, setDrafts] = useState({})
  const [loading, setLoading] = useState(false)
  const [didLoad, setDidLoad] = useState(false)
  const [busyId, setBusyId] = useState('')

  // Fast manual batch-verification state (always requires explicit admin confirmation)
  const [selectedIds, setSelectedIds] = useState(() => new Set())
  const [batchNotes, setBatchNotes] = useState('')
  const [batchOverrideNotes, setBatchOverrideNotes] = useState(false)
  const [batchPreset, setBatchPreset] = useState('stream') // 'stream' | 'stream_listen'
  const [batchCompOk, setBatchCompOk] = useState(false)
  const [batchRecOk, setBatchRecOk] = useState(false)
  const [batchBusy, setBatchBusy] = useState(false)
  const [batchProgress, setBatchProgress] = useState({ done: 0, total: 0 })
  const [batchResult, setBatchResult] = useState(null)
  const batchCancelRef = useRef(false)
  const focusCardRef = useRef(null)

  const load = async () => {
    setLoading(true)
    const res = await getVibeTracks({
      license_status: filter || undefined,
      category_slug: categoryFilter || undefined,
      q: query || undefined,
      page,
      limit: 30,
    })
    setLoading(false)
    setDidLoad(true)
    if (res.success) {
      const nextTracks = res.data?.tracks || []
      setTracks(nextTracks)
      setTotal(res.data?.total || 0)
      setSelectedIds((prev) => {
        const visibleIds = new Set(nextTracks.map((t) => t.id))
        const pruned = new Set([...prev].filter((id) => visibleIds.has(id)))
        return pruned
      })
    } else onNotify('error', res.error)
  }

  useEffect(() => {
    load()
  }, [filter, categoryFilter, query, page]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!focusTrackId || loading || !didLoad) return
    const match = tracks.find((t) => t.id === focusTrackId)
    if (match && focusCardRef.current) {
      focusCardRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' })
    } else if (!match && filter === 'unverified') {
      setFilter('')
      setPage(1)
    }
  }, [focusTrackId, tracks, loading, didLoad, filter])

  const getDraft = (track) =>
    drafts[track.id] || {
      composition_verified: Boolean(track.composition_verified),
      recording_verified: Boolean(track.recording_verified),
      rights_holder: track.rights_holder || track.artist_name || '',
      notes: track.verification_notes || '',
      permissions: track.permissions || { stream: true },
    }

  const setDraftField = (trackId, patch) => {
    setDrafts((prev) => ({ ...prev, [trackId]: { ...(prev[trackId] || {}), ...patch } }))
  }

  const toggleSelect = (trackId) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(trackId)) next.delete(trackId)
      else next.add(trackId)
      return next
    })
  }

  const selectAllVisible = () => setSelectedIds(new Set(tracks.map((t) => t.id)))
  const clearSelection = () => {
    setSelectedIds(new Set())
    setBatchCompOk(false)
    setBatchRecOk(false)
  }

  const runApprovePublish = async (trackId) => {
    const appRes = await reviewVibeTrack(trackId, { action: 'approve' })
    if (!appRes.success && appRes.status !== 409) return appRes
    return reviewVibeTrack(trackId, { action: 'publish' })
  }

  const submit = async (track, newStatus, { alsoPublish = false } = {}) => {
    const d = getDraft(track)
    setBusyId(track.id)
    const res = await verifyVibeTrackLicense(track.id, {
      license_status: newStatus,
      composition_verified: newStatus === 'verified' ? d.composition_verified : false,
      recording_verified: newStatus === 'verified' ? d.recording_verified : false,
      rights_holder: d.rights_holder,
      notes: d.notes,
      permissions: d.permissions,
      timed_lyrics: d.timed_lyrics || undefined,
    })
    if (!res.success) {
      setBusyId('')
      onNotify('error', res.error)
      return
    }
    if (alsoPublish && newStatus === 'verified' && canPublish) {
      const pubRes = await runApprovePublish(track.id)
      setBusyId('')
      if (!pubRes.success) {
        onNotify('error', `Verified, but publish failed: ${pubRes.error}`)
        load()
        return
      }
      setDrafts((prev) => {
        const next = { ...prev }
        delete next[track.id]
        return next
      })
      onNotify('success', 'Verified & Published live!')
      load()
      return
    }
    setBusyId('')
    setDrafts((prev) => {
      const next = { ...prev }
      delete next[track.id]
      return next
    })
    onNotify('success', `License marked "${newStatus}".`)
    load()
  }

  const handleBatchVerify = async ({ alsoPublish = false } = {}) => {
    const targets = tracks.filter((t) => selectedIds.has(t.id))
    if (targets.length === 0) return
    if (!batchCompOk || !batchRecOk) {
      onNotify('error', 'Tick both composition and sound recording confirmations first.')
      return
    }
    const cleanBatchNote = batchNotes.trim()
    if (!cleanBatchNote && targets.some((t) => !String(getDraft(t).notes || '').trim())) {
      onNotify('error', 'Add a verification note (applies to selected tracks missing notes).')
      return
    }

    const perms = batchPreset === 'stream_listen'
      ? { stream: true, reference: true, listen: true }
      : { stream: true }

    batchCancelRef.current = false
    setBatchBusy(true)
    setBatchResult(null)
    setBatchProgress({ done: 0, total: targets.length })
    let verifiedCount = 0
    let publishedCount = 0
    let failedCount = 0
    const errors = []

    for (let i = 0; i < targets.length; i += 1) {
      if (batchCancelRef.current) break
      const track = targets[i]
      const d = getDraft(track)
      const noteToUse = batchOverrideNotes || !String(d.notes || '').trim() ? cleanBatchNote : d.notes
      const res = await verifyVibeTrackLicense(track.id, {
        license_status: 'verified',
        composition_verified: true,
        recording_verified: true,
        rights_holder: d.rights_holder || track.artist_name || '',
        notes: noteToUse,
        permissions: perms,
      })
      if (!res.success) {
        failedCount += 1
        if (errors.length < 4) errors.push(`${track.title}: ${res.error}`)
      } else {
        verifiedCount += 1
        if (alsoPublish && canPublish) {
          const pubRes = await runApprovePublish(track.id)
          if (pubRes.success) publishedCount += 1
          else {
            failedCount += 1
            if (errors.length < 4) errors.push(`${track.title} (publish): ${pubRes.error}`)
          }
        }
      }
      setBatchProgress({ done: i + 1, total: targets.length })
    }

    setBatchBusy(false)
    setBatchResult({
      verifiedCount,
      publishedCount,
      failedCount,
      cancelled: batchCancelRef.current,
      errors,
    })
    clearSelection()
    onNotify(
      verifiedCount > 0 ? 'success' : 'error',
      alsoPublish
        ? `Done: ${verifiedCount} verified, ${publishedCount} published, ${failedCount} failed.`
        : `Done: ${verifiedCount} verified, ${failedCount} failed.`
    )
    load()
  }

  return (
    <div className="space-y-4">
      <div className={`${CARD_CLS} space-y-3`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="text-lg font-black text-white">Copyright & License Verification</h3>
            <p className="text-xs text-slate-400">
              Fast manual review — tick both composition &amp; sound recording rights individually or in selected batches. Total matching: <strong>{total}</strong>
            </p>
          </div>
          {canVerify && tracks.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button type="button" className={BTN_SECONDARY} onClick={selectAllVisible} disabled={batchBusy}>
                Select page ({tracks.length})
              </button>
              {selectedIds.size > 0 && (
                <button type="button" className={BTN_SECONDARY} onClick={clearSelection} disabled={batchBusy}>
                  Clear ({selectedIds.size})
                </button>
              )}
            </div>
          )}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            setQuery(searchInput.trim())
            setPage(1)
          }}
          className="grid grid-cols-1 sm:grid-cols-[1fr_170px_150px_auto] gap-2"
        >
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              className={`${INPUT_CLS} !pl-8 !py-1.5 text-xs`}
              placeholder="Search title, artist, tags, description…"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
            />
          </div>
          <select
            className={`${INPUT_CLS} !py-1.5 text-xs`}
            value={categoryFilter}
            onChange={(e) => { setCategoryFilter(e.target.value); setPage(1) }}
          >
            <option value="">All categories</option>
            {(categories || []).map((c) => (
              <option key={c.slug} value={c.slug}>{c.name}</option>
            ))}
          </select>
          <select
            className={`${INPUT_CLS} !py-1.5 text-xs`}
            value={filter}
            onChange={(e) => { setFilter(e.target.value); setPage(1) }}
          >
            <option value="unverified">Unverified</option>
            <option value="verified">Verified</option>
            <option value="revoked">Revoked</option>
            <option value="rejected">Rejected</option>
            <option value="">All statuses</option>
          </select>
          <button type="submit" className={BTN_SECONDARY} disabled={loading}>
            Filter
          </button>
        </form>
      </div>

      {batchResult && (
        <div className="rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-3.5 text-xs text-emerald-200 space-y-1">
          <p className="font-black">
            {batchResult.cancelled ? 'Batch stopped — saved so far:' : 'Batch verification complete:'}{' '}
            {batchResult.verifiedCount} verified
            {batchResult.publishedCount > 0 ? ` · ${batchResult.publishedCount} published` : ''}
            {batchResult.failedCount > 0 ? ` · ${batchResult.failedCount} failed` : ''}
          </p>
          {batchResult.errors.length > 0 && <p className="text-amber-300">{batchResult.errors.join(' | ')}</p>}
        </div>
      )}

      {canVerify && selectedIds.size > 0 && (
        <div className="sticky top-2 z-20 rounded-2xl border border-amber-400/40 bg-[#14171c]/95 backdrop-blur-md p-4 shadow-xl space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-black text-amber-300">
              Fast Verify Selected ({selectedIds.size} track{selectedIds.size === 1 ? '' : 's'})
            </p>
            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                className={batchPreset === 'stream' ? BTN_PRIMARY : BTN_SECONDARY}
                onClick={() => setBatchPreset('stream')}
                disabled={batchBusy}
              >
                Streaming only
              </button>
              <button
                type="button"
                className={batchPreset === 'stream_listen' ? BTN_PRIMARY : BTN_SECONDARY}
                onClick={() => setBatchPreset('stream_listen')}
                disabled={batchBusy}
              >
                Streaming + Listen Together
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-[1fr_auto] gap-2 items-center">
            <input
              className={`${INPUT_CLS} !py-1.5 text-xs`}
              placeholder="Verification note for selected tracks (e.g. Manually reviewed official embed & license proof)"
              value={batchNotes}
              onChange={(e) => setBatchNotes(e.target.value)}
              disabled={batchBusy}
            />
            <label className="inline-flex items-center gap-1.5 text-[11px] text-slate-300 cursor-pointer shrink-0">
              <input
                type="checkbox"
                checked={batchOverrideNotes}
                onChange={(e) => setBatchOverrideNotes(e.target.checked)}
                disabled={batchBusy}
              />
              <span>Overwrite existing notes</span>
            </label>
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2 sm:gap-4 text-xs text-slate-200">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={batchCompOk} onChange={(e) => setBatchCompOk(e.target.checked)} disabled={batchBusy} />
              <span>Composition rights verified for selected</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={batchRecOk} onChange={(e) => setBatchRecOk(e.target.checked)} disabled={batchBusy} />
              <span>Sound recording rights verified for selected</span>
            </label>
          </div>

          {batchBusy && (
            <div className="space-y-1">
              <div className="flex items-center justify-between text-xs text-amber-300">
                <span>Processing {batchProgress.done} / {batchProgress.total}…</span>
                <button type="button" className="text-rose-300 hover:underline cursor-pointer" onClick={() => { batchCancelRef.current = true }}>
                  Stop
                </button>
              </div>
              <div className="h-1.5 rounded-full bg-white/10 overflow-hidden">
                <div className="h-full bg-amber-400 transition-all" style={{ width: `${batchProgress.total ? Math.round((batchProgress.done / batchProgress.total) * 100) : 0}%` }} />
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={BTN_SECONDARY}
              disabled={batchBusy || !batchCompOk || !batchRecOk}
              onClick={() => handleBatchVerify({ alsoPublish: false })}
            >
              <ShieldCheck className="w-3.5 h-3.5" /> Verify Selected ({selectedIds.size})
            </button>
            {canPublish && (
              <button
                type="button"
                className={BTN_PRIMARY}
                disabled={batchBusy || !batchCompOk || !batchRecOk}
                onClick={() => handleBatchVerify({ alsoPublish: true })}
              >
                <CheckCircle2 className="w-3.5 h-3.5" /> Verify &amp; Publish Selected ({selectedIds.size})
              </button>
            )}
          </div>
        </div>
      )}

      {(page > 1 || total > 30) && (
        <div className="flex items-center gap-4 text-sm">
          <button type="button" className={BTN_SECONDARY} disabled={loading || page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page}</span>
          <button type="button" className={BTN_SECONDARY} disabled={loading || page * 30 >= total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}

      {tracks.map((track) => {
        const d = getDraft(track)
        const isFocused = Boolean(focusTrackId && track.id === focusTrackId)
        const isSelected = selectedIds.has(track.id)
        const isBusy = busyId === track.id || batchBusy
        const licCode = String(track.license_code || '').toLowerCase()
        const rightsSuffix =
          licCode === 'cc0' || licCode === 'pdm'
            ? '(CC0 / PD)'
            : licCode === 'cc-by'
              ? '(CC BY)'
              : licCode === 'original'
                ? '(Original / Direct)'
                : '(documented rights)'
        const tagCount = track.search_tags
          ? String(track.search_tags).split(',').map((s) => s.trim()).filter(Boolean).length
          : 0
        return (
          <div
            key={track.id}
            ref={isFocused ? focusCardRef : null}
            className={`${CARD_CLS} space-y-3 ${isFocused ? 'ring-2 ring-amber-400/70' : ''} ${isSelected ? 'border-amber-400/50 bg-amber-500/[0.03]' : ''}`}
          >
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="flex items-start gap-2.5 min-w-0 flex-1">
                {canVerify && (
                  <input
                    type="checkbox"
                    className="mt-1 shrink-0"
                    checked={isSelected}
                    disabled={batchBusy}
                    onChange={() => toggleSelect(track.id)}
                    aria-label={`Select ${track.title}`}
                  />
                )}
                {track.cover_url && (
                  <img src={track.cover_url} alt="" className="w-14 h-10 rounded-lg object-cover shrink-0 bg-black" loading="lazy" />
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-black text-white break-words">{track.title}</p>
                    {track.source_provider === 'youtube' && (
                      <span className="inline-flex items-center rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-[10px] font-bold text-rose-300">
                        YouTube
                      </span>
                    )}
                    {track.language && (
                      <span className="rounded-full border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] font-bold text-slate-300">
                        {track.language}
                      </span>
                    )}
                    {tagCount > 0 && (
                      <span className="rounded-full border border-sky-500/25 bg-sky-500/10 px-2 py-0.5 text-[10px] font-bold text-sky-300">
                        {tagCount} tags
                      </span>
                    )}
                    {isFocused && onClearFocus && (
                      <button type="button" onClick={onClearFocus} className="text-[11px] font-bold text-amber-300 hover:underline">
                        Clear highlight
                      </button>
                    )}
                  </div>
                  <p className="text-xs text-slate-400 break-words">
                    {track.artist_name || 'Unknown'} · {formatDurationMs(track.duration_ms)} · License: {String(track.license_code || '').toUpperCase()} {track.license_version || ''}
                  </p>
                  {track.verified_at && (
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Last reviewed by admin #{track.verified_by_admin_id} at {track.verified_at}
                    </p>
                  )}
                </div>
              </div>
              <Badge value={track.license_status} />
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs">
              {track.source_landing_url && (
                <a className="inline-flex items-center gap-1 text-amber-400 hover:underline" href={track.source_landing_url} target="_blank" rel="noopener noreferrer">
                  Open Source <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {track.license_url && (
                <a className="inline-flex items-center gap-1 text-slate-300 hover:underline" href={track.license_url} target="_blank" rel="noopener noreferrer">
                  License Link <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {(track.search_tags || track.description) && (
                <details className="text-slate-400">
                  <summary className="cursor-pointer text-sky-300 hover:underline">Tags &amp; Description</summary>
                  <div className="mt-1.5 rounded-xl border border-white/10 bg-[#0a0c0f] p-2.5 text-[11px] space-y-1 max-w-2xl">
                    {track.search_tags && <p><strong className="text-slate-200">Tags:</strong> {track.search_tags}</p>}
                    {track.description && <p className="whitespace-pre-wrap line-clamp-4"><strong className="text-slate-200">Desc:</strong> {track.description}</p>}
                  </div>
                </details>
              )}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <input className={INPUT_CLS} placeholder="Rights holder / creator" value={d.rights_holder} disabled={!canVerify || isBusy} onChange={(e) => setDraftField(track.id, { ...d, rights_holder: e.target.value })} />
              <input className={INPUT_CLS} placeholder="Verification notes (required to verify)" value={d.notes} disabled={!canVerify || isBusy} onChange={(e) => setDraftField(track.id, { ...d, notes: e.target.value })} />
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:gap-4 text-xs text-slate-200">
              <label className="inline-flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={Boolean(d.composition_verified)} disabled={!canVerify || isBusy} onChange={(e) => setDraftField(track.id, { ...d, composition_verified: e.target.checked })} />
                <span>Composition verified {rightsSuffix}</span>
              </label>
              <label className="inline-flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5 shrink-0" checked={Boolean(d.recording_verified)} disabled={!canVerify || isBusy} onChange={(e) => setDraftField(track.id, { ...d, recording_verified: e.target.checked })} />
                <span>Recording verified {rightsSuffix}</span>
              </label>
              {canVerify && (
                <button
                  type="button"
                  className="text-[11px] font-bold text-amber-300 hover:underline cursor-pointer"
                  disabled={isBusy}
                  onClick={() => {
                    const next = !(d.composition_verified && d.recording_verified)
                    setDraftField(track.id, { ...d, composition_verified: next, recording_verified: next })
                  }}
                >
                  {d.composition_verified && d.recording_verified ? 'Uncheck both' : 'Check both'}
                </button>
              )}
            </div>

            <details className="rounded-xl border border-white/10 px-3 py-2 text-xs">
              <summary className="cursor-pointer font-bold text-slate-300">
                Permitted uses ({Object.values(d.permissions || {}).filter(Boolean).length} enabled)
              </summary>
              <div className="grid grid-cols-2 gap-2 pt-2.5">
                <p className="col-span-2 text-slate-400">Grant only documented rights. Social playback requires streaming, references and its specific use.</p>
                {canVerify && (
                  <div className="col-span-2 flex flex-wrap gap-2 pb-1">
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      disabled={isBusy}
                      onClick={() => setDraftField(track.id, { ...d, permissions: { ...d.permissions, stream: true } })}
                    >
                      Streaming only
                    </button>
                    <button
                      type="button"
                      className={BTN_SECONDARY}
                      disabled={isBusy}
                      onClick={() => setDraftField(track.id, { ...d, permissions: { ...d.permissions, stream: true, reference: true, listen: true } })}
                    >
                      Streaming + Listen Together
                    </button>
                  </div>
                )}
                {Object.entries({
                  stream: 'On-demand streaming', reference: 'In-app references', mood: 'Mood songs',
                  profile: 'Profile songs', listen: 'Listen Together', status: 'Music statuses',
                  excerpt: 'Preview clips', promotion: 'Promotional use', modify: 'Modification', visual_sync: 'Sync with visuals',
                  lyrics: 'Timed lyrics display',
                }).map(([key, label]) => (
                  <label key={key} className="flex items-center gap-2">
                    <input type="checkbox" disabled={!canVerify || isBusy} checked={!!d.permissions[key]}
                      onChange={e => setDraftField(track.id, { ...d, permissions: { ...d.permissions, [key]: e.target.checked } })} />
                    {label}
                  </label>
                ))}
              </div>
              {d.permissions.lyrics && <label className="block space-y-2 pt-3 text-xs text-slate-300">
                <span>Vibe Together · Reviewed timed lyrics for this recording</span>
                <textarea className={INPUT_CLS} rows={5} value={d.timed_lyrics || ''} disabled={!canVerify || isBusy}
                  placeholder="[00:01.50] First line of approved text"
                  onChange={e => setDraftField(track.id, { ...d, timed_lyrics: e.target.value })} />
              </label>}
            </details>

            {!d.permissions.stream && (
              <p role="status" className="rounded-lg border border-amber-400/25 bg-amber-400/5 p-2.5 text-xs text-amber-200">
                On-demand streaming is unchecked — listeners will not see or play this track even after verification.
              </p>
            )}

            {canVerify && (
              <div className="flex flex-wrap gap-2">
                {canPublish && (
                  <button type="button" className={BTN_PRIMARY} disabled={isBusy} onClick={() => submit(track, 'verified', { alsoPublish: true })}>
                    <CheckCircle2 className="w-3.5 h-3.5" /> {busyId === track.id ? 'Saving…' : 'Verify & Publish'}
                  </button>
                )}
                <button type="button" className={canPublish ? BTN_SECONDARY : BTN_PRIMARY} disabled={isBusy} onClick={() => submit(track, 'verified')}>
                  <ShieldCheck className="w-3.5 h-3.5" /> Mark Verified
                </button>
                <button type="button" className={BTN_DANGER} disabled={isBusy} onClick={() => submit(track, 'revoked')}>
                  <ShieldAlert className="w-3.5 h-3.5" /> Revoke & Unpublish
                </button>
                <button type="button" className={BTN_SECONDARY} disabled={isBusy} onClick={() => submit(track, 'rejected')}>
                  Reject Rights
                </button>
              </div>
            )}
          </div>
        )
      })}

      {!loading && tracks.length === 0 && (
        <div className={`${CARD_CLS} py-8 text-center text-xs text-slate-500`}>
          No tracks in this license verification state.
        </div>
      )}
    </div>
  )
}
