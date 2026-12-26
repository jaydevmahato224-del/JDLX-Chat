import { useCallback, useEffect, useState } from 'react'
import {
  Activity,
  AudioWaveform,
  BarChart3,
  CheckCircle2,
  Download,
  FolderKanban,
  HardDrive,
  ListMusic,
  Search,
  Settings,
  ShieldCheck,
  Upload,
  Video,
  AlertTriangle,
} from 'lucide-react'
import { getVibeCategories, getVibeOverview, getVibeStatus } from './vibeAdminApi'
import VibeUploadTab from './VibeUploadTab'
import VibeYouTubeTab from './VibeYouTubeTab'
import {
  VibeDiscoverTab,
  VibeImporterTab,
  VibeLicensesTab,
  VibeOverviewTab,
  VibeTracksTab,
} from './VibeAdminTabsA'
import {
  VibeAnalyticsTab,
  VibeCategoriesTab,
  VibeLogsTab,
  VibeSettingsTab,
  VibeStorageTab,
} from './VibeAdminTabsB'

const VIBE_TABS = [
  { id: 'overview', label: 'Overview', icon: BarChart3 },
  { id: 'upload', label: 'Upload Music', icon: Upload },
  { id: 'youtube', label: 'Add YouTube', icon: Video },
  { id: 'discover', label: 'Discover Music', icon: Search },
  { id: 'importer', label: 'Music Importer', icon: Download },
  { id: 'tracks', label: 'Track Management', icon: ListMusic },
  { id: 'licenses', label: 'License Verification', icon: ShieldCheck },
  { id: 'categories', label: 'Categories', icon: FolderKanban },
  { id: 'analytics', label: 'Analytics', icon: Activity },
  { id: 'storage', label: 'Storage and Usage', icon: HardDrive },
  { id: 'logs', label: 'Activity Logs', icon: Activity },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export default function VibeAdminSection() {
  const [activeTab, setActiveTab] = useState('overview')
  const [licenseFocusTrackId, setLicenseFocusTrackId] = useState('')
  const [overview, setOverview] = useState(null)
  const [statusData, setStatusData] = useState(null)
  const [categories, setCategories] = useState([])
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState(null)

  const notify = useCallback((type, text) => {
    setNotice({ type, text })
  }, [])

  const loadCore = useCallback(async () => {
    setLoading(true)
    const [ovRes, stRes, catRes] = await Promise.all([
      getVibeOverview(),
      getVibeStatus(),
      getVibeCategories(),
    ])
    setLoading(false)
    if (ovRes.success) setOverview(ovRes.data)
    if (stRes.success) setStatusData(stRes.data)
    if (catRes.success) setCategories(catRes.data?.categories || [])
    if (!ovRes.success) notify('error', ovRes.error)
  }, [notify])

  const loadCategoriesOnly = useCallback(async () => {
    const res = await getVibeCategories()
    if (res.success) setCategories(res.data?.categories || [])
  }, [])

  useEffect(() => {
    loadCore()
  }, [loadCore])

  const permissions = new Set(overview?.permissions || statusData?.permissions || [])
  const canImport = permissions.has('vibe.import')
  const canVerify = permissions.has('vibe.verify_license')
  const canPublish = permissions.has('vibe.publish')
  const canDelete = permissions.has('vibe.delete')

  return (
    <div className="min-w-0 space-y-4 sm:space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-2.5 sm:gap-3">
          <div className="flex h-9 w-9 sm:h-10 sm:w-10 shrink-0 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
            <AudioWaveform className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-black text-white">JDLX Vibe</h2>
            <p className="text-xs text-slate-400 break-words">
              Isolated music catalogue, licensing, private B2 storage, and online-only streaming controls
            </p>
          </div>
        </div>
        {overview?.role && (
          <span className="shrink-0 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold text-slate-300">
            Role: {overview.role}
          </span>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-start justify-between gap-2 sm:gap-3 rounded-xl border p-3 text-xs ${
            notice.type === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          <span className="flex min-w-0 items-start gap-2 break-words">
            {notice.type === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0 mt-px" /> : <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" />}
            <span className="min-w-0">{notice.text}</span>
          </span>
          <button type="button" onClick={() => setNotice(null)} className="shrink-0 whitespace-nowrap text-xs font-bold opacity-80 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <nav className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 overscroll-x-contain" aria-label="JDLX Vibe admin sections">
        {VIBE_TABS.map((tab) => {
          const active = activeTab === tab.id
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-3 py-2 text-xs font-bold transition cursor-pointer ${
                active
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-400'
                  : 'border-white/10 bg-[#0f1114] text-slate-400 hover:text-white'
              }`}
            >
              <tab.icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          )
        })}
      </nav>

      {activeTab === 'overview' && (
        <VibeOverviewTab
          overview={overview}
          statusData={statusData}
          loading={loading}
          onRefresh={loadCore}
          onNavigateTab={setActiveTab}
        />
      )}
      {activeTab === 'upload' && (
        <VibeUploadTab
          canImport={canImport}
          categories={categories}
          maxImportMb={overview?.settings?.max_import_mb ?? 50}
          importsEnabled={overview?.settings?.imports_enabled !== false}
          onUploaded={loadCore}
          onNavigateTab={setActiveTab}
          onNotify={notify}
        />
      )}
      {activeTab === 'youtube' && (
        <VibeYouTubeTab
          canImport={canImport}
          categories={categories}
          importsEnabled={overview?.settings?.imports_enabled !== false}
          onCreated={loadCore}
          onNavigateTab={setActiveTab}
          onNotify={notify}
        />
      )}
      {activeTab === 'discover' && (
        <VibeDiscoverTab
          canImport={canImport}
          categories={categories}
          onImported={loadCore}
          onNotify={notify}
        />
      )}
      {activeTab === 'importer' && (
        <VibeImporterTab
          canImport={canImport}
          categories={categories}
          onNotify={notify}
        />
      )}
      {activeTab === 'tracks' && (
        <VibeTracksTab
          canPublish={canPublish}
          canVerify={canVerify}
          canDelete={canDelete}
          categories={categories}
          onOpenLicenseVerify={(trackId) => {
            setLicenseFocusTrackId(trackId)
            setActiveTab('licenses')
          }}
          onNotify={notify}
        />
      )}
      {activeTab === 'licenses' && (
        <VibeLicensesTab
          canVerify={canVerify}
          focusTrackId={licenseFocusTrackId}
          onClearFocus={() => setLicenseFocusTrackId('')}
          onNotify={notify}
        />
      )}
      {activeTab === 'categories' && (
        <VibeCategoriesTab
          categories={categories}
          canPublish={canPublish}
          onReloadCategories={loadCategoriesOnly}
          onNotify={notify}
        />
      )}
      {activeTab === 'analytics' && <VibeAnalyticsTab onNotify={notify} />}
      {activeTab === 'storage' && <VibeStorageTab onNotify={notify} />}
      {activeTab === 'logs' && <VibeLogsTab onNotify={notify} />}
      {activeTab === 'settings' && <VibeSettingsTab onNotify={notify} />}
    </div>
  )
}
