import { memo, useEffect, useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Loader2,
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
  classifyChatNotification,
  getNotificationToneClasses,
} from '../utils/notificationCenterHelpers'
import { triggerHaptic } from '../utils/haptics'
import NotificationCategoryIcon from './NotificationVisuals'

const NotificationsCenterDrawer = memo(function NotificationsCenterDrawer({
  presence,
  dialogRef,
  isLight,
  notifications = [],
  conversations = [],
  getContactDisplayName,
  teamUpdatesAvatar,
  officialChatLogo,
  pushUiState,
  onClose,
  onNotificationClick,
  onMarkRead,
  onMarkAllRead,
  onDeleteNotification,
  onQuickEnablePush,
  onOpenPushSettings,
}) {
  const [activeFilter, setActiveFilter] = useState('all')
  const [enablingPush, setEnablingPush] = useState(false)

  useEffect(() => {
    if (!presence?.mounted) {
      setActiveFilter('all')
    }
  }, [presence?.mounted])

  const unreadCount = useMemo(
    () => (Array.isArray(notifications) ? notifications.filter((n) => n && !n.is_read).length : 0),
    [notifications]
  )

  const visibleNotifications = useMemo(() => {
    const list = Array.isArray(notifications) ? notifications.filter(Boolean) : []
    return activeFilter === 'unread' ? list.filter((n) => !n.is_read) : list
  }, [notifications, activeFilter])

  const conversationsByRoomId = useMemo(() => {
    const map = new Map()
    if (Array.isArray(conversations)) {
      for (const conv of conversations) {
        if (conv && conv.id != null) map.set(String(conv.id), conv)
      }
    }
    return map
  }, [conversations])

  if (!presence?.mounted) return null

  const showPushStrip = Boolean(
    pushUiState && ['prompt', 'paused', 'denied'].includes(pushUiState.status)
  )
  const showFilterRow = notifications.length > 0 && (unreadCount > 0 || activeFilter === 'unread')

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
        className={`w-full sm:max-w-[390px] max-h-[86dvh] sm:max-h-full rounded-t-[26px] sm:rounded-none border-t sm:border-t-0 sm:border-l flex flex-col shadow-2xl ${drawerMotionClass(presence.isClosing, 'sm')} transition-colors pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Clean Header */}
        <div
          className={`px-4 pt-3 pb-3 border-b shrink-0 space-y-2.5 ${
            isLight ? 'border-slate-200 bg-white' : 'border-white/[0.07] bg-[#0f1114]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Bell className={`w-5 h-5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
              <h3 className={`text-base font-bold tracking-tight truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Notifications
              </h3>
              {unreadCount > 0 && (
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                    isLight ? 'bg-amber-100 text-amber-800' : 'bg-[#facc15]/15 text-[#facc15]'
                  }`}
                >
                  {unreadCount} new
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onOpenPushSettings?.()
                }}
                title="Notification settings"
                aria-label="Notification settings"
                className={`cursor-pointer rounded-xl p-2 transition-colors ${
                  isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <Settings className="w-[18px] h-[18px]" />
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
                  isLight ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800' : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
                }`}
              >
                <X className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>

          {/* Simple All / Unread Switch + Mark All Read */}
          {showFilterRow && (
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setActiveFilter('all')
                  }}
                  aria-pressed={activeFilter === 'all'}
                  className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                    activeFilter === 'all'
                      ? isLight
                        ? 'bg-slate-900 text-white'
                        : 'bg-[#facc15] text-[#171204]'
                      : isLight
                        ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        : 'bg-white/[0.06] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  All
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setActiveFilter('unread')
                  }}
                  aria-pressed={activeFilter === 'unread'}
                  className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer inline-flex items-center gap-1.5 ${
                    activeFilter === 'unread'
                      ? isLight
                        ? 'bg-slate-900 text-white'
                        : 'bg-[#facc15] text-[#171204]'
                      : isLight
                        ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                        : 'bg-white/[0.06] text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <span>Unread</span>
                  {unreadCount > 0 && (
                    <span className="opacity-80">{unreadCount}</span>
                  )}
                </button>
              </div>

              {unreadCount > 0 && (
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('light')
                    const res = await onMarkAllRead?.()
                    if (res?.success === false) {
                      toast.error(res.error || 'Could not mark all as read')
                      return
                    }
                    toast.success('Marked all as read')
                  }}
                  className={`text-xs font-semibold px-2 py-1 rounded-lg transition cursor-pointer ${
                    isLight
                      ? 'text-amber-700 hover:bg-amber-50'
                      : 'text-[#facc15] hover:bg-[#facc15]/10'
                  }`}
                >
                  Mark all read
                </button>
              )}
            </div>
          )}
        </div>

        {/* Slim Push Prompt Only When Off / Paused / Blocked */}
        {showPushStrip && (
          <div
            className={`mx-4 mt-3 px-3 py-2 rounded-xl border flex items-center justify-between gap-2 shrink-0 ${
              pushUiState.status === 'denied'
                ? isLight
                  ? 'bg-rose-50/80 border-rose-200 text-rose-800'
                  : 'bg-rose-500/10 border-rose-500/25 text-rose-200'
                : isLight
                  ? 'bg-amber-50/80 border-amber-200 text-amber-900'
                  : 'bg-amber-500/10 border-amber-500/25 text-amber-200'
            }`}
          >
            <div className="flex items-center gap-2 min-w-0">
              {pushUiState.status === 'denied' ? (
                <ShieldAlert className="w-4 h-4 shrink-0 text-rose-500" />
              ) : (
                <BellOff className="w-4 h-4 shrink-0 text-amber-500" />
              )}
              <span className="text-xs font-medium truncate">
                {pushUiState.headline}
              </span>
            </div>
            <button
              type="button"
              disabled={enablingPush}
              onClick={handleQuickEnable}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 cursor-pointer transition active:scale-95 inline-flex items-center gap-1 ${
                pushUiState.status === 'denied'
                  ? 'bg-rose-500 text-white hover:bg-rose-600'
                  : 'bg-[#facc15] text-[#171204] hover:brightness-105'
              }`}
            >
              {enablingPush && <Loader2 className="w-3 h-3 animate-spin" />}
              <span>
                {pushUiState.status === 'denied'
                  ? 'Allow'
                  : pushUiState.status === 'paused'
                    ? 'Resume'
                    : 'Turn on'}
              </span>
            </button>
          </div>
        )}

        {/* Notifications List */}
        <div className="flex-1 overflow-y-auto px-3 py-3 space-y-1.5 custom-scrollbar">
          {notifications.length === 0 ? (
            <div className={`py-16 px-4 text-center flex flex-col items-center ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              <div className={`w-12 h-12 rounded-2xl border flex items-center justify-center mb-3 ${
                isLight ? 'bg-slate-50 border-slate-200 text-slate-400' : 'bg-[#16181e] border-white/[0.08] text-zinc-500'
              }`}>
                <Bell className="w-5 h-5 opacity-70" />
              </div>
              <p className={`text-sm font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                No notifications yet
              </p>
              <p className="mt-1 text-xs max-w-[230px] leading-relaxed opacity-75">
                Messages, calls, and friend requests will appear here.
              </p>
            </div>
          ) : visibleNotifications.length === 0 ? (
            <div className={`py-14 px-4 text-center flex flex-col items-center ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              <div className={`w-11 h-11 rounded-2xl border flex items-center justify-center mb-2.5 ${
                isLight ? 'bg-emerald-50 border-emerald-200 text-emerald-600' : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400'
              }`}>
                <CheckCheck className="w-5 h-5" />
              </div>
              <p className={`text-sm font-bold ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                All caught up
              </p>
              <p className="mt-1 text-xs opacity-75">
                No unread notifications right now.
              </p>
              <button
                type="button"
                onClick={() => setActiveFilter('all')}
                className={`mt-3 px-3 py-1.5 rounded-xl border text-xs font-semibold cursor-pointer transition ${
                  isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                    : 'border-white/10 bg-white/[0.05] text-zinc-200 hover:bg-white/[0.1]'
                }`}
              >
                Show all
              </button>
            </div>
          ) : (
            visibleNotifications.map((n) => {
              const isUnread = !n.is_read
              const meta = classifyChatNotification(n)
              const tone = getNotificationToneClasses(meta.tone, isLight)
              const conv = n.room_id != null ? conversationsByRoomId.get(String(n.room_id)) : null
              const resolvedContactName = conv && !conv.is_group && getContactDisplayName
                ? getContactDisplayName(conv)
                : ''
              const displayTitle = (!n.is_team_update && meta.category === 'message' && resolvedContactName)
                ? resolvedContactName
                : n.title
              const displayMessage = n.message === 'Sent an encrypted message'
                ? 'Sent you a chat'
                : n.message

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
                  aria-label={`${n.is_read ? '' : 'Unread: '}${displayTitle}. ${displayMessage || ''}`.trim()}
                  className={`group relative px-3 py-2.5 rounded-2xl border transition-all duration-150 cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 focus-visible:ring-offset-2 active:scale-[0.99] dark:focus-visible:ring-offset-[#0f1114] ${
                    isUnread
                      ? isLight
                        ? 'border-amber-200/90 bg-amber-50/70 hover:bg-amber-50'
                        : 'border-amber-400/25 bg-amber-500/[0.08] hover:bg-amber-500/[0.12]'
                      : isLight
                        ? 'border-transparent hover:bg-slate-100/80'
                        : 'border-transparent hover:bg-white/[0.04]'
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
                            isLight ? 'ring-white' : 'ring-[#0f1114]'
                          }`}
                        />
                      )}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[13px] leading-snug truncate ${
                            isUnread ? 'font-bold' : 'font-semibold'
                          } ${isLight ? 'text-slate-900' : 'text-white'}`}
                        >
                          {displayTitle}
                        </span>

                        <div className="flex items-center gap-0.5 shrink-0">
                          <span className={`text-[10.5px] font-medium mr-0.5 ${
                            isLight ? 'text-slate-400' : 'text-zinc-500'
                          }`}>
                            {formatTime(n.created_at)}
                          </span>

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
                              className={`p-1 rounded-lg transition-colors cursor-pointer ${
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
                              className={`p-1 rounded-lg transition-colors cursor-pointer ${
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

                      {displayMessage && (
                        <p className={`mt-0.5 text-xs leading-snug line-clamp-2 ${
                          isLight ? 'text-slate-600' : 'text-zinc-400'
                        }`}>
                          {displayMessage}
                        </p>
                      )}
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
})

export default NotificationsCenterDrawer
