import { memo, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  ChevronRight,
  Loader2,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { backdropMotionClass, drawerMotionClass } from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { TeamAvatar } from './TeamUpdatesChat'
import { formatTime } from '../utils/chatUiHelpers'
import {
  NOTIFICATION_FILTER_TABS,
  classifyChatNotification,
  countNotificationCategories,
  filterChatNotifications,
  getNotificationToneClasses,
  groupNotificationsByRecency,
} from '../utils/notificationCenterHelpers'
import { triggerHaptic } from '../utils/haptics'
import NotificationCategoryIcon from './NotificationVisuals'

const STATUS_BADGE_MAP = {
  active: {
    light: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dark: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    dot: 'bg-emerald-500',
    label: 'Push Active',
  },
  paused: {
    light: 'bg-amber-50 text-amber-800 border-amber-200',
    dark: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
    label: 'Push Paused',
  },
  denied: {
    light: 'bg-rose-50 text-rose-700 border-rose-200',
    dark: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    dot: 'bg-rose-500',
    label: 'Blocked',
  },
  prompt: {
    light: 'bg-amber-50 text-amber-800 border-amber-200',
    dark: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    dot: 'bg-amber-400',
    label: 'Push Off',
  },
  server_unconfigured: {
    light: 'bg-slate-100 text-slate-600 border-slate-200',
    dark: 'bg-white/10 text-zinc-400 border-white/10',
    dot: 'bg-zinc-400',
    label: 'Web Push Off',
  },
  unsupported: {
    light: 'bg-slate-100 text-slate-600 border-slate-200',
    dark: 'bg-white/10 text-zinc-400 border-white/10',
    dot: 'bg-zinc-400',
    label: 'In-App Only',
  },
}

const NotificationsCenterDrawer = memo(function NotificationsCenterDrawer({
  presence,
  dialogRef,
  isLight,
  notifications = [],
  teamUpdatesAvatar,
  officialChatLogo,
  pushUiState,
  onClose,
  onRefresh,
  onNotificationClick,
  onMarkRead,
  onMarkAllRead,
  onDeleteNotification,
  onQuickEnablePush,
  onOpenPushSettings,
}) {
  const [activeFilter, setActiveFilter] = useState('all')
  const [showSearch, setShowSearch] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [enablingPush, setEnablingPush] = useState(false)

  useEffect(() => {
    if (!presence?.mounted) {
      setActiveFilter('all')
      setShowSearch(false)
      setSearchQuery('')
    }
  }, [presence?.mounted])

  const counts = useMemo(() => countNotificationCategories(notifications), [notifications])
  const filteredNotifications = useMemo(
    () => filterChatNotifications(notifications, activeFilter, searchQuery),
    [notifications, activeFilter, searchQuery]
  )
  const groupedSections = useMemo(
    () => groupNotificationsByRecency(filteredNotifications),
    [filteredNotifications]
  )

  if (!presence?.mounted) return null

  const statusMeta = STATUS_BADGE_MAP[pushUiState?.status] || STATUS_BADGE_MAP.prompt
  const showHealthStrip = Boolean(
    pushUiState && ['prompt', 'paused', 'denied'].includes(pushUiState.status)
  )

  const handleRefresh = async () => {
    if (refreshing || !onRefresh) return
    triggerHaptic('light')
    setRefreshing(true)
    try {
      await onRefresh()
    } finally {
      setRefreshing(false)
    }
  }

  const handleQuickEnable = async () => {
    if (enablingPush) return
    triggerHaptic('light')
    if (pushUiState?.needsBrowserUnblock) {
      onOpenPushSettings?.()
      return
    }
    setEnablingPush(true)
    try {
      await onQuickEnablePush?.()
    } finally {
      setEnablingPush(false)
    }
  }

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-50 flex items-end sm:items-stretch sm:justify-end bg-black/60 backdrop-blur-sm ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Notifications"
        tabIndex={-1}
        className={`w-full sm:max-w-[400px] max-h-[88dvh] sm:max-h-full rounded-t-[26px] sm:rounded-none border-t sm:border-t-0 sm:border-l flex flex-col shadow-2xl ${drawerMotionClass(presence.isClosing, 'sm')} transition-colors pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Header */}
        <div
          className={`px-4 pt-3 pb-3 border-b space-y-3 shrink-0 ${
            isLight
              ? 'border-slate-200 bg-gradient-to-b from-amber-50/60 to-white'
              : 'border-white/[0.07] bg-gradient-to-b from-white/[0.03] to-transparent'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                  isLight
                    ? 'bg-amber-50 border-amber-200 text-amber-600'
                    : 'bg-amber-400/10 border-amber-400/25 text-[#facc15]'
                }`}
              >
                <Bell className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className={`font-black text-sm tracking-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Notifications
                  </h3>
                  {counts.unread > 0 && (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500 text-white shadow-xs animate-badge-bounce">
                      {counts.unread} new
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    onOpenPushSettings?.()
                  }}
                  className={`mt-0.5 inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-bold transition hover:brightness-105 cursor-pointer ${
                    isLight ? statusMeta.light : statusMeta.dark
                  }`}
                  title="Manage push notification delivery & channels"
                >
                  <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dot}`} />
                  <span>{statusMeta.label}</span>
                  <ChevronRight className="w-2.5 h-2.5 opacity-70" />
                </button>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSearch((prev) => {
                      if (prev) setSearchQuery('')
                      return !prev
                    })
                  }}
                  title="Search notifications"
                  aria-label="Search notifications"
                  aria-pressed={showSearch}
                  className={`cursor-pointer rounded-xl p-2 transition-colors ${
                    showSearch
                      ? isLight
                        ? 'bg-amber-100 text-amber-800'
                        : 'bg-amber-400/15 text-[#facc15]'
                      : isLight
                        ? 'text-slate-500 hover:bg-slate-100'
                        : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                  }`}
                >
                  <Search className="w-4 h-4" />
                </button>
              )}

              <button
                type="button"
                onClick={handleRefresh}
                disabled={refreshing}
                title="Refresh notifications"
                aria-label="Refresh notifications"
                className={`cursor-pointer rounded-xl p-2 transition-colors disabled:opacity-50 ${
                  isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                }`}
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onOpenPushSettings?.()
                }}
                title="Notification preferences"
                aria-label="Notification preferences"
                className={`cursor-pointer rounded-xl p-2 transition-colors ${
                  isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                }`}
              >
                <Settings className="w-4 h-4" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onClose?.()
                }}
                title="Close notifications"
                aria-label="Close notifications"
                className={`cursor-pointer rounded-xl p-2 transition-colors ${
                  isLight ? 'text-slate-500 hover:bg-slate-100' : 'text-zinc-400 hover:bg-[#18181b] hover:text-white'
                }`}
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* Inline Search Input */}
          {showSearch && (
            <div className="relative">
              <Search className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 ${
                isLight ? 'text-slate-400' : 'text-zinc-500'
              }`} />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search alerts, @usernames, or capsules..."
                autoFocus
                className={`w-full rounded-xl border pl-8 pr-8 py-1.5 text-xs focus:outline-none transition ${
                  isLight
                    ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400 focus:border-amber-400'
                    : 'bg-[#16181e] border-white/10 text-white placeholder:text-zinc-500 focus:border-[#facc15]/60'
                }`}
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Clear notification search"
                  className="absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-md opacity-60 hover:opacity-100 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          )}

          {/* Filter Pills */}
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {NOTIFICATION_FILTER_TABS.map((tab) => {
              const count = counts[tab.id] ?? 0
              const active = activeFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setActiveFilter(tab.id)
                  }}
                  aria-pressed={active}
                  className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold border shrink-0 transition-all cursor-pointer active:scale-95 ${
                    active
                      ? isLight
                        ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                        : 'bg-[#facc15] text-[#171204] border-[#facc15] shadow-xs'
                      : isLight
                        ? 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                        : 'bg-[#17191f] text-zinc-400 border-white/[0.08] hover:text-zinc-200 hover:bg-white/[0.06]'
                  }`}
                >
                  <span>{tab.label}</span>
                  {count > 0 && (
                    <span
                      className={`px-1.5 py-0.2 rounded-full text-[9.5px] font-black leading-tight ${
                        active
                          ? isLight
                            ? 'bg-white/20 text-white'
                            : 'bg-black/15 text-[#171204]'
                          : isLight
                            ? 'bg-slate-200/80 text-slate-700'
                            : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {count}
                    </span>
                  )}
                </button>
              )
            })}
          </div>
        </div>

        {/* Inline Push Health Strip when notifications are off/paused/blocked */}
        {showHealthStrip && (
          <div
            className={`mx-4 mt-3 p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 shrink-0 ${
              pushUiState.status === 'denied'
                ? isLight
                  ? 'bg-rose-50/80 border-rose-200 text-rose-900'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                : isLight
                  ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                  : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {pushUiState.status === 'denied' ? (
                <ShieldAlert className="w-4 h-4 shrink-0 text-rose-500" />
              ) : (
                <BellOff className="w-4 h-4 shrink-0 text-amber-500" />
              )}
              <div className="min-w-0">
                <p className="text-[11px] font-black truncate">{pushUiState.headline}</p>
                <p className="text-[10px] opacity-80 truncate">
                  {pushUiState.status === 'denied'
                    ? 'Tap Fix Setup to allow alerts in settings'
                    : 'Turn on background alerts for calls & messages'}
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={enablingPush}
              onClick={handleQuickEnable}
              className={`px-2.5 py-1.5 rounded-xl text-[10.5px] font-black shrink-0 cursor-pointer transition active:scale-95 inline-flex items-center gap-1 ${
                pushUiState.status === 'denied'
                  ? 'bg-rose-500 text-white hover:bg-rose-600'
                  : 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#171204] shadow-xs'
              }`}
            >
              {enablingPush && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>
                {pushUiState.status === 'denied'
                  ? 'Fix Setup'
                  : pushUiState.status === 'paused'
                    ? 'Resume'
                    : 'Turn On'}
              </span>
            </button>
          </div>
        )}

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4 custom-scrollbar">
          {notifications.length === 0 ? (
            <div className={`py-14 px-4 text-center flex flex-col items-center ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              <div className={`w-14 h-14 rounded-2xl border flex items-center justify-center mb-3 ${
                isLight ? 'bg-slate-50 border-slate-200 text-slate-400' : 'bg-[#16181e] border-white/[0.08] text-zinc-500'
              }`}>
                <Bell className="w-6 h-6 opacity-70" />
              </div>
              <p className={`text-sm font-black ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                No chat notifications yet
              </p>
              <p className="mt-1 text-xs max-w-[240px] leading-relaxed opacity-80">
                New message alerts, friend requests, Secret Capsules, and Team Updates will appear here.
              </p>
            </div>
          ) : filteredNotifications.length === 0 ? (
            <div className={`py-12 px-4 text-center flex flex-col items-center ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center mb-2.5 ${
                isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              }`}>
                <CheckCheck className="w-5 h-5" />
              </div>
              <p className={`text-xs font-black ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                {activeFilter === 'unread' && !searchQuery
                  ? "You're all caught up!"
                  : 'No matching notifications'}
              </p>
              <p className="mt-1 text-[11px] opacity-75">
                {activeFilter === 'unread' && !searchQuery
                  ? 'Every notification has been read.'
                  : 'Try another filter tab or clear your search query.'}
              </p>
              <button
                type="button"
                onClick={() => {
                  setActiveFilter('all')
                  setSearchQuery('')
                }}
                className={`mt-3 px-3 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer transition ${
                  isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    : 'border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]'
                }`}
              >
                Show all notifications
              </button>
            </div>
          ) : (
            groupedSections.map((section) => (
              <div key={section.id} className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <span className={`text-[10px] font-black uppercase tracking-[0.16em] ${
                    isLight ? 'text-slate-400' : 'text-zinc-500'
                  }`}>
                    {section.label}
                  </span>
                  <span className={`text-[10px] font-semibold ${isLight ? 'text-slate-400' : 'text-zinc-600'}`}>
                    {section.items.length}
                  </span>
                </div>

                <div className="space-y-2">
                  {section.items.map((n) => {
                    const isUnread = !n.is_read
                    const meta = classifyChatNotification(n)
                    const tone = getNotificationToneClasses(meta.tone, isLight)

                    return (
                      <div
                        key={n.id}
                        onClick={() => onNotificationClick?.(n)}
                        onKeyDown={(e) => {
                          if (e.target !== e.currentTarget) return
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            onNotificationClick?.(n)
                          }
                        }}
                        role="button"
                        tabIndex={0}
                        aria-label={`${n.is_read ? '' : 'Unread: '}${n.title}. ${n.message || ''}`.trim()}
                        className={`group relative p-3.5 rounded-2xl border transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 active:scale-[0.99] dark:focus-visible:ring-offset-[#0f1114] ${
                          isUnread
                            ? isLight
                              ? 'border-amber-300/90 bg-gradient-to-br from-amber-50/90 to-white shadow-xs hover:border-amber-400 hover:bg-amber-50'
                              : 'border-amber-400/35 bg-gradient-to-br from-amber-500/[0.11] to-[#16181e] hover:border-amber-400/55 hover:from-amber-500/[0.16]'
                            : isLight
                              ? 'border-slate-200/90 bg-slate-50/60 hover:bg-slate-100/80'
                              : 'border-white/[0.07] bg-[#16181e]/75 hover:bg-[#1b1e25]'
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div className="relative shrink-0 mt-0.5">
                            {n.is_team_update ? (
                              <TeamAvatar logo={teamUpdatesAvatar || officialChatLogo} isLight={isLight} size="sm" />
                            ) : (
                              <div className={`w-9 h-9 rounded-xl border flex items-center justify-center ${tone.iconWrap}`}>
                                <NotificationCategoryIcon
                                  category={meta.category}
                                  subType={meta.subType}
                                  className="w-4 h-4"
                                />
                              </div>
                            )}
                            {isUnread && (
                              <span
                                aria-hidden="true"
                                className={`absolute -top-0.5 -left-0.5 w-2.5 h-2.5 rounded-full ring-2 ${tone.dot} ${
                                  isLight ? 'ring-white' : 'ring-[#16181e]'
                                }`}
                              />
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <span className={`text-xs font-black leading-snug truncate ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}>
                                {n.title}
                              </span>
                              <span className={`text-[10px] shrink-0 font-medium pt-0.5 ${
                                isLight ? 'text-slate-400' : 'text-zinc-500'
                              }`}>
                                {formatTime(n.created_at)}
                              </span>
                            </div>

                            <p className={`mt-1 text-xs leading-relaxed line-clamp-2 ${
                              isLight ? 'text-slate-600' : 'text-zinc-300'
                            }`}>
                              {n.message}
                            </p>

                            <div className={`mt-2.5 pt-2 border-t flex items-center justify-between gap-2 ${
                              isLight ? 'border-slate-200/70' : 'border-white/[0.06]'
                            }`}>
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`text-[9.5px] font-bold px-1.5 py-0.5 rounded-md border shrink-0 ${tone.badge}`}>
                                  {meta.badge}
                                </span>
                                <span className={`text-[10.5px] font-bold inline-flex items-center gap-0.5 truncate ${tone.cta}`}>
                                  <span>{meta.cta}</span>
                                  <ChevronRight className="w-3 h-3 shrink-0 group-hover:translate-x-0.5 transition-transform" />
                                </span>
                              </div>

                              <div className="flex items-center gap-1 shrink-0">
                                {isUnread && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      triggerHaptic('light')
                                      onMarkRead?.(n.id)
                                    }}
                                    title="Mark as read"
                                    aria-label="Mark notification as read"
                                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                      isLight
                                        ? 'hover:bg-slate-200 text-slate-500 hover:text-slate-800'
                                        : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                                    }`}
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                )}
                                {!n.is_team_update && (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation()
                                      triggerHaptic('light')
                                      onDeleteNotification?.(n.id)
                                    }}
                                    title="Dismiss notification"
                                    aria-label="Dismiss notification"
                                    className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                                      isLight
                                        ? 'hover:bg-rose-100 text-slate-400 hover:text-rose-600'
                                        : 'hover:bg-rose-500/15 text-zinc-500 hover:text-rose-400'
                                    }`}
                                  >
                                    <Trash2 className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Footer */}
        <div
          className={`px-4 py-3 border-t flex items-center justify-between gap-2 shrink-0 ${
            isLight ? 'border-slate-200 bg-slate-50/80' : 'border-white/[0.07] bg-[#121419]'
          }`}
        >
          <span className={`text-[11px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            {counts.unread > 0
              ? `${counts.unread} unread · ${counts.all} total`
              : `${counts.all} notification${counts.all === 1 ? '' : 's'}`}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onOpenPushSettings?.()
              }}
              className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                isLight
                  ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                  : 'bg-[#1a1d24] border-white/10 text-zinc-300 hover:bg-white/10'
              }`}
            >
              Preferences
            </button>

            {notifications.length > 0 && (
              <button
                type="button"
                disabled={counts.unread === 0}
                onClick={async () => {
                  triggerHaptic('light')
                  await onMarkAllRead?.()
                  toast.success('Marked all as read')
                }}
                className={`px-3 py-1.5 rounded-xl text-[11px] font-black transition cursor-pointer disabled:opacity-45 disabled:cursor-default ${
                  isLight
                    ? 'bg-amber-500 text-white hover:bg-amber-600'
                    : 'bg-[#facc15] text-[#171204] hover:brightness-105'
                }`}
              >
                Mark all as read
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
})

export default NotificationsCenterDrawer
