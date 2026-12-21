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
  AlertTriangle,
} from 'lucide-react'
import { getVibeCategories, getVibeOverview, getVibeStatus } from './vibeAdminApi'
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
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-400">
            <AudioWaveform className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-2xl font-black text-white">JDLX Vibe</h2>
            <p className="text-xs text-slate-400">
              Isolated music catalogue, licensing, private B2 storage, and online-only streaming controls
            </p>
          </div>
        </div>
        {overview?.role && (
          <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 text-[11px] font-bold text-slate-300">
            Role: {overview.role}
          </span>
        )}
      </div>

      {notice && (
        <div
          className={`flex items-center justify-between gap-3 rounded-xl border p-3 text-xs ${
            notice.type === 'error'
              ? 'border-rose-500/30 bg-rose-500/10 text-rose-300'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
          }`}
        >
          <span className="flex items-center gap-2">
            {notice.type === 'error' ? <AlertTriangle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
            {notice.text}
          </span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs font-bold opacity-80 hover:opacity-100">Dismiss</button>
        </div>
      )}

      <nav className="flex gap-1.5 overflow-x-auto pb-1" aria-label="JDLX Vibe admin sections">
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
          canDelete={canDelete}
          categories={categories}
          onNotify={notify}
        />
      )}
      {activeTab === 'licenses' && (
        <VibeLicensesTab
          canVerify={canVerify}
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
