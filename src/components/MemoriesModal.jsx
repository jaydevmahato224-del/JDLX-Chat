import { useEffect, useMemo, useState } from 'react'
import {
  Bookmark,
  Calendar,
  Download,
  Edit3,
  HardDrive,
  Lock,
  Loader2,
  Search,
  Smartphone,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { isCapacitorNative } from '../config'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { getCapabilityStatus } from '../utils/platformCapabilities'
import { saveBlobCrossPlatform } from '../utils/fileDownload'

const MEMORY_LABELS = [
  { key: 'all', label: 'All' },
  { key: 'moment', label: 'Moment' },
  { key: 'milestone', label: 'Milestone' },
  { key: 'quote', label: 'Quote' },
  { key: 'funny', label: 'Funny' },
  { key: 'important', label: 'Important' },
  { key: 'photo', label: 'Photo' },
]

function formatBytes(bytes) {
  const b = Number(bytes || 0)
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  return `${(b / (1024 * 1024)).toFixed(2)} MB`
}

function formatDateHeading(dateStr) {
  if (!dateStr) return 'Saved'
  const today = new Date().toISOString().slice(0, 10)
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10)
  if (dateStr === today) return 'Today'
  if (dateStr === yesterday) return 'Yesterday'
  const parsed = new Date(`${dateStr}T00:00:00Z`)
  if (Number.isNaN(parsed.getTime())) return dateStr
  return parsed.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
}

