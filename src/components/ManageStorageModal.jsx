import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Database,
  FileText,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Lock,
  Mic,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Users,
  Video,
  X,
} from 'lucide-react'
import AvatarImage from './AvatarImage'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { triggerHaptic } from '../utils/haptics'
import {
  clearDisposableAppCache,
  deleteStorageMediaItems,
  formatStorageBytes,
  inspectAppStorage,
} from '../utils/storageManager'
import { filterStorageMediaItems } from '../utils/storageManagerHelpers'

const SEGMENT_COLORS = {
  media: 'bg-amber-500',
  messages: 'bg-emerald-500',
  cache: 'bg-sky-500',
  vault: 'bg-purple-500',
}

function MediaKindIcon({ messageType, className = 'w-4 h-4' }) {
  const kind = String(messageType || '').toLowerCase()
  if (kind === 'video') return <Video className={`${className} text-rose-500`} />
  if (kind === 'audio' || kind === 'voice') return <Mic className={`${className} text-emerald-500`} />
  if (kind === 'document' || kind === 'file') return <FileText className={`${className} text-sky-500`} />
  return <ImageIcon className={`${className} text-amber-500`} />
}

const ManageStorageModal = memo(function ManageStorageModal({
  open,
  presence,
  dialogRef,
  isLight,
  isNative,
  uid,
  identity,
  conversations,
  getContactDisplayName,
  downloadDestination,
  onChangeDownloadDestination,
  onClearChat,
  requestConfirm,
  onStatsUpdated,
  onToast,
  onClose,
}) {
  const [loading, setLoading] = useState(false)
  const [busyAction, setBusyAction] = useState('')
  const [stats, setStats] = useState(null)
  const [mediaFilter, setMediaFilter] = useState('large')
  const [selectedKeys, setSelectedKeys] = useState([])
  const [chatSearch, setChatSearch] = useState('')
  const onStatsUpdatedRef = useRef(onStatsUpdated)
  onStatsUpdatedRef.current = onStatsUpdated
  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations
  const getContactDisplayNameRef = useRef(getContactDisplayName)
  getContactDisplayNameRef.current = getContactDisplayName
  const didAutoSwitchRef = useRef(false)

  const refreshStorage = useCallback(async () => {
    if (!uid) return null
    setLoading(true)
    try {
      const next = await inspectAppStorage({
        uid,
        identity,
        conversations: conversationsRef.current,
        getContactDisplayName: getContactDisplayNameRef.current,
      })
      setStats(next)
      onStatsUpdatedRef.current?.(next)
      setSelectedKeys((prev) => {
        const valid = new Set(next.mediaItems.map((m) => m.key))
        return prev.filter((k) => valid.has(k))
      })
      return next
    } finally {
      setLoading(false)
    }
  }, [uid, identity])

  useEffect(() => {
    if (!open) {
      didAutoSwitchRef.current = false
      setSelectedKeys([])
      setChatSearch('')
      return undefined
    }
    refreshStorage()
    return undefined
  }, [open, refreshStorage])

  // If the "Larger than 1 MB" bucket is empty when opened, auto-switch once to All Media
  useEffect(() => {
    if (!open || !stats || didAutoSwitchRef.current) return
    if (mediaFilter === 'large' && stats.largeItemsCount === 0 && stats.totalMediaCount > 0) {
      didAutoSwitchRef.current = true
      setMediaFilter('all')
    }
  }, [open, stats, mediaFilter])

  const filteredMedia = useMemo(() => {
    if (!stats?.mediaItems) return []
    return filterStorageMediaItems(stats.mediaItems, { filter: mediaFilter })
  }, [stats, mediaFilter])

  const selectedMediaItems = useMemo(() => {
    if (!stats?.mediaItems || !selectedKeys.length) return []
    const keySet = new Set(selectedKeys)
    return stats.mediaItems.filter((item) => keySet.has(item.key))
  }, [stats, selectedKeys])

  const selectedTotalBytes = useMemo(
    () => selectedMediaItems.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0),
    [selectedMediaItems]
  )

  const filteredChats = useMemo(() => {
    const list = stats?.chats || []
    const q = chatSearch.trim().toLowerCase()
    if (!q) return list
    return list.filter((c) => c.title.toLowerCase().includes(q))
  }, [stats, chatSearch])

  if (!presence?.mounted) return null

  const platformBadge = stats?.platform === 'apk'
    ? 'Android APK'
    : stats?.platform === 'pwa'
      ? 'Installed PWA'
      : isNative
        ? 'Android APK'
        : 'Web / PWA'

  const toggleMediaSelection = (key) => {
    triggerHaptic('light')
    setSelectedKeys((prev) => (
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    ))
  }

  const allFilteredSelected =
    filteredMedia.length > 0 && filteredMedia.every((item) => selectedKeys.includes(item.key))

  const handleToggleSelectAll = () => {
    triggerHaptic('light')
    if (allFilteredSelected) {
      const visible = new Set(filteredMedia.map((item) => item.key))
      setSelectedKeys((prev) => prev.filter((k) => !visible.has(k)))
    } else {
      const merged = new Set([...selectedKeys, ...filteredMedia.map((item) => item.key)])
      setSelectedKeys(Array.from(merged))
    }
  }

  const handleClearCache = async () => {
    if (busyAction) return
    triggerHaptic('light')
    setBusyAction('cache')
    try {
      const res = await clearDisposableAppCache({ uid, isNative })
      await refreshStorage()
      const freedText = res.freedBytes > 0 ? ` (${formatStorageBytes(res.freedBytes)} freed)` : ''
      onToast?.success?.(`App & chat cache cleared${freedText}`)
    } catch {
      onToast?.error?.('Could not clear app cache')
    } finally {
      setBusyAction('')
    }
  }

  const handleDeleteSelectedMedia = () => {
    if (busyAction || selectedMediaItems.length === 0) return
    const hasArchiveItems = selectedMediaItems.some((item) => item.source === 'archive')
    const count = selectedMediaItems.length
    const sizeText = formatStorageBytes(selectedTotalBytes)
    const msg = hasArchiveItems
      ? `Delete ${count} selected file(s) (${sizeText}) from this device? Messages stay in chat, and recent files can re-download from the server, while older archived media already cleared from the server cannot be restored.`
      : `Delete ${count} selected downloaded file(s) (${sizeText}) from JDLX Chat storage?`

    const performDelete = async () => {
      setBusyAction('media')
      try {
        const res = await deleteStorageMediaItems({ uid, items: selectedMediaItems })
        setSelectedKeys([])
        await refreshStorage()
        if (res.removedCount > 0) {
          onToast?.success?.(`Removed ${res.removedCount} file(s) (${formatStorageBytes(res.freedBytes)} freed)`)
        } else {
          onToast?.error?.('Could not delete selected files')
        }
      } finally {
        setBusyAction('')
      }
    }

    if (typeof requestConfirm === 'function') {
      requestConfirm({
        title: `Delete ${count} media file${count === 1 ? '' : 's'}?`,
        message: msg,
        confirmLabel: `Delete (${sizeText})`,
        destructive: true,
        icon: 'trash',
        onConfirm: performDelete,
      })
    } else {
      void performDelete()
    }
  }

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Manage storage"
        tabIndex={-1}
        className={`w-full max-w-xl rounded-t-[26px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden max-h-[92dvh] sm:max-h-[88dvh] flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${sheetModalMotionClass(presence.isClosing, 'sm')} ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Header */}
        <div
          className={`px-4 sm:px-5 pt-2 pb-3 border-b flex items-center justify-between gap-2 shrink-0 ${
            isLight ? 'border-slate-200 bg-slate-50/75' : 'border-white/[0.07] bg-[#141519]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                isLight
                  ? 'bg-amber-100 border-amber-200 text-amber-700'
                  : 'bg-yellow-500/15 border-[#facc15]/30 text-[#facc15]'
              }`}
            >
              <HardDrive className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 flex-wrap">
                <h3 className="text-sm sm:text-base font-bold tracking-tight truncate">
                  Manage Storage
                </h3>
                <span
                  className={`px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                    isLight
                      ? 'bg-slate-100 border-slate-200 text-slate-600'
                      : 'bg-white/[0.06] border-white/10 text-zinc-300'
                  }`}
                >
                  {platformBadge}
                </span>
              </div>
              <p className={`text-[10.5px] font-medium truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Media, encrypted archive, and disposable app cache
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                refreshStorage()
              }}
              disabled={loading}
              aria-label="Refresh storage stats"
              title="Refresh"
              className={`p-2 rounded-xl transition cursor-pointer ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onClose?.()
              }}
              aria-label="Close manage storage"
              className={`p-2 rounded-xl transition cursor-pointer ${
                isLight
                  ? 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-800'
                  : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
              }`}
            >
              <X className="w-4.5 h-4.5" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-4 py-4 sm:p-5 space-y-5 custom-scrollbar">
          {/* 1. WhatsApp-style Storage Usage Bar */}
          <div
            className={`p-4 rounded-2xl border space-y-3 ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#16171c] border-white/[0.07]'
            }`}
          >
            <div className="flex items-end justify-between gap-3">
              <div>
                <span className={`text-[10px] font-black uppercase tracking-wider block ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Used by JDLX Chat
                </span>
                <div className="flex items-baseline gap-2 mt-0.5">
                  <span className="text-2xl font-black tracking-tight text-amber-500">
                    {stats ? stats.formattedTotal : '…'}
                  </span>
                  {stats && (
                    <span className={`text-[11px] font-semibold ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      {stats.totalMessageCount} msgs · {stats.totalMediaCount} files
                    </span>
                  )}
                </div>
              </div>
              {stats?.deviceFreeBytes > 0 && (
                <div className="text-right shrink-0">
                  <span className={`text-[10px] font-black uppercase tracking-wider block ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Device Free
                  </span>
                  <span className={`text-sm font-black ${isLight ? 'text-slate-700' : 'text-zinc-200'}`}>
                    {formatStorageBytes(stats.deviceFreeBytes)}
                  </span>
                </div>
              )}
            </div>

            {/* Stacked Progress Bar */}
            <div
              className={`h-3 w-full rounded-full overflow-hidden flex gap-0.5 ${
                isLight ? 'bg-slate-200' : 'bg-white/[0.07]'
              }`}
              aria-label="Storage breakdown bar"
            >
              {(stats?.segments || []).map((seg) => (
                seg.percent > 0 ? (
                  <div
                    key={seg.id}
                    style={{ width: `${seg.percent}%` }}
                    className={`h-full ${SEGMENT_COLORS[seg.id] || 'bg-zinc-500'} transition-all duration-300`}
                    title={`${seg.label}: ${formatStorageBytes(seg.bytes)}`}
                  />
                ) : null
              ))}
            </div>

            {/* Legend */}
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              {(stats?.segments || []).map((seg) => (
                <div key={seg.id} className="flex items-center justify-between gap-2 text-[11px]">
                  <span className="flex items-center gap-1.5 min-w-0">
                    <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${SEGMENT_COLORS[seg.id] || 'bg-zinc-500'}`} />
                    <span className={`truncate font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                      {seg.label}
                    </span>
                  </span>
                  <span className={`font-mono font-bold shrink-0 ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                    {formatStorageBytes(seg.bytes)}
                  </span>
                </div>
              ))}
            </div>

            {/* Clear Disposable Cache Action */}
            <div
              className={`pt-3 border-t flex items-center justify-between gap-3 ${
                isLight ? 'border-slate-200/80' : 'border-white/[0.07]'
              }`}
            >
              <div className="min-w-0">
                <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  <Database className="w-3.5 h-3.5 text-sky-500 shrink-0" />
                  <span>App &amp; Media Cache</span>
                </div>
                <p className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Safe to clear anytime — chats, E2EE keys &amp; offline shell stay intact
                </p>
              </div>
              <button
                type="button"
                onClick={handleClearCache}
                disabled={Boolean(busyAction)}
                className={`px-3 py-1.5 rounded-xl text-xs font-black shrink-0 cursor-pointer transition-all active:scale-95 disabled:opacity-50 border ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-100'
                    : 'bg-white/[0.07] border-white/15 text-white hover:bg-white/[0.12]'
                }`}
              >
                {busyAction === 'cache'
                  ? 'Clearing…'
                  : `Clear (${formatStorageBytes(stats?.appCacheBytes || 0)})`}
              </button>
            </div>
          </div>

          {/* 2. Downloaded Media Destination Sync (APK & PWA) */}
          {typeof onChangeDownloadDestination === 'function' && (
            <div
              className={`p-3.5 rounded-2xl border flex flex-wrap items-center justify-between gap-3 ${
                isLight ? 'bg-slate-50/85 border-slate-200' : 'bg-[#16171c] border-white/[0.07]'
              }`}
            >
              <div className="min-w-0 flex-1 basis-40">
                <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Save Downloads To
                </div>
                <p className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {!isNative ? 'Your browser controls web downloads. Gallery and private storage apply in the Android app.'
                    : downloadDestination === 'app'
                    ? 'Private inside JDLX Chat storage (hidden from Gallery)'
                    : 'Device Gallery / Downloads folder'}
                </p>
              </div>
              <select
                aria-label="Storage download destination"
                value={downloadDestination || 'gallery'}
                onChange={(e) => onChangeDownloadDestination(e.target.value)}
                className={`shrink-0 rounded-xl border px-3 py-1.5 text-xs font-bold focus:outline-none cursor-pointer ${
                  isLight
                    ? 'bg-white border-slate-300 text-slate-700 focus:border-amber-500'
                    : 'bg-[#0f1114] border-white/10 text-zinc-200 focus:border-amber-500'
                }`}
              >
                <option value="gallery">Gallery</option>
                <option value="app">JDLX Chat only</option>
              </select>
            </div>
          )}

          {/* 3. Review & Delete Media Section (WhatsApp-style) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <Sparkles className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  Review &amp; Delete Media
                </h4>
              </div>
              {filteredMedia.length > 0 && (
                <button
                  type="button"
                  onClick={handleToggleSelectAll}
                  className="text-[11px] font-black text-amber-500 hover:underline cursor-pointer"
                >
                  {allFilteredSelected ? 'Deselect all' : 'Select all'}
                </button>
              )}
            </div>

            {/* Filter Pills */}
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { id: 'large', label: `Larger than 1 MB (${stats?.largeItemsCount || 0})` },
                { id: 'all', label: `All Media (${stats?.totalMediaCount || 0})` },
                ...(isNative || (stats?.apkPrivateItems?.length || 0) > 0
                  ? [{ id: 'apk_private', label: `App-Only (${stats?.apkPrivateItems?.length || 0})` }]
                  : []),
              ].map((tab) => {
                const active = mediaFilter === tab.id
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setMediaFilter(tab.id)
                    }}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      active
                        ? isLight
                          ? 'bg-amber-100 border-amber-300 text-amber-900'
                          : 'bg-yellow-500/20 border-[#facc15]/40 text-[#facc15]'
                        : isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                          : 'bg-[#16171c] border-white/[0.07] text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    {tab.label}
                  </button>
                )
              })}
            </div>

            {stats?.identityLocked && stats.totalMediaCount > 0 && (
              <div
                className={`p-2.5 rounded-xl border text-[11px] flex items-center gap-2 ${
                  isLight ? 'bg-amber-50 border-amber-200 text-amber-900' : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
                }`}
              >
                <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                <span>Unlock your Recovery PIN to see filenames; storage sizes remain accurate.</span>
              </div>
            )}

            {selectedMediaItems.length > 0 && (
              <div
                className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 ${
                  isLight ? 'bg-rose-50 border-rose-200 text-rose-900' : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                <span className="text-xs font-bold">
                  {selectedMediaItems.length} selected · {formatStorageBytes(selectedTotalBytes)}
                </span>
                <button
                  type="button"
                  onClick={handleDeleteSelectedMedia}
                  disabled={Boolean(busyAction)}
                  className="px-3 py-1.5 rounded-xl bg-rose-500 hover:bg-rose-600 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{busyAction === 'media' ? 'Deleting…' : 'Delete'}</span>
                </button>
              </div>
            )}

            <div
              className={`rounded-2xl border overflow-hidden divide-y ${
                isLight
                  ? 'bg-slate-50/85 border-slate-200 divide-slate-200/80'
                  : 'bg-[#16171c] border-white/[0.07] divide-white/[0.06]'
              }`}
            >
              {loading && !stats ? (
                <div className="p-6 flex items-center justify-center gap-2 text-xs text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-500" />
                  <span>Scanning device storage…</span>
                </div>
              ) : filteredMedia.length === 0 ? (
                <p className={`p-5 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {mediaFilter === 'large'
                    ? 'No files larger than 1 MB stored locally.'
                    : mediaFilter === 'apk_private'
                      ? 'No private app-only downloaded files yet.'
                      : 'No local media files stored on this device.'}
                </p>
              ) : (
                <div className="max-h-56 overflow-y-auto custom-scrollbar divide-y divide-inherit">
                  {filteredMedia.map((item) => {
                    const checked = selectedKeys.includes(item.key)
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => toggleMediaSelection(item.key)}
                        className={`w-full px-3.5 py-2.5 flex items-center gap-3 text-left transition-colors cursor-pointer ${
                          checked
                            ? isLight
                              ? 'bg-amber-50/80'
                              : 'bg-amber-500/10'
                            : isLight
                              ? 'hover:bg-slate-100/80'
                              : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <div
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                            isLight ? 'bg-white border-slate-200' : 'bg-[#0f1114] border-white/[0.08]'
                          }`}
                        >
                          <MediaKindIcon messageType={item.messageType} />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                              {item.fileName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded-full text-[8.5px] font-black uppercase tracking-wider shrink-0 ${
                                item.source === 'apk_private'
                                  ? 'bg-emerald-500/15 text-emerald-500'
                                  : 'bg-amber-500/15 text-amber-500'
                              }`}
                            >
                              {item.source === 'apk_private' ? 'App-Only' : 'Archive'}
                            </span>
                          </div>
                          <p className={`text-[10.5px] truncate mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {item.chatTitle}{item.senderName ? ` · ${item.senderName}` : ''}
                          </p>
                        </div>
                        <span className={`text-[11px] font-mono font-bold shrink-0 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          {formatStorageBytes(item.bytes)}
                        </span>
                        <span
                          className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 ${
                            checked
                              ? 'bg-amber-500 border-amber-500 text-black'
                              : isLight
                                ? 'border-slate-300'
                                : 'border-zinc-600'
                          }`}
                        >
                          {checked && <Check className="w-3.5 h-3.5" />}
                        </span>
                      </button>
                    )
                  })}
                </div>
              )}
            </div>
          </div>

          {/* 4. Chats Sorted by Storage Size (WhatsApp-style) */}
          <div className="space-y-2.5">
            <div className="flex items-center justify-between gap-2 px-1">
              <div className="flex items-center gap-1.5">
                <Users className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  Chats ({filteredChats.length})
                </h4>
              </div>
              <span className={`text-[10px] font-medium ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                Sorted by storage size
              </span>
            </div>

            {(stats?.chats?.length || 0) > 3 && (
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={chatSearch}
                  onChange={(e) => setChatSearch(e.target.value)}
                  placeholder="Search chats…"
                  className={`w-full pl-9 pr-3 py-2 rounded-xl border text-base md:text-xs font-medium outline-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#16171c] border-white/[0.08] text-white focus:border-[#facc15]'
                  }`}
                />
              </div>
            )}

            <div
              className={`rounded-2xl border overflow-hidden divide-y ${
                isLight
                  ? 'bg-slate-50/85 border-slate-200 divide-slate-200/80'
                  : 'bg-[#16171c] border-white/[0.07] divide-white/[0.06]'
              }`}
            >
              {filteredChats.length === 0 ? (
                <p className={`p-5 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  No chats found.
                </p>
              ) : (
                <div className="max-h-60 overflow-y-auto custom-scrollbar divide-y divide-inherit">
                  {filteredChats.map((chat) => (
                    <div
                      key={chat.roomId}
                      className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <div
                          className={`w-9 h-9 rounded-full overflow-hidden border flex items-center justify-center font-bold text-xs shrink-0 ${
                            isLight ? 'bg-amber-100 border-amber-200 text-amber-800' : 'bg-white/[0.06] border-white/10 text-zinc-200'
                          }`}
                        >
                          <AvatarImage
                            src={chat.avatar}
                            alt={chat.title}
                            className="w-full h-full object-cover"
                            fallback={(chat.title?.[0] || 'C').toUpperCase()}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                              {chat.title}
                            </span>
                            {chat.isGroup && (
                              <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-black uppercase bg-amber-500/15 text-amber-500 shrink-0">
                                Group
                              </span>
                            )}
                          </div>
                          <p className={`text-[10.5px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {chat.messageCount} msgs · {chat.fileCount} files
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`text-xs font-mono font-bold ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                          {formatStorageBytes(chat.totalBytes)}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            onClearChat?.(chat, refreshStorage)
                          }}
                          disabled={chat.totalBytes === 0 && !chat.conversation}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-black border transition-colors cursor-pointer disabled:opacity-40 ${
                            isLight
                              ? 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                              : 'bg-rose-500/10 border-rose-500/25 text-rose-400 hover:bg-rose-500/20'
                          }`}
                        >
                          Clear
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Safety Reassurance */}
          <div
            className={`p-3 rounded-2xl border text-[10.5px] leading-relaxed flex items-start gap-2 ${
              isLight ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-200'
            }`}
          >
            <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
            <span>
              Your E2EE identity keys, Recovery PIN backups, and Starred/Drafts vault are always protected and never removed by cache or media cleanup.
            </span>
          </div>
        </div>
      </div>
    </div>
  )
})

export default ManageStorageModal
