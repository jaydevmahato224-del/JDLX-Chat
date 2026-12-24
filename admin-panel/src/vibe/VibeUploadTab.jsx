import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  FileAudio,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react'
import { formatBytes, formatDurationMs, getVibeImportJobs, uploadVibeTrack } from './vibeAdminApi'

const CARD_CLS = 'rounded-2xl border border-white/10 bg-[#0f1114] p-4 md:p-5'
const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/60'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-black text-black hover:bg-amber-400 transition disabled:opacity-50 cursor-pointer'
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition disabled:opacity-50 cursor-pointer'

const ACCEPTED_AUDIO_ATTR = '.mp3,.m4a,.ogg,.flac,.wav,.aac,.webm,audio/*'
const ALLOWED_EXT_RE = /\.(mp3|m4a|ogg|opus|flac|wav|aac|webm)$/i

const LICENSE_OPTIONS = [
  { value: 'cc0', label: 'CC0 1.0 (Public Domain Dedication)', defaultUrl: 'https://creativecommons.org/publicdomain/zero/1.0/', defaultVersion: '1.0' },
  { value: 'pdm', label: 'Public Domain Mark (PDM 1.0)', defaultUrl: 'https://creativecommons.org/publicdomain/mark/1.0/', defaultVersion: '1.0' },
  { value: 'cc-by', label: 'CC BY 4.0 (Attribution required)', defaultUrl: 'https://creativecommons.org/licenses/by/4.0/', defaultVersion: '4.0' },
  { value: 'original', label: 'Original / Direct Commercial License', defaultUrl: '', defaultVersion: '1.0' },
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

function titleFromFilename(name) {
  return String(name || '')
    .replace(/\.[^.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}

function getLicensePreset(code) {
  return LICENSE_OPTIONS.find((item) => item.value === code) || LICENSE_OPTIONS[0]
}

export default function VibeUploadTab({
  canImport,
  categories,
  maxImportMb = 50,
  importsEnabled = true,
  onUploaded,
  onNavigateTab,
  onNotify,
}) {
  const fileInputRef = useRef(null)
  const previewUrlRef = useRef('')

  const [dragActive, setDragActive] = useState(false)
  const [selectedFile, setSelectedFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [durationMs, setDurationMs] = useState(null)

  const [title, setTitle] = useState('')
  const [artistName, setArtistName] = useState('')
  const [rightsHolder, setRightsHolder] = useState('')
  const [categorySlug, setCategorySlug] = useState('')
  const [regionTag, setRegionTag] = useState('indian_independent')
  const [genre, setGenre] = useState('')
  const [mood, setMood] = useState('')
  const [language, setLanguage] = useState('')
  const [coverUrl, setCoverUrl] = useState('')

  const [licenseCode, setLicenseCode] = useState('cc0')
  const [licenseVersion, setLicenseVersion] = useState('1.0')
  const [licenseUrl, setLicenseUrl] = useState(LICENSE_OPTIONS[0].defaultUrl)
  const [sourceLandingUrl, setSourceLandingUrl] = useState('')
  const [attributionText, setAttributionText] = useState('')
  const [rightsNotes, setRightsNotes] = useState('')
  const [compositionConfirmed, setCompositionConfirmed] = useState(false)
  const [recordingConfirmed, setRecordingConfirmed] = useState(false)

  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null)
  const [uploadResult, setUploadResult] = useState(null)
  const [recentUploads, setRecentUploads] = useState([])
  const [loadingJobs, setLoadingJobs] = useState(false)

  const maxBytes = Math.max(1, Number(maxImportMb) || 50) * 1024 * 1024

  const revokePreview = () => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current)
      previewUrlRef.current = ''
    }
    setPreviewUrl('')
  }

  useEffect(() => () => revokePreview(), [])

  const loadRecentUploads = async () => {
    setLoadingJobs(true)
    const res = await getVibeImportJobs({ page: 1, limit: 40 })
    setLoadingJobs(false)
    if (res.success) {
      const manual = (res.data?.jobs || []).filter((j) => j.provider === 'manual_upload')
      setRecentUploads(manual.slice(0, 15))
    }
  }

  useEffect(() => {
    loadRecentUploads()
  }, [])

  const handleSelectFile = (file) => {
    if (!file) return
    if (!ALLOWED_EXT_RE.test(file.name) && !(file.type || '').startsWith('audio/')) {
      onNotify?.('error', 'Select a supported audio file (MP3, M4A, OGG, FLAC, WAV, AAC, or WEBM).')
      return
    }
    if (file.size <= 0) {
      onNotify?.('error', 'The selected audio file is empty.')
      return
    }
    if (file.size > maxBytes) {
      onNotify?.('error', `File exceeds the ${maxImportMb} MB upload limit.`)
      return
    }

    revokePreview()
    const nextUrl = URL.createObjectURL(file)
    previewUrlRef.current = nextUrl
    setPreviewUrl(nextUrl)
    setSelectedFile(file)
    setDurationMs(null)
    setUploadResult(null)
    if (!title.trim()) {
      setTitle(titleFromFilename(file.name))
    }
  }

  const clearSelectedFile = () => {
    revokePreview()
    setSelectedFile(null)
    setDurationMs(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const resetForm = () => {
    clearSelectedFile()
    setTitle('')
    setArtistName('')
    setRightsHolder('')
    setGenre('')
    setMood('')
    setLanguage('')
    setCoverUrl('')
    setSourceLandingUrl('')
    setAttributionText('')
    setRightsNotes('')
    setCompositionConfirmed(false)
    setRecordingConfirmed(false)
    setProgress(null)
    setUploadResult(null)
  }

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
      onNotify?.('error', 'Music uploads are currently paused in Vibe Settings.')
      return
    }
    if (!selectedFile) {
      onNotify?.('error', 'Choose an audio file to upload first.')
      return
    }
    if (!title.trim() || !artistName.trim()) {
      onNotify?.('error', 'Track title and artist name are required.')
      return
    }
    if (!compositionConfirmed || !recordingConfirmed) {
      onNotify?.('error', 'Confirm both composition and recording commercial streaming rights before uploading.')
      return
    }

    const fd = new FormData()
    fd.append('file', selectedFile)
    fd.append('title', title.trim())
    fd.append('artist_name', artistName.trim())
    fd.append('rights_holder', (rightsHolder.trim() || artistName.trim()))
    fd.append('region_tag', regionTag)
    if (categorySlug) fd.append('category_slug', categorySlug)
    if (genre.trim()) fd.append('genre', genre.trim())
    if (mood.trim()) fd.append('mood', mood.trim())
    if (language.trim()) fd.append('language', language.trim())
    if (coverUrl.trim()) fd.append('cover_url', coverUrl.trim())
    if (durationMs !== null) fd.append('duration_ms', String(durationMs))
    fd.append('license_code', licenseCode)
    fd.append('license_version', licenseVersion.trim() || '1.0')
    if (licenseUrl.trim()) fd.append('license_url', licenseUrl.trim())
    if (sourceLandingUrl.trim()) fd.append('source_landing_url', sourceLandingUrl.trim())
    if (attributionText.trim()) fd.append('attribution_text', attributionText.trim())
    if (rightsNotes.trim()) fd.append('rights_notes', rightsNotes.trim())
    fd.append('composition_confirmed', compositionConfirmed ? 'true' : 'false')
    fd.append('recording_confirmed', recordingConfirmed ? 'true' : 'false')

    setUploading(true)
    setProgress({ loaded: 0, total: selectedFile.size, percent: 0 })
    const res = await uploadVibeTrack(fd, {
      onProgress: (info) => setProgress(info),
    })
    setUploading(false)

    if (!res.success) {
      onNotify?.('error', res.error || 'Upload failed.')
      loadRecentUploads()
      return
    }

    setUploadResult(res.data)
    onNotify?.('success', 'Music file uploaded! Verify rights in License Verification and publish when ready.')
    clearSelectedFile()
    setProgress(null)
    loadRecentUploads()
    onUploaded?.()
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="text-lg font-black text-white">Upload Music File</h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Upload full-length audio directly to private Backblaze B2 (<strong>max {maxImportMb} MB</strong>, online-only streaming, no downloads).
              Every upload enters as <strong>Pending Review</strong> until verified in <strong>License Verification</strong>.
            </p>
          </div>
          <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-bold text-emerald-300">
            <ShieldCheck className="w-3.5 h-3.5 shrink-0" /> Magic-byte &amp; SHA-256 checked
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
            <span>Music uploads are currently paused in <strong>Vibe Settings</strong>.</span>
          </div>
        )}

        {uploadResult && (
          <div className="mt-4 rounded-2xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-3">
            <div className="flex items-start gap-2.5">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-sm font-black text-emerald-200">Uploaded: {uploadResult.title}</p>
                <p className="text-xs text-emerald-300/90 mt-0.5">
                  {formatBytes(uploadResult.size_bytes)} · {uploadResult.mime_type} · {formatDurationMs(uploadResult.duration_ms)} · Status: <strong>Pending Review</strong>
                </p>
                <p className="text-[11px] text-slate-400 font-mono mt-1 truncate">Track ID: {uploadResult.track_id}</p>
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
                Upload Another
              </button>
            </div>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault()
              if (!dragActive) setDragActive(true)
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault()
              setDragActive(false)
              handleSelectFile(e.dataTransfer?.files?.[0])
            }}
            className={`rounded-2xl border-2 border-dashed p-4 sm:p-6 text-center transition ${
              dragActive
                ? 'border-amber-400 bg-amber-500/10'
                : 'border-white/15 bg-[#0a0c0f] hover:border-white/25'
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept={ACCEPTED_AUDIO_ATTR}
              className="hidden"
              disabled={uploading || !canImport || !importsEnabled}
              onChange={(e) => handleSelectFile(e.target.files?.[0])}
            />
            {!selectedFile ? (
              <div className="space-y-2.5">
                <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <p className="text-sm font-bold text-white">Drop an audio file here or choose from device</p>
                  <p className="text-xs text-slate-400 mt-1">
                    MP3, M4A, OGG, FLAC, WAV, AAC, WEBM · up to {maxImportMb} MB
                  </p>
                </div>
                <button
                  type="button"
                  className={BTN_SECONDARY}
                  disabled={uploading || !canImport || !importsEnabled}
                  onClick={() => fileInputRef.current?.click()}
                >
                  Select Audio File
                </button>
              </div>
            ) : (
              <div className="text-left space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
                      <FileAudio className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{selectedFile.name}</p>
                      <p className="text-xs text-slate-400">
                        {formatBytes(selectedFile.size)} · {selectedFile.type || 'audio'} · Duration: {formatDurationMs(durationMs)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`${BTN_SECONDARY} shrink-0`}
                    disabled={uploading}
                    onClick={clearSelectedFile}
                    aria-label="Remove selected audio file"
                  >
                    <X className="w-3.5 h-3.5" /> Remove
                  </button>
                </div>
                {previewUrl && (
                  <audio
                    src={previewUrl}
                    controls
                    controlsList="nodownload noplaybackrate"
                    preload="metadata"
                    className="w-full h-9"
                    onLoadedMetadata={(e) => {
                      const sec = e.currentTarget.duration
                      if (Number.isFinite(sec) && sec > 0) {
                        setDurationMs(Math.round(sec * 1000))
                      }
                    }}
                  />
                )}
              </div>
            )}
          </div>

          {/* Track Metadata */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Track Title *</label>
              <input className={INPUT_CLS} required maxLength={180} value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Evening Flute in Raag Yaman" disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Artist Name *</label>
              <input className={INPUT_CLS} required maxLength={140} value={artistName} onChange={(e) => setArtistName(e.target.value)} placeholder="e.g. Artist / Composer Name" disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Category</label>
              <select className={INPUT_CLS} value={categorySlug} onChange={(e) => setCategorySlug(e.target.value)} disabled={uploading || !canImport}>
                <option value="">(auto by style tag)</option>
                {(categories || []).map((c) => (
                  <option key={c.slug} value={c.slug}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Style / Region Tag</label>
              <select className={INPUT_CLS} value={regionTag} onChange={(e) => setRegionTag(e.target.value)} disabled={uploading || !canImport}>
                {REGION_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Genre</label>
              <input className={INPUT_CLS} maxLength={40} value={genre} onChange={(e) => setGenre(e.target.value)} placeholder="e.g. Lo-Fi, Acoustic, Ambient" disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Mood</label>
              <input className={INPUT_CLS} maxLength={40} value={mood} onChange={(e) => setMood(e.target.value)} placeholder="e.g. Calm, Sad, Romantic, Focus" disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Language</label>
              <input className={INPUT_CLS} maxLength={40} value={language} onChange={(e) => setLanguage(e.target.value)} placeholder="e.g. Instrumental, Hindi, English" disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">Artwork HTTPS URL (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={coverUrl} onChange={(e) => setCoverUrl(e.target.value)} placeholder="https://..." disabled={uploading || !canImport} />
            </div>
          </div>

          {/* License & Rights Declaration */}
          <div className="rounded-2xl border border-white/10 bg-[#0a0c0f] p-4 space-y-3">
            <p className="text-xs font-black uppercase tracking-wider text-amber-400">Rights &amp; License Metadata</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">License Type *</label>
                <select className={INPUT_CLS} value={licenseCode} onChange={(e) => handleLicenseChange(e.target.value)} disabled={uploading || !canImport}>
                  {LICENSE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Rights Holder</label>
                <input className={INPUT_CLS} maxLength={140} value={rightsHolder} onChange={(e) => setRightsHolder(e.target.value)} placeholder="Defaults to Artist Name" disabled={uploading || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">License URL {licenseCode === 'original' ? '(optional)' : ''}</label>
                <input className={INPUT_CLS} maxLength={400} value={licenseUrl} onChange={(e) => setLicenseUrl(e.target.value)} placeholder="https://creativecommons.org/..." disabled={uploading || !canImport} />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-400 mb-1">Source / Proof URL (HTTPS, optional)</label>
                <input className={INPUT_CLS} maxLength={400} value={sourceLandingUrl} onChange={(e) => setSourceLandingUrl(e.target.value)} placeholder="https://... (original release or license page)" disabled={uploading || !canImport} />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Attribution Text {licenseCode === 'cc-by' ? '(auto-generated if empty)' : '(optional)'}</label>
              <input className={INPUT_CLS} maxLength={400} value={attributionText} onChange={(e) => setAttributionText(e.target.value)} placeholder={licenseCode === 'cc-by' ? '"Title" by Artist — Licensed under CC BY 4.0' : 'Credit shown in player info sheet'} disabled={uploading || !canImport} />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-400 mb-1">Verification Notes (optional)</label>
              <input className={INPUT_CLS} maxLength={400} value={rightsNotes} onChange={(e) => setRightsNotes(e.target.value)} placeholder="Where commercial streaming rights were confirmed" disabled={uploading || !canImport} />
            </div>
            <div className="space-y-2 pt-1 text-xs text-slate-200">
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={compositionConfirmed} onChange={(e) => setCompositionConfirmed(e.target.checked)} disabled={uploading || !canImport} />
                <span>I confirm the <strong>composition</strong> is original, CC0/PD, or licensed for commercial online streaming (not a copyrighted song or unauthorized remix).</span>
              </label>
              <label className="flex items-start gap-2 cursor-pointer">
                <input type="checkbox" className="mt-0.5" checked={recordingConfirmed} onChange={(e) => setRecordingConfirmed(e.target.checked)} disabled={uploading || !canImport} />
                <span>I confirm the <strong>sound recording</strong> has free commercial streaming rights with proper attribution where required.</span>
              </label>
            </div>
          </div>

          {/* Progress Bar */}
          {uploading && progress && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs font-bold text-amber-300">
                <span className="min-w-0 break-words">
                  {progress.percent < 100
                    ? `Uploading audio file… ${progress.percent}%`
                    : 'Validating & storing in private Backblaze B2…'}
                </span>
                <span className="shrink-0 tabular-nums">{formatBytes(progress.loaded)} / {formatBytes(progress.total)}</span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-black/40">
                <div
                  className="h-full rounded-full bg-amber-400 transition-[width] duration-150"
                  style={{ width: `${progress.percent}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-slate-500">
              Uploads enter <strong>Pending Review</strong>. Final sign-off happens in License Verification → Publish.
            </p>
            <div className="flex w-full flex-wrap gap-2 sm:w-auto">
              <button type="button" className={BTN_SECONDARY} disabled={uploading} onClick={resetForm}>
                Reset
              </button>
              <button
                type="submit"
                className={BTN_PRIMARY}
                disabled={uploading || !canImport || !importsEnabled || !selectedFile}
              >
                <Upload className="w-3.5 h-3.5" />
                {uploading ? 'Uploading…' : 'Upload to Pending Review'}
              </button>
            </div>
          </div>
        </form>
      </div>

      {/* Recent Manual Uploads */}
      <div className={CARD_CLS}>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-black text-white">Recent Manual Uploads ({recentUploads.length})</h4>
          <button type="button" className={`${BTN_SECONDARY} shrink-0`} onClick={loadRecentUploads} disabled={loadingJobs}>
            <RefreshCw className={`w-3.5 h-3.5 ${loadingJobs ? 'animate-spin' : ''}`} /> Refresh
          </button>
        </div>
        <div className="-mx-1 overflow-x-auto px-1">
          <table className="w-full min-w-[520px] text-left text-xs">
            <thead>
              <tr className="border-b border-white/10 text-slate-400">
                <th className="py-2 pr-3">Track / File</th>
                <th className="py-2 pr-3">State</th>
                <th className="py-2 pr-3">Size</th>
                <th className="py-2">Error</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {recentUploads.map((job) => (
                <tr key={job.id}>
                  <td className="py-2.5 pr-3">
                    <p className="font-bold text-white">{job.track_title || job.provider_track_id}</p>
                    <p className="text-[11px] text-slate-500 font-mono">{job.provider_track_id}</p>
                  </td>
                  <td className="py-2.5 pr-3 text-slate-200">{String(job.state || '').replace(/_/g, ' ')}</td>
                  <td className="py-2.5 pr-3 text-slate-300 tabular-nums">{formatBytes(job.bytes_downloaded)}</td>
                  <td className="py-2.5 text-rose-300 max-w-xs truncate">{job.error_message || '—'}</td>
                </tr>
              ))}
              {recentUploads.length === 0 && (
                <tr><td colSpan={4} className="py-6 text-center text-slate-500">No manual uploads yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
