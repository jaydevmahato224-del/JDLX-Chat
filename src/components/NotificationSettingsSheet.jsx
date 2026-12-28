import { memo, useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  ExternalLink,
  Eye,
  EyeOff,
  Lock,
  Loader2,
  Maximize2,
  RefreshCw,
  ShieldAlert,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'
import NotificationTapSetting from './NotificationTapSetting'
import { getFullScreenCallUiPlatformHint, getNativeFullScreenSettingsAction } from '../utils/callUiPreference'
import { getActiveMutedRoomEntries } from '../utils/notificationCenterHelpers'
import { triggerHaptic } from '../utils/haptics'

const NotificationSettingsSheet = memo(function NotificationSettingsSheet({
  presence,
  dialogRef,
  isLight,
  userId,
  isNative,
  isIOS,
  pushUiState,
  chatSounds,
  showNotificationPreview = true,
  fullScreenCallUi,
  lockScreenCall,
  appPermissions,
  mutedRooms,
  conversations,
  getContactDisplayName,
  onClose,
  onEnablePush,
  onDisablePush,
  onRefreshPushState,
  onToggleChatSounds,
  onToggleNotificationPreview,
  onToggleFullScreenCallUi,
  onToggleLockScreenCall,
  onUnmuteRoom,
  onOpenNativeAppSettings,
  onOpenNativeFullScreenIntentSettings,
}) {
  const [busyAction, setBusyAction] = useState('')

  const activeMutes = useMemo(
    () => getActiveMutedRoomEntries(mutedRooms, conversations),
    [mutedRooms, conversations]
  )

  if (!presence?.mounted) return null

  const runAction = async (key, fn) => {
    if (busyAction || !fn) return
    triggerHaptic('light')
    setBusyAction(key)
    try {
      await fn()
    } finally {
      setBusyAction('')
    }
  }

  const pushActive = pushUiState?.status === 'active'
  const canTogglePush = Boolean(
    pushUiState?.canDisable || (pushUiState?.canQuickEnable && !pushUiState?.needsNativeSettings)
  )
  const pushSubtitle = pushUiState?.status === 'unsupported'
    ? pushUiState.detail
    : (pushUiState?.headline || 'Receive alerts when Chat is closed')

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
        aria-label="Notification settings"
        tabIndex={-1}
        className={`w-full max-w-md rounded-t-[26px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden max-h-[88dvh] flex flex-col pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-2 ${sheetModalMotionClass(presence.isClosing, 'sm')} ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Clean Header */}
        <div
          className={`px-5 pt-2 pb-3 border-b flex items-center justify-between gap-2 shrink-0 ${
            isLight ? 'border-slate-200' : 'border-white/[0.07]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <Bell className={`w-5 h-5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
            <h3 className="text-base font-bold tracking-tight truncate">
              Notification Settings
            </h3>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              onClose?.()
            }}
            aria-label="Close notification settings"
            className={`p-1.5 rounded-xl transition cursor-pointer ${
              isLight
                ? 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
                : 'text-zinc-400 hover:bg-white/[0.06] hover:text-white'
            }`}
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-2.5 custom-scrollbar">
          {/* 1. Push Notifications Master Control */}
          <div
            className={`p-3.5 rounded-2xl border space-y-2.5 ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div
                  className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                    pushUiState?.status === 'denied'
                      ? 'bg-rose-500/15 text-rose-500'
                      : pushActive
                        ? 'bg-emerald-500/15 text-emerald-500'
                        : isLight
                          ? 'bg-slate-200 text-slate-500'
                          : 'bg-white/10 text-zinc-400'
                  }`}
                >
                  {pushUiState?.status === 'denied' ? (
                    <ShieldAlert className="w-4 h-4" />
                  ) : pushActive ? (
                    <Bell className="w-4 h-4" />
                  ) : (
                    <BellOff className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold">Push Notifications</div>
                  <div className={`text-[11px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    {pushSubtitle}
                  </div>
                </div>
              </div>

              {canTogglePush ? (
                <button
                  type="button"
                  role="switch"
                  aria-checked={pushActive}
                  aria-label="Toggle push notifications"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runAction('push', pushActive ? onDisablePush : onEnablePush)
                  }
                  className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors disabled:opacity-60 ${
                    pushActive
                      ? isLight ? 'bg-amber-500' : 'bg-[#facc15]'
                      : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full flex items-center justify-center transition-transform ${
                      pushActive
                        ? isLight ? 'translate-x-5 bg-white' : 'translate-x-5 bg-[#171204]'
                        : 'translate-x-0 bg-white'
                    }`}
                  >
                    {busyAction === 'push' && <Loader2 className="w-3 h-3 animate-spin opacity-70" />}
                  </span>
                </button>
              ) : pushUiState?.needsNativeSettings ? (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => runAction('push', onEnablePush)}
                  className="px-3 py-1.5 rounded-xl bg-[#facc15] text-[#171204] text-xs font-bold shrink-0 cursor-pointer hover:brightness-105 active:scale-95 disabled:opacity-60 inline-flex items-center gap-1.5"
                >
                  {busyAction === 'push' && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>Allow</span>
                </button>
              ) : pushUiState?.needsBrowserUnblock ? (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => runAction('sync', onRefreshPushState)}
                  className={`px-3 py-1.5 rounded-xl border text-xs font-semibold shrink-0 cursor-pointer transition active:scale-95 disabled:opacity-60 inline-flex items-center gap-1.5 ${
                    isLight
                      ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-white/[0.06] border-white/10 text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
                  <span>Retry</span>
                </button>
              ) : null}
            </div>

            {pushUiState?.needsBrowserUnblock && (
              <p
                className={`text-[11px] leading-relaxed rounded-xl px-3 py-2 border ${
                  isLight
                    ? 'bg-white border-rose-200 text-slate-600'
                    : 'bg-black/25 border-rose-500/20 text-zinc-300'
                }`}
              >
                Tap the lock or settings icon next to the website address, set Notifications to <strong className="font-semibold">Allow</strong>, then tap Retry.
              </p>
            )}
          </div>

          <NotificationTapSetting userId={userId} isLight={isLight} />

          {/* 2. Message Preview & Quick Reply */}
          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  showNotificationPreview
                    ? 'bg-amber-500/15 text-amber-500'
                    : isLight ? 'bg-slate-200 text-slate-500' : 'bg-white/10 text-zinc-400'
                }`}
              >
                {showNotificationPreview ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold">Message Preview &amp; Quick Reply</div>
                <div className={`text-[11px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {showNotificationPreview
                    ? 'Show message text in notifications and reply directly'
                    : 'Hide message text and show "Sent you a chat"'}
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={Boolean(showNotificationPreview)}
              aria-label="Toggle message preview and quick reply in notifications"
              onClick={() => {
                triggerHaptic('light')
                onToggleNotificationPreview?.(!showNotificationPreview)
              }}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                showNotificationPreview
                  ? isLight ? 'bg-amber-500' : 'bg-[#facc15]'
                  : isLight ? 'bg-slate-300' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                  showNotificationPreview
                    ? isLight ? 'translate-x-5 bg-white' : 'translate-x-5 bg-[#171204]'
                    : 'translate-x-0 bg-white'
                }`}
              />
            </button>
          </div>

          {/* 3. Sound Effects */}
          <div
            className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  chatSounds
                    ? 'bg-amber-500/15 text-amber-500'
                    : isLight ? 'bg-slate-200 text-slate-500' : 'bg-white/10 text-zinc-400'
                }`}
              >
                {chatSounds ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold">Alert Sounds</div>
                <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Message chimes and call ringtones
                </div>
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={chatSounds}
              aria-label="Toggle notification sound effects"
              onClick={() => {
                triggerHaptic('light')
                onToggleChatSounds?.(!chatSounds)
              }}
              className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                chatSounds
                  ? isLight ? 'bg-amber-500' : 'bg-[#facc15]'
                  : isLight ? 'bg-slate-300' : 'bg-zinc-700'
              }`}
            >
              <span
                className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                  chatSounds
                    ? isLight ? 'translate-x-5 bg-white' : 'translate-x-5 bg-[#171204]'
                    : 'translate-x-0 bg-white'
                }`}
              />
            </button>
          </div>

          {/* 3. Full-Screen Incoming Call UI */}
          <div
            className={`p-3.5 rounded-2xl border space-y-2.5 ${
              isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
            }`}
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                  <Maximize2 className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold">Full-Screen Incoming Calls</div>
                  <div className={`text-[11px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    {getFullScreenCallUiPlatformHint({
                      enabled: fullScreenCallUi,
                      isNative,
                      isIOS,
                    })}
                  </div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={fullScreenCallUi}
                aria-label="Toggle full-screen incoming call UI"
                onClick={() => {
                  triggerHaptic('light')
                  onToggleFullScreenCallUi?.(!fullScreenCallUi)
                }}
                className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                  fullScreenCallUi
                    ? isLight ? 'bg-amber-500' : 'bg-[#facc15]'
                    : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                    fullScreenCallUi
                      ? isLight ? 'translate-x-5 bg-white' : 'translate-x-5 bg-[#171204]'
                      : 'translate-x-0 bg-white'
                  }`}
                />
              </button>
            </div>

            {isNative && fullScreenCallUi && (() => {
              const fsAction = getNativeFullScreenSettingsAction(appPermissions)
              if (!fsAction) return null
              return (
                <button
                  type="button"
                  onClick={() => onOpenNativeFullScreenIntentSettings?.()}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 cursor-pointer transition ${
                    isLight
                      ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                      : 'bg-[#22252e] border-amber-400/30 text-[#facc15] hover:bg-amber-500/10'
                  }`}
                >
                  <span className="text-left">{fsAction.bannerLabel}</span>
                  <span className="inline-flex items-center gap-1 shrink-0 text-[10px] font-black uppercase">
                    <span>{fsAction.cta}</span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </span>
                </button>
              )
            })()}
          </div>

          {/* 4. Lock-Screen Incoming Calls (off by default) */}
          {isNative && (
            <div
              className={`p-3.5 rounded-2xl border space-y-2.5 ${
                isLight ? 'bg-slate-50/90 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                    <Lock className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold">Lock-Screen Calls</div>
                    <div className={`text-[11px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      {lockScreenCall
                        ? 'Incoming calls can show a full-screen call screen on the lock screen.'
                        : 'Incoming calls stay in-app and in notifications only; they will not take over the lock screen.'}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={lockScreenCall}
                  aria-label="Toggle lock-screen incoming calls"
                  onClick={() => {
                    triggerHaptic('light')
                    onToggleLockScreenCall?.(!lockScreenCall)
                  }}
                  className={`relative h-6 w-11 shrink-0 cursor-pointer rounded-full transition-colors ${
                    lockScreenCall
                      ? isLight ? 'bg-amber-500' : 'bg-[#facc15]'
                      : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full transition-transform ${
                      lockScreenCall
                        ? isLight ? 'translate-x-5 bg-white' : 'translate-x-5 bg-[#171204]'
                        : 'translate-x-0 bg-white'
                    }`}
                  />
                </button>
              </div>
            </div>
          )}

          {/* 4. Android System Notification Settings Link (Native APK only) */}
          {isNative && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onOpenNativeAppSettings?.()
              }}
              className={`w-full p-3.5 rounded-2xl border flex items-center justify-between gap-3 text-left transition cursor-pointer ${
                isLight
                  ? 'bg-slate-50/90 border-slate-200 hover:bg-slate-100'
                  : 'bg-[#17191f] border-white/[0.07] hover:bg-[#1e2129]'
              }`}
            >
              <div className="min-w-0">
                <div className="text-xs font-bold">System Notification Settings</div>
                <div className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Manage tones, vibration, and Android channels
                </div>
              </div>
              <ExternalLink className={`w-4 h-4 shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-400'}`} />
            </button>
          )}

          {/* 5. Muted Chats (only shown when any chat is muted) */}
          {activeMutes.length > 0 && (
            <div className="pt-2 space-y-2">
              <p className={`text-[11px] font-bold uppercase tracking-wider px-1 ${
                isLight ? 'text-slate-500' : 'text-zinc-400'
              }`}>
                Muted Chats ({activeMutes.length})
              </p>

              <div className="space-y-1.5">
                {activeMutes.map((item) => {
                  const name = item.conversation
                    ? getContactDisplayName?.(item.conversation)
                    : `Chat #${item.roomId}`
                  return (
                    <div
                      key={item.roomId}
                      className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2.5 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-500 flex items-center justify-center shrink-0">
                          <BellOff className="w-3.5 h-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{name}</div>
                          <div className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {item.remainingLabel}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          onUnmuteRoom?.(item.roomId)
                        }}
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 text-[11px] font-bold hover:bg-emerald-500/25 transition cursor-pointer shrink-0"
                      >
                        Unmute
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
})

export default NotificationSettingsSheet