export default function MemoriesModal({
  open = false,
  onClose,
  activeRoomId = null,
  onOpenAppOnlyNotice,
  isLight = false,
}) {
  const {
    memories,
    memoriesStats,
    memoriesLoading,
    fetchMemories,
    updateMemory,
    deleteMemory,
    cleanupMemoriesStorage,
    trackInnovationEvent,
  } = useChatStore(useShallow((s) => ({
    memories: s.memories,
    memoriesStats: s.memoriesStats,
    memoriesLoading: s.memoriesLoading,
    fetchMemories: s.fetchMemories,
    updateMemory: s.updateMemory,
    deleteMemory: s.deleteMemory,
    cleanupMemoriesStorage: s.cleanupMemoriesStorage,
    trackInnovationEvent: s.trackInnovationEvent,
  })))

  const dialogRef = useDialogA11y(open, onClose)
  const [view, setView] = useState('timeline') // 'timeline' | 'storage'
  const [scope, setScope] = useState('all') // 'all' | 'room'
  const [labelFilter, setLabelFilter] = useState('all')
  const [searchQuery, setSearchQuery] = useState('')
  const [editingId, setEditingId] = useState(null)
  const [editLabel, setEditLabel] = useState('moment')
  const [editNote, setEditNote] = useState('')
  const [savingEdit, setSavingEdit] = useState(false)
  const [cleanupPreview, setCleanupPreview] = useState(null)
  const [pendingCleanupPayload, setPendingCleanupPayload] = useState(null)
  const [cleanupBusy, setCleanupBusy] = useState(false)

  useEffect(() => {
    if (!open) return
    setCleanupPreview(null)
    setPendingCleanupPayload(null)
    setEditingId(null)
    fetchMemories()
  }, [open, fetchMemories])

  const filteredMemories = useMemo(() => {
    const q = searchQuery.trim().toLowerCase()
    return (memories || []).filter((item) => {
      if (scope === 'room' && activeRoomId && String(item.room_id) !== String(activeRoomId)) {
        return false
      }
      if (labelFilter !== 'all' && item.label !== labelFilter) {
        return false
      }
      if (!q) return true
      return (
        String(item.text || '').toLowerCase().includes(q)
        || String(item.note || '').toLowerCase().includes(q)
        || String(item.sender_name || '').toLowerCase().includes(q)
        || String(item.room_title || '').toLowerCase().includes(q)
        || String(item.event_date || '').toLowerCase().includes(q)
      )
    })
  }, [memories, scope, activeRoomId, labelFilter, searchQuery])

  const groupedTimeline = useMemo(() => {
    const groups = new Map()
    for (const m of filteredMemories) {
      const key = m.event_date || 'Saved'
      if (!groups.has(key)) groups.set(key, [])
      groups.get(key).push(m)
    }
    return Array.from(groups.entries())
  }, [filteredMemories])

  if (!open) return null

  const startEdit = (item) => {
    setEditingId(item.id)
    setEditLabel(item.label || 'moment')
    setEditNote(item.note || '')
  }

  const saveEdit = async (memoryId) => {
    setSavingEdit(true)
    const res = await updateMemory(memoryId, { label: editLabel, note: editNote })
    setSavingEdit(false)
    if (res?.success) {
      toast.success('Memory updated')
      setEditingId(null)
    } else {
      toast.error(res?.error || 'Could not update memory')
    }
  }

  const handleDelete = async (memoryId) => {
    const ok = await deleteMemory(memoryId)
    if (ok) {
      toast.success('Removed from Our Memories')
    } else {
      toast.error('Could not remove memory')
    }
  }

  const handleExportJson = async () => {
    try {
      const exportPayload = {
        exported_at: new Date().toISOString(),
        privacy: 'Private E2EE personal export from JDLX Chat',
        count: filteredMemories.length,
        memories: filteredMemories.map((m) => ({
          event_date: m.event_date,
          label: m.label,
          sender_name: m.sender_name,
          room_title: m.room_title || null,
          text: m.text,
          note: m.note,
          original_created_at: m.original_created_at,
        })),
      }
      const blob = new Blob([JSON.stringify(exportPayload, null, 2)], { type: 'application/json' })
      const filename = `jdlx-memories-${new Date().toISOString().slice(0, 10)}.json`
      const result = await saveBlobCrossPlatform({ blob, filename, mimeType: 'application/json' })
      if (result?.ok) {
        trackInnovationEvent('our_memories', 'memory_exported')
        toast.success(isCapacitorNative() ? 'Memories saved to Downloads' : 'Decrypted Memories exported locally')
      } else if (!result?.cancelled) {
        toast.error(result?.error || 'Could not export memories')
      }
    } catch {
      toast.error('Could not export memories')
    }
  }

  const handlePreviewCleanup = async (payload) => {
    setCleanupBusy(true)
    const res = await cleanupMemoriesStorage({ ...payload, dry_run: true })
    setCleanupBusy(false)
    if (res?.success) {
      setCleanupPreview(res)
      setPendingCleanupPayload(payload)
    } else {
      toast.error(res?.error || 'Could not preview storage cleanup')
    }
  }

  const handleConfirmCleanup = async () => {
    if (!pendingCleanupPayload) return
    setCleanupBusy(true)
    const res = await cleanupMemoriesStorage({ ...pendingCleanupPayload, confirm: true, dry_run: false })
    setCleanupBusy(false)
    if (res?.success) {
      toast.success(`Cleaned ${res.deleted_count} saved memory item(s)`)
      setCleanupPreview(null)
      setPendingCleanupPayload(null)
    } else {
      toast.error(res?.error || 'Cleanup failed')
    }
  }

  const handleOfflineVaultAction = () => {
    const cap = getCapabilityStatus('memories_offline_vault')
    if (!cap.supported) {
      onOpenAppOnlyNotice?.(
        'Offline Encrypted Memories Vault',
        'Keep your private Memories timeline cached securely offline inside the JDLX Chat Android app.'
      )
      return
    }
    toast.success('Offline E2EE vault is active on your Android device!')
  }

  return (
    <div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Our Memories"
        tabIndex={-1}
        className={`w-full max-w-2xl rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[88dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#121216] border-white/10 text-white'
        }`}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-11 h-1 rounded-full bg-zinc-500/35" />
        </div>
        {/* Header */}
        <div className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
          isLight ? 'border-slate-100 bg-slate-50/70' : 'border-white/10 bg-[#18181f]'
        }`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-rose-500 to-amber-500 text-white flex items-center justify-center shrink-0 shadow-sm">
              <Bookmark className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-tight flex items-center gap-1.5">
                <span>Our Memories</span>
                <Lock className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              </h2>
              <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Private per-user timeline • End-to-End Encrypted
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-xl cursor-pointer transition-colors ${
              isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
            }`}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Navigation & Scope */}
        <div className={`px-5 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 ${
          isLight ? 'border-slate-100' : 'border-white/5'
        }`}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setView('timeline')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black cursor-pointer ${
                view === 'timeline'
                  ? 'bg-[#facc15] text-black'
                  : isLight ? 'bg-slate-100 text-slate-600' : 'bg-[#1e1e26] text-zinc-300'
              }`}
            >
              Timeline ({memoriesStats?.total_count ?? memories.length})
            </button>
            <button
              type="button"
              onClick={() => setView('storage')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black cursor-pointer flex items-center gap-1.5 ${
                view === 'storage'
                  ? 'bg-[#facc15] text-black'
                  : isLight ? 'bg-slate-100 text-slate-600' : 'bg-[#1e1e26] text-zinc-300'
              }`}
            >
              <HardDrive className="w-3.5 h-3.5" />
              <span>Export & Storage</span>
            </button>
          </div>

          {activeRoomId && view === 'timeline' && (
            <div className={`inline-flex rounded-xl p-0.5 border ${
              isLight ? 'bg-slate-100 border-slate-200' : 'bg-[#1a1a22] border-white/10'
            }`}>
              <button
                type="button"
                onClick={() => setScope('all')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                  scope === 'all' ? 'bg-[#facc15] text-black' : ''
                }`}
              >
                All Chats
              </button>
              <button
                type="button"
                onClick={() => setScope('room')}
                className={`px-2.5 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                  scope === 'room' ? 'bg-[#facc15] text-black' : ''
                }`}
              >
                This Chat
              </button>
            </div>
          )}
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">
          {view === 'timeline' ? (
            <>
              {/* Local search + Label filter */}
              <div className="space-y-2.5">
                <div className="relative">
                  <Search className={`w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 ${
                    isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`} />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Search memories, notes, senders locally..."
                    className={`w-full pl-9 pr-3.5 py-2.5 rounded-xl border text-xs outline-none ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                        : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                    }`}
                  />
                </div>
                <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                  {MEMORY_LABELS.map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => setLabelFilter(opt.key)}
                      className={`px-2.5 py-1 rounded-xl text-[10px] font-black whitespace-nowrap cursor-pointer ${
                        labelFilter === opt.key
                          ? 'bg-[#facc15] text-black'
                          : isLight ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-[#1c1c24] text-zinc-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Timeline List */}
              {memoriesLoading && memories.length === 0 ? (
                <div className="py-12 flex flex-col items-center justify-center gap-2 opacity-70">
                  <Loader2 className="w-6 h-6 animate-spin text-[#facc15]" />
                  <p className="text-xs font-bold">Decrypting your private memories...</p>
                </div>
              ) : groupedTimeline.length === 0 ? (
                <div className="py-12 text-center space-y-2">
                  <Sparkles className="w-8 h-8 mx-auto text-[#facc15] opacity-80" />
                  <p className="text-xs font-black">No saved memories yet</p>
                  <p className={`text-[11px] max-w-xs mx-auto ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Open any message's action menu and tap "Save to Memories". Everything you save stays strictly private to you.
                  </p>
                </div>
              ) : (
                <div className="space-y-5">
                  {groupedTimeline.map(([dateKey, items]) => (
                    <div key={dateKey} className="space-y-2.5">
                      <div className="flex items-center gap-2">
                        <Calendar className="w-3.5 h-3.5 text-[#facc15]" />
                        <h3 className={`text-[11px] font-black uppercase tracking-wider ${
                          isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}>
                          {formatDateHeading(dateKey)}
                        </h3>
                      </div>

                      <div className="space-y-2.5">
                        {items.map((item) => (
                          <div
                            key={item.id}
                            className={`rounded-2xl border p-3.5 space-y-2 ${
                              isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase bg-[#facc15]/15 text-[#facc15]">
                                  {item.label || 'moment'}
                                </span>
                                <span className="text-xs font-bold truncate">
                                  {item.sender_name || item.room_title || 'Chat Moment'}
                                </span>
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                {!item.locked && (
                                  <button
                                    type="button"
                                    onClick={() => startEdit(item)}
                                    className={`p-1.5 rounded-lg cursor-pointer ${
                                      isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
                                    }`}
                                    aria-label="Edit note or label"
                                  >
                                    <Edit3 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => handleDelete(item.id)}
                                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                                  aria-label="Remove memory"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>

                            <p className={`text-xs leading-relaxed whitespace-pre-wrap break-words ${
                              item.locked ? 'italic text-amber-400' : ''
                            }`}>
                              {item.text}
                            </p>

                            {editingId === item.id ? (
                              <div className={`pt-2 border-t space-y-2 ${
                                isLight ? 'border-slate-200' : 'border-white/10'
                              }`}>
                                <div className="flex flex-wrap gap-1.5">
                                  {MEMORY_LABELS.filter((l) => l.key !== 'all').map((l) => (
                                    <button
                                      key={l.key}
                                      type="button"
                                      onClick={() => setEditLabel(l.key)}
                                      className={`px-2 py-1 rounded-lg text-[10px] font-black cursor-pointer ${
                                        editLabel === l.key
                                          ? 'bg-[#facc15] text-black'
                                          : isLight ? 'bg-white border border-slate-200 text-slate-600' : 'bg-white/5 text-zinc-400'
                                      }`}
                                    >
                                      {l.label}
                                    </button>
                                  ))}
                                </div>
                                <input
                                  type="text"
                                  maxLength={240}
                                  value={editNote}
                                  onChange={(e) => setEditNote(e.target.value)}
                                  placeholder="Add a personal encrypted note..."
                                  className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                                    isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-black/30 border-white/10 text-white'
                                  }`}
                                />
                                <div className="flex justify-end gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setEditingId(null)}
                                    className="px-3 py-1 rounded-xl text-[11px] font-bold opacity-75 cursor-pointer"
                                  >
                                    Cancel
                                  </button>
                                  <button
                                    type="button"
                                    disabled={savingEdit}
                                    onClick={() => saveEdit(item.id)}
                                    className="px-3 py-1 rounded-xl bg-[#facc15] text-black text-[11px] font-black cursor-pointer disabled:opacity-50"
                                  >
                                    {savingEdit ? 'Saving...' : 'Save'}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              item.note && (
                                <p className={`text-[11px] italic rounded-xl px-2.5 py-1.5 ${
                                  isLight ? 'bg-white text-slate-600 border border-slate-200' : 'bg-black/25 text-zinc-300'
                                }`}>
                                  Note: {item.note}
                                </p>
                              )
                            )}
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : (
            <div className="space-y-4">
              {/* Storage Summary */}
              <div className={`rounded-2xl border p-4 grid grid-cols-2 gap-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
              }`}>
                <div>
                  <p className={`text-[10px] font-black uppercase ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Saved Items
                  </p>
                  <p className="text-xl font-black mt-0.5">{memoriesStats?.total_count ?? memories.length}</p>
                </div>
                <div>
                  <p className={`text-[10px] font-black uppercase ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Encrypted Footprint
                  </p>
                  <p className="text-xl font-black mt-0.5">{formatBytes(memoriesStats?.approx_bytes)}</p>
                </div>
              </div>

              {/* Export Card */}
              <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
              }`}>
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-black">Export Local Decrypted JSON</p>
                  <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Downloads your unlocked memories directly from this device.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={!filteredMemories.length}
                  onClick={handleExportJson}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#facc15] text-black text-xs font-black shrink-0 disabled:opacity-40 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export
                </button>
              </div>

              {/* Offline APK Vault */}
              <div className={`rounded-2xl border p-4 flex flex-wrap items-center justify-between gap-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
              }`}>
                <div className="flex items-start gap-2.5 min-w-0 flex-1">
                  <Smartphone className="w-4 h-4 text-[#facc15] shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <p className="text-xs font-black">Offline Encrypted Vault (Android APK)</p>
                    <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      {isCapacitorNative()
                        ? 'Your private Memories stay encrypted inside the app.'
                        : 'Website cannot store an offline app vault. Available in Android APK.'}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleOfflineVaultAction}
                  className="px-3 py-1.5 rounded-xl bg-[#facc15]/15 text-[#facc15] text-[11px] font-black shrink-0 cursor-pointer"
                >
                  {isCapacitorNative() ? 'Active' : 'Use App'}
                </button>
              </div>

              {/* Cleanup Controls */}
              <div className={`rounded-2xl border p-4 space-y-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
              }`}>
                <p className="text-xs font-black">Storage Cleanup Controls</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={cleanupBusy}
                    onClick={() => handlePreviewCleanup({ mode: 'older_than_days', days: 90 })}
                    className={`px-3 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                      isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-white/5 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    Prune &gt; 90 Days
                  </button>
                  <button
                    type="button"
                    disabled={cleanupBusy}
                    onClick={() => handlePreviewCleanup({ mode: 'keep_latest', keep_latest: 50 })}
                    className={`px-3 py-2 rounded-xl border text-[11px] font-bold cursor-pointer ${
                      isLight ? 'bg-white border-slate-200 hover:bg-slate-100' : 'bg-white/5 border-white/10 hover:bg-white/10'
                    }`}
                  >
                    Keep Latest 50
                  </button>
                  <button
                    type="button"
                    disabled={cleanupBusy}
                    onClick={() => handlePreviewCleanup({ mode: 'all' })}
                    className="px-3 py-2 rounded-xl bg-rose-500/15 text-rose-400 text-[11px] font-bold hover:bg-rose-500/25 cursor-pointer"
                  >
                    Clear All Memories
                  </button>
                </div>

                {cleanupPreview && (
                  <div className={`rounded-xl border p-3 flex items-center justify-between gap-3 ${
                    isLight ? 'bg-amber-50 border-amber-200 text-amber-950' : 'bg-amber-500/10 border-amber-500/30 text-amber-100'
                  }`}>
                    <p className="text-[11px] font-bold">
                      Preview: {cleanupPreview.deleted_count} item(s) ({formatBytes(cleanupPreview.freed_approx_bytes)}) will be deleted.
                      {cleanupPreview.remaining_count} will remain.
                    </p>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setCleanupPreview(null)
                          setPendingCleanupPayload(null)
                        }}
                        className="px-2.5 py-1 rounded-lg text-[10px] font-bold opacity-80 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        disabled={cleanupBusy || cleanupPreview.deleted_count === 0}
                        onClick={handleConfirmCleanup}
                        className="px-3 py-1 rounded-lg bg-rose-500 text-white text-[10px] font-black cursor-pointer disabled:opacity-40"
                      >
                        Confirm Delete
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
