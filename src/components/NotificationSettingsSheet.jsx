import { memo, useMemo, useState } from 'react'
import {
  Bell,
  BellOff,
  BellRing,
  CheckCircle2,
  ExternalLink,
  Ghost,
  Hourglass,
  Loader2,
  Lock,
  Maximize2,
  MessageCircle,
  PhoneCall,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { getFullScreenCallUiPlatformHint } from '../utils/callUiPreference'
import { getActiveMutedRoomEntries } from '../utils/notificationCenterHelpers'
import { triggerHaptic } from '../utils/haptics'

const NATIVE_CHANNELS = [
  {
    id: 'chat',
    name: 'Chat Messages',
    detail: 'Direct messages, group chats & friend requests',
    badge: 'High',
    Icon: MessageCircle,
  },
  {
    id: 'incoming_call',
    name: 'Incoming Calls',
    detail: 'Voice & video call rings with lock-screen wake',
    badge: 'Priority',
    Icon: PhoneCall,
  },
  {
    id: 'capsule',
    name: 'Secret Capsules',
    detail: 'Scheduled E2EE unlock reminders (private preview)',
    badge: 'Private',
    Icon: Hourglass,
  },
  {
    id: 'reconnect',
    name: 'Gentle Reconnect',
    detail: 'Quiet check-in nudges with lock-screen actions',
    badge: 'Smart',
    Icon: Sparkles,
  },
]

const NotificationSettingsSheet = memo(function NotificationSettingsSheet({
  presence,
  dialogRef,
  isLight,
  isNative,
  isIOS,
  pushUiState,
  chatSounds,
  fullScreenCallUi,
  appPermissions,
  mutedRooms,
  conversations,
  getContactDisplayName,
  onClose,
  onEnablePush,
  onDisablePush,
  onRefreshPushState,
  onToggleChatSounds,
  onToggleFullScreenCallUi,
  onTestPreview,
  onUnmuteRoom,
  onOpenNativeAppSettings,
  onOpenNativeFullScreenIntentSettings,
  onOpenReconnectModal,
  onOpenGhostModal,
}) {
  const [busyAction, setBusyAction] = useState('')

  const activeMutes = useMemo(
    () => getActiveMutedRoomEntries(mutedRooms, conversations),
    [mutedRooms, conversations]
  )

  if (!presence?.mounted) return null

  const statusTone =
    pushUiState?.status === 'active'
      ? isLight
        ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
        : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
      : pushUiState?.status === 'denied'
        ? isLight
          ? 'bg-rose-50 border-rose-200 text-rose-800'
          : 'bg-rose-500/12 border-rose-500/30 text-rose-300'
        : isLight
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-amber-500/12 border-amber-500/30 text-amber-200'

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

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-[90] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-md ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Push notification preferences"
        tabIndex={-1}
        className={`w-full max-w-md rounded-t-[26px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden max-h-[90dvh] flex flex-col pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${sheetModalMotionClass(presence.isClosing, 'sm')} ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        {/* Top Grabber & Header */}
        <div
          className={`pt-2.5 pb-3 px-5 border-b shrink-0 ${
            isLight
              ? 'border-slate-200 bg-gradient-to-b from-amber-50/70 to-white'
              : 'border-white/[0.07] bg-gradient-to-b from-amber-500/10 to-transparent'
          }`}
        >
          <SheetGrabHandle onDismiss={onClose} />
          <div className="flex items-center justify-between gap-2 mt-1">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-9 h-9 rounded-xl border flex items-center justify-center shrink-0 ${
                  isLight
                    ? 'bg-amber-100 border-amber-300 text-amber-700'
                    : 'bg-amber-400/15 border-amber-400/30 text-[#facc15]'
                }`}
              >
                <BellRing className="w-4.5 h-4.5" />
              </div>
              <div className="min-w-0">
                <h3 className="text-sm font-black tracking-tight truncate">
                  Push &amp; Alert Preferences
                </h3>
                <p className={`text-[10.5px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {isNative ? 'Android FCM Delivery & Channels' : 'Web Push, Sound & Quiet Controls'}
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                onClose?.()
              }}
              aria-label="Close push notification preferences"
              className={`p-1.5 rounded-full border transition cursor-pointer ${
                isLight
                  ? 'bg-slate-100 hover:bg-slate-200 border-slate-200 text-slate-700'
                  : 'bg-[#1a1c22] hover:bg-[#252830] border-white/10 text-zinc-300'
              }`}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 space-y-4 custom-scrollbar">
          {/* 1. Delivery Status & Master Toggle Card */}
          <div className={`p-4 rounded-2xl border space-y-3 ${statusTone}`}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  {pushUiState?.status === 'active' ? (
                    <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                  ) : pushUiState?.status === 'denied' ? (
                    <ShieldAlert className="w-4 h-4 text-rose-500 shrink-0" />
                  ) : (
                    <Bell className="w-4 h-4 text-amber-500 shrink-0" />
                  )}
                  <span className="text-xs font-black tracking-tight">
                    {pushUiState?.headline || 'Push Notifications'}
                  </span>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed opacity-85">
                  {pushUiState?.detail}
                </p>
              </div>
              <span
                className={`px-2 py-0.5 rounded-full text-[9.5px] font-black uppercase tracking-wider border shrink-0 ${
                  isLight ? 'bg-white/80 border-black/10' : 'bg-black/30 border-white/15'
                }`}
              >
                {pushUiState?.shortLabel}
              </span>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              {pushUiState?.canQuickEnable && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => runAction('enable', onEnablePush)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] px-3.5 py-2 text-xs font-black text-[#171204] shadow-sm transition hover:brightness-105 active:scale-95 disabled:opacity-60 cursor-pointer"
                >
                  {busyAction === 'enable' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BellRing className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {pushUiState.status === 'paused'
                      ? 'Resume Push Alerts'
                      : pushUiState.needsNativeSettings
                        ? 'Allow in Android Settings'
                        : 'Enable Push Notifications'}
                  </span>
                </button>
              )}

              {pushUiState?.canDisable && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => runAction('disable', onDisablePush)}
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold transition active:scale-95 disabled:opacity-60 cursor-pointer ${
                    isLight
                      ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-black/30 border-white/15 text-zinc-200 hover:bg-black/50'
                  }`}
                >
                  {busyAction === 'disable' ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <BellOff className="w-3.5 h-3.5" />
                  )}
                  <span>Pause Push</span>
                </button>
              )}

              {pushUiState?.status !== 'unsupported' && (
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() => runAction('sync', onRefreshPushState)}
                  title="Re-check & sync push registration"
                  className={`inline-flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-bold transition active:scale-95 disabled:opacity-60 cursor-pointer ${
                    isLight
                      ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                      : 'bg-black/30 border-white/15 text-zinc-200 hover:bg-black/50'
                  }`}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${busyAction === 'sync' ? 'animate-spin' : ''}`} />
                  <span>{pushUiState?.status === 'active' ? 'Re-sync' : 'Re-check'}</span>
                </button>
              )}
            </div>

            {/* Browser Blocked Guide */}
            {pushUiState?.needsBrowserUnblock && (
              <div
                className={`rounded-xl border p-3 text-[11px] space-y-1.5 ${
                  isLight
                    ? 'bg-white/90 border-rose-200 text-slate-700'
                    : 'bg-black/30 border-rose-500/20 text-zinc-300'
                }`}
              >
                <p className="font-black text-[10.5px] uppercase tracking-wider text-rose-500">
                  How to unblock in browser
                </p>
                <ol className="list-decimal list-inside space-y-0.5 leading-relaxed">
                  <li>Tap the tune / lock icon next to the website address bar.</li>
                  <li>Open Site settings → Permissions → set Notifications to Allow.</li>
                  <li>Tap Re-check above or reload JDLX Chat.</li>
                </ol>
              </div>
            )}
          </div>

          {/* 2. Sound, Call UI & Live Preview */}
          <div className="space-y-2.5">
            <p className={`text-[10.5px] font-black uppercase tracking-wider ${
              isLight ? 'text-slate-500' : 'text-zinc-400'
            }`}>
              In-App Alerts &amp; Audio
            </p>

            {/* Sound Effects */}
            <div
              className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
              }`}
            >
              <div className="flex items-start gap-2.5 min-w-0">
                <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${
                  chatSounds
                    ? 'bg-amber-500/15 text-amber-500'
                    : isLight ? 'bg-slate-200 text-slate-500' : 'bg-white/10 text-zinc-400'
                }`}>
                  {chatSounds ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black">Sound Effects &amp; Ringtone</div>
                  <div className={`text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Message chimes, foreground pings &amp; call tones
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
                  chatSounds ? 'bg-amber-400' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                }`}
              >
                <span
                  className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
                    chatSounds ? 'translate-x-5' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            {/* Full-screen Call UI */}
            <div
              className={`p-3.5 rounded-2xl border space-y-2.5 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
              }`}
            >
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-xl bg-emerald-500/15 text-emerald-500 flex items-center justify-center shrink-0">
                    <Maximize2 className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-black">Full-Screen Incoming Call UI</div>
                    <div className={`text-[10.5px] leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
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
                    fullScreenCallUi ? 'bg-amber-400' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                  }`}
                >
                  <span
                    className={`absolute top-0.5 left-0.5 w-5 h-5 rounded-full bg-black transition-transform ${
                      fullScreenCallUi ? 'translate-x-5' : 'translate-x-0'
                    }`}
                  />
                </button>
              </div>

              {isNative && fullScreenCallUi && appPermissions && appPermissions.fullScreenIntent === false && (
                <button
                  type="button"
                  onClick={() => onOpenNativeFullScreenIntentSettings?.()}
                  className={`w-full px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 cursor-pointer transition ${
                    isLight
                      ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                      : 'bg-[#22252e] border-amber-400/30 text-[#facc15] hover:bg-amber-500/10'
                  }`}
                >
                  <span className="text-left">Allow Full-Screen Lock Calls (Android)</span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </button>
              )}
            </div>

            {/* Interactive Preview Trigger */}
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium')
                onTestPreview?.()
              }}
              className={`w-full p-3 rounded-2xl border flex items-center justify-between gap-3 text-left transition cursor-pointer active:scale-[0.99] ${
                isLight
                  ? 'bg-white border-slate-200 hover:bg-slate-50 text-slate-800'
                  : 'bg-[#17191f] border-white/[0.08] hover:bg-[#1e2129] text-zinc-200'
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-8 h-8 rounded-xl bg-amber-400/15 text-amber-500 flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-black">Preview In-App Alert Banner</div>
                  <div className={`text-[10.5px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Test how floating alerts &amp; chimes appear while Chat is open
                  </div>
                </div>
              </div>
              <span className={`px-2.5 py-1 rounded-xl text-[10.5px] font-black shrink-0 ${
                isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-[#facc15]'
              }`}>
                Preview
              </span>
            </button>
          </div>

          {/* 3. Native Android Channels (APK) */}
          {isNative && (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <p className={`text-[10.5px] font-black uppercase tracking-wider ${
                  isLight ? 'text-slate-500' : 'text-zinc-400'
                }`}>
                  Android System Channels
                </p>
                <button
                  type="button"
                  onClick={() => onOpenNativeAppSettings?.()}
                  className={`inline-flex items-center gap-1 text-[10.5px] font-bold hover:underline cursor-pointer ${
                    isLight ? 'text-amber-700' : 'text-[#facc15]'
                  }`}
                >
                  <span>System Settings</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {NATIVE_CHANNELS.map((ch) => {
                  const ChannelIcon = ch.Icon
                  return (
                    <div
                      key={ch.id}
                      className={`px-3 py-2.5 rounded-xl border flex items-center justify-between gap-2.5 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#17191f] border-white/[0.07]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ChannelIcon className="w-4 h-4 text-amber-500 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold truncate">{ch.name}</div>
                          <div className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {ch.detail}
                          </div>
                        </div>
                      </div>
                      <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase shrink-0 border ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-600'
                          : 'bg-white/[0.05] border-white/10 text-zinc-300'
                      }`}>
                        {ch.badge}
                      </span>
                    </div>
                  )
                })}
              </div>
            </div>
          )}

          {/* 4. Muted Conversations Manager */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <p className={`text-[10.5px] font-black uppercase tracking-wider ${
                isLight ? 'text-slate-500' : 'text-zinc-400'
              }`}>
                Muted Chats ({activeMutes.length})
              </p>
            </div>

            {activeMutes.length === 0 ? (
              <div
                className={`p-3 rounded-2xl border flex items-center gap-2.5 text-xs ${
                  isLight
                    ? 'bg-slate-50 border-slate-200 text-slate-600'
                    : 'bg-[#17191f] border-white/[0.07] text-zinc-400'
                }`}
              >
                <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>All conversations have notifications enabled.</span>
              </div>
            ) : (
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
                          <div className={`text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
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
                        className="px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 text-[10.5px] font-black hover:bg-emerald-500/25 transition cursor-pointer shrink-0"
                      >
                        Unmute
                      </button>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* 5. Quiet Hours & Privacy Shortcuts */}
          <div className="grid grid-cols-2 gap-2 pt-1">
            {onOpenReconnectModal && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onClose?.()
                  onOpenReconnectModal()
                }}
                className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                  isLight
                    ? 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    : 'bg-[#17191f] border-white/[0.07] hover:bg-[#1e2129]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-black">
                  <Lock className="w-3.5 h-3.5 text-amber-500" />
                  <span>Quiet Hours</span>
                </div>
                <p className={`mt-0.5 text-[10px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Reconnect &amp; lock-screen privacy
                </p>
              </button>
            )}

            {onOpenGhostModal && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  onClose?.()
                  onOpenGhostModal()
                }}
                className={`p-3 rounded-2xl border text-left transition cursor-pointer ${
                  isLight
                    ? 'bg-slate-50 border-slate-200 hover:bg-slate-100'
                    : 'bg-[#17191f] border-white/[0.07] hover:bg-[#1e2129]'
                }`}
              >
                <div className="flex items-center gap-1.5 text-xs font-black">
                  <Ghost className="w-3.5 h-3.5 text-indigo-400" />
                  <span>Ghost Mode</span>
                </div>
                <p className={`mt-0.5 text-[10px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Presence &amp; receipt privacy
                </p>
              </button>
            )}
          </div>
        </div>

        {/* Bottom Bar */}
        <div
          className={`px-5 py-3 border-t flex items-center justify-between shrink-0 ${
            isLight ? 'border-slate-200 bg-slate-50/80' : 'border-white/[0.07] bg-[#121419]'
          }`}
        >
          <span className={`text-[10px] font-medium flex items-center gap-1 ${
            isLight ? 'text-slate-400' : 'text-zinc-500'
          }`}>
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
            <span>Isolated JDLX Chat Alerts</span>
          </span>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              onClose?.()
            }}
            className="px-4 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#171204] text-xs font-black shadow-xs hover:brightness-105 active:scale-95 transition cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  )
})

export default NotificationSettingsSheet
