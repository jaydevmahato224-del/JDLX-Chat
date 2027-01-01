import { ProfileMusic } from '../vibe/MusicCard'
import { memo, useEffect, useState } from 'react'
import { MoodEmoji } from './MoodArt'
import {
  Ban,
  Bell,
  Bookmark,
  Cake,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Ghost,
  HardDrive,
  HeartHandshake,
  Hourglass,
  Info,
  Key,
  LifeBuoy,
  Loader2,
  Lock,
  LogOut,
  Mail,
  Maximize2,
  MessageSquareHeart,
  Monitor,
  Moon,
  Palette,
  Phone,
  RefreshCw,
  Search,
  Settings,
  ShieldCheck,
  Sliders,
  Smartphone,
  Sparkles,
  Sun,
  Trash2,
  Upload,
  User,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import AvatarImage from './AvatarImage'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { profileHandleError } from '../utils/profileEdits'
import { filterBlockedUsers } from '../utils/chatUiHelpers'
import { getFullScreenCallUiPlatformHint, getNativeFullScreenSettingsAction } from '../utils/callUiPreference'
import { triggerHaptic } from '../utils/haptics'
import { pauseBlurShield, protectedMediaProps } from '../utils/screenProtection'
import BuddySettingsCard from './buddy/BuddySettingsCard'
import DateOfBirthFields from './DateOfBirthFields'
import {
  formatBirthdayCountdown,
  formatDobDisplay,
  getDaysUntilNextBirthday,
  isBirthdayToday,
  validateSignupDob,
} from '../utils/birthdayWish'

const BIO_PRESETS = [
  '🌟 Available',
  '⚡ Busy',
  '💼 At work',
  '🔒 Encrypted & Offline',
  '🚀 Building greatness',
  '💤 Sleeping',
]

const GENDER_OPTIONS = [
  { id: 'male', label: 'Male', emoji: '👨' },
  { id: 'female', label: 'Female', emoji: '👩' },
  { id: 'other', label: 'Other', emoji: '🌈' },
  { id: 'prefer_not_to_say', label: 'Private', emoji: '🔒' },
]

function ToggleSwitch({ checked, onChange, label, isLight, compact = false }) {
  const trackSize = compact ? 'h-5 w-9' : 'h-6 w-11'
  const thumbSize = compact ? 'h-4 w-4' : 'h-5 w-5'
  const thumbTranslate = checked
    ? (compact ? 'translate-x-4' : 'translate-x-5')
    : 'translate-x-0'

  return (
    <button
      type="button"
      role="switch"
      aria-checked={Boolean(checked)}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex ${trackSize} shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 ${
        checked ? 'bg-amber-400' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
      }`}
    >
      <span
        className={`pointer-events-none inline-block ${thumbSize} transform rounded-full shadow-sm transition-transform duration-200 ${
          checked ? 'bg-zinc-950' : 'bg-white'
        } ${thumbTranslate}`}
      />
    </button>
  )
}

function SectionHeading({ icon, title, subtitle, isLight }) {
  return (
    <div className="flex items-center justify-between gap-2 px-1">
      <div className="flex items-center gap-1.5 min-w-0">
        {icon}
        <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] truncate ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
          {title}
        </h4>
      </div>
      {subtitle && (
        <span className={`text-[10px] font-medium shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
          {subtitle}
        </span>
      )}
    </div>
  )
}

function SettingsGroup({ children, isLight, className = '' }) {
  return (
    <div
      data-buddy-surface="modal_group"
      className={`rounded-2xl border overflow-hidden divide-y ${
        isLight
          ? 'bg-slate-50/85 border-slate-200/90 divide-slate-200/80'
          : 'bg-[#16171c] border-white/[0.07] divide-white/[0.06]'
      } ${className}`}
    >
      {children}
    </div>
  )
}

function CollapsibleAdvancedCard({
  isOpen,
  onToggle,
  title = 'Advanced Settings',
  summary,
  activeBadge,
  isLight,
  children,
}) {
  return (
    <div
      className={`rounded-2xl border overflow-hidden transition-colors ${
        isLight
          ? 'bg-slate-50/85 border-slate-200/90'
          : 'bg-[#16171c] border-white/[0.07]'
      }`}
    >
      <button
        type="button"
        aria-expanded={isOpen}
        onClick={() => {
          triggerHaptic('light')
          onToggle()
        }}
        className={`w-full px-3.5 py-3 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
          isLight ? 'hover:bg-slate-100/80' : 'hover:bg-white/[0.03]'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
              isOpen
                ? isLight
                  ? 'bg-amber-100 text-amber-700'
                  : 'bg-yellow-500/15 text-[#facc15]'
                : isLight
                  ? 'bg-slate-200/80 text-slate-600'
                  : 'bg-white/[0.06] text-zinc-300'
            }`}
          >
            <Sliders className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                {title}
              </span>
              {activeBadge && (
                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-amber-500/15 text-amber-500 border border-amber-500/30">
                  {activeBadge}
                </span>
              )}
            </div>
            <p className={`text-[10.5px] font-medium mt-0.5 truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              {summary}
            </p>
          </div>
        </div>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
            isOpen ? 'rotate-180' : ''
          } ${isLight ? 'text-slate-400' : 'text-zinc-400'}`}
        />
      </button>

      {isOpen && (
        <div
          className={`border-t divide-y ${
            isLight
              ? 'border-slate-200/80 divide-slate-200/80 bg-white/50'
              : 'border-white/[0.06] divide-white/[0.06] bg-black/15'
          }`}
        >
          {children}
        </div>
      )}
    </div>
  )
}

