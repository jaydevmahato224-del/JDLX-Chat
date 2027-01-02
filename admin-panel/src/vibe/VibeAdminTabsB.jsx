import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Plus,
  RefreshCw,
  Save,
  Star,
} from 'lucide-react'
import {
  createVibeCategory,
  formatBytes,
  getVibeAnalytics,
  getVibeAuditLogs,
  getVibeSettings,
  getVibeStorageUsage,
  reorderVibeCategories,
  updateVibeCategory,
  updateVibeSettings,
} from './vibeAdminApi'

const CARD_CLS = 'rounded-2xl border border-white/10 bg-[#0f1114] p-4 md:p-5'
const INPUT_CLS =
  'w-full rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-sm text-slate-100 placeholder-slate-500 outline-none focus:border-amber-500/60'
const BTN_PRIMARY =
  'inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-black text-black hover:bg-amber-400 transition disabled:opacity-50 cursor-pointer'
const BTN_SECONDARY =
  'inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 transition disabled:opacity-50 cursor-pointer'

// ── 6. Categories Tab ──
export function VibeCategoriesTab({ categories, canPublish, onReloadCategories, onNotify }) {
  const [name, setName] = useState('')
  const [regionTag, setRegionTag] = useState('instrumental')
  const [description, setDescription] = useState('')
  const [saving, setSaving] = useState(false)

  const handleCreate = async (e) => {
    e.preventDefault()
    if (!name.trim()) return
    setSaving(true)
    const res = await createVibeCategory({ name: name.trim(), region_tag: regionTag, description: description.trim() })
    setSaving(false)
    if (!res.success) onNotify('error', res.error)
    else {
      setName('')
      setDescription('')
      onNotify('success', 'Category created.')
      onReloadCategories()
    }
  }

  const handleToggle = async (cat, field) => {
    const res = await updateVibeCategory(cat.id, { [field]: !cat[field] })
    if (!res.success) onNotify('error', res.error)
    else onReloadCategories()
  }

  const handleMove = async (index, delta) => {
    const nextIdx = index + delta
    if (nextIdx < 0 || nextIdx >= categories.length) return
    const copy = [...categories]
    const [item] = copy.splice(index, 1)
    copy.splice(nextIdx, 0, item)
    const res = await reorderVibeCategories(copy.map((c) => c.id))
    if (!res.success) onNotify('error', res.error)
    else onReloadCategories()
  }

  return (
    <div className="space-y-4">
      {canPublish && (
        <form onSubmit={handleCreate} className={`${CARD_CLS} grid grid-cols-1 sm:grid-cols-4 gap-2.5`}>
          <input className={INPUT_CLS} placeholder="New category name" value={name} onChange={(e) => setName(e.target.value)} required />
          <select className={INPUT_CLS} value={regionTag} onChange={(e) => setRegionTag(e.target.value)}>
            <option value="instrumental">instrumental</option>
            <option value="indian_independent">indian_independent</option>
            <option value="indian_folk">indian_folk</option>
            <option value="relaxing">relaxing</option>
            <option value="lofi">lofi</option>
            <option value="classical">classical</option>
            <option value="electronic">electronic</option>
            <option value="international">international</option>
          </select>
          <input className={INPUT_CLS} placeholder="Short description" value={description} onChange={(e) => setDescription(e.target.value)} />
          <button type="submit" className={BTN_PRIMARY} disabled={saving}>
            <Plus className="w-3.5 h-3.5" /> Add Category
          </button>
        </form>
      )}

      <div className="space-y-2">
        {(categories || []).map((cat, idx) => (
          <div key={cat.id} className={`${CARD_CLS} flex flex-col sm:flex-row sm:items-center justify-between gap-3`}>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-sm font-bold text-white break-words">{cat.name}</p>
                <span className="text-[11px] font-mono text-slate-500">/{cat.slug}</span>
                <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${cat.is_enabled ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>
                  {cat.is_enabled ? 'Enabled' : 'Disabled'}
                </span>
                {Boolean(cat.is_featured) && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/20 px-2 py-0.5 text-[10px] font-bold text-amber-300">
                    <Star className="w-3 h-3" /> Featured
                  </span>
                )}
              </div>
              <p className="text-xs text-slate-400 mt-1 break-words">
                {cat.description || '—'} · Published: <strong>{cat.published_count ?? 0}</strong> / Total: {cat.total_count ?? 0}
                {(cat.published_count ?? 0) === 0 ? ' (hidden from listeners until populated)' : ''}
              </p>
            </div>
            {canPublish && (
              <div className="flex w-full flex-wrap gap-1.5 shrink-0 sm:w-auto">
                <button type="button" className={BTN_SECONDARY} disabled={idx === 0} onClick={() => handleMove(idx, -1)} aria-label="Move up"><ArrowUp className="w-3.5 h-3.5" /></button>
                <button type="button" className={BTN_SECONDARY} disabled={idx === categories.length - 1} onClick={() => handleMove(idx, 1)} aria-label="Move down"><ArrowDown className="w-3.5 h-3.5" /></button>
                <button type="button" className={BTN_SECONDARY} onClick={() => handleToggle(cat, 'is_featured')}>
                  <Star className={`w-3.5 h-3.5 ${cat.is_featured ? 'text-amber-400' : ''}`} />
                </button>
                <button type="button" className={BTN_SECONDARY} onClick={() => handleToggle(cat, 'is_enabled')}>
                  {cat.is_enabled ? 'Disable' : 'Enable'}
                </button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

// ── 7. Analytics Tab ──
export function VibeAnalyticsTab({ onNotify }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    const res = await getVibeAnalytics()
    setLoading(false)
    if (res.success) setData(res.data)
    else onNotify('error', res.error)
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const daily = data?.daily_activity || []
  const maxStream = Math.max(1, ...daily.map((d) => Number(d.streams || 0)))

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-lg font-black text-white">Aggregate Analytics</h3>
          <p className="text-xs text-slate-400">{data?.summary?.privacy_note || 'Aggregate counts only — no personal listening history or chat data.'}</p>
        </div>
        <button type="button" className={BTN_SECONDARY} onClick={load} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className={`${CARD_CLS} min-w-0`}>
          <p className="text-[11px] sm:text-xs uppercase font-bold text-slate-400 break-words">Stream URLs Issued</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-black text-white tabular-nums break-words">{data?.summary?.total_plays ?? '—'}</p>
        </div>
        <div className={`${CARD_CLS} min-w-0`}>
          <p className="text-[11px] sm:text-xs uppercase font-bold text-slate-400 break-words">Playback Errors</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-black text-rose-400 tabular-nums break-words">{data?.summary?.total_playback_errors ?? '—'}</p>
        </div>
        <div className={`${CARD_CLS} min-w-0`}>
          <p className="text-[11px] sm:text-xs uppercase font-bold text-slate-400 break-words">Estimated Bandwidth</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-black text-amber-400 tabular-nums break-words">{formatBytes(data?.summary?.estimated_bandwidth_bytes)}</p>
          <p className="text-[11px] text-slate-500 mt-0.5 break-words">Actual B2 egress requires dashboard</p>
        </div>
        <div className={`${CARD_CLS} min-w-0`}>
          <p className="text-[11px] sm:text-xs uppercase font-bold text-slate-400 break-words">Import Success Rate</p>
          <p className="mt-1.5 text-xl sm:text-2xl font-black text-emerald-400 tabular-nums break-words">
            {data?.imports?.success_rate_pct != null ? `${data.imports.success_rate_pct}%` : '—'}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5 break-words">
            {data?.imports?.succeeded ?? 0} ok / {data?.imports?.failed ?? 0} failed / {data?.imports?.rejected ?? 0} rejected
          </p>
        </div>
      </div>

      <div className={CARD_CLS}>
        <h4 className="text-sm font-black text-white mb-3">Daily Streaming Activity (Last 14 Days)</h4>
        {daily.length === 0 ? (
          <p className="text-xs text-slate-500 py-6 text-center">No streaming activity recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <div className="flex items-end gap-2 h-36 min-w-[420px] pt-2">
              {daily.map((d) => {
                const pct = Math.max(6, Math.round((Number(d.streams || 0) / maxStream) * 100))
                return (
                  <div key={d.day_utc} className="flex-1 flex flex-col items-center gap-1 min-w-0">
                    <span className="text-[10px] text-slate-400 tabular-nums">{d.streams}</span>
                    <div className="w-full rounded-t-md bg-amber-500/80" style={{ height: `${pct}%` }} title={`${d.day_utc}: ${d.streams} streams, ${d.errors} errors`} />
                    <span className="text-[9px] text-slate-500 truncate w-full text-center">{String(d.day_utc).slice(5)}</span>
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={CARD_CLS}>
          <h4 className="text-sm font-black text-white mb-2">Trending Tracks</h4>
          {(data?.trending_tracks || []).length === 0 ? (
            <p className="text-xs text-slate-500">No track streams recorded yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {data.trending_tracks.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 border-b border-white/5 pb-1.5">
                  <span className="min-w-0 truncate text-white font-semibold">{t.title}</span>
                  <span className="shrink-0 text-amber-400 font-bold tabular-nums">{t.plays}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div className={CARD_CLS}>
          <h4 className="text-sm font-black text-white mb-2">Popular Categories</h4>
          {(data?.popular_categories || []).length === 0 ? (
            <p className="text-xs text-slate-500">No category data yet.</p>
          ) : (
            <ul className="space-y-1.5 text-xs">
              {data.popular_categories.map((c) => (
                <li key={c.category} className="flex items-center justify-between gap-2 border-b border-white/5 pb-1.5">
                  <span className="min-w-0 truncate text-white font-semibold">{c.category}</span>
                  <span className="shrink-0 text-right text-slate-400 tabular-nums">{c.tracks} tracks · {c.plays} streams</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

// ── 8. Storage & Usage Tab ──
export function VibeStorageTab({ onNotify }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(false)

  const load = async () => {
    setLoading(true)
    const res = await getVibeStorageUsage()
    setLoading(false)
    if (res.success) setData(res.data)
    else onNotify('error', res.error)
  }

  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  const b2 = data?.backblaze_b2 || {}
  const bw = data?.bandwidth || {}
  const storPct = b2.free_tier_storage_reference_bytes
    ? Math.min(100, Math.round(((b2.audio_bytes_measured || 0) / b2.free_tier_storage_reference_bytes) * 100))
    : 0
  const egressPct = bw.daily_safeguard_cap_bytes
    ? Math.min(100, Math.round(((bw.estimated_today_bytes || 0) / bw.daily_safeguard_cap_bytes) * 100))
    : 0

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-lg font-black text-white">Storage & Usage</h3>
          <p className="text-xs text-slate-400">Free-tier safeguards only. Never auto-upgrades billing or provider spending caps.</p>
        </div>
        <button type="button" className={`${BTN_SECONDARY} shrink-0`} onClick={load} disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
        </button>
      </div>

      {(data?.warnings || []).length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-xs text-amber-200 space-y-1">
          {data.warnings.map((w, i) => (
            <p key={i} className="flex items-center gap-2"><AlertTriangle className="w-4 h-4 shrink-0" /> {w}</p>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={CARD_CLS}>
          <p className="text-xs font-bold uppercase text-slate-400">Backblaze B2 Audio Storage (Measured)</p>
          <p className="mt-1.5 text-xl font-black text-white tabular-nums">
            {formatBytes(b2.audio_bytes_measured)} / {formatBytes(b2.free_tier_storage_reference_bytes)}
          </p>
          <div className="mt-2 h-2 w-full rounded-full bg-white/10 overflow-hidden">
            <div className="h-full bg-amber-500" style={{ width: `${storPct}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-400 break-words">
            Bucket: {b2.bucket || 'jdlx-vibe-audio'} ({b2.region || 'eu-central-003'}) · Objects tracked: {b2.objects_tracked_in_db ?? 0} · Reachable: {String(Boolean(b2.reachable))}
          </p>
        </div>

        <div className={CARD_CLS}>
          <p className="text-xs font-bold uppercase text-slate-400">Daily Egress Safeguard (Estimated)</p>
          <p className="mt-1.5 text-xl font-black text-white tabular-nums">
            {formatBytes(bw.estimated_today_bytes)} / {formatBytes(bw.daily_safeguard_cap_bytes)}
          </p>
          <div className="mt-2 h-2 w-full rounded-full bg-white/10 overflow-hidden">
            <div className={`h-full ${egressPct >= 80 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${egressPct}%` }} />
          </div>
          <p className="mt-2 text-xs text-slate-400 break-words">
            Total estimated egress: {formatBytes(bw.estimated_total_bytes)} · Rate limit: {data?.limits?.stream_rate_per_min ?? '—'}/min, {data?.limits?.stream_rate_per_hour ?? '—'}/hr
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className={CARD_CLS}>
          <h4 className="text-sm font-black text-white mb-2">Vibe Turso DB Table Counts</h4>
          <p className="text-[11px] text-slate-500 mb-2">Provider disk size requires Turso dashboard; exact row counts shown below.</p>
          <ul className="space-y-1 text-xs">
            {Object.entries(data?.turso_db?.table_row_counts || {}).map(([tbl, count]) => (
              <li key={tbl} className="flex justify-between gap-2 border-b border-white/5 pb-1">
                <span className="min-w-0 break-all font-mono text-slate-300">{tbl}</span>
                <span className="shrink-0 font-bold text-white tabular-nums">{count ?? '—'}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className={CARD_CLS}>
          <h4 className="text-sm font-black text-white mb-2">Openverse API Quota</h4>
          <p className="text-xs text-slate-400">Mode: {data?.openverse_quota?.mode || 'anonymous'}</p>
          <p className="text-xs text-slate-400 mt-1">
            Local daily searches used: {data?.openverse_quota?.local_daily_searches_used ?? 0} / {data?.openverse_quota?.local_daily_search_cap ?? 8}
          </p>
          <pre className="mt-2 rounded-xl bg-[#0a0c0f] p-2.5 text-[11px] text-slate-300 overflow-x-auto">
            {JSON.stringify(data?.openverse_quota?.last_rate_headers || {}, null, 2)}
          </pre>
        </div>
      </div>
    </div>
  )
}

// ── 9. Activity Logs Tab ──
export function VibeLogsTab({ onNotify }) {
  const [logs, setLogs] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [actionType, setActionType] = useState('')
  const [loading, setLoading] = useState(false)

  const load = async (nextPage = page) => {
    setLoading(true)
    const res = await getVibeAuditLogs({ page: nextPage, limit: 30, action_type: actionType })
    setLoading(false)
    if (res.success) {
      setLogs(res.data?.logs || [])
      setTotal(res.data?.total || 0)
    } else onNotify('error', res.error)
  }

  useEffect(() => {
    setPage(1)
    load(1)
  }, [actionType]) // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      <div className={`${CARD_CLS} flex flex-wrap items-center justify-between gap-3`}>
        <h3 className="text-lg font-black text-white">Vibe Activity Logs</h3>
        <div className="flex max-w-full flex-wrap gap-2">
          <select className="min-w-0 max-w-full flex-1 rounded-xl border border-white/10 bg-[#0a0c0f] px-3 py-2 text-xs text-white sm:flex-none" value={actionType} onChange={(e) => setActionType(e.target.value)}>
            <option value="">All Actions</option>
            <option value="vibe_track_import">Imports</option>
            <option value="vibe_youtube_add">YouTube Entries</option>
            <option value="vibe_license_update">License Updates</option>
            <option value="vibe_track_publish">Publish</option>
            <option value="vibe_track_unpublish">Unpublish</option>
            <option value="vibe_track_update">Metadata Updates</option>
            <option value="vibe_track_delete">Delete</option>
            <option value="vibe_settings_update">Settings Changes</option>
          </select>
          <button type="button" className={BTN_SECONDARY} onClick={() => load()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <div className={`${CARD_CLS} overflow-x-auto`}>
        <table className="w-full min-w-[620px] text-left text-xs">
          <thead>
            <tr className="border-b border-white/10 text-slate-400">
              <th className="py-2 pr-3">Timestamp</th>
              <th className="py-2 pr-3">Admin</th>
              <th className="py-2 pr-3">Action</th>
              <th className="py-2 pr-3">Status</th>
              <th className="py-2">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {logs.map((row) => (
              <tr key={row.id}>
                <td className="py-2 pr-3 text-slate-400 whitespace-nowrap font-mono text-[11px]">{row.created_at}</td>
                <td className="py-2 pr-3 text-slate-200">#{row.admin_id}</td>
                <td className="py-2 pr-3 text-amber-300 font-semibold">{row.action_type}</td>
                <td className="py-2 pr-3 text-slate-300">{row.status || 'ok'}</td>
                <td className="py-2 text-slate-300">{row.description}</td>
              </tr>
            ))}
            {logs.length === 0 && (
              <tr><td colSpan={5} className="py-6 text-center text-slate-500">No audit logs recorded yet.</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {total > 30 && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <span>Total: {total}</span>
          <div className="flex gap-2">
            <button type="button" className={BTN_SECONDARY} disabled={page <= 1} onClick={() => { setPage(page - 1); load(page - 1) }}>Prev</button>
            <button type="button" className={BTN_SECONDARY} disabled={page * 30 >= total} onClick={() => { setPage(page + 1); load(page + 1) }}>Next</button>
          </div>
        </div>
      )}
    </div>
  )
}

// ── 10. Vibe Settings Tab ──
export function VibeSettingsTab({
  onNotify,
  youtubePlaybackEnabled = null,
  canToggleYoutubePlayback = false,
  youtubeOnly = null,
  loadingFlags = false,
  pendingFlag,
  onReloadFlags,
  onToggleYoutubeOnly,
  onToggleYoutubePlayback,
}) {
  const [settings, setSettings] = useState(null)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [canEdit, setCanEdit] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let active = true
    getVibeSettings().then((res) => {
      if (!active) return
      if (res.success && res.data?.settings) {
        setSettings(res.data.settings)
        setCanEdit(Boolean(res.data?.can_edit))
      } else setLoadError(res.error || 'Could not load Vibe settings.')
    })
    return () => { active = false }
  }, [reload])

  const handleSave = async (e) => {
    e.preventDefault()
    if (!settings) return
    setSaving(true)
    const res = await updateVibeSettings(settings)
    setSaving(false)
    if (!res.success) onNotify('error', res.error)
    else {
      setSettings(res.data?.settings || settings)
      onNotify('success', 'JDLX Vibe settings saved. JDLX Chat remains unaffected.')
    }
  }

  return (
    <div className="space-y-4">
      <div className={CARD_CLS}>
        <h3 className="text-base font-black text-white">Listener playback</h3>
        <p className="mt-1 text-xs text-slate-400">These switches save immediately. Only published tracks with both rights verified and streaming permission can play.</p>
        {[
          {
            key: 'music_youtube', label: 'YouTube Playback', enabled: youtubePlaybackEnabled,
            toggle: onToggleYoutubePlayback,
            description: 'Allow eligible videos to play through the embedded YouTube player.',
          },
          {
            key: 'vibe_youtube_only', label: 'YouTube only', enabled: youtubeOnly,
            toggle: onToggleYoutubeOnly,
            description: 'Hide manual uploads and all imported audio from listeners. Tracks and licences stay in the admin panel. Turn this off to restore eligible audio.',
          },
        ].map(({ key, label, enabled, toggle, description }) => (
          <div key={key} className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
            <div className="min-w-0 flex-1 basis-56">
              <strong className="text-sm text-white">{label}</strong>
              <p id={key + '-help'} className="mt-1 text-xs text-slate-400">{description}</p>
            </div>
            <button
              type="button" role="switch" aria-label={label} aria-describedby={key + '-help'}
              aria-checked={Boolean(enabled)}
              disabled={!canToggleYoutubePlayback || loadingFlags || Boolean(pendingFlag) || enabled === null ||
                (key === 'vibe_youtube_only' && !enabled && !youtubePlaybackEnabled)}
              onClick={toggle}
              className={`inline-flex min-h-11 shrink-0 items-center justify-center rounded-xl px-3.5 py-2 text-xs font-black transition disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer ${
                enabled ? 'bg-emerald-500 text-black hover:bg-emerald-400'
                  : 'border border-amber-500/40 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
              }`}
            >
              {pendingFlag === key ? 'Updating…' : enabled === null ? 'Status unavailable' : enabled ? 'ON' : 'OFF'}
            </button>
          </div>
        ))}
        <div className="mt-3 text-xs text-amber-300" role="status">
          {!loadingFlags && (youtubeOnly === null || youtubePlaybackEnabled === null) &&
            <button type="button" className="underline" disabled={Boolean(pendingFlag)} onClick={onReloadFlags}>Reload playback settings</button>}
          {!canToggleYoutubePlayback && <p>Requires super_admin, admin, or manager role to change playback.</p>}
          {youtubeOnly && <p>Audio-only profile songs, mood songs and music statuses are paused while this is on.</p>}
          {youtubeOnly && youtubePlaybackEnabled && <p>Turning off YouTube Playback now will leave the catalogue empty.</p>}
          {youtubePlaybackEnabled === false && <p>{youtubeOnly
            ? 'No songs are available. Enable YouTube Playback or turn off YouTube only.'
            : 'Enable YouTube Playback first to switch to YouTube only.'}</p>}
        </div>
      </div>

      {!settings ? (
        <div className={`${CARD_CLS} text-xs text-slate-400 py-8 text-center`}>
          {loadError || 'Loading Vibe settings…'}
          {loadError && <button type="button" className="ml-2 underline" onClick={() => {
            setLoadError('')
            setReload(n => n + 1)
          }}>Retry</button>}
        </div>
      ) : <form onSubmit={handleSave} className="space-y-4">
      <div className={CARD_CLS}>
        <h3 className="text-lg font-black text-white">JDLX Vibe Settings</h3>
        <p className="text-xs text-slate-400 mt-0.5">
          Disabling JDLX Vibe or enabling maintenance mode never interrupts JDLX Chat messaging, calls, or E2EE. Online-only streaming is always enforced.
        </p>

        <div className="mt-4 space-y-3 text-sm">
          <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
            <span className="min-w-0">
              <strong className="block text-white">JDLX Vibe Available</strong>
              <span className="text-xs text-slate-400">Master toggle for music catalogue and streaming</span>
            </span>
            <input type="checkbox" className="shrink-0" disabled={!canEdit} checked={Boolean(settings.vibe_enabled)} onChange={(e) => setSettings({ ...settings, vibe_enabled: e.target.checked })} />
          </label>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
            <span className="min-w-0">
              <strong className="block text-white">Music Imports Enabled</strong>
              <span className="text-xs text-slate-400">Allow authorized admins to import verified CC0 Openverse tracks</span>
            </span>
            <input type="checkbox" className="shrink-0" disabled={!canEdit} checked={Boolean(settings.imports_enabled)} onChange={(e) => setSettings({ ...settings, imports_enabled: e.target.checked })} />
          </label>

          <label className="flex items-center justify-between gap-3 rounded-xl border border-white/10 p-3">
            <span className="min-w-0">
              <strong className="block text-white">Vibe Maintenance Mode</strong>
              <span className="text-xs text-slate-400">Pause listener access cleanly without affecting chat</span>
            </span>
            <input type="checkbox" className="shrink-0" disabled={!canEdit} checked={Boolean(settings.maintenance_mode)} onChange={(e) => setSettings({ ...settings, maintenance_mode: e.target.checked })} />
          </label>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <label className="text-xs text-slate-400 space-y-1">
              <span>Catalogue Visibility</span>
              <select className={INPUT_CLS} disabled={!canEdit} value={settings.catalogue_visibility} onChange={(e) => setSettings({ ...settings, catalogue_visibility: e.target.value })}>
                <option value="authenticated">Authenticated JDLX Chat users</option>
                <option value="hidden">Hidden</option>
              </select>
            </label>
            <label className="text-xs text-slate-400 space-y-1">
              <span>Maintenance Message</span>
              <input className={INPUT_CLS} disabled={!canEdit} value={settings.maintenance_message || ''} onChange={(e) => setSettings({ ...settings, maintenance_message: e.target.value })} placeholder="Optional notice shown to listeners" />
            </label>
          </div>

          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <label className="text-xs text-slate-400 space-y-1">
              <span>Stream / min</span>
              <input type="number" min={1} max={120} className={INPUT_CLS} disabled={!canEdit} value={settings.stream_rate_per_min} onChange={(e) => setSettings({ ...settings, stream_rate_per_min: Number(e.target.value) })} />
            </label>
            <label className="text-xs text-slate-400 space-y-1">
              <span>Stream / hour</span>
              <input type="number" min={10} max={1000} className={INPUT_CLS} disabled={!canEdit} value={settings.stream_rate_per_hour} onChange={(e) => setSettings({ ...settings, stream_rate_per_hour: Number(e.target.value) })} />
            </label>
            <label className="text-xs text-slate-400 space-y-1">
              <span>Daily Egress Cap (MB)</span>
              <input type="number" min={50} max={10000} className={INPUT_CLS} disabled={!canEdit} value={settings.daily_egress_cap_mb} onChange={(e) => setSettings({ ...settings, daily_egress_cap_mb: Number(e.target.value) })} />
            </label>
            <label className="text-xs text-slate-400 space-y-1">
              <span>Max Import (MB)</span>
              <input type="number" min={1} max={50} className={INPUT_CLS} disabled={!canEdit} value={settings.max_import_mb} onChange={(e) => setSettings({ ...settings, max_import_mb: Number(e.target.value) })} />
            </label>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          {!canEdit && <span className="min-w-0 text-xs text-amber-300">Read-only (requires <code>vibe.settings</code> permission).</span>}
          <button type="submit" className={`${BTN_PRIMARY} ml-auto`} disabled={!canEdit || saving}>
            <Save className="w-3.5 h-3.5" /> {saving ? 'Saving…' : 'Save Vibe Settings'}
          </button>
        </div>
        </div>
      </form>}
    </div>
  )
}