const ProfileSettingsModal = memo(function ProfileSettingsModal({
  presence,
  dialogRef,
  isLight,
  screenSecurity,
  profileTab,
  setProfileTab,
  onClose,

  // Profile tab
  chatUser,
  avatarFileInputRef,
  isUploadingAvatar,
  onAvatarSelect,
  onOpenAvatarLightbox,
  onRemoveAvatar,
  editName,
  setEditName,
  editUsername,
  setEditUsername,
  usernameError,
  setUsernameError,
  editBio,
  setEditBio,
  editGender,
  setEditGender,
  dobDraft = null,
  setDobDraft,
  hasProfileChanges = false,
  isSavingDob = false,
  isSavingProfile,
  onSaveProfile,
  blockedUsers = [],
  blockedUsersLoading = false,
  blockedUsersError = false,
  unblockingUserId = null,
  onRefreshBlockedUsers,
  onUnblockUser,

  // Settings tab
  chatTheme,
  resolvedChatTheme,
  setChatTheme,
  isIOS,
  onOpenIosThemeAlert,
  enterToSend,
  onToggleEnterToSend,
  chatSounds,
  onToggleChatSounds,
  showDoodle,
  onToggleDoodle,
  activeConversation,
  activeWallpaperPreset,
  onOpenWallpapers,
  featureFlags,
  myMood,
  onOpenMoodConnect,
  reconnectSettings,
  memoriesStats,
  onOpenMemories,
  activeRoomId,
  activeChatDisplayName,
  onOpenCapsule,
  fullScreenCallUi,
  onToggleFullScreenCallUi,
  isNative,
  appPermissions,
  requestingPermAlias,
  onRequestPermission,
  onOpenNativeAppSettings,
  onOpenFullScreenSettings,
  showNotificationPreview,
  onToggleNotificationPreview,
  pushUiState,
  onEnablePush,
  onOpenNotificationSettings,
  downloadDestination,
  onChangeDownloadDestination,
  storageSummary = '',
  onOpenManageStorage,
  isPwaInstalled,
  onTriggerPwaInstall,
  onNavigateAbout,
  onOpenFeedback,
  onNavigateSupport,
  onLogout,
  onNavigateDeleteAccount,
  buddyPrefs,
  onUpdateBuddyPrefs,
  onResetBuddyHints,

  // Security tab
  ghostSettings,
  onOpenGhostMode,
  stealthMode,
  onToggleStealthMode,
  quitMode,
  onToggleQuitMode,
  appLockEnabled,
  onToggleAppLock,
  onChangeAppLockPin,
  appLockBiometricAvailable,
  appLockBiometricEnabled,
  onToggleAppLockBiometric,
  identityPublicKey,
  onCopyPublicKey,
  hasRecoveryPin = false,
  onOpenRecoverySetup,
  chatSessions,
  sessionsLoading,
  sessionsError = false,
  sessionActionBusy,
  onRefreshSessions,
  onRevokeSession,
  onRevokeOtherSessions,
  onLogoutEverywhere,
  formatSessionTime,
  onNavigateChangePassword,
  friends,
  onOpenAddFriends,
  onStartDirectChat,
}) {
  const [showGenderEditor, setShowGenderEditor] = useState(false)
  const [showDobEditor, setShowDobEditor] = useState(false)
  const [showBlockedUsers, setShowBlockedUsers] = useState(false)
  const [blockedSearch, setBlockedSearch] = useState('')
  const [showAdvancedSettings, setShowAdvancedSettings] = useState(false)
  const [showAdvancedSecurity, setShowAdvancedSecurity] = useState(false)

  useEffect(() => {
    if (!presence?.mounted || presence.isClosing) {
      setShowAdvancedSecurity(false)
      setShowAdvancedSettings(false)
      setShowGenderEditor(false)
      setShowDobEditor(false)
      setShowBlockedUsers(false)
      setBlockedSearch('')
    }
  }, [presence?.mounted, presence?.isClosing])

  if (!presence?.mounted) return null

  // Only an explicit edit can write DOB. Keep the current server value as
  // the default if a profile sync finishes while the drawer is open.
  const savedDob = chatUser?.date_of_birth || ''
  const editDob = dobDraft?.iso ?? savedDob
  const dobCheck = editDob ? validateSignupDob(editDob) : null
  const hasDobChanges = dobDraft !== null && (!editDob || editDob !== savedDob)
  const needsPermission = hasDobChanges && dobCheck?.requiresParentPermission
  const blockedDob = hasDobChanges && (!dobCheck?.valid || (needsPermission && !dobDraft.permission))
  const profileBusy = isSavingDob || isSavingProfile
  const handleError = profileHandleError(editUsername, chatUser?.username || '') || usernameError
  const invalidName = !editName.trim()
  const saveProfile = async (event, birthdayOnly = false) => {
    event.preventDefault()
    if (profileBusy || blockedDob || (birthdayOnly && !hasDobChanges)) return
    if (!birthdayOnly && (invalidName || handleError)) {
      event.currentTarget.querySelector(invalidName ? '#profile-name' : '#profile-username')?.focus()
      return
    }
    const birthday = hasDobChanges ? {
      date_of_birth: dobCheck.iso,
      ...(needsPermission ? { parental_permission: dobDraft.permission } : {}),
    } : undefined
    const ok = await onSaveProfile({ birthday, birthdayOnly })
    if (ok && birthday) {
      setDobDraft(null)
      setShowDobEditor(false)
    }
  }

  const filteredBlockedUsers = filterBlockedUsers(blockedUsers, blockedSearch)

  const selectedGenderOption = GENDER_OPTIONS.find((opt) => opt.id === editGender) || null

  const recoveryPinConfigured = Boolean(hasRecoveryPin || chatUser?.has_key_backup)

  const hiddenGhostCount = [
    ghostSettings?.hide_online_status,
    ghostSettings?.hide_last_seen,
    ghostSettings?.hide_read_receipts,
    ghostSettings?.hide_typing_indicator,
  ].filter(Boolean).length

  const hasAnyJdlxFeature =
    featureFlags?.mood_connect !== false ||
    featureFlags?.reconnect_mvp !== false ||
    featureFlags?.our_memories !== false ||
    (featureFlags?.secret_capsule !== false && Boolean(activeRoomId))

  const nativeFullScreenAction =
    isNative && fullScreenCallUi ? getNativeFullScreenSettingsAction(appPermissions) : null

  const permissionsFullScreenAction =
    isNative ? getNativeFullScreenSettingsAction(appPermissions) : null

  const advancedSecurityBadge =
    stealthMode && quitMode
      ? '2 Active'
      : stealthMode
        ? 'Stealth On'
        : quitMode
          ? 'Quit Mode On'
          : chatSessions?.length > 1
            ? `${chatSessions.length} Devices`
            : null

  const previewDisplayName = editName.trim() || chatUser?.name || chatUser?.username || 'Your Name'
  const previewHandle = (editUsername || chatUser?.username || '').trim()

  const rowHoverClass = isLight ? 'hover:bg-slate-100/70' : 'hover:bg-white/[0.03]'
  const primaryBtnClass =
    'px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer active:scale-95 transition-all shadow-sm shrink-0'

  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/65 backdrop-blur-md p-0 sm:p-4 ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="My profile"
        data-buddy-profile-dialog="true"
        data-buddy-profile-tab={profileTab}
        tabIndex={-1}
        className={`w-full max-w-xl rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl relative overflow-hidden transition-colors flex flex-col max-h-[92dvh] sm:max-h-[88dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${sheetModalMotionClass(presence.isClosing, 'sm')} jdlx-privacy-sensitive ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.08] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Modal Header */}
        <div
          data-profile-header=""
          className={`flex items-center justify-between px-4 sm:px-5 py-3.5 border-b shrink-0 ${
            isLight ? 'border-slate-200 bg-slate-50/80' : 'border-white/[0.07] bg-[#141519]'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0">
            <div
              data-buddy-profile-header-avatar="true"
              className={`w-10 h-10 rounded-2xl overflow-hidden border flex items-center justify-center font-black shrink-0 ${
                isLight
                  ? 'bg-amber-100 border-amber-200 text-amber-800'
                  : 'bg-yellow-500/15 border-[#facc15]/30 text-[#facc15]'
              }`}
            >
              <AvatarImage
                src={chatUser?.profile_image}
                alt={chatUser?.name || 'Profile'}
                className="w-full h-full object-cover"
                fallback={<User className="w-5 h-5" />}
                {...protectedMediaProps}
              />
            </div>
            <div className="min-w-0">
              <h3 className={`font-bold text-sm sm:text-base flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                <span className="truncate">Profile &amp; Settings</span>
                <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-gradient-to-r from-amber-500 to-yellow-500 text-black">
                  JDLX
                </span>
                {screenSecurity && (
                  <span className="px-1.5 py-0.5 rounded-full text-[8.5px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center gap-1">
                    <Lock className="w-2.5 h-2.5" />
                    <span>Secured</span>
                  </span>
                )}
              </h3>
              <p className={`text-[11px] font-medium truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Manage your identity, preferences &amp; privacy
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              onClose()
            }}
            aria-label="Close profile and settings"
            title="Close"
            className={`p-2 rounded-xl transition-colors cursor-pointer shrink-0 ${
              isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/[0.08] text-zinc-400 hover:text-white'
            }`}
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Segmented 3-Tab Switcher */}
        <div
          data-profile-tabs=""
          className={`px-4 py-2.5 border-b shrink-0 ${
            isLight ? 'border-slate-200 bg-white' : 'border-white/[0.07] bg-[#0f1114]'
          }`}
        >
          <div
            data-buddy-surface="profile_tabs"
            className={`grid grid-cols-3 gap-1.5 p-1 rounded-2xl border ${
              isLight
                ? 'bg-slate-100 border-slate-200/80'
                : 'bg-[#16171c] border-white/[0.06]'
            }`}
          >
            {[
              { id: 'profile', label: 'Profile', shortLabel: 'Profile', Icon: User },
              { id: 'settings', label: 'Settings', shortLabel: 'Settings', Icon: Settings },
              { id: 'security', label: 'Security', shortLabel: 'Security', Icon: ShieldCheck },
            ].map(({ id, label, shortLabel, Icon }) => {
              const active = profileTab === id
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    triggerHaptic('light')
                    setProfileTab(id)
                  }}
                  className={`py-2 px-2 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer min-w-0 ${
                    active
                      ? isLight
                        ? 'bg-white text-slate-900 shadow-sm border border-slate-200/80'
                        : 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-md shadow-yellow-500/15'
                      : isLight
                        ? 'text-slate-500 hover:text-slate-900 hover:bg-white/60'
                        : 'text-zinc-400 hover:text-white hover:bg-white/[0.05]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate hidden sm:inline">{label}</span>
                  <span className="truncate sm:hidden">{shortLabel}</span>
                </button>
              )
            })}
          </div>
        </div>

        {/* Scrollable Body */}
        <div key={profileTab} className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 py-4 sm:p-5 space-y-5 custom-scrollbar">
          {/* ── TAB 1: PROFILE ── */}
          {profileTab === 'profile' && (
            <div className="space-y-4">
              <form id="my-profile-details" onSubmit={saveProfile} aria-busy={profileBusy} className="space-y-4">
                <input
                  type="file"
                  ref={avatarFileInputRef}
                disabled={isUploadingAvatar}
                onChange={onAvatarSelect}
                accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif"
                className="hidden"
              />

              {/* Profile Hero Card */}
              <div
                data-buddy-profile-card="true"
                data-buddy-surface="profile_card"
                className={`rounded-2xl border p-4 relative overflow-hidden ${
                  isLight
                    ? 'bg-gradient-to-br from-amber-50/90 via-white to-slate-50 border-amber-200/80'
                    : 'bg-gradient-to-br from-yellow-500/[0.09] via-[#16171c] to-[#131419] border-white/[0.08]'
                }`}
              >
                <div className="flex items-center gap-4">
                  {/* Squircle Avatar */}
                  <div className="relative group shrink-0">
                    <button
                      type="button"
                      disabled={isUploadingAvatar}
                      aria-label={chatUser?.profile_image ? 'View profile photo' : 'Choose profile photo'}
                      className="block cursor-pointer rounded-[22px]"
                      onClick={() => {
                        if (chatUser?.profile_image) {
                          onOpenAvatarLightbox()
                        } else {
                          triggerAvatarPicker(avatarFileInputRef)
                        }
                      }}
                      title={chatUser?.profile_image ? 'Tap to view full photo' : 'Tap to upload photo'}
                    >
                      <span
                        data-buddy-profile-avatar="true"
                        className={`w-20 h-20 sm:w-24 sm:h-24 rounded-[22px] overflow-hidden flex items-center justify-center font-black text-2xl border-2 transition-all shadow-lg ${
                          isLight
                            ? 'bg-amber-100 text-amber-800 border-amber-300 ring-4 ring-amber-100/70'
                            : 'bg-gradient-to-br from-yellow-500/20 to-amber-600/20 text-[#facc15] border-[#facc15]/50 ring-4 ring-yellow-500/10'
                        }`}
                      >
                        {isUploadingAvatar ? (
                          <Loader2 className="w-7 h-7 animate-spin text-[#facc15]" />
                        ) : (
                          <AvatarImage
                            src={chatUser?.profile_image}
                            alt={chatUser?.name || 'User'}
                            loading="eager"
                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300 jdlx-protected-image"
                            fallback={<span>{chatUser?.name?.[0]?.toUpperCase() || 'U'}</span>}
                            {...protectedMediaProps}
                          />
                        )}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerAvatarPicker(avatarFileInputRef)}
                      disabled={isUploadingAvatar}
                      aria-label="Upload new photo"
                      title="Upload new photo"
                      className="absolute -bottom-1.5 -right-1.5 p-1.5 rounded-xl bg-gradient-to-tr from-[#facc15] to-[#eab308] text-black shadow-lg shadow-yellow-500/30 group-hover:scale-110 active:scale-95 transition-all cursor-pointer"
                    >
                      <Camera className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {/* Live Identity Preview + Photo Actions */}
                  <div data-buddy-profile-meta="true" className="min-w-0 flex-1 space-y-1.5">
                    <div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <h4 className={`text-base font-black truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {previewDisplayName}
                        </h4>
                        <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-500 border border-emerald-500/25 shrink-0">
                          <ShieldCheck className="w-2.5 h-2.5" />
                          Verified
                        </span>
                      </div>
                      <p className={`text-xs font-mono font-semibold truncate ${isLight ? 'text-amber-700' : 'text-[#facc15]/90'}`}>
                        {previewHandle ? `@${previewHandle}` : '@your_handle'}
                      </p>
                    </div>

                    <div className="flex items-center flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => triggerAvatarPicker(avatarFileInputRef)}
                        disabled={isUploadingAvatar}
                        className={`px-2.5 py-1 rounded-xl text-[11px] font-black inline-flex items-center gap-1.5 transition-all cursor-pointer border ${
                          isLight
                            ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                            : 'bg-[#22242c] border-[#facc15]/30 text-[#facc15] hover:bg-yellow-500/10'
                        }`}
                      >
                        <Upload className="w-3 h-3" />
                        <span>{isUploadingAvatar ? 'Uploading…' : 'Change Photo'}</span>
                      </button>

                      {chatUser?.profile_image && (
                        <button
                          type="button"
                          disabled={isUploadingAvatar}
                          onClick={onRemoveAvatar}
                          className={`px-2.5 py-1 rounded-xl text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-50 border ${
                            isLight
                              ? 'bg-rose-50 border-rose-200 text-rose-600 hover:bg-rose-100'
                              : 'bg-rose-500/10 border-rose-500/20 text-rose-400 hover:bg-rose-500/20'
                          }`}
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>Remove</span>
                        </button>
                      )}
                    </div>

                    <p className={`text-[10px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                      JPG, PNG or WebP · up to 15MB
                    </p>
                  </div>
                </div>
              </div>

              {/* Editable Basic Details */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<User className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                  title="Your Details"
                  isLight={isLight}
                />
                <div
                  data-buddy-surface="profile_details"
                  className={`rounded-2xl border p-3.5 sm:p-4 space-y-3.5 ${
                    isLight ? 'bg-slate-50/85 border-slate-200/90' : 'bg-[#16171c] border-white/[0.07]'
                  }`}
                >
                  {/* Display Name */}
                  <div className="space-y-1.5">
                    <label htmlFor="profile-name" className={`block text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      Display Name <span className="text-amber-500">*</span>
                    </label>
                    <div data-buddy-surface="display_name" className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                        <User className="w-4 h-4" />
                      </div>
                      <input
                        type="text"
                        id="profile-name"
                        aria-invalid={invalidName}
                        disabled={isSavingProfile}
                        data-buddy-field="display_name"
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        placeholder="Your full name"
                        maxLength={80}
                        required
                        className={`w-full pl-10 pr-4 py-2.5 rounded-xl border text-sm font-medium transition-all outline-none ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                            : 'bg-[#0f1114] border-white/[0.08] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                        }`}
                      />
                    </div>
                  </div>

                  {invalidName && <p role="alert" className="text-xs text-rose-500">Enter a display name.</p>}

                  {/* Username */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="profile-username" className={`block text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        Username (@handle)
                      </label>
                      <span className={`text-[10px] font-medium ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        Letters, numbers &amp; _
                      </span>
                    </div>
                    <div data-buddy-surface="username" className="relative">
                      <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-amber-500 font-bold">
                        @
                      </div>
                      <input
                        type="text"
                        id="profile-username"
                        disabled={isSavingProfile}
                        aria-invalid={Boolean(handleError)}
                        aria-describedby={handleError ? 'profile-username-error' : undefined}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        data-buddy-field="username"
                        value={editUsername}
                        onChange={(e) => {
                          setEditUsername(e.target.value.toLowerCase().replace(/^@/, ''))
                          setUsernameError('')
                        }}
                        placeholder="your_handle"
                        maxLength={30}
                        className={`w-full pl-8 pr-4 py-2.5 rounded-xl border text-sm font-mono font-bold transition-all outline-none ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                            : 'bg-[#0f1114] border-white/[0.08] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                        }`}
                      />
                    </div>
                    {handleError && (
                      <p id="profile-username-error" role="alert" className={`text-[10px] font-medium text-rose-500 ${isLight ? '' : 'dark:text-rose-400'}`}>
                        {handleError}
                      </p>
                    )}
                  </div>

                  {/* About / Bio */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label htmlFor="profile-bio" className={`block text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                        About / Bio
                      </label>
                      <span className={`text-[10px] font-mono ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        {editBio.length}/200
                      </span>
                    </div>
                    <textarea
                      data-buddy-surface="bio"
                      id="profile-bio"
                      disabled={isSavingProfile}
                      data-buddy-field="bio"
                      value={editBio}
                      onChange={(e) => setEditBio(e.target.value)}
                      placeholder="Hey there! I am using JDLX Chat"
                      maxLength={200}
                      rows={2}
                      className={`w-full px-3.5 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition-all outline-none resize-none ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-900 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                          : 'bg-[#0f1114] border-white/[0.08] text-white focus:border-[#facc15] focus:ring-2 focus:ring-yellow-500/20'
                      }`}
                    />

                    <div className="pt-0.5">
                      <span className={`block text-[10px] font-bold uppercase tracking-wider mb-1.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                        Quick Status Presets
                      </span>
                      <div className="flex flex-wrap gap-1.5">
                        {BIO_PRESETS.map((preset) => (
                          <button
                            key={preset}
                            type="button"
                            aria-pressed={editBio === preset}
                            disabled={isSavingProfile}
                            onClick={() => setEditBio(preset)}
                            className={`px-2.5 py-1 rounded-xl text-[11px] font-bold transition-all cursor-pointer border ${
                              editBio === preset
                                ? isLight
                                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                                  : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                                : isLight
                                  ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                                  : 'bg-[#1f2028] hover:bg-[#27272a] border-white/[0.06] text-zinc-300'
                            }`}
                          >
                            {preset}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  {/* Gender (compact editable section; options stay collapsed until Edit is tapped) */}
                  <div className="space-y-1.5">
                    <span className={`block text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                      Gender
                    </span>
                    <div
                      className={`rounded-xl border overflow-hidden transition-colors ${
                        isLight
                          ? 'bg-white border-slate-200'
                          : 'bg-[#0f1114] border-white/[0.08]'
                      }`}
                    >
                      <button
                        type="button"
                        aria-expanded={showGenderEditor}
                        aria-label="Edit gender"
                        onClick={() => {
                          triggerHaptic('light')
                          setShowGenderEditor((prev) => !prev)
                        }}
                        className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                          isLight ? 'hover:bg-slate-50' : 'hover:bg-white/[0.03]'
                        }`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="text-sm leading-none shrink-0">
                            {selectedGenderOption ? selectedGenderOption.emoji : '🔒'}
                          </span>
                          <span className={`text-xs sm:text-sm font-semibold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {selectedGenderOption ? selectedGenderOption.label : 'Private'}
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider border ${
                              showGenderEditor
                                ? isLight
                                  ? 'bg-slate-100 border-slate-300 text-slate-600'
                                  : 'bg-white/[0.06] border-white/15 text-zinc-300'
                                : isLight
                                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                                  : 'bg-yellow-500/15 border-[#facc15]/30 text-[#facc15]'
                            }`}
                          >
                            {showGenderEditor ? 'Close' : 'Edit'}
                          </span>
                          <ChevronDown
                            className={`w-4 h-4 transition-transform duration-200 ${
                              showGenderEditor ? 'rotate-180' : ''
                            } ${isLight ? 'text-slate-400' : 'text-zinc-400'}`}
                          />
                        </span>
                      </button>

                      {showGenderEditor && (
                        <div
                          className={`p-2.5 border-t grid grid-cols-2 sm:grid-cols-4 gap-2 ${
                            isLight
                              ? 'border-slate-200/80 bg-slate-50/70'
                              : 'border-white/[0.06] bg-white/[0.02]'
                          }`}
                        >
                          {GENDER_OPTIONS.map(({ id, label, emoji }) => {
                            const selected = editGender === id
                            return (
                              <button
                                key={id}
                                type="button"
                                aria-pressed={selected}
                                disabled={isSavingProfile}
                                onClick={() => {
                                  triggerHaptic('light')
                                  setEditGender(id)
                                  setShowGenderEditor(false)
                                }}
                                className={`p-2 rounded-xl border text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                                  selected
                                    ? isLight
                                      ? 'bg-amber-50 border-amber-500 text-amber-900 shadow-xs'
                                      : 'bg-yellow-500/20 border-[#facc15] text-[#facc15] shadow-md shadow-yellow-500/10'
                                    : isLight
                                      ? 'bg-white border-slate-200 text-slate-600 hover:bg-slate-100'
                                      : 'bg-[#0f1114] border-white/[0.08] text-zinc-400 hover:bg-white/[0.05]'
                                }`}
                              >
                                <span>{emoji}</span>
                                <span>{label}</span>
                                {selected && <Check className="w-3 h-3 shrink-0" />}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Date of Birth — private, powers annual Buddy birthday wish */}
                  {(() => {
                    const formattedDob = formatDobDisplay(savedDob)
                    const bdayToday = Boolean(savedDob && isBirthdayToday(savedDob).isBirthday)
                    const countdown = savedDob ? getDaysUntilNextBirthday(savedDob) : null
                    return (
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 ml-0.5">
                          <span className={`text-[10.5px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Date of Birth
                          </span>
                          <span className={`text-[10px] font-semibold ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                            Private · Only you
                          </span>
                        </div>
                        <div
                          className={`rounded-2xl border overflow-hidden transition-all duration-200 ${
                            !formattedDob
                              ? isLight
                                ? 'bg-gradient-to-r from-amber-50/90 via-white to-rose-50/60 border-amber-300/80 shadow-[0_8px_22px_-16px_rgba(245,158,11,0.45)]'
                                : 'bg-gradient-to-r from-amber-500/[0.11] via-[#12141a] to-rose-500/[0.06] border-amber-400/35'
                              : isLight
                                ? 'bg-white border-slate-200'
                                : 'bg-[#0f1114] border-white/[0.08]'
                          }`}
                        >
                          <button
                            type="button"
                            aria-expanded={showDobEditor}
                            aria-label={showDobEditor && hasDobChanges ? 'Cancel birthday changes' : 'Edit date of birth'}
                            disabled={profileBusy}
                            onClick={() => {
                              triggerHaptic('light')
                              setDobDraft(null)
                              setShowDobEditor((prev) => !prev)
                            }}
                            className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50/40' : 'hover:bg-white/[0.03]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-xl ${
                                formattedDob
                                  ? isLight ? 'bg-amber-100 text-amber-700' : 'bg-amber-400/15 text-[#facc15]'
                                  : isLight ? 'bg-amber-200/70 text-amber-800' : 'bg-amber-400/20 text-[#facc15]'
                              }`}>
                                <Cake className="w-4 h-4" />
                              </span>
                              <span className="min-w-0">
                                <span className={`block text-xs sm:text-sm font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                  {formattedDob || 'Add your birthday'}
                                </span>
                                <span className={`block text-[10.5px] font-medium truncate ${
                                  bdayToday
                                    ? isLight ? 'text-amber-700' : 'text-amber-300'
                                    : isLight ? 'text-slate-500' : 'text-zinc-400'
                                }`}>
                                  {formattedDob
                                    ? (countdown !== null ? `Next wish: ${formatBirthdayCountdown(countdown)}` : 'Birthday wishes active')
                                    : 'Unlock Buddy’s special birthday wish'}
                                </span>
                              </span>
                            </span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <span
                                className={`px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider border ${
                                  showDobEditor
                                    ? isLight
                                      ? 'bg-slate-100 border-slate-300 text-slate-600'
                                      : 'bg-white/[0.06] border-white/15 text-zinc-300'
                                    : isLight
                                      ? 'bg-amber-50 border-amber-300 text-amber-800'
                                      : 'bg-yellow-500/15 border-[#facc15]/35 text-[#facc15]'
                                }`}
                              >
                                {showDobEditor ? (hasDobChanges ? 'Cancel' : 'Close') : formattedDob ? 'Edit' : 'Set'}
                              </span>
                              <ChevronDown
                                className={`w-4 h-4 transition-transform duration-200 ${
                                  showDobEditor ? 'rotate-180' : ''
                                } ${isLight ? 'text-slate-400' : 'text-zinc-400'}`}
                              />
                            </span>
                          </button>

                          <div className="jdlx-dob-expand" data-open={showDobEditor ? 'true' : 'false'}>
                            <div className="jdlx-dob-expand-inner">
                              {showDobEditor && (
                                <fieldset
                                  disabled={profileBusy}
                                  className={`min-w-0 p-3 border-t space-y-2.5 ${
                                    isLight
                                      ? 'border-slate-200/80 bg-slate-50/75'
                                      : 'border-white/[0.06] bg-white/[0.02]'
                                  }`}
                                >
                                  <DateOfBirthFields
                                    idPrefix="profile-dob"
                                    value={editDob}
                                    isLight={isLight}
                                    compact
                                    initialParts={dobDraft?.parts}
                                    onChange={(iso, parts) => setDobDraft({ iso, parts, permission: false })}
                                  />
                                  {hasDobChanges && !editDob && (
                                    <p className="text-[11px] font-semibold">Complete your birthday or cancel the edit to save other changes.</p>
                                  )}
                                  {dobCheck && !dobCheck.valid && (
                                    <p className="text-[11px] font-semibold text-rose-500" role="alert">
                                      {dobCheck.error}
                                    </p>
                                  )}
                                  {dobCheck?.valid && (
                                    <p className={`text-[11px] font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                                      Age {dobCheck.age}
                                      {dobCheck.requiresParentPermission ? ' · Parent permission applies (13–17)' : ''}
                                      {' · '}Kept private on your profile.
                                    </p>
                                  )}
                                  {needsPermission && (
                                    <label className="flex cursor-pointer items-start gap-2 text-xs leading-snug">
                                      <input
                                        type="checkbox"
                                        checked={dobDraft.permission}
                                        onChange={(e) => setDobDraft({ ...dobDraft, permission: e.target.checked })}
                                        className="h-4 w-4 shrink-0 accent-amber-500"
                                      />
                                      I confirm I have my parent or guardian’s permission and supervision to use JDLX Chat.
                                    </label>
                                  )}
                                  <div className="flex items-center justify-end gap-2 pt-0.5">
                                    <button
                                      type="button"
                                      disabled={!hasDobChanges || blockedDob}
                                      onClick={(event) => {
                                        triggerHaptic('medium')
                                        saveProfile(event, true)
                                      }}
                                      className={`inline-flex cursor-pointer items-center gap-1.5 rounded-xl bg-amber-400 px-3.5 py-2 text-[11.5px] font-bold text-[#171204] shadow-sm transition-all active:scale-95 disabled:cursor-not-allowed disabled:opacity-45 hover:bg-amber-300`}
                                    >
                                      {isSavingDob ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                      ) : (
                                        <Check className="h-3.5 w-3.5 stroke-[2.6]" />
                                      )}
                                      <span>{savedDob ? 'Update Birthday' : 'Save Birthday'}</span>
                                    </button>
                                  </div>
                                </fieldset>
                              )}
                            </div>
                          </div>

                          {bdayToday && (
                            <div className={`px-3.5 py-2 border-t flex items-center justify-between gap-2 ${
                              isLight ? 'border-amber-200/80 bg-amber-50/75' : 'border-amber-400/20 bg-amber-400/[0.08]'
                            }`}>
                              <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${isLight ? 'text-amber-900' : 'text-amber-200'}`}>
                                <Sparkles className="w-3.5 h-3.5" />
                                <span>It&apos;s your birthday today!</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  window.dispatchEvent(new CustomEvent('jdlx:replay-birthday-wish'))
                                }}
                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-lg bg-amber-400 px-2.5 py-1 text-[10.5px] font-bold text-[#171204] hover:bg-amber-300 transition-colors active:scale-95"
                              >
                                <Cake className="w-3 h-3" />
                                <span>Open Wish</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    )
                  })()}
                </div>
              </div>

              {/* Linked Account Badges */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-500" />}
                  title="Account Info"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <div className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-bold">
                      <Phone className="w-3.5 h-3.5 text-amber-500" />
                      <span>Registered Mobile</span>
                    </span>
                    <span className="font-mono font-bold">
                      {chatUser?.phone ? `+91 ${chatUser.phone}` : 'Not linked'}
                    </span>
                  </div>
                  {chatUser?.email && (
                    <div className="px-3.5 py-2.5 flex items-center justify-between text-xs gap-3">
                      <span className="flex items-center gap-2 font-bold shrink-0">
                        <Mail className="w-3.5 h-3.5 text-amber-500" />
                        <span>Google / Email</span>
                      </span>
                      <span className="truncate font-mono text-[11px]">
                        {chatUser.email}
                      </span>
                    </div>
                  )}
                  <div className="px-3.5 py-2.5 flex items-center justify-between text-xs">
                    <span className="flex items-center gap-2 font-bold">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                      <span>Security Level</span>
                    </span>
                    <span className="text-emerald-500 font-black">Verified Member</span>
                  </div>
                </SettingsGroup>
              </div>

              <ProfileMusic mine owner={chatUser?.id} light={isLight} mood={myMood} />
              {/* Save Profile CTA */}
              <button
                type="submit"
                disabled={profileBusy || blockedDob}
                className="disabled:opacity-50 disabled:cursor-not-allowed w-full py-3 rounded-2xl bg-gradient-to-r from-[#facc15] via-[#eab308] to-[#ca8a04] text-[#09090b] font-black text-xs hover:brightness-105 active:scale-[0.98] transition-all cursor-pointer shadow-lg shadow-yellow-500/20 flex items-center justify-center gap-2"
              >
                {isSavingProfile ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Saving Changes...</span>
                  </>
                ) : (
                  <>
                    <Check className="w-4 h-4 stroke-[3]" />
                    <span>Save Profile Changes</span>
                  </>
                )}
              </button>
              </form>

              {/* Blocked Users (collapsible search & unblock section outside profile <form>) */}
              <div className="space-y-2.5 pt-1">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1.5">
                    <Ban className={`w-3.5 h-3.5 ${isLight ? 'text-rose-600' : 'text-rose-400'}`} />
                    <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                      Blocked Users
                    </h4>
                  </div>
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                      blockedUsers.length > 0
                        ? isLight
                          ? 'bg-rose-50 text-rose-700 border-rose-200'
                          : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        : isLight
                          ? 'bg-slate-100 text-slate-600 border-slate-200'
                          : 'bg-zinc-900 text-zinc-400 border-zinc-800'
                    }`}
                  >
                    {blockedUsersError ? 'Unavailable' : blockedUsersLoading && !blockedUsers.length ? 'Loading…' : `${blockedUsers.length} blocked`}
                  </span>
                </div>

                <div
                  className={`rounded-2xl border p-3.5 space-y-3 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18191e] border-white/[0.08]'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      const next = !showBlockedUsers
                      setShowBlockedUsers(next)
                      if (next) {
                        onRefreshBlockedUsers?.()
                      }
                    }}
                    aria-expanded={showBlockedUsers}
                    aria-label="Manage blocked users"
                    className="w-full flex items-center justify-between gap-3 text-left cursor-pointer group"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`flex w-8 h-8 rounded-xl items-center justify-center shrink-0 border ${
                          isLight
                            ? 'bg-rose-50 text-rose-600 border-rose-200'
                            : 'bg-rose-500/15 text-rose-400 border-rose-500/30'
                        }`}
                      >
                        <Ban className="w-3.5 h-3.5" />
                      </span>
                      <span className="min-w-0">
                        <span className={`block text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Blocked contacts
                        </span>
                        <span className={`block text-[10.5px] font-medium mt-0.5 truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {blockedUsersError ? 'Could not refresh contacts' : blockedUsersLoading && blockedUsers.length === 0
                            ? 'Loading blocked contacts…'
                            : blockedUsers.length === 0
                              ? 'No blocked users right now'
                              : `Find & unblock (${blockedUsers.length})`}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2.5 py-1 rounded-full text-[10px] font-bold border transition-colors ${
                          showBlockedUsers
                            ? 'bg-[#facc15]/15 text-amber-700 dark:text-[#facc15] border-amber-500/35'
                            : isLight
                              ? 'bg-white text-slate-700 border-slate-200 group-hover:bg-slate-100'
                              : 'bg-zinc-900 text-zinc-200 border-zinc-700 group-hover:bg-zinc-800'
                        }`}
                      >
                        {showBlockedUsers ? 'Hide' : 'Manage'}
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          showBlockedUsers ? 'rotate-180' : ''
                        } ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}
                      />
                    </span>
                  </button>

                  {showBlockedUsers && (
                    <div className="pt-2.5 border-t border-black/10 dark:border-white/[0.08] space-y-2.5">
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <Search
                            className={`w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none ${
                              isLight ? 'text-slate-400' : 'text-zinc-500'
                            }`}
                          />
                          <input
                            type="search"
                            value={blockedSearch}
                            onChange={(e) => setBlockedSearch(e.target.value)}
                            placeholder="Search by name or @username…"
                            aria-label="Search blocked users"
                            className={`w-full pl-8 pr-8 py-2 rounded-xl border text-base sm:text-xs font-medium focus:outline-none transition-colors ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-900 placeholder-slate-400 focus:border-amber-500'
                                : 'bg-[#121318] border-zinc-800 text-white placeholder-zinc-500 focus:border-[#facc15]/60'
                            }`}
                          />
                          {blockedSearch.trim() && (
                            <button
                              type="button"
                              onClick={() => setBlockedSearch('')}
                              aria-label="Clear blocked user search"
                              className={`absolute right-2 top-1/2 -translate-y-1/2 p-1 rounded-lg cursor-pointer ${
                                isLight ? 'text-slate-400 hover:text-slate-700' : 'text-zinc-500 hover:text-white'
                              }`}
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            onRefreshBlockedUsers?.()
                          }}
                          disabled={blockedUsersLoading}
                          title="Refresh blocked users"
                          aria-label="Refresh blocked users"
                          className={`p-2 rounded-xl border transition-colors shrink-0 cursor-pointer disabled:opacity-60 ${
                            isLight
                              ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-600'
                              : 'bg-[#121318] hover:bg-zinc-800 border-zinc-800 text-zinc-300'
                          }`}
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${blockedUsersLoading ? 'animate-spin' : ''}`} />
                        </button>
                      </div>

                      <div className="max-h-60 overflow-y-auto custom-scrollbar space-y-2 pr-0.5">
                        {blockedUsersError && (
                          <p role="alert" className="text-xs text-rose-500">Could not load blocked users. Tap refresh to try again.</p>
                        )}
                        {blockedUsersLoading && blockedUsers.length === 0 ? (
                          <div className={`py-6 flex items-center justify-center gap-2 text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            <Loader2 className="w-4 h-4 animate-spin text-[#facc15]" />
                            <span>Loading blocked users…</span>
                          </div>
                        ) : blockedUsersError && !blockedUsers.length ? null : blockedUsers.length === 0 ? (
                          <div
                            className={`p-3 rounded-xl border text-center text-[11px] leading-relaxed ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-500'
                                : 'bg-[#121318] border-zinc-800/90 text-zinc-400'
                            }`}
                          >
                            You haven&apos;t blocked anyone. Blocked users can&apos;t send you messages or calls.
                          </div>
                        ) : filteredBlockedUsers.length === 0 ? (
                          <div
                            className={`p-3 rounded-xl border text-center text-[11px] leading-relaxed ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-500'
                                : 'bg-[#121318] border-zinc-800/90 text-zinc-400'
                            }`}
                          >
                            No blocked user matches &ldquo;{blockedSearch.trim()}&rdquo;.
                          </div>
                        ) : (
                          filteredBlockedUsers.map((blocked) => {
                            const blockedId = blocked?.id
                            const displayName = blocked?.name || (blocked?.username ? `@${blocked.username}` : 'Blocked user')
                            const handleLabel = blocked?.username ? `@${blocked.username}` : 'Blocked contact'
                            const isBusy =
                              unblockingUserId !== null &&
                              unblockingUserId !== undefined &&
                              String(unblockingUserId) === String(blockedId)
                            return (
                              <div
                                key={blockedId}
                                className={`flex items-center justify-between gap-2.5 p-2.5 rounded-xl border ${
                                  isLight ? 'bg-white border-slate-200' : 'bg-[#121318] border-zinc-800/90'
                                }`}
                              >
                                <div className="flex items-center gap-2.5 min-w-0">
                                  <div
                                    className={`w-9 h-9 rounded-full overflow-hidden flex items-center justify-center font-bold text-xs shrink-0 border ${
                                      isLight
                                        ? 'bg-amber-100 text-amber-800 border-amber-200'
                                        : 'bg-zinc-800 text-zinc-200 border-zinc-700'
                                    }`}
                                  >
                                    <AvatarImage
                                      src={blocked?.profile_image}
                                      alt={displayName}
                                      className="w-full h-full object-cover jdlx-protected-image"
                                      fallback={<span>{displayName?.[0]?.toUpperCase() || 'U'}</span>}
                                      {...protectedMediaProps}
                                    />
                                  </div>
                                  <div className="min-w-0">
                                    <p className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                      {displayName}
                                    </p>
                                    <p className={`text-[10.5px] font-medium truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                      {handleLabel}
                                    </p>
                                  </div>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => {
                                    triggerHaptic('light')
                                    onUnblockUser?.(blocked)
                                  }}
                                  disabled={isBusy}
                                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all shrink-0 inline-flex items-center gap-1 cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed ${
                                    isLight
                                      ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                                      : 'bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border-emerald-500/30'
                                  }`}
                                >
                                  {isBusy ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                                  <span>{isBusy ? 'Unblocking…' : 'Unblock'}</span>
                                </button>
                              </div>
                            )
                          })
                        )}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Quick Jump to Settings */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setProfileTab('settings')
                }}
                className={`w-full p-3.5 rounded-2xl border flex items-center justify-between transition-all cursor-pointer group active:scale-[0.99] ${
                  isLight
                    ? 'bg-gradient-to-r from-amber-50 to-amber-100/60 hover:from-amber-100 hover:to-amber-200/70 border-amber-200 text-slate-900 shadow-xs'
                    : 'bg-gradient-to-r from-[#16171c] to-[#1e1f26] hover:from-[#1e1f26] hover:to-[#25262f] border-[#facc15]/25 hover:border-[#facc15]/50 text-white'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span
                    className={`flex w-9 h-9 rounded-xl items-center justify-center shrink-0 transition-transform group-hover:rotate-45 duration-300 ${
                      isLight ? 'bg-amber-500 text-white' : 'bg-gradient-to-tr from-[#facc15] to-[#eab308] text-black'
                    }`}
                  >
                    <Settings className="w-4 h-4" />
                  </span>
                  <span className="text-left min-w-0">
                    <span className="text-xs font-black flex items-center gap-1.5">
                      <span>App Settings</span>
                      <span className="px-1.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-yellow-500/20 text-amber-600 dark:text-[#facc15] border border-yellow-500/30">
                        All Controls
                      </span>
                    </span>
                    <span className={`block text-[10.5px] font-medium mt-0.5 truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      Themes, chats, notifications, JDLX features &amp; advanced
                    </span>
                  </span>
                </span>
                <ChevronRight className="w-4 h-4 text-amber-600 dark:text-[#facc15] shrink-0 transition-transform group-hover:translate-x-0.5" />
              </button>
            </div>
          )}

          {/* ── TAB 2: SETTINGS (Everyday Essentials + JDLX Features + Collapsible Advanced Settings) ── */}
          {profileTab === 'settings' && (
            <div className="space-y-5">
              {/* 1. Appearance Theme */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="flex items-center gap-1.5">
                    <Palette className={`w-3.5 h-3.5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                    <h4 className={`text-[11px] font-black uppercase tracking-[0.12em] ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                      Appearance
                    </h4>
                  </div>
                  {isIOS && (
                    <button
                      type="button"
                      onClick={onOpenIosThemeAlert}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/15 text-[#facc15] border border-amber-500/30 cursor-pointer"
                    >
                      <Lock className="w-2.5 h-2.5" />
                      <span>iOS Dark Locked</span>
                    </button>
                  )}
                </div>

                {isIOS && (
                  <div className="p-3 rounded-2xl border border-amber-500/25 bg-amber-500/10 text-[11px] leading-relaxed text-amber-200 flex items-start justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="font-bold text-[#facc15]">Dark theme locked on this iOS device</p>
                      <p className="text-[10px] text-zinc-300 mt-0.5">
                        Light &amp; System themes are not available on iOS web/PWA so the top notch stays seamless. Download our Android APK app for all themes.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenIosThemeAlert}
                      className="px-2.5 py-1 rounded-xl bg-[#facc15] text-black text-[10px] font-black shrink-0 cursor-pointer"
                    >
                      Info
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-3 gap-2">
                  {[
                    {
                      id: 'system',
                      label: 'System',
                      sub: isIOS ? 'Unavailable' : resolvedChatTheme === 'dark' ? 'Dark now' : 'Light now',
                      Icon: Monitor,
                    },
                    {
                      id: 'light',
                      label: 'Light',
                      sub: isIOS ? 'Unavailable' : 'Bright Gold',
                      Icon: Sun,
                    },
                    {
                      id: 'dark',
                      label: 'Dark',
                      sub: 'Obsidian',
                      Icon: Moon,
                    },
                  ].map(({ id, label, sub, Icon }) => {
                    const lockedForIos = isIOS && id !== 'dark'
                    const selected = isIOS ? id === 'dark' : chatTheme === id
                    return (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => {
                          triggerHaptic('light')
                          if (lockedForIos) {
                            onOpenIosThemeAlert()
                            return
                          }
                          setChatTheme(id)
                        }}
                        className={`p-3 rounded-2xl border flex flex-col items-center text-center gap-1.5 transition-all cursor-pointer relative ${
                          lockedForIos
                            ? 'border-white/[0.06] bg-[#141418] opacity-60 hover:opacity-90'
                            : selected
                              ? isLight
                                ? 'border-amber-500 bg-amber-50/80 shadow-xs'
                                : 'border-[#facc15] bg-[#191a20] shadow-md shadow-yellow-500/10'
                              : isLight
                                ? 'border-slate-200 bg-slate-50/80 hover:bg-slate-100'
                                : 'border-white/[0.07] bg-[#16171c] hover:border-white/20'
                        }`}
                      >
                        <span
                          className={`w-8 h-8 rounded-xl flex items-center justify-center ${
                            selected
                              ? isLight
                                ? 'bg-amber-100 text-amber-700'
                                : 'bg-yellow-500/15 text-[#facc15]'
                              : isLight
                                ? 'bg-white text-slate-500'
                                : 'bg-[#23242c] text-zinc-400'
                          }`}
                        >
                          <Icon className="w-4 h-4" />
                        </span>
                        <span className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {label}
                        </span>
                        <span className={`text-[10px] font-medium leading-none ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {sub}
                        </span>
                        {lockedForIos ? (
                          <Lock className="w-3 h-3 text-zinc-400 absolute top-2 right-2" />
                        ) : selected ? (
                          <CheckCircle2 className={`w-3.5 h-3.5 absolute top-2 right-2 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                        ) : null}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* 2. Chats & Sound */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<Sliders className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                  title="Chats & Sound"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Press Enter to Send
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {enterToSend
                          ? 'Enter sends • Shift+Enter adds a new line'
                          : 'Enter adds a new line • Tap Send button'}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={enterToSend}
                      onChange={onToggleEnterToSend}
                      label="Press Enter to send"
                      isLight={isLight}
                    />
                  </div>

                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {chatSounds ? <Volume2 className="w-3.5 h-3.5 text-amber-500" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                        <span>Sound Effects</span>
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        Message chimes, call ringtones &amp; connect tones
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={chatSounds}
                      onChange={onToggleChatSounds}
                      label="Chat sound effects"
                      isLight={isLight}
                    />
                  </div>

                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Palette className="w-3.5 h-3.5 text-amber-500" />
                        <span>Chat Wallpapers</span>
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {activeConversation
                          ? `Current chat: ${activeWallpaperPreset?.label || 'Default'}`
                          : 'Choose a photo or theme for an open chat'}
                      </div>
                    </div>
                    <button type="button" onClick={onOpenWallpapers} className={primaryBtnClass}>
                      {activeConversation ? 'Change' : 'Open'}
                    </button>
                  </div>

                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Wallpaper Doodle Pattern
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        Subtle textured doodle behind chat bubbles
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={showDoodle}
                      onChange={onToggleDoodle}
                      label="Chat wallpaper doodle"
                      isLight={isLight}
                    />
                  </div>
                </SettingsGroup>
              </div>

              {/* 3. Notifications */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<Bell className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                  title="Notifications"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <div className="p-3.5 flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-40">
                      <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Bell className="w-3.5 h-3.5 text-amber-500" />
                        <span>Push Notifications</span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider border ${
                            pushUiState.status === 'active'
                              ? isLight
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : pushUiState.status === 'denied'
                                ? isLight
                                  ? 'bg-rose-50 border-rose-200 text-rose-700'
                                  : 'bg-rose-500/15 border-rose-500/30 text-rose-300'
                                : isLight
                                  ? 'bg-amber-50 border-amber-200 text-amber-800'
                                  : 'bg-amber-500/15 border-amber-500/30 text-amber-300'
                          }`}
                        >
                          {pushUiState.shortLabel}
                        </span>
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {pushUiState.headline}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {pushUiState.canQuickEnable && pushUiState.status !== 'paused' && (
                        <button type="button" onClick={onEnablePush} className={primaryBtnClass}>
                          {pushUiState.needsNativeSettings ? 'Allow' : 'Enable'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          onOpenNotificationSettings()
                        }}
                        className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer active:scale-95 transition-all border ${
                          pushUiState.canQuickEnable && pushUiState.status !== 'paused'
                            ? isLight
                              ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                              : 'bg-[#27272a] border-white/10 text-zinc-200 hover:bg-white/10'
                            : 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black border-transparent shadow-sm'
                        }`}
                      >
                        Manage
                      </button>
                    </div>
                  </div>

                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Message Preview &amp; Quick Reply
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {showNotificationPreview
                          ? 'Show message text in alerts with direct reply'
                          : 'Hide text and show "Sent you a chat"'}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={showNotificationPreview}
                      onChange={(next) => {
                        triggerHaptic('light')
                        onToggleNotificationPreview(next)
                      }}
                      label="Message preview and quick reply in notifications"
                      isLight={isLight}
                    />
                  </div>
                </SettingsGroup>
              </div>

              {/* 3b. Storage & Data */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<HardDrive className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                  title="Storage & Data"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      onOpenManageStorage?.()
                    }}
                    className={`w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${rowHoverClass}`}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <span
                        className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                          isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/15 text-[#facc15]'
                        }`}
                      >
                        <HardDrive className="w-4 h-4" />
                      </span>
                      <span className="min-w-0">
                        <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Manage Storage
                        </span>
                        <span className={`block text-[10.5px] font-medium mt-0.5 truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {storageSummary || 'Inspect media, chat archive & app cache'}
                        </span>
                      </span>
                    </span>
                    <span className="flex items-center gap-1.5 shrink-0">
                      <span className={primaryBtnClass}>Manage</span>
                      <ChevronRight className={`w-4 h-4 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                    </span>
                  </button>
                </SettingsGroup>
              </div>

              {/* 4. JDLX Features */}
              {hasAnyJdlxFeature && (
                <div className="space-y-2">
                  <SectionHeading
                    icon={<Sparkles className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                    title="JDLX Features"
                    isLight={isLight}
                  />
                  <SettingsGroup isLight={isLight}>
                    {featureFlags?.mood_connect !== false && (
                      <div className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <HeartHandshake className="w-3.5 h-3.5 text-amber-500" />
                            <span>Mood Connect</span>
                          </div>
                          <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {myMood ? <>Active <MoodEmoji mood={myMood} /> {myMood.label}</> : 'Share your current mood with friends'}
                          </div>
                        </div>
                        <button type="button" onClick={onOpenMoodConnect} className={primaryBtnClass}>
                          {myMood ? 'Edit' : 'Set Mood'}
                        </button>
                      </div>
                    )}

                    {featureFlags?.reconnect_mvp !== false && (
                      <div className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                            <span>JDLX Reconnect</span>
                          </div>
                          <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {reconnectSettings?.enabled !== false
                              ? 'Gentle catch-up nudges for inactive friend chats'
                              : 'Gentle catch-up reminders are currently paused'}
                          </div>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 select-none ${
                            reconnectSettings?.enabled !== false
                              ? isLight
                                ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
                                : 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300'
                              : isLight
                                ? 'bg-slate-100 text-slate-600 border-slate-200'
                                : 'bg-white/[0.05] text-zinc-400 border-white/[0.10]'
                          }`}
                        >
                          <CheckCircle2 className="w-3 h-3" />
                          <span>{reconnectSettings?.enabled !== false ? 'Active' : 'Paused'}</span>
                        </span>
                      </div>
                    )}

                    {featureFlags?.our_memories !== false && (
                      <div className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Bookmark className="w-3.5 h-3.5 text-rose-500" />
                            <span>Our Memories</span>
                          </div>
                          <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            {Number(memoriesStats?.total_count || 0) > 0
                              ? `${memoriesStats.total_count} private E2EE saved memory item(s)`
                              : 'Save special chat moments in a private E2EE timeline'}
                          </div>
                        </div>
                        <button type="button" onClick={onOpenMemories} className={primaryBtnClass}>
                          Open
                        </button>
                      </div>
                    )}

                    {featureFlags?.secret_capsule !== false && activeRoomId && (
                      <div className="p-3.5 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            <Hourglass className="w-3.5 h-3.5 text-amber-500" />
                            <span>Secret Capsules</span>
                          </div>
                          <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Schedule an E2EE surprise for {activeChatDisplayName || 'this chat'}
                          </div>
                        </div>
                        <button type="button" onClick={onOpenCapsule} className={primaryBtnClass}>
                          Schedule
                        </button>
                      </div>
                    )}
                  </SettingsGroup>
                </div>
              )}

              {/* 5. App Installation (Web/PWA only) */}
              {!isPwaInstalled && !isNative && (
                <div className="space-y-2">
                  <SectionHeading
                    icon={<Download className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                    title="App Installation"
                    isLight={isLight}
                  />
                  <SettingsGroup isLight={isLight}>
                    <div className="p-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <Download className="w-3.5 h-3.5 text-amber-500" />
                          <span>Install JDLX App</span>
                        </div>
                        <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Add JDLX Chat to your phone or desktop home screen
                        </div>
                      </div>
                      <button type="button" onClick={onTriggerPwaInstall} className={primaryBtnClass}>
                        Install
                      </button>
                    </div>
                  </SettingsGroup>
                </div>
              )}

              {/* 6. Collapsible Advanced Settings */}
              <CollapsibleAdvancedCard
                isOpen={showAdvancedSettings}
                onToggle={() => setShowAdvancedSettings((prev) => !prev)}
                title="Advanced Settings"
                summary={
                  isNative
                    ? 'Call screen mode, download folder & Android permissions'
                    : 'Call screen mode & downloaded media folder'
                }
                isLight={isLight}
              >
                {/* Full-Screen Incoming Call UI */}
                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Maximize2 className="w-3.5 h-3.5 text-emerald-500" />
                        <span>Full-Screen Incoming Call UI</span>
                      </div>
                      <div className={`text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {getFullScreenCallUiPlatformHint({
                          enabled: fullScreenCallUi,
                          isNative,
                          isIOS,
                        })}
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={fullScreenCallUi}
                      onChange={onToggleFullScreenCallUi}
                      label="Full-screen incoming call UI"
                      isLight={isLight}
                    />
                  </div>
                  {nativeFullScreenAction && (
                    <button
                      type="button"
                      onClick={onOpenFullScreenSettings}
                      className={`w-full px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                        isLight
                          ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                          : 'bg-[#23242c] border-yellow-500/30 text-[#facc15] hover:bg-yellow-500/10'
                      }`}
                    >
                      <span className="text-left">{nativeFullScreenAction.buttonLabel}</span>
                      <span className="text-[9px] font-black uppercase shrink-0">{nativeFullScreenAction.cta}</span>
                    </button>
                  )}
                </div>

                {/* Downloaded Media Destination */}
                <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0 flex-1 basis-40">
                    <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      <Download className="w-3.5 h-3.5 text-amber-500" />
                      <span>Downloaded Media</span>
                    </div>
                    <p className={`text-[10.5px] font-medium mt-0.5 leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      {isNative ? 'Save photos and videos to Gallery or keep them inside JDLX Chat.' : 'Your browser controls web downloads. Gallery and private storage apply in the Android app.'}
                    </p>
                  </div>
                  <select
                    aria-label="Downloaded media destination"
                    value={downloadDestination}
                    onChange={(e) => onChangeDownloadDestination(e.target.value)}
                    className={`shrink-0 rounded-xl border px-3 py-2 text-xs font-bold focus:outline-none cursor-pointer ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-700 focus:border-amber-500'
                        : 'bg-[#0f1114] border-white/10 text-zinc-200 focus:border-amber-500'
                    }`}
                  >
                    <option value="gallery">Gallery</option>
                    <option value="app">JDLX Chat only</option>
                  </select>
                </div>

                {/* Native App Permissions */}
                {isNative && (
                  <div className="p-3.5 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                        <span>App Permissions</span>
                      </div>
                      <button
                        type="button"
                        onClick={onOpenNativeAppSettings}
                        className={`text-[10.5px] font-bold hover:underline cursor-pointer ${
                          isLight ? 'text-amber-700' : 'text-[#facc15]'
                        }`}
                      >
                        Android Settings
                      </button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      {[
                        { alias: 'contacts', label: 'Contacts' },
                        { alias: 'microphone', label: 'Microphone' },
                        { alias: 'camera', label: 'Camera' },
                        { alias: 'notifications', label: 'Alerts' },
                      ].map((item) => {
                        const granted = appPermissions?.[item.alias] === 'granted'
                        const busy = requestingPermAlias === item.alias
                        return (
                          <button
                            key={item.alias}
                            type="button"
                            disabled={granted || Boolean(requestingPermAlias)}
                            onClick={() => onRequestPermission(item.alias)}
                            className={`px-2.5 py-1.5 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-1.5 transition-all ${
                              granted
                                ? isLight
                                  ? 'bg-emerald-50 border-emerald-200 text-emerald-800 cursor-default'
                                  : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300 cursor-default'
                                : isLight
                                  ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50 cursor-pointer'
                                  : 'bg-[#23242c] border-yellow-500/30 text-[#facc15] hover:bg-yellow-500/10 cursor-pointer'
                            }`}
                          >
                            <span className="truncate">{item.label}</span>
                            <span className="text-[9px] font-black uppercase shrink-0">
                              {busy ? '…' : granted ? 'OK' : 'Allow'}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                    {permissionsFullScreenAction && (
                      <button
                        type="button"
                        onClick={onOpenFullScreenSettings}
                        className={`w-full px-3 py-2 rounded-xl border text-[11px] font-bold flex items-center justify-between gap-2 transition-all cursor-pointer ${
                          isLight
                            ? 'bg-white border-amber-300 text-amber-800 hover:bg-amber-50'
                            : 'bg-[#23242c] border-yellow-500/30 text-[#facc15] hover:bg-yellow-500/10'
                        }`}
                      >
                        <span className="text-left">
                          {permissionsFullScreenAction.isRevoked
                            ? 'Full-Screen Call Alerts (Settings)'
                            : 'Full-Screen Call Alerts (Lock Screen)'}
                        </span>
                        <span className="text-[9px] font-black uppercase shrink-0">
                          {permissionsFullScreenAction.cta}
                        </span>
                      </button>
                    )}
                  </div>
                )}
              </CollapsibleAdvancedCard>

              {buddyPrefs && (
                <BuddySettingsCard
                  prefs={buddyPrefs}
                  isLight={isLight}
                  onUpdate={onUpdateBuddyPrefs}
                  onResetHints={onResetBuddyHints}
                />
              )}

              {/* 7. About & Account */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<Info className="w-3.5 h-3.5 shrink-0 text-blue-500" />}
                  title="About & Support"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <button
                    type="button"
                    onClick={onNavigateAbout}
                    className={`w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${rowHoverClass}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Info className="w-4 h-4 text-blue-500 shrink-0" />
                      <span className="min-w-0">
                        <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          About JDLX Chat
                        </span>
                        <span className={`block text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          App info, version &amp; what&apos;s new
                        </span>
                      </span>
                    </span>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                  </button>

                  {onOpenFeedback && (
                    <button
                      type="button"
                      onClick={onOpenFeedback}
                      className={`w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${rowHoverClass}`}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <MessageSquareHeart className="w-4 h-4 text-amber-500 shrink-0" />
                        <span className="min-w-0">
                          <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            Send Feedback
                          </span>
                          <span className={`block text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            Share ideas or report bugs with Buddy
                          </span>
                        </span>
                      </span>
                      <ChevronRight className={`w-4 h-4 shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onNavigateSupport}
                    className={`w-full p-3.5 flex items-center justify-between gap-3 text-left cursor-pointer transition-colors ${rowHoverClass}`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <LifeBuoy className="w-4 h-4 text-amber-500 shrink-0" />
                      <span className="min-w-0">
                        <span className={`block text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          Help &amp; Support
                        </span>
                        <span className={`block text-[10.5px] font-medium mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Report issues, feedback &amp; contact support
                        </span>
                      </span>
                    </span>
                    <ChevronRight className={`w-4 h-4 shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                  </button>
                </SettingsGroup>
              </div>

              {/* Account Exit Actions */}
              <div className="space-y-2 pt-1">
                <button
                  type="button"
                  onClick={onLogout}
                  className="w-full py-2.5 rounded-2xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-500 text-xs font-black flex items-center justify-center gap-2 cursor-pointer transition-all active:scale-[0.99]"
                >
                  <LogOut className="w-4 h-4" />
                  <span>Log Out of JDLX Chat</span>
                </button>
                <button
                  type="button"
                  onClick={onNavigateDeleteAccount}
                  className={`w-full py-2 rounded-2xl border text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-all active:scale-[0.99] ${
                    isLight
                      ? 'border-rose-200 bg-rose-50 text-rose-600 hover:bg-rose-100'
                      : 'border-rose-500/20 bg-transparent text-rose-400/90 hover:text-rose-300 hover:bg-rose-500/10'
                  }`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete Account &amp; Data</span>
                </button>
              </div>
            </div>
          )}

          {/* ── TAB 3: SECURITY (Core Privacy & Access + Collapsible Advanced Settings) ── */}
          {profileTab === 'security' && (
            <div className="space-y-5">
              {/* E2EE Status Banner */}
              <div
                className={`p-3.5 rounded-2xl border ${
                  isLight ? 'bg-amber-50/70 border-amber-200 text-slate-800' : 'bg-yellow-500/10 border-yellow-500/20 text-zinc-200'
                }`}
              >
                <div className="flex items-center gap-2 mb-1">
                  <Lock className="w-4 h-4 text-amber-500 shrink-0" />
                  <span className="font-black text-xs uppercase tracking-wider text-amber-500">
                    Chat encryption
                  </span>
                </div>
                <p className={`text-[11px] leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                  Direct chats using device keys protect text end to end and can encrypt photos and videos before upload. Groups and older chats can use a server-provided key. Voice notes and other documents may be readable on the server.
                </p>
              </div>

              {/* 1. Privacy & Device Lock */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<ShieldCheck className="w-3.5 h-3.5 shrink-0 text-emerald-500" />}
                  title="Privacy & Lock"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  {/* App Lock (PIN + Biometric) */}
                  <div className="p-3.5">
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <Lock className="w-3.5 h-3.5 text-amber-500" />
                          <span>App Lock</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider border ${
                              appLockEnabled
                                ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
                                : isLight
                                  ? 'bg-slate-200/70 text-slate-600 border-slate-300'
                                  : 'bg-zinc-700/50 text-zinc-400 border-zinc-600/30'
                            }`}
                          >
                            {appLockEnabled ? 'Active' : 'Off'}
                          </span>
                        </div>
                        <p className={`text-[10.5px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Require your PIN when opening JDLX Chat or after 30 seconds away. Device-only; chats stay untouched.
                        </p>
                      </div>
                      <ToggleSwitch
                        checked={appLockEnabled}
                        onChange={onToggleAppLock}
                        label="App Lock"
                        isLight={isLight}
                      />
                    </div>

                    {appLockEnabled && (
                      <div
                        className={`mt-3 pt-3 border-t space-y-3 ${
                          isLight ? 'border-slate-200/80' : 'border-white/[0.07]'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={onChangeAppLockPin}
                          className="text-[11px] font-black uppercase tracking-wider text-amber-500 hover:underline cursor-pointer"
                        >
                          Change PIN
                        </button>
                        {appLockBiometricAvailable && (
                          <div className="flex items-center justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className={`text-[11px] font-black flex items-center gap-1.5 ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                                <Key className="w-3 h-3 text-amber-500" />
                                <span>Fingerprint Unlock</span>
                              </div>
                              <p className={`text-[10px] font-medium mt-0.5 leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                Unlock with fingerprint or face instead of typing your PIN.
                              </p>
                            </div>
                            <ToggleSwitch
                              checked={appLockBiometricEnabled}
                              onChange={onToggleAppLockBiometric}
                              label="Fingerprint Unlock"
                              isLight={isLight}
                              compact
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Ghost Mode */}
                  {featureFlags?.ghost_mode !== false && (
                    <div className="p-3.5 flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          <Ghost className="w-3.5 h-3.5 text-indigo-400" />
                          <span>Ghost Mode</span>
                          <span
                            className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider border ${
                              hiddenGhostCount > 0
                                ? 'bg-indigo-500/20 text-indigo-400 border-indigo-500/30'
                                : isLight
                                  ? 'bg-slate-200/70 text-slate-600 border-slate-300'
                                  : 'bg-zinc-700/40 text-zinc-400 border-zinc-600/30'
                            }`}
                          >
                            {hiddenGhostCount > 0 ? `${hiddenGhostCount}/4 Hidden` : 'Visible'}
                          </span>
                        </div>
                        <p className={`text-[10.5px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Hide Online status, Last Seen, Read Receipts &amp; Typing indicators with reciprocal visibility.
                        </p>
                      </div>
                      <button type="button" onClick={onOpenGhostMode} className={primaryBtnClass}>
                        Manage
                      </button>
                    </div>
                  )}
                </SettingsGroup>
              </div>

              {/* 2. Recovery & Password */}
              <div className="space-y-2">
                <SectionHeading
                  icon={<Key className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                  title="Backup & Password"
                  isLight={isLight}
                />
                <SettingsGroup isLight={isLight}>
                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Key className="w-3.5 h-3.5 text-amber-500" />
                        <span>Recovery PIN</span>
                        {recoveryPinConfigured && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 text-emerald-500 border border-emerald-500/30">
                            <CheckCircle2 className="w-2.5 h-2.5" />
                            Configured
                          </span>
                        )}
                      </div>
                      <p className={`text-[10.5px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {recoveryPinConfigured
                          ? 'Your encryption key backup is protected. Update your PIN anytime — never leaves your device.'
                          : 'Back up your encryption key to restore chats on a new phone. Never leaves your device.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={onOpenRecoverySetup}
                      className={
                        recoveryPinConfigured
                          ? `px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer active:scale-95 transition-all shrink-0 ${
                              isLight
                                ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                                : 'bg-white/[0.06] border-white/[0.12] text-zinc-200 hover:bg-white/[0.10]'
                            }`
                          : primaryBtnClass
                      }
                    >
                      {recoveryPinConfigured ? 'Change PIN' : 'Set PIN'}
                    </button>
                  </div>

                  <div className="p-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        <Lock className="w-3.5 h-3.5 text-amber-500" />
                        <span>Password</span>
                      </div>
                      <p className={`text-[10.5px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        Change your chat password. Signs out all devices for safety.
                      </p>
                    </div>
                    <button type="button" onClick={onNavigateChangePassword} className={primaryBtnClass}>
                      Change
                    </button>
                  </div>
                </SettingsGroup>
              </div>

              {/* 3. Direct Chat Contacts */}
              <div className="space-y-2">
                <div className="flex items-center justify-between px-1">
                  <SectionHeading
                    icon={<Users className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />}
                    title={`Direct Chat Contacts (${friends.length})`}
                    isLight={isLight}
                  />
                  <button
                    type="button"
                    onClick={onOpenAddFriends}
                    className="text-[11px] font-black text-amber-600 dark:text-amber-400 hover:underline cursor-pointer"
                  >
                    + Add Friends
                  </button>
                </div>
                <div
                  className={`p-3.5 rounded-2xl border ${
                    isLight ? 'bg-slate-50/85 border-slate-200/90' : 'bg-[#16171c] border-white/[0.07]'
                  }`}
                >
                  {friends.length > 0 ? (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1 custom-scrollbar">
                      {friends.map((fr) => (
                        <div
                          key={fr.friend_id ?? fr.id}
                          className={`p-2 rounded-xl flex items-center justify-between text-xs border ${
                            isLight ? 'bg-white border-slate-200' : 'bg-[#0f1114] border-white/[0.07]'
                          }`}
                        >
                          <span className="font-bold truncate">@{fr.username || fr.name}</span>
                          <button
                            type="button"
                            onClick={() => onStartDirectChat(fr)}
                            className={`px-2.5 py-0.5 rounded-lg text-[10px] font-black cursor-pointer transition-colors ${
                              isLight
                                ? 'bg-amber-100 text-amber-800 hover:bg-amber-200'
                                : 'bg-yellow-500/20 text-[#facc15] hover:bg-yellow-500/30'
                            }`}
                          >
                            Message
                          </button>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      No friends added yet. Share your invite link or search usernames to connect!
                    </p>
                  )}
                </div>
              </div>

              {/* 4. Collapsible Advanced Settings (Security & Devices) */}
              <CollapsibleAdvancedCard
                isOpen={showAdvancedSecurity}
                onToggle={() => setShowAdvancedSecurity((prev) => !prev)}
                title="Advanced Settings"
                summary="Stealth mask, Quit mode, device key &amp; active sessions"
                activeBadge={advancedSecurityBadge}
                isLight={isLight}
              >
                {/* Stealth Anti-Screenshot Mask */}
                <div className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      <Lock className="w-3.5 h-3.5 text-amber-500" />
                      <span>Stealth Anti-Screenshot Mask</span>
                      <span className="text-[8.5px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider bg-amber-500/15 text-amber-500 border border-amber-500/30">
                        Desktop
                      </span>
                    </div>
                    <p className={`text-[10.5px] font-medium mt-0.5 leading-snug ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      Veils chat bubbles with frosted blur; only the hovered message is revealed.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={stealthMode}
                    onChange={onToggleStealthMode}
                    label="Stealth Anti-Screenshot Mask"
                    isLight={isLight}
                    compact
                  />
                </div>

                {/* Quit Mode */}
                <div className="p-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className={`text-xs font-black flex items-center gap-1.5 flex-wrap ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      <LogOut className="w-3.5 h-3.5 text-amber-500" />
                      <span>Quit Mode</span>
                      <span
                        className={`text-[9px] px-1.5 py-0.5 rounded-full font-bold uppercase tracking-wider border ${
                          quitMode
                            ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
                            : isLight
                              ? 'bg-slate-200/70 text-slate-600 border-slate-300'
                              : 'bg-zinc-700/50 text-zinc-400 border-zinc-600/30'
                        }`}
                      >
                        {quitMode ? 'Active' : 'Off'}
                      </span>
                    </div>
                    <p className={`text-[10.5px] font-medium mt-0.5 leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                      Dims the chat screen with a Quit Mode banner for instant shoulder-surf privacy. Chats stay untouched.
                    </p>
                  </div>
                  <ToggleSwitch
                    checked={quitMode}
                    onChange={(next) => {
                      triggerHaptic('light')
                      onToggleQuitMode(next)
                    }}
                    label="Quit Mode"
                    isLight={isLight}
                  />
                </div>

                {/* Device Identity Fingerprint */}
                <div className="p-3.5 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      <Key className="w-3.5 h-3.5 text-amber-500" />
                      <span>Device Identity Fingerprint</span>
                    </span>
                    <button
                      type="button"
                      disabled={!identityPublicKey && !chatUser?.public_key}
                      onClick={onCopyPublicKey}
                      className={`text-[10px] font-black flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          : 'bg-[#23242c] border-white/10 text-zinc-300 hover:text-white'
                      }`}
                    >
                      <Copy className="w-3 h-3" />
                      <span>Copy</span>
                    </button>
                  </div>
                  <div
                    className={`p-2.5 rounded-xl font-mono text-[10px] break-all leading-normal select-all ${
                      isLight ? 'bg-white text-slate-600 border border-slate-200' : 'bg-black/40 text-amber-400/90 border border-white/5'
                    }`}
                  >
                    {(identityPublicKey || chatUser?.public_key)
                      ? `${String(identityPublicKey || chatUser.public_key).slice(0, 48)}...${String(identityPublicKey || chatUser.public_key).slice(-32)}`
                      : 'Device key unavailable. Try again when connected.'}
                  </div>
                </div>

                {/* Active Devices & Sessions */}
                <div className="p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className={`text-xs font-black flex items-center gap-1.5 ${isLight ? 'text-slate-900' : 'text-white'}`}>
                      <Smartphone className="w-3.5 h-3.5 text-amber-500" />
                      <span>Active Devices &amp; Sessions</span>
                    </div>
                    <button
                      type="button"
                      onClick={onRefreshSessions}
                      disabled={sessionsLoading || Boolean(sessionActionBusy)}
                      className={`text-[10px] font-black flex items-center gap-1 px-2.5 py-1 rounded-lg border transition-all cursor-pointer ${
                        isLight
                          ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-100'
                          : 'bg-[#23242c] border-white/10 text-zinc-300 hover:text-white'
                      } ${sessionsLoading ? 'opacity-60' : ''}`}
                    >
                      <RefreshCw className={`w-3 h-3 ${sessionsLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh</span>
                    </button>
                  </div>

                  {sessionsError && (
                    <p role="alert" className="text-xs text-rose-500">
                      Could not refresh devices. {chatSessions.length > 0 && 'Showing the last known list. '}Tap Refresh to try again.
                    </p>
                  )}
                  {sessionsLoading && chatSessions.length === 0 ? (
                    <p className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>Loading devices…</p>
                  ) : sessionsError && chatSessions.length === 0 ? null : chatSessions.length === 0 ? (
                    <p className={`text-[11px] ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>No active device sessions found.</p>
                  ) : (
                    <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1 custom-scrollbar">
                      {chatSessions.map((session) => (
                        <div
                          key={session.session_id}
                          className={`p-2.5 rounded-xl flex items-center justify-between gap-2 text-xs border ${
                            isLight ? 'bg-white border-slate-200' : 'bg-[#0f1114] border-white/[0.07]'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className={`font-bold truncate flex items-center gap-1.5 ${isLight ? 'text-slate-800' : 'text-zinc-200'}`}>
                              <span className="truncate">{session.device_label || 'Unknown device'}</span>
                              {session.current && (
                                <span className="text-[8.5px] px-1.5 py-0.5 rounded-full font-black uppercase tracking-wider bg-emerald-500/15 text-emerald-500 border border-emerald-500/30 shrink-0">
                                  This device
                                </span>
                              )}
                            </div>
                            <div className={`text-[9.5px] font-medium truncate ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                              {session.ip_address ? `${session.ip_address} · ` : ''}{session.last_active_at ? `Active ${formatSessionTime(session.last_active_at)}` : 'Last active time unknown'}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => onRevokeSession(session.session_id)}
                            disabled={Boolean(sessionActionBusy) || sessionsLoading || sessionsError}
                            className={`px-2.5 py-1 rounded-lg text-[10px] font-black border transition-all cursor-pointer shrink-0 ${
                              sessionActionBusy === session.session_id
                                ? 'opacity-50'
                                : 'bg-rose-500/10 text-rose-500 border-rose-500/30 hover:bg-rose-500/20'
                            }`}
                          >
                            {sessionActionBusy === session.session_id
                              ? 'Signing out…'
                              : session.current
                                ? 'Sign out'
                                : 'Revoke'}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {chatSessions.length > 1 && (
                    <button
                      type="button"
                      onClick={onRevokeOtherSessions}
                      disabled={Boolean(sessionActionBusy) || sessionsLoading || sessionsError}
                      className="w-full py-2 rounded-xl bg-rose-500/10 text-rose-500 border border-rose-500/30 text-[10.5px] font-black uppercase tracking-wider hover:bg-rose-500/20 transition-all cursor-pointer disabled:opacity-50"
                    >
                      {sessionActionBusy === 'others' ? 'Signing out other devices…' : 'Sign out all other devices'}
                    </button>
                  )}
                  {onLogoutEverywhere && (
                    <button type="button" onClick={onLogoutEverywhere} disabled={Boolean(sessionActionBusy) || sessionsLoading || sessionsError}
                      className="w-full py-2 rounded-xl text-xs font-semibold text-rose-500 disabled:opacity-50">
                      Log out of all devices
                    </button>
                  )}
                </div>
              </CollapsibleAdvancedCard>
            </div>
          )}
        </div>

        {/* Bottom Action Bar */}
        <div
          data-buddy-surface="profile_footer"
          className={`px-4 py-3 border-t shrink-0 flex items-center justify-between gap-3 ${
            isLight ? 'border-slate-200 bg-slate-50/80' : 'border-white/[0.07] bg-[#141519]'
          }`}
        >
          <span className={`text-[10px] font-medium flex items-center gap-1.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            <span>{hasProfileChanges ? 'Unsaved profile changes' : 'Protected by JDLX Security Engine'}</span>
          </span>
          {hasProfileChanges && (
            <button
              type="button"
              disabled={profileBusy}
              onClick={onClose}
              className="shrink-0 px-1 py-2 text-xs font-bold disabled:opacity-50"
            >
              Cancel
            </button>
          )}
          {hasProfileChanges && profileTab === 'profile' ? (
            <button
              key="save-profile"
              type="submit"
              form="my-profile-details"
              disabled={profileBusy || blockedDob}
              className="shrink-0 rounded-xl bg-amber-400 px-5 py-2 text-xs font-black text-black disabled:opacity-50"
            >
              {profileBusy ? 'Saving…' : 'Save'}
            </button>
          ) : (
            <button
              key="close-or-review"
              type="button"
              disabled={profileBusy}
              onClick={hasProfileChanges ? () => setProfileTab('profile') : onClose}
              className="px-5 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black font-black text-xs hover:brightness-105 active:scale-95 transition-all cursor-pointer shadow-sm shrink-0"
            >
              {hasProfileChanges ? 'Review' : 'Done'}
            </button>
          )}
        </div>
      </div>
    </div>
  )
})

function triggerAvatarPicker(ref) {
  pauseBlurShield(8000)
  ref?.current?.click()
}

export default ProfileSettingsModal
