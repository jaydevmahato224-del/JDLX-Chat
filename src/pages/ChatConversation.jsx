import { ChartNoAxesColumn } from 'lucide-react'
import { GroupBar, GroupTools, MemberOptions, GroupPersonSearch } from '../components/GroupTools'
import { DirectPollBar, DirectPollSection } from '../components/DirectPoll'
import PollSheet from '../components/PollSheet'
import PageLoader, { CircularSpinner } from '../components/CircularLoader'
import { ViewOnceIcon, ViewOnceViewer, VideoSendPreviewSheet } from '../components/ViewOnce'
import { useGroupRoom } from '../hooks/useGroupRoom'
import { useRoomNotices } from '../hooks/useRoomNotices'
import { groupMention, insertMention, searchGroupPeople } from '../utils/groupTools'
import { withRoomNotices } from '../utils/roomNotices'
import { lazy, Suspense, useState, useEffect, useEffectEvent, useLayoutEffect, useRef, useCallback, useMemo, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate, Link } from 'react-router-dom'
import { useShallow } from 'zustand/react/shallow'
import { 
  ArrowLeft, 
  Send, 
  Paperclip, 
  CheckCheck, 
  Check, 
  ShieldCheck, 
  ShieldAlert,
  Bell, 
  X, 
  AlertCircle, 
  RefreshCw,
  MoreVertical, 
  RotateCcw, 
  LogOut, 
  Sparkles,
  Search,
  User,
  AtSign,
  Sun,
  Moon,
  Monitor,
  Palette,
  Phone,
  Lock,
  LockOpen,
  UserPlus,
  Users,
  Share2,
  Copy,
  Clock,
  MessageCircle,  MessageSquare, 
  ArrowRight,
  Ban,
  Flag,
  Mic,
  Camera,
  Video,
  Square,
  Play,
  Pause,
  Download,
  ExternalLink,
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  Trash2,
  Music,
  Headphones,
  Image as ImageIcon,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Reply,
  Forward,
  CameraOff,
  Zap,
  Loader2,
  Smile,
  FileText,
  RotateCw,
  Pin,
  Edit3,
  Key,
  Volume2,
  VolumeX,
  Settings,
  Sliders,
  Database,
  Upload,
  Plus,
  QrCode,
  Timer,
  Tag,
  StickyNote,
  BellOff,
  Eye,
  EyeOff,
  Calendar,
  Star,
  AlertTriangle,
  History,
  Hourglass,
  MapPin,
  Bookmark,
  Ghost,
  MessageSquarePlus,
  SmilePlus,
  PenLine,
  CircleOff,
  WifiOff,
  Info,
  Megaphone
} from 'lucide-react'
import QRCode from 'qrcode'
import { useChatStore } from '../store/useChatStore'
import { getPendingUpload, nextLocalMessageId, pendingMediaForRoom } from '../store/pendingMedia'
import { pickLocalSendStatus, resolveChatRowPreview } from '../utils/chatListPreview'
import { apiFetch, getMemoryChatToken, refreshChatAccessToken } from '../utils/apiFetch'
import {
  compressImageForChat,
  compressAvatarImage,
  getImageCompressionOptions,
  computeScaledImageDimensions,
  formatMediaByteSize,
  readImageDimensionsFromFile,
} from '../utils/imageCompression'
import { useHistoryMedia } from '../hooks/useHistoryMedia'
import { readHistoryFile } from '../utils/chatHistory'
import { mediaForSharing } from '../utils/historyUpload'
import {
  ENCRYPTED_MEDIA_KINDS,
  buildEncryptedMediaEnvelope,
  encryptMediaFile,
  getCachedEncryptedMediaUrl,
  getOrDecryptMediaBlob,
  isEncryptedMediaMessage,
  seedEncryptedMediaCache,
} from '../utils/encryptedMedia'
import { EncryptedMediaImage } from '../components/EncryptedMedia'
import { chatMediaSource, getChatPhotoCandidates, resolveMediaUrl, mediaProxyUrl, API_BASE_URL, isCapacitorNative } from '../config'
import { CHAT_WEBSITE, getChatInviteUrl } from '../utils/chatWebsite'
import { downloadMediaUrl, getDownloadDestination, saveBlobCrossPlatform, setDownloadDestination } from '../utils/fileDownload'
import { buildDownloadFetchCandidates, isValidDownloadedBlob } from '../utils/fileDownloadHelpers'
import {
  MAX_IMAGE_BATCH_COUNT,
  MAX_VIDEO_BATCH_COUNT,
  CHAT_UPLOAD_LIMITS_MB,
  normalizeUploadFilename,
  classifyRetryStrategy,
  validateChatUploadFile,
} from '../utils/uploadHelpers'
import { transcodeVideoFile } from '../utils/videoTrimCompress'
import { sameId } from '../utils/ids'
import { directChatTitle, isOwnChatMessage, matchesChatAccount } from '../utils/messageSender'
import {
  decryptMessageForRoom,
  exportRoomAesKeyBytes,
  fingerprintPublicKey,
  getRoomSecretFromConv,
  isLegacyV1Room,
  resolveRoomEncryptionState,
} from '../utils/chatCrypto'
import {
  readEncryptedVaultEntryDetailed,
  writeEncryptedVaultEntry,
} from '../utils/localVault'
import { isTeamSystemIdentity } from '../utils/cacheSanitizers'
import {
  isGroupConversation,
  resolveConversationPeerId,
  formatGroupSenderPrefix,
  filterSelectableGroupFriends,
  validateCreateGroupInput,
} from '../utils/groupChatHelpers'
import { triggerHaptic } from '../utils/haptics'
import ChatAdSlot, { AdDebugBadge, useChatAds } from '../components/ChatAdSlot'
import { getAdsSnapshot, subscribeAds } from '../utils/adManager'
import { copyTextToClipboard } from '../utils/clipboard'
import {
  extractSearchablePhone,
  formatIndianPhoneDisplay,
  normalizeIndianPhone,
  buildInviteMessage,
  inviteViaSms,
  inviteViaWhatsApp,
  isWebContactPickerSupported,
  pickWebContacts
} from '../utils/contacts'
import PermissionDialog from '../components/PermissionDialog'
import { askForAccess, usePermissionPrompt } from '../utils/permissionRecovery'
import {
  requestCapture,
  waitForStartupPermissions,
  getAppPermissionsStatus,
  requestSingleAppPermission,
  openNativeAppSettings
} from '../utils/appPermissions'
import {
  openNativeFullScreenIntentSettings,
  syncNativeActiveRoom,
  syncNativeCallNicknames,
  setNativeCallLockScreenMode,
  syncNativeFullScreenCallUi,
  syncNativeNotificationDisplayNames,
  syncNativeNotificationPreview,
  syncNativeRoomCryptoKeys,
  syncNativeLockedRooms,
} from '../utils/callNative'
import { syncSwNotificationMeta } from '../utils/swNotificationMeta'
import {
  isFullScreenCallUiEnabled,
  nativeFullScreenAlertMode,
  setFullScreenCallUiEnabled,
  subscribeFullScreenCallUi,
  isLockScreenCallEnabled,
  setLockScreenCallEnabled,
  subscribeLockScreenCall
} from '../utils/callUiPreference'
import {
  getContactKeys,
  getNicknameKeys,
  createNicknameLookup,
  nicknamesByCallRoom
} from '../utils/contactNicknames'
import {
  clearDeliveredNotificationsForTarget,
  getNativePushStatus,
  initChatNativePush,
  syncChatPushToken,
  consumePendingChatPushNav
} from '../utils/nativePush'
import { setLiveNotificationTarget } from '../utils/liveNotificationContext'
import {
  ACCOUNT_SCOPED_PREF_BASES,
  markFullScreenPromptShown,
  readAccountPrefJson,
  readHiddenRoomsPref,
  writeHiddenRoomsPref,
  readDeletedRoomsPref,
  writeDeletedRoomsPref,
  readMutedRoomsPref,
  readNotificationPreviewPref,
  readPushPausedPref,
  shouldShowFullScreenPrompt,
  writeAccountPrefJson,
  writeMutedRoomsPref,
  writeNotificationPreviewPref,
} from '../utils/accountPrefsStorage'
import { getChatPushSubscriptionState, isChatPushSupported } from '../utils/push'
import { classifyChatNotification, resolvePushUiState } from '../utils/notificationCenterHelpers'
import { currentReconnectCards } from '../utils/reconnect'
import { createDraftRecovery } from '../utils/draftRecovery'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'
import { useDialogA11y } from '../hooks/useDialogA11y'
import {
  backdropMotionClass,
  drawerMotionClass,
  modalMotionClass,
  popoverMotionClass,
  sheetModalMotionClass,
  useAnimatedPresence
} from '../hooks/useAnimatedPresence'
import { 
  useScreenProtection, 
  useScreenProtectionState,
  dismissShield,
  pauseBlurShield,
  isScreenSecurityEnabled, 

  isStealthModeEnabled,
  setStealthModeEnabled,
  toggleStealthMode,
  isQuitModeEnabled,
  setQuitModeEnabled,
  subscribeQuitMode,
  protectedMediaProps,
  setRoomProtectionForced
} from '../utils/screenProtection'
import {
  checkAppLockOnResume,
  checkBiometricAvailable,
  hasAppLockPin,
  isBiometricUnlockEnabled,
  onAppLockChange,
  setBiometricUnlockEnabled,
  setLastActiveTime,
  verifyBiometric,
} from '../utils/appLock'
import toast from 'react-hot-toast'
import { isIOSDevice, IOS_THEME_LOCK_NOTICE } from '../utils/platformCapabilities'
import { showNativeKeyboard } from '../utils/nativePlugins'
import AppLockScreen from '../components/AppLockScreen'
import AppLockPinModal from '../components/AppLockPinModal'
import IncomingCallModal from '../components/IncomingCallModal'
import CallRejoinModal from '../components/CallRejoinModal'
import { playSound, setSoundEnabled } from '../utils/sounds'
import CallScreen from '../components/CallScreen'
import GroupCallScreen from '../components/GroupCallScreen'
import LocationShareSheet from '../components/LocationShareSheet'
import ChatLockGate, { ChatLockPinSetupSheet } from '../components/ChatLockGate'
import {
  getLockedRoomIds,
  isChatLocked,
  isChatUnlockedInSession,
  setChatLocked,
  useChatLockedRoomIds,
} from '../utils/chatLock'
import { LiveLocationBanner } from '../components/LocationMessageCard'
import { buildLocationPayload, mapsUrl, parseLocationMessage } from '../utils/locationHelpers'
import GroupCallPicker from '../components/GroupCallPicker'
import { useGroupCallStore } from '../store/useGroupCallStore'
import DeferredChatDialog from '../components/DeferredChatDialog'
import CallEndedScreen from '../components/CallEndedScreen'
import MoodConnectModal from '../components/MoodConnectModal'
import MoodCheckIn from '../components/MoodCheckIn'
import MoodFlight from '../components/MoodFlight'
import { MoodEmoji } from '../components/MoodArt'
import { useMoodCheckIn } from '../hooks/useMoodCheckIn'
import ReconnectSuggestionsCard, { ReconnectStarter } from '../components/ReconnectSuggestionsCard'
import PrivacyShieldModal from '../components/PrivacyShieldModal'
import AppOnlyFeatureNotice from '../components/AppOnlyFeatureNotice'
import CapsuleComposerModal from '../components/CapsuleComposerModal'
import GhostModeModal from '../components/GhostModeModal'
import StatusViewerModal from '../components/StatusViewerModal'
import ShareToChatSheet from '../components/ShareToChatSheet'
import { consumeIncomingShare, subscribeIncomingShare } from '../utils/shareTarget'
import StatusUploadRing from '../components/StatusUploadRing'
import SocialHost from '../vibe/SocialHost'
import VibeYouTubeHost, { VibeHeaderStatus, VibeYouTubeSlot } from '../vibe/VibeYouTubeHost'
import '../vibe/youtubeHost.css'
import TogetherBar from '../vibe/VibeTogether'
import { ProfileMusic } from '../vibe/MusicCard'
import { closeMusic, openMusic, openTogether, useSocial } from '../vibe/socialStore'
import VibeBottomNav from '../vibe/VibeBottomNav'
import VibeChatPlayer, { VibeChatSheet } from '../vibe/VibeChatPlayer'
import {
  CHATS_ROUTE,
  VIBE_MOTION_MS,
  VIBE_ROUTE,
  shouldShowVibeNav,
} from '../vibe/vibeNavHelpers'
const VibePage = lazy(() => import('../vibe/VibePage'))
import { useStatusUpload } from '../store/statusUpload'
import AvatarImage from '../components/AvatarImage'
import MessageRetryButton from '../components/MessageRetryButton'
import ChatMessageList from '../components/ChatMessageList'
import TeamUpdatesChat, { TeamAvatar } from '../components/TeamUpdatesChat'
import SwipeableConversationRow, { SheetGrabHandle } from '../components/SwipeableConversationRow'
import ImageLightboxModal from '../components/ImageLightboxModal'
import RetryableChatImage from '../components/RetryableChatImage'
import StarredMessagesModal from '../components/StarredMessagesModal'
import PushOptInBanner from '../components/PushOptInBanner'
import NotificationsCenterDrawer from '../components/NotificationsCenterDrawer'
import NotificationSettingsSheet from '../components/NotificationSettingsSheet'
import ProfileSettingsModal from '../components/ProfileSettingsModal'
import ManageStorageModal from '../components/ManageStorageModal'
import { inspectAppStorage } from '../utils/storageManager'
import {
  FullScreenAlertNudgeBanner,
  FullScreenAlertStartupModal,
} from '../components/FullScreenAlertPrompt'
import { showForegroundPushToast } from '../utils/foregroundPushToast'
import {
  ConfirmActionDialog,
  PrivacyShieldOverlay,
  PwaInstallModal,
  ViewportDragOverlay,
} from '../components/ChatUtilityModals'
import WallpaperPickerModal from '../components/WallpaperPickerModal'
import ChatWallpaper from '../components/ChatWallpaper'
import { useWallpaperPhoto } from '../hooks/useWallpaperPhoto'
import { wallpaperKey } from '../utils/chatWallpaper'
import { splitTextWithUrls } from '../utils/privacyShield'
import { CHAT_BADGE_REFRESH_MS, refreshChatFeatures } from '../utils/chatFeatureRefresh'
import { getCapabilityStatus, openSafeExternalUrl } from '../utils/platformCapabilities'
import {
  ATTACHMENT_PLACEHOLDER_CAPTIONS,
  CHAT_WALLPAPER_PRESETS,
  animateReactionTap,
  DISAPPEARING_OPTIONS,
  MUTE_DURATIONS,
  QUICK_EMOJI_CATEGORIES,
  findChatSearchMatches,
  formatMessageDateDivider,
  formatMessageTime,
  formatSafetyFingerprint,
  formatTime,
  getChatAttachmentKind,
  groupChatMessages,
  isChatImageMessage,
  getMeaningfulMessageText,
  partitionInstantDeleteIds,
  getMediaFileName,
  getMessageMediaFallbackLabel,
  isWideChatViewport,
  parseUtcDate,
  sanitizeSafeUrl,
} from '../utils/chatUiHelpers'
import {
  DEFAULT_MESSAGE_WINDOW_SIZE,
  MAX_RENDERED_WINDOW_ITEMS,
  computeInitialMessageWindow,
  ensureMessageIndexInWindow,
  shiftMessageWindowDown,
  shiftMessageWindowUp,
} from '../utils/messageWindowHelpers'
import {
  INITIAL_SETTLE_PIN_MS,
  beginPinForRoom,
  createInitialPinState,
  decideMessageUpdateScroll,
  disengagePinOnUserIntent,
  pinOpeningRoomToBottom,
  syncPinWithScrollPosition,
} from '../utils/chatScrollHelpers'
import { mergeRoomCallsWithMessages } from '../utils/callTimelineHelpers'

const loadCallHistory = () => import('../components/CallHistorySheet')
const loadMemories = () => import('../components/MemoriesModal')
const loadStatusComposer = () => import('../components/StatusComposerModal')

// Intl formatters are expensive to construct. Reuse one per format instead of
// building a new formatter for every timestamp on every render.
const timeFormatter = new Intl.DateTimeFormat(undefined, {
  hour: '2-digit',
  minute: '2-digit',
  hour12: true
})
const shortDateFormatter = new Intl.DateTimeFormat(undefined, {
  month: 'short',
  day: 'numeric'
})

// Render header dropdown menus inside the root container stacking context so
// they always layer cleanly above docked/floating YouTube player hosts on both
// mobile (escaping .mobile-chat-pane's z-40 context) and desktop (escaping header z-20/z-30).
function AnchoredMenuPortal({ anchorRef, portalRef, containerRef, className, onClick, children }) {
  const [pos, setPos] = useState(null)

  useLayoutEffect(() => {
    const sync = () => {
      const btn = anchorRef?.current
      if (!btn) return
      const rect = btn.getBoundingClientRect()
      const vw = window.innerWidth || document.documentElement.clientWidth || 390
      const vh = window.innerHeight || document.documentElement.clientHeight || 844
      const top = Math.max(8, Math.min(vh - 132, Math.round(rect.bottom + 8)))
      setPos({
        top,
        right: Math.max(8, Math.round(vw - rect.right)),
        maxHeight: Math.max(120, vh - top - 12),
      })
    }
    sync()
    window.addEventListener('resize', sync, { passive: true })
    const vv = window.visualViewport
    vv?.addEventListener('resize', sync, { passive: true })
    vv?.addEventListener('scroll', sync, { passive: true })
    return () => {
      window.removeEventListener('resize', sync)
      vv?.removeEventListener('resize', sync)
      vv?.removeEventListener('scroll', sync)
    }
  }, [anchorRef])

  const target = containerRef?.current || (typeof document !== 'undefined' ? document.body : null)
  const style = pos
    ? {
        position: 'fixed',
        top: `${pos.top}px`,
        right: `${pos.right}px`,
        maxHeight: `${pos.maxHeight}px`,
        overflowY: 'auto',
        zIndex: 55,
      }
    : { position: 'fixed', top: '0px', right: '0px', visibility: 'hidden', zIndex: 55 }

  const node = (
    <div ref={portalRef} onClick={onClick} style={style} className={className}>
      {children}
    </div>
  )
  return target ? createPortal(node, target) : node
}

const readSanitizedDisappearingSettings = (storage, userId) => {
  const parsed = readAccountPrefJson(
    storage,
    ACCOUNT_SCOPED_PREF_BASES.disappearingSettings,
    userId,
    {}
  )
  const rawObj = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {}
  const cleaned = Object.fromEntries(
    Object.entries(rawObj).filter(([, mode]) => mode !== 'seen')
  )
  if (parsed && Object.keys(cleaned).length !== Object.keys(rawObj).length) {
    writeAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.disappearingSettings, userId, cleaned)
  }
  return cleaned
}

export default function ChatConversation({ isVibeRoute = false }) {
  const navigate = useNavigate()
  const isVibeRouteRef = useRef(isVibeRoute)
  isVibeRouteRef.current = isVibeRoute
  const vibeSavedScrollTopRef = useRef(0)
  const prevVibeRouteRef = useRef(isVibeRoute)
  const [docKeyboardOpen, setDocKeyboardOpen] = useState(
    () => typeof document !== 'undefined' && document.documentElement?.dataset?.keyboardOpen === 'true'
  )
  const { 
    chatToken, 
    chatUser,
    offlineSession,
    chatTheme,
    resolvedChatTheme,
    officialChatLogo,
    teamUpdatesSummary,
    teamUpdatesOpen,
    officialChatName,
    conversationsLoaded,
    conversationsLoading,
    conversationsError,
    setChatTheme,
    toggleChatTheme,
    conversations,
    activeConversation,
    activeRoomId,
    fetchConversations,
    refreshEncryptionKeys,
    selectConversation,
    fetchRoomMessages,
    hydrateCachedMessages,
    openRecoverySetup,
    sendRoomMessage,
    openDirectChat,
    // Voice / Video call state & actions
    activeCall,
    initiateCall,
    openCallHistory,
    callHistoryOpen,
    closeCallHistory,
    fetchRoomCalls,
    roomCalls,
    answerCall,
    handleCallDeepLink,
    endCall,
    startCallWatcher,
    stopCallWatcher,
    friends,
    incomingRequests,
    outgoingRequests,
    pendingRequestsCount,
    fetchFriendsAndRequests,
    sendFriendRequest,
    respondFriendRequest,
    removeFriend,
    inviteInfo,
    fetchInviteInfo,
    contactSuggestions,
    unregisteredContacts,
    contactsPermission,
    contactsSyncing,
    fetchContactSuggestions,
    syncDeviceContacts,
    searchUsers,
    messages: storedMessages,
    messagesLoading,
    messagesError,
    messagesHasMore,
    loadingOlderMessages,
    loadOlderMessages,
    lastReactionByRoom,
    pendingSendByRoom,
    notifications, 
    unreadCount, 
    sending, 
    fetchNotifications, 
    fetchUnreadCount,
    markNotificationRead,
    markAllNotificationsRead,
    deleteNotification,
    sendBroadcastNotice,
    fetchBroadcastHistory,
    broadcastHistory,
    clearChatHistory, 
    chatLogout,
    enablePushNotifications,
    disablePushNotifications,
    startRealtime,
    stopRealtime,
    startSocialRealtime,
    stopSocialRealtime,
    sendTyping,
    stopTyping,
    peerTyping,
    peerTypingUser,
    peerOnline,
    peerLastReadId,
    peerLastDeliveredId,
    blockedUsers,
    blockedUsersLoading,
    fetchBlockedUsers,
    blockUser,
    unblockUser,
    reportUser,
    editMessage,
    deleteMessage,
    toggleReaction,
    createGroup,
    fetchGroupDetails,
    renameGroup,
    addGroupMembers,
    removeGroupMember,
    leaveGroup,
    uploadGroupAvatar,
    setGroupMemberRole,
    updateGroupSettings,
    updateChatProfile,
    uploadProfileAvatar,
    syncChatProfile,
    addOptimisticMediaMessage,
    updateMessageUploadState,
    removeOptimisticMessage,
    identityKeypair,
    identityPublicKey,
    identityHasBackup,
    identityNeedsPassphrase,
    featureFlags,
    myMood,
    friendMoods,
    reconnectSuggestions,
    reconnectOpenedRoomId,
    reconnectSettings,
    fetchFeatureFlags,
    fetchChatBranding,
    trackInnovationEvent,
    capsulesByRoom,
    fetchRoomCapsules,
    savedMemoryMessageIds,
    memoriesStats,
    fetchMemories,
    saveMemory,
    unsaveMemoryByMessage,
    ghostSettings,
    fetchGhostSettings,
    myStatuses,
    friendStatuses,
    appLockEnabled,
    appLockUnlocked,
    hydrateAppLock,
    setAppLockEnabled,
    setAppLockUnlocked,
    setRoomScreenshotProtection,
    reportScreenshotAttempt,
  // Shallow selector: the 3s realtime long-poll writes to the store even when
  // nothing changed, and subscribing without an equality check re-rendered
  // this whole screen (and every bubble) on each cycle.
  //
  // The call-only fields are deliberately dropped: `callTimerSeconds` ticks
  // once per second while a call is up, and selecting the whole store made
  // this 14k-line screen re-render (with every message bubble) every second —
  // which is what made taps feel late and queue up. CallScreen and
  // IncomingCallModal read those fields themselves.
  } = useChatStore(useShallow((state) => {
    const {
      callTimerSeconds,
      callIsMuted,
      callIsSpeakerOn,
      callSpeakerMode,
      callHeadsetInfo,
      callIsCameraOff,
      callCameraFacing,
      callIsMinimized,
      ...rest
    } = state
    return rest
  }))

  const messages = useHistoryMedia(storedMessages, chatUser?.id, activeRoomId, identityKeypair)
  const hasRecoveryPin = useMemo(() => {
    if (identityHasBackup || chatUser?.has_key_backup) return true
    if (!chatUser?.id) return false
    try {
      return localStorage.getItem('jdlx_chat_recovery_pin_set_' + chatUser.id) === 'true'
    } catch {
      return false
    }
  }, [identityHasBackup, chatUser?.has_key_backup, chatUser?.id])

  // One tap = one call attempt. Setting up a call needs the mic permission and
  // an offer round-trip, so on a slow link the button used to stay unresponsive
  // for seconds; extra taps fired more offers, which the backend rejected with
  // "A call is already in progress" and left the UI stuck. The ref guards the
  // wall-clock tap (state updates land too late), the state only drives the
  // disabled/spinner UI.
  const callStartingRef = useRef(false)
  const [callStarting, setCallStarting] = useState(false)
  const startCall = useCallback(async (callType) => {
    if (!activeRoomId) {
      toast.error(`Cannot start ${callType} call: conversation room not available`)
      return
    }
    if (callStartingRef.current) return
    callStartingRef.current = true
    setCallStarting(true)
    triggerHaptic('light')
    try {
      const res = await initiateCall(activeRoomId, callType)
      if (res && res.success === false) {
        toast.error(res.error || (callType === 'video' ? 'Video call failed' : 'Voice call failed'))
      }
    } finally {
      callStartingRef.current = false
      setCallStarting(false)
    }
  }, [activeRoomId, initiateCall])

  const isIOS = useMemo(() => isIOSDevice(), [])
  const isLight = resolvedChatTheme === 'light'
  const chatBrandName = officialChatName || 'JDLX Chat'
  const themeLabel = isIOS ? 'Dark (iOS)' : (chatTheme === 'system' ? 'System' : chatTheme === 'light' ? 'Light' : 'Dark')
  const isBlockedConversation = Boolean(
    activeConversation?.blocked_by_me || activeConversation?.blocked_me
  )
  const activeConvIsLegacyOrGroup = isLegacyV1Room(activeConversation)
  const activeConvSecret = getRoomSecretFromConv(activeConversation)
  const e2eeSendBlock = useMemo(() => {
    if (!activeConversation) return null
    const policy = resolveRoomEncryptionState(
      activeConversation,
      identityKeypair || { privateKey: true },
      { identityNeedsPassphrase: Boolean(identityNeedsPassphrase) }
    )
    if (policy.canSend) return null
    if (activeConversation._fromCache && (policy.reason === 'missing_peer_key' || policy.reason === 'missing_room_secret')) {
      return {
        ...policy,
        reason: 'syncing_keys',
        warning: 'Syncing encryption keys… Sending unlocks automatically.',
      }
    }
    if (policy.reason === 'missing_peer_key' || policy.reason === 'pin_required' || policy.reason === 'missing_room_secret') {
      return policy
    }
    return null
  }, [activeConversation, identityKeypair, identityNeedsPassphrase])
  const [showContactInfoModal, setShowContactInfoModal] = useState(false)
  const { groupDetails, groupDetailsLoading, groupError, refreshGroupDetails, groupAction, toolBusy } =
    useGroupRoom(isGroupConversation(activeConversation) ? activeRoomId : null, chatUser?.id, showContactInfoModal, fetchGroupDetails)
  const { addNotice, clearNotices, personal } = useRoomNotices(chatUser?.id, activeRoomId, activeConversation)
  const groupPermissions = groupDetails ?? activeConversation
  const activeGroupIsAdmin = Boolean(groupPermissions?.is_creator || groupPermissions?.my_role === 'admin')
  const [showGroupCallPicker, setShowGroupCallPicker] = useState(false)
  const [groupCallPickerType, setGroupCallPickerType] = useState('voice')
  const groupCallSessionActive = useGroupCallStore((s) => Boolean(s.session))
  const groupCallIncomingActive = useGroupCallStore((s) => Boolean(s.incoming))
  const hasCallEndedOverlay = useChatStore((s) => Boolean(s.callEndedInfo))
  const [isWideViewport, setIsWideViewport] = useState(() => isWideChatViewport())
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined
    const mq = window.matchMedia('(min-width: 768px)')
    const sync = () => setIsWideViewport(isWideChatViewport())
    sync()
    mq.addEventListener?.('change', sync)
    window.addEventListener('resize', sync)
    return () => {
      mq.removeEventListener?.('change', sync)
      window.removeEventListener('resize', sync)
    }
  }, [])
  const openGroupCallPicker = useCallback((callType) => {
    setGroupCallPickerType(callType === 'video' ? 'video' : 'voice')
    setShowGroupCallPicker(true)
    refreshGroupDetails?.()
  }, [refreshGroupDetails])
  const activeGroupPostRestricted = Boolean(
    isGroupConversation(activeConversation) && groupPermissions?.only_admins_post && !activeGroupIsAdmin
  )
  const isComposerSendDisabled = isBlockedConversation || Boolean(e2eeSendBlock) || activeGroupPostRestricted
  // Transient cache sync (conversation restored from the ciphertext-only
  // local cache before the live inbox lands) must not freeze the composer:
  // typing stays enabled and text sends queue as pending bubbles that flush
  // through the normal encrypted path once keys arrive. Hard blocks (PIN
  // required, peer key confirmed missing from the live conversation) keep
  // the old behaviour, including the Refresh keys action.
  const isSyncingEncryptionKeys = e2eeSendBlock?.reason === 'syncing_keys'
  const isHardE2eeBlock = Boolean(e2eeSendBlock) && !isSyncingEncryptionKeys
  const isTextComposerDisabled = isBlockedConversation || isHardE2eeBlock || activeGroupPostRestricted
  const pendingKeySyncSendsRef = useRef([])
  const flushingKeySyncSendsRef = useRef(false)

  // View state: 'list' (WhatsApp chat list) or 'chat' (active room) on small screens
  const [mobileView, setMobileView] = useState('list')
  const [conversationFilter, setConversationFilter] = useState('')

  // Mobile VisualViewport & Keyboard Docking (Zero-jitter layout)
  const rootContainerRef = useRef(null)
  const [isKeyboardOpen, setIsKeyboardOpen] = useState(false)
  const isKeyboardOpenRef = useRef(false)
  isKeyboardOpenRef.current = isKeyboardOpen
  const maxViewportHeightRef = useRef(typeof window !== 'undefined' ? window.innerHeight : 800)
  const syncVisualViewportRef = useRef(null)
  const focusViewportTimersRef = useRef([])

  // Mobile Edge Swipe-to-Back (iOS / Android Native standard: clientX <= 28px)
  // The drag itself is driven imperatively through refs/DOM (no per-move React
  // re-render of this whole screen) so the pane tracks the finger at 60fps.
  // `isEdgeDragging` state only toggles the no-transition class at gesture
  // start/end. When an overlay covers the chat, the same rightward swipe
  // closes the TOPMOST overlay first (same LIFO order as Android Back)
  // instead of dragging the chat pane out from underneath it — that is what
  // left sheets/profile cards stacked on top of the sliding pane.
  const [isEdgeDragging, setIsEdgeDragging] = useState(false)
  const isEdgeSwipingRef = useRef(false)
  const edgeSwipeStartRef = useRef({ x: 0, y: 0 })
  const edgeHapticFiredRef = useRef(false)
  const mobileChatPaneRef = useRef(null)
  const edgePillRef = useRef(null)
  const edgeSwipeOffsetRef = useRef(0)
  const edgeVelocityRef = useRef(0)
  const edgeSamplesRef = useRef([])
  const edgeOverlayCloseRef = useRef(false)
  const edgeCancelledRef = useRef(false)
  const edgeWindowListenersActiveRef = useRef(false)
  const edgeFinishRef = useRef(null)
  const closeTopmostOverlayRef = useRef(null)
  const hasOpenOverlayRef = useRef(null)
  const dismissChatPlayerRef = useRef(null)

  // Modals & Drawers
  const [showAddFriendModal, setShowAddFriendModal] = useState(false)
  const [friendModalTab, setFriendModalTab] = useState('search') // 'search' | 'contacts' | 'requests' | 'invite'
  const [contactsTabFilter, setContactsTabFilter] = useState('')
  const permissionRequest = usePermissionPrompt()
  const [appPermissions, setAppPermissions] = useState(null)
  const appPermissionsRef = useRef(null)
  appPermissionsRef.current = appPermissions
  const [requestingPermAlias, setRequestingPermAlias] = useState('')
  const [showPushPrompt, setShowPushPrompt] = useState(false)
  const [showFullScreenPromptModal, setShowFullScreenPromptModal] = useState(false)
  const [alertNudgeDismissed, setAlertNudgeDismissed] = useState(false)
  const [showProfileDrawer, setShowProfileDrawer] = useState(false)
  const [unblockingUserId, setUnblockingUserId] = useState(null)
  const [showManageStorageModal, setShowManageStorageModal] = useState(false)
  const [storageSummaryText, setStorageSummaryText] = useState('')
  const [showNotificationsDrawer, setShowNotificationsDrawer] = useState(false)
  const [showNotificationSettings, setShowNotificationSettings] = useState(false)
  const [pushPausedByUser, setPushPausedByUser] = useState(() =>
    readPushPausedPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id)
  )
  const [showNotificationPreview, setShowNotificationPreview] = useState(() =>
    readNotificationPreviewPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id)
  )
  useEffect(() => {
    setShowNotificationPreview(
      readNotificationPreviewPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id)
    )
  }, [chatUser?.id])
  const [pushRuntimeState, setPushRuntimeState] = useState(() => ({
    supported: isCapacitorNative() ? true : isChatPushSupported(),
    permission: isCapacitorNative()
      ? 'prompt'
      : (typeof Notification !== 'undefined' ? Notification.permission : 'unsupported'),
    hasSubscription: null,
    serverConfigured: null,
    hasCachedNativeToken: false,
  }))
  const [showBroadcastComposer, setShowBroadcastComposer] = useState(false)
  const [broadcastTitle, setBroadcastTitle] = useState('')
  const [broadcastMessage, setBroadcastMessage] = useState('')
  const [broadcastMode, setBroadcastMode] = useState('all')
  const [broadcastUserIds, setBroadcastUserIds] = useState('')
  const [broadcastSending, setBroadcastSending] = useState(false)

  useEffect(() => {
    if (!showBroadcastComposer) return undefined
    const handleKeyDown = (event) => {
      if (event.key === 'Escape' && !broadcastSending) setShowBroadcastComposer(false)
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [showBroadcastComposer, broadcastSending])
  const [contactMediaTab, setContactMediaTab] = useState('media') // 'media' | 'docs' | 'links'
  const [showMoodModal, setShowMoodModal] = useState(false)
  const [moodModalTab, setMoodModalTab] = useState('mine')
  const [moodFlight, setMoodFlight] = useState(null)
  const moodTarget = useRef(null)
  const openNotificationRoomRef = useRef(null)
  const [showCapsuleModal, setShowCapsuleModal] = useState(false)
  const [capsuleModalTab, setCapsuleModalTab] = useState('compose')
  const [capsuleClockMs, setCapsuleClockMs] = useState(() => Date.now())
  const capsuleAutoUnlockRef = useRef(0)
  const openCapsuleModal = useCallback((initialTab = 'compose') => {
    setCapsuleModalTab(initialTab === 'list' ? 'list' : 'compose')
    setShowCapsuleModal(true)
  }, [])
  const [showMemoriesModal, setShowMemoriesModal] = useState(false)
  const [showGhostModal, setShowGhostModal] = useState(false)
  const [showStatusComposer, setShowStatusComposer] = useState(false)
  const [showViewedStatuses, setShowViewedStatuses] = useState(false)
  const statusSectionHeaderRef = useRef(null)
  const statusChevronRef = useRef(null)
  const showViewedStatusesRef = useRef(showViewedStatuses)
  showViewedStatusesRef.current = showViewedStatuses
  const showStatusRingsRef = useRef(false)
  const [statusViewerState, setStatusViewerState] = useState(null)
  const [privacyShieldTarget, setPrivacyShieldTarget] = useState(null)
  const [isRefreshingKeys, setIsRefreshingKeys] = useState(false)
  const [appOnlyNoticeTitle, setAppOnlyNoticeTitle] = useState('')
  const [appOnlyNoticeMeta, setAppOnlyNoticeMeta] = useState(null)
  const openAppOnlyNoticeModal = useCallback((title, extra = null) => {
    setAppOnlyNoticeMeta(typeof extra === 'string' ? { message: extra } : extra)
    setAppOnlyNoticeTitle(title || 'JDLX Chat App Feature')
  }, [])
  const openIosThemeAlert = useCallback(() => {
    openAppOnlyNoticeModal(IOS_THEME_LOCK_NOTICE.title, {
      eyebrow: IOS_THEME_LOCK_NOTICE.eyebrow,
      message: IOS_THEME_LOCK_NOTICE.message,
      detail: IOS_THEME_LOCK_NOTICE.detail,
    })
  }, [openAppOnlyNoticeModal])
  // ── Group chat UI state ──
  const [showCreateGroupModal, setShowCreateGroupModal] = useState(false)
  const [newGroupName, setNewGroupName] = useState('')
  const [newGroupMemberIds, setNewGroupMemberIds] = useState([])
  const [newGroupError, setNewGroupError] = useState(null)
  const [creatingGroup, setCreatingGroup] = useState(false)
  const newGroupNameInputRef = useRef(null)
  const [showPollSheet, setShowPollSheet] = useState(false)
  const [pollSheetIntent, setPollSheetIntent] = useState('create')
  const [focusGroupPoll, setFocusGroupPoll] = useState(false)
  const [memberQuery, setMemberQuery] = useState('')
  const [friendQuery, setFriendQuery] = useState('')
  const [adminsOnly, setAdminsOnly] = useState(false)
  const [focusDirectPoll, setFocusDirectPoll] = useState(false)
  const refreshDirectPollSheet = useCallback(
    (roomId) => useChatStore.getState().fetchDirectPoll(roomId),
    []
  )
  const openGroupPollSheet = useCallback((intent = 'view') => {
    setShowAttachmentTray(false)
    setPollSheetIntent(intent === 'create' ? 'create' : 'view')
    setShowPollSheet(true)
  }, [])
  const openDirectPollSheet = useCallback((intent = 'view') => {
    setShowAttachmentTray(false)
    setPollSheetIntent(intent === 'create' ? 'create' : 'view')
    setShowPollSheet(true)
  }, [])
  // Per-chat lock toggle (swipe action on a conversation row). Locking
  // needs the app PIN to exist; without one, set it first, then lock.
  const handleToggleChatLock = (event, convId) => {
    const uid = useChatStore.getState().chatUser?.id
    if (!uid || !convId) return
    const conv = (useChatStore.getState().conversations || []).find((c) => sameId(c.id, convId))
    if (!conv) return
    if (isChatLocked(uid, convId)) {
      if (isChatUnlockedInSession(convId)) {
        setChatLocked(uid, convId, true)
        if (sameId(useChatStore.getState().activeRoomId, convId)) {
          handleCloseLockedChat()
        }
        toast.success('Chat locked')
      } else {
        handleSelectConversation(conv)
      }
      return
    }
    if (!hasAppLockPin()) {
      pendingLockRoomIdRef.current = String(convId)
      setShowChatLockPinSetup(true)
      return
    }
    setChatLocked(uid, convId, true)
    if (sameId(useChatStore.getState().activeRoomId, convId)) {
      handleCloseLockedChat()
    }
    toast.success('Chat locked')
  }
  const [showAddGroupMembers, setShowAddGroupMembers] = useState(false)
  const [addGroupMemberIds, setAddGroupMemberIds] = useState([])
  const [groupActionBusy, setGroupActionBusy] = useState(false)
  const [isEditingGroupName, setIsEditingGroupName] = useState(false)
  const [groupNameDraft, setGroupNameDraft] = useState('')
  const [isEditingGroupDescription, setIsEditingGroupDescription] = useState(false)
  const [groupDescriptionDraft, setGroupDescriptionDraft] = useState('')
  const [isUploadingGroupAvatar, setIsUploadingGroupAvatar] = useState(false)
  const groupAvatarInputRef = useRef(null)
  const [isSearchingChat, setIsSearchingChat] = useState(false)
  const [chatSearchQuery, setChatSearchQuery] = useState('')
  const [selectedSearchId, setSelectedSearchId] = useState(null)
  const chatSearchInputRef = useRef(null)

  // ── CUSTOM CONTACT NICKNAME & PRIVATE NOTES (Item 2.5 — encrypted per-user IndexedDB vault) ──
  const activeVaultRef = useRef({ uid: null, identity: null, identityKey: '' })
  const contactVaultStatusRef = useRef({ uid: null, identityKey: '', status: 'idle' })
  const contactCustomDataRef = useRef({})
  const draftPersistTimerRef = useRef(null)
  const localVaultEditsRef = useRef({
    contact_custom: { set: {}, deleted: new Set() },
    starred: { set: {}, deleted: new Set() },
    drafts: { set: {}, deleted: new Set() },
  })
  const [contactCustomData, setContactCustomData] = useState({})
  contactCustomDataRef.current = contactCustomData
  const [loadedContactOwner, setLoadedContactOwner] = useState(null)
  const [isEditingNickname, setIsEditingNickname] = useState(false)
  const [nicknameDraft, setNicknameDraft] = useState('')
  const [isEditingNote, setIsEditingNote] = useState(false)
  const [noteDraft, setNoteDraft] = useState('')

  const getContactKey = useCallback((conv) => {
    if (!conv) return ''
    const keys = getContactKeys(conv)
    return keys[0] || String(conv.id || '')
  }, [getContactKeys])

  const nicknameContacts = useMemo(
    () => [...friends, ...conversations, activeConversation],
    [friends, conversations, activeConversation]
  )
  const getContactCustomNickname = useMemo(
    () => createNicknameLookup(contactCustomData, nicknameContacts),
    [contactCustomData, nicknameContacts]
  )

  const callNicknames = useMemo(
    () => nicknamesByCallRoom(conversations, activeConversation, getContactCustomNickname),
    [conversations, activeConversation, getContactCustomNickname]
  )
  const getCallNickname = (roomId, peerId, username) => {
    if (loadedContactOwner && !sameId(loadedContactOwner, chatUser?.id)) return ''
    if (callNicknames[roomId]) return callNicknames[roomId]
    if (peerId == null && !username) return ''
    const peerUsername = username || friends.find(friend => sameId(friend.friend_id, peerId))?.username
    return getContactCustomNickname({ friend_id: peerId, username: peerUsername })
  }
  const callPeerId = sameId(activeCall?.callerId, chatUser?.id) ? activeCall?.calleeId : activeCall?.callerId
  const activeCallNickname = activeCall ? getCallNickname(activeCall.roomId, callPeerId) : ''

  // A cold start can render before the vault and room list are hydrated.
  // Only replace the native snapshot once both belong to the current session.
  const nativeCallNicknames = useMemo(() => {
    if (!isCapacitorNative() || !conversationsLoaded || conversationsError || (conversationsLoading && !conversations.length) ||
        !sameId(loadedContactOwner, chatUser?.id)) return null
    return JSON.stringify(callNicknames)
  }, [callNicknames, conversationsLoaded, conversationsError, conversationsLoading, conversations.length, loadedContactOwner, chatUser?.id])
  useEffect(() => {
    if (nativeCallNicknames !== null) syncNativeCallNicknames(loadedContactOwner, nativeCallNicknames)
  }, [loadedContactOwner, nativeCallNicknames])

  const getContactDisplayName = useCallback((conv) => {
    if (!conv) return ''
    const custom = getContactCustomNickname(conv)
    if (custom) return custom
    return conv.contact_name || conv.name || (conv.contact_username ? conv.contact_username : 'Contact')
  }, [getContactCustomNickname])

  // Sync saved display names, notification preview toggle, and room keys to
  // Service Worker IndexedDB (for Web/iOS PWA) and AndroidKeyStore (for APK).
  useEffect(() => {
    if (!chatToken || !chatUser?.id || !conversationsLoaded || conversationsError) return
    if (loadedContactOwner && !sameId(loadedContactOwner, chatUser.id)) return

    let cancelled = false
    const uid = String(chatUser.id)
    const nicknamesByRoom = {}
    const nicknamesByUser = {}
    const roomSecretsByRoom = {}
    const nativeDisplayNames = {}

    for (const c of conversations || []) {
      if (!c?.id || c.is_system) continue
      if (!c.is_group) {
        const displayName = getContactDisplayName(c)
        if (displayName) {
          nicknamesByRoom[String(c.id)] = displayName
          nativeDisplayNames[`r:${c.id}`] = displayName
          const peerId = c.other_user?.id || c.contact_id
          if (peerId != null) {
            nicknamesByUser[String(peerId)] = displayName
            nativeDisplayNames[`u:${peerId}`] = displayName
          }
        }
      }
      if (isLegacyV1Room(c) && c.e2e_secret) {
        roomSecretsByRoom[String(c.id)] = c.e2e_secret
      }
    }

    for (const fr of friends || []) {
      if (!fr?.friend_id) continue
      const displayName = getContactDisplayName(fr)
      if (displayName) {
        if (!nicknamesByUser[String(fr.friend_id)]) nicknamesByUser[String(fr.friend_id)] = displayName
        if (!nativeDisplayNames[`u:${fr.friend_id}`]) nativeDisplayNames[`u:${fr.friend_id}`] = displayName
      }
    }

    syncSwNotificationMeta({
      userId: uid,
      showPreview: showNotificationPreview,
      nicknamesByRoom,
      nicknamesByUser,
      roomSecretsByRoom,
      lockedRoomIds: [...getLockedRoomIds(uid)],
    }).catch(() => {})

    if (isCapacitorNative()) {
      syncNativeNotificationPreview(showNotificationPreview).catch(() => {})
      syncNativeNotificationDisplayNames(uid, JSON.stringify(nativeDisplayNames)).catch(() => {})
      ;(async () => {
        const roomKeys = {}
        for (const c of conversations || []) {
          if (!c?.id || c.is_system) continue
          const derived = await exportRoomAesKeyBytes(c.id, c, identityKeypair, { identityNeedsPassphrase })
          if (cancelled) return
          if (derived) roomKeys[String(c.id)] = derived
        }
        if (!cancelled) {
          await syncNativeRoomCryptoKeys(uid, JSON.stringify(roomKeys))
        }
      })().catch(() => {})
    }

    return () => {
      cancelled = true
    }
  }, [
    chatToken,
    chatUser?.id,
    conversations,
    friends,
    conversationsLoaded,
    conversationsError,
    loadedContactOwner,
    showNotificationPreview,
    identityKeypair,
    identityNeedsPassphrase,
    getContactDisplayName,
  ])

  const timelineItems = useMemo(
    () => withRoomNotices(mergeRoomCallsWithMessages(messages, roomCalls, {
      activeRoomId,
      messagesHasMore,
      peerName: getContactDisplayName(activeConversation),
    }), groupDetails?.events, personal, messagesHasMore),
    [messages, roomCalls, activeRoomId, messagesHasMore, activeConversation, getContactDisplayName, groupDetails?.events, personal]
  )

  const getContactPrivateNote = useCallback((conv) => {
    if (!conv) return ''
    const keys = getContactKeys(conv)
    for (const k of keys) {
      const note = contactCustomData[k]?.note
      if (note !== undefined && note !== null && String(note).trim()) return note
    }
    return ''
  }, [contactCustomData, getContactKeys])

  const saveContactCustomData = useCallback((conv, updates) => {
    const editingNickname = typeof updates.nickname === 'string'
    // A room ID and a contact ID can have the same numeric value.
    const keys = typeof updates.wallpaper === 'string'
      ? [wallpaperKey(conv.id)].filter(Boolean)
      : editingNickname ? getNicknameKeys(conv).slice(0, 1) : getContactKeys(conv)
    if (keys.length === 0) return
    if (editingNickname) addNotice(conv.id, updates.nickname.trim() ? 'You changed the contact name' : 'You restored the contact name')
    if (typeof updates.note === 'string') addNotice(conv.id, updates.note.trim() ? 'You updated your private note' : 'You removed your private note')

    // Compute the next snapshot outside React's state updater so StrictMode
    // re-invocations never double-write, and only write through to IndexedDB
    // once the existing vault record has hydrated (never clobbering saved
    // wallpapers/notes with a partial `{}` snapshot on early or failed reads).
    const prev = contactCustomDataRef.current || {}
    let current = {}
    for (const k of keys) {
      if (prev[k]) {
        current = { ...prev[k] }
        break
      }
    }
    const sanitizedUpdates = { ...updates }
    if (typeof sanitizedUpdates.nickname === 'string') {
      sanitizedUpdates.nickname = sanitizedUpdates.nickname
        // eslint-disable-next-line no-control-regex -- stripping control chars is the point
        .replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
        .trim()
        .slice(0, 32)
    }
    if (typeof sanitizedUpdates.note === 'string') {
      sanitizedUpdates.note = sanitizedUpdates.note
        // eslint-disable-next-line no-control-regex -- stripping control chars is the point
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/g, '')
        .trim()
        .slice(0, 500)
    }
    const nextForContact = { ...current, ...sanitizedUpdates, updatedAt: new Date().toISOString() }
    // An explicit reset takes precedence over nicknames in older vaults.
    const isCleared = !editingNickname && !nextForContact.nickname?.trim() && !nextForContact.note?.trim() && !nextForContact.wallpaper?.trim()
    const next = { ...prev }
    const editLog = localVaultEditsRef.current.contact_custom
    for (const k of keys) {
      if (isCleared) {
        delete next[k]
        delete editLog.set[k]
        editLog.deleted.add(k)
      } else {
        next[k] = nextForContact
        editLog.set[k] = nextForContact
        editLog.deleted.delete(k)
      }
    }
    contactCustomDataRef.current = next
    setContactCustomData(next)

    const { uid, identity, identityKey } = activeVaultRef.current
    const hydrated = contactVaultStatusRef.current
    if (
      uid
      && identity?.privateKey
      && hydrated.status === 'ready'
      && sameId(hydrated.uid, uid)
      && hydrated.identityKey === identityKey
    ) {
      writeEncryptedVaultEntry(uid, identity, 'contact_custom', next).catch(() => {})
    }
  }, [addNotice])

  const editingContactId = showContactInfoModal ? activeConversation?.id : null
  const savedNickname = editingContactId ? getContactCustomNickname(activeConversation) : ''
  const savedNote = editingContactId ? getContactPrivateNote(activeConversation) : ''
  useEffect(() => {
    if (editingContactId) {
      setNicknameDraft(savedNickname)
      setNoteDraft(savedNote)
      setIsEditingNickname(false)
      setIsEditingNote(false)
    }
  }, [editingContactId, savedNickname, savedNote])

  // ── LUXURY AVATAR & AMBIENT GLOW / USERNAME COPY (Item 3.3) ──
  const [copiedUsername, setCopiedUsername] = useState(false)

  // ── QUICK ACTION TILES / SHARE CONTACT (Item 3.4) ──
  const [sharedContactCard, setSharedContactCard] = useState(false)

  const handleShareContact = useCallback(async () => {
    if (!activeConversation) return
    triggerHaptic('light')
    const contactName = getContactDisplayName(activeConversation)
    const contactHandle = activeConversation.contact_username ? `@${activeConversation.contact_username}` : ''
    const shareUrl = `${CHAT_WEBSITE}/chat?user=${encodeURIComponent(activeConversation.contact_username || '')}`
    const shareText = `Connect with ${contactName} (${contactHandle}) on JDLX Chat: ${shareUrl}`

    if (typeof navigator !== 'undefined' && navigator.share && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `${contactName} on JDLX Chat`,
          text: shareText,
          url: shareUrl,
        })
        setSharedContactCard(true)
        toast.success('Contact shared!')
        setTimeout(() => setSharedContactCard(false), 2200)
        return
      } catch (err) {
        if (err?.name === 'AbortError') return
      }
    }

    const ok = await copyTextToClipboard(shareText)
    if (ok) {
      setSharedContactCard(true)
      toast.success('Contact link copied to clipboard!')
      setTimeout(() => setSharedContactCard(false), 2200)
    } else {
      toast.error('Could not copy contact link')
    }
  }, [activeConversation, getContactDisplayName])

  // ── UNIFIED ONLINE PRESENCE ACROSS ALL SOURCES ──
  const isContactOnline = useMemo(() => {
    if (!activeConversation || ghostSettings?.hide_online_status) return false
    // 1. Live socket / polling peer online flag
    if (peerOnline) return true
    // 2. Direct flags on active conversation
    if (activeConversation.contact_online || activeConversation.other_user?.is_online) return true
    // 3. Match from friends list (which updates globally)
    const otherId = activeConversation.other_user?.id || activeConversation.contact_id || activeConversation.user_id
    const otherUsername = (activeConversation.other_user?.username || activeConversation.contact_username || '').toLowerCase()
    if (friends && friends.length > 0) {
      const match = friends.find((f) => 
        (otherId && (sameId(f.friend_id, otherId) || sameId(f.id, otherId))) ||
        (otherUsername && f.username && f.username.toLowerCase() === otherUsername)
      )
      if (match?.is_online) return true
    }
    // 4. Match from conversations list
    if (conversations && conversations.length > 0) {
      const matchConv = conversations.find((c) => sameId(c.id, activeRoomId))
      if (matchConv && (matchConv.contact_online || matchConv.other_user?.is_online)) return true
    }
    return false
  }, [peerOnline, activeConversation, activeRoomId, friends, conversations, ghostSettings?.hide_online_status])

  // ── CUSTOM CHAT WALLPAPER PER CONTACT (Item 2.7) ──
  const [showWallpaperModal, setShowWallpaperModal] = useState(false)

  const { photo: wallpaperPhoto, loading: loadingWallpaper, savePhoto: saveWallpaperPhoto } =
    useWallpaperPhoto(chatUser?.id, identityKeypair, activeConversation?.id)

  const getContactWallpaper = useCallback((conv) => {
    if (!conv) return 'default'
    // Prefer room-specific changes, then honor presets from older vaults.
    for (const k of [wallpaperKey(conv.id), ...getContactKeys(conv)]) {
      const wp = contactCustomData[k]?.wallpaper
      if (wp) return wp
    }
    return 'default'
  }, [contactCustomData, getContactKeys])

  const setContactWallpaper = useCallback(async (conv, wallpaperId, photo) => {
    if (!conv || !sameId(conv.id, activeRoomId)) return false
    if (photo || wallpaperPhoto) {
      if (!await saveWallpaperPhoto(photo)) return false
      const state = useChatStore.getState()
      if (!sameId(state.chatUser?.id, chatUser?.id) || !sameId(state.activeRoomId, conv.id)) return false
    }
    if (!photo) saveContactCustomData(conv, { wallpaper: wallpaperId })
    triggerHaptic('light')
    const preset = CHAT_WALLPAPER_PRESETS.find((p) => p.id === wallpaperId)
    addNotice(conv.id, photo || wallpaperId !== 'default' ? 'You changed the chat wallpaper' : 'You restored the default wallpaper')
    toast.success(photo ? 'Photo wallpaper applied' : `Wallpaper set to ${preset.label}`)
    return true
  }, [activeRoomId, chatUser?.id, wallpaperPhoto, saveWallpaperPhoto, saveContactCustomData, addNotice])

  // ── STARRED / SAVED MESSAGES (Item 2.8 — encrypted per-user IndexedDB vault) ──
  const [showStarredModal, setShowStarredModal] = useState(false)
  const [starredMessages, setStarredMessages] = useState({})

  const isMessageStarred = useCallback((messageId) => {
    if (!messageId) return false
    return Boolean(starredMessages[messageId])
  }, [starredMessages])

  const toggleStarMessage = useCallback((m) => {
    if (!m || !m.id) return
    triggerHaptic('medium')
    setStarredMessages((prev) => {
      const isStarred = Boolean(prev[m.id])
      const next = { ...prev }
      const editLog = localVaultEditsRef.current.starred
      if (isStarred) {
        delete next[m.id]
        delete editLog.set[m.id]
        editLog.deleted.add(String(m.id))
        toast('Message unstarred', { icon: '⭐' })
      } else {
        const entry = {
          id: m.id,
          roomId: activeRoomId || m.room_id,
          message: m.message || '',
          media_url: m.media_url || null,
          message_type: m.message_type || 'text',
          created_at: m.created_at || new Date().toISOString(),
          user_id: m.user_id,
          sender_type: m.sender_type,
          sender_name: m.user?.display_name || m.user?.username || m.username || 'Contact',
          starredAt: new Date().toISOString()
        }
        next[m.id] = entry
        editLog.set[m.id] = entry
        editLog.deleted.delete(String(m.id))
        toast.success('Message starred! ⭐')
      }
      const { uid, identity } = activeVaultRef.current
      if (uid && identity?.privateKey) {
        writeEncryptedVaultEntry(uid, identity, 'starred', next).catch(() => {})
      }
      return next
    })
  }, [activeRoomId])

  const activeRoomStarredMessages = useMemo(() => {
    if (!activeRoomId) return []
    const local = new Map(messages.filter((m) => m._localMediaUrl).map((m) => [m.id, m._localMediaUrl]))
    return Object.values(starredMessages)
      .filter((m) => sameId(m.roomId, activeRoomId))
      .map((m) => local.has(m.id) ? { ...m, media_url: local.get(m.id) } : m)
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
  }, [starredMessages, activeRoomId, messages])

  const starredMessageIds = useMemo(
    () => Object.keys(starredMessages || {}),
    [starredMessages]
  )

  // Interactive E2EE Safety Verification
  const [showSafetyVerificationModal, setShowSafetyVerificationModal] = useState(false)
  const [qrCodeDataUrl, setQrCodeDataUrl] = useState('')
  const [safetyNumberBlocks, setSafetyNumberBlocks] = useState([])
  const [activePeerKeyHash, setActivePeerKeyHash] = useState('')
  const [verifiedContacts, setVerifiedContacts] = useState(() => {
    const saved = readAccountPrefJson(
      typeof localStorage !== 'undefined' ? localStorage : null,
      ACCOUNT_SCOPED_PREF_BASES.verifiedContacts,
      chatUser?.id,
      {}
    )
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  })

  useEffect(() => {
    let cancelled = false
    const rawKey = activeConversation?.contact_public_key || ''
    if (!rawKey) {
      setActivePeerKeyHash('')
      return undefined
    }
    fingerprintPublicKey(rawKey).then((hash) => {
      if (!cancelled) setActivePeerKeyHash(hash || '')
    })
    return () => { cancelled = true }
  }, [activeConversation?.contact_public_key])

  const getVerificationState = useCallback((contactId) => {
    if (!contactId) return 'unverified'
    const entry = verifiedContacts[contactId]
    if (!entry) return 'unverified'
    if (!activePeerKeyHash) return 'unverified'
    if (typeof entry === 'object' && entry.keyFingerprint && activePeerKeyHash) {
      return entry.keyFingerprint === activePeerKeyHash ? 'verified' : 'changed'
    }
    return 'unverified'
  }, [verifiedContacts, activePeerKeyHash])

  const activeVerificationState = getVerificationState(activeConversation?.id)

  const toggleContactVerification = useCallback((contactId) => {
    if (!contactId) return
    triggerHaptic('medium')
    setVerifiedContacts((prev) => {
      const existing = prev[contactId]
      const keyChanged = Boolean(
        existing &&
        typeof existing === 'object' &&
        existing.keyFingerprint &&
        activePeerKeyHash &&
        existing.keyFingerprint !== activePeerKeyHash
      )
      const isVerified = Boolean(existing) && !keyChanged
      const next = { ...prev }
      if (isVerified) {
        delete next[contactId]
        toast('Verification unpinned', { icon: 'ℹ️' })
      } else {
        next[contactId] = {
          verifiedAt: new Date().toISOString(),
          keyFingerprint: activePeerKeyHash || null,
        }
        toast.success('Security code verified & pinned! 🛡️')
      }
      writeAccountPrefJson(
        typeof localStorage !== 'undefined' ? localStorage : null,
        ACCOUNT_SCOPED_PREF_BASES.verifiedContacts,
        chatUser?.id,
        next
      )
      return next
    })
  }, [activePeerKeyHash, chatUser?.id])

  // Generate scannable QR Code & 60-digit deterministic safety numbers (Signal/WhatsApp Standard)
  useEffect(() => {
    if (!showSafetyVerificationModal || !activeConversation) return
    let cancelled = false

    const myKeyMaterial = String(identityPublicKey || chatUser?.public_key || chatUser?.id || '')
    const peerKeyMaterial = String(
      activeConversation.contact_public_key || activeConversation.other_user?.public_key || ''
    )

    // QR carries each side's full public-key fingerprint (SHA-256 hex of the
    // complete SPKI, same value the verified-pin compares). Never truncate
    // the base64 SPKI itself: its first ~32 chars are the constant ASN.1
    // P-256 header, identical for every user — that made all QRs identical
    // and a MITM key swap undetectable by scan.
    const fingerprintOrFallback = async (material) => {
      const clean = String(material || '').trim()
      if (!clean) return ''
      try {
        const fp = await fingerprintPublicKey(clean)
        return fp || clean
      } catch {
        return clean
      }
    }

    ;(async () => {
      try {
        const [p1, p2] = await Promise.all([
          fingerprintOrFallback(myKeyMaterial),
          fingerprintOrFallback(peerKeyMaterial),
        ])
        if (cancelled) return
        const verifyPayload = JSON.stringify({
          app: 'JDLX Chat',
          room: activeConversation.id,
          p1,
          p2,
        })
        const url = await QRCode.toDataURL(verifyPayload, {
          width: 512,
          margin: 1.5,
          errorCorrectionLevel: 'Q',
          color: { dark: '#000000', light: '#ffffff' },
        })
        if (!cancelled) setQrCodeDataUrl(url)
      } catch (err) {
        console.error('Failed to build verification QR payload:', err)
      }
    })()

    async function computeSafetyDigits() {
      try {
        const k1 = String(identityPublicKey || chatUser?.public_key || chatUser?.id || 'key-a')
        const k2 = String(peerKeyMaterial || activeConversation.id || 'key-b')
        const sorted = [k1, k2].sort().join('::') + `::${activeConversation.id || 'room'}`
        if (!window.crypto?.subtle?.digest) {
          throw new Error('SubtleCrypto unavailable')
        }
        const encoder = new TextEncoder()
        const data = encoder.encode(sorted)
        const hashBuffer = await window.crypto.subtle.digest('SHA-256', data)
        const hashArray = Array.from(new Uint8Array(hashBuffer))
        const blocks = []
        for (let i = 0; i < 12; i++) {
          const b1 = hashArray[(i * 2) % hashArray.length]
          const b2 = hashArray[(i * 2 + 1) % hashArray.length]
          const num = (((b1 << 8) | b2) % 90000) + 10000
          blocks.push(String(num))
        }
        if (!cancelled) setSafetyNumberBlocks(blocks)
      } catch {
        const seed = `${activeConversation.id}-${peerKeyMaterial || 'key'}`
        let h = 0
        for (let i = 0; i < seed.length; i++) h = (h << 5) - h + seed.charCodeAt(i)
        const pos = Math.abs(h)
        const blocks = Array.from({ length: 12 }, (_, idx) => String(((pos * (idx + 3)) % 90000) + 10000))
        if (!cancelled) setSafetyNumberBlocks(blocks)
      }
    }

    computeSafetyDigits()
    return () => { cancelled = true }
  }, [showSafetyVerificationModal, activeConversation, identityPublicKey, chatUser?.public_key, chatUser?.id])

  // Disappearing Messages (timers) & per-friend auto-delete state
  const [showDisappearingModal, setShowDisappearingModal] = useState(false)
  const [disappearingModalContact, setDisappearingModalContact] = useState(null)
  const [disappearingSettings, setDisappearingSettings] = useState(() =>
    readSanitizedDisappearingSettings(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id)
  )
  // Baselines: WHEN each disappearing mode was enabled (per contact key).
  // The auto-delete engine only reaps messages created after this timestamp —
  // turning a mode on must never retroactively destroy the existing history.
  const [disappearingBaselines, setDisappearingBaselines] = useState(() => {
    const saved = readAccountPrefJson(
      typeof localStorage !== 'undefined' ? localStorage : null,
      ACCOUNT_SCOPED_PREF_BASES.disappearingBaselines,
      chatUser?.id,
      {}
    )
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
  })

  // Per-friend disappearing mode resolver (checks room id, friend_id, user id, and username)
  const getDisappearingMode = useCallback((convOrFriendOrRoomId) => {
    if (!convOrFriendOrRoomId) return 'off'
    if (typeof convOrFriendOrRoomId === 'object') {
      const keys = getContactKeys(convOrFriendOrRoomId)
      for (const k of keys) {
        if (disappearingSettings[k]) return disappearingSettings[k]
      }
      if (convOrFriendOrRoomId.friend_id && disappearingSettings[String(convOrFriendOrRoomId.friend_id)]) {
        return disappearingSettings[String(convOrFriendOrRoomId.friend_id)]
      }
      if (convOrFriendOrRoomId.id && disappearingSettings[String(convOrFriendOrRoomId.id)]) {
        return disappearingSettings[String(convOrFriendOrRoomId.id)]
      }
      return 'off'
    }
    const str = String(convOrFriendOrRoomId)
    if (disappearingSettings[str]) return disappearingSettings[str]
    if (activeConversation) {
      const keys = getContactKeys(activeConversation)
      if (keys.includes(str) || String(activeRoomId) === str || String(activeConversation.id) === str) {
        for (const k of keys) {
          if (disappearingSettings[k]) return disappearingSettings[k]
        }
      }
    }
    return 'off'
  }, [disappearingSettings, getContactKeys, activeConversation, activeRoomId])

  // Baseline resolver: mirrors getDisappearingMode's key precedence and returns
  // when the mode was enabled for this contact (0 = unknown / legacy setting).
  const getDisappearingBaseline = useCallback((convOrFriendOrRoomId) => {
    if (!convOrFriendOrRoomId) return 0
    const pick = (keys) => {
      for (const k of keys) {
        const b = disappearingBaselines[k]
        if (b && typeof b.at === 'number') return b.at
      }
      return 0
    }
    if (typeof convOrFriendOrRoomId === 'object') {
      const keys = getContactKeys(convOrFriendOrRoomId)
      const extra = []
      if (convOrFriendOrRoomId.friend_id && !keys.includes(String(convOrFriendOrRoomId.friend_id))) extra.push(String(convOrFriendOrRoomId.friend_id))
      if (convOrFriendOrRoomId.id && !keys.includes(String(convOrFriendOrRoomId.id))) extra.push(String(convOrFriendOrRoomId.id))
      return pick([...keys, ...extra])
    }
    const str = String(convOrFriendOrRoomId)
    const direct = disappearingBaselines[str]
    if (direct && typeof direct.at === 'number') return direct.at
    if (activeConversation) {
      const keys = getContactKeys(activeConversation)
      if (keys.includes(str) || String(activeRoomId) === str || String(activeConversation.id) === str) {
        return pick(keys)
      }
    }
    return 0
  }, [disappearingBaselines, getContactKeys, activeConversation, activeRoomId])

  const currentDisappearingMode = useMemo(() => {
    if (activeConversation) return getDisappearingMode(activeConversation)
    if (activeRoomId) return getDisappearingMode(activeRoomId)
    return 'off'
  }, [activeConversation, activeRoomId, getDisappearingMode])

  // When the active room's disappearing mode was enabled (0 = unknown/legacy).
  const currentDisappearingBaseline = useMemo(() => {
    const anchor = activeConversation || activeRoomId
    if (!anchor) return 0
    return getDisappearingBaseline(anchor)
  }, [activeConversation, activeRoomId, getDisappearingBaseline])

  const setRoomDisappearingMode = useCallback((targetConvOrFriendOrRoomId, mode) => {
    let conv = null
    let fallbackId = null
    if (typeof targetConvOrFriendOrRoomId === 'object' && targetConvOrFriendOrRoomId !== null) {
      conv = targetConvOrFriendOrRoomId
    } else if (typeof targetConvOrFriendOrRoomId === 'string' || typeof targetConvOrFriendOrRoomId === 'number') {
      fallbackId = String(targetConvOrFriendOrRoomId)
      if (activeConversation && (String(activeConversation.id) === fallbackId || String(activeRoomId) === fallbackId)) {
        conv = activeConversation
      }
    } else if (activeConversation) {
      conv = activeConversation
    }

    const keys = conv ? getContactKeys(conv) : (fallbackId ? [fallbackId] : [])
    if (conv?.friend_id && !keys.includes(String(conv.friend_id))) keys.push(String(conv.friend_id))
    if (fallbackId && !keys.includes(fallbackId)) keys.push(fallbackId)
    if (activeRoomId && conv && activeConversation && conv === activeConversation && !keys.includes(String(activeRoomId))) {
      keys.push(String(activeRoomId))
    }
    if (keys.length === 0) return

    triggerHaptic('medium')
    const nowMs = Date.now()
    setDisappearingSettings((prev) => {
      const next = { ...prev }
      for (const k of keys) {
        if (mode === 'off') {
          delete next[k]
        } else {
          next[k] = mode
        }
      }
      writeAccountPrefJson(
        typeof localStorage !== 'undefined' ? localStorage : null,
        ACCOUNT_SCOPED_PREF_BASES.disappearingSettings,
        chatUser?.id,
        next
      )
      return next
    })

    // Stamp when the mode was enabled for these keys — the auto-delete engine
    // only reaps messages created after this moment, so enabling (or switching)
    // a mode never retroactively destroys the existing conversation history.
    setDisappearingBaselines((prev) => {
      const next = { ...prev }
      for (const k of keys) {
        if (mode === 'off') {
          delete next[k]
        } else {
          next[k] = { mode, at: nowMs }
        }
      }
      writeAccountPrefJson(
        typeof localStorage !== 'undefined' ? localStorage : null,
        ACCOUNT_SCOPED_PREF_BASES.disappearingBaselines,
        chatUser?.id,
        next
      )
      return next
    })

    const opt = DISAPPEARING_OPTIONS.find((o) => o.id === mode)
    const targetName = conv ? getContactDisplayName(conv) : 'this chat'
    if (conv === activeConversation || sameId(fallbackId, activeRoomId)) {
      addNotice(activeRoomId, mode === 'off' ? 'You turned off auto-delete' : 'You changed auto-delete to ' + (opt?.label || mode))
    }
    toast.success(`Auto-delete for ${targetName}: ${opt ? opt.label : mode}`)
  }, [activeConversation, activeRoomId, chatUser?.id, getContactKeys, getContactDisplayName, addNotice])

  // Friends Bar Custom Settings & Sorting State
  const [friendsSortMode, setFriendsSortMode] = useState('online')
  const [showFriendsMenu, setShowFriendsMenu] = useState(false)
  const friendsMenuRef = useRef(null)

  // Friend Quick Actions Bottom Sheet (Mobile Tap & Hold / 3-Dot)
  const [friendQuickActionsTarget, setFriendQuickActionsTarget] = useState(null)
  const touchTimerRef = useRef(null)
  const friendTouchOriginRef = useRef({ x: 0, y: 0 })
  const isLongPressTriggeredRef = useRef(false)

  const handleFriendTouchStart = useCallback((fr, e) => {
    isLongPressTriggeredRef.current = false
    const t = e?.touches?.[0]
    friendTouchOriginRef.current = t ? { x: t.clientX, y: t.clientY } : { x: 0, y: 0 }
    if (touchTimerRef.current) clearTimeout(touchTimerRef.current)
    touchTimerRef.current = setTimeout(() => {
      isLongPressTriggeredRef.current = true
      triggerHaptic('heavy')
      setFriendQuickActionsTarget(fr)
    }, 480)
  }, [])

  const handleFriendTouchEnd = useCallback((e) => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
    if (isLongPressTriggeredRef.current) {
      if (e?.cancelable) e.preventDefault()
      e?.stopPropagation()
      setTimeout(() => {
        isLongPressTriggeredRef.current = false
      }, 140)
    }
  }, [])

  const handleFriendTouchMove = useCallback((e) => {
    if (!touchTimerRef.current) return
    const t = e?.touches?.[0]
    if (t) {
      const dx = t.clientX - friendTouchOriginRef.current.x
      const dy = t.clientY - friendTouchOriginRef.current.y
      if (Math.hypot(dx, dy) <= 10) return
    }
    clearTimeout(touchTimerRef.current)
    touchTimerRef.current = null
  }, [])

  // Clean up any pending touch timer on unmount
  useEffect(() => () => {
    if (touchTimerRef.current) {
      clearTimeout(touchTimerRef.current)
      touchTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    if (!showFriendsMenu) return
    const handleOutside = (e) => {
      if (friendsMenuRef.current && !friendsMenuRef.current.contains(e.target)) {
        setShowFriendsMenu(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [showFriendsMenu])

  const getConversationForFriend = useCallback((fr) => {
    if (!fr) return null
    const friendId = fr.friend_id || fr.id
    return (conversations || []).find((c) => {
      if (isGroupConversation(c) || isTeamSystemIdentity(c)) return false
      const peerId = resolveConversationPeerId(c, chatUser?.id) ?? c.contact_id ?? c.user_two_id
      return matchesChatAccount(peerId, c.other_user?.username || c.contact_username, friendId, fr.username)
    }) || null
  }, [conversations, chatUser?.id])

  const sortedFriends = useMemo(() => {
    if (!friends || !friends.length) return []
    const list = [...friends]
    if (friendsSortMode === 'online') {
      return list.sort((a, b) => {
        const aOnline = Boolean(
          a.is_online || 
          (activeConversation && (sameId(a.friend_id, activeConversation.other_user?.id) || sameId(a.friend_id, activeConversation.contact_id)) && isContactOnline)
        )
        const bOnline = Boolean(
          b.is_online || 
          (activeConversation && (sameId(b.friend_id, activeConversation.other_user?.id) || sameId(b.friend_id, activeConversation.contact_id)) && isContactOnline)
        )
        if (aOnline !== bOnline) return aOnline ? -1 : 1
        const aName = getContactDisplayName(a) || a.name || a.username || ''
        const bName = getContactDisplayName(b) || b.name || b.username || ''
        return aName.localeCompare(bName)
      })
    }
    if (friendsSortMode === 'alphabetical') {
      return list.sort((a, b) => {
        const aName = getContactDisplayName(a) || a.name || a.username || ''
        const bName = getContactDisplayName(b) || b.name || b.username || ''
        return aName.localeCompare(bName)
      })
    }
    return list
  }, [friends, friendsSortMode, activeConversation, isContactOnline, getContactDisplayName])

  const filteredSortedFriends = useMemo(() => {
    if (!sortedFriends.length) return []
    const q = conversationFilter.trim().toLowerCase()
    if (!q) return sortedFriends
    return sortedFriends.filter((fr) => {
      const display = (getContactDisplayName(fr) || '').toLowerCase()
      const name = (fr.name || '').toLowerCase()
      const uname = (fr.username || '').toLowerCase()
      return display.includes(q) || name.includes(q) || uname.includes(q)
    })
  }, [sortedFriends, conversationFilter, getContactDisplayName])

  const getFriendForConversation = useCallback((conv) => {
    if (!conv || conv.is_group || isTeamSystemIdentity(conv)) return null
    const peerId = conv.other_user?.id || conv.user_two_id || conv.contact_id
    const uname = (conv.contact_username || conv.other_user?.username || '').toLowerCase()
    const match = (friends || []).find((f) => matchesChatAccount(peerId, uname, f.friend_id, f.username))
    if (match) return match
    if (!peerId) return null
    return {
      friend_id: peerId,
      id: peerId,
      name: conv.contact_name || conv.other_user?.name || uname || 'Friend',
      username: conv.contact_username || conv.other_user?.username || '',
      profile_image: conv.contact_avatar || conv.other_user?.profile_image || '',
      is_online: Boolean(conv.contact_online || conv.other_user?.is_online),
    }
  }, [friends])

  const statusBundles = useMemo(() => {
    const list = []
    if (Array.isArray(myStatuses) && myStatuses.length > 0) {
      list.push({
        user_id: chatUser?.id,
        name: chatUser?.name || 'My Status',
        username: chatUser?.username || '',
        avatar: chatUser?.profile_image || chatUser?.avatar || '',
        isMe: true,
        statuses: myStatuses,
        unseen_count: 0,
        total_count: myStatuses.length,
      })
    }
    for (const fb of friendStatuses || []) {
      if (Array.isArray(fb?.statuses) && fb.statuses.length > 0) {
        list.push({ ...fb, isMe: false })
      }
    }
    return list
  }, [myStatuses, friendStatuses, chatUser])

  // Track when each message was first seen/read — used so auto-delete countdown
  // starts from "seen" time, not "created" time.
  const seenTimestampsRef = useRef(new Map())

  // Sync seen timestamps: record when a message first becomes read/seen.
  useEffect(() => {
    const now = Date.now()
    ;(messages || []).forEach((m) => {
      if (!m || typeof m.id !== 'number' || m.id < 0) return
      const isSeen = Boolean(m.is_read || (peerLastReadId && peerLastReadId >= m.id))
      if (isSeen && !seenTimestampsRef.current.has(m.id)) {
        seenTimestampsRef.current.set(m.id, now)
      }
    })
  }, [messages, peerLastReadId])

  // Auto-Delete (timer) Engine — countdown starts from when message is seen,
  // not when it was created. Existing history and all other flows are preserved.
  useEffect(() => {
    if (!activeRoomId || !currentDisappearingMode || currentDisappearingMode === 'off') return

    // Only messages CREATED AFTER the mode was enabled may disappear. For a
    // legacy setting saved before baselines existed, treat the moment this
    // effect first runs as the baseline (safe: existing history is preserved,
    // only future messages become subject to deletion).
    const legacyBaselineMs = Date.now()
    const baselineMs = currentDisappearingBaseline > 0 ? currentDisappearingBaseline : legacyBaselineMs

    // Migrate legacy settings (saved before baselines existed): stamp a one-time
    // baseline so this setting only affects messages from now on, instead of
    // re-wiping history on every app start.
    if (currentDisappearingBaseline <= 0) {
      const conv = activeConversation
      const keys = conv ? getContactKeys(conv) : []
      if (conv?.friend_id && !keys.includes(String(conv.friend_id))) keys.push(String(conv.friend_id))
      if (conv?.id && !keys.includes(String(conv.id))) keys.push(String(conv.id))
      if (activeRoomId && !keys.includes(String(activeRoomId))) keys.push(String(activeRoomId))
      if (keys.length > 0) {
        setDisappearingBaselines((prev) => {
          const next = { ...prev }
          for (const k of keys) {
            if (!next[k]) next[k] = { mode: currentDisappearingMode, at: legacyBaselineMs }
          }
          writeAccountPrefJson(
            typeof localStorage !== 'undefined' ? localStorage : null,
            ACCOUNT_SCOPED_PREF_BASES.disappearingBaselines,
            chatUser?.id,
            next
          )
          return next
        })
      }
    }

    const interval = setInterval(() => {
      const now = Date.now()
      const currentMessages = messages || []

      // Time-based expiration (5m, 1h, 24h, 7d, 9d) — measured from seen time.
      const opt = DISAPPEARING_OPTIONS.find((o) => o.id === currentDisappearingMode)
      if (!opt || !opt.ms) return

      currentMessages.forEach((m) => {
        if (!m || (typeof m.id === 'number' && m.id < 0) || m.deleted || m.message_type === 'deleted' || !m.created_at) return
        const createdMs = new Date(m.created_at).getTime()
        if (!createdMs || createdMs < baselineMs) return

        // Seen-based timer: only start countdown after the message has been seen.
        const seenMs = seenTimestampsRef.current.get(m.id)
        if (!seenMs) return // not seen yet — do not delete

        if (now - seenMs >= opt.ms) {
          const isUser = isOwnChatMessage(m, chatUser?.id, chatUser?.username)
          deleteMessage(m.id, isUser ? 'everyone' : 'me')
        }
      })
    }, 1500)

    return () => clearInterval(interval)
  }, [activeRoomId, currentDisappearingMode, currentDisappearingBaseline, messages, chatUser?.id, chatUser?.username, deleteMessage, activeConversation, getContactKeys])

  // Instant auto-delete (after viewing): messages stay visible for the
  // whole viewing session; when the room is left (switch chat or mobile
  // back to list), everything seen during that visit is reaped — own
  // messages for everyone, peer messages delete-for-me — so reopening the
  // room never shows them again. Declaration order matters: the sweep
  // runs before the snapshot capture in the same commit after a switch.
  const instantSeenSnapshotRef = useRef({ roomId: null, ownIds: [], peerIds: [] })
  const instantPrevRoomRef = useRef({ roomId: null, mobileView: null })
  useEffect(() => {
    const prev = instantPrevRoomRef.current
    const leftRoom = Boolean(prev.roomId) && !sameId(prev.roomId, activeRoomId)
    const leftViaMobileBack = Boolean(prev.roomId) && sameId(prev.roomId, activeRoomId) && prev.mobileView === 'chat' && mobileView !== 'chat'
    if ((leftRoom || leftViaMobileBack) && getDisappearingMode(prev.roomId) === 'instant') {
      const snap = instantSeenSnapshotRef.current
      if (snap.roomId && sameId(snap.roomId, prev.roomId)) {
        snap.peerIds.forEach((id) => deleteMessage(id, 'me', snap.roomId))
        snap.ownIds.forEach((id) => deleteMessage(id, 'everyone', snap.roomId))
        instantSeenSnapshotRef.current = { roomId: null, ownIds: [], peerIds: [] }
      }
    }
    instantPrevRoomRef.current = { roomId: activeRoomId, mobileView }
  }, [activeRoomId, mobileView, getDisappearingMode, deleteMessage])

  useEffect(() => {
    if (!activeRoomId || currentDisappearingMode !== 'instant') return
    const { ownIds, peerIds } = partitionInstantDeleteIds(
      messages,
      seenTimestampsRef.current,
      currentDisappearingBaseline,
      (m) => isOwnChatMessage(m, chatUser?.id, chatUser?.username)
    )
    instantSeenSnapshotRef.current = { roomId: activeRoomId, ownIds, peerIds }
  }, [messages, activeRoomId, currentDisappearingMode, currentDisappearingBaseline, chatUser?.id, chatUser?.username])

  // ── SEND & RECEIVE STATUS TICKS (Single tick = Sent, Double tick = Delivered, Highlighted = Seen) ──
  const renderMessageStatusTicks = useCallback((targetMsg, { isFloatingDark = false, isAlbum = false, albumMessages = [], onRetry = null } = {}) => {
    if (!targetMsg) return null

    // 1. Sending / Uploading in-progress state
    const isPending = isAlbum 
      ? albumMessages.some((pm) => pm._pending || pm._uploading) 
      : Boolean(targetMsg._pending || targetMsg._uploading)
    if (isPending) {
      return (
        <span key="pending" className="inline-flex items-center ml-0.5 select-none pointer-events-none" title="Sending…">
          <span className={`w-3 h-3 border-2 border-t-transparent rounded-full animate-spin ${
            isFloatingDark ? 'border-white/80' : 'border-current opacity-70'
          }`} />
        </span>
      )
    }

    // 2. Failed state
    const isFailed = isAlbum 
      ? albumMessages.some((pm) => pm._failed || pm._uploadFailed) 
      : Boolean(targetMsg._failed || targetMsg._uploadFailed)
    if (isFailed) {
      if (onRetry) {
        return (
          <MessageRetryButton
            onRetry={() => onRetry(targetMsg)}
            label={isAlbum ? 'Retry failed photos' : 'Retry message'}
          />
        )
      }
      return (
        <span key="failed" className="inline-flex items-center ml-0.5 select-none" title="Failed to send">
          <span className="text-rose-500 font-black text-xs">!</span>
        </span>
      )
    }

    // 3. Sent / Delivered / Seen states
    const msgId = Number(targetMsg.id) || 0
    const isGroupConv = isGroupConversation(activeConversation)
    const isRead = !ghostSettings?.hide_read_receipts && Boolean(
      (peerLastReadId && peerLastReadId >= msgId) || 
      targetMsg.is_read
    )
    const isPeerOnline = !isGroupConv && !ghostSettings?.hide_online_status && Boolean(
      isContactOnline ||
      peerOnline || 
      activeConversation?.contact_online || 
      activeConversation?.other_user?.is_online
    )
    const isDelivered = Boolean(
      isRead || 
      (peerLastDeliveredId && peerLastDeliveredId >= msgId) || 
      targetMsg.is_delivered || 
      isPeerOnline
    )

    // A) Seen / Read -> Double tick highlighted (Vivid Sky Blue / Cyan)
    if (isRead) {
      return (
        <span 
          key="read"
          title="Seen" 
          className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
        >
          {isFloatingDark ? (
            <CheckCheck className="w-3.5 h-3.5 text-sky-400 drop-shadow-sm stroke-[2.4]" />
          ) : (
            <CheckCheck className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 stroke-[2.4] drop-shadow-xs" />
          )}
        </span>
      )
    }

    // B) Delivered / Received by user's device -> Double tick (Neutral Gray / White)
    if (isDelivered) {
      return (
        <span 
          key="delivered"
          title="Delivered" 
          className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
        >
          {isFloatingDark ? (
            <CheckCheck className="w-3.5 h-3.5 text-white/70 stroke-[2]" />
          ) : (
            <CheckCheck className="w-3.5 h-3.5 text-[#09090b]/55 dark:text-white/60 stroke-[2]" />
          )}
        </span>
      )
    }

    // C) Sent to server only (Recipient offline / waiting for delivery) -> Single tick
    return (
      <span 
        key="sent"
        title="Sent" 
        className="inline-flex items-center ml-0.5 select-none animate-tick-pop"
      >
        {isFloatingDark ? (
          <Check className="w-3.5 h-3.5 text-white/70 stroke-[2]" />
        ) : (
          <Check className="w-3.5 h-3.5 text-[#09090b]/50 dark:text-white/50 stroke-[2]" />
        )}
      </span>
    )
  }, [peerLastReadId, peerLastDeliveredId, peerOnline, isContactOnline, activeConversation, ghostSettings?.hide_read_receipts, ghostSettings?.hide_online_status])

  // ── MUTE NOTIFICATIONS STATE & DURATION ENGINE (Item 2.6) ──
  const [showMuteModal, setShowMuteModal] = useState(false)
  const [selectedMuteDuration, setSelectedMuteDuration] = useState('8h')
  const [mutedRooms, setMutedRooms] = useState(() =>
    readMutedRoomsPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id)
  )

  const isRoomMuted = useCallback((roomId) => {
    if (!roomId) return false
    const entry = mutedRooms[roomId]
    if (!entry) return false
    if (entry.until === 'always') return true
    if (typeof entry.until === 'number') {
      return Date.now() < entry.until
    }
    return Boolean(entry)
  }, [mutedRooms])

  const getMuteRemainingLabel = useCallback((roomId) => {
    if (!roomId) return ''
    const entry = mutedRooms[roomId]
    if (!entry) return ''
    if (entry.until === 'always') return 'Always'
    if (typeof entry.until === 'number') {
      const remainingMs = entry.until - Date.now()
      if (remainingMs <= 0) return 'Expired'
      const hours = Math.ceil(remainingMs / (1000 * 60 * 60))
      if (hours < 24) return `${hours}h left`
      const days = Math.ceil(hours / 24)
      return `${days}d left`
    }
    return 'Muted'
  }, [mutedRooms])

  const muteRoomWithDuration = useCallback((roomId, durationId) => {
    if (!roomId) return
    triggerHaptic('medium')
    const opt = MUTE_DURATIONS.find((d) => d.id === durationId) || MUTE_DURATIONS[0]
    const now = Date.now()
    const until = opt.durationMs ? now + opt.durationMs : 'always'
    
    setMutedRooms((prev) => {
      const next = {
        ...prev,
        [roomId]: {
          until,
          label: opt.label,
          durationId: opt.id,
          mutedAt: new Date().toISOString()
        }
      }
      writeMutedRoomsPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id, next)
      return next
    })

    addNotice(roomId, 'You muted notifications · ' + opt.label)
    toast.success(`Notifications muted: ${opt.label}`, {
      icon: '🔕'
    })
  }, [chatUser?.id, addNotice])

  const unmuteRoom = useCallback((roomId) => {
    if (!roomId) return
    triggerHaptic('light')
    setMutedRooms((prev) => {
      const next = { ...prev }
      delete next[roomId]
      writeMutedRoomsPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id, next)
      return next
    })
    addNotice(roomId, 'You unmuted notifications')
    toast.success('Notifications unmuted for this chat', {
      icon: '🔔'
    })
  }, [chatUser?.id, addNotice])

  // Prune expired mutes periodically
  useEffect(() => {
    const now = Date.now()
    let hasExpired = false
    const cleaned = { ...mutedRooms }
    Object.entries(cleaned).forEach(([id, entry]) => {
      if (entry && typeof entry.until === 'number' && entry.until <= now) {
        delete cleaned[id]
        hasExpired = true
      }
    })
    if (hasExpired) {
      setMutedRooms(cleaned)
      writeMutedRoomsPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id, cleaned)
    }
  }, [mutedRooms, chatUser?.id])
  const [deferredPrompt, setDeferredPrompt] = useState(null)
  const [showPwaInstallModal, setShowPwaInstallModal] = useState(false)
  const [isPwaInstalled, setIsPwaInstalled] = useState(false)
  const [selectedPreviewImage, setSelectedPreviewImage] = useState(null)
  const [previewImageFailed, setPreviewImageFailed] = useState(false)
  const [isClosingPreview, setIsClosingPreview] = useState(false)
  const isClosingPreviewRef = useRef(false)
  const [previewImages, setPreviewImages] = useState([])
  const [previewIndex, setPreviewIndex] = useState(0)
  const [previewZoom, setPreviewZoom] = useState(1)
  const [previewRotation, setPreviewRotation] = useState(0)
  const [panOffset, setPanOffset] = useState({ x: 0, y: 0 })
  const [isFullscreen, setIsFullscreen] = useState(false)
  const isPanningRef = useRef(false)
  const panStartRef = useRef({ x: 0, y: 0 })
  const touchDistRef = useRef(null)
  const swipeTouchStartRef = useRef({ x: 0, y: 0 })

  // ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL STATE (WhatsApp Standard) ──
  const [imageSendModal, setImageSendModal] = useState(null)
  const addMoreImagesInputRef = useRef(null)
  const imageSendUrlsRef = useRef(new Set())
  const imageSendPendingRevokeRef = useRef(new Set())
  const imageSendRevokeTimersRef = useRef(new Set())
  const isConversationMountedRef = useRef(true)
  const imageSendEpochRef = useRef(0)
  const imageSendConfirmEpochRef = useRef(-1)
  const previewThumbStripRef = useRef(null)
  const imageSendSwipeStartRef = useRef(null)
  const imageSendModalRef = useRef(imageSendModal)
  imageSendModalRef.current = imageSendModal
  const activeRoomIdRef = useRef(activeRoomId)
  activeRoomIdRef.current = activeRoomId
  const mobileViewRef = useRef(mobileView)
  mobileViewRef.current = mobileView

  useEffect(() => {
    isConversationMountedRef.current = true
    const activeUrls = imageSendUrlsRef.current
    const pendingRevokeUrls = imageSendPendingRevokeRef.current
    const revokeTimers = imageSendRevokeTimersRef.current
    return () => {
      isConversationMountedRef.current = false
      imageSendEpochRef.current += 1
      revokeTimers.forEach((timerId) => clearTimeout(timerId))
      revokeTimers.clear()
      activeUrls.forEach((url) => {
        try { URL.revokeObjectURL(url) } catch {}
      })
      activeUrls.clear()
      pendingRevokeUrls.forEach((url) => {
        try { URL.revokeObjectURL(url) } catch {}
      })
      pendingRevokeUrls.clear()
    }
  }, [])

  useEffect(() => {
    imageSendEpochRef.current += 1
  }, [activeRoomId])

  // ── DESKTOP DRAG & DROP AND CLIPBOARD PASTE STATE (Item 4) ──
  const [isDraggingOver, setIsDraggingOver] = useState(false)
  const dragCounterRef = useRef(0)

  // ── EDITABLE PROFILE & LUXURY SETTINGS STATE ──
  const [profileTab, setProfileTab] = useState('profile') // 'profile' | 'settings' | 'security'
  const [editName, setEditName] = useState('')
  const [editUsername, setEditUsername] = useState('')
  const [usernameError, setUsernameError] = useState('')
  const [editBio, setEditBio] = useState('')
  const [editGender, setEditGender] = useState('prefer_not_to_say')
  const [isSavingProfile, setIsSavingProfile] = useState(false)
  const [isUploadingAvatar, setIsUploadingAvatar] = useState(false)
  const avatarFileInputRef = useRef(null)

  // Chat Preferences
  const [enterToSend, setEnterToSend] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_enter_send')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [chatSounds, setChatSounds] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_sound')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [fullScreenCallUi, setFullScreenCallUi] = useState(() => isFullScreenCallUiEnabled())
  useEffect(() => subscribeFullScreenCallUi(setFullScreenCallUi), [])
  const [lockScreenCall, setLockScreenCall] = useState(() => isLockScreenCallEnabled())
  useEffect(() => subscribeLockScreenCall(setLockScreenCall), [])
  const [showDoodle, setShowDoodle] = useState(() => {
    try {
      const val = localStorage.getItem('jdlx_chat_doodle')
      return val === null ? true : val === 'true'
    } catch {
      return true
    }
  })
  const [screenSecurity] = useState(() => isScreenSecurityEnabled())
  const [stealthMode, setStealthMode] = useState(() => isStealthModeEnabled())
  const [downloadDestination, setDownloadDestinationState] = useState(() => getDownloadDestination())
  const [quitMode, setQuitMode] = useState(() => isQuitModeEnabled())
  useEffect(() => {
    const cleanup = subscribeQuitMode(setQuitMode)
    if (quitMode) {
      document.documentElement.classList.add('jdlx-quit-mode-active')
    } else {
      document.documentElement.classList.remove('jdlx-quit-mode-active')
    }
    return cleanup
  }, [quitMode])
  const [appLockPinModalMode, setAppLockPinModalMode] = useState(null)
  const [appLockBiometricAvailable, setAppLockBiometricAvailable] = useState(false)
  const [appLockBiometricEnabled, setAppLockBiometricEnabled] = useState(() => isBiometricUnlockEnabled())

  // App Lock: hydrate persisted state, bridge util lock changes into the
  // store, and re-lock after 30s away (tab hidden / app backgrounded). The
  // gate itself is a pure overlay (see render), so chat/call watchers keep
  // running underneath and incoming calls stay answerable while locked.
  useEffect(() => {
    hydrateAppLock()
    const unsubscribe = onAppLockChange((unlocked) => setAppLockUnlocked(unlocked))
    let cancelled = false
    checkBiometricAvailable()
      .then((result) => {
        if (!cancelled) setAppLockBiometricAvailable(Boolean(result?.available))
      })
      .catch(() => {})
    const recordLeave = () => setLastActiveTime(Date.now())
    const checkResume = () => { checkAppLockOnResume() }
    const onVisibilityChange = () => {
      if (document.hidden) recordLeave()
      else checkResume()
    }
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('focus', checkResume)
    window.addEventListener('blur', recordLeave)
    let capHandle = null
    ;(async () => {
      try {
        if (!isCapacitorNative()) return
        const { App } = await import('@capacitor/app')
        capHandle = await App.addListener('appStateChange', ({ isActive }) => {
          if (isActive) checkResume()
          else recordLeave()
        })
      } catch {}
    })()
    return () => {
      cancelled = true
      unsubscribe()
      document.removeEventListener('visibilitychange', onVisibilityChange)
      window.removeEventListener('focus', checkResume)
      window.removeEventListener('blur', recordLeave)
      if (capHandle) capHandle.remove().catch(() => {})
    }
  }, [hydrateAppLock, setAppLockUnlocked])

  // Per-chat / per-profile screenshot protection (room-level flags, both
  // participants): while the protected surface is open, force capture
  // protection — FLAG_SECURE on Android, shield on web — on this device
  // too, and alert the peer on a native screenshot attempt. The retired
  // global preference no longer forces anything app-wide.
  const roomScreenshotProtected = Boolean(activeConversation?.screenshot_protection) && !activeConversation?.is_group
  const roomProfileProtected = Boolean(activeConversation?.profile_screenshot_protection) && !activeConversation?.is_group
  const roomScreenshotProtectedRef = useRef(false)
  roomScreenshotProtectedRef.current = roomScreenshotProtected || roomProfileProtected
  const [roomProtectionBusy, setRoomProtectionBusy] = useState(false)

  useEffect(() => {
    if (!activeRoomId || !roomScreenshotProtected) return undefined
    setRoomProtectionForced(`room-${activeRoomId}`, true)
    return () => setRoomProtectionForced(`room-${activeRoomId}`, false)
  }, [activeRoomId, roomScreenshotProtected])

  useEffect(() => {
    if (!activeRoomId || !roomProfileProtected) return undefined
    setRoomProtectionForced(`profile-${activeRoomId}`, true)
    return () => setRoomProtectionForced(`profile-${activeRoomId}`, false)
  }, [activeRoomId, roomProfileProtected])

  useEffect(() => {
    const onAttempt = () => {
      if (!activeRoomId) return
      if (roomScreenshotProtected) {
        reportScreenshotAttempt(activeRoomId, 'chat')
      } else if (roomProfileProtected && showContactInfoModal) {
        reportScreenshotAttempt(activeRoomId, 'profile')
      } else {
        return
      }
      toast('Screenshot attempt detected — the other person has been notified.', { icon: '🛡️' })
    }
    window.addEventListener('jdlx_screenshot_attempt', onAttempt)
    return () => window.removeEventListener('jdlx_screenshot_attempt', onAttempt)
  }, [activeRoomId, roomScreenshotProtected, roomProfileProtected, showContactInfoModal, reportScreenshotAttempt])
  const { showShield } = useScreenProtectionState()

  // Active device sessions (Security & Data tab). Backed by the server-side
  // refresh-session families so a stolen device can be signed out instantly.
  const [chatSessions, setChatSessions] = useState([])
  const [sessionsLoading, setSessionsLoading] = useState(false)
  const [sessionActionBusy, setSessionActionBusy] = useState('')

  const loadChatSessions = useCallback(async () => {
    setSessionsLoading(true)
    try {
      const res = await apiFetch('/chat/auth/sessions', { timeoutMs: 15000 })
      const json = await res.json().catch(() => ({}))
      if (res.ok && json?.success) setChatSessions(json?.data?.sessions || [])
    } catch {
      /* device list is non-critical; keep the last known list */
    } finally {
      setSessionsLoading(false)
    }
  }, [])

  useEffect(() => {
    if (profileTab === 'security') loadChatSessions()
  }, [profileTab, loadChatSessions])

  const revokeChatSession = useCallback(async (sessionId) => {
    if (!sessionId || sessionActionBusy) return
    setSessionActionBusy(sessionId)
    try {
      const res = await apiFetch(`/chat/auth/sessions/${sessionId}/revoke`, {
        method: 'POST',
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not sign out this device.')
      if (json?.data?.current) {
        // Device management already revoked this family on the server.
        chatLogout(true, 'local')
        navigate('/chat/login', { replace: true })
        return
      }
      setChatSessions((prev) => prev.filter((session) => session.session_id !== sessionId))
      toast.success('Device signed out')
    } catch (err) {
      toast.error(err?.message || 'Could not sign out this device.')
    } finally {
      setSessionActionBusy('')
    }
  }, [sessionActionBusy, chatLogout, navigate])

  const revokeOtherChatSessions = useCallback(async () => {
    if (sessionActionBusy) return
    setSessionActionBusy('others')
    try {
      const res = await apiFetch('/chat/auth/sessions/revoke-others', {
        method: 'POST',
        timeoutMs: 15000,
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(json?.error || json?.message || 'Could not sign out other devices.')
      setChatSessions((prev) => prev.filter((session) => session.current))
      toast.success('Other devices signed out')
    } catch (err) {
      toast.error(err?.message || 'Could not sign out other devices.')
    } finally {
      setSessionActionBusy('')
    }
  }, [sessionActionBusy])

  const formatSessionTime = useCallback((epochSeconds) => {
    if (!epochSeconds) return 'Unknown'
    try {
      const date = new Date(Number(epochSeconds) * 1000)
      const diffMinutes = Math.max(0, Math.round((Date.now() - date.getTime()) / 60000))
      if (diffMinutes < 1) return 'Just now'
      if (diffMinutes < 60) return `${diffMinutes}m ago`
      if (diffMinutes < 1440) return `${Math.round(diffMinutes / 60)}h ago`
      return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
    } catch {
      return 'Unknown'
    }
  }, [])

  useEffect(() => {
    const handleStealthChange = (e) => {
      setStealthMode(Boolean(e.detail?.enabled))
    }
    window.addEventListener('jdlx_stealth_mode_changed', handleStealthChange)
    return () => window.removeEventListener('jdlx_stealth_mode_changed', handleStealthChange)
  }, [])

  // Chimes, ringtone and call tones all live in the shared sounds module: one
  // AudioContext for the whole app and one preference behind the toggle.
  const playChatSound = useCallback(() => playSound('receive'), [])

  // Prefill editable fields when the Profile drawer opens (or the account
  // changes). Deliberately keyed on the user id, not the whole `chatUser`
  // object: an avatar upload or a background profile sync replaces that object
  // and would otherwise wipe text the user is still typing in the form.
  const profilePrefillUserId = chatUser?.id
  useEffect(() => {
    if (!showProfileDrawer) return
    const currentUser = useChatStore.getState().chatUser
    if (!currentUser) return
    setEditName(currentUser.name || '')
    setEditUsername(currentUser.username || '')
    // Only show the saved about text. The "Hey there!…" default lives in the
    // placeholder, so saving an untouched form no longer stores that sentence
    // as if the user had written it.
    setEditBio(currentUser.bio || '')
    setEditGender(currentUser.gender || 'prefer_not_to_say')
    // The field is prefilled with a saved (already clean) handle, so any error
    // left over from an earlier edit no longer applies.
    setUsernameError('')
    if (isCapacitorNative()) {
      getAppPermissionsStatus().then(setAppPermissions).catch(() => {})
    }
  }, [showProfileDrawer, profilePrefillUserId])

  // Reset contact rename & note draft states when modal closes
  useEffect(() => {
    if (!showContactInfoModal) {
      setIsEditingNickname(false)
      setIsEditingNote(false)
    }
  }, [showContactInfoModal])

  const handleToggleEnterToSend = (enabled) => {
    setEnterToSend(enabled)
    try { localStorage.setItem('jdlx_chat_enter_send', String(enabled)) } catch {}
  }

  const handleToggleChatSounds = (enabled) => {
    setChatSounds(enabled)
    setSoundEnabled(enabled)
    try { localStorage.setItem('jdlx_chat_sound', String(enabled)) } catch {}
    // Preview the chime on enable (also unlocks the AudioContext on iOS).
    if (enabled) playSound('receive')
  }

  const handleToggleNotificationPreview = (enabled) => {
    const next = Boolean(enabled)
    setShowNotificationPreview(next)
    writeNotificationPreviewPref(typeof localStorage !== 'undefined' ? localStorage : null, chatUser?.id, next)
    if (isCapacitorNative()) {
      syncNativeNotificationPreview(next).catch(() => {})
    }
  }

  const handleToggleFullScreenCallUi = (enabled) => {
    const next = setFullScreenCallUiEnabled(enabled)
    setFullScreenCallUi(next)
    if (isCapacitorNative()) {
      syncNativeFullScreenCallUi(next)
    }
    toast.success(
      next
        ? 'Full-screen incoming call UI enabled'
        : 'Notification-only incoming call alerts enabled'
    )
  }

  const handleToggleLockScreenCall = (enabled) => {
    const next = setLockScreenCallEnabled(enabled)
    setLockScreenCall(next)
    if (isCapacitorNative() && !next) {
      // Only clear lock-screen window flags here; never expose the whole chat
      // UI over the lock screen while no incoming call is ringing.
      setNativeCallLockScreenMode(false)
    }
    toast.success(
      next
        ? 'Lock-screen incoming calls enabled'
        : 'Lock-screen incoming calls disabled'
    )
  }

  const handleToggleDoodle = (enabled) => {
    setShowDoodle(enabled)
    try { localStorage.setItem('jdlx_chat_doodle', String(enabled)) } catch {}
  }

  const handleToggleQuitMode = (enabled) => {
    const next = setQuitModeEnabled(enabled)
    setQuitMode(next)
    triggerHaptic('light')
    toast(
      next ? '🚪 Quit Mode Enabled' : 'Quit Mode Disabled',
      {
        icon: next ? '🚪' : '🔙',
        duration: 2500,
        style: {
          background: '#18181b',
          color: '#facc15',
          border: '1px solid rgba(250, 204, 21, 0.4)',
          fontWeight: '600',
          fontSize: '12px',
        }
      }
    )
  }

  // App Lock settings flows. Enabling with no PIN yet opens the setup
  // modal; disabling always requires the current PIN (disable modal).
  const handleToggleAppLock = (enabled) => {
    triggerHaptic('light')
    if (enabled) {
      if (!hasAppLockPin()) {
        setAppLockPinModalMode('setup')
        return
      }
      setAppLockEnabled(true)
      toast.success('App Lock enabled')
      return
    }
    setAppLockPinModalMode('disable')
  }

  const handleToggleAppLockBiometric = async (enabled) => {
    triggerHaptic('light')
    if (!enabled) {
      setBiometricUnlockEnabled(false)
      setAppLockBiometricEnabled(false)
      toast.success('Fingerprint unlock disabled')
      return
    }
    const ok = await verifyBiometric('Enable fingerprint unlock for JDLX Chat')
    if (!ok) {
      toast.error('Fingerprint verification failed')
      return
    }
    setBiometricUnlockEnabled(true)
    setAppLockBiometricEnabled(true)
    toast.success('Fingerprint unlock enabled')
  }

  const handleToggleRoomScreenshotProtection = async (enabled, field = 'chat') => {
    if (!activeRoomId || roomProtectionBusy) return
    triggerHaptic('light')
    setRoomProtectionBusy(true)
    const res = await setRoomScreenshotProtection(activeRoomId, enabled, field)
    setRoomProtectionBusy(false)
    if (res?.success === false) {
      toast.error(res.error || 'Could not update screenshot protection')
    } else if (field === 'profile') {
      toast.success(
        enabled
          ? 'Profile screenshot protection ON — applies to both of you'
          : 'Profile screenshot protection OFF'
      )
    } else {
      toast.success(
        enabled
          ? 'Screenshot protection ON for this chat — applies to both of you'
          : 'Screenshot protection OFF for this chat'
      )
    }
  }

  // Screenshot & Screen Capture Protection across sensitive areas:
  // 1. Entire Chat workspace on Desktop & Mobile
  useScreenProtection('chat_app', Boolean(screenSecurity))
  // 2. Chat Conversation active room
  useScreenProtection('chat', Boolean((activeConversation || activeRoomId) && screenSecurity))
  // 3. Profile & Settings Drawer
  useScreenProtection('profile', Boolean(showProfileDrawer && screenSecurity))
  // 4. Friend / Contact Info Modal
  useScreenProtection('contact_profile', Boolean(showContactInfoModal && screenSecurity))
  // 5. Media & Avatar Lightbox
  const [downloadingPreview, setDownloadingPreview] = useState(false)
  useScreenProtection('lightbox', Boolean(selectedPreviewImage && screenSecurity))

  const handleAvatarSelect = async (e) => {
    const file = e.target.files?.[0]
    if (!file || isUploadingAvatar) return
    const userId = chatUser?.id
    setIsUploadingAvatar(true)
    try {
      const check = await validateChatUploadFile(file, { allowedKinds: ['image'] })
      if (!check.ok) {
        toast.error(check.error)
        return
      }
      const compressedAvatar = await compressAvatarImage(file)
      if (!sameId(useChatStore.getState().chatUser?.id, userId)) return
      const res = await uploadProfileAvatar(compressedAvatar)
      if (res.success) {
        toast.success('Profile avatar updated successfully!')
      } else {
        toast.error(res.error || 'Failed to upload avatar')
      }
    } catch (err) {
      toast.error(err.message || 'Error uploading avatar')
    } finally {
      setIsUploadingAvatar(false)
      if (avatarFileInputRef.current) avatarFileInputRef.current.value = ''
    }
  }

  const handleSaveProfile = async (e) => {
    e?.preventDefault?.()
    if (!editName.trim()) {
      toast.error('Full Name cannot be empty')
      return
    }
    setIsSavingProfile(true)
    try {
      const res = await updateChatProfile({
        name: editName.trim(),
        username: editUsername.trim() || '',
        bio: editBio.trim(),
        gender: editGender
      })
      if (res.success) {
        setUsernameError('')
        toast.success('Profile updated successfully!')
      } else {
        toast.error(res.error || 'Failed to update profile')
      }
    } catch (err) {
      toast.error(err.message || 'Error updating profile')
    } finally {
      setIsSavingProfile(false)
    }
  }

  const handleCopyPublicKey = async () => {
    const key = String(identityPublicKey || chatUser?.public_key || '')
    if (!key) {
      toast.error('No ECDH public key available to copy yet')
      return
    }
    const copied = await copyTextToClipboard(key)
    if (copied) toast.success('Device fingerprint copied to clipboard!')
    else toast.error('Could not copy to clipboard')
  }

  const handleRefreshEncryptionKeys = useCallback(async () => {
    if (isRefreshingKeys) return
    setIsRefreshingKeys(true)
    triggerHaptic('light')
    try {
      const res = await refreshEncryptionKeys(activeConversation?.id || activeRoomId)
      if (res?.status === 'ready') {
        toast.success('Encryption keys updated — messaging unlocked.')
      } else if (res?.status === 'pin_required') {
        openRecoverySetup()
        toast('Enter your Recovery PIN to unlock end-to-end encryption.')
      } else if (res?.status === 'missing_peer_key') {
        const name = res.contactName || 'This contact'
        toast(`${name} hasn't opened JDLX Chat since end-to-end encryption v2 was enabled, so their public key isn't on the server yet.`, { duration: 4500 })
      } else if (res?.status === 'error') {
        toast.error(res.error || 'Could not reach server to refresh encryption keys.')
      } else {
        toast.error(res?.policy?.warning || 'Encryption key is still unavailable.')
      }
    } finally {
      setIsRefreshingKeys(false)
    }
  }, [isRefreshingKeys, refreshEncryptionKeys, activeConversation?.id, activeRoomId, openRecoverySetup])

  const toggleFullscreen = useCallback(() => {
    try {
      if (!document.fullscreenElement) {
        document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {})
      } else {
        document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {})
      }
    } catch {}
  }, [])

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement))
    document.addEventListener('fullscreenchange', onFsChange)
    return () => document.removeEventListener('fullscreenchange', onFsChange)
  }, [])

  const openLightbox = useCallback((url, imagesList = [], initialIndex = 0) => {
    isClosingPreviewRef.current = false
    setIsClosingPreview(false)
    const list = imagesList && imagesList.length > 0
      ? imagesList
      : [{ url, id: 'single', caption: '' }]
    const validIndex = initialIndex >= 0 && initialIndex < list.length ? initialIndex : 0
    setPreviewImages(list)
    setPreviewIndex(validIndex)
    setPreviewImageFailed(false)
    setSelectedPreviewImage(url || list[validIndex]?.url)
    setPreviewZoom(1)
    setPreviewRotation(0)
    setPanOffset({ x: 0, y: 0 })
  }, [])

  const handleClosePreview = useCallback(() => {
    if (isClosingPreviewRef.current) return
    isClosingPreviewRef.current = true
    setIsClosingPreview(true)
    setTimeout(() => {
      setSelectedPreviewImage(null)
      setPreviewImageFailed(false)
      setPreviewImages([])
      setPreviewIndex(0)
      setPreviewZoom(1)
      setPreviewRotation(0)
      setPanOffset({ x: 0, y: 0 })
      setIsClosingPreview(false)
      isClosingPreviewRef.current = false
      if (document.fullscreenElement) {
        try { document.exitFullscreen().catch(() => {}) } catch {}
      }
    }, 250)
  }, [])

  // Mirror the lightbox state in refs so navigation never has to call a setter
  // from inside another setter's updater (React may run those twice in
  // StrictMode and the nested update can point at a stale list/index).
  const previewImagesRef = useRef(previewImages)
  const previewIndexRef = useRef(previewIndex)
  useEffect(() => { previewImagesRef.current = previewImages }, [previewImages])
  useEffect(() => { previewIndexRef.current = previewIndex }, [previewIndex])

  const showPreviewAt = useCallback((nextIndex) => {
    const list = previewImagesRef.current
    if (!list || nextIndex < 0 || nextIndex >= list.length) return
    previewIndexRef.current = nextIndex
    setPreviewIndex(nextIndex)
    setPreviewImageFailed(false)
    setSelectedPreviewImage(list[nextIndex]?.url)
    setPreviewZoom(1)
    setPreviewRotation(0)
    setPanOffset({ x: 0, y: 0 })
  }, [])

  const handleNextPreview = useCallback(() => {
    const list = previewImagesRef.current
    if (!list || list.length <= 1) return
    showPreviewAt((previewIndexRef.current + 1) % list.length)
  }, [showPreviewAt])

  const handlePrevPreview = useCallback(() => {
    const list = previewImagesRef.current
    if (!list || list.length <= 1) return
    showPreviewAt((previewIndexRef.current - 1 + list.length) % list.length)
  }, [showPreviewAt])

  const handleJumpToPreview = useCallback((idx) => {
    showPreviewAt(idx)
  }, [showPreviewAt])

  const pendingDownloads = useRef(new Set())
  const handleDownloadMedia = useCallback(async (url, customName = '', fallbackPrefix = 'JDLX_Photo', fallbackUrl = '', message = null) => {
    // Screenshot protection blocks screen CAPTURE (FLAG_SECURE + blank shield
    // + attempt alerts) but never blocks saving media through the app:
    // downloading a photo the user can already see is a legitimate action,
    // so it stays available in protected chats too.
    void roomScreenshotProtectedRef
    if (!url && !fallbackUrl && !message?.media_url) return
    const key = message?.media_url || url || fallbackUrl
    if (pendingDownloads.current.has(key)) return
    pendingDownloads.current.add(key)
    setDownloadingPreview(true)
    const isGenericPhoto = !customName && fallbackPrefix === 'JDLX_Photo'
    const toastId = toast.loading(isGenericPhoto ? 'Downloading photo...' : 'Downloading file...')
    try {
      let result
      if (message && isEncryptedMediaMessage(message)) {
        const state = useChatStore.getState()
        const blob = (message._fromHistory && message._fileType)
          ? await readHistoryFile(state.chatUser?.id, message, state.identityKeypair)
          : await getOrDecryptMediaBlob(
              message,
              getChatPhotoCandidates(message.media_url),
              { roomId: message.room_id }
            )
        result = await saveBlobCrossPlatform({
          blob,
          filename: customName || message._encMedia?.name || fallbackPrefix,
          mimeType: blob.type || message._encMedia?.mime || '',
        })
      } else {
        result = await downloadMediaUrl({ url: url || fallbackUrl, customName, fallbackPrefix, fallbackUrl })
      }
      if (result?.ok) {
        if (result.method === 'web_share' || result.method === 'native_share' || result.savedTo === 'shared') {
          // The receiving app owns the final save and does not report it back.
          toast.dismiss(toastId)
        } else {
          let successText = 'Download started'
          if (result.method === 'web_picker') successText = 'Saved to the selected folder'
          else if (result.method === 'external_tab') successText = 'Opened in browser'
          else if (!result.queued && result.savedTo === 'gallery') successText = 'Saved to Gallery (JDLX Chat folder)'
          else if (!result.queued && result.savedTo === 'app') successText = 'Saved inside JDLX Chat'
          else if (!result.queued && result.savedTo === 'downloads') successText = 'Saved to Downloads'
          toast.success(successText, { id: toastId })
        }
      } else if (result?.cancelled) {
        toast.dismiss(toastId)
      } else {
        toast.error(result?.error || 'Could not download file', { id: toastId })
      }
    } catch (err) {
      console.warn('Download error:', err)
      toast.error('Could not download file', { id: toastId })
    } finally {
      pendingDownloads.current.delete(key)
      setDownloadingPreview(pendingDownloads.current.size > 0)
    }
  }, [])

  const handleCopyMedia = useCallback(async (url, message = null) => {
    const isEncrypted = Boolean(message && isEncryptedMediaMessage(message))
    if (!url && !isEncrypted) return false
    const resolvedCopyUrl = (isEncrypted && message?._encMedia?.keyB64)
      ? (getCachedEncryptedMediaUrl(message) || url)
      : url
    const candidates = isEncrypted && /^(blob|data):/i.test(resolvedCopyUrl || '')
      ? [resolvedCopyUrl]
      : buildDownloadFetchCandidates(resolvedCopyUrl, mediaProxyUrl(resolvedCopyUrl))
    try {
      if (navigator.clipboard && window.ClipboardItem) {
        let fetchedBlob = null
        if (isEncrypted && message?._encMedia?.keyB64 && !/^(blob|data):/i.test(resolvedCopyUrl || '')) {
          try {
            fetchedBlob = await getOrDecryptMediaBlob(
              message,
              getChatPhotoCandidates(message.media_url),
              { roomId: message.room_id }
            )
          } catch {}
        }
        if (!fetchedBlob) {
          for (const candidate of candidates) {
            if (!candidate) continue
            try {
              const isLocal = /^(blob|data):/i.test(candidate)
              const res = await fetch(candidate, isLocal ? undefined : { mode: 'cors', credentials: 'omit' })
              if (!res.ok) continue
              const ct = res.headers?.get?.('content-type') || ''
              const b = await res.blob()
              if (isValidDownloadedBlob(b, ct)) {
                fetchedBlob = b
                break
              }
            } catch {}
          }
        }
        if (fetchedBlob) {
          let clipboardBlob = fetchedBlob
          // ClipboardItem in desktop browsers reliably accepts image/png.
          if (fetchedBlob.type && fetchedBlob.type !== 'image/png' && fetchedBlob.type.startsWith('image/')) {
            try {
              const objUrl = URL.createObjectURL(fetchedBlob)
              try {
                const img = await new Promise((resolve, reject) => {
                  const el = new window.Image()
                  el.onload = () => resolve(el)
                  el.onerror = reject
                  el.src = objUrl
                })
                const canvas = document.createElement('canvas')
                canvas.width = img.naturalWidth || img.width
                canvas.height = img.naturalHeight || img.height
                const ctx = canvas.getContext('2d')
                ctx?.drawImage(img, 0, 0)
                const pngBlob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
                if (pngBlob) clipboardBlob = pngBlob
              } finally {
                URL.revokeObjectURL(objUrl)
              }
            } catch {
              /* fall back to original blob type */
            }
          }
          await navigator.clipboard.write([
            new ClipboardItem({ [clipboardBlob.type || 'image/png']: clipboardBlob })
          ])
          toast.success('Image copied to clipboard!')
          return true
        }
      }
      if (isEncrypted) {
        toast.error('Could not copy encrypted image')
        return false
      }
      const copied = await copyTextToClipboard(url)
      if (copied) toast.success('Image link copied!')
      else toast.error('Could not copy image')
      return Boolean(copied)
    } catch {
      if (isEncrypted) {
        toast.error('Could not copy encrypted image')
        return false
      }
      const copied = await copyTextToClipboard(url)
      if (copied) toast.success('Image link copied!')
      else toast.error('Could not copy image')
      return Boolean(copied)
    }
  }, [])

  // Forward message: target-chat picker for text and media messages. The picked
  // message is re-sent as a fresh message via sendRoomMessage (which re-encrypts
  // text for the target room), so no existing send/reply flow is touched.
  const [forwardMessage, setForwardMessage] = useState(null)
  const [forwardSearch, setForwardSearch] = useState('')
  const [forwardingToId, setForwardingToId] = useState(null)

  // Lightbox keyboard controls: ESC, Arrows, +, -, 0, R, F, D, C
  useEffect(() => {
    if (!selectedPreviewImage || forwardMessage) return undefined
    const handleKeyDown = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      const target = e.target
      if (
        target instanceof Element &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return
      }
      const currentPreview = previewImagesRef.current?.[previewIndexRef.current]
      const isAvatar = Boolean(
        currentPreview?.is_avatar ||
        currentPreview?.id === 'avatar' ||
        currentPreview?.id === 'contact-avatar' ||
        currentPreview?.id === 'my-avatar' ||
        currentPreview?.title === 'Profile Photo' ||
        (activeConversation?.contact_avatar && currentPreview?.url === resolveMediaUrl(activeConversation.contact_avatar)) ||
        (chatUser?.profile_image && currentPreview?.url === resolveMediaUrl(chatUser.profile_image))
      )
      if (e.key === 'Escape') {
        handleClosePreview()
      } else if (e.key === 'ArrowRight') {
        handleNextPreview()
      } else if (e.key === 'ArrowLeft') {
        handlePrevPreview()
      } else if (e.key === '+' || e.key === '=') {
        setPreviewZoom((z) => Math.min(3.5, +(z + 0.5).toFixed(1)))
      } else if (e.key === '-') {
        setPreviewZoom((z) => {
          const next = Math.max(1, +(z - 0.5).toFixed(1))
          if (next === 1) setPanOffset({ x: 0, y: 0 })
          return next
        })
      } else if (e.key === '0') {
        setPreviewZoom(1)
        setPanOffset({ x: 0, y: 0 })
        setPreviewRotation(0)
      } else if (e.key === 'r' || e.key === 'R') {
        if (!previewImageFailed) setPreviewRotation((r) => (r + 90) % 360)
      } else if (e.key === 'f' || e.key === 'F') {
        toggleFullscreen()
      } else if ((e.key === 'd' || e.key === 'D') && !isAvatar && !previewImageFailed) {
        const currentItem = previewImagesRef.current?.[previewIndexRef.current]
        const fallback = currentItem?.remote_url || (currentItem?.url !== selectedPreviewImage ? currentItem?.url : '')
        handleDownloadMedia(
          selectedPreviewImage,
          currentItem?.message?._encMedia?.name || '',
          'JDLX_Photo',
          fallback || '',
          currentItem?.message || null
        )
      } else if ((e.key === 'c' || e.key === 'C') && !isAvatar && !previewImageFailed) {
        const currentItem = previewImagesRef.current?.[previewIndexRef.current]
        handleCopyMedia(selectedPreviewImage, currentItem?.message || null)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [
    selectedPreviewImage,
    forwardMessage,
    previewImageFailed,
    activeConversation?.contact_avatar,
    chatUser?.profile_image,
    handleClosePreview,
    handleNextPreview,
    handlePrevPreview,
    toggleFullscreen,
    handleDownloadMedia,
    handleCopyMedia,
  ])

  const [showMenu, setShowMenu] = useState(false)
  const [showReportModal, setShowReportModal] = useState(false)
  const [reportReason, setReportReason] = useState('spam')
  const [reportDetails, setReportDetails] = useState('')
  // Messenger actions: reply/quote, edit and floating per-message action menu (WhatsApp style)
  const [replyTo, setReplyTo] = useState(null)
  const [actionMessage, setActionMessage] = useState(null)
  const [actionMessageAnchor, setActionMessageAnchor] = useState(null)
  const [editingId, setEditingId] = useState(null)

  const handleOpenActionMenu = useCallback((msg, rect = null) => {
    setActionMessage(msg)
    setActionMessageAnchor(rect)
  }, [])

  const handleCloseActionMenu = useCallback(() => {
    setActionMessage(null)
    setActionMessageAnchor(null)
  }, [])

  // Search state inside Add Friend modal
  const [globalSearchQuery, setGlobalSearchQuery] = useState('')
  const [globalSearchResults, setGlobalSearchResults] = useState([])
  const [searchingGlobal, setSearchingGlobal] = useState(false)
  const [requestActionLoading, setRequestActionLoading] = useState(null)

  // Messaging state & unsent drafts per room (persisted in encrypted per-user IndexedDB vault)
  const [inputText, setInputText] = useState('')
  const [drafts, setDrafts] = useState({})
  const [draftRecovery] = useState(createDraftRecovery)
  const composerOwner = useRef({ userId: chatUser?.id, roomId: activeRoomId })

  useEffect(() => {
    const uid = chatUser?.id || null
    const identityKey = identityKeypair?.publicKeyB64 || ''
    const prevUid = activeVaultRef.current.uid
    const prevIdentityKey = activeVaultRef.current.identityKey
    activeVaultRef.current = { uid, identity: identityKeypair || null, identityKey }

    const userChanged = !uid || (prevUid && !sameId(prevUid, uid))
    const keyChanged = Boolean(prevIdentityKey && identityKey && prevIdentityKey !== identityKey)

    if (userChanged || keyChanged) {
      draftRecovery.clear()
      contactVaultStatusRef.current = { uid, identityKey, status: 'idle' }
      localVaultEditsRef.current = {
        contact_custom: { set: {}, deleted: new Set() },
        starred: { set: {}, deleted: new Set() },
        drafts: { set: {}, deleted: new Set() },
      }
      if (draftPersistTimerRef.current) {
        clearTimeout(draftPersistTimerRef.current)
        draftPersistTimerRef.current = null
      }
      contactCustomDataRef.current = {}
      Promise.resolve().then(() => {
        setContactCustomData({})
        setLoadedContactOwner(null)
        setStarredMessages({})
        setDrafts({})
      })
    }

    if (!uid || !identityKeypair?.privateKey) return undefined
    let cancelled = false
    let retryTimer = null
    let attempt = 0
    const RETRY_DELAYS = [500, 1500, 3500]

    const applyVaultMerge = (loaded, editLog) => {
      const merged = { ...(loaded || {}), ...(editLog?.set || {}) }
      editLog?.deleted?.forEach((k) => { delete merged[k] })
      return merged
    }

    const loadVault = () => {
      if (cancelled) return
      if (contactVaultStatusRef.current.status !== 'ready' || !sameId(contactVaultStatusRef.current.uid, uid) || contactVaultStatusRef.current.identityKey !== identityKey) {
        contactVaultStatusRef.current = { uid, identityKey, status: 'loading' }
      }
      Promise.all([
        readEncryptedVaultEntryDetailed(uid, identityKeypair, 'contact_custom'),
        readEncryptedVaultEntryDetailed(uid, identityKeypair, 'starred'),
        readEncryptedVaultEntryDetailed(uid, identityKeypair, 'drafts'),
      ]).then(([customRes, starredRes, draftsRes]) => {
        if (cancelled) return
        const edits = localVaultEditsRef.current
        let shouldRetry = false

        if (customRes.status === 'ok' || customRes.status === 'missing') {
          const mergedCustom = applyVaultMerge(customRes.data, edits.contact_custom)
          contactVaultStatusRef.current = { uid, identityKey, status: 'ready' }
          contactCustomDataRef.current = mergedCustom
          setContactCustomData(mergedCustom)
          setLoadedContactOwner(uid)
          // Persist immediately if edits occurred before IndexedDB unlocked/hydrated.
          if (Object.keys(edits.contact_custom.set).length > 0 || edits.contact_custom.deleted.size > 0) {
            writeEncryptedVaultEntry(uid, identityKeypair, 'contact_custom', mergedCustom).catch(() => {})
          }
        } else if (customRes.status === 'error') {
          contactVaultStatusRef.current = { uid, identityKey, status: 'error' }
          shouldRetry = true
        } else {
          // decrypt_failed or locked: keep existing encrypted record intact on disk.
          contactVaultStatusRef.current = { uid, identityKey, status: customRes.status }
        }

        if (starredRes.status === 'ok' || starredRes.status === 'missing') {
          const mergedStarred = applyVaultMerge(starredRes.data, edits.starred)
          setStarredMessages(mergedStarred)
          if (Object.keys(edits.starred.set).length > 0 || edits.starred.deleted.size > 0) {
            writeEncryptedVaultEntry(uid, identityKeypair, 'starred', mergedStarred).catch(() => {})
          }
        } else if (starredRes.status === 'error') {
          shouldRetry = true
        }

        if (draftsRes.status === 'ok' || draftsRes.status === 'missing') {
          const mergedDrafts = applyVaultMerge(draftsRes.data, edits.drafts)
          setDrafts(mergedDrafts)
          if (Object.keys(edits.drafts.set).length > 0 || edits.drafts.deleted.size > 0) {
            writeEncryptedVaultEntry(uid, identityKeypair, 'drafts', mergedDrafts).catch(() => {})
          }
        } else if (draftsRes.status === 'error') {
          shouldRetry = true
        }

        if (shouldRetry && attempt < RETRY_DELAYS.length) {
          const delay = RETRY_DELAYS[attempt++]
          if (retryTimer) clearTimeout(retryTimer)
          retryTimer = setTimeout(loadVault, delay)
        }
      }).catch(() => {
        if (cancelled) return
        contactVaultStatusRef.current = { uid, identityKey, status: 'error' }
        if (attempt < RETRY_DELAYS.length) {
          const delay = RETRY_DELAYS[attempt++]
          if (retryTimer) clearTimeout(retryTimer)
          retryTimer = setTimeout(loadVault, delay)
        }
      })
    }

    loadVault()

    const handleResume = () => {
      if (typeof document !== 'undefined' && document.hidden) return
      if (contactVaultStatusRef.current.status === 'error') {
        attempt = 0
        loadVault()
      }
    }
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', handleResume)
    if (typeof window !== 'undefined') window.addEventListener('pageshow', handleResume)

    return () => {
      cancelled = true
      if (retryTimer) clearTimeout(retryTimer)
      if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', handleResume)
      if (typeof window !== 'undefined') window.removeEventListener('pageshow', handleResume)
    }
  }, [chatUser?.id, identityKeypair, draftRecovery])

  // Pinned conversation IDs in sidebar (account-scoped localStorage)
  const [pinnedRoomIds, setPinnedRoomIds] = useState(() => {
    const saved = readAccountPrefJson(
      typeof localStorage !== 'undefined' ? localStorage : null,
      ACCOUNT_SCOPED_PREF_BASES.pinnedRooms,
      chatUser?.id,
      []
    )
    return Array.isArray(saved) ? saved : []
  })

  // Reload per-account UI preferences when the signed-in user switches accounts.
  useEffect(() => {
    const uid = chatUser?.id
    const storage = typeof localStorage !== 'undefined' ? localStorage : null
    if (!uid || !storage) return
    const nextPinned = readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.pinnedRooms, uid, [])
    const nextMuted = readMutedRoomsPref(storage, uid)
    const nextDisSettings = readSanitizedDisappearingSettings(storage, uid)
    const nextDisBaselines = readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.disappearingBaselines, uid, {})
    const nextVerified = readAccountPrefJson(storage, ACCOUNT_SCOPED_PREF_BASES.verifiedContacts, uid, {})
    const nextHidden = readHiddenRoomsPref(storage, uid)
    const nextDeleted = readDeletedRoomsPref(storage, uid)
    Promise.resolve().then(() => {
      setPinnedRoomIds(Array.isArray(nextPinned) ? nextPinned : [])
      setMutedRooms(nextMuted)
      setDisappearingSettings(nextDisSettings)
      setDisappearingBaselines(nextDisBaselines && typeof nextDisBaselines === 'object' && !Array.isArray(nextDisBaselines) ? nextDisBaselines : {})
      setVerifiedContacts(nextVerified && typeof nextVerified === 'object' && !Array.isArray(nextVerified) ? nextVerified : {})
      hiddenRoomIdsRef.current = Array.isArray(nextHidden) ? nextHidden : []
      setHiddenRoomIds(Array.isArray(nextHidden) ? nextHidden : [])
      deletedRoomsRef.current = nextDeleted && typeof nextDeleted === 'object' && !Array.isArray(nextDeleted) ? nextDeleted : {}
      setDeletedRooms(deletedRoomsRef.current)
    })
  }, [chatUser?.id])

  // Sync local drafts, starred messages, and seen timers whenever a room is cleared.
  useEffect(() => {
    const handleRoomCleared = (event) => {
      const { roomId: clearedRoomId, uid: eventUid } = event?.detail || {}
      if (!clearedRoomId || (eventUid && chatUser?.id && !sameId(eventUid, chatUser.id))) return
      clearNotices(clearedRoomId)
      draftRecovery.cancel(clearedRoomId)
      if (sameId(useChatStore.getState().activeRoomId, clearedRoomId)) {
        seenTimestampsRef.current.clear()
      }
      setDrafts((prev) => {
        if (!prev || !(clearedRoomId in prev)) return prev
        const next = { ...prev }
        delete next[clearedRoomId]
        delete localVaultEditsRef.current.drafts.set[clearedRoomId]
        localVaultEditsRef.current.drafts.deleted.add(String(clearedRoomId))
        const { uid, identity } = activeVaultRef.current
        if (uid && identity?.privateKey) {
          writeEncryptedVaultEntry(uid, identity, 'drafts', next).catch(() => {})
        }
        return next
      })
      setStarredMessages((prev) => {
        if (!prev) return prev
        let removedAny = false
        const next = { ...prev }
        const editLog = localVaultEditsRef.current.starred
        Object.entries(prev).forEach(([msgId, entry]) => {
          if (sameId(entry?.roomId, clearedRoomId)) {
            removedAny = true
            delete next[msgId]
            delete editLog.set[msgId]
            editLog.deleted.add(String(msgId))
          }
        })
        if (!removedAny) return prev
        const { uid, identity } = activeVaultRef.current
        if (uid && identity?.privateKey) {
          writeEncryptedVaultEntry(uid, identity, 'starred', next).catch(() => {})
        }
        return next
      })
    }
    window.addEventListener('jdlx:chat-room-cleared', handleRoomCleared)
    return () => window.removeEventListener('jdlx:chat-room-cleared', handleRoomCleared)
  }, [chatUser?.id, draftRecovery, clearNotices])

  // Hidden conversation IDs removed from chat list (persisted in localStorage).
  // Completely independent of friend / unfriend flow.
  const [hiddenRoomIds, setHiddenRoomIds] = useState(() => {
    const storage = typeof localStorage !== 'undefined' ? localStorage : null
    return readHiddenRoomsPref(storage, chatUser?.id)
  })

  const hiddenRoomIdsRef = useRef(hiddenRoomIds)
  hiddenRoomIdsRef.current = hiddenRoomIds

  const persistHiddenRoomIds = useCallback((next) => {
    const storage = typeof localStorage !== 'undefined' ? localStorage : null
    writeHiddenRoomsPref(storage, chatUser?.id, next)
  }, [chatUser?.id])

  // Deleted chats (WhatsApp-style Delete Chat): roomId -> deletion time.
  // Excluded from every list tab until a message newer than the deletion
  // resurrects the conversation (pruned in the effect below).
  const [deletedRooms, setDeletedRooms] = useState(() => {
    const storage = typeof localStorage !== 'undefined' ? localStorage : null
    return readDeletedRoomsPref(storage, chatUser?.id)
  })

  const deletedRoomsRef = useRef(deletedRooms)
  deletedRoomsRef.current = deletedRooms

  const persistDeletedRooms = useCallback((next) => {
    const storage = typeof localStorage !== 'undefined' ? localStorage : null
    writeDeletedRoomsPref(storage, chatUser?.id, next)
  }, [chatUser?.id])

  const isConversationDeleted = useCallback((c) => {
    if (!c?.id || isTeamSystemIdentity(c)) return false
    const at = deletedRooms[String(c.id)]
    if (!at) return false
    const lastMs = new Date(c.last_message_at || c.last_message_created_at || 0).getTime()
    return !(lastMs && lastMs > at)
  }, [deletedRooms])

  const markRoomDeleted = useCallback((roomId) => {
    if (!roomId || roomId === 'jdlx-team') return
    const next = { ...deletedRoomsRef.current, [String(roomId)]: Date.now() }
    deletedRoomsRef.current = next
    setDeletedRooms(next)
    persistDeletedRooms(next)
  }, [persistDeletedRooms])

  // Resurrect deleted chats when a newer message arrives in them.
  useEffect(() => {
    const entries = Object.entries(deletedRooms)
    if (entries.length === 0) return
    const staleRoomIds = entries.filter(([roomId, at]) => {
      const conv = (conversations || []).find((c) => sameId(c.id, roomId))
      if (!conv) return false
      const lastMs = new Date(conv.last_message_at || conv.last_message_created_at || 0).getTime()
      return lastMs && lastMs > at
    }).map(([roomId]) => roomId)
    if (staleRoomIds.length === 0) return
    const next = { ...deletedRooms }
    staleRoomIds.forEach((roomId) => { delete next[roomId] })
    deletedRoomsRef.current = next
    setDeletedRooms(next)
    persistDeletedRooms(next)
  }, [conversations, deletedRooms, persistDeletedRooms])

  // Thumb filter tabs for sidebar ('all' | 'unread' | 'pinned' | 'hidden')
  const [conversationTabFilter, setConversationTabFilter] = useState('all')

  const restoreHiddenRoom = useCallback((roomId) => {
    if (!roomId || roomId === 'jdlx-team') return false
    if (!hiddenRoomIdsRef.current.some((id) => sameId(id, roomId))) return false
    const next = hiddenRoomIdsRef.current.filter((id) => !sameId(id, roomId))
    hiddenRoomIdsRef.current = next
    setHiddenRoomIds(next)
    persistHiddenRoomIds(next)
    if (conversationTabFilter === 'hidden' && next.length === 0) {
      setConversationTabFilter('all')
    }
    const conv = (conversations || []).find((c) => sameId(c.id, roomId))
    const displayName = conv ? getContactDisplayName(conv) : 'Chat'
    toast.success(`${displayName} restored to chat list`, { icon: '📥', duration: 2200 })
    return true
  }, [conversations, getContactDisplayName, persistHiddenRoomIds, conversationTabFilter])

  const unhideAllHiddenConversations = useCallback(() => {
    const hiddenCount = hiddenRoomIdsRef.current.length
    if (hiddenCount === 0) return
    hiddenRoomIdsRef.current = []
    setHiddenRoomIds([])
    persistHiddenRoomIds([])
    setConversationTabFilter('all')
    toast.success(`${hiddenCount} chat${hiddenCount === 1 ? '' : 's'} restored to chat list`, { icon: '📥', duration: 2200 })
  }, [persistHiddenRoomIds])

  const hiddenConversations = useMemo(() => {
    const hiddenIds = hiddenRoomIdsRef.current
    return (conversations || []).filter((c) => !isTeamSystemIdentity(c) && hiddenIds.some((id) => sameId(id, c.id)) && !isConversationDeleted(c))
  }, [conversations, hiddenRoomIds, isConversationDeleted])

  const pinnedRoomIdsRef = useRef(pinnedRoomIds)
  pinnedRoomIdsRef.current = pinnedRoomIds

  const togglePinConversation = useCallback((e, roomId) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
    if (!roomId || roomId === 'jdlx-team') return
    const wasPinned = pinnedRoomIdsRef.current.some((id) => sameId(id, roomId))
    const next = wasPinned
      ? pinnedRoomIdsRef.current.filter((id) => !sameId(id, roomId))
      : [...pinnedRoomIdsRef.current, roomId]
    pinnedRoomIdsRef.current = next
    setPinnedRoomIds(next)
    writeAccountPrefJson(
      typeof localStorage !== 'undefined' ? localStorage : null,
      ACCOUNT_SCOPED_PREF_BASES.pinnedRooms,
      chatUser?.id,
      next
    )
    addNotice(roomId, wasPinned ? 'You unpinned this chat' : 'You pinned this chat')
    toast.success(wasPinned ? 'Chat unpinned' : 'Chat pinned to top', {
      icon: wasPinned ? '📌' : '⭐',
      duration: 2000
    })
  }, [chatUser?.id, addNotice])

  // Hide a conversation from the chat list. Does NOT delete messages, does NOT
  // touch the friend / unfriend relationship. Completely standalone option.
  const toggleHideConversationFromList = useCallback((e, roomId) => {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation()
    if (!roomId || roomId === 'jdlx-team') return
    const isHidden = hiddenRoomIdsRef.current.some((id) => sameId(id, roomId))
    const next = isHidden ? hiddenRoomIdsRef.current.filter((id) => !sameId(id, roomId)) : [...hiddenRoomIdsRef.current, roomId]
    hiddenRoomIdsRef.current = next
    setHiddenRoomIds(next)
    persistHiddenRoomIds(next)
    const conv = (conversations || []).find((c) => sameId(c.id, roomId))
    const displayName = conv ? getContactDisplayName(conv) : 'this chat'
    toast.success(isHidden ? 'Restored to chat list' : `Hidden from chat list: ${displayName}`, {
      icon: isHidden ? '📥' : '📤',
      duration: 2000
    })
  }, [conversations, getContactDisplayName, persistHiddenRoomIds])

  // Swiped-open conversation row ID (mobile swipe to reveal Pin/Clear)
  const [openSwipeId, setOpenSwipeId] = useState(null)

  // In-app confirmation sheet. window.confirm() blocks the JS thread, looks
  // broken in the installed PWA/TWA, and ignores dark mode + safe areas.
  const [confirmDialog, setConfirmDialog] = useState(null)
  const confirmDialogOptionsRef = useRef(null)
  const requestConfirm = useCallback((options) => {
    confirmDialogOptionsRef.current = options
    setConfirmDialog(options)
  }, [])
  // Plain close used by the dialog's own buttons (it invokes onCancel itself
  // for cancel paths, and onConfirm after onClose for the confirm path).
  const handleCloseConfirmDialog = useCallback(() => {
    confirmDialogOptionsRef.current = null
    setConfirmDialog(null)
  }, [])
  // Esc / hardware-Back close: also resolve promise-style dialogs as cancelled
  // so awaited confirmations (e.g. video compress) can never hang.
  const cancelConfirmDialog = useCallback(() => {
    const options = confirmDialogOptionsRef.current
    confirmDialogOptionsRef.current = null
    setConfirmDialog(null)
    options?.onCancel?.()
  }, [])

  // ── Group chat state/actions (member list, rename, add/remove, leave) ──
  useEffect(() => {
    if (!activeRoomId && !teamUpdatesOpen && mobileView === 'chat') {
      setMobileView('list')
      setShowContactInfoModal(false)
      setShowAddGroupMembers(false)
    }
  }, [activeRoomId, teamUpdatesOpen, mobileView])

  useEffect(() => {
    setShowPollSheet(false)
    setViewOnceMsg(null)
    setVideoSendModal(null)
  }, [activeRoomId])

  useEffect(() => {
    if (!showContactInfoModal) {
      setIsEditingGroupName(false)
      setIsEditingGroupDescription(false)
      setShowAddGroupMembers(false)
      setMemberQuery('')
      setAdminsOnly(false)
      setFocusGroupPoll(false)
      setFocusDirectPoll(false)
    }
  }, [showContactInfoModal])
  useEffect(() => { setFriendQuery('') }, [showCreateGroupModal, showAddGroupMembers])

  const groupMemberIdSet = useMemo(() => new Set(
    (groupDetails?.members || []).map((m) => Number(m.id))
  ), [groupDetails])

  const addableGroupFriends = useMemo(() => (
    filterSelectableGroupFriends(friends, chatUser?.id).filter((f) => {
      const id = Number(f.friend_id ?? f.id)
      return Number.isFinite(id) && !groupMemberIdSet.has(id)
    })
  ), [friends, groupMemberIdSet, chatUser?.id])

  useEffect(() => {
    if (!showCreateGroupModal) {
      setNewGroupError(null)
    }
  }, [showCreateGroupModal])

  const selectableGroupFriends = useMemo(
    () => filterSelectableGroupFriends(friends, chatUser?.id),
    [friends, chatUser?.id]
  )

  const visibleAddFriends = useMemo(() => showAddGroupMembers
    ? searchGroupPeople(addableGroupFriends, friendQuery) : [], [showAddGroupMembers, addableGroupFriends, friendQuery])
  const visibleCreateFriends = useMemo(() => showCreateGroupModal
    ? searchGroupPeople(selectableGroupFriends, friendQuery) : [], [showCreateGroupModal, selectableGroupFriends, friendQuery])

  const newGroupValidation = useMemo(
    () => validateCreateGroupInput({
      name: newGroupName,
      memberIds: newGroupMemberIds,
      myId: chatUser?.id,
    }),
    [newGroupName, newGroupMemberIds, chatUser?.id]
  )

  const toggleNewGroupMember = (userId) => {
    const id = Number(userId)
    if (!Number.isFinite(id)) return
    setNewGroupError((prev) => (prev?.field === 'members' ? null : prev))
    setNewGroupMemberIds((prev) => (
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    ))
  }

  const handleCreateGroup = async () => {
    if (creatingGroup) return
    const check = validateCreateGroupInput({
      name: newGroupName,
      memberIds: newGroupMemberIds,
      myId: chatUser?.id,
    })
    if (!check.valid) {
      triggerHaptic('light')
      setNewGroupError({ field: check.field, message: check.error })
      toast.error(check.error)
      if (check.field === 'name') {
        newGroupNameInputRef.current?.focus?.()
      }
      return
    }
    setNewGroupError(null)
    triggerHaptic('light')
    setCreatingGroup(true)
    const res = await createGroup({ name: check.name, memberIds: check.memberIds })
    setCreatingGroup(false)
    if (!res.success) {
      toast.error(res.error || 'Could not create the group')
      return
    }
    toast.success('Group created')
    setShowCreateGroupModal(false)
    setNewGroupName('')
    setNewGroupMemberIds([])
    setNewGroupError(null)
    setMobileView('chat')
  }

  const handleRenameGroup = async () => {
    if (!activeRoomId || groupActionBusy) return
    const title = groupNameDraft.trim()
    if (title.length < 2) {
      toast.error('Group name must be at least 2 characters')
      return
    }
    setGroupActionBusy(true)
    const res = await renameGroup(activeRoomId, title)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not rename the group')
      return
    }
    setIsEditingGroupName(false)
    toast.success('Group renamed')
    refreshGroupDetails(activeRoomId)
  }

  const handleAddGroupMembers = async () => {
    if (!activeRoomId || groupActionBusy) return
    if (addGroupMemberIds.length > availablePlaces) {
      toast.error('This group can have up to 50 members')
      return
    }
    if (!addGroupMemberIds.length) {
      toast.error('Select at least one friend to add')
      return
    }
    setGroupActionBusy(true)
    const res = await addGroupMembers(activeRoomId, addGroupMemberIds)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not add members')
      return
    }
    setShowAddGroupMembers(false)
    setAddGroupMemberIds([])
    toast.success('Members added')
    refreshGroupDetails(activeRoomId)
  }

  const handleGroupAvatarChange = async (event) => {
    // Picker returned, app foreground: clear any blur shield it triggered.
    dismissShield()
    const file = event.target.files?.[0]
    if (!file || !activeRoomId) return
    const check = await validateChatUploadFile(file, { allowedKinds: ['image'] })
    if (!check.ok) {
      toast.error(check.error)
      if (groupAvatarInputRef.current) groupAvatarInputRef.current.value = ''
      return
    }
    setIsUploadingGroupAvatar(true)
    try {
      const compressedAvatar = await compressAvatarImage(file)
      const res = await uploadGroupAvatar(activeRoomId, compressedAvatar)
      if (res.success) {
        refreshGroupDetails()
        toast.success('Group picture updated')
      } else {
        toast.error(res.error || 'Failed to upload the group picture')
      }
    } catch (err) {
      toast.error(err.message || 'Error uploading the group picture')
    } finally {
      setIsUploadingGroupAvatar(false)
      if (groupAvatarInputRef.current) groupAvatarInputRef.current.value = ''
    }
  }

  const handleToggleGroupMemberRole = async (member) => {
    if (!activeRoomId || !member?.id || groupActionBusy) return
    const nextRole = (member.role || 'member') === 'admin' ? 'member' : 'admin'
    setGroupActionBusy(true)
    const res = await setGroupMemberRole(activeRoomId, member.id, nextRole)
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not update the member role')
      return
    }
    refreshGroupDetails()
    toast.success(
      nextRole === 'admin'
        ? `${member.name || member.username || 'Member'} is now an admin`
        : 'Admin rights removed'
    )
  }

  const handleRemoveGroupMember = (member) => {
    if (!activeRoomId || !member?.id) return
    const memberName = member.name || member.username || 'this member'
    triggerHaptic('medium')
    requestConfirm({
      title: 'Remove member?',
      message: `Remove ${memberName} from this group? They will lose access to the group chat.`,
      confirmLabel: 'Remove',
      destructive: true,
      icon: 'trash',
      onConfirm: async () => {
        setGroupActionBusy(true)
        const res = await removeGroupMember(activeRoomId, member.id)
        setGroupActionBusy(false)
        if (!res.success) {
          toast.error(res.error || 'Could not remove the member')
          return
        }
        toast.success('Member removed')
        refreshGroupDetails(activeRoomId)
      }
    })
  }

  const handleSaveGroupDescription = async () => {
    if (!activeRoomId || groupActionBusy) return
    const description = groupDescriptionDraft.trim()
    if (description.length > 512) {
      toast.error('Group description must be 512 characters or less')
      return
    }
    setGroupActionBusy(true)
    const res = await updateGroupSettings(activeRoomId, { description })
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not update group description')
      return
    }
    refreshGroupDetails()
    setIsEditingGroupDescription(false)
    toast.success('Group description updated')
  }

  const handleToggleGroupSetting = async (key, value) => {
    if (!activeRoomId || groupActionBusy) return
    if (key !== 'only_admins_post' && key !== 'members_can_add') return
    setGroupActionBusy(true)
    const res = await updateGroupSettings(activeRoomId, { [key]: Boolean(value) })
    setGroupActionBusy(false)
    if (!res.success) {
      toast.error(res.error || 'Could not update group settings')
      return
    }
    refreshGroupDetails()
    if (key === 'only_admins_post') {
      toast.success(value ? 'Only admins can send messages now' : 'All members can send messages now')
    } else if (key === 'members_can_add') {
      toast.success(value ? 'Members can add people now' : 'Only admins can add people now')
    }
  }

  const activeGroupCanAddMembers = Boolean(activeGroupIsAdmin || groupPermissions?.members_can_add)
  const activeGroupSettings = {
    description: groupDetails?.description ?? activeConversation?.description ?? '',
    only_admins_post: Boolean(groupDetails?.only_admins_post ?? activeConversation?.only_admins_post),
    members_can_add: Boolean(groupDetails?.members_can_add ?? activeConversation?.members_can_add),
  }
  const activeGroupMembers = groupDetails?.members || []
  const activeGroupMemberCount = groupDetails?.member_count ?? activeConversation?.member_count ?? activeGroupMembers.length
  const availablePlaces = Math.max(0, 50 - activeGroupMemberCount)
  const groupTags = useMemo(() => new Map((groupDetails?.members || []).map(member =>
    [String(member.id), member.member_tag])), [groupDetails?.members])
  const otherOnlineCount = activeGroupMembers.filter(m => m.is_online && !sameId(m.id, chatUser?.id)).length
  const visibleGroupMembers = searchGroupPeople(activeGroupMembers, memberQuery, adminsOnly)
  const confirmMemberRole = member => {
    const demote = member.role === 'admin'
    const name = member.name || member.username || 'this member'
    requestConfirm({
      title: demote ? 'Remove admin rights?' : 'Make admin?',
      message: demote ? name + ' will stay in the group as a member.' : name + ' will be able to manage members and group settings.',
      confirmLabel: demote ? 'Remove rights' : 'Make admin',
      destructive: demote,
      onConfirm: () => handleToggleGroupMemberRole(member),
    })
  }
  const transferOwnership = member => requestConfirm({
    title: 'Transfer group ownership?',
    message: (member.name || member.username) + ' will own this group. You will stay an admin. Only the new owner can transfer it back.',
    destructive: true, confirmLabel: 'Transfer',
    onConfirm: async () => {
      if (await groupAction({ action: 'transfer', user_id: Number(member.id) })) toast.success('Group ownership transferred')
    },
  })

  const handleLeaveGroup = () => {
    if (!activeRoomId || groupActionBusy) return
    triggerHaptic('medium')
    requestConfirm({
      title: 'Leave group?',
      message: 'You will stop receiving messages from this group. This cannot be undone.',
      confirmLabel: 'Leave',
      destructive: true,
      icon: 'trash',
      onConfirm: async () => {
        setGroupActionBusy(true)
        const res = await leaveGroup(activeRoomId)
        setGroupActionBusy(false)
        if (!res.success) {
          toast.error(res.error || 'Could not leave the group')
          return
        }
        setShowContactInfoModal(false)
        setMobileView('list')
        toast.success('You left the group')
      }
    })
  }

  // Every modal gets initial focus, a Tab trap, Escape-to-close and focus
  // restoration. The hook only closes the top-most sheet, so Cancel in the
  // confirm sheet does not also dismiss the profile underneath it.
  const contactDialogRef = useDialogA11y(showContactInfoModal, () => setShowContactInfoModal(false))
  const pollDialogRef = useDialogA11y(showPollSheet, () => setShowPollSheet(false))
  const createGroupDialogRef = useDialogA11y(showCreateGroupModal, () => setShowCreateGroupModal(false))
  const addGroupMembersDialogRef = useDialogA11y(showAddGroupMembers, () => setShowAddGroupMembers(false))
  const confirmDialogRef = useDialogA11y(Boolean(confirmDialog), cancelConfirmDialog)
  const addFriendDialogRef = useDialogA11y(showAddFriendModal, () => {
    setShowAddFriendModal(false)
    setGlobalSearchQuery('')
    setGlobalSearchResults([])
  }, 'input[type="search"], input[placeholder^="Search by @username"]')
  const profileDialogRef = useDialogA11y(showProfileDrawer, () => setShowProfileDrawer(false))
  const manageStorageDialogRef = useDialogA11y(showManageStorageModal, () => setShowManageStorageModal(false))
  const notificationsDialogRef = useDialogA11y(showNotificationsDrawer, () => setShowNotificationsDrawer(false))
  const notificationSettingsDialogRef = useDialogA11y(showNotificationSettings, () => setShowNotificationSettings(false))
  const fullScreenPromptDialogRef = useDialogA11y(showFullScreenPromptModal, () => setShowFullScreenPromptModal(false))
  const reportDialogRef = useDialogA11y(showReportModal, () => setShowReportModal(false))
  const forwardDialogRef = useDialogA11y(Boolean(forwardMessage), () => {
    setForwardMessage(null)
    setForwardSearch('')
  })
  const imageSendDialogRef = useDialogA11y(
    Boolean(imageSendModal?.items?.length),
    () => handleRequestCloseImageSendModal(),
    'input[data-image-caption-input="true"], input[placeholder="Add a caption..."]'
  )
  const lightboxDialogRef = useDialogA11y(Boolean(selectedPreviewImage), () => handleClosePreview())
  const safetyDialogRef = useDialogA11y(showSafetyVerificationModal, () => setShowSafetyVerificationModal(false))
  const disappearingDialogRef = useDialogA11y(showDisappearingModal, () => setShowDisappearingModal(false))
  const pwaDialogRef = useDialogA11y(showPwaInstallModal, () => setShowPwaInstallModal(false))

  const openClearConversationConfirm = useCallback((roomId, displayName, { onSuccess, deleteFromList = false, errorMessage = 'Could not clear conversation', title = 'Clear conversation?', message, confirmLabel = 'Clear', successMessage = 'Conversation cleared' } = {}) => {
    if (!roomId || roomId === 'jdlx-team') return
    requestConfirm({
      title,
      message: message || (displayName
        ? `Clear all messages in chat with ${displayName}? This cannot be undone.`
        : 'Clear all messages in this conversation? This cannot be undone.'),
      confirmLabel,
      destructive: true,
      icon: 'trash',
      checkboxLabel: 'Also delete saved Memories from this chat',
      checkboxDefaultChecked: false,
      onConfirm: async ({ checkboxChecked } = {}) => {
        const ok = await clearChatHistory(roomId, { clearMemories: Boolean(checkboxChecked), deleteFromList: Boolean(deleteFromList) })
        if (ok) {
          onSuccess?.()
          toast.success(successMessage)
        } else {
          toast.error(errorMessage)
        }
      },
    })
  }, [clearChatHistory, requestConfirm])

  const handleSwipeClear = useCallback((conv) => {
    if (!conv || isTeamSystemIdentity(conv)) return
    triggerHaptic('medium')
    const displayName = getContactDisplayName(conv) || (conv.contact_username ? `@${conv.contact_username}` : 'this user')
    openClearConversationConfirm(conv.id, displayName)
  }, [getContactDisplayName, openClearConversationConfirm])

  // WhatsApp-style Delete Chat: clear the conversation (existing watermark
  // flow, now with the server-side delete_from_list tombstone so it also
  // survives logout/other devices) and drop it from every list tab until a
  // newer message resurrects it. The friendship itself is untouched. The
  // local markRoomDeleted tombstone below still hides it instantly.
  const handleDeleteChat = useCallback((conv) => {
    if (!conv?.id || conv.id === 'jdlx-team' || isTeamSystemIdentity(conv)) return
    const displayName = getContactDisplayName(conv) || (conv.contact_username ? `@${conv.contact_username}` : 'this user')
    openClearConversationConfirm(conv.id, displayName, {
      deleteFromList: true,
      title: 'Delete this chat?',
      message: `Delete the entire conversation with ${displayName}? It will be removed from your chat list and its messages will be cleared on this device. If either of you messages again, the chat will reappear (empty).`,
      confirmLabel: 'Delete Chat',
      errorMessage: 'Could not delete this chat',
      successMessage: 'Chat deleted',
      onSuccess: () => {
        markRoomDeleted(conv.id)
        setFriendQuickActionsTarget(null)
        if (sameId(activeRoomId, conv.id)) {
          setMobileView('list')
          useChatStore.setState({ activeRoomId: null, activeConversation: null, messages: [] })
        }
      },
    })
  }, [activeRoomId, getContactDisplayName, markRoomDeleted, openClearConversationConfirm])

  // Pull-to-Refresh on Conversation List (Mobile touch). Drag motion goes
  // straight to the indicator DOM (height/pill/progress ring/label refs)
  // inside rAF — never through React state — so a finger move costs a style
  // write instead of re-rendering this entire screen. State flips only on
  // engage, refresh, completion confirmation, and settle.
  const [pullActive, setPullActive] = useState(false)
  const [pullPhase, setPullPhase] = useState('idle') // idle | pulling | ready | refreshing | done | error
  const [isPullRefreshing, setIsPullRefreshing] = useState(false)
  const convListRef = useRef(null)
  const pullTouchStartRef = useRef({ y: 0, x: 0 })
  const isPullingRef = useRef(false)
  const pullYRef = useRef(0)
  const hasTriggeredPullHapticRef = useRef(false)
  const isRefreshingRef = useRef(false)
  const pullIndicatorRef = useRef(null)
  const pullPillRef = useRef(null)
  const pullProgressRef = useRef(null)
  const pullIconRef = useRef(null)
  const pullLabelRef = useRef(null)
  const pullRafRef = useRef(0)
  const pullSettleTimerRef = useRef(0)
  const pullDoneTimerRef = useRef(0)
  const PULL_RING_CIRCUMFERENCE = 56.55 // 2 * PI * 9

  useEffect(() => {
    isRefreshingRef.current = isPullRefreshing
  }, [isPullRefreshing])

  useEffect(() => {
    const listEl = convListRef.current
    if (!listEl) return

    const clearPullTimers = () => {
      if (pullSettleTimerRef.current) {
        clearTimeout(pullSettleTimerRef.current)
        pullSettleTimerRef.current = 0
      }
      if (pullDoneTimerRef.current) {
        clearTimeout(pullDoneTimerRef.current)
        pullDoneTimerRef.current = 0
      }
    }

    const applyPullStyles = (value) => {
      const wrap = pullIndicatorRef.current
      if (wrap) wrap.style.height = `${value}px`
      const ratio = Math.max(0, Math.min(1, value / 52))
      const pill = pullPillRef.current
      if (pill && !isRefreshingRef.current) {
        const scale = value >= 52 ? 1.03 : 0.86 + ratio * 0.14
        pill.style.opacity = `${Math.min(1, ratio * 1.25).toFixed(3)}`
        pill.style.transform = `translate3d(0, 0, 0) scale(${scale.toFixed(3)})`
      }
      if (!isRefreshingRef.current) {
        const ring = pullProgressRef.current
        if (ring) {
          ring.style.strokeDashoffset = `${(PULL_RING_CIRCUMFERENCE * (1 - ratio)).toFixed(2)}`
        }
        const icon = pullIconRef.current
        if (icon) icon.style.transform = `rotate(${value >= 52 ? 180 : Math.round(ratio * 180)}deg)`
        const label = pullLabelRef.current
        if (label) {
          const text = value >= 52 ? 'Release to sync' : 'Pull to refresh'
          if (label.textContent !== text) label.textContent = text
        }
        if (wrap) {
          wrap.dataset.state = value >= 52 ? 'ready' : 'pulling'
        }
      }
    }

    const schedulePullApply = () => {
      if (pullRafRef.current) return
      pullRafRef.current = requestAnimationFrame(() => {
        pullRafRef.current = 0
        applyPullStyles(pullYRef.current)
      })
    }

    const collapsePullUi = () => {
      const wrap = pullIndicatorRef.current
      if (wrap) {
        wrap.classList.remove('pull-dragging')
        wrap.style.height = '0px'
      }
      const pill = pullPillRef.current
      if (pill) {
        pill.style.opacity = '0'
        pill.style.transform = 'translate3d(0, 0, 0) scale(0.88)'
      }
      const icon = pullIconRef.current
      if (icon) icon.style.transform = 'rotate(0deg)'
      const ring = pullProgressRef.current
      if (ring) ring.style.strokeDashoffset = `${PULL_RING_CIRCUMFERENCE}`
      if (pullSettleTimerRef.current) {
        clearTimeout(pullSettleTimerRef.current)
        pullSettleTimerRef.current = 0
      }
      pullSettleTimerRef.current = setTimeout(() => {
        pullSettleTimerRef.current = 0
        setPullActive(false)
        setPullPhase('idle')
      }, 280)
    }

    const settlePullHeight = (targetPx) => {
      const wrap = pullIndicatorRef.current
      if (wrap) {
        wrap.classList.remove('pull-dragging')
        wrap.style.height = `${targetPx}px`
      }
      const pill = pullPillRef.current
      if (pill) {
        pill.style.opacity = '1'
        pill.style.transform = 'translate3d(0, 0, 0) scale(1)'
      }
    }

    const handleTouchStart = (e) => {
      if (e.touches.length !== 1) return
      if (isRefreshingRef.current) return
      // Only initiate pull-to-refresh if list is at the very top
      if (listEl.scrollTop > 2) return
      clearPullTimers()
      pullTouchStartRef.current = { y: e.touches[0].clientY, x: e.touches[0].clientX }
      isPullingRef.current = false
      hasTriggeredPullHapticRef.current = false
    }

    const handleTouchMove = (e) => {
      if (e.touches.length !== 1) return
      if (isRefreshingRef.current) return

      const deltaY = e.touches[0].clientY - pullTouchStartRef.current.y
      const deltaX = e.touches[0].clientX - pullTouchStartRef.current.x

      // Only engage if pulling down and list is at top
      if (listEl.scrollTop <= 0 && deltaY > 8 && Math.abs(deltaY) > Math.abs(deltaX)) {
        isPullingRef.current = true
        if (e.cancelable) e.preventDefault()

        const damped = Math.min(82, Math.pow(deltaY, 0.74) * 2.15)
        pullYRef.current = damped
        setPullActive(true)
        setPullPhase((prev) => {
          const next = damped >= 52 ? 'ready' : 'pulling'
          return prev === next ? prev : next
        })
        pullIndicatorRef.current?.classList.add('pull-dragging')
        schedulePullApply()

        if (damped >= 52 && !hasTriggeredPullHapticRef.current) {
          hasTriggeredPullHapticRef.current = true
          triggerHaptic('light')
        } else if (damped < 52) {
          hasTriggeredPullHapticRef.current = false
        }
      }
    }

    const handleTouchCancel = () => {
      if (!isPullingRef.current) return
      isPullingRef.current = false
      pullYRef.current = 0
      hasTriggeredPullHapticRef.current = false
      collapsePullUi()
    }

    const handleTouchEnd = async () => {
      if (!isPullingRef.current) return
      isPullingRef.current = false

      if (pullYRef.current >= 52 && !isRefreshingRef.current) {
        clearPullTimers()
        setIsPullRefreshing(true)
        setPullPhase('refreshing')
        pullYRef.current = 58
        settlePullHeight(58)
        triggerHaptic('medium')
        let resultPhase = 'done'
        try {
          const browserOffline = typeof navigator !== 'undefined' && navigator.onLine === false
          if (browserOffline) {
            resultPhase = 'offline'
          } else {
            let liveState = useChatStore.getState()
            if (!liveState.chatToken && liveState.offlineSession) {
              await liveState.hydrateChatSession?.()
              liveState = useChatStore.getState()
            }
            if (!liveState.chatToken) {
              resultPhase = 'offline'
            } else {
              await Promise.all([
                fetchConversations?.(),
                fetchFriendsAndRequests?.(),
                fetchNotifications?.()
              ])
              if (useChatStore.getState().conversationsError) {
                resultPhase = 'error'
              }
            }
          }
        } catch (err) {
          resultPhase = 'error'
          console.warn('Pull-to-refresh sync error:', err)
        } finally {
          setIsPullRefreshing(false)
          pullYRef.current = 0
          hasTriggeredPullHapticRef.current = false
          setPullPhase(resultPhase)
          settlePullHeight(54)
          if (resultPhase === 'done') triggerHaptic('light')
          pullDoneTimerRef.current = setTimeout(() => {
            pullDoneTimerRef.current = 0
            collapsePullUi()
          }, resultPhase === 'done' ? 620 : 950)
        }
      } else {
        pullYRef.current = 0
        hasTriggeredPullHapticRef.current = false
        collapsePullUi()
      }
    }

    listEl.addEventListener('touchstart', handleTouchStart, { passive: true })
    listEl.addEventListener('touchmove', handleTouchMove, { passive: false })
    listEl.addEventListener('touchend', handleTouchEnd, { passive: true })
    listEl.addEventListener('touchcancel', handleTouchCancel, { passive: true })

    return () => {
      listEl.removeEventListener('touchstart', handleTouchStart)
      listEl.removeEventListener('touchmove', handleTouchMove)
      listEl.removeEventListener('touchend', handleTouchEnd)
      listEl.removeEventListener('touchcancel', handleTouchCancel)
      if (pullRafRef.current) cancelAnimationFrame(pullRafRef.current)
      pullRafRef.current = 0
      clearPullTimers()
    }
  }, [fetchConversations, fetchFriendsAndRequests, fetchNotifications])

  const updateDraft = useCallback((roomId, text) => {
    if (!roomId) return
    draftRecovery.cancel(roomId)
    setDrafts((prev) => {
      const next = { ...prev }
      const editLog = localVaultEditsRef.current.drafts
      const hasDraft = Boolean(text && text.trim())
      if (hasDraft) {
        next[roomId] = text
        editLog.set[roomId] = text
        editLog.deleted.delete(String(roomId))
      } else {
        delete next[roomId]
        delete editLog.set[roomId]
        editLog.deleted.add(String(roomId))
      }
      const { uid, identity } = activeVaultRef.current
      if (uid && identity?.privateKey) {
        if (draftPersistTimerRef.current) clearTimeout(draftPersistTimerRef.current)
        if (!hasDraft) {
          draftPersistTimerRef.current = null
          writeEncryptedVaultEntry(uid, identity, 'drafts', next).catch(() => {})
        } else {
          draftPersistTimerRef.current = setTimeout(() => {
            draftPersistTimerRef.current = null
            const cur = activeVaultRef.current
            if (cur.uid && cur.identity?.privateKey) {
              writeEncryptedVaultEntry(cur.uid, cur.identity, 'drafts', next).catch(() => {})
            }
          }, 120)
        }
      }
      return next
    })
  }, [draftRecovery])

  const [uploadingImage, setUploadingImage] = useState(false)
  const [isRecording, setIsRecording] = useState(false)
  const [isVoiceLocked, setIsVoiceLocked] = useState(false)
  const [voiceSlideX, setVoiceSlideX] = useState(0)
  const [voiceSlideY, setVoiceSlideY] = useState(0)
  const voiceTouchStartRef = useRef(null)
  const isTouchRecordingRef = useRef(false)
  const [showAttachmentTray, setShowAttachmentTray] = useState(false)
  const [showLocationSheet, setShowLocationSheet] = useState(false)
  const [viewOnceMsg, setViewOnceMsg] = useState(null)
  const viewOnceCloseRef = useRef(null)
  const [videoSendModal, setVideoSendModal] = useState(null)
  const lockedRoomIds = useChatLockedRoomIds(chatUser?.id)
  const [showChatLockPinSetup, setShowChatLockPinSetup] = useState(false)
  const pendingLockRoomIdRef = useRef(null)
  const isActiveChatLocked = Boolean(
    activeRoomId && lockedRoomIds.has(String(activeRoomId)) && !isChatUnlockedInSession(activeRoomId)
  )
  // A system settings trip can re-lock the app. Do not leave an export
  // action above the PIN gate. Incoming calls remain answerable as before.
  useLayoutEffect(() => {
    if (!permissionRequest) return
    const appLocked = appLockEnabled && !appLockUnlocked
    if ((permissionRequest.kind === 'gallery' && isActiveChatLocked)
      || (appLocked && !['microphone', 'camera', 'video'].includes(permissionRequest.kind))) {
      permissionRequest.finish('cancel')
    }
  }, [appLockEnabled, appLockUnlocked, isActiveChatLocked, permissionRequest])
  useEffect(() => {
    if (!isCapacitorNative() || !loadedContactOwner) return
    const uid = String(loadedContactOwner)
    const lockedMap = {}
    for (const id of getLockedRoomIds(uid)) lockedMap[String(id)] = true
    syncNativeLockedRooms(uid, JSON.stringify(lockedMap)).catch(() => {})
  }, [loadedContactOwner, lockedRoomIds])
  const handleCloseLockedChat = useCallback(() => {
    setMobileView('list')
    useChatStore.setState({
      activeRoomId: null,
      activeConversation: null,
      messages: [],
      roomCalls: [],
      roomCallsRoomId: null,
      peerTyping: false,
      peerTypingUser: null,
      derivedRoomKey: null,
    })
  }, [])
  const handleLockedChatUnlocked = useCallback((conv) => {
    const target = conv || useChatStore.getState().activeConversation
    if (!target) return
    const fromReconnect = sameId(useChatStore.getState().reconnectOpenedRoomId, target.id)
    useChatStore.getState().selectConversation(target, { fromReconnect })
  }, [])

  // Invariant: a locked room holds no decrypted content in state/DOM behind
  // the gate. Covers locks that engage while the room is already open
  // (App Lock relock, cross-tab lock, locking from the list on desktop);
  // the open-path already starts empty via selectConversation. Unlocking
  // refetches through selectConversation, so nothing here is lost.
  useEffect(() => {
    if (!isActiveChatLocked) return
    useChatStore.setState((state) => {
      if (!state.messages?.length && !state.roomCalls?.length && !state.peerTyping && !state.peerOnline) return state
      return {
        messages: [],
        roomCalls: [],
        roomCallsRoomId: null,
        peerTyping: false,
        peerTypingUser: null,
        peerOnline: false,
        _peerPresenceKnown: false,
      }
    })
  }, [isActiveChatLocked])
  const [showEmojiPicker, setShowEmojiPicker] = useState(false)
  const [incomingShare, setIncomingShare] = useState(null)
  const [pendingShareDispatch, setPendingShareDispatch] = useState(null)
  const [showMobileListMenu, setShowMobileListMenu] = useState(false)
  const [showMobileChatMenu, setShowMobileChatMenu] = useState(false)
  const mobileListMenuRef = useRef(null)
  const mobileChatMenuRef = useRef(null)
  const mobileListMenuPortalRef = useRef(null)
  const mobileChatMenuPortalRef = useRef(null)

  // Symmetric exit-animation presence trackers (keeps overlays mounted cleanly
  // through CSS exit keyframes without delaying state cleanup or business logic).
  const mobileChatPresence = useAnimatedPresence(mobileView === 'chat', 310)
  const [mobileChatSlideIn, setMobileChatSlideIn] = useState(false)
  useEffect(() => {
    setShowMobileChatMenu(false)
    if (mobileView !== 'chat') {
      setMobileChatSlideIn(false)
      // Leaving the chat must not leave composer popovers (emoji picker /
      // attachment tray) open underneath — they would reappear stacked on
      // top of the next chat visit. Drafts/reply/edit state are untouched.
      setShowEmojiPicker(false)
      setShowAttachmentTray(false)
      return undefined
    }
    setShowMobileListMenu(false)
    let raf2 = null
    const raf1 = requestAnimationFrame(() => {
      raf2 = requestAnimationFrame(() => setMobileChatSlideIn(true))
    })
    return () => {
      cancelAnimationFrame(raf1)
      if (raf2 != null) cancelAnimationFrame(raf2)
    }
  }, [mobileView])

  useEffect(() => {
    setShowMobileChatMenu(false)
  }, [activeRoomId])

  useEffect(() => {
    if (
      teamUpdatesOpen &&
      !activeRoomId &&
      !isWideChatViewport() &&
      mobileView === 'list' &&
      !mobileChatPresence.mounted
    ) {
      useChatStore.setState({ teamUpdatesOpen: false })
    }
  }, [teamUpdatesOpen, activeRoomId, mobileView, mobileChatPresence.mounted])

  useEffect(() => {
    if (!showMobileListMenu && !showMobileChatMenu) return undefined
    const handleOutside = (e) => {
      if (
        showMobileListMenu &&
        mobileListMenuRef.current &&
        !mobileListMenuRef.current.contains(e.target) &&
        !mobileListMenuPortalRef.current?.contains(e.target)
      ) {
        setShowMobileListMenu(false)
      }
      if (
        showMobileChatMenu &&
        mobileChatMenuRef.current &&
        !mobileChatMenuRef.current.contains(e.target) &&
        !mobileChatMenuPortalRef.current?.contains(e.target)
      ) {
        setShowMobileChatMenu(false)
      }
    }
    document.addEventListener('pointerdown', handleOutside)
    return () => document.removeEventListener('pointerdown', handleOutside)
  }, [showMobileListMenu, showMobileChatMenu])

  const friendsMenuPresence = useAnimatedPresence(showFriendsMenu, 210)
  const mobileListMenuPresence = useAnimatedPresence(showMobileListMenu, 210)
  const mobileChatMenuPresence = useAnimatedPresence(showMobileChatMenu, 210)
  const attachmentTrayPresence = useAnimatedPresence(showAttachmentTray && !isComposerSendDisabled, 210)
  const emojiPickerPresence = useAnimatedPresence(showEmojiPicker, 210)
  const actionMenuPresence = useAnimatedPresence(
    actionMessage ? { msg: actionMessage, anchor: actionMessageAnchor } : null,
    250
  )
  const addFriendModalPresence = useAnimatedPresence(showAddFriendModal, 290)
  const profileDrawerPresence = useAnimatedPresence(showProfileDrawer, 290)
  const manageStoragePresence = useAnimatedPresence(showManageStorageModal, 290)
  const notificationsDrawerPresence = useAnimatedPresence(showNotificationsDrawer, 290)
  const notificationSettingsPresence = useAnimatedPresence(showNotificationSettings, 290)
  const fullScreenPromptPresence = useAnimatedPresence(showFullScreenPromptModal, 290)
  const reportModalPresence = useAnimatedPresence(showReportModal, 290)
  const forwardPresence = useAnimatedPresence(forwardMessage, 290)
  const imageSendPresence = useAnimatedPresence(imageSendModal?.items?.length ? imageSendModal : null, 250)
  const contactInfoPresence = useAnimatedPresence(
    showContactInfoModal && activeConversation ? activeConversation : null,
    290
  )
  const pollSheetPresence = useAnimatedPresence(
    showPollSheet && activeConversation ? activeConversation : null,
    260
  )
  const addGroupMembersPresence = useAnimatedPresence(
    showAddGroupMembers && activeConversation?.is_group ? activeConversation : null,
    290
  )
  const createGroupPresence = useAnimatedPresence(showCreateGroupModal, 290)
  const safetyModalPresence = useAnimatedPresence(
    showSafetyVerificationModal && activeConversation ? activeConversation : null,
    290
  )
  const disappearingModalPresence = useAnimatedPresence(
    showDisappearingModal && (disappearingModalContact || activeConversation)
      ? (disappearingModalContact || activeConversation)
      : null,
    290
  )
  const friendQuickPresence = useAnimatedPresence(friendQuickActionsTarget, 290)
  const muteModalPresence = useAnimatedPresence(
    showMuteModal && activeConversation ? activeConversation : null,
    290
  )
  const wallpaperModalPresence = useAnimatedPresence(
    showWallpaperModal && activeConversation ? activeConversation : null,
    290
  )
  const starredModalPresence = useAnimatedPresence(showStarredModal, 290)
  const dragOverlayPresence = useAnimatedPresence(Boolean(isDraggingOver && activeConversation), 250)
  const pwaInstallPresence = useAnimatedPresence(showPwaInstallModal, 290)
  const confirmDialogPresence = useAnimatedPresence(confirmDialog, 250)

  // Popovers are dismissible with Escape, matching the modal sheets.
  useEffect(() => {
    if (!showAttachmentTray && !showEmojiPicker && !showMobileListMenu && !showMobileChatMenu) return undefined
    const handleKeyDown = (event) => {
      if (event.key !== 'Escape') return
      setShowAttachmentTray(false)
      setShowEmojiPicker(false)
      setShowMobileListMenu(false)
      setShowMobileChatMenu(false)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [showAttachmentTray, showEmojiPicker, showMobileListMenu, showMobileChatMenu])
  const [activeEmojiCategory, setActiveEmojiCategory] = useState(0)
  const [recordingDuration, setRecordingDuration] = useState(0)
  const [showScrollBottomFab, setShowScrollBottomFab] = useState(false)
  const [unreadBelowCount, setUnreadBelowCount] = useState(0)
  const [floatingHeartId, setFloatingHeartId] = useState(null)

  const handleInsertEmoji = (emoji) => {
    const nextText = (inputText || '') + emoji
    setInputText(nextText)
    if (!editingId) updateDraft(activeRoomId, nextText)
    adjustTextareaHeight()
    if (textareaRef.current) {
      textareaRef.current.focus()
    }
  }

  const textareaRef = useRef(null)
  const footerRef = useRef(null)
  const messagesContainerRef = useRef(null)
  const messagesContentRef = useRef(null)
  const messagesEndRef = useRef(null)
  const lastRenderedMessageIdRef = useRef({ roomId: null, lastId: null })
  // Selecting an already visible desktop room changes neither its ID nor the view.
  const [roomReselection, setRoomReselection] = useState(0)
  // Whether the view is glued to the newest message while a freshly opened
  // room finishes loading (see effect 3c).
  const pinStateRef = useRef(createInitialPinState())
  const stopOpeningPin = () => disengagePinOnUserIntent(pinStateRef.current)
  const lastSoundEventRef = useRef({ roomId: null, id: null })
  const isCancelledRecordingRef = useRef(false)
  const isReviewingRef = useRef(false)
  const currentDurationRef = useRef(0)
  const recordingTimerRef = useRef(null)
  const reviewAudioRef = useRef(null)
  const [voiceReview, setVoiceReview] = useState(null)
  const [reviewPlaybackRate, setReviewPlaybackRate] = useState(1)

  const scrollToBottom = useCallback((smooth = true) => {
    const el = messagesContainerRef.current
    if (!el) return
    if (el.scrollLeft !== 0) {
      el.scrollLeft = 0
    }
    if (smooth) {
      el.scrollTo({ top: el.scrollHeight, left: 0, behavior: 'smooth' })
    } else {
      el.scrollTop = el.scrollHeight
    }
  }, [])

  // ── SMART CHAT LOAD & BOUNDED TIMELINE WINDOWING ──
  const [messageWindow, setMessageWindow] = useState({ start: 0, end: DEFAULT_MESSAGE_WINDOW_SIZE })
  const messageWindowRef = useRef(messageWindow)
  messageWindowRef.current = messageWindow
  const groupedMessagesRef = useRef([])
  const prevWindowMetaRef = useRef({ roomId: null, total: 0, headId: null, tailId: null })
  const scrollAnchorRef = useRef(null)
  const searchPageAnchorRef = useRef(null)
  const pendingWindowJumpRef = useRef(null)
  const [quoteJump, setQuoteJump] = useState(null)
  const [replyReturnId, setReplyReturnId] = useState(null)
  const quoteRequestRef = useRef(null)

  useLayoutEffect(() => {
    setQuoteJump(null)
    setReplyReturnId(null)
    return () => { quoteRequestRef.current = null }
  }, [activeRoomId, chatUser?.id, mobileView, roomReselection])

  const jumpToQuote = useCallback((targetId, replyId = null) => {
    disengagePinOnUserIntent(pinStateRef.current)
    const request = { targetId, replyId }
    quoteRequestRef.current = request
    setQuoteJump(request)
  }, [])

  const isAutoLoadingOlderRef = useRef(false)

  const captureHistoryAnchor = useCallback(() => {
    disengagePinOnUserIntent(pinStateRef.current)
    const el = messagesContainerRef.current
    if (!el) return
    // A bounded slice may trim as many rows from the end as it prepends.
    // Follow the first mounted row, even when scrollHeight barely changes.
    const row = el.querySelector('[id^="chat-msg-"]')
    scrollAnchorRef.current = {
      row,
      top: row?.getBoundingClientRect().top,
      scrollHeight: el.scrollHeight,
      scrollTop: el.scrollTop,
    }
  }, [])

  const handleSmartLoadOlder = useCallback(async () => {
    if (!messagesHasMore || loadingOlderMessages || isAutoLoadingOlderRef.current) return
    isAutoLoadingOlderRef.current = true
    searchPageAnchorRef.current = null
    captureHistoryAnchor()
    try {
      await loadOlderMessages()
    } finally {
      setTimeout(() => {
        isAutoLoadingOlderRef.current = false
      }, 400)
    }
  }, [messagesHasMore, loadingOlderMessages, loadOlderMessages, captureHistoryAnchor])

  const handleExpandWindowUp = useCallback(() => {
    captureHistoryAnchor()
    setMessageWindow((prev) => shiftMessageWindowUp(prev, groupedMessagesRef.current.length))
  }, [captureHistoryAnchor])

  const handleExpandWindowDown = useCallback(() => {
    setMessageWindow((prev) => shiftMessageWindowDown(prev, groupedMessagesRef.current.length))
  }, [])

  // Reset only for a new opening, never for background room metadata updates.
  // Reset the window as well: after a search it may exclude the newest row.
  const displayedRoomId = activeConversation ? activeRoomId : null
  useLayoutEffect(() => {
    scrollAnchorRef.current = null
    searchPageAnchorRef.current = null
    pendingWindowJumpRef.current = null
    if (displayedRoomId && mobileView !== 'chat' && !isWideChatViewport()) {
      // Keep the current slice still during the mobile slide-out.
      pinStateRef.current.active = false
      return
    }
    prevWindowMetaRef.current = { roomId: null, total: 0, headId: null, tailId: null }
    lastRenderedMessageIdRef.current = { roomId: null, lastId: null }
    pinStateRef.current = displayedRoomId ? beginPinForRoom(displayedRoomId) : createInitialPinState()
    setShowScrollBottomFab(false)
    setUnreadBelowCount(0)
  }, [displayedRoomId, mobileView, roomReselection])

  // Preserve viewport anchor smoothly when older messages or earlier window slices prepend to top
  useLayoutEffect(() => {
    const el = messagesContainerRef.current
    const anchor = scrollAnchorRef.current
    if (el && anchor) {
      const heightDelta = el.scrollHeight - anchor.scrollHeight
      if (anchor.row && el.contains(anchor.row)) {
        el.scrollTop += anchor.row.getBoundingClientRect().top - anchor.top
      } else if (heightDelta > 0) {
        el.scrollTop = anchor.scrollTop + heightDelta
      }
      scrollAnchorRef.current = null
    }
  }, [messages, messageWindow])

  const handleMessagesScroll = (e) => {
    if (e.currentTarget.scrollLeft !== 0) {
      e.currentTarget.scrollLeft = 0
    }
    const { scrollTop, scrollHeight, clientHeight } = e.currentTarget
    if (!clientHeight) return
    const { distanceToBottom, isScrolledUp } = syncPinWithScrollPosition(
      pinStateRef.current,
      { scrollTop, scrollHeight, clientHeight }
    )
    setShowScrollBottomFab(isScrolledUp)
    if (!isScrolledUp) {
      setUnreadBelowCount(0)
    }

    if (quoteRequestRef.current || pendingWindowJumpRef.current || pinStateRef.current.active) return
    if (scrollTop < 140) {
      if (messageWindowRef.current.start > 0) {
        handleExpandWindowUp()
      } else if (messagesHasMore && !loadingOlderMessages) {
        // Smart Chat Load: auto-trigger earlier messages when already at top of mounted window
        handleSmartLoadOlder()
      }
    } else if (distanceToBottom < 140 && messageWindowRef.current.end < groupedMessagesRef.current.length) {
      handleExpandWindowDown()
    }
  }

  const handleJumpToBottom = () => {
    pendingWindowJumpRef.current = null
    quoteRequestRef.current = null
    setQuoteJump(null)
    setReplyReturnId(null)
    pinStateRef.current.userInteracted = false
    const total = groupedMessagesRef.current.length
    if (messageWindowRef.current.end < total) {
      setMessageWindow(computeInitialMessageWindow(total, DEFAULT_MESSAGE_WINDOW_SIZE))
      requestAnimationFrame(() => {
        scrollToBottom(true)
      })
    } else {
      scrollToBottom(true)
    }
    setShowScrollBottomFab(false)
    setUnreadBelowCount(0)
  }

  const handleDoubleTapReaction = useCallback((m) => {
    if (!m || (typeof m.id === 'number' && m.id < 0) || m.deleted || m.message_type === 'deleted') return
    triggerHaptic('double')
    setFloatingHeartId(m.id)
    setTimeout(() => setFloatingHeartId(null), 700)
    toggleReaction(m.id, '❤️')
  }, [toggleReaction])

  const focusComposerForReply = useCallback(() => {
    const focusInput = () => {
      const el = textareaRef.current
      if (!el || el.disabled) return false
      if (document.activeElement === el && !isKeyboardOpenRef.current) {
        // When Android/iOS hides the soft keyboard via Back while keeping DOM
        // focus on the textarea, a bare focus() is a no-op; cycle focus inline.
        el.blur()
      }
      try {
        el.focus({ preventScroll: true })
      } catch {
        el.focus()
      }
      try {
        const len = el.value?.length ?? 0
        el.setSelectionRange(len, len)
      } catch {
        /* ignore selection error */
      }
      return document.activeElement === el
    }

    focusInput()
    showNativeKeyboard()
    requestAnimationFrame(() => {
      const el = textareaRef.current
      if (el && !el.disabled && document.activeElement !== el) {
        focusInput()
      }
    })
  }, [])

  const handleSwipeReply = useCallback((msg) => {
    if (!msg || (typeof msg.id === 'number' && msg.id < 0)) return
    setReplyTo(msg)
    focusComposerForReply()
    // Auto-scroll slightly if at bottom so the reply bar doesn't push latest message out of view
    setTimeout(() => {
      const el = messagesContainerRef.current
      if (el) {
        const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
        if (distanceToBottom < 220) {
          el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' })
        }
      }
    }, 80)
  }, [focusComposerForReply])

  const handleLongPressMessage = useCallback((msg, rect) => {
    triggerHaptic('heavy')
    handleOpenActionMenu(msg, rect)
  }, [handleOpenActionMenu])

  const adjustTextareaHeight = useCallback(() => {
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
      const nextHeight = Math.min(Math.max(textareaRef.current.scrollHeight, 40), 120)
      textareaRef.current.style.height = `${nextHeight}px`
    }
  }, [])

  const [mentionCaret, setMentionCaret] = useState(null)
  const [mentionIndex, setMentionIndex] = useState(0)
  const mention = groupDetails && !isComposerSendDisabled && mentionCaret != null
    ? groupMention(inputText, mentionCaret, activeGroupMembers, chatUser?.id) : null
  const trackMention = target => {
    if (!groupDetails) return
    setMentionIndex(0)
    setMentionCaret(target.selectionStart === target.selectionEnd ? target.selectionStart : null)
  }
  const chooseMention = member => {
    if (!mention || !member) return
    const { text, caret } = insertMention(inputText, mention, member.username)
    setInputText(text)
    updateDraft(activeRoomId, text)
    setMentionCaret(null)
    requestAnimationFrame(() => {
      if (!sameId(activeRoomIdRef.current, activeRoomId)) return
      textareaRef.current?.focus()
      textareaRef.current?.setSelectionRange(caret, caret)
      adjustTextareaHeight()
    })
  }

  const formatRecordingDuration = (seconds) => {
    const mins = Math.floor(seconds / 60)
    const secs = seconds % 60
    return `${mins < 10 ? '0' : ''}${mins}:${secs < 10 ? '0' : ''}${secs}`
  }

  // Mobile VisualViewport listener: lock layout and mobile chat pane to visible area with 0ms jitter
  useEffect(() => {
    if (typeof window === 'undefined') return
    const vv = window.visualViewport

    let rafId = null

    const handleViewportChange = () => {
      if (rafId) cancelAnimationFrame(rafId)
      rafId = requestAnimationFrame(() => {
        // Prevent layout drift from background window scrolling
        if (typeof window !== 'undefined' && (window.scrollY !== 0 || window.scrollX !== 0)) {
          window.scrollTo(0, 0)
        }

        const vh = Math.round(vv ? vv.height : window.innerHeight)
        const vTop = Math.round(vv?.offsetTop || 0)

        if (vh > maxViewportHeightRef.current) {
          maxViewportHeightRef.current = vh
        }
        const keyboardOpen = (maxViewportHeightRef.current - vh) > 100

        setIsKeyboardOpen((prev) => {
          if (!prev && keyboardOpen && mobileView === 'chat') {
            setTimeout(() => scrollToBottom(false), 160)
          }
          return keyboardOpen
        })

        // Dock root container and .mobile-chat-pane via CSS vars so React re-renders never reset them
        if (rootContainerRef.current) {
          const elStyle = rootContainerRef.current.style
          elStyle.setProperty('--mobile-vv-top', `${vTop}px`)
          elStyle.setProperty('--mobile-vv-height', `${vh}px`)
          elStyle.top = `${vTop}px`
          elStyle.left = '0px'
          elStyle.right = '0px'
          elStyle.height = `${vh}px`
          elStyle.maxHeight = `${vh}px`
          elStyle.bottom = 'auto'
        }
        if (messagesContainerRef.current && messagesContainerRef.current.scrollLeft !== 0) {
          messagesContainerRef.current.scrollLeft = 0
        }
      })
    }

    syncVisualViewportRef.current = handleViewportChange

    const handleWindowScroll = () => {
      if (typeof window !== 'undefined' && (window.scrollY !== 0 || window.scrollX !== 0)) {
        window.scrollTo(0, 0)
      }
    }

    const handleOrientationChange = () => {
      setTimeout(() => {
        if (typeof window !== 'undefined') {
          const nextVh = window.visualViewport ? window.visualViewport.height : window.innerHeight
          maxViewportHeightRef.current = Math.round(nextVh)
          handleViewportChange()
        }
      }, 150)
    }

    handleViewportChange()
    if (vv) {
      vv.addEventListener('resize', handleViewportChange, { passive: true })
      vv.addEventListener('scroll', handleViewportChange, { passive: true })
    }
    window.addEventListener('resize', handleViewportChange, { passive: true })
    window.addEventListener('scroll', handleWindowScroll, { passive: true })
    window.addEventListener('orientationchange', handleOrientationChange)

    return () => {
      if (rafId) cancelAnimationFrame(rafId)
      syncVisualViewportRef.current = null
      focusViewportTimersRef.current.forEach((id) => clearTimeout(id))
      focusViewportTimersRef.current = []
      if (vv) {
        vv.removeEventListener('resize', handleViewportChange)
        vv.removeEventListener('scroll', handleViewportChange)
      }
      window.removeEventListener('resize', handleViewportChange)
      window.removeEventListener('scroll', handleWindowScroll)
      window.removeEventListener('orientationchange', handleOrientationChange)
    }
  }, [mobileView, scrollToBottom])

  // Mobile Edge Swipe-to-Back gesture handlers
  // Drag updates go straight to the pane's --mobile-chat-x var and the pill
  // styles (refs), never through React state, so a finger move costs a style
  // write instead of re-rendering this entire screen. On release the pane
  // settles in the SAME task: re-enable the CSS transition (drop the
  // dragging class) and write the target var together — the browser then
  // animates from the finger position to the target with no 1-frame hitch
  // and no flash back to 0% mid-exit.
  const hideEdgePill = () => {
    const pill = edgePillRef.current
    if (!pill) return
    pill.style.opacity = '0'
    pill.style.visibility = 'hidden'
  }

  const updateEdgePill = (offsetPx) => {
    const pill = edgePillRef.current
    if (!pill) return
    const scale = Math.min(0.7 + (offsetPx / 120) * 0.4, 1.1)
    const pillX = Math.min(offsetPx * 0.8, 64)
    pill.style.opacity = String(Math.min(offsetPx / 50, 1))
    pill.style.visibility = offsetPx > 6 ? 'visible' : 'hidden'
    // Transform-only positioning (the left offset is folded into the
    // translate) so per-move writes stay on the compositor, no layout.
    pill.style.transform = `translate(calc(-50% + ${pillX}px), -50%) scale(${scale})`
  }

  const settleEdgePane = (targetVar) => {
    const pane = mobileChatPaneRef.current
    if (pane) {
      pane.classList.remove('mobile-chat-dragging')
      pane.style.setProperty('--mobile-chat-x', targetVar)
    }
    setIsEdgeDragging(false)
    hideEdgePill()
  }

  const cancelEdgeSwipe = () => {
    removeEdgeWindowListeners()
    edgeCancelledRef.current = true
    isEdgeSwipingRef.current = false
    edgeSwipeOffsetRef.current = 0
    edgeVelocityRef.current = 0
    edgeSamplesRef.current = []
    edgeHapticFiredRef.current = false
    if (!edgeOverlayCloseRef.current) settleEdgePane('0%')
  }

  const handleEdgeTouchStart = (e) => {
    if (mobileView !== 'chat' || e.touches.length !== 1) return
    // Wide/tablet viewports show list+chat side by side — there is no
    // pane to swipe back from, so the gesture must stay inert there.
    if (typeof window !== 'undefined' && isWideChatViewport()) return
    const touch = e.touches[0]
    if (touch.clientX > 28) {
      isEdgeSwipingRef.current = false
      return
    }
    isEdgeSwipingRef.current = true
    edgeCancelledRef.current = false
    edgeHapticFiredRef.current = false
    // Overlay covering the chat? This swipe will dismiss the topmost one on
    // release (like Android Back) and must NOT drag the pane underneath it.
    edgeOverlayCloseRef.current = Boolean(hasOpenOverlayRef.current?.())
    edgeSwipeStartRef.current = { x: touch.clientX, y: touch.clientY }
    edgeSwipeOffsetRef.current = 0
    edgeVelocityRef.current = 0
    edgeSamplesRef.current = [{ x: touch.clientX, t: performance.now() }]
    // Safety net: capture-phase window listeners guarantee the settle runs
    // even if this touch's end never bubbles back to the pane (e.g. the pane
    // remounts mid-drag or a child claims the gesture). Without it a lost
    // touchend leaves the pane parked mid-swipe with the pill visible.
    if (typeof window !== 'undefined' && !edgeWindowListenersActiveRef.current) {
      window.addEventListener('touchend', handleEdgeWindowTouchEnd, true)
      window.addEventListener('touchcancel', handleEdgeWindowTouchEnd, true)
      edgeWindowListenersActiveRef.current = true
    }
    if (!edgeOverlayCloseRef.current) {
      setIsEdgeDragging(true)
      mobileChatPaneRef.current?.classList.add('mobile-chat-dragging')
    }
  }

  const handleEdgeTouchMove = (e) => {
    if (!isEdgeSwipingRef.current || edgeCancelledRef.current) return
    if (e.touches.length !== 1) {
      cancelEdgeSwipe()
      return
    }
    const touch = e.touches[0]
    const deltaX = touch.clientX - edgeSwipeStartRef.current.x
    const deltaY = Math.abs(touch.clientY - edgeSwipeStartRef.current.y)

    // Cancel if gesture is predominantly vertical scroll
    if (deltaY > 35 && deltaX < 20) {
      cancelEdgeSwipe()
      return
    }

    // Flick velocity from recent samples (px/ms), for commit-on-flick.
    const now = performance.now()
    const samples = edgeSamplesRef.current
    samples.push({ x: touch.clientX, t: now })
    while (samples.length > 1 && now - samples[0].t > 120) samples.shift()
    if (samples.length > 1) {
      const first = samples[0]
      const dt = now - first.t
      if (dt > 8) edgeVelocityRef.current = (touch.clientX - first.x) / dt
    }

    if (edgeOverlayCloseRef.current) {
      // No pane motion while an overlay is up; just track the raw swipe so
      // release can decide whether to dismiss the topmost overlay.
      edgeSwipeOffsetRef.current = Math.max(0, deltaX)
      return
    }

    if (deltaX > 0) {
      const viewportW = typeof window !== 'undefined' ? window.innerWidth : 390
      const rubberBanded = deltaX > 120 ? 120 + (deltaX - 120) * 0.25 : deltaX
      // Hard cap so a long drag across the screen can never park the pane
      // half-way off-screen (the stacked/clipped look in the bug report).
      const clampedOffset = Math.min(rubberBanded, Math.max(160, viewportW * 0.55))
      edgeSwipeOffsetRef.current = clampedOffset
      mobileChatPaneRef.current?.style.setProperty('--mobile-chat-x', `${clampedOffset}px`)
      updateEdgePill(clampedOffset)

      if (deltaX >= 60 && !edgeHapticFiredRef.current) {
        edgeHapticFiredRef.current = true
        triggerHaptic('medium')
      } else if (deltaX < 60) {
        edgeHapticFiredRef.current = false
      }
    } else if (edgeSwipeOffsetRef.current !== 0) {
      edgeSwipeOffsetRef.current = 0
      mobileChatPaneRef.current?.style.setProperty('--mobile-chat-x', '0px')
      hideEdgePill()
    }
  }

  const finishEdgeSwipe = (isCancelled) => {
    if (!isEdgeSwipingRef.current) return
    removeEdgeWindowListeners()
    isEdgeSwipingRef.current = false
    const wasCancelled = isCancelled || edgeCancelledRef.current
    edgeCancelledRef.current = false
    const finalOffset = edgeSwipeOffsetRef.current
    const finalVelocity = edgeVelocityRef.current
    const overlayClose = edgeOverlayCloseRef.current
    edgeOverlayCloseRef.current = false
    edgeSwipeOffsetRef.current = 0
    edgeVelocityRef.current = 0
    edgeSamplesRef.current = []
    edgeHapticFiredRef.current = false

    if (overlayClose) {
      // Same commit bar as a Back press: a deliberate rightward swipe closes
      // only the topmost overlay; the next swipe then handles the next layer.
      if (!wasCancelled && (finalOffset >= 60 || (finalOffset >= 24 && finalVelocity > 0.45))) {
        triggerHaptic('light')
        closeTopmostOverlayRef.current?.()
      }
      return
    }

    if (wasCancelled) {
      settleEdgePane('0%')
      return
    }

    const commit =
      finalOffset >= 60 || (finalOffset >= 24 && finalVelocity > 0.45)
    if (commit) triggerHaptic('light')
    // Start the CSS settle from the exact finger position, then (on commit)
    // flip mobileView so presence animates/unmounts the pane at 100%.
    settleEdgePane(commit ? '100%' : '0%')
    if (commit) setMobileView('list')
  }

  edgeFinishRef.current = finishEdgeSwipe

  const handleEdgeWindowTouchEnd = useCallback((event) => {
    try { edgeFinishRef.current?.(event?.type === 'touchcancel') } catch {}
  }, [])

  const removeEdgeWindowListeners = useCallback(() => {
    if (typeof window === 'undefined' || !edgeWindowListenersActiveRef.current) return
    window.removeEventListener('touchend', handleEdgeWindowTouchEnd, true)
    window.removeEventListener('touchcancel', handleEdgeWindowTouchEnd, true)
    edgeWindowListenersActiveRef.current = false
  }, [handleEdgeWindowTouchEnd])

  useEffect(() => removeEdgeWindowListeners, [removeEdgeWindowListeners])

  const handleEdgeTouchEnd = () => finishEdgeSwipe(false)
  const handleEdgeTouchCancel = () => finishEdgeSwipe(true)

  const fileInputRef = useRef(null)
  const mediaRecorderRef = useRef(null)
  const activeRecordingStreamRef = useRef(null)
  const recordingChunksRef = useRef([])
  // Double-start protection: getUserMedia is async, so the recording state is
  // not visible to a second call made during initialization; and touch devices
  // fire a synthetic click right after touchend on the mic button.
  const recordingStartInFlightRef = useRef(false)
  const lastVoiceTouchEndAtRef = useRef(0)
  // The conversation the recording was STARTED in — a voice note always
  // belongs to that room, even if the user navigates away mid-recording.
  const voiceRecordingRoomRef = useRef(null)
  // Friend-request toast bookkeeping: ids already announced, plus the time
  // this session started (so old pending requests never toast on app open).
  const seenRequestIdsRef = useRef(null)
  const socialSessionStartRef = useRef(Date.now())

  // PWA installation listener and status detection
  useEffect(() => {
    const handleBeforeInstall = (e) => {
      e.preventDefault()
      setDeferredPrompt(e)
    }
    const handleAppInstalled = () => {
      setDeferredPrompt(null)
      setIsPwaInstalled(true)
      toast.success('JDLX Chat installed successfully!', { icon: '🎉' })
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleAppInstalled)
    if (
      (typeof window !== 'undefined' && window.matchMedia('(display-mode: standalone)').matches) ||
      (typeof navigator !== 'undefined' && navigator.standalone === true)
    ) {
      setIsPwaInstalled(true)
    }
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleAppInstalled)
    }
  }, [])

  const triggerPwaInstall = async () => {
    if (deferredPrompt) {
      try {
        await deferredPrompt.prompt()
        const choice = await deferredPrompt.userChoice
        if (choice?.outcome === 'accepted') {
          setDeferredPrompt(null)
          setIsPwaInstalled(true)
        }
      } catch {
        setShowPwaInstallModal(true)
      }
    } else {
      setShowPwaInstallModal(true)
    }
  }

  // 1. Guard route: redirect to chat login only when no active, offline, or reconnecting session exists
  useEffect(() => {
    const st = useChatStore.getState()
    if (!chatToken && !st.sessionReconnectPending && !st.offlineSession) {
      navigate('/chat/login', { replace: true })
    }
  }, [chatToken, navigate])

  // Track device connectivity for the non-blocking WhatsApp-style offline bar.
  const [isBrowserOffline, setIsBrowserOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false
  )
  const [retryingOfflineSync, setRetryingOfflineSync] = useState(false)
  useEffect(() => {
    if (typeof window === 'undefined') return undefined
    const syncOnline = () => setIsBrowserOffline(navigator.onLine === false)
    window.addEventListener('online', syncOnline)
    window.addEventListener('offline', syncOnline)
    return () => {
      window.removeEventListener('online', syncOnline)
      window.removeEventListener('offline', syncOnline)
    }
  }, [])

  // When an offline-opened session upgrades to a live token, refresh inbox,
  // open room, and realtime watchers automatically without remounting UI.
  const prevLiveTokenRef = useRef(chatToken)
  useEffect(() => {
    const prevToken = prevLiveTokenRef.current
    prevLiveTokenRef.current = chatToken
    if (!prevToken && chatToken) {
      fetchConversations?.()
      fetchFriendsAndRequests?.()
      fetchNotifications?.()
      startCallWatcher?.()
      startSocialRealtime?.()
      if (activeRoomId && !isActiveChatLocked) {
        fetchRoomMessages?.(activeRoomId, { joinExisting: true, callsRequested: true })
        fetchRoomCalls?.(activeRoomId, { joinExisting: true }).catch?.(() => {})
        startRealtime?.()
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chatToken])

  const hasChatSession = Boolean(chatToken && chatUser?.id)
  const moodEnabled = featureFlags?.mood_connect !== false
  const moodLocked = (appLockEnabled && !appLockUnlocked) || showFullScreenPromptModal
  const socialOpen = useSocial(s => Boolean(s.panel))
  const { dailyOpen, onReminder, cancelCheckin, dismiss: dismissMood } = useMoodCheckIn({
    uid: hasChatSession ? chatUser.id : null,
    enabled: moodEnabled,
    inbox: !isVibeRoute && mobileView === 'list' && !conversationFilter,
    locked: moodLocked,
    blocked: Boolean(
      socialOpen || activeCall || callHistoryOpen || showProfileDrawer || appLockPinModalMode || showNotificationsDrawer
      || showAddFriendModal || showBroadcastComposer || showCreateGroupModal || showStatusComposer
      || statusViewerState || showCapsuleModal || showMemoriesModal || showGhostModal
      || showNotificationSettings || showManageStorageModal || showPwaInstallModal || confirmDialog
      || showMobileListMenu || showFriendsMenu || friendQuickActionsTarget || imageSendModal || forwardMessage
      || selectedPreviewImage || showContactInfoModal || showReportModal || privacyShieldTarget
    ),
    open: showMoodModal, tab: moodModalTab, setOpen: setShowMoodModal, setTab: setMoodModalTab,
    myMood, friendMoods,
  })
  const moodPresence = useAnimatedPresence(dailyOpen && !moodLocked && !activeCall ? moodModalTab : null, 180)
  const canShowMood = moodEnabled && !moodLocked && !activeCall && hasChatSession
  const flyingMood = canShowMood && moodFlight?.mood.key === myMood?.mood_key ? moodFlight : null
  useEffect(() => {
    if (moodFlight && !flyingMood) setMoodFlight(null)
  }, [moodFlight, flyingMood])

  const syncVisibleFeatures = useEffectEvent((refreshBadges) => {
    refreshChatFeatures(useChatStore.getState(), {
      refreshBadges,
      inboxVisible: !isVibeRoute && (mobileView === 'list' || isWideChatViewport()),
      moodOpen: showMoodModal,
      reconnectOpen: false,
      statusOpen: Boolean(statusViewerState) || showStatusComposer,
    })
  })

  const syncVisibleRoom = useEffectEvent(({ wake = false } = {}) => {
    if (!activeRoomId || isActiveChatLocked || isVibeRoute || (mobileView !== 'chat' && !isWideChatViewport())) return
    if (featureFlags?.secret_capsule !== false) fetchRoomCapsules(activeRoomId)
    if (wake) {
      fetchRoomMessages(activeRoomId)
      fetchRoomCalls(activeRoomId).catch(() => {})
      startRealtime()
    }
  })

  // Keep the inbox fallback at 30 seconds, independent of panel navigation.
  useEffect(() => {
    if (!hasChatSession) return
    const syncInbox = ({ forceProfile = false, syncPrivacy = true } = {}) => {
      syncChatProfile({ force: forceProfile })
      fetchConversations()
      fetchFriendsAndRequests({ syncPrivacy })
      fetchNotifications()
      fetchUnreadCount()
    }

    fetchFeatureFlags()
    fetchGhostSettings()
    syncInbox({ syncPrivacy: false })
    syncVisibleFeatures(true)
    fetchInviteInfo()
    fetchContactSuggestions()
    fetchMemories()

    let lastBadgeRefresh = Date.now()
    const interval = setInterval(() => {
      if (document.visibilityState === 'hidden') return
      // Panel changes (feature flags, branding, maintenance/registration
      // gates) must reach an already-open session on the existing cycle.
      fetchFeatureFlags()
      fetchChatBranding()
      syncInbox()
      const now = Date.now()
      const refreshBadges = now - lastBadgeRefresh >= CHAT_BADGE_REFRESH_MS
      if (refreshBadges) lastBadgeRefresh = now
      syncVisibleFeatures(refreshBadges)
      syncVisibleRoom()
    }, 30000)

    const resume = (event) => {
      if (document.visibilityState !== 'visible') return
      lastBadgeRefresh = Date.now()
      fetchFeatureFlags()
      fetchChatBranding()
      syncInbox({ forceProfile: event.type === 'online' })
      syncVisibleFeatures(true)
      syncVisibleRoom({ wake: true })
    }
    document.addEventListener('visibilitychange', resume)
    window.addEventListener('online', resume)

    return () => {
      clearInterval(interval)
      document.removeEventListener('visibilitychange', resume)
      window.removeEventListener('online', resume)
    }
  }, [hasChatSession, chatUser?.id, syncChatProfile, fetchFeatureFlags, fetchChatBranding, fetchConversations, fetchFriendsAndRequests, fetchNotifications, fetchUnreadCount, fetchInviteInfo, fetchContactSuggestions, fetchMemories, fetchGhostSettings])

  const previousMobileView = useRef(mobileView)
  useEffect(() => {
    const previous = previousMobileView.current
    previousMobileView.current = mobileView
    if (hasChatSession && previous === 'chat' && mobileView === 'list' && !isWideChatViewport()) {
      syncVisibleFeatures(true)
    }
  }, [hasChatSession, mobileView])

  useEffect(() => {
    if (hasChatSession) syncVisibleRoom()
  }, [hasChatSession, chatUser?.id, activeRoomId, mobileView])

  const activeScheduledCapsules = useMemo(() => {
    const raw = capsulesByRoom?.[String(activeRoomId)]?.capsules || []
    return raw
      .filter((c) => c.status === 'scheduled')
      .slice()
      .sort((a, b) => {
        const ta = a.unlock_at_utc ? new Date(a.unlock_at_utc).getTime() : Infinity
        const tb = b.unlock_at_utc ? new Date(b.unlock_at_utc).getTime() : Infinity
        return ta - tb
      })
  }, [capsulesByRoom, activeRoomId])

  useEffect(() => {
    if (!chatToken || !activeRoomId || !activeScheduledCapsules.length || featureFlags?.secret_capsule === false) {
      return undefined
    }
    const tickNow = () => {
      const now = Date.now()
      setCapsuleClockMs(now)
      const earliestDue = activeScheduledCapsules.some((c) => {
        const targetMs = c.unlock_at_utc ? new Date(c.unlock_at_utc).getTime() : 0
        return Number.isFinite(targetMs) && targetMs > 0 && now >= targetMs + 1500
      })
      if (earliestDue && now - capsuleAutoUnlockRef.current >= 4000) {
        capsuleAutoUnlockRef.current = now
        fetchRoomCapsules(activeRoomId)
      }
    }
    tickNow()
    const nextTargetMs = activeScheduledCapsules[0]?.unlock_at_utc
      ? new Date(activeScheduledCapsules[0].unlock_at_utc).getTime()
      : Infinity
    const intervalMs = Number.isFinite(nextTargetMs) && nextTargetMs - Date.now() <= 24 * 60 * 60 * 1000 ? 1000 : 30000
    const timer = setInterval(tickNow, intervalMs)
    return () => clearInterval(timer)
  }, [chatToken, activeRoomId, activeScheduledCapsules, featureFlags?.secret_capsule, fetchRoomCapsules])

  const refreshPushRuntimeState = useCallback(async () => {
    const paused = readPushPausedPref(
      typeof localStorage !== 'undefined' ? localStorage : null,
      chatUser?.id
    )
    setPushPausedByUser(paused)
    if (isCapacitorNative()) {
      const status = await getNativePushStatus()
      setPushRuntimeState({
        supported: true,
        permission: status.permission,
        hasSubscription: status.synced,
        serverConfigured: status.serverConfigured,
        hasCachedNativeToken: status.hasCachedToken,
      })
      return
    }
    const webState = await getChatPushSubscriptionState()
    setPushRuntimeState({
      supported: webState.supported,
      permission: webState.permission,
      hasSubscription: webState.hasSubscription,
      serverConfigured: webState.serverConfigured,
      hasCachedNativeToken: false,
    })
  }, [chatUser?.id])

  const pushUiState = useMemo(() => resolvePushUiState({
    isNative: isCapacitorNative(),
    isIOS,
    supported: pushRuntimeState.supported,
    permission: isCapacitorNative()
      ? (appPermissions?.notifications || pushRuntimeState.permission)
      : pushRuntimeState.permission,
    hasSubscription: pushRuntimeState.hasSubscription,
    serverConfigured: pushRuntimeState.serverConfigured,
    pausedByUser: pushPausedByUser,
    hasCachedNativeToken: pushRuntimeState.hasCachedNativeToken,
  }), [isIOS, pushRuntimeState, appPermissions?.notifications, pushPausedByUser])

  const alertNudgeMode = useMemo(() => {
    if (showPushPrompt || alertNudgeDismissed) return null
    if (isCapacitorNative()) {
      if (pushPausedByUser || pushUiState.status === 'paused') return 'push_paused'
      if (appPermissions?.notifications === 'denied' || pushUiState.status === 'denied') {
        return 'push_denied'
      }
      return nativeFullScreenAlertMode(appPermissions, fullScreenCallUi)
    }
    if (pushPausedByUser || pushUiState.status === 'paused') return 'push_paused'
    if (pushUiState.status === 'denied') return 'push_denied'
    if (!fullScreenCallUi) return 'fullscreen_off'
    return null
  }, [
    showPushPrompt,
    alertNudgeDismissed,
    pushPausedByUser,
    pushUiState.status,
    appPermissions,
    fullScreenCallUi,
  ])

  useEffect(() => {
    refreshPushRuntimeState().catch(() => {})
  }, [refreshPushRuntimeState, showNotificationSettings, showProfileDrawer, showNotificationsDrawer])

  useEffect(() => {
    if (!showProfileDrawer || !chatUser?.id) return
    fetchBlockedUsers().catch(() => {})
  }, [showProfileDrawer, chatUser?.id, fetchBlockedUsers])

  useEffect(() => {
    if (!showProfileDrawer || profileTab !== 'settings' || !chatUser?.id) return undefined
    let cancelled = false
    inspectAppStorage({
      uid: chatUser.id,
      identity: identityKeypairRef.current,
      conversations: conversationsRef.current,
      getContactDisplayName,
    }).then((stats) => {
      if (!cancelled && stats?.formattedTotal != null) {
        setStorageSummaryText(`${stats.formattedTotal} used · ${stats.totalMediaCount} files`)
      }
    }).catch(() => {})
    return () => { cancelled = true }
  }, [showProfileDrawer, profileTab, chatUser?.id, getContactDisplayName])

  const isLightRef = useRef(isLight)
  isLightRef.current = isLight
  const chatSoundsRef = useRef(chatSounds)
  chatSoundsRef.current = chatSounds
  const showNotificationPreviewRef = useRef(showNotificationPreview)
  showNotificationPreviewRef.current = showNotificationPreview
  const fullScreenCallUiRef = useRef(fullScreenCallUi)
  fullScreenCallUiRef.current = fullScreenCallUi
  const conversationsRef = useRef(conversations)
  conversationsRef.current = conversations
  const friendsRef = useRef(friends)
  friendsRef.current = friends
  const getContactDisplayNameRef = useRef(getContactDisplayName)
  getContactDisplayNameRef.current = getContactDisplayName
  const isRoomMutedRef = useRef(isRoomMuted)
  isRoomMutedRef.current = isRoomMuted
  const identityKeypairRef = useRef(identityKeypair)
  identityKeypairRef.current = identityKeypair
  const identityNeedsPassphraseRef = useRef(identityNeedsPassphrase)
  identityNeedsPassphraseRef.current = identityNeedsPassphrase

  // 2a-contacts. Sync device contacts & load permission status after startup prompt.
  useEffect(() => {
    if (!chatToken || !chatUser?.id) return undefined
    let cancelled = false
    setAlertNudgeDismissed(false)
    setShowFullScreenPromptModal(false)

    let statusRequest = 0
    let startupCheckReady = false
    let startupPromptPending = true
    const refreshPermissions = async (startup = false) => {
      const request = ++statusRequest
      const evalStartup = startup || (startupCheckReady && startupPromptPending)
      let status = await getAppPermissionsStatus()
      if (evalStartup && status.fullScreenIntent === false) {
        // Confirm the initial denial before prompting after a cold start.
        await new Promise((resolve) => setTimeout(resolve, 500))
        if (cancelled || request !== statusRequest) return null
        status = await getAppPermissionsStatus()
      }
      if (cancelled) return null
      // A concurrent resume check owns the UI, but visibilitychange still
      // needs these results for contact sync and push registration.
      if (request !== statusRequest) return status
      const storage = typeof localStorage !== 'undefined' ? localStorage : null
      const prevFullScreen = appPermissionsRef.current?.fullScreenIntent
      appPermissionsRef.current = status
      setAppPermissions(status)
      if (nativeFullScreenAlertMode(status, fullScreenCallUiRef.current) !== 'native_fullscreen') {
        setShowFullScreenPromptModal(false)
      } else if (evalStartup && shouldShowFullScreenPrompt(storage, chatUser.id)) {
        markFullScreenPromptShown(storage, chatUser.id)
        setShowFullScreenPromptModal(true)
      }
      if (evalStartup) {
        startupPromptPending = false
      }
      if (!startup && prevFullScreen === false && status.fullScreenIntent === true) {
        toast.success('Full-screen call alerts enabled!')
      }
      return status
    }

    const hydratePermissionsAndContacts = async () => {
      await waitForStartupPermissions()
      if (cancelled) return
      if (isCapacitorNative()) {
        startupCheckReady = true
        await refreshPermissions(true)
        if (cancelled) return
        await syncDeviceContacts({ requestPermission: false })
      } else {
        await fetchContactSuggestions()
      }
    }

    hydratePermissionsAndContacts().catch(() => {})

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') return
      refreshPushRuntimeState().catch(() => {})
      if (!isCapacitorNative()) return
      refreshPermissions().then((status) => {
        if (cancelled || !status) return
        if (status?.contacts === 'granted') {
          syncDeviceContacts({ requestPermission: false }).catch(() => {})
        }
        const paused = readPushPausedPref(
          typeof localStorage !== 'undefined' ? localStorage : null,
          chatUser?.id
        )
        if (status?.notifications === 'granted' && !paused) {
          initChatNativePush({ userId: chatUser?.id })
            .then(() => syncChatPushToken({ userId: chatUser?.id }))
            .then(() => refreshPushRuntimeState())
            .catch(() => {})
        }
      }).catch(() => {})
    }
    // Returning from Android Settings may resume the Activity without a
    // WebView visibility event. Only recheck permissions on that path.
    let resumeHandle
    if (isCapacitorNative()) {
      import('@capacitor/app')
        .then(({ App }) => App.addListener('resume', () => {
          if (!cancelled) refreshPermissions().catch(() => {})
        }))
        .then((handle) => {
          if (cancelled) return handle.remove()
          resumeHandle = handle
        }).catch(() => {})
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      cancelled = true
      resumeHandle?.remove().catch(() => {})
      document.removeEventListener('visibilitychange', onVisibility)
    }
  }, [chatToken, chatUser?.id, syncDeviceContacts, fetchContactSuggestions, refreshPushRuntimeState])

  // 2-invite. Open the inviter's chat after login/registration when the user
  // arrived through a ?ref=@username invite link.
  useEffect(() => {
    if (!chatToken || !conversationsLoaded) return

    let pendingRef = ''
    try {
      pendingRef = (localStorage.getItem('jdlx_chat_pending_invite') || '').trim()
    } catch {
      return
    }
    if (!pendingRef) return

    // Consume once so refreshes/re-logins do not keep reopening the chat.
    try { localStorage.removeItem('jdlx_chat_pending_invite') } catch { /* ignore */ }

    let cancelled = false
    const connectToInviter = async () => {
      const results = await searchUsers(pendingRef)
      if (cancelled) return

      const needle = pendingRef.toLowerCase()
      const target = (results || []).find(
        (u) => String(u?.username || '').toLowerCase() === needle
      )
      if (!target) {
        toast.error(`Could not find @${pendingRef}. Ask them to share their invite again.`)
        return
      }
      if (sameId(target.id, chatUser?.id)) {
        toast.error('That invite link belongs to your own account.')
        return
      }

      const res = await openDirectChat(target.id)
      if (cancelled) return
      if (res.success) {
        setMobileView('chat')
        toast.success(`Connected with @${target.username}!`, { icon: '💬' })
      } else if (!res.inFlight) {
        toast.error(res.error || `Could not open chat with @${target.username}`)
      }
    }
    connectToInviter()

    return () => { cancelled = true }
  }, [chatToken, conversationsLoaded, searchUsers, openDirectChat, chatUser?.id])

  // 2a. Synchronize active room messages when activeRoomId initializes or changes
  const initialRoomFetchedRef = useRef(null)
  useEffect(() => {
    if (isActiveChatLocked) {
      // Do not fetch or hydrate while the lock gate is up. Reset so the
      // unlocked room loads once the user passes the gate.
      if (activeRoomId && initialRoomFetchedRef.current === activeRoomId) {
        initialRoomFetchedRef.current = null
      }
      return
    }
    if (
      activeRoomId
      && initialRoomFetchedRef.current !== activeRoomId
      && (isWideChatViewport() || mobileView === 'chat')
    ) {
      initialRoomFetchedRef.current = activeRoomId
      hydrateCachedMessages()
      fetchRoomMessages(activeRoomId, { joinExisting: true, callsRequested: true })
      fetchRoomCalls(activeRoomId, { joinExisting: true }).catch(() => {})
    }
  }, [activeRoomId, mobileView, isActiveChatLocked, fetchRoomMessages, fetchRoomCalls, hydrateCachedMessages])

  // A conversation restored from the ciphertext-only cache has no peer key
  // until the live inbox lands. Kick that fetch (deduped with the login
  // fetch inside the store) as soon as its room opens so keys and the
  // auto-decrypt retry arrive without the user tapping Refresh keys.
  const keySyncKickRef = useRef(null)
  useEffect(() => {
    if (!activeRoomId || isActiveChatLocked || keySyncKickRef.current === activeRoomId) return
    const conv = (activeConversation && sameId(activeConversation.id, activeRoomId))
      ? activeConversation
      : (conversations || []).find((c) => sameId(c.id, activeRoomId))
    if (!conv?._fromCache) return
    keySyncKickRef.current = activeRoomId
    refreshEncryptionKeys(activeRoomId).catch(() => {})
  }, [activeRoomId, activeConversation, conversations, isActiveChatLocked, refreshEncryptionKeys])

  // 2b. Realtime for the open room: messages, typing, presence, read receipts.
  // On a phone, do not subscribe until the conversation pane is actually open;
  // otherwise realtime read receipts mark messages read from the list screen.
  useEffect(() => {
    if (!activeRoomId) return undefined
    if (isActiveChatLocked) return undefined
    if (!isWideChatViewport() && mobileView !== 'chat') return undefined
    startRealtime()
    return () => stopRealtime()
  }, [activeRoomId, mobileView, isActiveChatLocked, startRealtime, stopRealtime])

  // 2b-1. Incoming-call watcher: polls for a ringing call in ANY of this
  // user's chats, so a call rings even when its conversation (or no
  // conversation at all) is open. Pauses itself while a call is in progress.
  useEffect(() => {
    if (!chatUser) {
      stopCallWatcher()
      return undefined
    }
    startCallWatcher()
    return () => stopCallWatcher()
  }, [chatUser?.id, startCallWatcher, stopCallWatcher])

  // 2c. Friend requests & accepts arrive instantly instead of on the next
  // 30-second refresh (the poll below stays only as a safety net).
  useEffect(() => {
    startSocialRealtime()
    return () => stopSocialRealtime()
  }, [startSocialRealtime, stopSocialRealtime])

  // 2d. Announce a NEW friend request immediately: a tappable toast that opens
  // the Requests tab, while the header/banner badges update from the same
  // realtime payload. Requests that existed before this session are ignored.
  useEffect(() => {
    const requests = incomingRequests || []
    const ids = new Set(requests.map((r) => r.request_id))

    if (seenRequestIdsRef.current === null) {
      seenRequestIdsRef.current = ids
      return
    }

    const fresh = requests.filter((r) => {
      if (seenRequestIdsRef.current.has(r.request_id)) return false
      const created = parseUtcDate(r.created_at)
      return !created || created.getTime() >= socialSessionStartRef.current - 15000
    })
    seenRequestIdsRef.current = ids
    if (!fresh.length) return

    const first = fresh[0]
    const label = getContactDisplayNameRef.current({
      friend_id: first.sender_id || first.user_id,
      name: first.name,
      username: first.username,
    }) || first.name || (first.username ? `@${first.username}` : 'Someone')
    const extra = fresh.length > 1 ? ` (+${fresh.length - 1} more)` : ''

    if (chatSoundsRef.current) playSound('notification')
    showForegroundPushToast({
      title: 'New friend request',
      body: `${label}${extra} wants to connect. Tap to review.`,
      notificationLike: { title: 'New friend request' },
      isLight: isLightRef.current,
      duration: 7000,
      onOpen: () => {
        setShowAddFriendModal(true)
        setFriendModalTab('requests')
      },
    })
  }, [incomingRequests])

  // 2e. Web Push: re-register silently when permission was already granted,
  // otherwise offer a one-time prompt (permission needs a user gesture on
  // some browsers).
  useEffect(() => {
    if (typeof window === 'undefined') return
    // The APK registers through FCM on login (App.jsx); Web Push/VAPID does
    // not exist in the WebView and would only produce a server-config error.
    if (isCapacitorNative()) return
    if (!('Notification' in window) || !('PushManager' in window) || !('serviceWorker' in navigator)) return
    const paused = readPushPausedPref(
      typeof localStorage !== 'undefined' ? localStorage : null,
      chatUser?.id
    )
    if (Notification.permission === 'granted' && !paused) {
      enablePushNotifications({ silent: true }).finally(() => {
        refreshPushRuntimeState().catch(() => {})
      })
    } else if (Notification.permission === 'default' && !paused) {
      setShowPushPrompt(true)
    }
  }, [enablePushNotifications, chatUser?.id, refreshPushRuntimeState])

  // 2f/2g. Notification + deep-link routing for web push, native FCM and a
  // cold-start URL. A message notification opens that exact chat; a friend
  // request opens the Requests tab.
  const openNotificationTargetUrl = useCallback(async (targetUrl) => {
    let parsed
    try {
      parsed = new URL(targetUrl, window.location.origin)
    } catch {
      return
    }
    if (parsed.origin !== window.location.origin) return
    if (parsed.searchParams.get('open') === 'mood'
      && !parsed.searchParams.has('room') && !parsed.searchParams.has('incoming_call')) {
      onReminder()
      return
    }
    cancelCheckin()
    if (parsed.searchParams.get('open') === 'team') {
      openNotificationRoomRef.current({ id: 'jdlx-team', room_type: 'team_updates' })
      fetchConversations().catch(() => {})
      return
    }
    if (parsed.searchParams.get('open') === 'requests') {
      if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
      setShowAddFriendModal(true)
      setFriendModalTab('requests')
      return
    }
    if (parsed.searchParams.get('open') === 'suggestions') {
      if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
      setShowAddFriendModal(true)
      setFriendModalTab('contacts')
      fetchContactSuggestions()
      return
    }
    // Web Push / native FCM call notification: ring the in-app modal for the
    // call that woke us, even if the watcher has not polled yet. Answering
    // stays a manual tap in IncomingCallModal.
    const incomingCallId = parsed.searchParams.get('incoming_call')
    if (incomingCallId) {
      handleCallDeepLink(incomingCallId, 'ring').catch(() => {})
    }
    const roomId = parsed.searchParams.get('room')
    if (!roomId) return
    const accountId = useChatStore.getState().chatUser?.id
    await fetchConversations()
    const current = useChatStore.getState()
    if (!isConversationMountedRef.current || !sameId(current.chatUser?.id, accountId)) return
    const conv = current.conversations.find((c) => sameId(c.id, roomId))
    if (conv) {
      openNotificationRoomRef.current(conv, parsed.searchParams.get('reconnect') === '1')
      scrollToBottom(false)
    }
  }, [fetchConversations, scrollToBottom, handleCallDeepLink, fetchContactSuggestions, onReminder, cancelCheckin])

  useEffect(() => {
    const onServiceWorkerMessage = (event) => {
      if (event.data?.type === 'JDLX_CHAT_OPEN_REQUESTS') {
        if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
        setShowAddFriendModal(true)
        setFriendModalTab('requests')
      } else if (event.data?.type === 'JDLX_CHAT_OPEN_URL') {
        openNotificationTargetUrl(event.data.url)
      }
    }
    const onNativePush = (event) => openNotificationTargetUrl(event.detail?.url)
    const onForegroundPush = async (event) => {
      const detail = event?.detail || {}
      const recipient = useChatStore.getState().chatUser?.id
      if (detail.recipient_id && !sameId(detail.recipient_id, recipient)) return
      if (!detail.body && !detail.title && !detail.cipher_message && !detail.has_media) return
      event.preventDefault()

      const roomId = detail.room_id != null && String(detail.room_id).trim() !== ''
        ? String(detail.room_id).trim()
        : null
      if (roomId && sameId(activeRoomIdRef.current, roomId)) return
      if (roomId && isRoomMutedRef.current(roomId)) return

      const isChatMessage = detail.type === 'chat_message' || Boolean(detail.cipher_message)
      const isGroup = Boolean(detail.is_group)
      const conv = roomId
        ? (conversationsRef.current || []).find((c) => sameId(c.id, roomId))
        : null

      let senderLabel = detail.sender_name || detail.title || 'Friend'
      if (!isGroup && conv) {
        senderLabel = getContactDisplayNameRef.current(conv) || senderLabel
      } else if (isGroup && detail.sender_id != null) {
        const friendMatch = (friendsRef.current || []).find((f) => sameId(f.friend_id, detail.sender_id))
        if (friendMatch) {
          senderLabel = getContactDisplayNameRef.current(friendMatch) || senderLabel
        }
      }

      const displayTitle = isGroup
        ? (detail.room_title || conv?.contact_name || detail.title || 'Group')
        : senderLabel

      const formatMediaLabel = (messageType) => {
        const t = String(messageType || '').toLowerCase()
        if (t === 'image' || t === 'photo') return '📷 Photo'
        if (t === 'voice' || t === 'audio') return '🎤 Voice message'
        if (t === 'video') return '🎥 Video'
        if (t === 'document' || t === 'file') return '📄 Document'
        return '📎 Attachment'
      }

      let displayBody = detail.body || ''
      if (isChatMessage && roomId && recipient && isChatLocked(recipient, roomId) && !isChatUnlockedInSession(roomId)) {
        // Locked chats never leak preview text into toasts.
        displayBody = isGroup ? `${senderLabel}: Sent you a chat` : 'Sent you a chat'
      } else if (isChatMessage && (detail.message_type === 'location' || detail.message_type === 'live_location')) {
        // Location payloads are encrypted JSON coordinates — never a readable
        // preview. Show the type label instead of decrypted coordinates.
        displayBody = detail.message_type === 'live_location' ? '📍 Live location' : '📍 Location'
      } else if (isChatMessage) {
        if (!showNotificationPreviewRef.current) {
          displayBody = isGroup ? `${senderLabel}: Sent you a chat` : 'Sent you a chat'
        } else {
          let previewText = ''
          if (detail.cipher_message && roomId) {
            try {
              const dec = await decryptMessageForRoom(detail.cipher_message, {
                roomId,
                conv,
                identity: identityKeypairRef.current,
                peerKeys: detail.sender_public_key ? [detail.sender_public_key] : [],
              })
              if (dec && !dec.locked && dec.text) {
                previewText = dec.text
              }
            } catch {
              /* fallback cleanly below */
            }
          } else if (detail.body && detail.body !== 'Sent you a chat' && detail.body !== 'Sent an encrypted message') {
            previewText = detail.body
          }

          if (previewText) {
            displayBody = (isGroup && !previewText.startsWith(`${senderLabel}:`))
              ? `${senderLabel}: ${previewText}`
              : previewText
          } else if (detail.has_media) {
            const mediaLabel = formatMediaLabel(detail.message_type)
            displayBody = isGroup ? `${senderLabel}: ${mediaLabel}` : mediaLabel
          } else {
            displayBody = isGroup ? `${senderLabel}: Sent you a chat` : 'Sent you a chat'
          }
        }
      } else if (displayBody === 'Sent an encrypted message') {
        displayBody = 'Sent you a chat'
      }

      if (!sameId(recipient, useChatStore.getState().chatUser?.id)) return
      if (chatSoundsRef.current) playSound('notification')

      const canReplyInline = Boolean(
        isChatMessage && roomId && showNotificationPreviewRef.current && !identityNeedsPassphraseRef.current
      )
      showForegroundPushToast({
        id: detail.message_id ? `chat-msg-${detail.message_id}` : undefined,
        title: displayTitle || 'JDLX Chat',
        body: displayBody,
        notificationLike: { ...detail, title: displayTitle, message: displayBody },
        isLight: isLightRef.current,
        duration: 5500,
        canQuickReply: canReplyInline,
        onQuickReply: canReplyInline
          ? async (replyText) => {
              if (!sameId(recipient, useChatStore.getState().chatUser?.id)) return false
              const res = await useChatStore.getState().sendRoomMessage(roomId, replyText)
              if (!res?.success) {
                toast.error(res?.error || 'Could not send reply')
                return false
              }
              return true
            }
          : undefined,
        onOpen: () => {
          if (detail.url) {
            openNotificationTargetUrl(detail.url)
          } else {
            setShowNotificationsDrawer(true)
            fetchNotifications()
          }
        },
      })
    }
    const onIncomingCallPush = (event) => {
      const data = event?.detail || {}
      useChatStore.getState().wakeIncomingCallWatcher?.()
      if (data.call_id) {
        handleCallDeepLink(String(data.call_id), 'ring').catch(() => {})
      }
    }
    const onCallEndedPush = () => {
      useChatStore.getState().wakeIncomingCallWatcher?.()
    }

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.addEventListener('message', onServiceWorkerMessage)
    }
    window.addEventListener('jdlx:chat-push-nav', onNativePush)
    window.addEventListener('jdlx:foreground-push', onForegroundPush)
    window.addEventListener('jdlx:incoming-call-push', onIncomingCallPush)
    window.addEventListener('jdlx:call-ended-push', onCallEndedPush)

    const pendingPushUrl = consumePendingChatPushNav()
    if (pendingPushUrl) {
      openNotificationTargetUrl(pendingPushUrl)
    }

    try {
      const params = new URLSearchParams(window.location.search)
      if (['requests', 'suggestions', 'team', 'mood'].includes(params.get('open')) || params.get('room') || params.get('incoming_call')) {
        const target = window.location.href
        window.history.replaceState({}, document.title, window.location.pathname)
        openNotificationTargetUrl(target)
      }
    } catch {
      /* ignore malformed URL */
    }

    return () => {
      if ('serviceWorker' in navigator) {
        navigator.serviceWorker.removeEventListener('message', onServiceWorkerMessage)
      }
      window.removeEventListener('jdlx:chat-push-nav', onNativePush)
      window.removeEventListener('jdlx:foreground-push', onForegroundPush)
      window.removeEventListener('jdlx:incoming-call-push', onIncomingCallPush)
      window.removeEventListener('jdlx:call-ended-push', onCallEndedPush)
    }
  }, [openNotificationTargetUrl, handleCallDeepLink, fetchNotifications])

  // Advertising on the mobile chat list only. See docs/advertising.md.
  // Eligible solely on the mobile conversation list with no call active and
  // no blocking sheet/modal open. Opening any chat (private or group),
  // starting a call, or opening a drawer immediately hides the ad via the
  // ad manager. The remote killed-switch, route allowlist, mobile-viewport
  // gate, and opt-out are enforced centrally in adManager/ads-config.
  const adsSnapshot = useSyncExternalStore(subscribeAds, getAdsSnapshot, getAdsSnapshot)
  const adsBlockingSheetOpen = Boolean(
    socialOpen || showProfileDrawer || permissionRequest
    || Boolean(incomingShare)
    || (appLockEnabled && !appLockUnlocked)
    || appLockPinModalMode
    || showNotificationsDrawer
    || showAddFriendModal
    || showPushPrompt
    || showFullScreenPromptModal
    || showBroadcastComposer
    || showCreateGroupModal
    || showStatusComposer
    || (showViewedStatuses && !isVibeRoute)
    || showMoodModal
    || showCapsuleModal
    || showMemoriesModal
    || showGhostModal
    || showNotificationSettings
    || showManageStorageModal
    || statusViewerState
    || showLocationSheet
    || showPollSheet
    || Boolean(viewOnceMsg)
    || Boolean(videoSendModal)
    || Boolean(imageSendModal?.items?.length)
    || Boolean(selectedPreviewImage)
    || showChatLockPinSetup
    || isActiveChatLocked
    || showGroupCallPicker
    || showContactInfoModal
    || showWallpaperModal
    || showStarredModal
    || showMuteModal
  )
  useChatAds({
    placement: 'chat_list',
    // On wide/desktop layouts the list pane stays visible beside the open
    // conversation, so the bottom slot remains eligible there; on narrow
    // screens it requires the list view exactly as before. The ad manager
    // still enforces its own wide gate for non-framed formats.
    eligible: !isVibeRoute && (mobileView === 'list' || isWideViewport) && !activeCall && !groupCallSessionActive && !groupCallIncomingActive && !adsBlockingSheetOpen,
    dark: !isLight,
    banner: true,
    native: true,
  })

  // Forward only the active list's scrolls. Message history, sheets and
  // horizontal chip swipes must leave the workspace navigation alone.
  const navScrollRef = useRef(null)
  const handleNavScroll = useCallback(event => {
    navScrollRef.current?.scroll(event.currentTarget)
  }, [])
  useEffect(() => {
    if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') return undefined
    const root = document.documentElement
    const sync = () => setDocKeyboardOpen(root.dataset?.keyboardOpen === 'true')
    sync()
    const observer = new MutationObserver(sync)
    observer.observe(root, { attributes: true, attributeFilter: ['data-keyboard-open'] })
    return () => observer.disconnect()
  }, [])
  useLayoutEffect(() => {
    const wasVibe = prevVibeRouteRef.current
    prevVibeRouteRef.current = isVibeRoute
    const listEl = convListRef.current
    if (!wasVibe && isVibeRoute && listEl) {
      vibeSavedScrollTopRef.current = listEl.scrollTop
    } else if (wasVibe && !isVibeRoute && listEl && listEl.scrollTop !== vibeSavedScrollTopRef.current) {
      listEl.scrollTop = vibeSavedScrollTopRef.current
    }
  }, [isVibeRoute])
  // Use replace navigation for /chat <-> /vibe so toggling Vibe never leaves
  // a /vibe entry behind /chat in browser/iOS PWA history.
  const handleSelectChatsTab = useCallback(() => {
    if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
  }, [navigate])
  const handleSelectVibeTab = useCallback(() => {
    if (!isVibeRouteRef.current) navigate(VIBE_ROUTE, { replace: true })
  }, [navigate])

  // On mobile web / iPhone PWA, push a same-URL history sentinel when opening
  // a chat room so native left-edge swipe / browser Back returns to the chat
  // list instead of popping to an earlier route (e.g. /vibe or /login).
  // Android APK already handles hardware Back via registerNativeBackHandler.
  const hasAnyActiveCall = Boolean(activeCall || groupCallSessionActive || groupCallIncomingActive)
  const pushedChatRoomHistoryRef = useRef(false)
  const pushedCallGuardHistoryRef = useRef(false)
  const skipNextPopRef = useRef(false)

  useEffect(() => {
    if (typeof window === 'undefined' || isCapacitorNative()) return undefined
    const onPopState = () => {
      if (skipNextPopRef.current) {
        skipNextPopRef.current = false
        return
      }
      const groupSt = useGroupCallStore.getState()
      const callActiveNow = Boolean(useChatStore.getState().activeCall || groupSt?.session || groupSt?.incoming)
      if (callActiveNow) {
        pushedCallGuardHistoryRef.current = false
        const handledOverlay = closeTopmostOverlayRef.current?.()
        const nextState = { ...(window.history.state || {}) }
        if (!handledOverlay && !isVibeRouteRef.current && backHandlerStateRef.current.mobileView === 'chat') {
          pushedChatRoomHistoryRef.current = false
          delete nextState.jdlxChatView
          setMobileView('list')
        } else if (!handledOverlay && isVibeRouteRef.current) {
          navigate(CHATS_ROUTE, { replace: true })
        } else if (!handledOverlay) {
          toast('Call is active. Tap End to hang up.', { id: 'active-call-back-guard' })
        }
        try {
          nextState.jdlxCallGuard = true
          window.history.pushState(nextState, '')
          pushedCallGuardHistoryRef.current = true
        } catch {}
        return
      }
      if (isVibeRouteRef.current) return
      if (backHandlerStateRef.current.mobileView === 'chat') {
        pushedChatRoomHistoryRef.current = false
        if (closeTopmostOverlayRef.current?.()) {
          try {
            window.history.pushState(
              { ...(window.history.state || {}), jdlxChatView: 'room' },
              ''
            )
            pushedChatRoomHistoryRef.current = true
          } catch {}
          return
        }
        setMobileView('list')
      }
    }
    window.addEventListener('popstate', onPopState)
    return () => window.removeEventListener('popstate', onPopState)
  }, [navigate])

  useEffect(() => {
    if (typeof window === 'undefined' || isCapacitorNative()) return
    if (hasAnyActiveCall) {
      if (!window.history.state?.jdlxCallGuard && !pushedCallGuardHistoryRef.current) {
        try {
          window.history.pushState(
            { ...(window.history.state || {}), jdlxCallGuard: true },
            ''
          )
          pushedCallGuardHistoryRef.current = true
        } catch {}
      }
    } else if (pushedCallGuardHistoryRef.current) {
      pushedCallGuardHistoryRef.current = false
      if (window.history.state?.jdlxCallGuard) {
        skipNextPopRef.current = true
        try {
          window.history.back()
        } catch {
          skipNextPopRef.current = false
        }
      }
    }
  }, [hasAnyActiveCall])

  useEffect(() => {
    if (typeof window === 'undefined' || isCapacitorNative()) return
    const isMobilePane = !isWideChatViewport() && !isVibeRoute
    if (isMobilePane && mobileView === 'chat') {
      if (!window.history.state?.jdlxChatView && !pushedChatRoomHistoryRef.current) {
        try {
          window.history.pushState(
            { ...(window.history.state || {}), jdlxChatView: 'room' },
            ''
          )
          pushedChatRoomHistoryRef.current = true
        } catch {}
      }
    } else if (mobileView === 'list' && pushedChatRoomHistoryRef.current) {
      pushedChatRoomHistoryRef.current = false
      if (window.history.state?.jdlxChatView === 'room') {
        skipNextPopRef.current = true
        try {
          window.history.back()
        } catch {
          skipNextPopRef.current = false
        }
      }
    }
  }, [mobileView, isVibeRoute])
  const vibeNavBlockingOverlay = Boolean(
    adsBlockingSheetOpen
    || quitMode
    || hasCallEndedOverlay
    || showShield
    || showMoodModal
    || dailyOpen
    || callHistoryOpen
    || showReportModal
    || confirmDialog
    || forwardMessage
    || showMobileListMenu
    || showFriendsMenu
    || friendQuickActionsTarget
    || privacyShieldTarget
    || showPwaInstallModal
    || appOnlyNoticeTitle
    || showMobileChatMenu
    || showAttachmentTray
    || showEmojiPicker
  )
  const vibePagePresence = useAnimatedPresence(isVibeRoute, VIBE_MOTION_MS.pageSwitchExit)
  const hideChatPlayer = vibeNavBlockingOverlay || hasAnyActiveCall
  const inChatRoom = mobileView === 'chat' && Boolean(activeConversation || teamUpdatesOpen)
  const directChat = !isVibeRoute && (mobileView === 'chat' || isWideViewport) && activeConversation &&
    !teamUpdatesOpen && !isGroupConversation(activeConversation) && !activeConversation.is_system &&
    !isTeamSystemIdentity(activeConversation) && !activeConversation.blocked_me && !activeConversation.blocked_by_me &&
    !isConversationDeleted(activeConversation) && !hiddenRoomIds?.some(id => sameId(id, activeRoomId))
    ? activeRoomId : null
  const togetherEntry = directChat && !isActiveChatLocked && !showShield && !moodLocked &&
    !hasAnyActiveCall && !isSearchingChat && !isRecording && !voiceReview
  const togetherName = togetherEntry ? getContactDisplayName(activeConversation) : ''
  const openChatTogether = () => {
    if (!togetherEntry) return
    triggerHaptic('light')
    setShowMobileChatMenu(false)
    openTogether(directChat, togetherName)
  }
  const chatPlayer = !isVibeRoute && (
    <VibeChatPlayer isLight={isLight} hidden={hideChatPlayer} placement={inChatRoom ? 'floating' : 'header'}
      onTogether={togetherEntry && inChatRoom ? openChatTogether : undefined} dismissRef={dismissChatPlayerRef} />
  )
  const showVibeNav = shouldShowVibeNav({
    isVibeRoute,
    isWideViewport,
    mobileView,
    keyboardOpen: isKeyboardOpen || docKeyboardOpen,
    hasActiveCall: Boolean(activeCall),
    hasGroupCall: groupCallSessionActive || groupCallIncomingActive,
    appLocked: appLockEnabled && !appLockUnlocked,
    hasBlockingOverlay: vibeNavBlockingOverlay,
  })

  // Track which conversation is actively live on screen so APK foreground
  // push alerts & notification tray badges stay suppressed for the open chat.
  useEffect(() => {
    const syncLiveRoomNotificationTarget = () => {
      const isVisible = typeof document === 'undefined' ? true : document.visibilityState === 'visible'
      const isPaneVisible = !isVibeRoute && (mobileView === 'chat' || isWideChatViewport())
      const viewingTeam = Boolean(isVisible && isPaneVisible && teamUpdatesOpen && !activeRoomId)
      const liveRoomId =
        isVisible && isPaneVisible && !teamUpdatesOpen && activeConversation && activeRoomId != null
          ? activeRoomId
          : null

      setLiveNotificationTarget({
        isVisible: Boolean(isVisible && isPaneVisible),
        activeChatRoomId: liveRoomId,
        isViewingTeamUpdates: viewingTeam,
        userId: chatUser?.id,
      })
      syncNativeActiveRoom({ roomId: liveRoomId, isTeamUpdates: viewingTeam })

      if (liveRoomId != null || viewingTeam) {
        clearDeliveredNotificationsForTarget({
          roomId: liveRoomId,
          isTeamUpdates: viewingTeam,
        })
      }
    }

    syncLiveRoomNotificationTarget()
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', syncLiveRoomNotificationTarget)
    }
    if (typeof window !== 'undefined') {
      window.addEventListener('resize', syncLiveRoomNotificationTarget, { passive: true })
    }
    return () => {
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', syncLiveRoomNotificationTarget)
      }
      if (typeof window !== 'undefined') {
        window.removeEventListener('resize', syncLiveRoomNotificationTarget)
      }
      setLiveNotificationTarget({ isVisible: false, activeChatRoomId: null, isViewingTeamUpdates: false, userId: chatUser?.id })
      syncNativeActiveRoom({ roomId: null, isTeamUpdates: false })
    }
  }, [activeRoomId, activeConversation, mobileView, teamUpdatesOpen, chatUser?.id, isVibeRoute])

  // 3a. Scroll on timeline updates without smooth-scrolling across rooms or yanking
  // an untouched/reading user after they already started scrolling up.
  useEffect(() => {
    const lastMsg = timelineItems.length ? timelineItems[timelineItems.length - 1] : null
    const lastId = lastMsg ? lastMsg.id : null
    const isMineMessage = isOwnChatMessage(lastMsg, chatUser?.id, chatUser?.username)
    const el = messagesContainerRef.current
    const distanceToBottom = el
      ? Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight)
      : 0
    const prevMeta = lastRenderedMessageIdRef.current
    const decision = decideMessageUpdateScroll({
      prevRoomId: prevMeta.roomId,
      prevLastId: prevMeta.lastId,
      nextRoomId: activeRoomId,
      nextLastId: lastId,
      isMineMessage,
      showScrollBottomFab,
      userInteracted: pinStateRef.current.userInteracted,
      distanceToBottom,
    })
    lastRenderedMessageIdRef.current = decision.nextMeta

    if (decision.action === 'unread') {
      if (!lastMsg?._isCallEvent) {
        setUnreadBelowCount((c) => c + 1)
      }
    } else if (decision.action === 'instant') {
      scrollToBottom(false)
      if (el) pinStateRef.current.expectedTop = el.scrollTop
    } else if (decision.action === 'smooth') {
      if (decision.clearUserInteracted) {
        // A fresh page replacing the cache can also end with our message.
        // Keep any opening pin until the new rows and media have settled.
        pinStateRef.current.userInteracted = false
      }
      scrollToBottom(true)
    }
  }, [activeRoomId, timelineItems, scrollToBottom, showScrollBottomFab, chatUser?.id, chatUser?.username])

  // 3b. Keep the typing bubble inside the viewport when the reader is already
  // near the bottom, without ever yanking someone scrolling older history.
  useEffect(() => {
    if (!peerTyping || showScrollBottomFab) return
    const el = messagesContainerRef.current
    if (!el) return
    const distanceToBottom = el.scrollHeight - el.scrollTop - el.clientHeight
    if (pinStateRef.current.userInteracted && distanceToBottom > 48) return
    if (distanceToBottom <= 140) {
      const rafId = requestAnimationFrame(() => scrollToBottom(true))
      return () => cancelAnimationFrame(rafId)
    }
  }, [peerTyping, showScrollBottomFab, scrollToBottom])

  // 3c. The first batch can arrive long after the room opens. Start the
  // settle window with actual rows, then follow image and viewport resizes.
  const hasTimelineItems = timelineItems.length > 0
  useLayoutEffect(() => {
    const el = messagesContainerRef.current
    const contentEl = messagesContentRef.current
    const state = pinStateRef.current
    if (!displayedRoomId || !hasTimelineItems || !el || !contentEl || !state.active || state.userInteracted) return
    state.settleUntil = Date.now() + INITIAL_SETTLE_PIN_MS
    const pin = () => {
      if (state === pinStateRef.current) pinOpeningRoomToBottom(state, el)
    }
    pin()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(pin)
    observer?.observe(contentEl)
    observer?.observe(el)
    const stopTimer = setTimeout(() => {
      state.active = false
      observer?.disconnect()
    }, INITIAL_SETTLE_PIN_MS)
    return () => {
      clearTimeout(stopTimer)
      observer?.disconnect()
    }
  }, [displayedRoomId, mobileView, roomReselection, hasTimelineItems])

  // The timeline and the slice rendered by ChatMessageList can commit in
  // separate renders. Position the final slice before the browser paints it.
  useLayoutEffect(() => {
    if (!hasTimelineItems || messageWindow.end !== groupedMessagesRef.current.length) return
    pinOpeningRoomToBottom(pinStateRef.current, messagesContainerRef.current)
  }, [messageWindow, hasTimelineItems])

  // Sound Effects preference: chime once for a new incoming message in the
  // open room. Room switches and older-page merges are treated as baseline.
  useEffect(() => {
    const last = messages.length ? messages[messages.length - 1] : null
    if (!activeRoomId || !last || last.id == null) return

    const previous = lastSoundEventRef.current
    const roomChanged = !sameId(previous.roomId, activeRoomId)
    const isNewMessage = !roomChanged && !sameId(previous.id, last.id)
    lastSoundEventRef.current = { roomId: activeRoomId, id: last.id }

    if (!isNewMessage || !chatSounds) return
    if (isOwnChatMessage(last, chatUser?.id, chatUser?.username)) return
    if (isRoomMuted(activeRoomId)) return
    playChatSound()
  }, [messages, activeRoomId, chatUser?.id, chatUser?.username, chatSounds, playChatSound, isRoomMuted])

  // Android hardware back: close overlays, then leave the open chat for the
  // conversation list, and only exit the app from the list itself.
  const backHandlerStateRef = useRef({})
  useEffect(() => {
    backHandlerStateRef.current = {
      permissionRequest,
      appOnlyNoticeTitle,
      privacyShieldTarget,
      viewOnceMsg,
      videoSendModal,
      incomingShare,
      showCapsuleModal,
      showMemoriesModal,
      showGhostModal,
      showStatusComposer,
      statusViewerState,
      showMoodModal,
      dismissMood,
      confirmDialog,
      imageSendModal,
      forwardMessage,
      handleRequestCloseImageSendModal,
      selectedPreviewImage,
      friendQuickActionsTarget,
      showFriendsMenu,
      showDisappearingModal,
      showPollSheet,
      showContactInfoModal,
      showSafetyVerificationModal,
      showAddGroupMembers,
      showCreateGroupModal,
      showMuteModal,
      showWallpaperModal,
      showStarredModal,
      showPwaInstallModal,
      showReportModal,
      showFullScreenPromptModal,
      showNotificationSettings,
      showManageStorageModal,
      showNotificationsDrawer,
      showBroadcastComposer,
      showProfileDrawer,
      showAddFriendModal,
      showAttachmentTray,
      showEmojiPicker,
      showMobileListMenu,
      showMobileChatMenu,
      actionMessage,
      editingId,
      showMenu,
      showChatLockPinSetup,
      isActiveChatLocked,
      mobileView
    }
  })

  // Single source of truth for "close the topmost layer" — used by Android
  // hardware Back AND by the mobile edge swipe (see handleEdgeTouchStart), so
  // a swipe can never slide the chat pane out from under a still-open sheet,
  // menu, picker or call UI. Order is topmost-first (calls, then dialogs /
  // sheets / popovers, then editing, then leaving the chat) and is unchanged
  // from the original hardware-back handler.
  const closeTopmostOverlay = useCallback(() => {
    if (backHandlerStateRef.current.permissionRequest) {
      backHandlerStateRef.current.permissionRequest.finish('cancel')
      return true
    }
    const storeState = useChatStore.getState()
    const c = storeState.activeCall
    const uid = storeState.chatUser?.id
    const callFullscreen = Boolean(
      c && !storeState.callIsMinimized
      && (c.state === 'active' || (c.state === 'ringing' && String(c.callerId) === String(uid)))
    )
    if (callFullscreen) { storeState.minimizeCall(); return true }
    if (storeState.callEndedInfo) { storeState.dismissCallEnded(); return true }
    if (storeState.callHistoryOpen) { storeState.closeCallHistory(); return true }

    const s = backHandlerStateRef.current
    if (s.viewOnceMsg) {
      if (viewOnceCloseRef.current) viewOnceCloseRef.current()
      else setViewOnceMsg(null)
      return true
    }
    if (s.videoSendModal) { setVideoSendModal(null); return true }
    if (s.incomingShare) { setIncomingShare(null); return true }
    if (s.appOnlyNoticeTitle) {
      setAppOnlyNoticeTitle('')
      setAppOnlyNoticeMeta(null)
      return true
    }
    if (s.privacyShieldTarget) { setPrivacyShieldTarget(null); return true }
    if (s.statusViewerState) { setStatusViewerState(null); return true }
    if (useSocial.getState().panel) { closeMusic(); return true }
    if (dismissChatPlayerRef.current?.()) return true
    if (s.showStatusComposer) { setShowStatusComposer(false); return true }
    if (s.showCapsuleModal) { setShowCapsuleModal(false); return true }
    if (s.showMemoriesModal) { setShowMemoriesModal(false); return true }
    if (s.showGhostModal) { setShowGhostModal(false); return true }
    if (s.showMoodModal) { s.dismissMood(); return true }
    if (s.confirmDialog) { cancelConfirmDialog(); return true }
    if (s.imageSendModal?.items?.length) {
      s.handleRequestCloseImageSendModal?.()
      return true
    }
    if (s.forwardMessage) { setForwardMessage(null); setForwardSearch(''); return true }
    if (s.selectedPreviewImage) { handleClosePreview(); return true }
    if (s.friendQuickActionsTarget) { setFriendQuickActionsTarget(null); return true }
    if (s.showFriendsMenu) { setShowFriendsMenu(false); return true }
    if (s.showMobileListMenu) { setShowMobileListMenu(false); return true }
    if (s.showMobileChatMenu) { setShowMobileChatMenu(false); return true }
    if (s.showSafetyVerificationModal) { setShowSafetyVerificationModal(false); return true }
    if (s.showDisappearingModal) { setShowDisappearingModal(false); return true }
    if (s.showStarredModal) { setShowStarredModal(false); return true }
    if (s.showMuteModal) { setShowMuteModal(false); return true }
    if (s.showWallpaperModal) { setShowWallpaperModal(false); return true }
    if (s.showAddGroupMembers) { setShowAddGroupMembers(false); return true }
    if (s.showCreateGroupModal) { setShowCreateGroupModal(false); return true }
    if (s.showPollSheet) { setShowPollSheet(false); return true }
    if (s.showContactInfoModal) { setShowContactInfoModal(false); return true }
    if (s.showPwaInstallModal) { setShowPwaInstallModal(false); return true }
    if (s.showReportModal) { setShowReportModal(false); return true }
    if (s.showBroadcastComposer) { setShowBroadcastComposer(false); return true }
    if (s.showFullScreenPromptModal) { setShowFullScreenPromptModal(false); return true }
    if (s.showNotificationSettings) { setShowNotificationSettings(false); return true }
    if (s.showManageStorageModal) { setShowManageStorageModal(false); return true }
    if (s.showNotificationsDrawer) { setShowNotificationsDrawer(false); return true }
    if (s.showProfileDrawer) { setShowProfileDrawer(false); return true }
    if (s.showAddFriendModal) { setShowAddFriendModal(false); return true }
    if (s.showAttachmentTray) { setShowAttachmentTray(false); return true }
    if (s.showEmojiPicker) { setShowEmojiPicker(false); return true }
    if (s.actionMessage) { setActionMessage(null); return true }
    if (s.editingId) { setEditingId(null); return true }
    if (s.showChatLockPinSetup) {
      pendingLockRoomIdRef.current = null
      setShowChatLockPinSetup(false)
      return true
    }
    if (s.isActiveChatLocked) {
      handleCloseLockedChat()
      return true
    }
    if (s.showMenu) { setShowMenu(false); return true }
    return false
  }, [handleClosePreview, cancelConfirmDialog, handleCloseLockedChat])

  // True while any layer above the chat pane is open. The edge swipe checks
  // this at touchstart (via ref) to decide between "drag pane" and
  // "dismiss topmost layer on release", mirroring hardware Back exactly.
  const hasOpenOverlay = useCallback(() => {
    if (backHandlerStateRef.current.permissionRequest) return true
    const storeState = useChatStore.getState()
    const c = storeState.activeCall
    const uid = storeState.chatUser?.id
    const callFullscreen = Boolean(
      c && !storeState.callIsMinimized
      && (c.state === 'active' || (c.state === 'ringing' && String(c.callerId) === String(uid)))
    )
    if (callFullscreen || storeState.callEndedInfo || storeState.callHistoryOpen || useSocial.getState().panel || dismissChatPlayerRef.current) return true
    const s = backHandlerStateRef.current
    return Boolean(
      s.viewOnceMsg || s.videoSendModal || s.incomingShare
      || s.appOnlyNoticeTitle || s.privacyShieldTarget || s.statusViewerState
      || s.showStatusComposer || s.showCapsuleModal || s.showMemoriesModal
      || s.showGhostModal || s.showMoodModal || s.confirmDialog
      || s.imageSendModal?.items?.length || s.forwardMessage
      || s.selectedPreviewImage || s.friendQuickActionsTarget
      || s.showFriendsMenu || s.showMobileListMenu || s.showMobileChatMenu
      || s.showSafetyVerificationModal || s.showDisappearingModal
      || s.showStarredModal || s.showMuteModal || s.showWallpaperModal
      || s.showAddGroupMembers || s.showCreateGroupModal
      || s.showPollSheet || s.showContactInfoModal || s.showPwaInstallModal || s.showReportModal
      || s.showBroadcastComposer || s.showFullScreenPromptModal
      || s.showNotificationSettings || s.showManageStorageModal
      || s.showNotificationsDrawer || s.showProfileDrawer
      || s.showAddFriendModal || s.showAttachmentTray || s.showEmojiPicker
      || s.actionMessage || s.editingId || s.showMenu
      || s.showChatLockPinSetup || s.isActiveChatLocked
    )
  }, [])

  closeTopmostOverlayRef.current = closeTopmostOverlay
  hasOpenOverlayRef.current = hasOpenOverlay

  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    return registerNativeBackHandler(() => {
      if (closeTopmostOverlay()) return true
      if (isVibeRouteRef.current) { navigate(CHATS_ROUTE, { replace: true }); return true }
      if (backHandlerStateRef.current.mobileView === 'chat') { setMobileView('list'); return true }
      return false
    })
  }, [closeTopmostOverlay, navigate])

  // Native incoming-call screen / notification action deep link:
  // jdlxchat://call/<call_id>?action=answer|decline
  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    let active = true
    let listener = null

    const handleUrl = async (rawUrl) => {
      if (!rawUrl) return
      try {
        const parsed = new URL(rawUrl)
        if (parsed.protocol !== 'jdlxchat:') return
        if (parsed.hostname === 'reconnect' || parsed.hostname === 'capsule' || parsed.hostname === 'room') {
          const roomId = parsed.pathname.replace(/^\/+/, '')
          if (roomId) {
            const store = useChatStore.getState()
            if (parsed.hostname === 'capsule') {
              store.trackInnovationEvent('secret_capsule', 'opened')
            }
            await store.fetchConversations()
            const current = useChatStore.getState()
            if (!active || !sameId(store.chatUser?.id, current.chatUser?.id)) return
            const conv = current.conversations.find((c) => sameId(c.id, roomId))
            if (conv) {
              openNotificationRoomRef.current(conv, parsed.hostname === 'reconnect')
              if (parsed.hostname === 'capsule') {
                store.fetchRoomCapsules(roomId)
              }
              scrollToBottom(false)
            }
          }
          return
        }
        if (parsed.hostname !== 'call') return
        const callId = parsed.pathname.replace(/^\/+/, '')
        const rawAction = parsed.searchParams.get('action')
        const action = rawAction === 'decline' ? 'decline' : rawAction === 'ring' ? 'ring' : 'answer'
        handleCallDeepLink(callId, action).catch(() => {})
      } catch {
        /* malformed deep link */
      }
    }

    ;(async () => {
      try {
        const { App } = await import('@capacitor/app')
        const sub = await App.addListener('appUrlOpen', ({ url }) => handleUrl(url))
        if (!active) {
          sub.remove().catch(() => {})
          return
        }
        listener = sub
        const launch = await App.getLaunchUrl().catch(() => null)
        if (launch?.url) handleUrl(launch.url)
      } catch (e) {
        console.warn('Call deep link handler unavailable:', e)
      }
    })()

    return () => {
      active = false
      if (listener) listener.remove().catch(() => {})
    }
  }, [handleCallDeepLink])

  // Some entry points (e.g. opening a direct chat from a profile) change
  // the active room in the store without going through the inbox handler.
  // Bind the composer to the actual account and room before the next paint.
  useLayoutEffect(() => {
    const previous = composerOwner.current
    const userId = chatUser?.id
    const sameAccount = String(previous.userId) === String(userId)
    if (sameAccount && String(previous.roomId) === String(activeRoomId)) return
    composerOwner.current = { userId, roomId: activeRoomId }
    setInputText(sameAccount && activeRoomId ? (drafts[activeRoomId] || '') : '')
    setEditingId(null)
    setMentionCaret(null)
    setReplyTo(null)
    requestAnimationFrame(adjustTextareaHeight)
  }, [activeRoomId, chatUser?.id, drafts, adjustTextareaHeight])

  // 5. Select a conversation thread
  // Device-audio picker used from the music menu ("Send from device").
  // On the web/PWA the browser file picker needs no permission and opens
  // directly. In the Android APK the system SAF picker grants per-file
  // access without a broad media permission, but we still request the
  // media-audio runtime permission first where the platform supports it so
  // OEM pickers that query MediaStore directly can see device audio; the
  // picker then opens regardless of the outcome — a denial never blocks
  // the SAF flow.
  const handleDeviceAudioPick = useCallback(async () => {
    closeMusic()
    setShowAttachmentTray(false)
    if (isCapacitorNative()) {
      try {
        await requestSingleAppPermission('mediaAudio')
      } catch {
        /* SAF picker below is the fallback and must still open */
      }
    }
    pauseBlurShield(8000)
    if (fileInputRef.current) {
      fileInputRef.current.accept = 'audio/*'
      fileInputRef.current.value = ''
      fileInputRef.current.click()
    }
  }, [])

  const handleSelectConversation = (conv, { fromReconnect = false } = {}) => {
    if (!conv) return
    triggerHaptic('light')
    if (activeRoomId && !sameId(activeRoomId, conv.id)) {
      if (!editingId && inputText) updateDraft(activeRoomId, inputText)
    }
    const isTeamChat = isTeamSystemIdentity(conv)
    if (isTeamChat) {
      setShowContactInfoModal(false)
      setFriendQuickActionsTarget(null)
      setShowMuteModal(false)
      setShowDisappearingModal(false)
      setShowWallpaperModal(false)
      setShowReportModal(false)
    }
    if (sameId(activeRoomId, conv.id) && !editingId && !inputText && drafts[conv.id]) {
      setInputText(drafts[conv.id])
    }
    setShowAttachmentTray(false)
    setShowEmojiPicker(false)
    if (sameId(activeRoomId, conv.id) && mobileView === 'chat') {
      setRoomReselection((version) => version + 1)
    }
    setMobileView('chat')
    selectConversation(conv, { fromReconnect })
    requestAnimationFrame(() => {
      adjustTextareaHeight()
    })
  }

  // Push listeners outlive a render. Always switch with the current draft
  // and reply state, the same way as a tap on the inbox.
  openNotificationRoomRef.current = (conv, reconnect = false) => {
    if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
    const enabled = reconnect && featureFlags?.reconnect_mvp !== false && reconnectSettings?.enabled
    handleSelectConversation(conv, { fromReconnect: Boolean(enabled) })
    if (enabled) {
      trackInnovationEvent('reconnect_mvp', 'opened')
      useChatStore.getState().fetchReconnectState()
    }
  }

  // On a cold notification launch the encrypted draft may arrive after the
  // room. Restore it only while the user hasn't started editing.
  useEffect(() => {
    if (sameId(activeRoomId, reconnectOpenedRoomId) && !editingId && !inputText && drafts[activeRoomId]) {
      setInputText(drafts[activeRoomId])
      requestAnimationFrame(adjustTextareaHeight)
    }
  }, [activeRoomId, reconnectOpenedRoomId, inputText, editingId, drafts, adjustTextareaHeight])

  // 6. Send message in active room

  const submitReport = async () => {
    const targetId = activeConversation?.other_user?.id
    if (!targetId) return
    const ok = await reportUser({
      userId: targetId,
      roomId: activeRoomId,
      reason: reportReason,
      details: reportDetails
    })
    setShowReportModal(false)
    setReportDetails('')
    if (ok) toast.success('Report submitted. Our team will review it.')
    else toast.error('Could not submit report')
  }

  const handleSendMessage = async (e) => {
    if (e) e.preventDefault()
    const trimmed = inputText.trim()
    if (!trimmed) return

    triggerHaptic('light')

    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }
    if (e2eeSendBlock && isSyncingEncryptionKeys && !editingId && !isBlockedConversation && !activeGroupPostRestricted) {
      // Keys are still syncing from the cached conversation. Like WhatsApp,
      // accept the message instantly as a pending bubble and flush it
      // through the normal encrypted send path as soon as keys land. The
      // bubble stays local-only until then; nothing is ever sent plaintext.
      const queueReplyToId = replyTo?.id || null
      const tempId = nextLocalMessageId()
      addOptimisticMediaMessage({
        id: tempId,
        room_id: activeRoomId,
        user_id: chatUser?.id,
        sender_type: 'user',
        sender_name: chatUser?.name || 'You',
        username: chatUser?.username,
        message: trimmed,
        media_url: null,
        message_type: 'text',
        view_once: 0,
        view_once_consumed_at: null,
        reply_to_id: queueReplyToId,
        created_at: new Date().toISOString(),
        is_read: 0,
        _pending: true,
        _failed: false,
      })
      const queuedBubble = useChatStore.getState().messages.find((m) => sameId(m.id, tempId))
      pendingKeySyncSendsRef.current = [...pendingKeySyncSendsRef.current, {
        roomId: activeRoomId, tempId, clientId: queuedBubble?._clientId || null, text: trimmed, replyToId: queueReplyToId,
      }]
      stopTyping(activeRoomId)
      setInputText('')
      setReplyTo(null)
      updateDraft(activeRoomId, '')
      setShowAttachmentTray(false)
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
      refreshEncryptionKeys(activeRoomId).catch(() => {})
      scrollToBottom(true)
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      return
    }
    if (activeGroupPostRestricted) {
      toast.error('Only group admins can send messages right now')
      return
    }

    // If currently editing a previously sent message
    if (editingId) {
      const targetId = editingId
      setEditingId(null)
      setInputText('')
      updateDraft(activeRoomId, '')
      if (textareaRef.current) textareaRef.current.style.height = 'auto'
      const ok = await editMessage(targetId, trimmed)
      if (ok) toast.success('Message edited')
      else toast.error('Could not edit message')
      return
    }

    const replyToId = replyTo?.id || null
    const pendingReply = replyTo
    stopTyping(activeRoomId)
    setInputText('')
    setReplyTo(null)
    updateDraft(activeRoomId, '')
    const finishAttempt = draftRecovery.begin(activeRoomId)
    setShowAttachmentTray(false)
    if (textareaRef.current) {
      textareaRef.current.style.height = 'auto'
    }

    let result
    try {
      result = await sendRoomMessage(activeRoomId, trimmed, null, 'text', replyToId)
    } catch {
      result = { success: false }
    }
    const canRestore = finishAttempt()
    const state = useChatStore.getState()
    if (!isConversationMountedRef.current || !sameId(state.chatUser?.id, chatUser?.id)) return
    const stillHere = sameId(state.activeRoomId, activeRoomId)
    if (!result.success) {
      if (canRestore) {
        updateDraft(activeRoomId, trimmed)
        if (stillHere) {
          setInputText((current) => current || trimmed)
          setReplyTo((current) => current || pendingReply)
          requestAnimationFrame(adjustTextareaHeight)
        }
      }
      toast.error(result.error || 'Failed to send message')
    } else if (stillHere) {
      scrollToBottom(true)
    }
  }

  const handleRetryMessage = useCallback(async (failedMsg) => {
    const targetRoomId = failedMsg?.room_id || activeRoomId
    if (!failedMsg || !targetRoomId) return
    // Keep the same optimistic bubble (and its _clientId) so the backend
    // deduplicates a send that actually committed before the timeout/500.
    const res = await sendRoomMessage(
      targetRoomId,
      failedMsg.message,
      failedMsg.media_url,
      failedMsg.message_type,
      failedMsg.reply_to_id,
      failedMsg.id,
      failedMsg._clientId,
      false,
      undefined,
      failedMsg.user_id
    )
    if (res && res.success === false && !res.deduped) {
      toast.error(res.error || 'Failed to send. Tap Retry.')
    }
  }, [activeRoomId, sendRoomMessage])

  // 7. Image attachment upload & rotation helper
  // Photos and videos send in Original quality by default so fine details stay
  // intact. Adaptive compression (1280px / ~320KB) runs only when the user opts
  // in via the Compress control or chooses Compress & Retry on oversized media.
  const compressImageFile = useCallback(async (file) => {
    return compressImageForChat(file, getImageCompressionOptions(false))
  }, [])

  const applyRotationToFile = useCallback(async (file, degrees) => {
    const normalized = ((Number(degrees) || 0) % 360 + 360) % 360
    if (!normalized || !file || file.type === 'image/gif') return file
    return new Promise((resolve) => {
      const img = new Image()
      const url = URL.createObjectURL(file)
      img.onload = () => {
        URL.revokeObjectURL(url)
        const rad = (normalized * Math.PI) / 180
        const is90or270 = normalized % 180 !== 0
        const canvas = document.createElement('canvas')
        canvas.width = is90or270 ? img.naturalHeight : img.naturalWidth
        canvas.height = is90or270 ? img.naturalWidth : img.naturalHeight
        const ctx = canvas.getContext('2d', { alpha: false })
        if (!ctx) return resolve(file)
        // Fill white background so transparent PNG/WebP images never turn black in JPEG
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.translate(canvas.width / 2, canvas.height / 2)
        ctx.rotate(rad)
        ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
        canvas.toBlob((blob) => {
          if (!blob) return resolve(file)
          const name = (file.name || 'image').replace(/\.[^.]+$/, '') + '.jpg'
          resolve(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() }))
        }, 'image/jpeg', 0.95)
      }
      img.onerror = () => {
        URL.revokeObjectURL(url)
        resolve(file)
      }
      img.src = url
    })
  }, [])

  const prepareImageForSend = useCallback(async (file, { rotation = 0, compress = false } = {}) => {
    let fileToProcess = file
    const normalizedRotation = ((Number(rotation) || 0) % 360 + 360) % 360
    if (normalizedRotation !== 0) {
      fileToProcess = await applyRotationToFile(fileToProcess, normalizedRotation)
    }
    const finalFile = compress
      ? await compressImageFile(fileToProcess)
      : fileToProcess
    const dims = await readImageDimensionsFromFile(finalFile)
    return {
      file: finalFile,
      width: dims.width,
      height: dims.height,
      size: finalFile?.size || 0,
    }
  }, [applyRotationToFile, compressImageFile])

  // Optimistic bubbles only ever render at ~300px, but they pointed at the
  // full-resolution original: iOS/Android kept that full-size decoded raster
  // alive for the whole upload (and in the decode cache after a cancel),
  // which could get the PWA process killed when the room re-rendered.
  // Swap the bubble to a small thumbnail blob instead. The upload payload
  // (_rawFile), preview modal, encryption and retry all keep the original
  // file untouched; this only changes what the bubble <img> decodes.
  const createBubbleThumbUrl = useCallback(async (file) => {
    try {
      if (!file || file.type === 'image/gif' || typeof createImageBitmap !== 'function') return null
      const dims = await readImageDimensionsFromFile(file)
      const longest = Math.max(Number(dims?.width) || 0, Number(dims?.height) || 0)
      if (!longest || longest <= 720) return null
      const scale = 720 / longest
      const targetW = Math.max(1, Math.round(dims.width * scale))
      const targetH = Math.max(1, Math.round(dims.height * scale))
      let bmp = null
      try {
        bmp = await createImageBitmap(file, {
          imageOrientation: 'from-image',
          resizeWidth: targetW,
          resizeHeight: targetH,
          resizeQuality: 'high',
        })
        const canvas = document.createElement('canvas')
        canvas.width = bmp.width || targetW
        canvas.height = bmp.height || targetH
        const ctx = canvas.getContext('2d', { alpha: false })
        if (!ctx) return null
        ctx.fillStyle = '#ffffff'
        ctx.fillRect(0, 0, canvas.width, canvas.height)
        ctx.drawImage(bmp, 0, 0)
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82))
        return blob ? URL.createObjectURL(blob) : null
      } finally {
        try { bmp?.close?.() } catch {}
      }
    } catch {
      return null
    }
  }, [])

  // Pass the room explicitly for batch uploads so switching conversations
  // mid-upload cannot redirect later files into the new room.
  // Size-aware upload deadline (min 60s, max 10m, assumes >= ~64 KB/s).
  const getUploadTimeoutMs = (file) => Math.min(
    10 * 60 * 1000,
    Math.max(60 * 1000, Math.ceil(((file && file.size) || 0) / (64 * 1024)) * 1000 + 30000)
  )

  const uploadSingleMediaWithProgress = useCallback((optimisticMsg, { beforeCommitSend = null } = {}) => {
    return new Promise((resolve) => {
      const job = getPendingUpload(optimisticMsg?.id)
      if (!job || job.busy) {
        resolve({ success: false, cancelled: !job, duplicate: Boolean(job) })
        return
      }
      job.busy = true
      let settled = false
      const finish = (result) => {
        if (!settled) {
          settled = true
          job.busy = false
          job.xhr = null
          resolve(result)
        }
      }

      const { id: tempId, _rawFile: file, _kind: kind, _caption: customCaption, room_id: targetRoomId } = optimisticMsg
      const cancelled = () => getPendingUpload(tempId) !== job ||
        !isOwnChatMessage(optimisticMsg, useChatStore.getState().chatUser?.id)
      const canOfferCompressRetry = kind === 'image' && !optimisticMsg._compressed

      const markFailed = (message, { canCompressRetry = false } = {}) => {
        if (cancelled()) {
          finish({ success: false, cancelled: true })
          return
        }
        updateMessageUploadState(tempId, {
          _uploading: false,
          _uploadFailed: true,
          _pending: false,
          _failReason: message,
          _canCompressRetry: Boolean(canCompressRetry),
        })
        toast.error(message)
        finish({ success: false, error: message })
      }

      ;(async () => {
        try {
          const storeState = useChatStore.getState()
          const targetConv = (storeState.conversations || []).find((c) => sameId(c.id, targetRoomId)) ||
            (sameId(activeConversation?.id, targetRoomId) ? activeConversation : null)
          const targetBlocked = Boolean(targetConv?.blocked_by_me || targetConv?.blocked_me)
          if (targetBlocked) {
            markFailed('Unblock this user to send attachments')
            return
          }
          if (!file || !targetRoomId) {
            markFailed('Attachment unavailable. Please re-select the file.')
            return
          }
          // Defense-in-depth validation right before XHR send so spoofed headers or
          // oversized files can never bypass selection handlers.
          const validation = await validateChatUploadFile(file, {
            allowedKinds: kind ? [kind] : ['image', 'audio', 'video', 'document']
          })
          if (cancelled()) {
            finish({ success: false, cancelled: true })
            return
          }
          if (!validation.ok) {
            markFailed(validation.error || 'Unsupported attachment type.', {
              canCompressRetry: canOfferCompressRetry && Boolean(validation.oversized),
            })
            return
          }

          const effectiveKind = kind || 'image'
          const roomE2EEState = resolveRoomEncryptionState(
            targetConv,
            storeState.identityKeypair || { privateKey: true },
            { identityNeedsPassphrase: Boolean(storeState.identityNeedsPassphrase) }
          )
          if (!roomE2EEState.canSend) {
            markFailed(roomE2EEState.warning)
            return
          }
          const shouldEncryptMedia = ENCRYPTED_MEDIA_KINDS.has(effectiveKind) && roomE2EEState?.mode === 'v2_ready'
          let encResult = null
          const formData = new FormData()
          if (shouldEncryptMedia) {
            encResult = await encryptMediaFile(file, targetRoomId, effectiveKind)
            if (cancelled()) {
              finish({ success: false, cancelled: true })
              return
            }
            formData.append('file', encResult.encryptedBlob, encResult.uploadFilename)
            formData.append('encrypted', '1')
          } else {
            formData.append('file', file, normalizeUploadFilename(file, effectiveKind))
            if (kind === 'image' && !optimisticMsg._compressed) {
              formData.append('original', '1')
            }
          }
          formData.append('room_id', String(targetRoomId))
          formData.append('expected_sender_id', String(optimisticMsg.user_id))
          formData.append('kind', effectiveKind)

          const startUpload = (initialToken, isRetry = false) => {
            if (cancelled()) {
              finish({ success: false, cancelled: true })
              return
            }

            let authToken = initialToken || getMemoryChatToken() || useChatStore.getState().chatToken || chatToken
            if (!authToken) {
              markFailed('Session expired while uploading. Tap Retry to send again.')
              return
            }

            updateMessageUploadState(tempId, {
              _uploading: true,
              _pending: true,
              _uploadProgress: 0,
              _uploadFailed: false,
              _failed: false,
              _canCompressRetry: false,
              _failReason: null
            })

            const xhr = new XMLHttpRequest()
            xhr.withCredentials = true
            job.xhr = xhr

            // Hard deadline per upload attempt. Without it a stalled connection left
            // the bubble "uploading" forever (the only way out was manual cancel).
            xhr.timeout = getUploadTimeoutMs(file)

            xhr.upload.onprogress = (event) => {
              if (event.lengthComputable && job.xhr === xhr && !cancelled()) {
                const percent = Math.min(98, Math.round((event.loaded / event.total) * 100))
                updateMessageUploadState(tempId, { _uploadProgress: percent })
              }
            }

            xhr.onload = async () => {
              job.xhr = null
              if (cancelled()) {
                finish({ success: false, cancelled: true })
                return
              }

              // The direct XHR bypasses apiFetch, so it must participate in the
              // same token rotation. On an expired access token, refresh once and
              // retry the same upload/bubble instead of failing.
              if (xhr.status === 401 && !isRetry) {
                let latestToken = getMemoryChatToken() || useChatStore.getState().chatToken

                if (!latestToken || latestToken === authToken) {
                  const refreshResult = await refreshChatAccessToken()
                  latestToken = refreshResult?.token || null
                }

                if (cancelled()) {
                  finish({ success: false, cancelled: true })
                  return
                }
                if (latestToken && latestToken !== authToken) {
                  startUpload(latestToken, true)
                  return
                }
                markFailed('Session expired while uploading. Tap Retry to send again.')
                return
              }

              if (xhr.status >= 200 && xhr.status < 300) {
                try {
                  const json = JSON.parse(xhr.responseText)
                  if (json.success && json.data?.url) {
                    if (typeof beforeCommitSend === 'function') {
                      try {
                        await beforeCommitSend()
                      } catch { /* never block subsequent commit */ }
                    }
                    if (cancelled()) {
                      finish({ success: false, cancelled: true })
                      return
                    }
                    updateMessageUploadState(tempId, {
                      _uploadProgress: 100,
                      _uploading: false,
                      _uploadFailed: false,
                      media_url: json.data.url
                    })
                    const trimmedCaption = (customCaption && customCaption.trim()) ? customCaption.trim() : ''
                    const defaultCaptions = {
                      image: '',
                      audio: 'Sent an audio attachment',
                      video: 'Sent a video attachment',
                      document: 'Sent a document attachment'
                    }
                    let finalMessage = trimmedCaption || (defaultCaptions[json.data.media_kind || kind] ?? '')
                    const sendOpts = { viewOnce: Boolean(optimisticMsg._viewOnce) }
                    if (encResult) {
                      seedEncryptedMediaCache({
                        url: json.data.url,
                        keyB64: encResult.keyB64,
                        blob: file.type === encResult.mime ? file : new Blob([file], { type: encResult.mime }),
                      })
                      finalMessage = trimmedCaption
                      sendOpts.encryptedMediaEnvelope = buildEncryptedMediaEnvelope({
                        keyB64: encResult.keyB64,
                        mime: encResult.mime,
                        name: encResult.name,
                        size: encResult.size,
                        kind: encResult.kind,
                        caption: trimmedCaption,
                      })
                    }

                    const sendRes = await sendRoomMessage(
                      targetRoomId,
                      finalMessage,
                      json.data.url,
                      json.data.media_kind || kind,
                      null,
                      tempId,
                      optimisticMsg?._clientId || null,
                      true,
                      undefined,
                      optimisticMsg.user_id,
                      sendOpts
                    )
                    const current = useChatStore.getState()
                    if (isConversationMountedRef.current && sameId(current.chatUser?.id, optimisticMsg.user_id)) {
                      if (sendRes?.success && sameId(current.activeRoomId, targetRoomId)) scrollToBottom(true)
                      else if (sendRes?.error) toast.error(sendRes.error)
                    }
                    finish(sendRes || { success: true })
                    return
                  }
                } catch (err) {
                  console.warn('Upload parse error:', err)
                }
              }

              let serverErrorMsg = null
              try {
                const errJson = JSON.parse(xhr.responseText || '{}')
                serverErrorMsg = [errJson?.message, errJson?.error].find(
                  (v) => typeof v === 'string' && v.trim()
                ) || null
              } catch { /* non-JSON body */ }

              const kindLabel = kind === 'image' ? 'photo' : (kind || 'file')
              const isSizeError = xhr.status === 413 || /too large|entity|under \d+\s*mb|limit|size|exceed/i.test(serverErrorMsg || '')
              const isHeavyOriginalImage = canOfferCompressRetry && (isSizeError || (file?.size || 0) >= 2 * 1024 * 1024)
              markFailed(
                xhr.status === 401
                  ? 'Session expired while uploading. Tap Retry to send again.'
                  : isSizeError && canOfferCompressRetry
                    ? `Photo is too large for the server${file?.size ? ` (${formatMediaByteSize(file.size)})` : ''}. Tap Compress & Retry to send.`
                    : isHeavyOriginalImage
                      ? `${serverErrorMsg || `Server had trouble with this ${kindLabel}.`} Tap Compress & Retry to send faster.`
                      : (serverErrorMsg || `Upload failed. Tap Retry on ${kindLabel}.`),
                { canCompressRetry: isHeavyOriginalImage }
              )
            }

            xhr.onerror = () => {
              const isHeavyOriginalImage = canOfferCompressRetry && (file?.size || 0) >= 2 * 1024 * 1024
              markFailed(
                isHeavyOriginalImage
                  ? 'Upload interrupted. Tap Retry or Compress & Retry to send faster.'
                  : 'Network error during upload. Tap Retry.',
                { canCompressRetry: isHeavyOriginalImage }
              )
            }

            xhr.ontimeout = () => {
              const isHeavyOriginalImage = canOfferCompressRetry && (file?.size || 0) >= 2 * 1024 * 1024
              markFailed(
                isHeavyOriginalImage
                  ? 'Upload timed out on heavy photo. Tap Compress & Retry to shrink & send.'
                  : 'Upload timed out. Tap Retry to send again.',
                { canCompressRetry: isHeavyOriginalImage }
              )
            }

            xhr.onabort = () => markFailed('Upload interrupted. Tap Retry.')

            xhr.open('POST', `${API_BASE_URL}/chat/upload`)
            xhr.setRequestHeader('Authorization', `Bearer ${authToken}`)
            xhr.send(formData)
          }

          startUpload(useChatStore.getState().chatToken || chatToken)
        } catch (err) {
          console.warn('Upload setup failed:', err)
          markFailed('Failed to upload attachment. Tap Retry.')
        }
      })()
    })
  }, [API_BASE_URL, chatToken, activeConversation, sendRoomMessage, scrollToBottom, updateMessageUploadState])

  const uploadChatMedia = useCallback((file, kind, customCaption = null, targetRoomId = null, sendOptions = {}) => {
    const roomId = targetRoomId || activeRoomId
    if (!roomId) {
      toast.error('Please select a conversation first')
      return false
    }
    const storeState = useChatStore.getState()
    const targetConv = (storeState.conversations || []).find((c) => sameId(c.id, roomId)) ||
      (sameId(activeConversation?.id, roomId) ? activeConversation : null)
    if (targetConv?.blocked_by_me || targetConv?.blocked_me) {
      toast.error('Unblock this user to send attachments')
      return false
    }
    const targetE2EEPolicy = resolveRoomEncryptionState(
      targetConv,
      storeState.identityKeypair || { privateKey: true },
      { identityNeedsPassphrase: Boolean(storeState.identityNeedsPassphrase) }
    )
    if (!targetE2EEPolicy.canSend) {
      toast.error(targetE2EEPolicy.warning)
      if (targetE2EEPolicy.reason === 'pin_required') {
        openRecoverySetup()
      }
      return false
    }
    if (!file) return false

    const localBlobUrl = URL.createObjectURL(file)
    const tempId = nextLocalMessageId()
    const optimisticMsg = {
      id: tempId,
      room_id: roomId,
      user_id: chatUser?.id,
      sender_type: 'user',
      sender_name: chatUser?.name || 'You',
      username: chatUser?.username,
      message: (customCaption && customCaption.trim()) || '',
      media_url: localBlobUrl,
      _previewUrl: localBlobUrl,
      message_type: kind || 'document',
      view_once: sendOptions?.viewOnce ? 1 : 0,
      view_once_consumed_at: null,
      _viewOnce: Boolean(sendOptions?.viewOnce),
      created_at: new Date().toISOString(),
      is_read: 0,
      _pending: true,
      _uploading: true,
      _uploadProgress: 0,
      _uploadFailed: false,
      _failed: false,
      _rawFile: file,
      _caption: (customCaption && customCaption.trim()) || '',
      _kind: kind || 'document',
    }
    addOptimisticMediaMessage(optimisticMsg)
    scrollToBottom(true)
    uploadSingleMediaWithProgress(optimisticMsg)
    return true
  }, [activeRoomId, activeConversation, chatUser, addOptimisticMediaMessage, scrollToBottom, uploadSingleMediaWithProgress])

  const handleRetryUpload = useCallback((msg) => {
    if (!msg || !msg._rawFile) {
      toast.error('Cannot retry. Please re-select the file.')
      return
    }
    uploadSingleMediaWithProgress(msg)
  }, [uploadSingleMediaWithProgress])

  const handleCompressAndRetryUpload = useCallback(async (msg) => {
    if (!msg || !msg._rawFile) {
      toast.error('Cannot compress & retry. Please re-select the photo.')
      return
    }
    const job = getPendingUpload(msg.id)
    if (!job || job.busy) return
    job.busy = true
    const oldPreviewUrl = msg._previewUrl
    updateMessageUploadState(msg.id, {
      _uploading: true,
      _pending: true,
      _uploadProgress: 0,
      _uploadFailed: false,
      _failed: false,
      _canCompressRetry: false,
      _failReason: null,
    })
    try {
      const compressedFile = await compressImageFile(msg._rawFile)
      if (getPendingUpload(msg.id) !== job) return
      const nextFile = compressedFile || msg._rawFile
      const nextPreviewUrl = nextFile !== msg._rawFile ? URL.createObjectURL(nextFile) : msg._previewUrl
      const nextMsg = {
        ...msg,
        _rawFile: nextFile,
        _previewUrl: nextPreviewUrl,
        media_url: nextPreviewUrl,
        _compressed: true,
        _canCompressRetry: false,
        _uploadFailed: false,
        _failed: false,
      }
      updateMessageUploadState(msg.id, {
        _rawFile: nextFile,
        _previewUrl: nextPreviewUrl,
        media_url: nextPreviewUrl,
        _compressed: true,
        _canCompressRetry: false,
      })
      if (oldPreviewUrl && nextPreviewUrl !== oldPreviewUrl && oldPreviewUrl.startsWith('blob:')) {
        setTimeout(() => {
          try { URL.revokeObjectURL(oldPreviewUrl) } catch {}
        }, 120)
      }
      job.busy = false
      uploadSingleMediaWithProgress(nextMsg)
    } catch (err) {
      job.busy = false
      if (getPendingUpload(msg.id) !== job) return
      console.warn('Compress & retry failed:', err)
      updateMessageUploadState(msg.id, {
        _uploading: false,
        _pending: false,
        _uploadFailed: true,
        _canCompressRetry: true,
        _failReason: 'Failed to compress photo. Try Retry or choose a smaller file.',
      })
      toast.error('Could not compress photo for retry.')
    }
  }, [compressImageFile, updateMessageUploadState, uploadSingleMediaWithProgress])

  const handleRetryAnyMessage = useCallback((msg) => {
    const strategy = classifyRetryStrategy(msg)
    if (strategy === 'none') return
    if (strategy === 'upload') {
      handleRetryUpload(msg)
      return
    }
    handleRetryMessage(msg)
  }, [handleRetryUpload, handleRetryMessage])

  const handleRetryAlbum = useCallback((albumMessages) => {
    (albumMessages || []).forEach((pm) => {
      if (pm && (pm._uploadFailed || pm._failed)) {
        handleRetryAnyMessage(pm)
      }
    })
  }, [handleRetryAnyMessage])

  const handleCancelUpload = useCallback((tempId) => {
    removeOptimisticMessage(tempId)
    toast('Removed unsent message', { icon: '🗑️' })
  }, [removeOptimisticMessage])

  // ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL HANDLERS ──
  const openImageSendPreview = async (
    files,
    {
      appendOnly = false,
      expectedEpoch = null,
      targetRoomId = activeRoomIdRef.current,
      initialCaption = '',
    } = {}
  ) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      return
    }
    const rawList = Array.isArray(files) ? files : [files]
    if (!rawList.length) return

    const opEpoch = expectedEpoch ?? imageSendEpochRef.current
    const existingCount = appendOnly ? (imageSendModalRef.current?.items?.length || 0) : 0
    const remainingSlots = Math.max(0, MAX_IMAGE_BATCH_COUNT - existingCount)
    if (remainingSlots <= 0) {
      toast.error(`You can send up to ${MAX_IMAGE_BATCH_COUNT} photos at once`)
      return
    }
    const fileList = rawList.length > remainingSlots ? rawList.slice(0, remainingSlots) : rawList
    if (rawList.length > remainingSlots) {
      toast(
        appendOnly
          ? `Only ${remainingSlots} more photo${remainingSlots === 1 ? '' : 's'} added (max ${MAX_IMAGE_BATCH_COUNT} per batch)`
          : `Only the first ${MAX_IMAGE_BATCH_COUNT} photos were added (max ${MAX_IMAGE_BATCH_COUNT} per batch)`,
        { icon: 'ℹ️' }
      )
    }

    const wasMobileChat =
      mobileViewRef.current === 'chat' &&
      typeof window !== 'undefined' &&
      window.innerWidth < 768
    const roomChanged =
      Boolean(targetRoomId) &&
      String(targetRoomId) !== String(activeRoomIdRef.current || '')
    const epochCancelled = opEpoch !== imageSendEpochRef.current
    const missingAppendTarget = appendOnly && !imageSendModalRef.current?.items?.length
    const leftMobileChat = !appendOnly && wasMobileChat && mobileViewRef.current !== 'chat'

    if (
      !isConversationMountedRef.current ||
      roomChanged ||
      epochCancelled ||
      missingAppendTarget ||
      leftMobileChat
    ) {
      return
    }

    const baseNow = Date.now()
    const newItems = fileList.map((file, idx) => {
      const url = URL.createObjectURL(file)
      imageSendUrlsRef.current.add(url)
      return {
        id: `img-${baseNow}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
        file,
        url,
        rotation: 0,
        caption: idx === 0 && !appendOnly ? String(initialCaption || '') : '',
        width: 0,
        height: 0,
        size: file.size,
        preparedKey: null,
        preparedFile: null,
        preparedWidth: 0,
        preparedHeight: 0,
        preparedSize: 0,
      }
    })

    // Open or append immediately (0ms wait) so large multi-photo batches never freeze UI.
    setImageSendModal((prev) => {
      if (prev && prev.items) {
        const combinedItems = [...prev.items, ...newItems]
        const nextState = {
          ...prev,
          compressEnabled: Boolean(prev.compressEnabled),
          items: combinedItems,
          activeIndex: combinedItems.length - 1,
        }
        imageSendModalRef.current = nextState
        return nextState
      }
      if (appendOnly) {
        return prev
      }
      const nextState = {
        items: newItems,
        activeIndex: 0,
        showEmoji: false,
        compressEnabled: false,
        viewOnce: false,
      }
      imageSendModalRef.current = nextState
      return nextState
    })

    // Hydrate natural dimensions asynchronously without blocking preview display.
    newItems.forEach((created) => {
      readImageDimensionsFromFile(created.file)
        .then((dims) => {
          if (!dims.width || !dims.height) return
          if (!isConversationMountedRef.current || opEpoch !== imageSendEpochRef.current) return
          setImageSendModal((prev) => {
            if (!prev?.items?.length) return prev
            let changed = false
            const updatedItems = prev.items.map((it) => {
              if (it.id !== created.id || (it.width && it.height)) return it
              changed = true
              return { ...it, width: dims.width, height: dims.height }
            })
            return changed ? { ...prev, items: updatedItems } : prev
          })
        })
        .catch(() => {})
    })
  }

  const handleCloseImageSendModal = useCallback(() => {
    imageSendEpochRef.current += 1
    imageSendModalRef.current = null
    const urlsToRevoke = Array.from(imageSendUrlsRef.current)
    imageSendUrlsRef.current.clear()
    setImageSendModal(null)
    if (urlsToRevoke.length > 0) {
      urlsToRevoke.forEach((url) => imageSendPendingRevokeRef.current.add(url))
      const timerId = setTimeout(() => {
        imageSendRevokeTimersRef.current.delete(timerId)
        urlsToRevoke.forEach((url) => {
          imageSendPendingRevokeRef.current.delete(url)
          try { URL.revokeObjectURL(url) } catch {}
        })
      }, 260)
      imageSendRevokeTimersRef.current.add(timerId)
    }
    if (fileInputRef.current) fileInputRef.current.value = ''
    if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
  }, [])

  const handleRequestCloseImageSendModal = useCallback(() => {
    const current = imageSendModalRef.current
    const items = current?.items || []
    const hasTypedCaption = items.some((it) => Boolean(it?.caption && it.caption.trim()))
    if (!hasTypedCaption) {
      handleCloseImageSendModal()
      return
    }
    triggerHaptic('light')
    requestConfirm({
      title: items.length > 1 ? 'Discard photo captions?' : 'Discard photo caption?',
      message: items.length > 1
        ? 'Your typed captions and selected photos will be discarded.'
        : 'Your typed caption will be discarded.',
      confirmLabel: 'Discard',
      cancelLabel: 'Keep editing',
      destructive: true,
      icon: 'trash',
      onConfirm: () => handleCloseImageSendModal(),
    })
  }, [handleCloseImageSendModal, requestConfirm])

  const handleRotateActiveImage = useCallback(() => {
    setImageSendModal((prev) => {
      if (!prev || !prev.items[prev.activeIndex]) return prev
      const cur = prev.items[prev.activeIndex]
      if (cur.file?.type === 'image/gif') return prev
      const nextItems = [...prev.items]
      nextItems[prev.activeIndex] = {
        ...cur,
        rotation: (cur.rotation + 90) % 360,
      }
      return { ...prev, items: nextItems }
    })
  }, [])

  const activeImagePreviewItem = imageSendModal?.items?.[imageSendModal?.activeIndex] || imageSendModal?.items?.[0] || null
  const activeImagePreviewId = activeImagePreviewItem?.id || null
  const activeImagePreviewRotation = activeImagePreviewItem?.rotation || 0
  const activeImagePreviewCompress = Boolean(imageSendModal?.compressEnabled)
  const activeImagePreviewModeKey = activeImagePreviewCompress ? 'compressed' : 'original'

  // Pre-compute actual output resolution & byte size for the active preview item
  // so header stats truthfully reflect Original vs Compressed before sending.
  useEffect(() => {
    if (!activeImagePreviewItem?.file || !activeImagePreviewId) return undefined
    const normalizedRotation = ((Number(activeImagePreviewRotation) || 0) % 360 + 360) % 360
    const targetKey = `${activeImagePreviewModeKey}:${normalizedRotation}`
    if (activeImagePreviewItem.preparedKey === targetKey && activeImagePreviewItem.preparedFile) {
      return undefined
    }

    let cancelled = false
    prepareImageForSend(activeImagePreviewItem.file, {
      rotation: normalizedRotation,
      compress: activeImagePreviewCompress,
    }).then((prepared) => {
      if (cancelled) return
      setImageSendModal((prev) => {
        if (!prev?.items?.length) return prev
        const currentCompress = Boolean(prev.compressEnabled)
        if (currentCompress !== activeImagePreviewCompress) return prev
        let changed = false
        const nextItems = prev.items.map((item) => {
          if (item.id !== activeImagePreviewId) return item
          const itemRot = ((Number(item.rotation) || 0) % 360 + 360) % 360
          if (itemRot !== normalizedRotation) return item
          changed = true
          return {
            ...item,
            preparedKey: targetKey,
            preparedFile: prepared.file,
            preparedWidth: prepared.width,
            preparedHeight: prepared.height,
            preparedSize: prepared.size,
          }
        })
        return changed ? { ...prev, items: nextItems } : prev
      })
    }).catch(() => {})

    return () => {
      cancelled = true
    }
  }, [
    activeImagePreviewId,
    activeImagePreviewItem,
    activeImagePreviewCompress,
    activeImagePreviewModeKey,
    activeImagePreviewRotation,
    prepareImageForSend,
  ])

  // Pre-Send Image Preview keyboard controls: ESC to dismiss, R to rotate, Left/Right to switch
  useEffect(() => {
    if (!imageSendModal) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        if (!confirmDialog) handleRequestCloseImageSendModal()
        return
      }
      const tag = document.activeElement?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'r' || e.key === 'R') {
        handleRotateActiveImage()
      } else if (e.key === 'ArrowLeft') {
        setImageSendModal((prev) => (
          prev && prev.activeIndex > 0 ? { ...prev, activeIndex: prev.activeIndex - 1 } : prev
        ))
      } else if (e.key === 'ArrowRight') {
        setImageSendModal((prev) => (
          prev && prev.activeIndex < (prev.items?.length || 1) - 1 ? { ...prev, activeIndex: prev.activeIndex + 1 } : prev
        ))
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [imageSendModal, confirmDialog, handleRequestCloseImageSendModal, handleRotateActiveImage])

  useEffect(() => {
    if (!imageSendModal?.items?.length) return
    const strip = previewThumbStripRef.current
    if (!strip) return
    const activeThumb = strip.querySelector(`[data-preview-thumb-idx="${imageSendModal.activeIndex}"]`)
    if (activeThumb && typeof activeThumb.scrollIntoView === 'function') {
      activeThumb.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' })
    }
  }, [imageSendModal?.activeIndex, imageSendModal?.items?.length])

  const handleCaptionChange = (val) => {
    setImageSendModal((prev) => {
      if (!prev || !prev.items[prev.activeIndex]) return prev
      const nextItems = [...prev.items]
      nextItems[prev.activeIndex] = {
        ...nextItems[prev.activeIndex],
        caption: val,
      }
      return { ...prev, items: nextItems }
    })
  }

  const handleRemovePreviewImage = (indexToRemove) => {
    const targetUrl = imageSendModal?.items?.[indexToRemove]?.url
    if (targetUrl && imageSendUrlsRef.current.has(targetUrl)) {
      imageSendUrlsRef.current.delete(targetUrl)
      try { URL.revokeObjectURL(targetUrl) } catch {}
    }
    if (imageSendModal?.items && imageSendModal.items.length <= 1) {
      imageSendEpochRef.current += 1
      imageSendModalRef.current = null
      if (fileInputRef.current) fileInputRef.current.value = ''
      if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
    }
    setImageSendModal((prev) => {
      if (!prev) return null
      const target = prev.items[indexToRemove]
      if (target?.url && imageSendUrlsRef.current.has(target.url)) {
        imageSendUrlsRef.current.delete(target.url)
        try { URL.revokeObjectURL(target.url) } catch {}
      }
      const nextItems = prev.items.filter((_, i) => i !== indexToRemove)
      if (!nextItems.length) {
        if (fileInputRef.current) fileInputRef.current.value = ''
        if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
        return null
      }
      // Removing an item BEFORE the active one shifts the active index left —
      // otherwise the viewport/caption silently move to a different photo
      // while the user keeps typing for the one they removed.
      const nextActive = Math.max(0, Math.min(
        prev.activeIndex > indexToRemove ? prev.activeIndex - 1 : prev.activeIndex,
        nextItems.length - 1
      ))
      return {
        ...prev,
        items: nextItems,
        activeIndex: nextActive,
      }
    })
  }

    const handleAddMoreImages = async (e) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      return
    }
    const files = Array.from(e.target.files || [])
    if (addMoreImagesInputRef.current) addMoreImagesInputRef.current.value = ''
    if (!files.length) return
    const existingCount = imageSendModalRef.current?.items?.length || 0
    if (existingCount >= MAX_IMAGE_BATCH_COUNT) {
      toast.error(`You can send up to ${MAX_IMAGE_BATCH_COUNT} photos at once`)
      return
    }
    const startEpoch = imageSendEpochRef.current
    const targetRoomId = activeRoomIdRef.current
    const imageFiles = []
    const oversizedMoreImages = []
    let firstError = ''
    for (const f of files) {
      if (!isConversationMountedRef.current || startEpoch !== imageSendEpochRef.current || !imageSendModalRef.current?.items?.length) {
        return
      }
      const check = await validateChatUploadFile(f, { allowedKinds: ['image'] })
      if (check.ok) {
        imageFiles.push(f)
      } else if (check.oversized && check.kind === 'image') {
        oversizedMoreImages.push(f)
        imageFiles.push(f)
      } else if (!firstError) {
        firstError = check.error
      }
    }
    if (!isConversationMountedRef.current || startEpoch !== imageSendEpochRef.current || !imageSendModalRef.current?.items?.length) {
      return
    }
    if (firstError) toast.error(firstError)
    if (oversizedMoreImages.length) {
      toast(
        `This photo is ${formatMediaByteSize(oversizedMoreImages[0].size)} — photos over ${CHAT_UPLOAD_LIMITS_MB.image} MB need a little compression. Tap Compress in the preview to send it.`,
        { icon: 'ℹ️', duration: 5500 }
      )
    }
    if (imageFiles.length) {
      await openImageSendPreview(imageFiles, {
        appendOnly: true,
        expectedEpoch: startEpoch,
        targetRoomId,
      })
    }
  }

  const handleConfirmSendImages = async (options = {}) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      handleCloseImageSendModal()
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      handleCloseImageSendModal()
      return
    }
    const activeModal = imageSendModalRef.current || imageSendModal
    if (!activeModal?.items?.length || !activeRoomId) return
    const currentEpoch = imageSendEpochRef.current
    if (imageSendConfirmEpochRef.current === currentEpoch) return

    const compressEnabled = options?.forceCompress === true || Boolean(activeModal.compressEnabled)
    const qualityKey = compressEnabled ? 'compressed' : 'original'
    const itemsToSend = [...activeModal.items]
    // View-once is a single-photo choice (WhatsApp parity); batches always
    // send normally even if the toggle was left on.
    const viewOnce = Boolean(activeModal.viewOnce) && itemsToSend.length === 1
    const imageLimitBytes = CHAT_UPLOAD_LIMITS_MB.image * 1024 * 1024
    const oversizedUncompressed = !compressEnabled
      ? itemsToSend.filter((item) => (item?.file?.size || 0) > imageLimitBytes)
      : []
    if (oversizedUncompressed.length > 0) {
      const maxBytes = Math.max(...oversizedUncompressed.map((item) => item?.file?.size || 0))
      const count = oversizedUncompressed.length
      requestConfirm({
        title: count > 1 ? 'Compress large photos to send?' : 'Compress large photo to send?',
        message: `${count === 1 ? 'This photo is' : `These ${count} photos are up to`} ${formatMediaByteSize(maxBytes)} — photos over ${CHAT_UPLOAD_LIMITS_MB.image} MB can't be sent in original size. Compress ${count === 1 ? 'it' : 'them'} a little so ${count === 1 ? 'it sends' : 'they send'} smoothly?`,
        confirmLabel: 'Compress & Send',
        cancelLabel: 'Back to preview',
        destructive: false,
        onConfirm: () => {
          setImageSendModal((prev) => {
            if (!prev) return prev
            const next = { ...prev, compressEnabled: true }
            imageSendModalRef.current = next
            return next
          })
          handleConfirmSendImages({ forceCompress: true })
        },
      })
      return
    }

    imageSendConfirmEpochRef.current = currentEpoch
    const currentTargetRoomId = activeRoomId
    const baseNow = Date.now()

    // Create optimistic bubbles synchronously in exact selection order so users
    // get immediate feedback and subsequent batches/texts never get blocked or reordered.
    const batchEntries = itemsToSend.map((item, idx) => {
      const normalizedRotation = ((Number(item.rotation) || 0) % 360 + 360) % 360
      const expectedKey = `${qualityKey}:${normalizedRotation}`
      const cachedFile =
        item.preparedKey === expectedKey && item.preparedFile ? item.preparedFile : null
      const previewSource = cachedFile || item.file
      const previewUrl = URL.createObjectURL(previewSource)
      const tempId = nextLocalMessageId()
      const clientId = `c_${baseNow}_${idx}_${Math.random().toString(36).slice(2, 9)}`
      const optimisticMsg = {
        id: tempId,
        _clientId: clientId,
        _sentAt: baseNow + idx,
        room_id: currentTargetRoomId,
        user_id: chatUser?.id,
        sender_type: 'user',
        sender_name: chatUser?.name || 'You',
        username: chatUser?.username,
        message: item.caption?.trim() || '',
        media_url: previewUrl,
        _previewUrl: previewUrl,
        message_type: 'image',
        created_at: new Date(baseNow + idx).toISOString(),
        is_read: 0,
        _pending: true,
        _uploading: true,
        _uploadProgress: 0,
        _uploadFailed: false,
        _failed: false,
        _rawFile: cachedFile || item.file,
        _caption: item.caption?.trim() || '',
        _kind: 'image',
        _compressed: compressEnabled,
        _viewOnce: viewOnce,
        view_once: viewOnce ? 1 : 0,
        view_once_consumed_at: null,
      }
      addOptimisticMediaMessage(optimisticMsg)
      return {
        item,
        normalizedRotation,
        cachedFile,
        previewUrl,
        tempId,
        optimisticMsg,
      }
    })

    handleCloseImageSendModal()
    scrollToBottom(true)

    // Upload concurrently for speed, while strictly serializing server commits
    // (0 -> 1 -> ... -> N-1) so album order and <=15s grouping stay intact.
    let prevCommitPromise = Promise.resolve()
    batchEntries.forEach((entry) => {
      const waitForPrevCommit = prevCommitPromise
      const taskPromise = (async () => {
        try {
          if (!getPendingUpload(entry.tempId)) return
          let finalMsg = entry.optimisticMsg
          if (!entry.cachedFile) {
            const prepared = await prepareImageForSend(entry.item.file, {
              rotation: entry.normalizedRotation,
              compress: compressEnabled,
            })
            if (!getPendingUpload(entry.tempId)) return
            const compressedFile = prepared.file
            if (compressedFile && compressedFile !== entry.item.file) {
              const nextPreviewUrl = URL.createObjectURL(compressedFile)
              const oldUrl = entry.previewUrl
              updateMessageUploadState(entry.tempId, {
                _rawFile: compressedFile,
                _previewUrl: nextPreviewUrl,
                media_url: nextPreviewUrl,
              })
              finalMsg = {
                ...entry.optimisticMsg,
                _rawFile: compressedFile,
                _previewUrl: nextPreviewUrl,
                media_url: nextPreviewUrl,
              }
              if (oldUrl && oldUrl.startsWith('blob:')) {
                setTimeout(() => {
                  try { URL.revokeObjectURL(oldUrl) } catch {}
                }, 120)
              }
            }
          }
          // Show a small thumbnail in the bubble instead of decoding the
          // full-resolution original for the whole upload (see
          // createBubbleThumbUrl). Payload (_rawFile) is untouched.
          if (!getPendingUpload(entry.tempId)) return
          const thumbUrl = await createBubbleThumbUrl(finalMsg._rawFile)
          if (thumbUrl) {
            if (!getPendingUpload(entry.tempId)) {
              try { URL.revokeObjectURL(thumbUrl) } catch {}
              return
            }
            const previousPreviewUrl = finalMsg._previewUrl
            updateMessageUploadState(entry.tempId, {
              _previewUrl: thumbUrl,
              media_url: thumbUrl,
            })
            finalMsg = { ...finalMsg, _previewUrl: thumbUrl, media_url: thumbUrl }
            if (previousPreviewUrl && previousPreviewUrl !== thumbUrl && previousPreviewUrl.startsWith('blob:')) {
              setTimeout(() => {
                try { URL.revokeObjectURL(previousPreviewUrl) } catch {}
              }, 300)
            }
          }
          await uploadSingleMediaWithProgress(finalMsg, {
            beforeCommitSend: () => waitForPrevCommit,
          })
        } catch (err) {
          if (!getPendingUpload(entry.tempId)) return
          console.warn('Error processing image:', err)
          toast.error('Failed to prepare image for sending')
          updateMessageUploadState(entry.tempId, {
            _uploading: false,
            _uploadFailed: true,
            _pending: false,
            _failReason: 'Failed to prepare image for sending',
          })
        }
      })()
      // A cancelled or failed item can finish before its predecessor.
      prevCommitPromise = Promise.allSettled([waitForPrevCommit, taskPromise])
    })
  }

  // Shared by the file picker and drag-drop: validates extension, MIME, size,
  // and magic-byte header for every file before previewing or uploading.
  const processSelectedMediaFiles = async (files, { initialCaption = '' } = {}) => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send attachments')
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      return
    }
    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }

    const list = Array.from(files || [])
    if (!list.length) return

    // Anchor the whole batch to the conversation that was open on selection.
    const targetRoomId = activeRoomId
    const startEpoch = imageSendEpochRef.current
    const wasMobileChat =
      mobileViewRef.current === 'chat' &&
      typeof window !== 'undefined' &&
      window.innerWidth < 768
    const imageFiles = []
    const mediaFiles = []
    const rejected = []
    const oversizedImages = []
    const oversizedVideos = []

    for (const file of list) {
      if (!isConversationMountedRef.current || String(targetRoomId) !== String(activeRoomIdRef.current || '')) {
        return
      }
      const check = await validateChatUploadFile(file)
      if (!check.ok) {
        if (check.oversized && check.kind === 'image') {
          oversizedImages.push(file)
          imageFiles.push(file)
          continue
        }
        if (check.oversized && check.kind === 'video') {
          oversizedVideos.push({ file, error: check.error })
          continue
        }
        rejected.push(check.error)
        continue
      }
      if (check.kind === 'image') {
        imageFiles.push(file)
      } else {
        mediaFiles.push({ file, kind: check.kind })
      }
    }

    if (
      !isConversationMountedRef.current ||
      String(targetRoomId) !== String(activeRoomIdRef.current || '') ||
      startEpoch !== imageSendEpochRef.current ||
      (wasMobileChat && mobileViewRef.current !== 'chat')
    ) {
      return
    }

    if (oversizedImages.length) {
      toast(
        `${oversizedImages.length === 1 ? 'This photo is' : `These ${oversizedImages.length} photos are up to`} ${formatMediaByteSize(oversizedImages[0].size)} — photos over ${CHAT_UPLOAD_LIMITS_MB.image} MB need a little compression. Tap Compress in the preview to send ${oversizedImages.length === 1 ? 'it' : 'them'}.`,
        { icon: 'ℹ️', duration: 5500 }
      )
    }

    if (oversizedVideos.length) {
      // WhatsApp-style: instead of a hard reject, offer to compress the
      // video (slightly lower quality) so it can be sent. Only videos that
      // were already rejected for size reach this branch — normal sends are
      // untouched, and any compression failure falls back to a friendly
      // message telling the user what to do next.
      const toCompress = oversizedVideos.slice(0, MAX_VIDEO_BATCH_COUNT)
      const firstSize = formatMediaByteSize(oversizedVideos[0].file.size)
      const alsoCount = oversizedVideos.length - 1
      const compressAccepted = await new Promise((resolve) => {
        requestConfirm({
          title: alsoCount > 0 ? 'Compress videos to send?' : 'Compress this video to send?',
          message: alsoCount > 0
            ? `This video is ${firstSize}, and ${alsoCount} more ${alsoCount === 1 ? 'is' : 'are'} also too large. Videos over ${CHAT_UPLOAD_LIMITS_MB.video} MB can't be sent as-is — compress ${alsoCount === 1 ? 'them' : 'them'} a little (slightly lower quality) and send right away?`
            : `This video is ${firstSize} — videos over ${CHAT_UPLOAD_LIMITS_MB.video} MB can't be sent as-is. Compress it a little (slightly lower quality) and send right away?`,
          confirmLabel: 'Compress & Send',
          cancelLabel: 'Not now',
          destructive: false,
          onConfirm: () => resolve(true),
          onCancel: () => resolve(false),
        })
      })
      if (!compressAccepted) {
        toast.error(
          `This video is ${firstSize} — videos up to ${CHAT_UPLOAD_LIMITS_MB.video} MB can be sent. Please choose a smaller video or trim this one.`,
          { duration: 6500 }
        )
      } else {
        const compressToastId = toast.loading('Compressing your video… 0%')
        for (const { file } of toCompress) {
          if (
            !isConversationMountedRef.current ||
            String(targetRoomId) !== String(activeRoomIdRef.current || '') ||
            startEpoch !== imageSendEpochRef.current ||
            (wasMobileChat && mobileViewRef.current !== 'chat')
          ) {
            toast.dismiss(compressToastId)
            return
          }
          try {
            const compressed = await transcodeVideoFile(file, {
              targetMaxBytes: Math.floor(CHAT_UPLOAD_LIMITS_MB.video * 1024 * 1024 * 0.92),
              maxDimension: 1280,
              onProgress: (ratio) => {
                toast.loading(`Compressing your video… ${Math.round(ratio * 100)}%`, { id: compressToastId })
              },
            })
            const recheck = await validateChatUploadFile(compressed)
            if (recheck.ok) {
              mediaFiles.push({ file: compressed, kind: 'video' })
            } else {
              toast.error(
                `This video is still ${formatMediaByteSize(compressed.size)} after compressing — videos up to ${CHAT_UPLOAD_LIMITS_MB.video} MB can be sent. Please trim it shorter and try again.`,
                { duration: 6500 }
              )
            }
          } catch {
            toast.error(
              'Could not compress this video on this device. Please trim it to a shorter clip or choose a smaller video.',
              { duration: 6500 }
            )
          }
        }
        toast.success('Video compressed — sending now.', { id: compressToastId })
      }
    }

    if (!imageFiles.length && !mediaFiles.length) {
      if (rejected.length && !oversizedVideos.length) toast.error(rejected[0])
      return
    }

    if (rejected.length) {
      const extra = rejected.length > 1 ? ` (+${rejected.length - 1} more skipped)` : ''
      toast.error(`${rejected[0]}${extra}`)
    }

    // Count-based video limit: at most MAX_VIDEO_BATCH_COUNT videos per send.
    const videoEntries = mediaFiles.filter((entry) => entry.kind === 'video')
    if (videoEntries.length > MAX_VIDEO_BATCH_COUNT) {
      const excess = videoEntries.length - MAX_VIDEO_BATCH_COUNT
      toast.error(`You can send up to ${MAX_VIDEO_BATCH_COUNT} videos at once — ${excess} extra ${excess === 1 ? 'video was' : 'videos were'} skipped.`)
      let dropped = 0
      for (let i = mediaFiles.length - 1; i >= 0 && dropped < excess; i -= 1) {
        if (mediaFiles[i].kind === 'video') {
          mediaFiles.splice(i, 1)
          dropped += 1
        }
      }
    }

    if (imageFiles.length) {
      await openImageSendPreview(imageFiles, {
        expectedEpoch: startEpoch,
        targetRoomId,
        initialCaption,
      })
    }

    // Single videos open the WhatsApp-style preview sheet (caption + view-once
    // toggle + explicit Send/Cancel so dismissing never sends accidentally).
    if (!imageFiles.length && mediaFiles.length === 1 && mediaFiles[0].kind === 'video') {
      setVideoSendModal({
        file: mediaFiles[0].file,
        targetRoomId,
        viewOnce: false,
        caption: String(initialCaption || ''),
      })
      return
    }

    for (let i = 0; i < mediaFiles.length; i += 1) {
      const { file, kind } = mediaFiles[i]
      const caption = !imageFiles.length && i === 0 && initialCaption ? String(initialCaption) : null
      await uploadChatMedia(file, kind, caption, targetRoomId, { viewOnce: false })
    }
  }

  // ── INCOMING DEVICE SHARE SHEET (Android Share Intent & PWA Web Share Target) ──
  const loadPendingDeviceShare = useCallback(async () => {
    const payload = await consumeIncomingShare()
    if (!payload || !isConversationMountedRef.current) return
    if (payload.skippedOversized > 0) {
      toast.error(`${payload.skippedOversized} shared item${payload.skippedOversized === 1 ? ' was' : 's were'} over 60 MB and skipped.`)
    }
    if (payload.skippedBatchLimit > 0) {
      toast.error(`${payload.skippedBatchLimit} shared item${payload.skippedBatchLimit === 1 ? ' exceeded' : 's exceeded'} the 100 MB total share limit and ${payload.skippedBatchLimit === 1 ? 'was' : 'were'} skipped.`)
    }
    if (payload.skippedCount > 0) {
      toast(`Only the first 10 shared items were loaded (${payload.skippedCount} extra skipped).`, { icon: 'ℹ️' })
    }
    if (payload.skippedUnsupported > 0) {
      toast.error(`${payload.skippedUnsupported} shared item${payload.skippedUnsupported === 1 ? ' could' : 's could'} not be read.`)
    }
    setIncomingShare(payload.files?.length || payload.text ? payload : null)
  }, [])

  useEffect(() => {
    loadPendingDeviceShare()
    return subscribeIncomingShare(() => {
      loadPendingDeviceShare()
    })
  }, [loadPendingDeviceShare])

  const handleSelectShareRecipient = (conv) => {
    if (!conv || !incomingShare) return
    const payload = incomingShare
    setIncomingShare(null)
    if (isVibeRouteRef.current) navigate(CHATS_ROUTE, { replace: true })
    handleSelectConversation(conv)
    setPendingShareDispatch({ roomId: conv.id, payload })
  }

  useEffect(() => {
    if (!pendingShareDispatch) return
    const { roomId: targetId, payload } = pendingShareDispatch
    if (activeRoomId != null && !sameId(activeRoomId, targetId)) {
      setPendingShareDispatch(null)
      return
    }
    if (!isVibeRoute && !isWideChatViewport() && mobileView === 'list') {
      setPendingShareDispatch(null)
      return
    }
    if (isVibeRoute || !sameId(activeRoomId, targetId) || isActiveChatLocked) return
    setPendingShareDispatch(null)
    if (payload.files?.length) {
      processSelectedMediaFiles(payload.files, { initialCaption: payload.text || '' })
    } else if (payload.text) {
      setInputText(payload.text)
      updateDraft(targetId, payload.text)
      requestAnimationFrame(() => {
        adjustTextareaHeight()
        textareaRef.current?.focus?.()
      })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingShareDispatch, activeRoomId, isActiveChatLocked, isVibeRoute, mobileView])

  const handleMediaSelect = async (e) => {
    const files = Array.from(e.target.files || [])
    if (!files.length) return
    try {
      await processSelectedMediaFiles(files)
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = ''
    }
  }

  const handlePaste = useCallback(async (e) => {
    if (!activeRoomId || isComposerSendDisabled || uploadingImage || imageSendModal) return
    const items = e.clipboardData?.items
    if (!items || !items.length) return
    const rawImages = []
    for (let i = 0; i < items.length; i++) {
      const item = items[i]
      if (item.kind === 'file' && item.type.startsWith('image/')) {
        const file = item.getAsFile()
        if (file) {
          const namedFile = new File([file], `screenshot_${Date.now()}.png`, { type: file.type })
          rawImages.push(namedFile)
        }
      }
    }
    if (rawImages.length > 0) {
      e.preventDefault()
      const startEpoch = imageSendEpochRef.current
      const targetRoomId = activeRoomIdRef.current
      const validImages = []
      for (const img of rawImages) {
        const check = await validateChatUploadFile(img, { allowedKinds: ['image'] })
        if (check.ok) validImages.push(img)
        else toast.error(check.error)
      }
      if (
        validImages.length > 0 &&
        isConversationMountedRef.current &&
        startEpoch === imageSendEpochRef.current &&
        String(targetRoomId || '') === String(activeRoomIdRef.current || '')
      ) {
        await openImageSendPreview(validImages, { expectedEpoch: startEpoch, targetRoomId })
      }
    }
  }, [activeRoomId, isComposerSendDisabled, uploadingImage, imageSendModal, openImageSendPreview])

  // Window-level paste listener: Catch screenshots / Ctrl+V even when textarea isn't focused
  useEffect(() => {
    if (!activeRoomId) return undefined

    const handleWindowPaste = async (e) => {
      if (isComposerSendDisabled || imageSendModal || uploadingImage) return

      // Don't intercept if user is typing into other inputs like search or settings
      const activeEl = document.activeElement
      if (
        activeEl &&
        activeEl !== textareaRef.current &&
        (activeEl.tagName === 'INPUT' || (activeEl.tagName === 'TEXTAREA' && activeEl !== textareaRef.current))
      ) {
        return
      }

      const items = e.clipboardData?.items
      if (!items || !items.length) return

      const rawImages = []
      for (let i = 0; i < items.length; i++) {
        const item = items[i]
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const file = item.getAsFile()
          if (file) {
            const namedFile = new File([file], `screenshot_${Date.now()}.png`, { type: file.type })
            rawImages.push(namedFile)
          }
        }
      }

      if (rawImages.length > 0) {
        e.preventDefault()
        const startEpoch = imageSendEpochRef.current
        const targetRoomId = activeRoomIdRef.current
        const validImages = []
        for (const img of rawImages) {
          const check = await validateChatUploadFile(img, { allowedKinds: ['image'] })
          if (check.ok) validImages.push(img)
          else toast.error(check.error)
        }
        if (
          validImages.length > 0 &&
          isConversationMountedRef.current &&
          startEpoch === imageSendEpochRef.current &&
          String(targetRoomId || '') === String(activeRoomIdRef.current || '')
        ) {
          await openImageSendPreview(validImages, { expectedEpoch: startEpoch, targetRoomId })
        }
      }
    }

    window.addEventListener('paste', handleWindowPaste)
    return () => window.removeEventListener('paste', handleWindowPaste)
  }, [activeRoomId, isComposerSendDisabled, imageSendModal, uploadingImage, openImageSendPreview])

  // Desktop Drag & Drop: Drag files over chat window to reveal luxury dropzone
  useEffect(() => {
    if (!activeRoomId || isComposerSendDisabled) return undefined

    const handleWindowDragEnter = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer?.types && Array.from(e.dataTransfer.types).includes('Files')) {
        dragCounterRef.current += 1
        setIsDraggingOver(true)
      }
    }

    const handleWindowDragOver = (e) => {
      e.preventDefault()
      e.stopPropagation()
      if (e.dataTransfer) {
        e.dataTransfer.dropEffect = 'copy'
      }
    }

    const handleWindowDragLeave = (e) => {
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current -= 1
      if (dragCounterRef.current <= 0) {
        dragCounterRef.current = 0
        setIsDraggingOver(false)
      }
    }

    const handleWindowDrop = async (e) => {
      e.preventDefault()
      e.stopPropagation()
      dragCounterRef.current = 0
      setIsDraggingOver(false)

      if (!activeRoomId || imageSendModal) return
      const files = Array.from(e.dataTransfer?.files || [])
      if (!files.length) return

      await processSelectedMediaFiles(files)
    }

    window.addEventListener('dragenter', handleWindowDragEnter)
    window.addEventListener('dragover', handleWindowDragOver)
    window.addEventListener('dragleave', handleWindowDragLeave)
    window.addEventListener('drop', handleWindowDrop)

    return () => {
      dragCounterRef.current = 0
      setIsDraggingOver(false)
      window.removeEventListener('dragenter', handleWindowDragEnter)
      window.removeEventListener('dragover', handleWindowDragOver)
      window.removeEventListener('dragleave', handleWindowDragLeave)
      window.removeEventListener('drop', handleWindowDrop)
    }
  }, [activeRoomId, isComposerSendDisabled, imageSendModal, processSelectedMediaFiles])

  const releaseRecordingStream = () => {
    const stream = activeRecordingStreamRef.current
    activeRecordingStreamRef.current = null
    if (stream) {
      try { stream.getTracks().forEach((track) => track.stop()) } catch {}
    }
  }

  const startVoiceRecording = async () => {
    if (isBlockedConversation) {
      toast.error('Unblock this user to send voice notes')
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      return
    }
    // Single recorder at a time. On touch devices this same button receives
    // BOTH the gesture events and the synthetic click browsers fire after
    // touchend — without these guards one tap launches two MediaRecorders
    // into the shared chunk buffer (corrupt note + a leaked mic stream), and
    // a click after hold-release instantly starts a stray new recording.
    if (recordingStartInFlightRef.current || mediaRecorderRef.current || activeRecordingStreamRef.current) {
      return
    }
    if (Date.now() - lastVoiceTouchEndAtRef.current < 600) {
      return
    }
    if (!activeRoomId) {
      toast.error('Please select a conversation first')
      return
    }
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning)
      if (e2eeSendBlock.reason === 'pin_required') {
        openRecoverySetup()
      }
      return
    }
    voiceRecordingRoomRef.current = activeRoomId
    if (
      typeof navigator === 'undefined'
      || !navigator.mediaDevices?.getUserMedia
      || typeof MediaRecorder === 'undefined'
    ) {
      toast.error('Voice recording is not supported in this browser')
      return
    }
    // Discard any previous un-sent voice review
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
      setVoiceReview(null)
    }
    let stream = null
    recordingStartInFlightRef.current = true
    try {
      stream = await requestCapture({ audio: true }, {
        isCurrent: () => {
          const state = useChatStore.getState()
          return isConversationMountedRef.current && sameId(voiceRecordingRoomRef.current, activeRoomId)
            && sameId(activeRoomIdRef.current, activeRoomId)
            && (!state.appLockEnabled || state.appLockUnlocked)
            && (!isChatLocked(state.chatUser?.id, activeRoomId) || isChatUnlockedInSession(activeRoomId))
        },
      })
      if (!isConversationMountedRef.current || !sameId(voiceRecordingRoomRef.current, activeRoomId) ||
          !sameId(activeRoomIdRef.current, activeRoomId)) {
        stream.getTracks().forEach((track) => track.stop())
        return
      }
      activeRecordingStreamRef.current = stream
      // Prefer audio/mp4 (AAC) for universal playback on iOS Safari, Android, and Desktop,
      // falling back to audio/webm or audio/ogg if unsupported.
      const candidates = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg']
      let preferred = ''
      for (const mime of candidates) {
        if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
          preferred = mime
          break
        }
      }
      const recorder = new MediaRecorder(stream, preferred ? { mimeType: preferred } : undefined)
      recordingChunksRef.current = []
      isCancelledRecordingRef.current = false
      isReviewingRef.current = false

      recorder.ondataavailable = (event) => {
        if (event.data.size) recordingChunksRef.current.push(event.data)
      }
      recorder.onstop = async () => {
        try { stream.getTracks().forEach((track) => track.stop()) } catch {}
        if (activeRecordingStreamRef.current === stream) activeRecordingStreamRef.current = null
        if (isCancelledRecordingRef.current) {
          isCancelledRecordingRef.current = false
          recordingChunksRef.current = []
          return
        }
        const mimeType = recorder.mimeType || (recordingChunksRef.current[0] && recordingChunksRef.current[0].type) || 'audio/mp4'
        const blob = new Blob(recordingChunksRef.current, { type: mimeType })
        if (blob.size) {
          const lower = mimeType.toLowerCase()
          const ext = (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac'))
            ? 'm4a'
            : lower.includes('ogg')
              ? 'ogg'
              : 'webm'
          const file = new File([blob], `voice-${Date.now()}.${ext}`, { type: blob.type || (ext === 'm4a' ? 'audio/mp4' : 'audio/webm') })

          if (isReviewingRef.current) {
            isReviewingRef.current = false
            const url = URL.createObjectURL(blob)
            setVoiceReview({
              file,
              url,
              duration: currentDurationRef.current || 0,
              isPlaying: false,
              currentTime: 0,
            })
          } else {
            // Anchor the send to the room the recording was STARTED in — the
            // recorder can outlive a room switch, and uploadChatMedia would
            // otherwise resolve the room at call time (wrong conversation).
            await uploadChatMedia(file, 'audio', null, voiceRecordingRoomRef.current)
          }
        }
      }

      recorder.start()
      triggerHaptic('medium')
      mediaRecorderRef.current = recorder
      setIsRecording(true)
      setRecordingDuration(0)
      currentDurationRef.current = 0
      if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
      recordingTimerRef.current = setInterval(() => {
        setRecordingDuration((prev) => {
          const next = prev + 1
          currentDurationRef.current = next
          return next
        })
      }, 1000)
    } catch (err) {
      try { stream?.getTracks().forEach((track) => track.stop()) } catch {}
      if (activeRecordingStreamRef.current === stream) activeRecordingStreamRef.current = null
      if (!isConversationMountedRef.current || !sameId(voiceRecordingRoomRef.current, activeRoomId)) return
      const name = err?.name || ''
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError' || name === 'SecurityError') {
        setIsVoiceLocked(false)
      } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        toast.error('No microphone found on this device')
      } else if (name === 'NotSupportedError' || name === 'NotReadableError') {
        toast.error('Microphone is busy or not supported')
      } else {
        toast.error('Could not start recording. Please try again.')
      }
      console.warn('Voice recording error:', err)
    } finally {
      recordingStartInFlightRef.current = false
    }
  }

  // Stop recording to review (WhatsApp Pause/Review feature)
  const stopVoiceRecordingToReview = () => {
    isReviewingRef.current = true
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
  }

  const stopVoiceRecording = () => {
    if (!mediaRecorderRef.current) voiceRecordingRoomRef.current = null
    triggerHaptic('light')
    isReviewingRef.current = false
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
  }

  const cancelVoiceRecording = () => {
    voiceRecordingRoomRef.current = null
    triggerHaptic('error')
    isCancelledRecordingRef.current = true
    isReviewingRef.current = false
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    isTouchRecordingRef.current = false
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    try {
      mediaRecorderRef.current?.stop()
    } catch {
      /* ignore */
    }
    mediaRecorderRef.current = null
    releaseRecordingStream()
    setIsRecording(false)
    setRecordingDuration(0)
    toast('Recording cancelled', { icon: '🗑️' })
  }

  // Mobile Voice Gestures: Hold-to-speak, Slide-to-cancel, Slide-up Lock
  const handleMicPointerDown = (event) => {
    if (event.pointerType === 'mouse' || !event.isPrimary || uploadingImage || isComposerSendDisabled) return
    // The mic becomes a send button while recording. Capture on the persistent
    // form so a held finger can still move or lift after the button changes.
    event.currentTarget.form.setPointerCapture(event.pointerId)
    voiceTouchStartRef.current = { id: event.pointerId, x: event.clientX, y: event.clientY, time: Date.now() }
    isTouchRecordingRef.current = true
    setIsVoiceLocked(false)
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    startVoiceRecording()
  }

  const handleMicPointerMove = (event) => {
    const gesture = voiceTouchStartRef.current
    if (!isTouchRecordingRef.current || gesture?.id !== event.pointerId || gesture.locked) return
    const deltaX = event.clientX - gesture.x
    const deltaY = event.clientY - gesture.y

    // Left slide to cancel:
    if (deltaX < 0) {
      setVoiceSlideX(deltaX)
      if (deltaX <= -80) {
        isTouchRecordingRef.current = false
        setIsVoiceLocked(false)
        setVoiceSlideX(0)
        setVoiceSlideY(0)
        cancelVoiceRecording()
        return
      }
    } else {
      setVoiceSlideX(0)
    }

    // Upward slide to lock:
    if (deltaY < 0) {
      setVoiceSlideY(deltaY)
      if (deltaY <= -55) {
        voiceTouchStartRef.current.locked = true
        setIsVoiceLocked(true)
        triggerHaptic('medium')
        setVoiceSlideX(0)
        setVoiceSlideY(0)
        return
      }
    } else {
      setVoiceSlideY(0)
    }
  }

  const handleMicPointerEnd = (event) => {
    const gesture = voiceTouchStartRef.current
    if (gesture?.id !== event.pointerId) return
    voiceTouchStartRef.current = null
    if (event.cancelable) event.preventDefault()
    lastVoiceTouchEndAtRef.current = Date.now()
    if (!isTouchRecordingRef.current) return
    isTouchRecordingRef.current = false
    setVoiceSlideX(0)
    setVoiceSlideY(0)
    if (gesture.locked) return
    if (event.type === 'pointercancel' || event.type === 'lostpointercapture') {
      cancelVoiceRecording()
      return
    }
    const duration = Date.now() - gesture.time
    if (duration < 380) {
      // Tap: keep hands-free recording active
      setIsVoiceLocked(true)
      triggerHaptic('light')
    } else {
      // Hold-to-talk release: send immediately!
      stopVoiceRecording()
    }
  }

  // Review mode handlers
  const discardVoiceReview = () => {
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
    }
    if (reviewAudioRef.current) {
      try { reviewAudioRef.current.pause() } catch {}
    }
    setVoiceReview(null)
    setReviewPlaybackRate(1)
    toast('Voice note discarded', { icon: '🗑️' })
  }

  // Discard voice review on Escape key
  useEffect(() => {
    if (!voiceReview) return undefined
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        discardVoiceReview()
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [voiceReview])

  // Release microphone, cancel active recorder, and revoke any review URL on unmount.
  const voiceReviewUrlRef = useRef(null)
  voiceReviewUrlRef.current = voiceReview?.url || null
  useEffect(() => () => {
    if (recordingTimerRef.current) clearInterval(recordingTimerRef.current)
    isCancelledRecordingRef.current = true
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try { mediaRecorderRef.current.stop() } catch {}
    }
    try { activeRecordingStreamRef.current?.getTracks().forEach((track) => track.stop()) } catch {}
    activeRecordingStreamRef.current = null
    if (voiceReviewUrlRef.current) {
      try { URL.revokeObjectURL(voiceReviewUrlRef.current) } catch {}
      voiceReviewUrlRef.current = null
    }
  }, [])

  // Clean up active voice review when switching conversation
  useEffect(() => {
    if (voiceReview?.url) {
      try { URL.revokeObjectURL(voiceReview.url) } catch {}
      setVoiceReview(null)
    }
    // An in-progress recording belongs to the room it started in: switching
    // conversations cancels it instead of letting the user send it from (or
    // into) the wrong chat.
    if (mediaRecorderRef.current || activeRecordingStreamRef.current) {
      cancelVoiceRecording()
    }
    voiceRecordingRoomRef.current = null
    voiceTouchStartRef.current = null
    isTouchRecordingRef.current = false
    setIsVoiceLocked(false)
  }, [activeRoomId])

  const sendReviewedVoiceNote = async () => {
    if (!voiceReview?.file) return
    const fileToSend = voiceReview.file
    const urlToRevoke = voiceReview.url
    if (reviewAudioRef.current) {
      try { reviewAudioRef.current.pause() } catch {}
    }
    setReviewPlaybackRate(1)
    // uploadChatMedia never throws — it returns true only on success. The
    // review bar must stay mounted on failure: the review's File is the only
    // reference to the recording, so clearing it up front destroyed the note
    // on any failed upload, leaving the user with just a toast.
    const ok = await uploadChatMedia(fileToSend, 'audio')
    if (ok) {
      setVoiceReview(null)
      try { URL.revokeObjectURL(urlToRevoke) } catch {}
    }
  }

  const toggleReviewPlay = () => {
    if (!reviewAudioRef.current) return
    if (voiceReview?.isPlaying) {
      reviewAudioRef.current.pause()
      setVoiceReview((prev) => prev ? { ...prev, isPlaying: false } : null)
    } else {
      reviewAudioRef.current.play().then(() => {
        setVoiceReview((prev) => prev ? { ...prev, isPlaying: true } : null)
      }).catch((e) => console.warn('Review playback error:', e))
    }
  }

  const handleReviewScrub = (e) => {
    if (!reviewAudioRef.current || !voiceReview) return
    const rect = e.currentTarget.getBoundingClientRect()
    const clickX = e.clientX - rect.left
    const percent = Math.max(0, Math.min(1, clickX / rect.width))
    const total = voiceReview.duration || reviewAudioRef.current.duration || 1
    const targetTime = percent * total
    if (!isNaN(targetTime) && isFinite(targetTime)) {
      reviewAudioRef.current.currentTime = targetTime
      setVoiceReview((prev) => prev ? { ...prev, currentTime: targetTime } : null)
    }
  }

  const cycleReviewSpeed = (e) => {
    e?.stopPropagation?.()
    const rates = [1, 1.5, 2]
    const nextIdx = (rates.indexOf(reviewPlaybackRate) + 1) % rates.length
    const nextRate = rates[nextIdx]
    setReviewPlaybackRate(nextRate)
    if (reviewAudioRef.current) {
      reviewAudioRef.current.playbackRate = nextRate
    }
  }

  // 8. Global User Search in Add Friend modal
  const handleGlobalSearch = async (e) => {
    if (e) e.preventDefault()
    const trimmed = globalSearchQuery.trim()
    if (!trimmed) return

    setSearchingGlobal(true)
    try {
      const results = await searchUsers(trimmed)
      setGlobalSearchResults(results || [])
    } finally {
      setSearchingGlobal(false)
    }
  }

  // Live debounced search as user types in Add Friend modal
  useEffect(() => {
    const trimmed = globalSearchQuery.trim()
    if (!trimmed) {
      setGlobalSearchResults([])
      setSearchingGlobal(false)
      return
    }

    if (trimmed.length < 2) {
      setGlobalSearchResults([])
      setSearchingGlobal(false)
      return
    }

    setSearchingGlobal(true)
    const timer = setTimeout(async () => {
      try {
        const results = await searchUsers(trimmed)
        setGlobalSearchResults(results || [])
      } catch (err) {
        console.error('Live user search failed:', err)
      } finally {
        setSearchingGlobal(false)
      }
    }, 280)

    return () => clearTimeout(timer)
  }, [globalSearchQuery, searchUsers])

  // 9. Send Friend Request
  const handleSendFriendRequest = async (targetUser) => {
    setRequestActionLoading(targetUser.id)
    try {
      const res = await sendFriendRequest(targetUser.id, targetUser.username)
      if (res.success) {
        toast.success(`Friend request sent to @${targetUser.username}!`)
        // Update local search results to show pending
        setGlobalSearchResults((prev) =>
          prev.map((u) => (sameId(u.id, targetUser.id) ? { ...u, friend_status: 'pending_sent' } : u))
        )
      } else {
        toast.error(res.error || 'Failed to send request')
      }
    } finally {
      setRequestActionLoading(null)
    }
  }

  function renderRemoveFriendButton(peerId) {
    const friend = friends.find((entry) => sameId(entry.friend_id, peerId))
    if (!friend) return null

    const actionKey = `unfriend-${friend.friend_id}`
    return (
      <button
        type="button"
        disabled={requestActionLoading === actionKey}
        onClick={() => {
          setFriendQuickActionsTarget(null)
          setShowContactInfoModal(false)
          requestConfirm({
            title: 'Remove friend?',
            message: `${getContactDisplayName(friend)} will be removed from your friends. Existing chat history stays available.`,
            confirmLabel: 'Remove friend',
            destructive: true,
            onConfirm: async () => {
              setRequestActionLoading(actionKey)
              try {
                const result = await removeFriend(friend.friend_id)
                if (result.success) {
                  triggerHaptic('light')
                  toast.success('Friend removed')
                } else {
                  toast.error(result.error || 'Could not remove friend')
                }
              } finally {
                setRequestActionLoading(null)
              }
            }
          })
        }}
        className="w-full px-3.5 py-2.5 rounded-xl border border-red-500/30 bg-red-500/10 text-left text-xs font-bold text-red-600 dark:text-red-400 disabled:opacity-50"
      >
        Remove friend
      </button>
    )
  }

  // 10. Respond to Friend Request (Accept / Decline)
  const handleRespondRequest = async (reqId, action) => {
    setRequestActionLoading(reqId)
    try {
      const res = await respondFriendRequest(reqId, action)
      if (res.success) {
        if (action === 'accept') {
          toast.success('Friend connected! Starting chat...')
          setShowAddFriendModal(false)
          if (res.data?.room_id) {
            await fetchConversations()
            const matching = useChatStore.getState().conversations.find((c) => sameId(c.id, res.data.room_id))
            if (matching) {
              await handleSelectConversation(matching)
            }
          }
        } else {
          toast('Request declined', { icon: 'ℹ️' })
        }
      } else {
        toast.error(res.error || 'Action failed')
      }
    } finally {
      setRequestActionLoading(null)
    }
  }

  // 11. Open direct 1-to-1 chat immediately with a user
  const [startingChatUserId, setStartingChatUserId] = useState(null)
  const handleDirectChatStart = async (targetUser) => {
    if (!targetUser?.id || sameId(startingChatUserId, targetUser.id)) return

    // Instant local shortcut: if conversation already in state, switch in 0ms without waiting!
    const existing = getConversationForFriend(targetUser)
    if (existing) {
      setShowAddFriendModal(false)
      handleSelectConversation(existing)
      return
    }

    setStartingChatUserId(targetUser.id)
    try {
      const res = await openDirectChat(targetUser.id)
      if (res.success && res.conversation) {
        setShowAddFriendModal(false)
        setMobileView('chat')
        scrollToBottom(false)
        toast.success(`Chat opened with @${targetUser.username}!`, { icon: '💬' })
      } else {
        toast.error(res.error || 'Could not open chat')
      }
    } finally {
      setStartingChatUserId(null)
    }
  }

  const handleReplyToStatus = useCallback(async ({ user, status, replyText }) => {
    if (!user?.user_id || !replyText?.trim()) return false
    let targetConv = getConversationForFriend({ friend_id: user.user_id, username: user.username })
    if (!targetConv) {
      const res = await openDirectChat(user.user_id)
      if (!res?.success || !res?.conversation) {
        toast.error(res?.error || 'Could not open chat to reply')
        return false
      }
      targetConv = res.conversation
    }
    if (!sameId(chatUser?.id, useChatStore.getState().chatUser?.id)) return false
    const snippet = (status?.text_content || '').trim()
    const preview = snippet
      ? snippet.slice(0, 70) + (snippet.length > 70 ? '…' : '')
      : (status?.status_type === 'video' ? 'Video status' : status?.status_type === 'image' ? 'Photo status' : 'Status update')
    const msgBody = `Replied to status ("${preview}"):\n${replyText.trim()}`
    const sent = await sendRoomMessage(targetConv.id, msgBody, null, 'text')
    if (sent?.success === false) {
      toast.error(sent.error || 'Could not send status reply')
      return false
    }
    trackInnovationEvent('status_stories', 'status_replied')
    return true
  }, [getConversationForFriend, openDirectChat, sendRoomMessage, trackInnovationEvent, chatUser?.id])

  // Forward a message to another chat. Uses the same cross-room send path
  // as status replies: sendRoomMessage re-encrypts text for the target room
  // and only shows an optimistic bubble when that room is on screen, so
  // forwarding never pollutes the current chat. Reuse the original URL if
  // available, and upload a local-only attachment to the destination room.
  const handleForwardMessage = async (targetConv) => {
    if (!forwardMessage || !targetConv?.id || forwardingToId) return
    const source = forwardMessage
    if (source.view_once) {
      toast.error('View-once media cannot be forwarded')
      return
    }
    if (source._locked || source.deleted || source.message_type === 'deleted') {
      toast.error('This message cannot be forwarded')
      return
    }
    const caption = getMeaningfulMessageText(source)
    const mediaUrl = source.media_url || null
    const isLocationForward = source.message_type === 'location' || source.message_type === 'live_location'
    if (!mediaUrl && !caption && !isLocationForward) {
      toast.error('This message cannot be forwarded')
      return
    }
    setForwardingToId(targetConv.id)
    try {
      let sent
      if (isLocationForward) {
        // Forward the fix, not the live session: a forwarded live anchor
        // lands as a one-time location (its session stays bound to the
        // original room and stops at its own expiry).
        const parsed = parseLocationMessage(source)
        if (!parsed) {
          toast.error('This message cannot be forwarded')
          return
        }
        sent = await sendRoomMessage(targetConv.id, buildLocationPayload(parsed), null, 'location')
      } else if (mediaUrl) {
        const knownTypes = ['image', 'video', 'audio', 'document', 'file']
        let type = knownTypes.includes(source.message_type)
          ? source.message_type
          : (source._encMedia?.kind || 'image')
        if (!knownTypes.includes(source.message_type) && !source._encMedia?.kind) {
          const ext = String(mediaUrl).split('?')[0].split('.').pop()?.toLowerCase() || ''
          if (['mp4', 'webm', 'mov', 'm4v'].includes(ext)) type = 'video'
          else if (['mp3', 'ogg', 'm4a', 'aac', 'wav', 'opus'].includes(ext)) type = 'audio'
          else if (ext === 'pdf') type = 'document'
        }
        const targetState = useChatStore.getState()
        const targetEncrypt = resolveRoomEncryptionState(
          targetConv,
          targetState.identityKeypair || { privateKey: true },
          { identityNeedsPassphrase: Boolean(targetState.identityNeedsPassphrase) }
        )?.mode === 'v2_ready'
        const shared = await mediaForSharing(source, targetConv.id, chatUser?.id, identityKeypair, chatToken, {
          encryptForTarget: targetEncrypt,
          caption,
          returnObject: true,
        })
        if (!sameId(chatUser?.id, useChatStore.getState().chatUser?.id)) return
        sent = await sendRoomMessage(
          targetConv.id,
          caption,
          shared?.url ?? shared,
          type,
          null,
          null,
          null,
          true,
          undefined,
          undefined,
          shared?.encryptedMediaEnvelope
            ? { encryptedMediaEnvelope: shared.encryptedMediaEnvelope }
            : undefined
        )
      } else {
        sent = await sendRoomMessage(targetConv.id, caption, null, 'text')
      }
      if (sent?.success === false) {
        toast.error(sent.error || 'Could not forward message')
        return
      }
      triggerHaptic('light')
      toast.success(`Forwarded to ${getContactDisplayName(targetConv)}`)
      setForwardMessage(null)
      setForwardSearch('')
    } catch {
      toast.error('Could not forward message')
    } finally {
      setForwardingToId(null)
    }
  }

  // 12. Handle clicking a notification in the Notifications Drawer
  const handleNotificationClick = async (n) => {
    if (!n) return

    if (n.is_team_update) {
      setShowNotificationsDrawer(false)
      handleSelectConversation({ id: 'jdlx-team', room_type: 'team_updates' })
      return
    }

    // 1. Mark as read immediately if not already read
    if (!n.is_read) {
      markNotificationRead(n.id)
    }

    // 2. If notification has a room_id, navigate to that chat
    if (n.room_id) {
      let targetConv = conversations.find((c) => sameId(c.id, n.room_id))
      if (!targetConv) {
        await fetchConversations()
        targetConv = useChatStore.getState().conversations.find((c) => sameId(c.id, n.room_id))
      }

      if (targetConv) {
        setShowNotificationsDrawer(false)
        openNotificationRoomRef.current(targetConv, classifyChatNotification(n).category === 'reconnect')
        return
      }
    }

    // 3. If notification is about a Friend Request
    const lowerTitle = (n.title || '').toLowerCase()
    const lowerMsg = (n.message || '').toLowerCase()
    if (lowerTitle.includes('friend request') || lowerMsg.includes('friend request')) {
      setShowNotificationsDrawer(false)
      setShowAddFriendModal(true)
      setFriendModalTab('requests')
      fetchFriendsAndRequests()
      return
    }

    // 3b. Contact Suggestion / Joined notification -> open Contact Suggestions
    if (
      lowerTitle.includes('contact on jdlx')
      || lowerMsg.includes('using jdlx chat')
      || lowerMsg.includes('now on jdlx chat')
    ) {
      setShowNotificationsDrawer(false)
      setShowAddFriendModal(true)
      setFriendModalTab('contacts')
      fetchContactSuggestions()
      return
    }

    // 4. If notification mentions @username
    const usernameMatch = n.message?.match(/@([a-zA-Z0-9_.]+)/)
    if (usernameMatch) {
      const uname = usernameMatch[1]
      let targetConv = conversations.find(
        (c) => (c.contact_username || '').toLowerCase() === uname.toLowerCase()
      )
      if (!targetConv) {
        await fetchConversations()
        targetConv = useChatStore.getState().conversations.find(
          (c) => (c.contact_username || '').toLowerCase() === uname.toLowerCase()
        )
      }
      if (targetConv) {
        setShowNotificationsDrawer(false)
        handleSelectConversation(targetConv)
        return
      }
    }

    // Otherwise, close drawer
    setShowNotificationsDrawer(false)
  }

  // 13. Copy Invite Link & Share (SMS / WhatsApp / Contact Sync)
  const searchedPhoneCandidate = useMemo(
    () => extractSearchablePhone(globalSearchQuery),
    [globalSearchQuery]
  )
  const isSearchingOwnPhone = Boolean(
    searchedPhoneCandidate && normalizeIndianPhone(chatUser?.phone) === searchedPhoneCandidate
  )

  const unconnectedContactSuggestions = useMemo(
    () => (contactSuggestions || []).filter((u) => u.friend_status !== 'friends'),
    [contactSuggestions]
  )

  const filteredContactSuggestions = useMemo(() => {
    const q = contactsTabFilter.trim().toLowerCase()
    if (!q) return contactSuggestions || []
    return (contactSuggestions || []).filter((u) =>
      `${u.contact_name || ''} ${u.name || ''} ${u.username || ''}`.toLowerCase().includes(q)
    )
  }, [contactSuggestions, contactsTabFilter])

  const filteredUnregisteredContacts = useMemo(() => {
    const q = contactsTabFilter.trim().toLowerCase()
    if (!q) return unregisteredContacts || []
    return (unregisteredContacts || []).filter((c) =>
      `${c.contact_name || ''} ${c.phone || ''}`.toLowerCase().includes(q)
    )
  }, [unregisteredContacts, contactsTabFilter])

  const inviteLink = getChatInviteUrl(inviteInfo?.username || chatUser?.username)
  const handleCopyInviteLink = async () => {
    const copied = await copyTextToClipboard(inviteLink)
    if (copied) toast.success('Invite link copied to clipboard!', { icon: '📋' })
    else toast.error('Could not copy invite link')
  }

  const handleShareInviteWhatsapp = async () => {
    const text = buildInviteMessage({ inviteInfo, chatUser, brandName: chatBrandName })
    await inviteViaWhatsApp({ message: text })
  }

  const handleShareInviteSms = async () => {
    const text = buildInviteMessage({ inviteInfo, chatUser, brandName: chatBrandName })
    await inviteViaSms({ message: text })
  }

  const handleInvitePhoneViaSms = async (phone, recipientName = '') => {
    const text = buildInviteMessage({ recipientName, inviteInfo, chatUser, brandName: chatBrandName })
    const ok = await inviteViaSms({ phone, message: text })
    if (!ok) toast.error('Could not open SMS app')
  }

  const handleInvitePhoneViaWhatsapp = async (phone, recipientName = '') => {
    const text = buildInviteMessage({ recipientName, inviteInfo, chatUser, brandName: chatBrandName })
    const ok = await inviteViaWhatsApp({ phone, message: text })
    if (!ok) toast.error('Could not open WhatsApp')
  }

  const handleSyncContactsAction = async ({ requestPermission = true } = {}) => {
    if (!isCapacitorNative()) {
      if (isWebContactPickerSupported()) {
        try {
          const picked = await pickWebContacts()
          if (!picked.length) return
          const res = await syncDeviceContacts({ manualContacts: picked })
          if (res.success) {
            toast.success(`Synced ${picked.length} contacts — ${res.registered_count || 0} on ${chatBrandName}`)
          } else {
            toast.error(res.error || 'Could not sync contacts')
          }
        } catch (err) {
          if (err?.name !== 'AbortError') {
            toast.error('Could not open browser contact picker')
          }
        }
        return
      }
      await fetchContactSuggestions()
      toast.success('Contact suggestions refreshed')
      return
    }

    let res
    do {
      res = await syncDeviceContacts({ requestPermission })
      setAppPermissions(await getAppPermissionsStatus())
      if (!res.needsPermission) break
      if (!requestPermission || await askForAccess('contacts') !== 'allow') return
    } while (isConversationMountedRef.current)
    if (!isConversationMountedRef.current) return
    if (res.success) {
      toast.success(
        res.registered_count > 0
          ? `${res.registered_count} contact${res.registered_count > 1 ? 's' : ''} found on ${chatBrandName}!`
          : `Synced ${res.synced_count || 0} phonebook contacts`
      )
    } else {
      toast.error(res.error || 'Could not sync contacts')
    }
  }

  const handleRequestPermissionFromSettings = async (alias) => {
    setRequestingPermAlias(alias)
    try {
      while (isConversationMountedRef.current) {
        const updated = await requestSingleAppPermission(alias)
        setAppPermissions(updated)
        if (updated?.[alias] !== 'granted') {
          if (await askForAccess(alias) !== 'allow') return
          continue
        }
        toast.success('Permission granted!')
        if (alias === 'contacts') {
          syncDeviceContacts({ requestPermission: false }).catch(() => {})
        } else if (alias === 'notifications' && !pushPausedByUser) {
          initChatNativePush({ userId: chatUser?.id })
            .then(() => syncChatPushToken({ force: true, userId: chatUser?.id }))
            .then(() => refreshPushRuntimeState())
            .catch(() => {})
        }
        return
      }
    } finally {
      setRequestingPermAlias('')
    }
  }

  const handleEnablePush = async () => {
    let res = await enablePushNotifications()
    while (res?.denied && isConversationMountedRef.current) {
      setShowPushPrompt(false)
      if (await askForAccess('notifications') !== 'allow') break
      res = await enablePushNotifications()
    }
    if (!isConversationMountedRef.current) return
    if (isCapacitorNative()) {
      getAppPermissionsStatus().then((status) => {
        appPermissionsRef.current = status
        setAppPermissions(status)
      }).catch(() => {})
    }
    await refreshPushRuntimeState().catch(() => {})
    if (res?.success) {
      setShowPushPrompt(false)
      toast.success('Push notifications enabled!')
    } else if (!res?.denied) {
      toast.error(res?.error || 'Could not enable notifications')
    }
  }

  const handleFullScreenSettings = async () => {
    // The banner or sheet may still show the status from before Settings.
    const status = await getAppPermissionsStatus()
    appPermissionsRef.current = status
    setAppPermissions(status)
    if (status.fullScreenIntent === true) {
      setShowFullScreenPromptModal(false)
      toast.success('Android full-screen access is enabled')
    } else if (status.fullScreenIntent === false) {
      if (!await openNativeFullScreenIntentSettings()) toast.error('Could not open Android settings')
    } else {
      toast.error('Could not check full-screen access. Please try again.')
    }
  }

  const handleAllowFullScreenAlerts = async () => {
    setShowFullScreenPromptModal(false)
    markFullScreenPromptShown(
      typeof localStorage !== 'undefined' ? localStorage : null,
      chatUser?.id
    )
    if (!fullScreenCallUi) {
      const next = setFullScreenCallUiEnabled(true)
      setFullScreenCallUi(next)
      if (isCapacitorNative()) syncNativeFullScreenCallUi(next)
    }
    if (isCapacitorNative()) {
      await handleFullScreenSettings()
    } else {
      toast.success('Full-screen incoming call UI enabled')
    }
  }

  const handleAlertNudgeAction = async () => {
    if (alertNudgeMode === 'native_fullscreen_revoked') {
      await handleFullScreenSettings()
      return
    }
    if (alertNudgeMode === 'native_fullscreen') {
      await handleAllowFullScreenAlerts()
      return
    }
    if (alertNudgeMode === 'fullscreen_off') {
      handleToggleFullScreenCallUi(true)
      return
    }
    if (alertNudgeMode === 'push_paused') {
      await handleEnablePush()
      return
    }
    if (alertNudgeMode === 'push_denied') {
      if (isCapacitorNative()) {
        toast('Opening Android App Settings to allow alerts…', { icon: '⚙️' })
        await openNativeAppSettings()
      } else {
        setShowNotificationSettings(true)
      }
    }
  }

  const handleDisablePush = async () => {
    const res = await disablePushNotifications()
    await refreshPushRuntimeState().catch(() => {})
    if (res?.success) {
      toast.success('Push notifications paused on this device')
    } else {
      toast.error(res?.error || 'Could not pause notifications')
    }
  }

  const handleRefreshPushSync = async () => {
    if (isCapacitorNative()) {
      const status = await getAppPermissionsStatus().catch(() => null)
      if (status) setAppPermissions(status)
      if (status?.notifications === 'granted' && !pushPausedByUser) {
        await initChatNativePush({ userId: chatUser?.id })
        await syncChatPushToken({ force: true, userId: chatUser?.id })
        toast.success('Notifications enabled')
      } else {
        toast('Notification status refreshed', { icon: '🔔' })
      }
    } else if (typeof Notification !== 'undefined' && !pushPausedByUser) {
      return handleEnablePush()
    } else {
      toast('Notification status refreshed', { icon: '🔔' })
    }
    await refreshPushRuntimeState().catch(() => {})
  }

  // Search-match predicate shared by the All/Hidden tab filters.
  const matchesConversationQuery = useCallback((c, rawQuery = conversationFilter) => {
    const q = rawQuery.trim().toLowerCase()
    if (!q) return true
    const isTeam = isTeamSystemIdentity(c)
    const customNick = isTeam ? '' : getContactCustomNickname(c)
    return (
      (c.contact_name && c.contact_name.toLowerCase().includes(q)) ||
      (customNick && customNick.toLowerCase().includes(q)) ||
      (c.contact_username && c.contact_username.toLowerCase().includes(q)) ||
      (c.last_message_title && c.last_message_title.toLowerCase().includes(q)) ||
      (c.last_message && c.last_message.toLowerCase().includes(q))
    )
  }, [conversationFilter, getContactCustomNickname])

  const sortByPinned = useCallback((a, b) => {
    const aPinned = !isTeamSystemIdentity(a) && pinnedRoomIds.some((id) => sameId(id, a.id))
    const bPinned = !isTeamSystemIdentity(b) && pinnedRoomIds.some((id) => sameId(id, b.id))
    if (aPinned && !bPinned) return -1
    if (!aPinned && bPinned) return 1
    return 0
  }, [pinnedRoomIds])

  // Filter & sort conversations in left pane (pinned chats on top + tab filter)
  const filteredConversations = useMemo(() => {
    const hiddenTab = conversationTabFilter === 'hidden'

    if (hiddenTab) {
      return hiddenConversations
        .filter((c) => matchesConversationQuery(c))
        .slice()
        .sort(sortByPinned)
    }

    const inbox = [...(conversations || [])]
    if (teamUpdatesSummary) {
      const teamTs = teamUpdatesSummary.last_message_at || ''
      const index = inbox.findIndex((c) => (c.last_message_at || c.contact_joined_at || '') < teamTs)
      inbox.splice(index < 0 ? inbox.length : index, 0, teamUpdatesSummary)
    }
    let list = inbox.filter((c) => {
      const isTeam = isTeamSystemIdentity(c)
      if (!isTeam && hiddenRoomIds.some((id) => sameId(id, c.id))) return false
      if (!isTeam && isConversationDeleted(c)) return false
      return matchesConversationQuery(c)
    })

    if (conversationTabFilter === 'unread') {
      list = list.filter((c) => (c.unread_count || 0) > 0)
    } else if (conversationTabFilter === 'pinned') {
      list = list.filter((c) => !isTeamSystemIdentity(c) && pinnedRoomIds.some((id) => sameId(id, c.id)))
    }

    return list.slice().sort(sortByPinned)
  }, [conversations, teamUpdatesSummary, conversationTabFilter, pinnedRoomIds, hiddenRoomIds, hiddenConversations, matchesConversationQuery, sortByPinned, isConversationDeleted])

  const visibleConversationsCount = useMemo(() => {
    return (conversations || []).filter((c) => !hiddenRoomIds.some((id) => sameId(id, c.id)) && !isConversationDeleted(c)).length
  }, [conversations, hiddenRoomIds, isConversationDeleted])

  const unreadConversationsCount = useMemo(() => {
    return (conversations || []).filter((c) => (c.unread_count || 0) > 0 && !hiddenRoomIds.some((id) => sameId(id, c.id)) && !isConversationDeleted(c)).length + (teamUpdatesSummary?.unread_count > 0 ? 1 : 0)
  }, [conversations, teamUpdatesSummary, hiddenRoomIds, isConversationDeleted])

  const pinnedConversationsCount = useMemo(() => {
    return (conversations || []).filter((c) => pinnedRoomIds.some((id) => sameId(id, c.id)) && !isConversationDeleted(c)).length
  }, [conversations, pinnedRoomIds, isConversationDeleted])

  const hiddenUnreadConversationsCount = useMemo(() => {
    return hiddenConversations.filter((c) => (c.unread_count || 0) > 0).length
  }, [hiddenConversations])

  const hiddenSearchMatchesCount = useMemo(() => {
    if (!conversationFilter.trim()) return 0
    return hiddenConversations.filter((c) => matchesConversationQuery(c)).length
  }, [hiddenConversations, conversationFilter, matchesConversationQuery])

  const groupedMessages = useMemo(() => groupChatMessages(timelineItems), [timelineItems])
  groupedMessagesRef.current = groupedMessages

  // Keep the bounded render window synchronized across room changes, live sends, and upward prepends
  useLayoutEffect(() => {
    const total = groupedMessages.length
    const headId = total ? groupedMessages[0]?.id : null
    const tailId = total ? groupedMessages[total - 1]?.id : null
    const prevMeta = prevWindowMetaRef.current

    if (!sameId(prevMeta.roomId, activeRoomId)) {
      searchPageAnchorRef.current = null
      prevWindowMetaRef.current = { roomId: activeRoomId, total, headId, tailId }
      setMessageWindow(computeInitialMessageWindow(total, DEFAULT_MESSAGE_WINDOW_SIZE))
      return
    }

    // Searching can fetch history while the user is reading far from the
    // top. Keep the current slice visible until a search result is selected.
    let anchorIndex = -1
    if (searchPageAnchorRef.current != null && !sameId(headId, prevMeta.headId)) {
      const anchorId = searchPageAnchorRef.current
      anchorIndex = groupedMessages.findIndex((group) => group.messages.some((message) => sameId(message.id, anchorId)))
      searchPageAnchorRef.current = null
    }
    const opening = pinStateRef.current.active
    setMessageWindow((prev) => {
      let next
      if (anchorIndex >= 0) {
        next = { start: anchorIndex, end: Math.min(total, anchorIndex + prev.end - prev.start) }
      } else if (opening) {
        // Hydrating a cached tail can look like a prepend. Only an explicit
        // history request should switch the window to the oldest rows.
        next = computeInitialMessageWindow(total)
      } else if (total <= DEFAULT_MESSAGE_WINDOW_SIZE) {
        next = { start: 0, end: total }
      } else if (total > prevMeta.total && !sameId(headId, prevMeta.headId) && sameId(tailId, prevMeta.tailId)) {
        // Older messages prepended to index 0 (loadOlderMessages)
        next = { start: 0, end: Math.min(total, MAX_RENDERED_WINDOW_ITEMS) }
      } else if (prev.end >= prevMeta.total) {
        // New message(s) appended at bottom while viewing tail
        const nextEnd = total
        const nextStart = Math.max(prev.start, nextEnd - MAX_RENDERED_WINDOW_ITEMS)
        next = { start: nextStart, end: nextEnd }
      } else {
        const nextStart = Math.max(0, Math.min(prev.start, total))
        const nextEnd = Math.max(nextStart, Math.min(prev.end, total))
        next = { start: nextStart, end: nextEnd }
      }
      return prev.start === next.start && prev.end === next.end ? prev : next
    })
    prevWindowMetaRef.current = { roomId: activeRoomId, total, headId, tailId }
  }, [activeRoomId, groupedMessages, displayedRoomId, mobileView, roomReselection])

  // Track which bubbles have already rendered or reconciled from an optimistic
  // send so live sends/receives animate crisply without double-popping or
  // flashing existing history when opening a room / loading older messages.
  const bubbleAnimStateRef = useRef({
    roomId: null,
    hydrated: false,
    seenMsgIds: new Set(),
    maxConfirmedId: 0,
    prevPendingMsgs: [],
    animByItemId: new Map()
  })

  const bubbleAnimById = useMemo(() => {
    const state = bubbleAnimStateRef.current
    const nextMap = new Map()
    const sameRoom = sameId(state.roomId, activeRoomId)
    if (!activeRoomId || !groupedMessages.length) return nextMap

    const activeOptIds = new Set(
      (messages || []).filter((m) => m && typeof m.id === 'number' && m.id < 0).map((m) => m.id)
    )
    const disappearingPending = sameRoom
      ? (state.prevPendingMsgs || []).filter((opt) => !activeOptIds.has(opt.id))
      : []
    const claimedPending = new Set()
    let livePeerBatchIdx = 0

    for (const item of groupedMessages) {
      const m = item.message
      const isUser = isOwnChatMessage(m, chatUser?.id, chatUser?.username)
      const isPendingItem = (item.messages || [m]).some((pm) => Boolean(pm?._pending || pm?._uploading))

      // Preserve any committed animation decision so re-renders mid-animation never snap/restart
      if (sameRoom && state.animByItemId.has(item.id)) {
        nextMap.set(item.id, state.animByItemId.get(item.id))
        continue
      }

      if (sameRoom && item.type === 'album' && (item.messages || []).some((pm) => state.seenMsgIds.has(pm.id))) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      if (isPendingItem) {
        nextMap.set(item.id, { className: 'animate-bubble-user', delayMs: 0 })
        continue
      }

      if (!sameRoom || !state.hydrated) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      const numId = typeof m?.id === 'number' ? m.id : 0
      if (numId > 0 && state.maxConfirmedId > 0 && numId <= state.maxConfirmedId) {
        nextMap.set(item.id, { className: '', delayMs: 0 })
        continue
      }

      // Skip re-animating a sent bubble when its optimistic placeholder swaps for the server row
      if (isUser && numId > 0 && disappearingPending.length > 0) {
        const matchIdx = disappearingPending.findIndex((opt, idx) => {
          if (claimedPending.has(idx)) return false
          const floor = Number(opt._baseMaxId)
          if (Number.isFinite(floor) && numId <= floor) return false
          if ((opt.message_type || 'text') !== (m.message_type || 'text')) return false
          if (opt.media_url && m.media_url) {
            if (opt.media_url === m.media_url) return true
            return String(opt.media_url).startsWith('blob:') && (opt.message || '') === (m.message || '')
          }
          return !opt.media_url && !m.media_url && (opt.message || '') === (m.message || '')
        })
        if (matchIdx !== -1) {
          claimedPending.add(matchIdx)
          nextMap.set(item.id, { className: '', delayMs: 0 })
          continue
        }
      }

      if (isUser) {
        nextMap.set(item.id, { className: 'animate-bubble-user', delayMs: 0 })
      } else {
        const delayMs = Math.min(livePeerBatchIdx * 45, 135)
        livePeerBatchIdx += 1
        nextMap.set(item.id, { className: 'animate-bubble-peer', delayMs })
      }
    }

    return nextMap
  }, [activeRoomId, groupedMessages, messages, chatUser?.id, chatUser?.username])

  useLayoutEffect(() => {
    const state = bubbleAnimStateRef.current
    const roomChanged = !sameId(state.roomId, activeRoomId)
    const nextSeenMsgIds = roomChanged ? new Set() : new Set(state.seenMsgIds)
    const nextAnimByItemId = roomChanged ? new Map() : new Map(state.animByItemId)
    let maxConfirmedId = roomChanged ? 0 : state.maxConfirmedId

    for (const item of groupedMessages) {
      for (const pm of (item.messages || [item.message])) {
        if (pm?.id != null) nextSeenMsgIds.add(pm.id)
        if (typeof pm?.id === 'number' && pm.id > maxConfirmedId) {
          maxConfirmedId = pm.id
        }
      }
      const anim = bubbleAnimById.get(item.id)
      if (anim && !nextAnimByItemId.has(item.id)) {
        nextAnimByItemId.set(item.id, anim)
      }
    }

    const hydrated = (roomChanged ? false : state.hydrated) || groupedMessages.length > 0 || !messagesLoading

    bubbleAnimStateRef.current = {
      roomId: activeRoomId,
      hydrated,
      seenMsgIds: nextSeenMsgIds,
      maxConfirmedId,
      prevPendingMsgs: (messages || []).filter((m) => m && typeof m.id === 'number' && m.id < 0),
      animByItemId: nextAnimByItemId
    }
  }, [activeRoomId, groupedMessages, messages, messagesLoading, bubbleAnimById])

  // All photos in conversation for full Lightbox gallery browsing
  const allChatImages = useMemo(() => {
    return (messages || [])
      .filter((m) => (
        isChatImageMessage(m)
        && !m.view_once
        && Number(m.id) > 0
        && !m._uploading
        && !m._uploadFailed
        && !m._failed
      ))
      .map((m, idx) => ({
        url: chatMediaSource(m),
        remote_url: m._localMediaUrl && m.media_url ? resolveMediaUrl(m.media_url) : undefined,
        id: m.id,
        caption: getMeaningfulMessageText(m),
        sender_name: m.sender_name,
        created_at: m.created_at,
        index: idx,
        message: m,
      }))
  }, [messages])

  // All media items (Photos, Videos, Audio) in conversation for Contact Profile Hub
  const allChatMedia = useMemo(() => {
    return (messages || [])
      .filter((m) => {
        if (!m || !m.media_url || Number(m.id) <= 0 || m._uploading || m._uploadFailed || m._failed || m.deleted || m.message_type === 'deleted' || m._locked) return false
        const kind = getChatAttachmentKind(m)
        return kind !== 'document' && kind !== 'deleted'
      })
      .map((m, idx) => {
        const kind = getChatAttachmentKind(m)
        return {
          url: chatMediaSource(m),
          id: m.id,
          type: kind === 'video' ? 'video' : kind === 'audio' ? 'audio' : 'image',
          caption: getMeaningfulMessageText(m),
          sender_name: m.sender_name,
          created_at: m.created_at,
          index: idx,
          message: m,
        }
      })
  }, [messages])

  // All documents / PDFs in conversation
  const allChatDocs = useMemo(() => {
    return (messages || [])
      .filter((m) => {
        if (!m || !m.media_url || Number(m.id) <= 0 || m._uploading || m._uploadFailed || m._failed || m.deleted || m.message_type === 'deleted' || m._locked) return false
        return getChatAttachmentKind(m) === 'document'
      })
      .map((m) => {
        const fileName = getMediaFileName(m.media_url, 'Document.pdf').replace(/^chat_[a-f0-9]+_/, '')
        return {
          url: chatMediaSource(m),
          id: m.id,
          name: fileName,
          created_at: m.created_at,
          sender_name: m.sender_name,
        }
      })
  }, [messages])

  // All web links shared in conversation
  const allChatLinks = useMemo(() => {
    const urlRegex = /(https?:\/\/[^\s]+)/gi
    const links = []
    ;(messages || []).forEach((m) => {
      if (!m || !m.message || m.deleted || m.message_type === 'deleted' || m._locked) return
      const matches = m.message.match(urlRegex)
      if (matches && matches.length > 0) {
        matches.forEach((rawUrl, uIdx) => {
          let domain = ''
          try {
            const parsed = new URL(rawUrl)
            if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return
            domain = parsed.hostname.replace(/^www\./, '')
          } catch {
            return
          }
          links.push({
            id: `${m.id}-${uIdx}`,
            url: rawUrl,
            sender_id: m.user_id,
            domain,
            messageSnippet: m.message.replace(rawUrl, '').trim(),
            sender_name: m.sender_name,
            created_at: m.created_at,
          })
        })
      }
    })
    return links
  }, [messages])

  // ── IN-CHAT MESSAGE SEARCH SYSTEM (WhatsApp / Telegram Standard) ──
  const chatSearchMatches = useMemo(() => findChatSearchMatches(messages, chatSearchQuery), [messages, chatSearchQuery])
  const chatSearchMatchIndex = Math.max(0, chatSearchMatches.indexOf(selectedSearchId))
  const activeSearchId = chatSearchMatches[chatSearchMatchIndex]

  const handleSearchOlder = async () => {
    if (!messagesHasMore || useChatStore.getState().loadingOlderMessages) return
    stopOpeningPin()
    searchPageAnchorRef.current = groupedMessagesRef.current[messageWindowRef.current.start]?.message.id
    const page = await loadOlderMessages()
    const current = useChatStore.getState()
    if (!sameId(current.activeRoomId, activeRoomId) || !sameId(current.chatUser?.id, chatUser?.id)) return
    if (!page?.length) searchPageAnchorRef.current = null
    if (chatSearchInputRef.current?.value !== chatSearchQuery) return
    if (page === false) {
      toast.error('Could not load older messages. Try again.')
    } else if (page?.length) {
      const [firstOlderMatch] = findChatSearchMatches(page, chatSearchQuery)
      if (firstOlderMatch != null) setSelectedSearchId(firstOlderMatch)
    }
  }

  const scrollToMessageId = useCallback((msgId, { ringHighlight = false, instant = false } = {}) => {
    if (!msgId) return
    disengagePinOnUserIntent(pinStateRef.current)
    const groups = groupedMessagesRef.current || []
    const targetIdx = groups.findIndex((g) => (
      sameId(g.message?.id, msgId) || (g.messages || []).some((pm) => sameId(pm.id, msgId))
    ))
    const rowId = groups[targetIdx]?.message.id ?? msgId
    const highlightAndScroll = (jumpInstantly = instant) => {
      const targetId = ringHighlight ? `msg-${rowId}` : `chat-msg-${rowId}`
      const el = document.getElementById(targetId) || document.getElementById(`chat-msg-${rowId}`)
      if (el) {
        const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
        el.scrollIntoView({ behavior: jumpInstantly || reduceMotion ? 'instant' : 'smooth', block: 'center', inline: 'nearest' })
        if (messagesContainerRef.current && messagesContainerRef.current.scrollLeft !== 0) {
          messagesContainerRef.current.scrollLeft = 0
        }
        requestAnimationFrame(() => {
          if (messagesContainerRef.current && messagesContainerRef.current.scrollLeft !== 0) {
            messagesContainerRef.current.scrollLeft = 0
          }
        })
        setTimeout(() => {
          if (messagesContainerRef.current && messagesContainerRef.current.scrollLeft !== 0) {
            messagesContainerRef.current.scrollLeft = 0
          }
        }, 320)
        if (ringHighlight) {
          el.classList.add('ring-4', 'ring-amber-400', 'ring-offset-2')
          setTimeout(() => {
            el.classList.remove('ring-4', 'ring-amber-400', 'ring-offset-2')
          }, 2200)
        }
        return true
      }
      return false
    }

    const curWin = messageWindowRef.current
    if (targetIdx >= 0 && (targetIdx < curWin.start || targetIdx >= curWin.end)) {
      // Center the target as soon as its slice mounts. Waiting two frames
      // lets the previous bottom position advance the window past the match.
      pendingWindowJumpRef.current = () => highlightAndScroll(true)
      setMessageWindow((prev) => ensureMessageIndexInWindow(prev, targetIdx, groups.length, DEFAULT_MESSAGE_WINDOW_SIZE))
      return
    }
    if (!highlightAndScroll() && ringHighlight) {
      toast('Message is further up in history')
    }
  }, [])

  useLayoutEffect(() => {
    const jump = pendingWindowJumpRef.current
    pendingWindowJumpRef.current = null
    jump?.()
  }, [messageWindow])

  // Resolve quotes against the same paginated, decrypted timeline used for reading.
  // Keep the reply visible until the target's window has actually mounted.
  useEffect(() => {
    if (!quoteJump || quoteRequestRef.current !== quoteJump) return
    const { targetId, replyId } = quoteJump
    const groupIndex = groupedMessages.findIndex((group) => group.messages.some((m) => sameId(m.id, targetId)))
    const finish = (error) => {
      if (quoteRequestRef.current !== quoteJump) return
      quoteRequestRef.current = null
      setQuoteJump(null)
      if (error) toast.error(error)
      else setReplyReturnId(replyId)
      if (!replyId) setReplyReturnId(null)
    }

    if (groupIndex >= 0) {
      if (groupIndex < messageWindow.start || groupIndex >= messageWindow.end) {
        setMessageWindow((prev) => ensureMessageIndexInWindow(prev, groupIndex, groupedMessages.length))
        return
      }
      scrollToMessageId(targetId, { ringHighlight: true, instant: true })
      if (replyId && groupedMessages[groupIndex].type === 'album') {
        const index = allChatImages.findIndex((img) => sameId(img.id, targetId))
        if (index >= 0) openLightbox(allChatImages[index].url, allChatImages, index)
      }
      finish()
      return
    }

    if (loadingOlderMessages || useChatStore.getState().loadingOlderMessages) return
    const oldestId = messages.reduce((oldest, m) => Number(m.id) > 0 ? Math.min(oldest, Number(m.id)) : oldest, Infinity)
    if (!messagesHasMore || !Number.isFinite(oldestId) || !(Number(targetId) > 0 && Number(targetId) < oldestId)) {
      finish(replyId ? 'Original message is no longer available.' : 'Reply is no longer available.')
      return
    }
    searchPageAnchorRef.current = groupedMessages[messageWindow.start]?.message.id
    loadOlderMessages().then((page) => {
      if (quoteRequestRef.current !== quoteJump) return
      if (!Array.isArray(page)) finish('Could not load chat history. Tap the quote to retry.')
      else if (!page.some((m) => Number(m.id) < oldestId)) finish('Original message is no longer available.')
    })
  }, [quoteJump, groupedMessages, messageWindow, messages, messagesHasMore, loadingOlderMessages,
    loadOlderMessages, allChatImages, openLightbox, scrollToMessageId])

  const handleRetryDecryptRoom = useCallback(() => {
    if (activeRoomId) fetchRoomMessages(activeRoomId)
    fetchConversations()
  }, [activeRoomId, fetchRoomMessages, fetchConversations])

  // Flush text queued while encryption keys were syncing (see
  // handleSendMessage). Runs only once this room's keys are ready; if the
  // live conversation confirms a hard block, queued bubbles fail honestly
  // instead of spinning forever (their Retry button resends later).
  useEffect(() => {
    if (!activeRoomId || isBlockedConversation) return
    const queue = pendingKeySyncSendsRef.current
    if (!queue.length) return
    if (isHardE2eeBlock) {
      const mine = queue.filter((entry) => sameId(entry.roomId, activeRoomId))
      if (!mine.length) return
      pendingKeySyncSendsRef.current = queue.filter((entry) => !sameId(entry.roomId, activeRoomId))
      mine.forEach((entry) => updateMessageUploadState(entry.tempId, {
        _pending: false, _failed: true, _failReason: e2eeSendBlock?.warning || 'Encryption key unavailable',
      }))
      return
    }
    if (e2eeSendBlock || flushingKeySyncSendsRef.current) return
    flushingKeySyncSendsRef.current = true
    ;(async () => {
      try {
        for (;;) {
          const next = pendingKeySyncSendsRef.current.find((entry) => sameId(entry.roomId, activeRoomId))
          if (!next) break
          pendingKeySyncSendsRef.current = pendingKeySyncSendsRef.current.filter((entry) => entry !== next)
          if (!sameId(useChatStore.getState().activeRoomId, activeRoomId)) {
            pendingKeySyncSendsRef.current = [next, ...pendingKeySyncSendsRef.current]
            break
          }
          await sendRoomMessage(next.roomId, next.text, null, 'text', next.replyToId, next.tempId, next.clientId, false)
        }
      } finally {
        flushingKeySyncSendsRef.current = false
      }
    })()
  }, [activeRoomId, e2eeSendBlock, isHardE2eeBlock, isBlockedConversation, sendRoomMessage, updateMessageUploadState])

  const handleCloseWallpaperModal = useCallback(() => setShowWallpaperModal(false), [])
  const handleCloseStarredModal = useCallback(() => setShowStarredModal(false), [])
  const handleClosePwaInstallModal = useCallback(() => setShowPwaInstallModal(false), [])
  const handleJumpToStarredMessage = useCallback((msgId) => {
    setShowStarredModal(false)
    setShowContactInfoModal(false)
    setTimeout(() => {
      scrollToMessageId(msgId, { ringHighlight: true })
    }, 180)
  }, [scrollToMessageId])

  const handleNextSearchMatch = useCallback(() => {
    if (chatSearchMatches.length === 0) return
    triggerHaptic('light')
    if (chatSearchMatches.length === 1) return scrollToMessageId(chatSearchMatches[0])
    setSelectedSearchId(chatSearchMatches[(chatSearchMatchIndex + 1) % chatSearchMatches.length])
  }, [chatSearchMatches, chatSearchMatchIndex, scrollToMessageId])

  const handlePrevSearchMatch = useCallback(() => {
    if (chatSearchMatches.length === 0) return
    triggerHaptic('light')
    if (chatSearchMatches.length === 1) return scrollToMessageId(chatSearchMatches[0])
    setSelectedSearchId(chatSearchMatches[(chatSearchMatchIndex - 1 + chatSearchMatches.length) % chatSearchMatches.length])
  }, [chatSearchMatches, chatSearchMatchIndex, scrollToMessageId])

  useEffect(() => {
    if (isSearchingChat && activeSearchId != null) {
      const frame = requestAnimationFrame(() => scrollToMessageId(activeSearchId))
      return () => cancelAnimationFrame(frame)
    }
  }, [isSearchingChat, chatSearchQuery, activeSearchId, scrollToMessageId])

  useEffect(() => {
    setIsSearchingChat(false)
    setChatSearchQuery('')
    setSelectedSearchId(null)
  }, [activeRoomId])

  const selectChatTargets = useCallback((query = '') => (conversations || []).filter((c) => {
    if (!c?.id || c.is_system || isTeamSystemIdentity(c)) return false
    if ((hiddenRoomIds || []).some((id) => sameId(id, c.id))) return false
    const q = query.trim().toLowerCase()
    return !q || getContactDisplayName(c).toLowerCase().includes(q)
      || (c.contact_username || c.other_user?.username || '').toLowerCase().includes(q)
  }), [conversations, hiddenRoomIds, getContactDisplayName])
  const musicTargets = useCallback(query => selectChatTargets(query).filter(c =>
    !c.blocked_me && !c.blocked_by_me && !isConversationDeleted(c)
    && (!lockedRoomIds.has(String(c.id)) || isChatUnlockedInSession(c.id))
    && (!c.only_admins_post || c.is_creator || ['admin', 'creator'].includes(c.my_role ?? c.group_role))
  ).map(c => ({ id: c.id, name: getContactDisplayName(c), group: isGroupConversation(c),
    avatar: c.contact_avatar || c.other_user?.profile_image || c.avatar })),
  [selectChatTargets, lockedRoomIds, isConversationDeleted, getContactDisplayName])

  const friendMoodByUserId = useMemo(() => {
    const map = new Map()
    if (!moodEnabled) return map
    const blocked = new Set(blockedUsers.map(u => String(u.id)))
    for (const fm of friendMoods || []) {
      if (fm?.user_id != null && !blocked.has(String(fm.user_id))) map.set(String(fm.user_id), fm)
    }
    return map
  }, [friendMoods, moodEnabled, blockedUsers])

  const activeFriendMood = (!isBlockedConversation && !activeConversation?.is_group && activeConversation?.other_user?.id != null)
    ? (friendMoodByUserId.get(String(activeConversation.other_user.id)) || null)
    : null

  const handleOpenExternalLink = useCallback((rawUrl, meta = null) => {
    const cleanUrl = String(rawUrl || '').trim()
    if (!/^https?:\/\//i.test(cleanUrl)) return
    triggerHaptic('light')
    // Always enforce local URL safety inspection and confirmation regardless of server flag.
    setPrivacyShieldTarget({
      url: cleanUrl,
      roomId: meta?.roomId || activeRoomId || null,
      senderId: meta?.senderId || null,
      senderName: meta?.senderName || '',
      serverCheckDisabled: featureFlags?.privacy_shield === false,
    })
  }, [featureFlags?.privacy_shield, activeRoomId])

  const reconnectCards = useMemo(() => {
    if (featureFlags?.reconnect_mvp === false || !reconnectSettings?.enabled) return []
    return currentReconnectCards(reconnectSuggestions, {
      conversations, hiddenRoomIds, isDeleted: isConversationDeleted, isMuted: isRoomMuted,
      activeRoomId, messages: storedMessages, displayName: getContactDisplayName,
    })
  }, [featureFlags?.reconnect_mvp, reconnectSettings?.enabled, reconnectSuggestions, conversations,
    hiddenRoomIds, isConversationDeleted, isRoomMuted, activeRoomId, storedMessages, getContactDisplayName])

  const activeReconnect = sameId(activeRoomId, reconnectOpenedRoomId)
    ? reconnectCards.find((s) => sameId(s.room_id, activeRoomId))
    : null

  const handleOpenReconnectChat = (suggestion) => {
    const conv = conversations.find((c) => sameId(c.id, suggestion.room_id))
    if (!conv) return
    openNotificationRoomRef.current(conv, true)
    requestAnimationFrame(() => {
      if (sameId(activeRoomIdRef.current, conv.id)) textareaRef.current?.focus()
    })
  }

  const chooseReconnectStarter = (text) => {
    if (!activeReconnect || !sameId(activeRoomId, useChatStore.getState().activeRoomId) ||
        inputText || drafts[activeRoomId] || editingId || replyTo || isComposerSendDisabled) return
    setInputText(text)
    updateDraft(activeRoomId, text)
    focusComposerForReply()
    requestAnimationFrame(adjustTextareaHeight)
  }

  const renderHighlightedMessageText = useCallback((text, query, isCurrentMatch, linkMeta = null) => {
    if (!text) return null
    const segments = splitTextWithUrls(String(text))
    const trimmed = query && query.trim() ? query.trim() : ''
    let searchRegex = null
    if (trimmed) {
      try {
        searchRegex = new RegExp(`(${trimmed.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi')
      } catch {
        searchRegex = null
      }
    }

    const renderTextSegment = (chunk, keyPrefix) => {
      if (!searchRegex) return chunk
      const parts = chunk.split(searchRegex)
      return parts.map((part, idx) =>
        searchRegex.test(part) ? (
          <mark
            key={`${keyPrefix}-${idx}`}
            className={`rounded px-1 py-0.2 font-bold transition-all ${
              isCurrentMatch
                ? 'bg-amber-400 text-black shadow-xs ring-2 ring-amber-400'
                : 'bg-yellow-300/40 text-inherit dark:bg-yellow-400/35'
            }`}
          >
            {part}
          </mark>
        ) : (
          part
        )
      )
    }

    return (
      <span className="whitespace-pre-line break-words [overflow-wrap:anywhere]">
        {segments.map((seg, idx) => {
          if (seg.type === 'url') {
            return (
              <button
                key={`u-${idx}`}
                type="button"
                onClick={(e) => {
                  e.stopPropagation()
                  handleOpenExternalLink(seg.value, linkMeta)
                }}
                className="inline text-left underline decoration-current/60 underline-offset-2 font-medium break-all cursor-pointer hover:opacity-80"
                title="Checked by Privacy Shield before opening"
              >
                {seg.value}
              </button>
            )
          }
          return <span key={`t-${idx}`}>{renderTextSegment(seg.value, `s-${idx}`)}</span>
        })}
      </span>
    )
  }, [handleOpenExternalLink])

  const activeContactWallpaper = getContactWallpaper(activeConversation)
  const savedWallpaperPreset = CHAT_WALLPAPER_PRESETS.find(p => p.id === activeContactWallpaper) || CHAT_WALLPAPER_PRESETS[0]
  const activeWallpaperPreset = wallpaperPhoto ? { id: 'photo', label: 'Your photo' } : savedWallpaperPreset
  const activeWallpaperClass = savedWallpaperPreset.className || (showDoodle ? 'chat-wallpaper-doodle' : 'bg-[#f8f9fb] dark:bg-[#0b0d10]')

  const unseenStatusCount = (friendStatuses || []).reduce((total, friend) => total + (friend.unseen_count || 0), 0)
  const statusUploadPhase = useStatusUpload((s) => s.phase)
  const statusUploadFailed = statusUploadPhase === 'failed'
  const uploadingStatus = ['preparing', 'uploading', 'posting'].includes(statusUploadPhase)
  const hasStatuses = Boolean(myStatuses?.length || friendStatuses?.length || statusUploadPhase !== 'idle')
  const showStatusRings = hasStatuses && showViewedStatuses
  showStatusRingsRef.current = showStatusRings

  // Smart swipe on the Updates header: flick down to expand the stories,
  // flick up to collapse them — the exact same toggle (and haptic) as the
  // View/Hide button, so no state/business logic changes. Feedback is
  // direct-DOM only (a small elastic shift on the header and the chevron
  // rotation following the finger, then the existing CSS reveal animation
  // takes over on release): no per-move re-renders, no fighting the
  // stylesheet. Swipes in the page-scroll direction are left to native
  // scrolling untouched.
  useEffect(() => {
    const headerEl = statusSectionHeaderRef.current
    if (!headerEl || typeof window === 'undefined') return undefined
    const chevronEl = statusChevronRef.current

    const DECIDE_PX = 8
    const TOGGLE_DISTANCE_PX = 48
    const FLICK_DISTANCE_PX = 24
    const FLICK_VELOCITY = 0.35 // px per ms
    const PROGRESS_PX = 90
    const MAX_HEADER_SHIFT_PX = 14

    let phase = 'idle' // idle | pending | dragging | ignored
    let intent = null // 'open' | 'close'
    let startX = 0
    let startY = 0
    let lastY = 0
    let lastTime = 0
    let velocityY = 0
    let dragDy = 0
    let hasDragged = false
    let activePointerId = null
    let snapTimer = null
    let clickSuppressTimer = null

    const clamp = (v, min, max) => Math.min(max, Math.max(min, v))
    const clearInlineFeedback = () => {
      headerEl.style.transition = ''
      headerEl.style.transform = ''
      headerEl.style.willChange = ''
      if (chevronEl) {
        chevronEl.style.transition = ''
        chevronEl.style.transform = ''
        chevronEl.style.willChange = ''
      }
    }
    const suppressNextClick = (event) => {
      event.preventDefault()
      event.stopPropagation()
    }
    const armClickSuppression = () => {
      if (clickSuppressTimer) clearTimeout(clickSuppressTimer)
      headerEl.addEventListener('click', suppressNextClick, true)
      clickSuppressTimer = setTimeout(() => {
        clickSuppressTimer = null
        headerEl.removeEventListener('click', suppressNextClick, true)
      }, 90)
    }

    const beginDragging = () => {
      phase = 'dragging'
      hasDragged = true
      if (snapTimer) { clearTimeout(snapTimer); snapTimer = null }
      headerEl.style.transition = 'none'
      headerEl.style.willChange = 'transform'
      if (chevronEl) {
        chevronEl.style.transition = 'none'
        chevronEl.style.willChange = 'transform'
      }
    }

    const updateDragFrame = (clientY) => {
      const now = performance.now()
      const dt = now - lastTime
      if (dt > 4) {
        velocityY = velocityY * 0.4 + ((clientY - lastY) / dt) * 0.6
        lastY = clientY
        lastTime = now
      }
      dragDy = clientY - startY
      const progress = clamp(Math.abs(dragDy) / PROGRESS_PX, 0, 1)
      const shift = clamp(dragDy * 0.25, -MAX_HEADER_SHIFT_PX, MAX_HEADER_SHIFT_PX)
      headerEl.style.transform = `translate3d(0, ${shift}px, 0)`
      if (chevronEl) {
        const base = showStatusRingsRef.current ? 180 : 0
        const target = intent === 'open' ? 180 : intent === 'close' ? 0 : base
        chevronEl.style.transform = `rotate(${base + (target - base) * progress}deg)`
      }
    }

    const decidePhase = (clientX, clientY) => {
      const dx = clientX - startX
      const dy = clientY - startY
      if (Math.abs(dx) < DECIDE_PX && Math.abs(dy) < DECIDE_PX) return
      const open = showStatusRingsRef.current
      const vertical = Math.abs(dy) > Math.abs(dx) * 1.15
      intent = vertical ? (open ? (dy < 0 ? 'close' : null) : (dy > 0 ? 'open' : null)) : null
      if (intent) beginDragging()
      else phase = 'ignored'
    }

    const resetPending = () => {
      phase = 'idle'
      intent = null
      dragDy = 0
      velocityY = 0
      hasDragged = false
    }

    const finishDrag = (cancelled = false) => {
      const wasDragging = phase === 'dragging'
      const finalDy = dragDy
      const finalVelocity = velocityY
      const finalIntent = intent
      phase = 'idle'
      intent = null
      dragDy = 0
      velocityY = 0
      if (!wasDragging) return
      if (hasDragged) armClickSuppression()
      hasDragged = false

      const dirVelocity = finalIntent === 'open' ? finalVelocity : -finalVelocity
      const shouldToggle = !cancelled && finalIntent && (
        Math.abs(finalDy) >= TOGGLE_DISTANCE_PX ||
        (Math.abs(finalDy) >= FLICK_DISTANCE_PX && dirVelocity >= FLICK_VELOCITY)
      )
      let settledAngle = showStatusRingsRef.current ? 180 : 0
      if (shouldToggle) {
        triggerHaptic('light')
        setShowViewedStatuses(!showViewedStatusesRef.current)
        settledAngle = finalIntent === 'open' ? 180 : 0
      }
      headerEl.style.transition = 'transform 230ms cubic-bezier(0.22, 1, 0.36, 1)'
      headerEl.style.transform = 'translate3d(0, 0, 0)'
      if (chevronEl) {
        chevronEl.style.transition = 'transform 230ms cubic-bezier(0.22, 1, 0.36, 1)'
        chevronEl.style.transform = `rotate(${settledAngle}deg)`
      }
      if (snapTimer) clearTimeout(snapTimer)
      snapTimer = setTimeout(() => { snapTimer = null; clearInlineFeedback() }, 250)
    }

    const beginPending = (clientX, clientY) => {
      startX = clientX
      startY = clientY
      lastY = clientY
      lastTime = performance.now()
      velocityY = 0
      dragDy = 0
      intent = null
      hasDragged = false
      phase = 'pending'
    }

    const onTouchStart = (event) => {
      if (event.touches.length !== 1) {
        if (phase === 'dragging') finishDrag(true)
        else resetPending()
        return
      }
      const touch = event.touches[0]
      beginPending(touch.clientX, touch.clientY)
    }
    const onTouchMove = (event) => {
      if (phase === 'idle' || phase === 'ignored') return
      if (event.touches.length !== 1) { finishDrag(true); return }
      const touch = event.touches[0]
      if (phase === 'pending') {
        decidePhase(touch.clientX, touch.clientY)
        if (phase !== 'dragging') return
      }
      if (phase === 'dragging') {
        if (event.cancelable) event.preventDefault()
        updateDragFrame(touch.clientY)
      }
    }
    const onTouchEnd = () => {
      if (phase === 'dragging') finishDrag(false)
      else resetPending()
    }
    const onTouchCancel = () => {
      if (phase === 'dragging') finishDrag(true)
      else resetPending()
    }
    const onPointerMove = (event) => {
      if (event.pointerId !== activePointerId) return
      if (phase === 'pending') {
        decidePhase(event.clientX, event.clientY)
        if (phase !== 'dragging') return
      }
      if (phase === 'dragging') updateDragFrame(event.clientY)
    }
    const onPointerUp = (event) => {
      if (event.pointerId !== activePointerId) return
      activePointerId = null
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      if (phase === 'dragging') finishDrag(event.type === 'pointercancel')
      else resetPending()
    }
    const onPointerDown = (event) => {
      if (event.pointerType === 'touch' || event.button !== 0) return
      activePointerId = event.pointerId
      beginPending(event.clientX, event.clientY)
      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', onPointerUp)
      window.addEventListener('pointercancel', onPointerUp)
    }

    headerEl.addEventListener('touchstart', onTouchStart, { passive: true })
    headerEl.addEventListener('touchmove', onTouchMove, { passive: false })
    headerEl.addEventListener('touchend', onTouchEnd, { passive: true })
    headerEl.addEventListener('touchcancel', onTouchCancel, { passive: true })
    headerEl.addEventListener('pointerdown', onPointerDown)
    return () => {
      if (snapTimer) clearTimeout(snapTimer)
      if (clickSuppressTimer) clearTimeout(clickSuppressTimer)
      headerEl.removeEventListener('click', suppressNextClick, true)
      headerEl.removeEventListener('touchstart', onTouchStart)
      headerEl.removeEventListener('touchmove', onTouchMove)
      headerEl.removeEventListener('touchend', onTouchEnd)
      headerEl.removeEventListener('touchcancel', onTouchCancel)
      headerEl.removeEventListener('pointerdown', onPointerDown)
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onPointerUp)
      window.removeEventListener('pointercancel', onPointerUp)
      clearInlineFeedback()
    }
    // Re-attaches only when the section mounts/unmounts; open state is read
    // through refs so toggling never tears listeners down mid-settle.
  }, [hasStatuses, featureFlags?.status_stories])

  useEffect(() => {
    if (uploadingStatus || statusUploadFailed) setShowViewedStatuses(true)
  }, [uploadingStatus, statusUploadFailed])

  useEffect(() => {
    if (unseenStatusCount > 0) setShowViewedStatuses(true)
  }, [unseenStatusCount])
  const showFirstFriendAction = conversationsLoaded && !conversationsLoading && !conversationsError &&
    conversationTabFilter === 'all' && !conversationFilter.trim() && !friends.length && !conversations.length

  const renderSharedMediaPanel = (activeConversation) => (
    <div
      id="contact-shared-media-section"
      className={`rounded-2xl border overflow-hidden transition-all shadow-xs ${
        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
      }`}
    >
      {/* Header Title with Dynamic Total Count Badge */}
      <div className={`px-4 py-3 flex items-center justify-between border-b ${
        isLight ? 'border-slate-200/80 bg-white/50' : 'border-white/[0.07]/80 bg-[#141416]/50'
      }`}>
        <span className="text-[10.5px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
          <Sparkles className="w-3.5 h-3.5" />
          Media, Links &amp; Docs
        </span>
        <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
          isLight ? 'bg-amber-100 text-amber-800 border border-amber-200' : 'bg-yellow-500/10 text-[#facc15] border border-yellow-500/25'
        }`}>
          {allChatMedia.length + allChatDocs.length + allChatLinks.length} items
        </span>
      </div>

      {/* 3 Segmented Pill Tabs */}
      <div className={`p-1.5 grid grid-cols-3 gap-1 border-b ${
        isLight ? 'border-slate-200/80 bg-slate-100/60' : 'border-white/[0.07]/80 bg-[#121214]'
      }`}>
        {/* Media Tab */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light')
            setContactMediaTab('media')
          }}
          className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
            contactMediaTab === 'media'
              ? isLight
                ? 'bg-white text-amber-800 shadow-xs border border-slate-200'
                : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
          }`}
        >
          <ImageIcon className="w-3.5 h-3.5 shrink-0" />
          <span>Media</span>
          <span className="text-[10px] opacity-75 font-mono">({allChatMedia.length})</span>
        </button>

        {/* Docs Tab */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light')
            setContactMediaTab('docs')
          }}
          className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
            contactMediaTab === 'docs'
              ? isLight
                ? 'bg-white text-amber-800 shadow-xs border border-slate-200'
                : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
          }`}
        >
          <FileText className="w-3.5 h-3.5 shrink-0" />
          <span>Docs</span>
          <span className="text-[10px] opacity-75 font-mono">({allChatDocs.length})</span>
        </button>

        {/* Links Tab */}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light')
            setContactMediaTab('links')
          }}
          className={`py-1.5 px-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer select-none ${
            contactMediaTab === 'links'
              ? isLight
                ? 'bg-white text-amber-800 shadow-xs border border-slate-200'
                : 'bg-yellow-500/15 text-[#facc15] border border-yellow-500/30 shadow-xs shadow-yellow-500/10'
              : isLight
                ? 'text-slate-600 hover:text-slate-900 hover:bg-white/50'
                : 'text-zinc-400 hover:text-zinc-200 hover:bg-white/5'
          }`}
        >
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          <span>Links</span>
          <span className="text-[10px] opacity-75 font-mono">({allChatLinks.length})</span>
        </button>
      </div>

      {/* ── Tab 1 Content: Media (Photos & Videos) ── */}
      {contactMediaTab === 'media' && (
        <div className="p-3 animate-panel-fade">
          {allChatMedia.length > 0 ? (
            <div className="grid grid-cols-4 gap-2 max-h-56 overflow-y-auto pr-1 custom-scrollbar">
              {allChatMedia.map((mItem, mIdx) => {
                const imgIdx = allChatImages.findIndex((img) => sameId(img.id, mItem.id))
                return (
                  <div
                    key={mItem.id || mIdx}
                    onClick={() => {
                      triggerHaptic('light')
                      if (mItem.type === 'image' || imgIdx >= 0) {
                        setShowContactInfoModal(false)
                        openLightbox(mItem.url, allChatImages, imgIdx >= 0 ? imgIdx : 0)
                      } else if (mItem.type === 'video') {
                        if (mItem.message && isEncryptedMediaMessage(mItem.message)) {
                          handleDownloadMedia(
                            mItem.url,
                            mItem.message._encMedia?.name || 'JDLX_Video.mp4',
                            'JDLX_Video',
                            '',
                            mItem.message
                          )
                        } else {
                          const safeUrl = sanitizeSafeUrl(mItem.url)
                          if (safeUrl !== '#') window.open(safeUrl, '_blank', 'noopener,noreferrer')
                        }
                      } else if (mItem.type === 'audio' && mItem.url) {
                        handleDownloadMedia(mItem.url, 'JDLX_Audio', 'JDLX_Audio', '', mItem.message)
                      }
                    }}
                    className="group/item relative aspect-square rounded-xl overflow-hidden border border-white/10 cursor-pointer hover:scale-105 active:scale-95 transition-all shadow-xs bg-black/20"
                    title={mItem.caption || (mItem.type === 'video' ? 'Click to open video' : mItem.type === 'audio' ? 'Click to download audio' : 'Click to view photo')}
                  >
                    {mItem.type === 'video' ? (
                      <div className="w-full h-full flex items-center justify-center bg-zinc-900 text-white relative">
                        <Video className="w-6 h-6 text-amber-400 opacity-80" />
                        <span className="absolute bottom-1 right-1 p-0.5 rounded bg-black/70 text-[9px] font-bold text-white flex items-center gap-0.5">
                          <Play className="w-2.5 h-2.5 fill-white" />
                        </span>
                      </div>
                    ) : mItem.type === 'audio' ? (
                      <div className="w-full h-full flex items-center justify-center bg-amber-500/15 text-amber-500">
                        <Music className="w-6 h-6" />
                      </div>
                    ) : (
                      <EncryptedMediaImage
                        message={mItem.message}
                        fallbackSrc={mItem.url}
                        alt=""
                        className="w-full h-full object-cover group-hover/item:brightness-110 transition-all"
                        loading="lazy"
                      />
                    )}
                    <div className="absolute inset-0 bg-black/30 opacity-0 group-hover/item:opacity-100 transition-opacity flex items-center justify-center">
                      <Maximize2 className="w-4 h-4 text-white drop-shadow" />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/10 text-yellow-500'
              }`}>
                <ImageIcon className="w-5 h-5 opacity-80" />
              </div>
              <p className="text-xs font-semibold opacity-60">No photos or videos shared yet</p>
            </div>
          )}
        </div>
      )}

      {/* ── Tab 2 Content: Docs (PDFs & Documents) ── */}
      {contactMediaTab === 'docs' && (
        <div className="p-3 animate-panel-fade">
          {allChatDocs.length > 0 ? (
            <div className="space-y-2 max-h-56 overflow-y-auto overscroll-contain pr-1 custom-scrollbar">
              {allChatDocs.map((doc, dIdx) => (
                <div
                  key={doc.id || dIdx}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-colors duration-150 ${
                    isLight
                      ? 'bg-white hover:bg-slate-100 border-slate-200'
                      : 'bg-[#141417] hover:bg-[#1c1c21] border-white/[0.07]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-blue-500/15 text-blue-500 shrink-0 border border-blue-500/20">
                      <FileText className="w-4.5 h-4.5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold truncate leading-tight" title={doc.name}>
                        {doc.name}
                      </p>
                      <span className="text-[10px] opacity-60 font-mono">
                        {doc.created_at ? formatTime(doc.created_at) : 'Document'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        triggerHaptic('light')
                        const copied = await copyTextToClipboard(doc.url)
                        if (copied) toast.success('Document link copied!')
                        else toast.error('Could not copy document link')
                      }}
                      className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-white/10 transition cursor-pointer"
                      title="Copy link"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={sanitizeSafeUrl(doc.url)}
                      download={doc.name}
                      onClick={(e) => {
                        e.preventDefault()
                        triggerHaptic('light')
                        handleDownloadMedia(sanitizeSafeUrl(doc.url), doc.name, 'JDLX_Document')
                      }}
                      className="p-1.5 rounded-lg bg-blue-500/15 text-blue-500 hover:bg-blue-500/25 transition cursor-pointer"
                      title="Download Document"
                      aria-label={`Download ${doc.name}`}
                    >
                      <Download className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                isLight ? 'bg-blue-100 text-blue-700' : 'bg-blue-500/10 text-blue-400'
              }`}>
                <FileText className="w-5 h-5 opacity-80" />
              </div>
              <p className="text-xs font-semibold opacity-60">No documents or files shared yet</p>
            </div>
          )}
        </div>
      )}

      {/* ── Tab 3 Content: Links (Web URLs) ── */}
      {contactMediaTab === 'links' && (
        <div className="p-3 animate-panel-fade">
          {allChatLinks.length > 0 ? (
            <div className="space-y-2 max-h-56 overflow-y-auto overscroll-contain pr-1 custom-scrollbar">
              {allChatLinks.map((linkItem, lIdx) => (
                <div
                  key={linkItem.id || lIdx}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2.5 transition-colors duration-150 ${
                    isLight
                      ? 'bg-white hover:bg-slate-100 border-slate-200'
                      : 'bg-[#141417] hover:bg-[#1c1c21] border-white/[0.07]'
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-emerald-500/15 text-emerald-500 shrink-0 border border-emerald-500/20">
                      <ExternalLink className="w-4 h-4" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5">
                        <span className={`text-[10px] font-black uppercase px-1.5 py-0.2 rounded font-mono ${
                          isLight ? 'bg-emerald-100 text-emerald-800' : 'bg-emerald-500/15 text-emerald-400'
                        }`}>
                          {linkItem.domain}
                        </span>
                        {linkItem.created_at && (
                          <span className="text-[10px] opacity-50 font-mono">
                            {formatTime(linkItem.created_at)}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-blue-400 truncate hover:underline pt-0.5" title={linkItem.url}>
                        {linkItem.url}
                      </p>
                      {linkItem.messageSnippet && (
                        <p className="text-[11px] opacity-70 truncate italic">
                          "{linkItem.messageSnippet}"
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={async () => {
                        triggerHaptic('light')
                        const copied = await copyTextToClipboard(linkItem.url)
                        if (copied) toast.success('Link copied to clipboard!')
                        else toast.error('Could not copy link')
                      }}
                      className="p-1.5 rounded-lg opacity-60 hover:opacity-100 hover:bg-white/10 transition cursor-pointer"
                      title="Copy URL"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleOpenExternalLink(linkItem.url, {
                          roomId: activeRoomId,
                          senderId: activeConversation?.is_group ? linkItem.sender_id : activeConversation?.other_user?.id || null,
                          senderName: activeConversation?.is_group ? linkItem.sender_name : getContactDisplayName(activeConversation)
                        })
                      }}
                      className="p-1.5 rounded-lg bg-emerald-500/15 text-emerald-500 hover:bg-emerald-500/25 transition cursor-pointer"
                      title="Check link with Privacy Shield & open"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <div className="py-6 flex flex-col items-center justify-center text-center gap-2">
              <div className={`w-10 h-10 rounded-2xl flex items-center justify-center ${
                isLight ? 'bg-emerald-100 text-emerald-700' : 'bg-emerald-500/10 text-emerald-400'
              }`}>
                <ExternalLink className="w-5 h-5 opacity-80" />
              </div>
              <p className="text-xs font-semibold opacity-60">No links shared in this conversation</p>
            </div>
          )}
        </div>
      )}
    </div>
  )

  return (
    <div
      ref={rootContainerRef}
      style={{
        position: 'fixed',
        top: 'var(--mobile-vv-top, 0px)',
        left: 0,
        right: 0,
        bottom: 'auto',
        width: '100%',
        height: 'var(--mobile-vv-height, 100dvh)',
        maxHeight: 'var(--mobile-vv-height, 100dvh)'
      }}
      className={`fixed left-0 right-0 z-[100] flex flex-col font-sans overflow-hidden transition-colors duration-200 ${
        isLight ? 'light bg-[#f6f7f9] text-slate-900' : 'official-chat-dark dark bg-[#090a0c] text-white'
      }`}
    >
      {permissionRequest && <PermissionDialog request={permissionRequest} isLight={isLight} />}
      {/* ── TOP APPLICATION HEADER ── */}
      <header
        aria-hidden={isVibeRoute || undefined}
        inert={Boolean(isVibeRoute)}
        style={isVibeRoute ? { visibility: 'hidden' } : undefined}
        className={`ios-safe-header jdlx-chat-app-header relative z-30 flex min-h-[58px] sm:min-h-[64px] shrink-0 items-center justify-between gap-2 px-3.5 sm:px-5 transition-[color,background-color,border-color,transform,opacity] duration-200 select-none ${
        mobileView === 'chat' ? 'max-md:-translate-x-4 max-md:opacity-90 max-md:pointer-events-none' : 'max-md:translate-x-0 max-md:opacity-100'
      } ${
        isLight 
          ? 'bg-white text-slate-900 md:border-b md:border-slate-200/75' 
          : 'bg-[#0d0f12] text-white md:border-b md:border-white/[0.06]'
      }`}>
        {/* Left: User Profile & Identity (Clickable to open Profile & Settings) */}
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0 flex-1">
          <div 
            onClick={() => setShowProfileDrawer(true)}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget) return
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault()
                setShowProfileDrawer(true)
              }
            }}
            role="button"
            tabIndex={0}
            aria-label="Open profile and settings"
            className="group flex min-w-0 cursor-pointer select-none items-center gap-2.5"
            title="Open Profile & Settings"
          >
            {/* User Avatar */}
            <div className="relative shrink-0">
              <div className={`h-10 w-10 shrink-0 overflow-hidden rounded-full ring-1 transition-transform duration-200 group-hover:scale-[1.03] ${
                isLight ? 'ring-slate-900/[0.08] bg-amber-50 text-amber-800' : 'ring-white/[0.1] bg-[#1a1d22] text-amber-300'
              }`}>
                <div className="flex h-full w-full items-center justify-center overflow-hidden text-xs font-semibold sm:text-sm">
                  <AvatarImage
                    src={chatUser?.profile_image || chatUser?.avatar}
                    alt={chatUser?.name || chatUser?.username || 'Profile'}
                    className="w-full h-full object-cover rounded-full"
                    fallback={
                      <span>
                        {chatUser?.name?.[0]?.toUpperCase() || chatUser?.username?.[0]?.toUpperCase() || 'U'}
                      </span>
                    }
                  />
                </div>
              </div>
              <StatusUploadRing compact />
              {/* Subtle online beacon dot on user avatar */}
              <span className="absolute bottom-0 right-0 flex h-2.5 w-2.5 items-center justify-center pointer-events-none">
                <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-[#0d0f12] ${
                  ghostSettings?.hide_online_status ? 'bg-indigo-400' : 'bg-emerald-500'
                }`} />
              </span>
            </div>

            {/* User Name & Handle */}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 min-w-0">
                <h1 className={`truncate text-[15.5px] font-bold tracking-[-0.015em] transition-colors group-hover:text-amber-600 dark:group-hover:text-amber-400 ${
                  isLight ? 'text-slate-900' : 'text-white'
                }`}>
                  {chatUser?.name || chatUser?.full_name || chatBrandName}
                </h1>
              </div>
              <div className="flex items-center gap-1.5 min-w-0">
                <p className={`text-[11px] font-medium truncate opacity-75 group-hover:underline ${
                  isLight ? 'text-slate-600' : 'text-zinc-400'
                }`}>
                  {chatUser?.username ? `@${chatUser.username}` : '@member'}
                </p>
                {featureFlags?.ghost_mode !== false && (
                  ghostSettings?.hide_online_status
                  || ghostSettings?.hide_last_seen
                  || ghostSettings?.hide_read_receipts
                  || ghostSettings?.hide_typing_indicator
                ) && (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-500/15 px-1.5 py-0.2 text-[9px] font-bold text-indigo-400 shrink-0">
                    <Ghost className="w-2.5 h-2.5" />
                    <span className="hidden xs:inline">Ghost</span>
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        {moodEnabled && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setMoodModalTab('quick')
              setShowMoodModal(true)
            }}
            title={myMood ? `Mood: ${myMood.label}` : 'Share Mood (Mood Connect)'}
            aria-label="Mood Connect"
            className={myMood ? 'mood-header-active mr-0.5 md:mr-0' : `ui-icon-btn h-9 w-9 mr-0.5 md:mr-0 md:w-auto md:gap-1.5 md:rounded-xl md:px-2.5 ${
              isLight
                ? 'md:bg-white md:border-slate-200 md:text-slate-700'
                : 'md:bg-[#18181b] md:border-white/10 md:text-zinc-300'
            }`}
          >
            {myMood ? (
              <span ref={moodTarget} className="mood-header-symbol" data-flying={Boolean(flyingMood) || undefined}>
                <MoodEmoji mood={myMood} />
              </span>
            ) : (
              <>
                <SmilePlus className="w-[19px] h-[19px] stroke-[1.85] md:h-4 md:w-4 md:text-amber-500" />
                <span className="hidden lg:inline text-[11px] font-bold">Mood</span>
              </>
            )}
          </button>
        )}

        {/* Right (Mobile < sm): Streamlined 4-Icon Classic Action Cluster + Quick Menu */}
        <div className="flex md:hidden items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setFriendModalTab('search')
              setShowAddFriendModal(true)
              fetchFriendsAndRequests()
            }}
            title="Add Friend & Search Users"
            aria-label="Add friend and search users"
            className="ui-icon-btn relative h-9 w-9"
          >
            <UserPlus className="w-[19px] h-[19px] stroke-[1.85]" />
            {pendingRequestsCount > 0 && (
              <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center shadow-xs">
                {pendingRequestsCount > 9 ? '9+' : pendingRequestsCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowNotificationsDrawer(true)
              fetchNotifications()
            }}
            title="Chat Notifications"
            aria-label={unreadCount > 0 ? `Chat notifications, ${unreadCount} unread` : 'Chat notifications'}
            className="ui-icon-btn relative h-9 w-9"
          >
            <Bell className={`w-[19px] h-[19px] stroke-[1.85] ${unreadCount > 0 ? (isLight ? 'text-amber-600' : 'text-[#facc15]') : ''}`} />
            {unreadCount > 0 && (
              <span className={`absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-black flex items-center justify-center shadow-xs animate-badge-bounce ${
                isLight ? 'bg-amber-500 text-white' : 'bg-[#facc15] text-[#09090b]'
              }`}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>

          {/* JDLX Team Admin: Broadcast Notice (admin only) */}
          {(chatUser?.role === 'admin' || chatUser?.role === 'team_admin' || chatUser?.role === 'super_admin') && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                useChatStore.getState().fetchBroadcastHistory()
                setShowBroadcastComposer(true)
              }}
              title="Team Broadcast — Send Notice to All / Selected Users"
              aria-label="Team broadcast notice"
              className="ui-icon-btn relative h-9 w-9"
            >
              <Megaphone className="w-[19px] h-[19px] stroke-[1.85] text-amber-500" />
              {broadcastHistory && broadcastHistory.length > 0 && (
                <span className="absolute top-1 right-1 min-w-[15px] h-[15px] px-1 rounded-full bg-amber-500 text-[#09090b] text-[9px] font-black flex items-center justify-center shadow-xs">
                  •
                </span>
              )}
            </button>
          )}

          {/* Mobile Quick Tools & Settings Overflow Menu */}
          <div className="relative" ref={mobileListMenuRef}>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic('light')
                setShowMobileListMenu((prev) => !prev)
              }}
              aria-expanded={showMobileListMenu}
              aria-label="More options"
              title="More options"
              className={`ui-icon-btn relative h-9 w-9 ${
                showMobileListMenu
                  ? isLight ? 'bg-slate-100 text-slate-900' : 'bg-white/10 text-white'
                  : ''
              }`}
            >
              <MoreVertical className="w-[19px] h-[19px] stroke-[1.85]" />
            </button>

            {mobileListMenuPresence.mounted && (
              <AnchoredMenuPortal
                anchorRef={mobileListMenuRef}
                portalRef={mobileListMenuPortalRef}
                containerRef={rootContainerRef}
                onClick={(e) => e.stopPropagation()}
                className={`w-60 rounded-2xl border shadow-2xl p-1.5 origin-top-right ${popoverMotionClass(mobileListMenuPresence.isClosing)} ${
                  isLight
                    ? 'bg-white/98 backdrop-blur-xl border-slate-200 text-slate-900 shadow-slate-300/60'
                    : 'bg-[#15171c]/98 backdrop-blur-xl border-white/10 text-white shadow-black/90'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    setShowCreateGroupModal(true)
                    fetchFriendsAndRequests()
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <Users className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                  <span>New Group</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    openCallHistory()
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <History className="w-4 h-4 text-sky-500 shrink-0 stroke-[1.85]" />
                  <span>Call History</span>
                </button>

                {featureFlags?.our_memories !== false && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowMobileListMenu(false)
                      setShowMemoriesModal(true)
                    }}
                    className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                    }`}
                  >
                    <span className="flex items-center gap-3">
                      <Bookmark className="w-4 h-4 text-rose-500 shrink-0 stroke-[1.85]" />
                      <span>Our Memories</span>
                    </span>
                    {Number(memoriesStats?.total_count || 0) > 0 && (
                      <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-rose-500/15 text-rose-400">
                        {memoriesStats.total_count}
                      </span>
                    )}
                  </button>
                )}

                {featureFlags?.ghost_mode !== false && (() => {
                  const ghostActive = Boolean(
                    ghostSettings?.hide_online_status
                    || ghostSettings?.hide_last_seen
                    || ghostSettings?.hide_read_receipts
                    || ghostSettings?.hide_typing_indicator
                  )
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowMobileListMenu(false)
                        setShowGhostModal(true)
                      }}
                      className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                      }`}
                    >
                      <span className="flex items-center gap-3">
                        <Ghost className="w-4 h-4 text-indigo-400 shrink-0 stroke-[1.85]" />
                        <span>Ghost Mode</span>
                      </span>
                      <span className={`text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                        ghostActive
                          ? 'bg-indigo-500/20 text-indigo-400'
                          : isLight ? 'bg-slate-100 text-slate-500' : 'bg-white/10 text-zinc-400'
                      }`}>
                        {ghostActive ? 'Active' : 'Off'}
                      </span>
                    </button>
                  )
                })()}

                <div className={`my-1 h-px ${isLight ? 'bg-slate-100' : 'bg-white/[0.07]'}`} />

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    if (isIOS) {
                      setShowMobileListMenu(false)
                      openIosThemeAlert()
                      return
                    }
                    toggleChatTheme()
                  }}
                  data-theme-switch={chatTheme}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <span className="flex items-center gap-3">
                    {isIOS
                      ? <Moon className="w-4 h-4 text-amber-400 shrink-0 stroke-[1.85]" />
                      : chatTheme === 'system'
                        ? <Monitor className="w-4 h-4 text-zinc-400 shrink-0 stroke-[1.85]" />
                        : chatTheme === 'light'
                          ? <Sun className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                          : <Moon className="w-4 h-4 text-amber-400 shrink-0 stroke-[1.85]" />}
                    <span>Appearance</span>
                  </span>
                  <span className={`inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${
                    isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/10 text-zinc-300'
                  }`}>
                    {isIOS && <Lock className="w-2.5 h-2.5 text-amber-400" />}
                    <span>{themeLabel}</span>
                  </span>
                </button>

                {!isPwaInstalled && !isCapacitorNative() && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowMobileListMenu(false)
                      triggerPwaInstall()
                    }}
                    className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                    }`}
                  >
                    <Download className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                    <span>Install App</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMobileListMenu(false)
                    setShowProfileDrawer(true)
                  }}
                  className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                  }`}
                >
                  <Settings className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                  <span>Profile &amp; Settings</span>
                </button>
              </AnchoredMenuPortal>
            )}
          </div>
        </div>

        {/* Right (Desktop & Tablet sm+): Full Quick Actions */}
        <div className="hidden md:flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Add Friend Button (+👤) */}
          <button type="button"
            onClick={() => {
              setFriendModalTab('search')
              setShowAddFriendModal(true)
              fetchFriendsAndRequests()
            }}
            title="Add Friend & Search Users"
            aria-label="Add friend and search users"
            className="ui-btn ui-btn-primary h-9 min-h-0 gap-1.5 px-3 text-xs"
          >
            <UserPlus className="w-4 h-4" />
            <span>Add Friend</span>
            {pendingRequestsCount > 0 && (
              <span className="w-4 h-4 rounded-full bg-rose-500 text-white text-[9px] font-black flex items-center justify-center">
                {pendingRequestsCount}
              </span>
            )}
          </button>

          {/* New Group Button */}
          <button type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowCreateGroupModal(true)
              fetchFriendsAndRequests()
            }}
            title="Create a group"
            aria-label="Create a group"
            className="ui-icon-btn"
          >
            <Users className="w-5 h-5 stroke-[1.85]" />
          </button>

          {/* Quick Theme Switcher Button */}
          <button type="button"
            onClick={() => {
              if (isIOS) {
                triggerHaptic('light')
                openIosThemeAlert()
                return
              }
              toggleChatTheme()
            }}
            data-theme-switch={chatTheme}
            title={isIOS ? 'Obsidian Dark locked on iOS — click for info' : `Theme: ${themeLabel} — click to change`}
            aria-label={isIOS ? 'Dark theme locked on iOS. Click for details.' : `Theme: ${themeLabel}. Click to change.`}
            className="ui-icon-btn"
          >
            {isIOS
              ? <Moon className="w-5 h-5 text-[#facc15] stroke-[1.85]" />
              : chatTheme === 'system'
                ? <Monitor className="w-5 h-5 stroke-[1.85]" />
                : chatTheme === 'light'
                  ? <Moon className="w-5 h-5 stroke-[1.85]" />
                  : <Sun className="w-5 h-5 text-[#facc15] stroke-[1.85]" />}
          </button>

          {/* Install App Button (PWA - hidden in native APK) */}
          {!isPwaInstalled && !isCapacitorNative() && (
            <button type="button"
              onClick={triggerPwaInstall}
              title="Install JDLX Chat App"
              aria-label="Install JDLX Chat App"
              className="ui-btn ui-btn-secondary h-9 min-h-0 gap-1.5 px-2.5 text-xs"
            >
              <Download className="h-4 w-4 text-amber-600 dark:text-amber-400" />
              <span className="hidden text-[11px] lg:inline">Install App</span>
            </button>
          )}

          {/* JDLX Team Admin: Broadcast Notice (admin only) */}
          {(chatUser?.role === 'admin' || chatUser?.role === 'team_admin' || chatUser?.role === 'super_admin') && (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light')
                useChatStore.getState().fetchBroadcastHistory()
                setShowBroadcastComposer(true)
              }}
              title="Team Broadcast — Send Notice to All / Selected Users"
              aria-label="Team broadcast notice"
              className="ui-icon-btn relative"
            >
              <Megaphone className="w-5 h-5 stroke-[1.85] text-amber-500" />
              {broadcastHistory && broadcastHistory.length > 0 && (
                <span className="absolute top-1.5 right-1.5 w-2 h-2 rounded-full bg-amber-500" />
              )}
            </button>
          )}

          {/* Notifications Bell */}
          <button type="button"
            onClick={() => {
              triggerHaptic('light')
              setShowNotificationsDrawer(true)
              fetchNotifications()
            }}
            title="Chat Notifications"
            aria-label={unreadCount > 0 ? `Chat notifications, ${unreadCount} unread` : 'Chat notifications'}
            className="ui-icon-btn relative"
          >
            <Bell className={`w-5 h-5 stroke-[1.85] ${unreadCount > 0 ? (isLight ? 'text-amber-600' : 'text-[#facc15]') : ''}`} />
            {unreadCount > 0 && (
              <span className={`absolute top-1.5 right-1.5 min-w-[16px] h-4 px-1 rounded-full text-[9px] font-black flex items-center justify-center shadow-sm animate-badge-bounce ${
                isLight ? 'bg-amber-500 text-white' : 'bg-[#facc15] text-[#09090b]'
              }`}>
                {unreadCount > 9 ? '9+' : unreadCount}
              </span>
            )}
          </button>
        </div>
        {!inChatRoom && chatPlayer}
      </header>

      {/* ── QUIT MODE BANNER (dismissible, only when active) ── */}
      {quitMode && (
        <div className={`fixed inset-x-0 top-[var(--mobile-vv-top,0px)] z-[120] flex items-center justify-center px-4 sm:px-6 pb-2 transition-opacity duration-300 ${
          isLight ? 'bg-amber-50 border-b border-amber-200/60' : 'bg-[#b45309]/20 border-b border-amber-500/40'
        }`}>
          <div className="flex w-full max-w-[620px] items-center gap-3 sm:gap-4 rounded-xl border px-3 sm:px-4 py-2.5 sm:py-3 ${
            isLight ? 'bg-white border-amber-200/50 text-amber-900' : 'bg-amber-950/60 border-amber-500/30 text-amber-100'
          } shadow-xl">
            <div className="w-7 h-7 rounded-full bg-amber-500/20 text-amber-600 dark:bg-amber-500 dark:text-[#09090b] flex items-center justify-center shrink-0">
              <LogOut className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className={`text-xs font-black tracking-tight ${isLight ? 'text-amber-900' : 'text-amber-100'}`}>
                Quit Mode Active
              </div>
              <div className={`text-[10px] leading-snug mt-0.5 ${isLight ? 'text-amber-700' : 'text-amber-300/90'}`}>
                Your chat screen is hidden. Nothing is deleted — chats, friends, and messages are safe.
              </div>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                triggerHaptic('light')
                handleToggleQuitMode(false)
              }}
              className={`ml-2 sm:ml-3 shrink-0 rounded-xl px-3 sm:px-4 py-1.5 text-xs font-black transition-colors active:scale-95 ${
                isLight ? 'bg-amber-500 text-[#09090b] hover:bg-amber-600' : 'bg-amber-500 text-[#09090b] hover:bg-[#f59e0b]'
              }`}
            >
              Resume Chat
            </button>
          </div>
        </div>
      )}

      {/* ── MAIN WHATSAPP-STYLE DUAL-PANE BODY ── */}
      <div
        aria-hidden={isVibeRoute || undefined}
        inert={Boolean(isVibeRoute)}
        style={isVibeRoute ? { visibility: 'hidden' } : undefined}
        className={`flex-1 flex min-h-0 min-w-0 overflow-hidden relative ${quitMode ? 'jdlx-quit-dim' : ''}`}
      >
        {/* ══════════════════════════════════════════════════════════════ */}
        {/* LEFT PANE: CONVERSATIONS & CHATS LIST (WhatsApp Sidebar)     */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <aside className={`flex w-full shrink-0 flex-col border-r transition-[color,background-color,border-color,transform,opacity] duration-200 md:w-80 lg:w-96 ${
          isLight ? 'border-slate-200/75 bg-white' : 'border-white/[0.06] bg-[#0d0f12]'
        } ${mobileView === 'chat' ? 'max-md:-translate-x-4 max-md:opacity-90 max-md:pointer-events-none' : 'max-md:translate-x-0 max-md:opacity-100'}`}>
          {(isBrowserOffline || offlineSession) && (
            <div
              role="status"
              aria-live="polite"
              className={`flex items-center justify-between gap-2 px-3 py-2 border-b text-[11px] font-medium ${
                isLight
                  ? 'bg-amber-50/95 border-amber-200/80 text-amber-900'
                  : 'bg-[#17150e] border-amber-400/20 text-amber-200'
              }`}
            >
              <span className="flex items-center gap-2 min-w-0 truncate">
                <span className={`inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                  isLight ? 'bg-amber-200/70 text-amber-800' : 'bg-amber-400/15 text-amber-300'
                }`}>
                  <WifiOff className="h-3 w-3" />
                </span>
                <span className="truncate">
                  {isBrowserOffline
                    ? 'Offline · Showing saved chats'
                    : 'Reconnecting · Saved chats ready'}
                </span>
              </span>
              {offlineSession && (
                <button
                  type="button"
                  disabled={retryingOfflineSync}
                  onClick={async () => {
                    setRetryingOfflineSync(true)
                    try {
                      await useChatStore.getState().hydrateChatSession()
                    } finally {
                      setRetryingOfflineSync(false)
                    }
                  }}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                    isLight
                      ? 'bg-amber-200/80 text-amber-950 hover:bg-amber-300/80'
                      : 'bg-amber-400/20 text-amber-300 hover:bg-amber-400/30'
                  }`}
                >
                  {retryingOfflineSync ? 'Trying…' : 'Retry'}
                </button>
              )}
            </div>
          )}
          {/* Search Contacts / Filter Bar */}
          <div className={`px-3 pt-1.5 pb-2 ${isLight ? 'bg-white' : 'bg-[#0d0f12]'}`}>
            <div className="flex items-center gap-2">
              <div className="relative flex min-w-0 flex-1 items-center">
                <Search className={`pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                <input
                  type="text"
                  placeholder="Search chats or friends"
                  value={conversationFilter}
                  onChange={(e) => setConversationFilter(e.target.value)}
                  aria-label="Search chats or friends"
                  role="searchbox"
                  className={`h-10 w-full rounded-full border py-0 pl-10 pr-9 text-sm sm:text-xs font-medium transition-all duration-200 focus:outline-none ${
                    isLight
                      ? 'border-slate-200/70 bg-[#f2f4f7] text-slate-900 placeholder:text-slate-500 hover:bg-[#eceff4] focus:border-amber-500/45 focus:bg-white focus:ring-2 focus:ring-amber-500/15'
                      : 'border-white/[0.06] bg-[#16191f] text-white placeholder:text-zinc-500 hover:bg-[#1a1e25] focus:border-amber-400/40 focus:bg-[#16191f] focus:ring-2 focus:ring-amber-400/15'
                  }`}
                />
                {conversationFilter && (
                  <button
                    type="button"
                    onClick={() => setConversationFilter('')}
                    title="Clear search"
                    aria-label="Clear search"
                    className={`absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full transition-colors ${
                      isLight ? 'text-slate-400 hover:bg-slate-200 hover:text-slate-600' : 'text-zinc-500 hover:bg-white/10 hover:text-zinc-200'
                    }`}
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
              {featureFlags?.status_stories !== false && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowStatusComposer(true)
                  }}
                  className={`inline-flex h-10 shrink-0 cursor-pointer items-center gap-1 rounded-full border px-3 text-xs font-semibold transition-all duration-150 active:scale-95 disabled:opacity-55 ${
                    isLight
                      ? 'border-slate-200/80 bg-[#f2f4f7] text-slate-700 hover:bg-slate-200/70'
                      : 'border-white/[0.07] bg-[#16191f] text-zinc-200 hover:bg-white/[0.09]'
                  }`}
                  disabled={uploadingStatus}
                  aria-label={statusUploadFailed ? 'Review failed status' : 'Add status'}
                >
                  <Plus className={`size-3.5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                  <span>{statusUploadFailed ? 'Retry' : 'Status'}</span>
                </button>
              )}
            </div>

            {/* Clean minimal filter pills (All / Hidden / Unread / Pinned / Friends) */}
            <div className="flex items-center gap-1.5 pt-2.5 select-none overflow-x-auto scrollbar-none touch-scroll">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('all')
                }}
                aria-pressed={conversationTabFilter === 'all'}
                className={`flex min-h-[31px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                  conversationTabFilter === 'all'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-xs'
                      : 'bg-amber-400/[0.15] text-[#fde047] ring-1 ring-amber-400/35'
                    : isLight
                      ? 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <span>All</span>
                <span className="text-[11px] font-medium tabular-nums opacity-70">
                  {visibleConversationsCount + (teamUpdatesSummary ? 1 : 0)}
                </span>
              </button>

              {hiddenConversations.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setConversationTabFilter('hidden')
                  }}
                  aria-pressed={conversationTabFilter === 'hidden'}
                  className={`flex min-h-[31px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                    conversationTabFilter === 'hidden'
                      ? isLight
                        ? 'bg-[#101828] text-white shadow-xs'
                        : 'bg-amber-400/[0.15] text-[#fde047] ring-1 ring-amber-400/35'
                      : isLight
                        ? 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/70'
                        : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                  }`}
                >
                  <span>Hidden</span>
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium tabular-nums opacity-75">
                    {hiddenConversations.length}
                    {hiddenUnreadConversationsCount > 0 && (
                      <span className="h-1.5 w-1.5 rounded-full bg-amber-400 shrink-0" />
                    )}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('unread')
                }}
                aria-pressed={conversationTabFilter === 'unread'}
                className={`flex min-h-[31px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                  conversationTabFilter === 'unread'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-xs'
                      : 'bg-amber-400/[0.15] text-[#fde047] ring-1 ring-amber-400/35'
                    : isLight
                      ? 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <span>Unread</span>
                {unreadConversationsCount > 0 && (
                  <span className={`rounded-full px-1.5 py-0.2 text-[10px] font-bold tabular-nums ${
                    conversationTabFilter === 'unread'
                      ? isLight ? 'bg-white/20 text-white' : 'bg-amber-400/25 text-[#fde047]'
                      : 'bg-amber-400 text-[#171204]'
                  }`}>
                    {unreadConversationsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('pinned')
                }}
                aria-pressed={conversationTabFilter === 'pinned'}
                className={`flex min-h-[31px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                  conversationTabFilter === 'pinned'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-xs'
                      : 'bg-amber-400/[0.15] text-[#fde047] ring-1 ring-amber-400/35'
                    : isLight
                      ? 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <span>Pinned</span>
                {pinnedConversationsCount > 0 && (
                  <span className="text-[11px] font-medium tabular-nums opacity-70">
                    {pinnedConversationsCount}
                  </span>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setConversationTabFilter('friends')
                }}
                aria-pressed={conversationTabFilter === 'friends'}
                className={`flex min-h-[31px] shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3.5 py-1 text-[12px] font-semibold transition-all duration-200 ease-out active:scale-95 ${
                  conversationTabFilter === 'friends'
                    ? isLight
                      ? 'bg-[#101828] text-white shadow-xs'
                      : 'bg-amber-400/[0.15] text-[#fde047] ring-1 ring-amber-400/35'
                    : isLight
                      ? 'bg-slate-100/90 text-slate-600 hover:bg-slate-200/70'
                      : 'bg-white/[0.04] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-200'
                }`}
              >
                <span>Friends</span>
                {friends.length > 0 && (
                  <span className="text-[11px] font-medium tabular-nums opacity-70">
                    {friends.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* One-time prompt for OS notifications (hidden when permission is already granted/denied). */}
          {showPushPrompt && (
            <PushOptInBanner
              isLight={isLight}
              onEnable={handleEnablePush}
              onDismiss={() => setShowPushPrompt(false)}
            />
          )}

          {/* Persistent alert nudge when full-screen call alerts or background push need attention */}
          {alertNudgeMode && (
            <FullScreenAlertNudgeBanner
              isLight={isLight}
              mode={alertNudgeMode}
              onAction={handleAlertNudgeAction}
              onDismiss={() => setAlertNudgeDismissed(true)}
            />
          )}

          {/* Pending Requests Notification Banner */}
          {pendingRequestsCount > 0 && (
            <div 
              onClick={() => {
                setShowAddFriendModal(true)
                setFriendModalTab('requests')
              }}
              className={`flex cursor-pointer items-center justify-between border-b p-3 transition-colors ${
                isLight 
                  ? 'border-amber-200/70 bg-amber-50/60 text-amber-900 hover:bg-amber-50' 
                  : 'border-amber-500/15 bg-amber-500/[0.06] text-amber-200 hover:bg-amber-500/10'
              }`}
            >
              <div className="flex items-center gap-2">
                <Users className="w-4 h-4 shrink-0" />
                <span className="text-xs font-bold">
                  {pendingRequestsCount} friend request{pendingRequestsCount > 1 ? 's' : ''} waiting
                </span>
              </div>
              <span className="text-[10px] font-black uppercase tracking-wider px-2 py-0.5 rounded-full bg-amber-500 text-white">
                View
              </span>
            </div>
          )}

          {featureFlags?.status_stories !== false && hasStatuses && (
            <section
              aria-label="Status updates"
              className={`status-updates-panel relative isolate overflow-hidden border-b ${
                isLight
                  ? 'border-slate-200/90 bg-[#fffdf8] text-slate-950'
                  : 'border-white/[0.07] bg-[#0f1114] text-white'
              }`}
            >
              <div ref={statusSectionHeaderRef} className="relative z-10 flex min-h-[62px] select-none items-center justify-between gap-3 px-3.5 py-2.5 sm:px-4">
                <div className="flex min-w-0 items-center gap-2.5">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <h2 className="text-[13px] font-extrabold tracking-[-0.01em]">Updates</h2>
                      <span className={`rounded-full border px-1.5 py-px text-[8px] font-bold uppercase tracking-[0.12em] ${
                        isLight ? 'border-slate-200 bg-white/80 text-slate-400' : 'border-white/[0.08] bg-white/[0.04] text-zinc-500'
                      }`}>24h</span>
                    </div>
                    <p className={`mt-0.5 truncate text-[10px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                      Moments from you and your friends
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  aria-expanded={showStatusRings}
                  aria-controls="status-stories-list"
                  aria-label={showStatusRings ? 'Hide status updates' : 'Show status updates'}
                  onClick={() => {
                    triggerHaptic('light')
                    setShowViewedStatuses(!showViewedStatuses)
                  }}
                  className={`group flex min-h-9 shrink-0 cursor-pointer items-center gap-2 rounded-full border py-1 pl-1 pr-2.5 text-[10px] font-bold transition-all active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                    isLight
                      ? 'border-slate-200/90 bg-white text-slate-500 shadow-sm hover:border-amber-200 hover:text-slate-800'
                      : 'border-white/[0.08] bg-white/[0.035] text-zinc-400 hover:border-amber-400/25 hover:bg-white/[0.06] hover:text-zinc-100'
                  }`}
                >
                  {unseenStatusCount > 0 && (
                    <span className="rounded-full bg-gradient-to-r from-amber-300 to-yellow-500 px-2 py-1 text-[9px] font-black tabular-nums text-[#211b08] shadow-sm">
                      {unseenStatusCount} new
                    </span>
                  )}
                  <span>{showStatusRings ? 'Hide' : 'View'}</span>
                  <ChevronDown ref={statusChevronRef} className={`h-3.5 w-3.5 transition-transform duration-300 ${showStatusRings ? 'rotate-180' : 'group-hover:translate-y-0.5'}`} />
                </button>
              </div>

              <div className={`status-stories-reveal relative z-10 ${showStatusRings ? 'is-open' : ''}`} aria-hidden={!showStatusRings}>
                <div className="min-h-0 overflow-hidden">
                  <div
                    id="status-stories-list"
                    inert={!showStatusRings}
                    className="flex snap-x snap-mandatory items-start gap-1.5 overflow-x-auto overscroll-x-contain px-2.5 pb-3 pt-0.5 scrollbar-none touch-scroll sm:gap-2 sm:px-3"
                  >
                    {/* My Status Ring */}
                    <div className="status-story-item relative shrink-0 snap-start" style={{ '--story-index': 0 }}>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          if (statusUploadFailed) {
                            setShowStatusComposer(true)
                          } else if (myStatuses && myStatuses.length > 0) {
                            setStatusViewerState({ bundleIndex: 0, statusIndex: 0 })
                          } else {
                            setShowStatusComposer(true)
                          }
                        }}
                        disabled={uploadingStatus && !myStatuses?.length}
                        title={statusUploadFailed ? 'Review and retry status' : myStatuses?.length > 0 ? `View my status (${myStatuses.length})` : 'Add a 24h status update'}
                        className={`group flex w-[76px] cursor-pointer select-none flex-col items-center rounded-[18px] border px-1 pb-2 pt-2 transition-all duration-200 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:w-[82px] ${
                          isLight
                            ? 'border-amber-200/70 bg-gradient-to-b from-amber-50/90 to-white shadow-[0_3px_12px_rgba(146,94,10,0.06)] hover:-translate-y-0.5 hover:border-amber-300 hover:shadow-md'
                            : 'border-amber-400/15 bg-gradient-to-b from-amber-400/[0.08] to-white/[0.025] shadow-[0_3px_14px_rgba(0,0,0,0.12)] hover:-translate-y-0.5 hover:border-amber-400/30 hover:bg-amber-400/[0.08]'
                        }`}
                      >
                        <span className="relative mb-1.5 block shrink-0">
                          <span className={`block rounded-full p-[2.5px] ${
                            myStatuses && myStatuses.length > 0
                              ? 'status-story-ring bg-gradient-to-tr from-amber-400 via-yellow-500 to-rose-500'
                              : isLight
                                ? 'border border-dashed border-amber-300 bg-amber-50'
                                : 'border border-dashed border-amber-400/30 bg-amber-400/[0.04]'
                          }`}>
                            <span className={`flex h-[50px] w-[50px] items-center justify-center overflow-hidden rounded-full border-[3px] text-sm font-bold ${
                              isLight ? 'border-white bg-amber-50 text-amber-800' : 'border-[#141414] bg-[#1a1d22] text-amber-300'
                            }`}>
                              <AvatarImage
                                src={chatUser?.profile_image || chatUser?.avatar}
                                className="h-full w-full object-cover pointer-events-none"
                                fallback={(chatUser?.name?.[0] || chatUser?.username?.[0] || 'U').toUpperCase()}
                              />
                            </span>
                          </span>
                          <StatusUploadRing />
                          {!uploadingStatus && !statusUploadFailed && <span
                            role="button"
                            tabIndex={0}
                            aria-label="Create new status"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setShowStatusComposer(true)
                            }}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault()
                                e.stopPropagation()
                                setShowStatusComposer(true)
                              }
                            }}
                            className={`absolute -bottom-0.5 -right-0.5 flex h-[22px] w-[22px] cursor-pointer items-center justify-center rounded-full border-[2.5px] bg-gradient-to-br from-yellow-300 to-amber-500 text-[#171204] shadow-md transition-transform hover:scale-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                              isLight ? 'border-white' : 'border-[#141414]'
                            }`}
                            title="Post a new status"
                          >
                            <Plus className="h-3 w-3 stroke-[3]" />
                          </span>}
                        </span>
                        <span className={`w-full truncate text-center text-[11px] font-bold leading-tight ${isLight ? 'text-slate-800' : 'text-zinc-100'}`}>
                          Your status
                        </span>
                        <span className={`mt-1 max-w-full truncate text-[9px] font-medium leading-none ${isLight ? 'text-amber-700' : 'text-amber-300/80'}`}>
                          {statusUploadFailed ? 'Tap to retry' : statusUploadPhase === 'preparing' ? 'Preparing…'
                            : statusUploadPhase === 'uploading' ? 'Uploading…' : statusUploadPhase === 'posting' ? 'Posting…'
                              : statusUploadPhase === 'done' ? 'Posted' : myStatuses?.length > 0 ? `${myStatuses.length} update${myStatuses.length > 1 ? 's' : ''}` : 'Add update'}
                        </span>
                      </button>
                    </div>

                    <div aria-hidden="true" className={`mx-0.5 h-[58px] w-px shrink-0 self-center ${isLight ? 'bg-slate-200/80' : 'bg-white/[0.07]'}`} />

                    {/* Friends' Active Status Rings */}
                    {(friendStatuses || []).map((fb, friendIndex) => {
                      const hasUnseen = (fb.unseen_count || 0) > 0
                      const displayName =
                        getContactDisplayName({ friend_id: fb.user_id, name: fb.name, username: fb.username }) ||
                        fb.name ||
                        (fb.username ? `@${fb.username}` : 'Friend')

                      return (
                        <div key={fb.user_id} className="status-story-item relative shrink-0 snap-start" style={{ '--story-index': friendIndex + 1 }}>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              const bIdx = statusBundles.findIndex((b) => !b.isMe && sameId(b.user_id, fb.user_id))
                              if (bIdx < 0) return
                              const firstUnseen = (fb.statuses || []).findIndex((st) => !st.viewed_by_me)
                              setStatusViewerState({
                                bundleIndex: bIdx,
                                statusIndex: firstUnseen >= 0 ? firstUnseen : 0,
                              })
                            }}
                            title={`View ${displayName}'s status (${fb.total_count})`}
                            className={`group flex w-[76px] cursor-pointer select-none flex-col items-center rounded-[18px] border border-transparent px-1 pb-2 pt-2 transition-all duration-200 active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 sm:w-[82px] ${
                              isLight
                                ? 'hover:-translate-y-0.5 hover:border-slate-200/80 hover:bg-white hover:shadow-sm'
                                : 'hover:-translate-y-0.5 hover:border-white/[0.07] hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="relative mb-1.5 block shrink-0">
                              <span className={`block rounded-full p-[2.5px] ${
                                hasUnseen
                                  ? 'status-story-ring bg-gradient-to-tr from-amber-300 via-yellow-500 to-rose-500 shadow-[0_0_14px_rgba(245,158,11,0.16)]'
                                  : isLight
                                    ? 'border-[2px] border-slate-200 bg-slate-100'
                                    : 'border-[2px] border-white/10 bg-white/[0.03]'
                              }`}>
                                <span className={`flex h-[50px] w-[50px] items-center justify-center overflow-hidden rounded-full border-[3px] text-sm font-bold ${
                                  isLight ? 'border-[#fffdf8] bg-slate-100 text-slate-700' : 'border-[#111315] bg-[#1a1d22] text-zinc-200'
                                }`}>
                                  <AvatarImage
                                    src={fb.avatar}
                                    className={`h-full w-full object-cover pointer-events-none ${hasUnseen ? '' : 'opacity-80'}`}
                                    fallback={(displayName[0] || 'U').toUpperCase()}
                                  />
                                </span>
                              </span>
                              {fb.unseen_count > 0 && (
                                <span className={`absolute -right-1 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border-2 bg-amber-400 px-1 text-[9px] font-black tabular-nums text-[#211b08] shadow-sm ${
                                  isLight ? 'border-[#fffdf8]' : 'border-[#111315]'
                                }`}>
                                  {fb.unseen_count}
                                </span>
                              )}
                            </span>
                            <span className={`w-full truncate text-center text-[11px] leading-tight ${
                              hasUnseen
                                ? isLight ? 'font-bold text-slate-900' : 'font-bold text-white'
                                : isLight ? 'font-semibold text-slate-500' : 'font-medium text-zinc-400'
                            }`}>
                              {displayName}
                            </span>
                            <span className={`mt-1 text-[9px] font-semibold leading-none ${
                              hasUnseen
                                ? isLight ? 'text-amber-700' : 'text-amber-300/80'
                                : isLight ? 'text-slate-400' : 'text-zinc-600'
                            }`}>
                              {hasUnseen ? 'New update' : 'Viewed'}
                            </span>
                          </button>
                        </div>
                      )
                    })}
                  </div>
                </div>
              </div>
            </section>
          )}

          {/* Conversation Threads Scroll List */}
          <div
            ref={convListRef}
            onScroll={event => {
              if (openSwipeId) setOpenSwipeId(null)
              if (!isVibeRoute) handleNavScroll(event)
            }}
            className={`flex-1 overflow-y-auto overscroll-y-contain relative px-2 py-1 space-y-0.5 pb-24 ${
              showVibeNav ? 'md:pb-20' : 'md:pb-4'
            }`}
          >
            {/* Pull-to-Refresh Glassmorphic Sync Indicator */}
            {(pullActive || isPullRefreshing) && (
              <div
                ref={pullIndicatorRef}
                data-theme={isLight ? 'light' : 'dark'}
                data-state={isPullRefreshing ? 'refreshing' : pullPhase}
                role="status"
                aria-live="polite"
                className="pull-refresh-indicator w-full flex items-center justify-center overflow-hidden select-none"
              >
                <div className="pull-refresh-aura" aria-hidden="true" />
                <div ref={pullPillRef} className="pull-refresh-pill">
                  <span className="pull-refresh-ring-wrap" aria-hidden="true">
                    <svg className="pull-refresh-ring" viewBox="0 0 22 22">
                      <circle className="pull-refresh-ring-track" cx="11" cy="11" r="9" />
                      <circle
                        ref={pullProgressRef}
                        className="pull-refresh-ring-progress"
                        cx="11"
                        cy="11"
                        r="9"
                        strokeDasharray="56.55"
                        strokeDashoffset={pullPhase === 'refreshing' || pullPhase === 'done' || pullPhase === 'error' || pullPhase === 'offline' ? '0' : '56.55'}
                      />
                    </svg>
                    <span ref={pullIconRef} className="pull-refresh-icon-glyph">
                      {pullPhase === 'done' ? (
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                          <path
                            className="pull-refresh-check-path"
                            d="M2.2 6.3L4.9 9L9.8 3.2"
                            stroke="currentColor"
                            strokeWidth="2"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      ) : pullPhase === 'offline' ? (
                        <WifiOff className="h-2.5 w-2.5" strokeWidth={2.3} />
                      ) : pullPhase === 'error' ? (
                        <svg width="10" height="10" viewBox="0 0 12 12" fill="none">
                          <path d="M6 2.6V6.8M6 9.3V9.4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                        </svg>
                      ) : isPullRefreshing ? null : (
                        <svg width="11" height="11" viewBox="0 0 12 12" fill="none">
                          <path d="M6 2.2V9.4M6 9.4L3 6.4M6 9.4L9 6.4" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" />
                        </svg>
                      )}
                    </span>
                  </span>
                  <span ref={pullLabelRef} className="pull-refresh-label">
                    {isPullRefreshing
                      ? 'Syncing chats'
                      : pullPhase === 'done'
                        ? 'Up to date'
                        : pullPhase === 'offline'
                          ? 'Offline · Saved chats'
                          : pullPhase === 'error'
                            ? 'Couldn’t sync'
                            : pullPhase === 'ready'
                              ? 'Release to sync'
                              : 'Pull to refresh'}
                  </span>
                  {isPullRefreshing && (
                    <span className="pull-refresh-dots" aria-hidden="true">
                      <i /><i /><i />
                    </span>
                  )}
                </div>
              </div>
            )}
            {conversationTabFilter === 'all' && !conversationFilter.trim() && reconnectCards.length > 0 && (
              <ReconnectSuggestionsCard
                suggestions={reconnectCards}
                onOpenChat={handleOpenReconnectChat}
                isLight={isLight}
              />
            )}
            {showFirstFriendAction && (
              <div className="mx-auto flex max-w-sm flex-col items-center gap-2 px-5 py-6 text-center">
                <p className="text-base font-semibold">Start your first chat</p>
                <p className="text-sm text-slate-600 dark:text-zinc-300">Find a friend by username or email.</p>
                <button type="button" onClick={() => {
                  setGlobalSearchQuery('')
                  setFriendModalTab('search')
                  setShowAddFriendModal(true)
                }} className="mt-1 inline-flex min-h-11 items-center gap-2 rounded-xl bg-amber-400 px-5 text-sm font-semibold text-[#171204] hover:bg-amber-300">
                  <UserPlus className="size-4" /> Add your first friend
                </button>
                <button type="button" onClick={() => {
                  setFriendModalTab('invite')
                  setShowAddFriendModal(true)
                }} className="min-h-9 rounded-lg px-3 text-xs font-semibold text-slate-600 hover:underline dark:text-zinc-300">
                  Invite by link
                </button>
              </div>
            )}
            {conversationTabFilter === 'friends' ? (
              <div>
                {/* Vertical Friends Header Toolbar with Add & 3-Dot Sort/Tools Menu */}
                <div className={`sticky top-0 z-10 px-3.5 py-2.5 border-b flex items-center justify-between ${
                  isLight ? 'bg-white/95 border-slate-200 backdrop-blur-md' : 'bg-[#0f1114]/95 border-white/[0.07] backdrop-blur-md'
                }`}>
                  <div className="flex items-center gap-1.5">
                    <span className={`text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                      Friends ({filteredSortedFriends.length})
                    </span>
                    {friendsSortMode !== 'online' && (
                      <span className="text-[9.5px] font-mono font-bold px-1.5 py-0.2 rounded-full bg-amber-500/15 text-amber-500">
                        A-Z
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowAddFriendModal(true)
                        setFriendModalTab('search')
                      }}
                      className={`text-[10.5px] font-bold px-2.5 py-1 rounded-full border transition-all active:scale-95 cursor-pointer flex items-center gap-1 ${
                        isLight
                          ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                          : 'bg-amber-500/10 hover:bg-amber-500/20 text-[#facc15] border-amber-500/30'
                      }`}
                    >
                      <Plus className="w-3 h-3" />
                      <span>Add</span>
                    </button>

                    <div className="relative" ref={friendsMenuRef}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          triggerHaptic('light')
                          setShowFriendsMenu((prev) => !prev)
                        }}
                        className={`ui-icon-btn h-7 w-7 ${
                          showFriendsMenu
                            ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                            : ''
                        }`}
                        title="Friends Options & Settings"
                        aria-label="Friends options and settings"
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>

                      {friendsMenuPresence.mounted && (
                        <div
                          onClick={(e) => e.stopPropagation()}
                          className={`absolute right-0 top-full mt-1.5 w-60 rounded-2xl border shadow-2xl p-1.5 z-40 origin-top-right ${popoverMotionClass(friendsMenuPresence.isClosing)} ${
                            isLight
                              ? 'bg-white/95 backdrop-blur-md border-slate-200 text-slate-900 shadow-slate-300/60'
                              : 'bg-[#151518]/95 backdrop-blur-md border-[#2b2b32] text-white shadow-black/90'
                          }`}
                        >
                          <div className="px-2.5 py-1.5 border-b border-amber-500/15 mb-1 flex items-center justify-between">
                            <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                              <Users className="w-3 h-3" />
                              Friends &amp; Chat Tools
                            </span>
                            <span className="text-[9.5px] font-mono opacity-50">{friends.length} friends</span>
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowFriendsMenu(false)
                              setShowAddFriendModal(true)
                              setFriendModalTab('search')
                            }}
                            className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                            }`}
                          >
                            <UserPlus className="w-3.5 h-3.5 text-amber-500" />
                            <span>Add New Friend</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowFriendsMenu(false)
                              setShowAddFriendModal(true)
                              setFriendModalTab('requests')
                            }}
                            className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <Users className="w-3.5 h-3.5 text-amber-500" />
                              <span>Friend Requests</span>
                            </div>
                            {pendingRequestsCount > 0 && (
                              <span className="px-1.5 py-0.2 rounded-full bg-amber-500 text-black text-[9px] font-mono font-black">
                                {pendingRequestsCount} new
                              </span>
                            )}
                          </button>

                          <div className="pt-1 mt-1 border-t border-amber-500/10 space-y-0.5">
                            <span className="px-2.5 py-1 text-[9px] font-black uppercase tracking-wider opacity-50 block">
                              Sort Friends By
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setFriendsSortMode('online')
                                setShowFriendsMenu(false)
                              }}
                              className={`w-full px-2.5 py-1 text-left rounded-lg text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                friendsSortMode === 'online'
                                  ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                                  : isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/5 text-zinc-400'
                              }`}
                            >
                              <span className="flex items-center gap-1.5">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                                Active / Online First
                              </span>
                              {friendsSortMode === 'online' && <Check className="w-3 h-3 text-amber-500" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setFriendsSortMode('alphabetical')
                                setShowFriendsMenu(false)
                              }}
                              className={`w-full px-2.5 py-1 text-left rounded-lg text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                                friendsSortMode === 'alphabetical'
                                  ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                                  : isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/5 text-zinc-400'
                              }`}
                            >
                              <span>Alphabetical (A - Z)</span>
                              {friendsSortMode === 'alphabetical' && <Check className="w-3 h-3 text-amber-500" />}
                            </button>
                          </div>

                          <div className="pt-1 mt-1 border-t border-amber-500/10 space-y-0.5">
                            {featureFlags?.our_memories !== false && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setShowFriendsMenu(false)
                                  setShowMemoriesModal(true)
                                }}
                                className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                                  isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                                }`}
                              >
                                <div className="flex items-center gap-2.5">
                                  <Bookmark className="w-3.5 h-3.5 text-rose-500" />
                                  <span>Our Memories</span>
                                </div>
                                {Number(memoriesStats?.total_count || 0) > 0 && (
                                  <span className="text-[9px] font-mono font-bold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400">
                                    {memoriesStats.total_count}
                                  </span>
                                )}
                              </button>
                            )}
                            {featureFlags?.ghost_mode !== false && (() => {
                              const ghostActive = Boolean(
                                ghostSettings?.hide_online_status
                                || ghostSettings?.hide_last_seen
                                || ghostSettings?.hide_read_receipts
                                || ghostSettings?.hide_typing_indicator
                              )
                              return (
                                <button
                                  type="button"
                                  onClick={() => {
                                    triggerHaptic('light')
                                    setShowFriendsMenu(false)
                                    setShowGhostModal(true)
                                  }}
                                  className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                                    isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5">
                                    <Ghost className="w-3.5 h-3.5 text-indigo-400" />
                                    <span>Ghost Mode</span>
                                  </div>
                                  <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded ${
                                    ghostActive
                                      ? 'bg-indigo-500/20 text-indigo-400'
                                      : 'bg-zinc-500/15 text-zinc-400'
                                  }`}>
                                    {ghostActive ? 'Active' : 'Off'}
                                  </span>
                                </button>
                              )
                            })()}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setShowFriendsMenu(false)
                                setShowProfileDrawer(true)
                              }}
                              className={`w-full px-2.5 py-1.5 text-left rounded-xl text-xs font-bold flex items-center gap-2.5 transition-colors cursor-pointer ${
                                isLight ? 'hover:bg-amber-50 text-slate-800' : 'hover:bg-yellow-500/10 text-zinc-200'
                              }`}
                            >
                              <Settings className="w-3.5 h-3.5 text-amber-500" />
                              <span>All Chat &amp; App Settings</span>
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Vertical Friend List (Tap to chat, Tap & Hold or 3-Dot for Quick Actions) */}
                {filteredSortedFriends.length === 0 ? (
                  <div className="p-8 text-center space-y-3">
                    <div className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
                      isLight ? 'bg-slate-100 text-slate-400' : 'bg-[#18181b] text-zinc-400'
                    }`}>
                      <Users className="w-6 h-6" />
                    </div>
                    <div className="space-y-1">
                      <h4 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        {conversationFilter.trim() ? `No friends matching "${conversationFilter.trim()}"` : 'No friends yet'}
                      </h4>
                      <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                        {conversationFilter.trim()
                          ? 'Search across all JDLX Chat users to send a friend request.'
                          : 'Add friends by username, phone, or contacts to chat and view statuses.'}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        if (conversationFilter.trim()) setGlobalSearchQuery(conversationFilter.trim())
                        setShowAddFriendModal(true)
                        setFriendModalTab('search')
                      }}
                      className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                        isLight
                          ? 'bg-amber-500 text-white hover:bg-amber-600'
                          : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                      }`}
                    >
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>{conversationFilter.trim() ? `Find "${conversationFilter.trim()}"` : 'Find Friends'}</span>
                    </button>
                  </div>
                ) : (
                  <div>
                    {filteredSortedFriends.map((fr) => {
                      const friendDisappearing = getDisappearingMode(fr)
                      const isOnline = !ghostSettings?.hide_online_status && Boolean(
                        fr.is_online ||
                        (activeConversation && (sameId(fr.friend_id, activeConversation.other_user?.id) || sameId(fr.friend_id, activeConversation.contact_id)) && isContactOnline)
                      )
                      const friendMood = friendMoodByUserId.get(String(fr.friend_id))
                      const matchedConv = getConversationForFriend(fr)
                      const isSelected = Boolean(matchedConv && sameId(activeRoomId, matchedConv.id))

                      return (
                        <div
                          key={fr.friend_id}
                          onTouchStart={(e) => handleFriendTouchStart(fr, e)}
                          onTouchEnd={(e) => handleFriendTouchEnd(e, fr)}
                          onTouchMove={handleFriendTouchMove}
                          onContextMenu={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            triggerHaptic('medium')
                            setFriendQuickActionsTarget(fr)
                          }}
                          onClick={(e) => {
                            if (isLongPressTriggeredRef.current) {
                              e.preventDefault()
                              e.stopPropagation()
                              return
                            }
                            handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
                          }}
                          role="button"
                          tabIndex={0}
                          onKeyDown={(e) => {
                            if (e.target !== e.currentTarget) return
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault()
                              handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
                            }
                          }}
                          className={`group relative flex cursor-pointer select-none items-center gap-3 border-l-2 px-3.5 py-3 transition-colors sm:p-3.5 after:content-[''] after:absolute after:bottom-0 after:left-[72px] after:right-3.5 after:h-px ${
                            isLight ? 'after:bg-slate-100' : 'after:bg-white/[0.04]'
                          } ${
                            isSelected
                              ? isLight ? 'border-amber-500 bg-amber-50/60' : 'border-amber-400/80 bg-white/[0.045]'
                              : isLight ? 'border-transparent bg-white hover:bg-[#f7f8fa]' : 'border-transparent bg-transparent hover:bg-white/[0.025]'
                          }`}
                        >
                          <div className="relative shrink-0">
                            <div className={`flex h-12 w-12 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold ${
                              isOnline
                                ? isLight ? 'border-emerald-400/70 bg-amber-50 text-amber-800' : 'border-emerald-500/40 bg-[#1a1d22] text-[#facc15]'
                                : isLight ? 'border-slate-200 bg-[#f2f4f7] text-slate-600' : 'border-white/[0.08] bg-[#1a1d22] text-zinc-300'
                            }`}>
                              <AvatarImage
                                src={fr.profile_image}
                                className="h-full w-full object-cover pointer-events-none"
                                fallback={(fr.name?.[0] || fr.username?.[0] || 'U').toUpperCase()}
                              />
                            </div>
                            {isOnline && (
                              <span className="absolute bottom-0 right-0 flex h-3 w-3 items-center justify-center pointer-events-none" title="Online">
                                <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 border-2 border-white dark:border-[#0f1114]" />
                              </span>
                            )}
                          </div>

                          <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                              <h4 className={`flex min-w-0 items-center gap-1.5 truncate text-[14.5px] sm:text-[13.5px] font-semibold ${
                                isLight ? 'text-slate-900' : 'text-zinc-100'
                              }`}>
                                <span className="truncate">
                                  {getContactDisplayName(fr) || fr.name || (fr.username ? `@${fr.username}` : 'Friend')}
                                </span>
                                {getContactCustomNickname(fr) && (
                                  <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0 opacity-70" />
                                )}
                                {friendMood && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.2 rounded-full text-[10px] font-bold bg-amber-500/15 text-amber-500 shrink-0"
                                    title={friendMood.note || friendMood.label}
                                  >
                                    <MoodEmoji mood={friendMood} />
                                    <span className="hidden sm:inline">{friendMood.label}</span>
                                  </span>
                                )}
                              </h4>

                              {friendDisappearing !== 'off' && (
                                <span
                                  className="inline-flex items-center gap-0.5 text-[10px] font-mono font-bold text-amber-500 shrink-0"
                                  title={`Auto-delete: ${friendDisappearing}`}
                                >
                                  <Timer className="w-3 h-3" />
                                  <span>{friendDisappearing}</span>
                                </span>
                              )}
                            </div>
                            <p className={`text-[12px] sm:text-[11px] truncate flex items-center gap-1.5 ${
                              isOnline ? 'text-emerald-500 font-semibold' : isLight ? 'text-slate-500' : 'text-zinc-400'
                            }`}>
                              <span>{isOnline ? 'Online' : (fr.username ? `@${fr.username}` : 'Offline')}</span>
                              {isOnline && fr.username && (
                                <span className={`font-mono opacity-75 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                  • @{fr.username}
                                </span>
                              )}
                            </p>
                          </div>

                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation()
                                triggerHaptic('light')
                                setFriendQuickActionsTarget(fr)
                              }}
                              title={`Friend options for ${fr.name || fr.username}`}
                              aria-label={`Friend options for ${fr.name || fr.username}`}
                              className={`ui-icon-btn h-8 w-8 ${
                                isLight ? 'text-slate-500 hover:text-slate-800' : 'text-zinc-400 hover:text-white'
                              }`}
                            >
                              <MoreVertical className="w-4 h-4" />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            ) : ((!conversationsLoaded || conversationsLoading) && conversations.length === 0 && !teamUpdatesSummary) ? (
              <div className="p-3 space-y-2" aria-label="Loading chats">
                {[0, 1, 2, 3].map((i) => (
                  <div
                    key={i}
                    className={`p-3 sm:p-3.5 rounded-2xl border flex items-center gap-3 chat-shimmer-sweep ${
                      isLight ? 'bg-slate-50/80 border-slate-200' : 'bg-[#18181b]/80 border-white/[0.07]'
                    }`}
                  >
                    <div className={`w-12 h-12 rounded-2xl shrink-0 ${isLight ? 'bg-slate-200' : 'bg-zinc-800'}`} />
                    <div className="flex-1 space-y-2 min-w-0">
                      <div className="flex items-center justify-between gap-2">
                        <div className={`h-3 rounded-full ${isLight ? 'bg-slate-200' : 'bg-zinc-700/80'} ${i % 2 === 0 ? 'w-28' : 'w-36'}`} />
                        <div className={`h-2.5 rounded-full w-10 ${isLight ? 'bg-slate-100' : 'bg-zinc-800'}`} />
                      </div>
                      <div className={`h-2.5 rounded-full ${isLight ? 'bg-slate-100' : 'bg-zinc-800/80'} ${i === 1 ? 'w-4/5' : 'w-3/5'}`} />
                    </div>
                  </div>
                ))}
              </div>
            ) : showFirstFriendAction && !filteredConversations.length ? null : filteredConversations.length === 0 ? (
              <div className="p-8 text-center space-y-3">
                <div className={`w-12 h-12 mx-auto rounded-2xl flex items-center justify-center ${
                  conversationsError && conversations.length === 0
                    ? 'bg-rose-500/10 text-rose-400'
                    : isLight ? 'bg-slate-100 text-slate-400' : 'bg-[#18181b] text-zinc-400'
                }`}>
                  {conversationsError ? (
                    <AlertCircle className="w-6 h-6" />
                  ) : conversationTabFilter === 'hidden' ? (
                    <EyeOff className="w-6 h-6 text-zinc-400" />
                  ) : conversationTabFilter === 'pinned' ? (
                    <Pin className="w-6 h-6 text-amber-500" />
                  ) : (
                    <MessageCircle className="w-6 h-6" />
                  )}
                </div>
                <div className="space-y-1">
                  <h4 className={`text-sm font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    {conversationsError && conversations.length === 0
                      ? 'Could not load chats'
                      : conversationTabFilter === 'hidden'
                        ? conversationFilter.trim()
                          ? `No hidden chats matching "${conversationFilter.trim()}"`
                          : 'No hidden chats'
                        : conversationFilter.trim() && (conversations.length > 0 || Boolean(teamUpdatesSummary))
                          ? `No chats matching "${conversationFilter.trim()}"`
                          : conversationTabFilter === 'unread'
                            ? 'No unread messages'
                            : conversationTabFilter === 'pinned'
                              ? 'No pinned chats'
                              : conversationTabFilter === 'all' && hiddenConversations.length > 0 && conversations.length === hiddenConversations.length
                                ? 'All chats are hidden'
                                : 'No chats yet'}
                  </h4>
                  <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                    {conversationsError && conversations.length === 0
                      ? conversationsError
                      : conversationTabFilter === 'hidden'
                        ? conversationFilter.trim()
                          ? 'Try a different keyword, or clear the search below.'
                          : 'Messages and friendships stay safe here — nothing is deleted. Use Restore below to bring a chat back.'
                        : conversationFilter.trim() && (conversations.length > 0 || Boolean(teamUpdatesSummary))
                          ? 'You can search across all JDLX Chat users to start a new chat.'
                          : conversationTabFilter === 'unread'
                            ? 'You are all caught up on all your conversations!'
                            : conversationTabFilter === 'pinned'
                              ? 'Swipe left on any conversation or tap the pin icon to keep it at the top.'
                              : conversationTabFilter === 'all' && hiddenConversations.length > 0 && conversations.length === hiddenConversations.length
                                ? 'Your hidden chats are safe. Nothing was deleted. Tap below to view and restore them.'
                                : 'Add a friend by @username or email, then start chatting!'}
                  </p>
                </div>
                {conversationsError && conversations.length === 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      fetchConversations()
                    }}
                    disabled={conversationsLoading}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 disabled:opacity-60 ${
                      isLight
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${conversationsLoading ? 'animate-spin' : ''}`} />
                    <span>{conversationsLoading ? 'Retrying…' : 'Retry'}</span>
                  </button>
                ) : conversationTabFilter === 'hidden' ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      if (conversationFilter.trim()) setConversationFilter('')
                      else setConversationTabFilter('all')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    {conversationFilter.trim() ? (
                      <>
                        <X className="w-3 h-3" />
                        <span>Clear hidden search</span>
                      </>
                    ) : (
                      <>
                        <EyeOff className="w-3 h-3" />
                        <span>Back to all chats</span>
                      </>
                    )}
                  </button>
                ) : conversationTabFilter === 'all' && !conversationFilter.trim() && hiddenConversations.length > 0 && conversations.length === hiddenConversations.length ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setConversationTabFilter('hidden')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>View hidden chats</span>
                  </button>
                ) : conversationTabFilter === 'all' && conversationFilter.trim() && hiddenSearchMatchesCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setConversationTabFilter('hidden')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight
                        ? 'bg-amber-500 text-white hover:bg-amber-600'
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <EyeOff className="w-3 h-3" />
                    <span>View {hiddenSearchMatchesCount} hidden match{hiddenSearchMatchesCount === 1 ? '' : 'es'}</span>
                  </button>
                ) : conversationTabFilter !== 'all' && !conversationFilter.trim() ? (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setConversationTabFilter('all')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <span>View all chats</span>
                  </button>
                ) : conversationFilter.trim() && (conversations.length > 0 || Boolean(teamUpdatesSummary)) ? (
                  <button type="button"
                    onClick={() => {
                      setGlobalSearchQuery(conversationFilter.trim())
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search all users for &ldquo;{conversationFilter.trim()}&rdquo;</span>
                  </button>
                ) : (
                  <button type="button"
                    onClick={() => {
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`mt-2 px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                      isLight 
                        ? 'bg-amber-500 text-white hover:bg-amber-600' 
                        : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                    }`}
                  >
                    <UserPlus className="w-3.5 h-3.5" />
                    <span>Find Friends</span>
                  </button>
                )}
              </div>
            ) : (
              <>
                {conversationTabFilter === 'hidden' && (
                  <div className={`sticky top-0 z-10 flex items-center justify-between gap-2 border-b px-3.5 py-2.5 ${isLight ? 'bg-slate-50/90 border-slate-200/60 backdrop-blur' : 'bg-[#0f1114]/90 border-white/[0.07] backdrop-blur'}`}>
                    <div className="flex items-center gap-2 min-w-0">
                      <div className="w-7 h-7 rounded-lg bg-zinc-500/15 text-zinc-400 flex items-center justify-center shrink-0">
                        <EyeOff className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="text-[11px] font-black uppercase tracking-wider text-zinc-600 dark:text-zinc-300">
                          Hidden chats ({hiddenConversations.length})
                        </div>
                        <div className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          Tap Restore on any chat to bring it back. Nothing is deleted.
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={unhideAllHiddenConversations}
                      className={`rounded-xl px-3 py-1.5 text-xs font-black transition-colors active:scale-95 cursor-pointer ${
                        isLight
                          ? 'bg-amber-500 text-[#09090b] hover:bg-amber-600'
                          : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                      }`}
                    >
                      Unhide all
                    </button>
                  </div>
                )}
                {filteredConversations.map((conv) => {
                  if (conv.room_type === 'team_updates') {
                    const isTeamSelected = Boolean(teamUpdatesOpen && !activeRoomId)
                    return (
                      <button
                        key={conv.id}
                        type="button"
                        onClick={() => handleSelectConversation(conv)}
                        onContextMenu={(e) => e.preventDefault()}
                        aria-label={`Open chat with ${conv.contact_name}`}
                        className={`jdlx-chat-row-enter group relative flex w-full cursor-pointer select-none touch-manipulation items-center gap-3 rounded-2xl px-2.5 py-2.5 text-left transition-[background-color,box-shadow,transform] duration-150 ease-out active:scale-[0.985] sm:px-3 sm:py-3 ${
                          isTeamSelected
                            ? isLight
                              ? 'bg-amber-50/95 ring-1 ring-inset ring-amber-200/90 shadow-[0_2px_10px_-6px_rgba(217,119,6,0.22)]'
                              : 'bg-amber-400/[0.08] ring-1 ring-inset ring-amber-400/25'
                            : isLight
                              ? 'bg-transparent hover:bg-slate-900/[0.035]'
                              : 'bg-transparent hover:bg-white/[0.04]'
                        }`}
                      >
                        <TeamAvatar logo={conv.contact_avatar || officialChatLogo} isLight={isLight} size="lg" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2 mb-0.5">
                            <span className={`flex min-w-0 items-center gap-1.5 truncate text-[15px] font-semibold tracking-[-0.01em] ${
                              isLight ? 'text-slate-900' : 'text-zinc-100'
                            }`}>
                              <span className="truncate">{conv.contact_name}</span>
                              <ShieldCheck className="h-4 w-4 shrink-0 text-amber-500" aria-label="Official account" />
                            </span>
                            <div className="flex shrink-0 items-center gap-1.5">
                              {conv.last_message_at && (
                                <span className={`shrink-0 text-[11px] font-medium tabular-nums ${
                                  conv.unread_count > 0
                                    ? isLight ? 'font-semibold text-amber-700' : 'font-semibold text-amber-400'
                                    : isLight ? 'text-slate-400' : 'text-zinc-500'
                                }`}>
                                  {formatTime(conv.last_message_at)}
                                </span>
                              )}
                              {conv.unread_count > 0 && (
                                <span className="flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums bg-amber-400 text-[#171204]">
                                  {conv.unread_count > 99 ? '99+' : conv.unread_count}
                                </span>
                              )}
                            </div>
                          </div>
                          <div className="flex items-center justify-between gap-1.5">
                            <p className={`min-w-0 flex-1 truncate text-[13.5px] ${
                              conv.unread_count > 0
                                ? isLight ? 'text-slate-900 font-semibold' : 'text-white font-semibold'
                                : isLight ? 'text-slate-500 font-normal' : 'text-zinc-400 font-normal'
                            }`}>
                              {conv.last_message}
                            </p>
                          </div>
                        </div>
                      </button>
                    )
                  }
                  const isSelected = sameId(activeRoomId, conv.id)
                  const isRoomOpenOnScreen = isSelected && (isWideViewport || mobileView === 'chat')
                  const isConvGroup = isGroupConversation(conv)
                  const peerMood = !isConvGroup && !conv.blocked_by_me && !conv.blocked_me
                    && friendMoodByUserId.get(String(conv.other_user?.id ?? conv.contact_id))
                  const isOnline = !isConvGroup && !ghostSettings?.hide_online_status && Boolean(
                    (sameId(activeRoomId, conv.id) && isContactOnline) || 
                    conv.contact_online ||
                    conv.other_user?.is_online ||
                    (friends && friends.some((f) => (sameId(f.friend_id, conv.other_user?.id) || sameId(f.friend_id, conv.contact_id)) && f.is_online))
                  )
                  const roomDraft = drafts[conv.id]?.trim()
                  const hasDraft = Boolean(roomDraft && !isRoomOpenOnScreen)
                  const isSentByMe = Boolean(conv.last_message && isOwnChatMessage({
                    user_id: conv.last_message_user_id,
                    sender_type: conv.last_message_sender_type,
                  }, chatUser?.id))
                  const groupSenderPrefix = (
                    isConvGroup &&
                    !isSentByMe &&
                    conv.last_message &&
                    conv.last_message_user_id != null &&
                    conv.last_message_type !== 'deleted' &&
                    conv.last_message_type !== 'call'
                  )
                    ? formatGroupSenderPrefix(conv.last_message_sender_name)
                    : ''
                  const isPinned = pinnedRoomIds.some((id) => sameId(id, conv.id))
                  const isPersistedLocked = lockedRoomIds.has(String(conv.id))
                  const isRowLocked = isPersistedLocked && !isChatUnlockedInSession(conv.id)
                  const isPeerTypingThisRoom = !isRowLocked && !ghostSettings?.hide_typing_indicator && Boolean(sameId(activeRoomId, conv.id) && peerTyping)
                  const localPendingEntries = isRowLocked ? [] : [
                    ...Object.values(pendingSendByRoom?.[String(conv.id)] || {}),
                    ...pendingMediaForRoom(chatUser?.id, conv.id),
                    ...(isSelected ? storedMessages.filter((m) => m._pending || m._uploading || m._failed) : []),
                  ]
                  const localStatus = pickLocalSendStatus(localPendingEntries)
                  const rowReaction = isRowLocked ? null : (lastReactionByRoom?.[String(conv.id)] || null)
                  const rowPreview = resolveChatRowPreview({
                    conv,
                    isRowLocked,
                    isPeerTypingThisRoom,
                    hasDraft: hasDraft && !isRowLocked,
                    roomDraft,
                    localStatus,
                    lastReaction: rowReaction,
                    placeholders: ATTACHMENT_PLACEHOLDER_CAPTIONS,
                  })
                  const friendTarget = getFriendForConversation(conv)

                  return (
                      <SwipeableConversationRow
                      key={conv.id}
                      conv={conv}
                      isPinned={isPinned}
                      isOpen={sameId(openSwipeId, conv.id)}
                      onOpen={(id) => setOpenSwipeId(id)}
                      onClose={() => setOpenSwipeId(null)}
                      onTogglePin={togglePinConversation}
                      onToggleLock={handleToggleChatLock}
                      isLocked={isRowLocked}
                      isPersistedLocked={isPersistedLocked}
                      onClear={handleSwipeClear}
                      onHide={toggleHideConversationFromList}
                      isHidden={conversationTabFilter === 'hidden'}
                      onSelect={handleSelectConversation}
                      onLongPress={friendTarget ? () => setFriendQuickActionsTarget(friendTarget) : null}
                      onContextMenu={friendTarget ? (e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        triggerHaptic('medium')
                        setFriendQuickActionsTarget(friendTarget)
                      } : undefined}
                      isLight={isLight}
                    >
                      <div
                        className={`group relative flex cursor-pointer select-none touch-manipulation items-center gap-3 rounded-2xl px-2.5 py-2.5 transition-[background-color,box-shadow,transform] duration-150 ease-out active:scale-[0.985] sm:px-3 sm:py-3 ${
                          isSelected
                            ? isLight
                              ? 'bg-amber-50/95 ring-1 ring-inset ring-amber-200/90 shadow-[0_2px_10px_-6px_rgba(217,119,6,0.22)]'
                              : 'bg-amber-400/[0.08] ring-1 ring-inset ring-amber-400/25'
                            : isLight
                              ? 'bg-transparent hover:bg-slate-900/[0.035]'
                              : 'bg-transparent hover:bg-white/[0.04]'
                        }`}
                      >
                        {/* Contact Avatar with Live Online Presence Beacon */}
                        <div className="relative shrink-0">
                          <div className={`flex h-[50px] w-[50px] items-center justify-center overflow-hidden rounded-full ring-1 text-sm font-bold transition-transform duration-200 group-hover:scale-[1.03] ${
                            isSelected
                              ? isLight
                                ? 'ring-amber-300/90 bg-amber-100 text-amber-800'
                                : 'ring-amber-400/35 bg-amber-500/15 text-amber-200'
                              : isLight
                                ? 'ring-slate-900/[0.07] bg-[#eef2f6] text-slate-600'
                                : 'ring-white/[0.08] bg-[#191d24] text-zinc-200'
                          }`}>
                            <AvatarImage
                              src={conv.contact_avatar}
                              className="h-full w-full object-cover"
                              fallback={conv.is_group ? <Users className="w-5 h-5" /> : (getContactDisplayName(conv)?.[0]?.toUpperCase() || 'U')}
                            />
                          </div>
                          {isOnline && (
                            <span className="absolute bottom-0 right-0 flex h-3 w-3 items-center justify-center pointer-events-none" title="Online">
                              <span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500 ring-2 ring-white dark:ring-[#0d0f12]" />
                            </span>
                          )}
                        </div>

                        {/* Chat Details */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between mb-0.5">
                            <h4 className={`flex min-w-0 items-center gap-1.5 truncate text-[15px] font-semibold tracking-[-0.01em] transition-colors ${
                              isLight ? 'text-slate-900' : 'text-zinc-100'
                            }`}>
                              <span className="truncate">{directChatTitle(getContactDisplayName(conv), conv, chatUser?.name)}</span>
                              {peerMood && (
                                <span role="img" className="shrink-0 leading-none" aria-label={peerMood.label} title={peerMood.label}>
                                  <MoodEmoji mood={peerMood} />
                                  {peerMood.music_track_id && featureFlags.music_mood && <small aria-label="Mood song">♫</small>}
                                </span>
                              )}
                              {getContactCustomNickname(conv) && (
                                <Tag className="w-2.5 h-2.5 text-amber-500 shrink-0 opacity-60" title={`Custom device name (Original: ${conv.contact_name})`} />
                              )}
                              {!conv.contact_public_key && !conv._fromCache && !isLegacyV1Room(conv) && (
                                <span title="Peer encryption key missing — sending blocked" className="inline-flex items-center text-amber-500 shrink-0">
                                  <AlertTriangle className="w-3 h-3" />
                                </span>
                              )}
                            </h4>

                            <div className="flex items-center gap-1.5 shrink-0 ml-2">
                              {/* Muted Icon */}
                              {isRoomMuted(conv.id) && (
                                <VolumeX className="w-3.5 h-3.5 text-zinc-400 dark:text-zinc-500 shrink-0" title={`Notifications muted (${getMuteRemainingLabel(conv.id)})`} />
                              )}
                              {/* Pinned Icon */}
                              {isPinned && (
                                <Pin className="w-3 h-3 text-[#facc15] fill-[#facc15] shrink-0" title="Pinned chat" />
                              )}
                              <span className={`text-[11px] font-medium tabular-nums ${
                                conv.unread_count > 0
                                  ? isLight ? 'font-semibold text-amber-700' : 'font-semibold text-amber-400'
                                  : isLight ? 'text-slate-400' : 'text-zinc-500'
                              }`}>
                                {conv.last_message ? formatTime(conv.last_message_at) : ''}
                              </span>
                              {/* Unread badge pill */}
                              {conv.unread_count > 0 && (
                                <span className="flex h-5 min-w-[20px] items-center justify-center rounded-full px-1.5 text-[10.5px] font-bold tabular-nums bg-amber-400 text-[#171204]">
                                  {conv.unread_count > 99 ? '99+' : conv.unread_count}
                                </span>
                              )}
                            </div>
                          </div>

                          {/* Message preview snippet: Typing > Draft > Failed > Sending/Uploading > Reaction > Last Message */}
                          <div className="flex items-center justify-between gap-1.5">
                            {rowPreview.kind === 'typing' ? (
                              <div className={`flex items-center gap-1.5 h-4 text-[13.5px] font-semibold min-w-0 ${
                                isLight ? 'text-amber-600' : 'text-[#facc15]'
                              }`}>
                                <span className="flex items-center gap-0.5 shrink-0 pt-0.5">
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-2 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                  <span className={`w-1.5 h-1.5 rounded-full animate-typing-dot-3 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                                </span>
                                <span className="truncate tracking-tight text-xs sm:text-[11px]">
                                  {isConvGroup && peerTypingUser?.name
                                    ? `${formatGroupSenderPrefix(peerTypingUser.name)} typing…`
                                    : 'typing…'}
                                </span>
                              </div>
                            ) : rowPreview.kind === 'draft' ? (
                              <p className="text-[13.5px] truncate font-medium flex items-center gap-1 min-w-0">
                                <span className="text-rose-500 font-bold shrink-0 text-xs">Draft:</span>
                                <span className={`truncate text-[13.5px] ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                                  {rowPreview.label}
                                </span>
                              </p>
                            ) : rowPreview.kind === 'failed' ? (
                              <span className="inline-flex items-center gap-1.5 text-[13px] font-semibold text-rose-500 truncate min-w-0">
                                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">{rowPreview.label}</span>
                              </span>
                            ) : rowPreview.kind === 'sending' ? (
                              <span className={`inline-flex items-center gap-1.5 text-[13px] font-medium truncate min-w-0 ${
                                isLight ? 'text-amber-700' : 'text-amber-300/90'
                              }`}>
                                {rowPreview.isUploading ? (
                                  <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
                                ) : (
                                  <Clock className="w-3.5 h-3.5 shrink-0" />
                                )}
                                <span className="truncate">{rowPreview.label}</span>
                              </span>
                            ) : rowPreview.kind === 'reaction' ? (
                              <p className={`text-[13px] truncate font-medium min-w-0 ${
                                isLight ? 'text-slate-600' : 'text-zinc-300'
                              }`}>
                                {rowPreview.label}
                              </p>
                            ) : (
                              <div className="flex items-center gap-1.5 min-w-0 flex-1">
                                {/* Sent by me delivery / read receipts */}
                                {isSentByMe && !isRowLocked && rowPreview.kind !== 'locked' && (() => {
                                  const convIsRead = !ghostSettings?.hide_read_receipts && Boolean(conv.last_message_is_read)
                                  const convIsDelivered = !ghostSettings?.hide_online_status && Boolean(conv.peer_online || conv.contact_online || conv.last_msg_is_delivered)
                                  return (
                                    <span className="shrink-0 inline-flex items-center" title={convIsRead ? 'Seen' : (convIsDelivered || conv.last_msg_is_delivered ? 'Delivered' : 'Sent')}>
                                      {convIsRead ? (
                                        <CheckCheck className="w-3.5 h-3.5 text-sky-500 stroke-[2.3]" />
                                      ) : (convIsDelivered || conv.last_msg_is_delivered) ? (
                                        <CheckCheck className={`w-3.5 h-3.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                                      ) : (
                                        <Check className={`w-3.5 h-3.5 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                                      )}
                                    </span>
                                  )
                                })()}

                                {groupSenderPrefix && !isRowLocked && rowPreview.kind !== 'locked' && (
                                  <span className={`shrink-0 text-[13.5px] font-semibold ${
                                    conv.unread_count > 0
                                      ? (isLight ? 'text-slate-900' : 'text-white')
                                      : (isLight ? 'text-slate-600' : 'text-zinc-300')
                                  }`}>
                                    {groupSenderPrefix}:
                                  </span>
                                )}

                                {/* Rich media snippet indicator (preserves real captions!) */}
                                {rowPreview.kind === 'locked' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate">
                                    <Lock className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      Locked chat
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'audio' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate min-w-0">
                                    <Mic className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={`truncate ${conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}`}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'image' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate min-w-0">
                                    <Camera className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={`truncate ${conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}`}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'document' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate min-w-0">
                                    <FileText className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-blue-600' : 'text-blue-400'}`} />
                                    <span className={`truncate ${conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}`}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'video' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate min-w-0">
                                    <Video className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={`truncate ${conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}`}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'live_location' || rowPreview.kind === 'location' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate min-w-0">
                                    <MapPin className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-red-500' : 'text-red-400'}`} />
                                    <span className={`truncate ${conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}`}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'deleted' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] italic opacity-70 truncate">
                                    <Ban className="w-3 h-3 shrink-0" />
                                    <span>{rowPreview.label}</span>
                                  </span>
                                ) : rowPreview.kind === 'attachment' ? (
                                  <span className="inline-flex items-center gap-1 text-[13.5px] truncate">
                                    <Paperclip className={`w-3.5 h-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                                    <span className={conv.unread_count > 0 ? (isLight ? 'text-slate-900 font-bold' : 'text-white font-bold') : (isLight ? 'text-slate-600' : 'text-zinc-300')}>
                                      {rowPreview.label}
                                    </span>
                                  </span>
                                ) : rowPreview.kind === 'text' ? (
                                  <p className={`text-[13.5px] truncate font-medium ${
                                    conv.unread_count > 0
                                      ? (isLight ? 'text-slate-900 font-semibold' : 'text-white font-semibold')
                                      : (isLight ? 'text-slate-500' : 'text-zinc-400')
                                  }`}>
                                    {rowPreview.label}
                                  </p>
                                ) : (
                                  <p className={`text-[13px] truncate ${isLight ? 'text-slate-400' : 'text-zinc-500/90'}`}>
                                    {rowPreview.label}
                                  </p>
                                )}
                              </div>
                            )}

                            <div className="flex items-center gap-1.5 shrink-0 ml-1">
                              {/* Desktop Hover pin toggle button */}
                              <button
                                type="button"
                                onClick={(e) => togglePinConversation(e, conv.id)}
                                title={isPinned ? 'Unpin chat' : 'Pin chat to top'}
                                className={`hidden md:inline-flex cursor-pointer rounded-lg p-1 opacity-0 transition-all hover:scale-110 focus-visible:opacity-100 group-hover:opacity-100 active:scale-95 ${
                                  isPinned ? 'text-[#facc15]' : isLight ? 'text-slate-400 hover:text-amber-600' : 'text-zinc-500 hover:text-white'
                                }`}
                              >
                                <Pin className={`w-3.5 h-3.5 ${isPinned ? 'fill-[#facc15]' : ''}`} />
                              </button>

                              {conversationTabFilter === 'hidden' && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    triggerHaptic('light')
                                    restoreHiddenRoom(conv.id)
                                  }}
                                  title="Restore to chat list"
                                  aria-label={`Restore ${getContactDisplayName(conv)} to chat list`}
                                  className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[10px] font-bold text-amber-600 dark:text-amber-400 hover:bg-amber-500/20"
                                >
                                  <Eye className="w-3 h-3" />
                                  <span className="hidden sm:inline">Restore</span>
                                </button>
                              )}

                              {/* Friend 3-Dot Quick Actions Trigger */}
                              {friendTarget && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation()
                                    triggerHaptic('light')
                                    setFriendQuickActionsTarget(friendTarget)
                                  }}
                                  title={`Options for ${getContactDisplayName(conv)}`}
                                  aria-label={`Options for ${getContactDisplayName(conv)}`}
                                  className={`hidden md:inline-flex ui-icon-btn h-7 w-7 md:opacity-0 md:group-hover:opacity-100 focus-visible:opacity-100 transition-opacity ${
                                    isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                                  }`}
                                >
                                  <MoreVertical className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    </SwipeableConversationRow>
                  )
                })}
              {conversationFilter.trim() && (
                <div className="p-3 text-center border-t border-dashed mt-2">
                  <button
                    type="button"
                    onClick={() => {
                      setGlobalSearchQuery(conversationFilter.trim())
                      setShowAddFriendModal(true)
                      setFriendModalTab('search')
                    }}
                    className={`w-full py-2 px-3 rounded-xl text-xs font-bold transition-all border flex items-center justify-center gap-1.5 cursor-pointer ${
                      isLight
                        ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-900'
                        : 'bg-zinc-900/80 hover:bg-zinc-800 border-zinc-700/60 text-amber-400'
                    }`}
                  >
                    <Search className="w-3.5 h-3.5" />
                    <span>Search all users for &ldquo;{conversationFilter.trim()}&rdquo;</span>
                  </button>
                </div>
              )}
            </>
          )}
          </div>

          {/* Android ad spacer or the configured website sponsored link. */}
          <ChatAdSlot />
          {isCapacitorNative() && <AdDebugBadge />}

          {/* Floating Action Button (FAB) for Mobile Chat List (WhatsApp / Telegram style New Chat FAB) */}
          <div
            className="md:hidden fixed right-5 bottom-[max(1.5rem,env(safe-area-inset-bottom,1.5rem))] z-40"
            style={adsSnapshot?.spacerPx ? { bottom: `calc(max(1.5rem, env(safe-area-inset-bottom, 1.5rem)) + ${adsSnapshot.spacerPx}px)` } : undefined}
          >
            <button
              type="button"
              onClick={() => {
                triggerHaptic('medium')
                setFriendModalTab('search')
                setShowAddFriendModal(true)
              }}
              title="Start new chat or add friend"
              aria-label="Start new chat or add friend"
              className="tap-bounce relative flex h-14 w-14 animate-fab-spring cursor-pointer items-center justify-center rounded-2xl bg-amber-400 text-[#171204] shadow-[0_12px_28px_-8px_rgba(250,204,21,0.48)] transition-all duration-150 hover:bg-amber-300 hover:-translate-y-0.5 active:scale-95"
            >
              <MessageSquarePlus className="w-6 h-6 stroke-[2]" />
              {unconnectedContactSuggestions.length > 0 && (
                <span
                  aria-hidden="true"
                  className={`absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full border-2 bg-emerald-500 px-1 text-[10px] font-black leading-none text-white shadow-sm ${
                    isLight ? 'border-white' : 'border-[#0f1114]'
                  }`}
                >
                  {unconnectedContactSuggestions.length > 99 ? '99+' : unconnectedContactSuggestions.length}
                </span>
              )}
            </button>
          </div>
        </aside>

        {/* ══════════════════════════════════════════════════════════════ */}
        {/* RIGHT PANE: ACTIVE CHAT CONVERSATION VIEW                     */}
        {/* ══════════════════════════════════════════════════════════════ */}
        <main
          ref={mobileChatPaneRef}
          style={{
            touchAction: 'pan-y',
            overscrollBehaviorX: 'none',
            '--mobile-chat-x': edgeSwipeOffsetRef.current > 0
              ? `${edgeSwipeOffsetRef.current}px`
              : mobileChatPresence.isClosing
                ? '100%'
                : mobileChatSlideIn
                  ? '0%'
                  : '100%'
          }}
          onTouchStart={handleEdgeTouchStart}
          onTouchMove={handleEdgeTouchMove}
          onTouchEnd={handleEdgeTouchEnd}
          onTouchCancel={handleEdgeTouchCancel}
          className={`relative w-full max-w-full min-h-0 min-w-0 flex-1 flex-col overflow-hidden md:transition-colors jdlx-privacy-sensitive ${
            isLight ? 'bg-[#f6f7f9]' : 'bg-[#090a0c]'
          } ${
            mobileChatPresence.mounted
              ? `flex mobile-chat-pane max-md:shadow-[-12px_0_32px_rgba(0,0,0,0.45)] ${
                  isEdgeDragging ? 'mobile-chat-dragging' : ''
                } ${mobileChatPresence.isClosing ? 'max-md:pointer-events-none' : ''}`
              : 'hidden md:flex'
          }`}
        >
          {/* Floating Edge Swipe-to-Back Visual Pill (iOS / Android Native standard).
              Always mounted; position/opacity are driven imperatively via ref
              during the drag (updateEdgePill) so it never pops in/out. */}
          <div
            ref={edgePillRef}
            aria-hidden="true"
            style={{
              left: '0px',
              opacity: 0,
              visibility: 'hidden',
              transform: 'translate(-50%, -50%) scale(0.7)',
              willChange: 'transform, opacity',
            }}
            className="pointer-events-none absolute top-1/2 z-50 flex h-10 w-10 items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-lg shadow-amber-500/20"
          >
            <ArrowLeft className="w-5 h-5 stroke-2" />
          </div>

          {teamUpdatesOpen && !activeRoomId ? (
            (mobileChatPresence.mounted || isWideChatViewport()) && (
              <TeamUpdatesChat
                key={chatUser?.id}
                logo={teamUpdatesSummary?.contact_avatar || officialChatLogo}
                isLight={isLight}
                latestId={teamUpdatesSummary?.last_message_id}
                belowHeader={inChatRoom && chatPlayer}
                isVisible={!isVibeRoute && (mobileView === 'chat' || isWideChatViewport())}
                onBack={() => {
                  triggerHaptic('light')
                  setMobileView('list')
                  if (isWideChatViewport()) {
                    useChatStore.setState({ teamUpdatesOpen: false })
                  }
                }}
              />
            )
          ) : activeConversation ? (
            <>
              {/* Active Chat Header */}
              <div className={`ios-safe-header relative z-20 flex min-h-[58px] sm:min-h-[64px] shrink-0 items-center justify-between border-b px-2.5 sm:px-4 md:px-5 transition-colors select-none ${
                isLight ? 'border-[#e4e7ec] bg-white' : 'border-white/[0.07] bg-[#0f1114]'
              }`}>
                <div className="flex items-center gap-1.5 sm:gap-2.5 min-w-0 flex-1 overflow-hidden">
                  {/* Mobile Back button to Chat List */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setMobileView('list')
                    }}
                    aria-label="Back to chats"
                    className="ui-icon-btn h-9 w-9 md:hidden shrink-0"
                  >
                    <ArrowLeft className="h-[19px] w-[19px] stroke-[2]" />
                  </button>

                  {/* Active Contact Avatar & Name (Clickable Profile) */}
                  <div
                    onClick={() => setShowContactInfoModal(true)}
                    onKeyDown={(e) => {
                      if (e.target !== e.currentTarget) return
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault()
                        setShowContactInfoModal(true)
                      }
                    }}
                    role="button"
                    tabIndex={0}
                    aria-label="View contact profile and encryption details"
                    className="group flex min-w-0 flex-1 cursor-pointer select-none items-center gap-2.5 transition-all hover:opacity-90 active:scale-[0.99]"
                    title="Click to view contact profile & encryption details"
                  >
                    <div className="relative shrink-0">
                      <div className={`flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center overflow-hidden rounded-full border text-sm font-semibold transition-transform group-hover:scale-[1.03] ${
                        isLight 
                          ? 'border-slate-200 bg-amber-50 text-amber-800' 
                          : 'border-white/10 bg-[#1a1d22] text-amber-300'
                      }`}>
                        {activeConversation?.is_group && !activeConversation.contact_avatar ? (
                          <Users className="w-5 h-5" />
                        ) : (
                          <AvatarImage
                            src={activeConversation.contact_avatar}
                            className="h-full w-full object-cover"
                            fallback={
                              activeConversation?.is_group
                                ? <Users className="w-5 h-5" />
                                : (getContactDisplayName(activeConversation)?.[0]?.toUpperCase() || 'U')
                            }
                          />
                        )}
                      </div>
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                        <h3 className={`flex min-w-0 items-center gap-1.5 text-[14px] sm:text-[15px] font-semibold tracking-tight ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          <span className="min-w-0 truncate">{directChatTitle(getContactDisplayName(activeConversation), activeConversation, chatUser?.name)}</span>
                          {getContactCustomNickname(activeConversation) && (
                            <span className="hidden sm:inline-block text-[9px] font-mono px-1 py-0.2 rounded bg-amber-500/15 text-amber-500 dark:text-[#facc15] font-bold shrink-0 border border-amber-500/25" title={`Custom device name (Original: ${activeConversation.contact_name})`}>
                              custom
                            </span>
                          )}
                        </h3>
                        <ShieldCheck className={`h-3.5 w-3.5 shrink-0 ${isLight ? 'text-amber-600' : 'text-amber-400'}`} />
                        {screenSecurity && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              const next = toggleStealthMode()
                              setStealthMode(next)
                              triggerHaptic('selection')
                              toast(
                                next
                                  ? '👁️ Stealth Anti-Screenshot Active: Messages are veiled in frosted blur and reveal only when hovered.'
                                  : '🛡️ Stealth Mode Disabled: Standard screenshot protection active.',
                                {
                                  id: 'stealth-toggle-toast',
                                  icon: next ? '👁️' : '🛡️',
                                  duration: 3500,
                                  style: {
                                    background: '#18181b',
                                    color: '#facc15',
                                    border: '1px solid rgba(250, 204, 21, 0.4)',
                                    fontWeight: '600',
                                    fontSize: '12px'
                                  }
                                }
                              )
                            }}
                            className={`hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold uppercase tracking-wider shrink-0 select-none transition-all cursor-pointer ${
                              stealthMode
                                ? 'bg-amber-500/20 text-[#facc15] border border-amber-500/40 shadow-xs'
                                : 'bg-emerald-500/15 text-emerald-500 dark:text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25'
                            }`}
                            title={stealthMode ? "Stealth Anti-Screenshot Mode Active (Click to disable)" : "Screenshot Protection Active (Click to toggle Stealth Anti-Screenshot Mask)"}
                          >
                            <Lock className="w-2.5 h-2.5" />
                            <span>{stealthMode ? 'Stealth Guard' : 'Protected'}</span>
                          </button>
                        )}
                        {isRoomMuted(activeRoomId) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setShowMuteModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={`Notifications muted (${getMuteRemainingLabel(activeRoomId)}). Click to manage.`}
                          >
                            <VolumeX className="w-3 h-3 shrink-0" />
                            <span className="hidden sm:inline">{getMuteRemainingLabel(activeRoomId)}</span>
                          </button>
                        )}
                        {currentDisappearingMode !== 'off' && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setShowDisappearingModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-mono font-bold bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={currentDisappearingMode === 'instant' ? 'Instant auto-delete: seen messages disappear after you leave this chat' : `Disappearing messages: ${currentDisappearingMode}`}
                          >
                            {currentDisappearingMode === 'instant' ? <Zap className="w-2.5 h-2.5" /> : <Timer className="w-2.5 h-2.5" />}
                            <span>{currentDisappearingMode === 'instant' ? 'Instant' : currentDisappearingMode}</span>
                          </button>
                        )}
                        {featureFlags?.mood_connect !== false && activeFriendMood && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation()
                              triggerHaptic('light')
                              setMoodModalTab('friends')
                              setShowMoodModal(true)
                            }}
                            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9.5px] font-bold bg-amber-500/15 text-amber-600 dark:text-amber-300 border border-amber-500/30 hover:bg-amber-500/25 transition-all cursor-pointer shrink-0"
                            title={activeFriendMood.note ? `${activeFriendMood.label}: ${activeFriendMood.note}` : activeFriendMood.label}
                          >
                            <MoodEmoji mood={activeFriendMood} />
                            <span className="hidden sm:inline">{activeFriendMood.label}</span>
                          </button>
                        )}
                      </div>
                      <p className="min-w-0 text-[10.5px] sm:text-[11px] font-medium flex items-center gap-1 sm:gap-1.5">
                        <span className={`min-w-0 font-bold flex items-center gap-1 sm:gap-1.5 ${
                          (peerTyping && !ghostSettings?.hide_typing_indicator)
                            ? 'text-amber-600 dark:text-amber-400'
                            : activeConversation?.is_group
                              ? 'text-amber-600 dark:text-amber-400'
                              : isContactOnline
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : isLight ? 'text-slate-500' : 'text-zinc-400'
                        }`}>
                          {(peerTyping && !ghostSettings?.hide_typing_indicator) ? (
                            <span className="relative flex h-2 w-2 shrink-0 items-center justify-center">
                              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-amber-500" />
                            </span>
                          ) : (
                            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              activeConversation?.is_group
                                ? 'bg-amber-400'
                                : isContactOnline ? 'bg-emerald-500 shadow-[0_0_8px_rgba(16,185,129,0.7)]' : 'bg-zinc-500/50'
                            }`} />
                          )}
                          <span className="truncate">
                            {(peerTyping && !ghostSettings?.hide_typing_indicator)
                              ? (isGroupConversation(activeConversation) && peerTypingUser?.name
                                ? `${formatGroupSenderPrefix(peerTypingUser.name)} typing…`
                                : 'typing…')
                              : activeConversation?.is_group
                                ? `${activeConversation?.member_count || 0} members`
                                : isContactOnline
                                  ? 'Online'
                                  : (() => {
                                      const rawLastSeen = !ghostSettings?.hide_last_seen
                                        ? (activeConversation?.contact_last_seen || activeConversation?.other_user?.last_seen_at)
                                        : null
                                      if (!rawLastSeen) return 'Offline'
                                      const dt = new Date(rawLastSeen)
                                      if (Number.isNaN(dt.getTime())) return 'Offline'
                                      const sameDay = dt.toDateString() === new Date().toDateString()
                                      return sameDay ? `Last seen ${timeFormatter.format(dt)}` : `Last seen ${shortDateFormatter.format(dt)}`
                                    })()}
                          </span>
                        </span>
                        <VibeHeaderStatus isLight={isLight} />
                        {(activeConvIsLegacyOrGroup || activeConversation?._fromCache || e2eeSendBlock) && (
                          <span className={`hidden sm:inline opacity-30 ${isLight ? 'text-slate-400' : 'text-zinc-600'}`}>•</span>
                        )}
                        {activeConvIsLegacyOrGroup ? (
                          <span className="hidden sm:flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400 truncate" title="Room-secret encrypted chat (legacy/group)">
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                            <span>{activeConversation?.is_group ? 'Group encrypted' : 'Legacy room'}</span>
                          </span>
                        ) : activeConversation?._fromCache ? (
                          <span className="hidden sm:flex items-center gap-1 text-[10px] font-medium text-amber-600 dark:text-amber-400 truncate" title="Syncing encryption keys">
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                            <span>Syncing keys…</span>
                          </span>
                        ) : e2eeSendBlock && (
                          <button
                            type="button"
                            onClick={identityNeedsPassphrase ? openRecoverySetup : handleRefreshEncryptionKeys}
                            disabled={isRefreshingKeys}
                            className="hidden sm:flex items-center gap-1 text-[10px] font-semibold text-rose-600 dark:text-rose-400 truncate hover:underline cursor-pointer disabled:opacity-60"
                            title={e2eeSendBlock?.warning || 'End-to-end encryption unavailable — click to refresh keys'}
                          >
                            {isRefreshingKeys
                              ? <RefreshCw className="w-2.5 h-2.5 shrink-0 animate-spin" />
                              : <ShieldAlert className="w-2.5 h-2.5 shrink-0" />}
                            <span>{identityNeedsPassphrase ? 'Unlock E2EE PIN' : (isRefreshingKeys ? 'Checking keys…' : 'E2EE key missing')}</span>
                          </button>
                        )}
                      </p>
                    </div>
                  </div>
                </div>

                {/* Active Chat Header Quick Actions: Voice Call, Video Call, Search, More */}
                <div className="relative z-10 flex items-center gap-1 sm:gap-1.5 shrink-0 ml-1.5 sm:ml-2">
                  {/* Voice call: 1-to-1 in direct chats, group picker in groups */}
                  <button
                    type="button"
                    onClick={() => (activeConversation?.is_group ? openGroupCallPicker('voice') : startCall('voice'))}
                    title="Start voice call"
                    aria-label="Start voice call"
                    disabled={callStarting || groupCallSessionActive || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                    className="ui-icon-btn h-9 w-9 touch-manipulation"
                  >
                    <Phone className={`w-[18px] h-[18px] sm:w-4 sm:h-4 stroke-[1.85] ${activeCall?.state === 'ringing' || activeCall?.state === 'active' ? 'opacity-50' : 'opacity-100'}`} />
                  </button>

                  {/* Video call: 1-to-1 in direct chats, group picker in groups */}
                  <button
                    type="button"
                    onClick={() => (activeConversation?.is_group ? openGroupCallPicker('video') : startCall('video'))}
                    title="Start video call"
                    aria-label="Start video call"
                    disabled={callStarting || groupCallSessionActive || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                    className="ui-icon-btn h-9 w-9 touch-manipulation"
                  >
                    <Video className={`w-[18px] h-[18px] sm:w-4 sm:h-4 stroke-[1.85] ${activeCall?.state === 'ringing' || activeCall?.state === 'active' ? 'opacity-50' : 'opacity-100'}`} />
                  </button>

                  {togetherEntry && (
                    <button type="button" onClick={openChatTogether} title="Vibe Together"
                      aria-label="Vibe Together" aria-haspopup="dialog" className="hidden md:inline-flex ui-icon-btn h-9 w-9">
                      <Headphones className="w-[18px] h-[18px] stroke-[1.85]" />
                    </button>
                  )}

                  {/* Call history — voice/video only, so direct chats only (mobile accesses via header menu) */}
                  {!activeConversation?.is_group && <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      openCallHistory()
                    }}
                    title="Call history"
                    aria-label="Call history"
                    className="hidden md:inline-flex ui-icon-btn h-9 w-9"
                  >
                    <History className="w-4 h-4 stroke-[1.85]" />
                  </button>}

                  {/* Search in conversation (mobile accesses via header menu) */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setIsSearchingChat((prev) => !prev)
                      if (!isSearchingChat) {
                        setTimeout(() => chatSearchInputRef.current?.focus(), 120)
                      }
                    }}
                    title={isSearchingChat ? "Close search" : "Search in conversation"}
                    aria-label={isSearchingChat ? "Close search" : "Search in conversation"}
                    className={`hidden md:inline-flex ui-icon-btn h-9 w-9 ${isSearchingChat ? 'bg-amber-500/15 text-amber-500 dark:text-[#facc15]' : ''}`}
                  >
                    <Search className="w-4 h-4 stroke-[1.85]" />
                  </button>

                  {/* Desktop Contact Info & Settings */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(true)
                    }}
                    title="Contact info & settings"
                    aria-label="Contact info & settings"
                    className="hidden md:inline-flex ui-icon-btn h-9 w-9"
                  >
                    <Info className="w-4 h-4 stroke-[1.85]" />
                  </button>

                  {/* Mobile Chat Overflow Menu (Contact Info, Search, History, Capsule, Timer, Mute, Wallpaper, Starred) */}
                  <div className="relative md:hidden" ref={mobileChatMenuRef}>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setShowMobileChatMenu((prev) => !prev)
                      }}
                      title="Conversation options"
                      aria-label="Conversation options"
                      aria-expanded={showMobileChatMenu}
                      className={`ui-icon-btn h-9 w-9 ${
                        showMobileChatMenu
                          ? isLight ? 'bg-slate-100 text-slate-900' : 'bg-white/10 text-white'
                          : ''
                      }`}
                    >
                      <MoreVertical className="w-[18px] h-[18px] stroke-[1.85]" />
                    </button>

                    {mobileChatMenuPresence.mounted && (
                      <AnchoredMenuPortal
                        anchorRef={mobileChatMenuRef}
                        portalRef={mobileChatMenuPortalRef}
                        containerRef={rootContainerRef}
                        onClick={(e) => e.stopPropagation()}
                        className={`w-60 max-h-[70dvh] overflow-y-auto overscroll-contain rounded-2xl border shadow-2xl p-1.5 origin-top-right ${popoverMotionClass(mobileChatMenuPresence.isClosing)} ${
                          isLight
                            ? 'bg-white/98 backdrop-blur-xl border-slate-200 text-slate-900 shadow-slate-300/60'
                            : 'bg-[#15171c]/98 backdrop-blur-xl border-white/10 text-white shadow-black/90'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowContactInfoModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Info className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                          <span>{activeConversation?.is_group ? 'Group Info' : 'Contact Info'}</span>
                        </button>

                        {togetherEntry && (
                          <button type="button" onClick={openChatTogether} aria-haspopup="dialog"
                            className={`md:hidden w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                              isLight ? 'bg-amber-50 hover:bg-amber-100 text-slate-800' : 'bg-amber-400/[0.07] hover:bg-amber-400/10 text-zinc-100'
                            }`}>
                            <Headphones className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                            <span>Vibe Together</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setIsSearchingChat((prev) => !prev)
                            if (!isSearchingChat) {
                              setTimeout(() => chatSearchInputRef.current?.focus(), 140)
                            }
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Search className="w-4 h-4 text-sky-500 shrink-0 stroke-[1.85]" />
                          <span>{isSearchingChat ? 'Close Chat Search' : 'Search in Chat'}</span>
                        </button>

                        {!activeConversation?.is_group && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowMobileChatMenu(false)
                              openCallHistory()
                            }}
                            className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                            }`}
                          >
                            <History className="w-4 h-4 text-indigo-400 shrink-0 stroke-[1.85]" />
                            <span>Call History</span>
                          </button>
                        )}

                        {featureFlags?.secret_capsule !== false && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setShowMobileChatMenu(false)
                              openCapsuleModal('compose')
                            }}
                            className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                              isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                            }`}
                          >
                            <Lock className="w-4 h-4 text-amber-400 shrink-0 stroke-[1.85]" />
                            <span>Secret Capsule</span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowDisappearingModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <Timer className="w-4 h-4 text-emerald-500 shrink-0 stroke-[1.85]" />
                            <span>Auto-Delete Timer</span>
                          </span>
                          {currentDisappearingMode !== 'off' && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500 dark:text-[#facc15]">
                              {currentDisappearingMode === 'instant' ? 'Instant' : currentDisappearingMode}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowMuteModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            {isRoomMuted(activeRoomId) ? (
                              <VolumeX className="w-4 h-4 text-amber-500 shrink-0 stroke-[1.85]" />
                            ) : (
                              <BellOff className="w-4 h-4 text-zinc-400 shrink-0 stroke-[1.85]" />
                            )}
                            <span>{isRoomMuted(activeRoomId) ? 'Mute Settings' : 'Mute Notifications'}</span>
                          </span>
                          {isRoomMuted(activeRoomId) && (
                            <span className="text-[10px] font-mono font-bold text-amber-500 dark:text-[#facc15]">
                              {getMuteRemainingLabel(activeRoomId)}
                            </span>
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowWallpaperModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <Palette className="w-4 h-4 text-purple-400 shrink-0 stroke-[1.85]" />
                          <span>Chat Wallpaper</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setShowMobileChatMenu(false)
                            setShowStarredModal(true)
                          }}
                          className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center justify-between transition-colors cursor-pointer ${
                            isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                          }`}
                        >
                          <span className="flex items-center gap-3">
                            <Star className="w-4 h-4 text-yellow-500 shrink-0 stroke-[1.85]" />
                            <span>Starred Messages</span>
                          </span>
                          {activeRoomStarredMessages.length > 0 && (
                            <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-500">
                              {activeRoomStarredMessages.length}
                            </span>
                          )}
                        </button>

                        {activeRoomId && !isTeamSystemIdentity(activeConversation) && (
                          lockedRoomIds.has(String(activeRoomId)) ? (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setShowMobileChatMenu(false)
                                  const uid = useChatStore.getState().chatUser?.id
                                  if (uid && activeRoomId) {
                                    setChatLocked(uid, activeRoomId, true)
                                    handleCloseLockedChat()
                                    toast.success('Chat locked')
                                  }
                                }}
                                className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                                  isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                                }`}
                              >
                                <Lock className="w-4 h-4 text-blue-500 shrink-0 stroke-[1.85]" />
                                <span>Re-lock Chat</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setShowMobileChatMenu(false)
                                  const uid = useChatStore.getState().chatUser?.id
                                  if (uid && activeRoomId) {
                                    setChatLocked(uid, activeRoomId, false)
                                    toast.success('Chat lock removed')
                                  }
                                }}
                                className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                                  isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                                }`}
                              >
                                <LockOpen className="w-4 h-4 text-emerald-500 shrink-0 stroke-[1.85]" />
                                <span>Remove Chat Lock</span>
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={(e) => {
                                triggerHaptic('light')
                                setShowMobileChatMenu(false)
                                handleToggleChatLock(e, activeRoomId)
                              }}
                              className={`w-full px-3 py-2.5 text-left rounded-xl text-xs font-semibold flex items-center gap-3 transition-colors cursor-pointer ${
                                isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-white/[0.06] text-zinc-100'
                              }`}
                            >
                              <Lock className="w-4 h-4 text-blue-500 shrink-0 stroke-[1.85]" />
                              <span>Lock Chat</span>
                            </button>
                          )
                        )}
                      </AnchoredMenuPortal>
                    )}
                  </div>
                </div>
              </div>

              {groupDetails && !isSearchingChat && (
                <GroupBar group={groupDetails} messages={messages} admin={activeGroupIsAdmin}
                  busy={toolBusy} onAction={groupAction} onJump={jumpToQuote} onPoll={() => openGroupPollSheet('view')} light={isLight} />
              )}
              {!groupDetails && !isSearchingChat && activeConversation?.room_type === 'direct' && (
                <DirectPollBar roomId={activeRoomId} onPoll={() => openDirectPollSheet('view')} light={isLight} />
              )}

              {/* ── IN-CHAT MESSAGE SEARCH BAR (WhatsApp / Telegram Standard) ── */}
              {isSearchingChat && (
                <div className={`z-20 flex flex-wrap animate-in items-center gap-2 border-b px-3 py-2.5 slide-in-from-top-2 duration-150 sm:px-6 ${
                  isLight ? 'border-[#e4e7ec] bg-white text-slate-900' : 'border-white/[0.06] bg-[#111419] text-white'
                }`}>
                  <div className="relative min-w-0 flex-1 flex items-center">
                    <Search className="w-4 h-4 text-amber-500 absolute left-3 pointer-events-none" />
                    <input
                      ref={chatSearchInputRef}
                      type="text"
                      value={chatSearchQuery}
                      onChange={(e) => {
                        setChatSearchQuery(e.target.value)
                        setSelectedSearchId(null)
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') {
                          setIsSearchingChat(false)
                          setChatSearchQuery('')
                        } else if (e.key === 'Enter') {
                          if (e.shiftKey) handlePrevSearchMatch()
                          else handleNextSearchMatch()
                        }
                      }}
                      placeholder={`Search messages with ${getContactDisplayName(activeConversation)}…`}
                      aria-label={`Search messages with ${getContactDisplayName(activeConversation)}`}
                      className={`h-9 w-full rounded-lg border py-0 pl-9 pr-8 text-xs font-medium transition-colors focus:outline-none sm:text-sm ${
                        isLight
                          ? 'border-[#e4e7ec] bg-[#f6f7f9] text-slate-900 focus:border-amber-500/60 focus:bg-white'
                          : 'border-white/[0.07] bg-[#16191e] text-white focus:border-amber-500/40'
                      }`}
                    />
                    {chatSearchQuery && (
                      <button
                        type="button"
                        onClick={() => {
                          setChatSearchQuery('')
                          setSelectedSearchId(null)
                          chatSearchInputRef.current?.focus()
                        }}
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-black/5 hover:text-zinc-600 dark:hover:bg-white/10 dark:hover:text-zinc-200 cursor-pointer"
                        title="Clear search query"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>

                  {/* Results Count & Up/Down Match Navigation */}
                  {chatSearchQuery.trim() && (
                    <div className="flex items-center gap-1 shrink-0 font-mono text-xs">
                      <span role="status" className={`px-2 py-1 rounded-lg text-[11px] font-bold ${
                        chatSearchMatches.length > 0
                          ? isLight ? 'bg-amber-100 text-amber-900' : 'bg-yellow-500/15 text-[#facc15]'
                          : 'bg-rose-500/10 text-rose-500'
                      }`}>
                        {chatSearchMatches.length > 0 
                          ? `${chatSearchMatchIndex + 1} of ${chatSearchMatches.length}` 
                          : (messagesHasMore || messagesLoading ? 'No matches yet' : 'No matches')}
                      </span>

                      {chatSearchMatches.length > 1 && (
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            onClick={handlePrevSearchMatch}
                            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                              isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700' : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c34] text-zinc-300'
                            }`}
                            title="Previous match (Shift+Enter)"
                          >
                            <ChevronUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={handleNextSearchMatch}
                            className={`p-1.5 rounded-lg border transition-all cursor-pointer ${
                              isLight ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700' : 'bg-[#1e1e24] hover:bg-[#282832] border-[#2c2c34] text-zinc-300'
                            }`}
                            title="Next match (Enter)"
                          >
                            <ChevronDown className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Close Search Button */}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setIsSearchingChat(false)
                      setChatSearchQuery('')
                    }}
                    className={`ui-icon-btn h-9 w-9 border transition-colors ${
                      isLight
                        ? 'border-[#e4e7ec] bg-white text-slate-600'
                        : 'border-white/[0.07] bg-[#16191e] text-zinc-400'
                    }`}
                    title="Close search (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                  {chatSearchQuery.trim() && messagesHasMore && (
                    <div className="basis-full">
                      <button
                        type="button"
                        onClick={handleSearchOlder}
                        disabled={loadingOlderMessages}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-xs font-semibold underline underline-offset-2 disabled:opacity-60 ${isLight ? 'text-amber-800' : 'text-amber-300'}`}
                      >
                        {loadingOlderMessages && <CircularSpinner size="xs" tone="current" isDark={!isLight} />}
                        <span>{loadingOlderMessages ? 'Searching older messages…' : 'Search older messages'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}

              {directChat && !isSearchingChat && !isActiveChatLocked && !showShield && !moodLocked && !hasAnyActiveCall &&
                <TogetherBar roomId={directChat} light={isLight} messages={togetherEntry ? messages : null}
                  compact={isKeyboardOpen || docKeyboardOpen || isRecording} />}
              {(isBrowserOffline || offlineSession) && (
                <div
                  role="status"
                  aria-live="polite"
                  className={`md:hidden flex items-center justify-center gap-1.5 px-3 py-1 border-b text-[10.5px] font-semibold ${
                    isLight
                      ? 'bg-amber-50/95 border-amber-200/80 text-amber-900'
                      : 'bg-[#17150e] border-amber-400/20 text-amber-200'
                  }`}
                >
                  <WifiOff className="h-3 w-3 shrink-0" />
                  <span>{isBrowserOffline ? 'Offline · Viewing saved messages' : 'Reconnecting…'}</span>
                </div>
              )}
              <VibeYouTubeSlot surface="room" />
              <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-chat-wallpaper={activeWallpaperPreset.id}>
                <ChatWallpaper key={activeConversation.id} background={activeWallpaperClass} photo={wallpaperPhoto} />
                {inChatRoom && !isSearchingChat && chatPlayer}
              <div
                ref={messagesContainerRef}
                onScroll={handleMessagesScroll}
                onWheel={stopOpeningPin}
                onTouchStart={stopOpeningPin}
                onPointerDown={stopOpeningPin}
                onKeyDown={(event) => {
                  if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) stopOpeningPin()
                }}
                style={{
                  overflowX: 'hidden',
                  touchAction: 'pan-y',
                  overscrollBehaviorX: 'none'
                }}
                className="relative flex-1 min-h-0 min-w-0 overflow-x-hidden overflow-y-auto overscroll-contain"
              >
                <div ref={messagesContentRef} className="relative z-10 flex w-full min-w-0 max-w-full flex-col overflow-x-clip px-3 py-4 sm:px-6">

                {/* Sealed Secret Message Capsule Countdown Strip */}
                {featureFlags?.secret_capsule !== false && activeScheduledCapsules.length > 0 && (() => {
                  const nextCap = activeScheduledCapsules[0]
                  const targetMs = nextCap.unlock_at_utc ? new Date(nextCap.unlock_at_utc).getTime() : 0
                  const secLeft = targetMs > 0 ? Math.max(0, Math.floor((targetMs - capsuleClockMs) / 1000)) : 0
                  let countdownLabel = ''
                  if (targetMs > 0) {
                    if (secLeft <= 0) {
                      countdownLabel = 'Unlocking…'
                    } else if (secLeft < 3600) {
                      const m = Math.floor(secLeft / 60)
                      const s = secLeft % 60
                      countdownLabel = `in ${m}m ${s}s`
                    } else if (secLeft < 86400) {
                      const h = Math.floor(secLeft / 3600)
                      const m = Math.floor((secLeft % 3600) / 60)
                      countdownLabel = `in ${h}h ${m}m`
                    } else {
                      countdownLabel = new Date(targetMs).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
                    }
                  }
                  const capTitle = nextCap.title?.trim()
                  const capSummary = activeScheduledCapsules.length > 1
                    ? `${activeScheduledCapsules.length} Capsules sealed`
                    : capTitle
                      ? capTitle
                      : (nextCap.is_mine ? 'Your Secret Capsule' : 'Surprise Capsule sealed for you')
                  return (
                    <div className="w-full flex justify-center mb-3 px-3 select-none">
                      <div className={`max-w-md w-full rounded-2xl p-1 border flex items-center gap-1 shadow-xs ${
                        isLight
                          ? 'bg-amber-50 border-amber-200 text-amber-950'
                          : 'bg-[#1a1814] border-amber-500/30 text-amber-100'
                      }`}>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            openCapsuleModal('list')
                          }}
                          className={`flex-1 min-w-0 flex items-center justify-between gap-2.5 px-2.5 py-1.5 rounded-xl cursor-pointer transition-colors ${
                            isLight ? 'hover:bg-amber-100/70' : 'hover:bg-amber-500/10'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <Hourglass className="w-3.5 h-3.5 text-[#facc15] shrink-0" />
                            <div className="min-w-0 text-left">
                              <p className="text-[11px] font-bold truncate">{capSummary}</p>
                              {countdownLabel && (
                                <p className={`text-[10px] font-mono ${isLight ? 'text-amber-700' : 'text-amber-300/80'}`}>
                                  Unlocks {countdownLabel}
                                </p>
                              )}
                            </div>
                          </div>
                          <span className="text-[10px] font-black uppercase text-[#facc15] shrink-0">View</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            openCapsuleModal('compose')
                          }}
                          title="Seal another Secret Capsule"
                          aria-label="Seal new capsule"
                          className={`p-2 rounded-xl text-[#facc15] cursor-pointer transition-colors shrink-0 ${
                            isLight ? 'hover:bg-amber-200/70 text-amber-800' : 'hover:bg-amber-500/15'
                          }`}
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )
                })()}

                {/* Smart Chat Load pagination banner */}
                {messagesHasMore && (
                  <div className="text-center py-2 animate-in fade-in duration-200">
                    {loadingOlderMessages ? (
                      <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-amber-500/10 border border-yellow-500/30 text-[#facc15] text-[11px] font-mono font-bold shadow-xs animate-pulse">
                        <RotateCw className="w-3.5 h-3.5 animate-spin text-[#facc15]" />
                        <span>Decrypting earlier messages…</span>
                        <span className="flex items-center gap-0.5">
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce [animation-delay:-0.3s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce [animation-delay:-0.15s]" />
                          <span className="w-1.5 h-1.5 rounded-full bg-[#facc15] animate-bounce" />
                        </span>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={handleSmartLoadOlder}
                        className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition-all active:scale-95 cursor-pointer inline-flex items-center gap-1.5 ${
                          isLight
                            ? 'bg-white border-slate-200 text-slate-700 hover:bg-slate-50 shadow-xs'
                            : 'bg-[#18181b] border-white/[0.07] text-zinc-300 hover:bg-[#202026]'
                        }`}
                        title="Scroll up or click to load earlier messages"
                      >
                        <Clock className="w-3.5 h-3.5 opacity-60" />
                        <span>Scroll up or click to load earlier messages</span>
                      </button>
                    )}
                  </div>
                )}

                {/* Messages Bubbles with Sticky Floating Date Separator & Tails */}
                {((messagesLoading || (activeRoomId && !sameId(initialRoomFetchedRef.current, activeRoomId))) && timelineItems.length === 0) ? (
                  <div className="py-6 space-y-4 px-2 sm:px-4 max-w-2xl mx-auto w-full select-none" aria-label="Loading messages">
                    {/* Shimmer Skeleton Bubble 1: Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-3 rounded-2xl rounded-bl-xs w-[68%] sm:w-[52%] space-y-2 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-2.5 rounded-full w-4/5 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                        <div className={`h-2 rounded-full w-2/5 ${isLight ? 'bg-slate-100' : 'bg-zinc-800'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 2: Sent Right */}
                    <div className="flex justify-end animate-fade-in">
                      <div className={`p-3 rounded-2xl rounded-br-xs w-[54%] sm:w-[40%] space-y-2 border chat-shimmer-sweep ${
                        isLight 
                          ? 'bg-gradient-to-r from-amber-100 to-amber-200/80 border-amber-300/60 text-amber-900' 
                          : 'bg-gradient-to-r from-yellow-500/20 to-amber-500/15 border-yellow-500/30'
                      }`}>
                        <div className={`h-2.5 rounded-full w-3/4 ${isLight ? 'bg-amber-300/70' : 'bg-yellow-400/30'}`} />
                        <div className={`h-2 rounded-full w-1/3 ml-auto ${isLight ? 'bg-amber-200' : 'bg-yellow-400/20'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 3: Photo Attachment Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-2 rounded-2xl rounded-bl-xs w-[65%] sm:w-[48%] space-y-2 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-32 sm:h-36 rounded-xl flex items-center justify-center ${
                          isLight ? 'bg-slate-100' : 'bg-[#222228]'
                        }`}>
                          <ImageIcon className="w-8 h-8 opacity-20 text-[#facc15]" />
                        </div>
                        <div className={`h-2 rounded-full w-1/2 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 4: Sent Right (Quick Reply) */}
                    <div className="flex justify-end animate-fade-in">
                      <div className={`px-4 py-2.5 rounded-2xl rounded-br-xs w-[40%] sm:w-[30%] border chat-shimmer-sweep ${
                        isLight 
                          ? 'bg-gradient-to-r from-amber-100 to-amber-200/80 border-amber-300/60' 
                          : 'bg-gradient-to-r from-yellow-500/20 to-amber-500/15 border-yellow-500/30'
                      }`}>
                        <div className={`h-2.5 rounded-full w-4/5 ${isLight ? 'bg-amber-300/70' : 'bg-yellow-400/30'}`} />
                      </div>
                    </div>

                    {/* Shimmer Skeleton Bubble 5: Received Left */}
                    <div className="flex items-end gap-2 justify-start animate-fade-in">
                      <div className={`w-7 h-7 rounded-xl shrink-0 chat-shimmer-sweep ${
                        isLight ? 'bg-slate-200' : 'bg-[#202024]'
                      }`} />
                      <div className={`p-3 rounded-2xl rounded-bl-xs w-[45%] sm:w-[35%] space-y-1.5 border chat-shimmer-sweep ${
                        isLight ? 'bg-white border-slate-200 shadow-xs' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`h-2.5 rounded-full w-3/4 ${isLight ? 'bg-slate-200' : 'bg-zinc-700/60'}`} />
                      </div>
                    </div>
                  </div>
                ) : timelineItems.length === 0 ? (
                  <div className="py-16 text-center space-y-3 animate-fade-in">
                    <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                      {messagesError || 'No messages here yet. Send a greeting to start chatting!'}
                    </p>
                    {messagesError && (
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          fetchRoomMessages(activeRoomId)
                        }}
                        className={`px-4 py-2 rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition-transform active:scale-95 ${
                          isLight
                            ? 'bg-amber-500 text-white hover:bg-amber-600'
                            : 'bg-[#facc15] text-[#09090b] hover:bg-[#eab308]'
                        }`}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>Retry</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <ChatMessageList
                    groupedMessages={groupedMessages}
                    windowRange={messageWindow}
                    onExpandWindowUp={handleExpandWindowUp}
                    onExpandWindowDown={handleExpandWindowDown}
                    messages={messages}
                    allChatImages={allChatImages}
                    chatUserId={chatUser?.id}
                    chatUserUsername={chatUser?.username}
                    activeRoomId={activeRoomId}
                    isGroupRoom={isGroupConversation(activeConversation)}
                    groupTags={groupTags}
                    contactDisplayName={getContactDisplayName(activeConversation)}
                    otherUserId={activeConversation?.other_user?.id || null}
                    isLight={isLight}
                    bubbleAnimById={bubbleAnimById}
                    isSearchingChat={isSearchingChat}
                    chatSearchQuery={chatSearchQuery}
                    chatSearchMatches={chatSearchMatches}
                    chatSearchMatchIndex={chatSearchMatchIndex}
                    floatingHeartId={floatingHeartId}
                    starredMessageIds={starredMessageIds}
                    disappearingMode={currentDisappearingMode}
                    renderMessageStatusTicks={renderMessageStatusTicks}
                    renderHighlightedMessageText={renderHighlightedMessageText}
                    openLightbox={openLightbox}
                    onOpenViewOnce={(voMsg) => {
                      if (!voMsg) return
                      const own = isOwnChatMessage(voMsg, chatUser?.id, chatUser?.username)
                      if (!own && (voMsg.view_once_consumed_at || useChatStore.getState().isViewOnceConsumed?.(voMsg.id))) {
                        toast('This media was already opened')
                        return
                      }
                      setViewOnceMsg(voMsg)
                    }}
                    handleDownloadMedia={handleDownloadMedia}
                    handleOpenActionMenu={handleOpenActionMenu}
                    handleCancelUpload={handleCancelUpload}
                    handleRetryAnyMessage={handleRetryAnyMessage}
                    handleCompressAndRetryUpload={handleCompressAndRetryUpload}
                    handleRetryAlbum={handleRetryAlbum}
                    handleSwipeReply={handleSwipeReply}
                    handleDoubleTapReaction={handleDoubleTapReaction}
                    handleLongPressMessage={handleLongPressMessage}
                    toggleReaction={toggleReaction}
                    onJumpToQuote={jumpToQuote}
                    onRetryDecryptRoom={handleRetryDecryptRoom}
                    onCallBack={startCall}
                    keysSyncing={isSyncingEncryptionKeys}
                  />
                )}

                {/* Modern iMessage/Telegram 3-Dot Wave Typing Indicator */}
                {peerTyping && (
                  <div
                    role="status"
                    aria-live="polite"
                    aria-label={peerTypingUser?.name ? `${peerTypingUser.name} is typing` : 'Typing'}
                    className="flex flex-col items-start mt-3 mb-2 animate-typing-bubble select-none"
                  >
                    {(activeConversation?.is_group || activeConversation?.room_type === 'group') && peerTypingUser?.name && (
                      <span className={`mb-1 ml-1 text-[10.5px] font-bold tracking-tight ${
                        isLight ? 'text-amber-700' : 'text-amber-400'
                      }`}>
                        {peerTypingUser.name} is typing
                      </span>
                    )}
                    <div className={`relative flex items-center gap-1.5 rounded-2xl rounded-bl-none border px-4 py-3 shadow-sm ${
                      isLight
                        ? 'border-[#e4e7ec] bg-white text-slate-700'
                        : 'border-white/[0.06] bg-[#16181d] text-zinc-300'
                    }`}>
                      <span className="absolute -left-2 bottom-0 w-2 h-3.5 pointer-events-none select-none z-10" aria-hidden="true">
                        <svg viewBox="0 0 8 14" className={`h-3.5 w-2 ${isLight ? 'fill-white' : 'fill-[#16181d]'}`}>
                          <path d="M8,0 C8,7 5,12 0,14 L8,14 Z" />
                        </svg>
                      </span>
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-2 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                      <span className={`w-2 h-2 rounded-full animate-typing-dot-3 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    </div>
                  </div>
                )}

                <div ref={messagesEndRef} />
                </div>
              </div>

              </div>

              {/* Dismiss overlay scoped to chat pane so header/composer/tray stay clickable */}
              {attachmentTrayPresence.mounted && (
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 z-[19] ${attachmentTrayPresence.isClosing ? 'pointer-events-none' : ''}`}
                  onClick={() => setShowAttachmentTray(false)}
                />
              )}

              {/* Active Chat Message Input Bar */}
              <footer
                ref={footerRef}
                className={`relative z-20 w-full max-w-full min-w-0 shrink-0 border-t px-2 pt-2 sm:px-3 sm:pt-3 ${
                  isKeyboardOpen ? 'pb-2' : 'pb-[max(0.65rem,env(safe-area-inset-bottom,0px))]'
                } transition-colors ${
                  isLight
                    ? 'border-[#e4e7ec] bg-white'
                    : 'border-white/[0.07] bg-[#0f1114]'
                }`}
              >
                <LiveLocationBanner isLight={isLight} />
                {mention && (
                  <div className={'absolute inset-x-2 bottom-full z-40 mb-2 max-h-[32dvh] overflow-y-auto rounded-2xl border p-1.5 shadow-xl sm:left-4 sm:max-w-sm ' +
                    (isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/10 bg-zinc-900 text-zinc-100')}>
                    {mention.choices.map((member, index) => (
                      <button type="button" key={member.id} onMouseDown={e => e.preventDefault()}
                        onClick={() => chooseMention(member)} aria-label={'Mention @' + member.username}
                        className={'flex min-h-11 w-full items-center gap-2 rounded-xl px-3 text-left text-xs hover:bg-amber-500/10 ' +
                          (index === mentionIndex ? 'bg-amber-500/15' : '')}>
                        <span className="w-7 shrink-0 text-center text-lg font-bold text-amber-500">@</span>
                        <span className="min-w-0 flex-1 truncate font-semibold">{member.name || member.username}</span>
                        <span className="max-w-[45%] truncate opacity-70">@{member.username}</span>
                      </button>
                    ))}
                  </div>
                )}
                {(quoteJump || replyReturnId != null) && (
                  <button type="button" onClick={() => {
                    if (quoteJump) {
                      quoteRequestRef.current = null
                      setQuoteJump(null)
                    } else jumpToQuote(replyReturnId)
                  }} className="absolute bottom-full left-3 z-20 mb-3 inline-flex min-h-10 items-center gap-2 rounded-full border border-black/10 bg-white px-3 text-xs font-semibold text-slate-800 shadow-md dark:border-white/10 dark:bg-zinc-800 dark:text-white">
                    {quoteJump ? <X className="size-4" /> : <Reply className="size-4" />}
                    {quoteJump ? 'Cancel jump' : 'Back to reply'}
                  </button>
                )}
                {/* Jump to latest message Floating Action Button (FAB) - dynamically anchored above footer */}
                {showScrollBottomFab && (
                  <button
                    type="button"
                    onClick={handleJumpToBottom}
                    className="absolute bottom-full right-3 z-30 mb-3 flex animate-fab-spring cursor-pointer items-center gap-1.5 rounded-full bg-amber-400 p-2.5 font-semibold text-[#171204] shadow-lg shadow-amber-500/15 transition-all hover:bg-amber-300 active:scale-95"
                    title="Jump to latest message"
                    aria-label="Jump to latest message"
                  >
                    <ChevronDown className="w-5 h-5 stroke-[2.5]" />
                    {unreadBelowCount > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full text-[10px] font-black bg-[#09090b] text-[#facc15] shadow-xs">
                        {unreadBelowCount}
                      </span>
                    )}
                  </button>
                )}
                {/* ── EMOJI PICKER DRAWER / POPOVER ── */}
                {emojiPickerPresence.mounted && (
                  <>
                    <div
                      className={`fixed inset-0 z-30 ${emojiPickerPresence.isClosing ? 'pointer-events-none' : ''}`}
                      onClick={() => setShowEmojiPicker(false)}
                    />
                    <div className={`absolute bottom-full inset-x-2 sm:inset-x-auto sm:left-4 sm:w-[360px] max-h-[min(440px,55dvh)] overflow-y-auto custom-scrollbar mb-3 p-3 rounded-3xl border shadow-2xl z-40 origin-bottom sm:origin-bottom-left backdrop-blur-2xl ${popoverMotionClass(emojiPickerPresence.isClosing)} ${
                      isLight
                        ? 'bg-white/95 border-slate-200 shadow-slate-300/70'
                        : 'bg-[#18181b]/95 border-white/10 shadow-black/80'
                    }`}>
                      {/* Emoji Header with Category Tabs */}
                      <div className={`flex items-center justify-between pb-2 mb-2 border-b gap-1.5 overflow-x-auto custom-scrollbar touch-scroll ${
                        isLight ? 'border-slate-200/80' : 'border-white/10'
                      }`}>
                        <div className="flex items-center gap-1">
                          {QUICK_EMOJI_CATEGORIES.map((cat, idx) => (
                            <button
                              key={cat.name}
                              type="button"
                              aria-pressed={activeEmojiCategory === idx}
                              onClick={() => setActiveEmojiCategory(idx)}
                              className={`min-h-[30px] px-2.5 py-1 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1 select-none shrink-0 ${
                                activeEmojiCategory === idx
                                  ? 'bg-[#facc15] text-[#09090b] shadow-xs'
                                  : isLight
                                    ? 'text-slate-600 hover:bg-slate-100'
                                    : 'text-zinc-400 hover:bg-white/5'
                              }`}
                            >
                              <span>{cat.icon}</span>
                              <span className="hidden sm:inline">{cat.name}</span>
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowEmojiPicker(false)}
                          className={`ui-icon-btn h-7 w-7 shrink-0 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}
                          title="Close"
                          aria-label="Close emoji picker"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* Active Category Emoji Grid */}
                      <div className="grid grid-cols-8 gap-1 max-h-48 overflow-y-auto pr-0.5 select-none custom-scrollbar">
                        {QUICK_EMOJI_CATEGORIES[activeEmojiCategory]?.emojis.map((em, idx) => (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => handleInsertEmoji(em)}
                            className="h-9 w-full flex items-center justify-center text-lg rounded-xl hover:bg-amber-500/15 hover:scale-115 active:scale-90 transition-all cursor-pointer"
                          >
                            {em}
                          </button>
                        ))}
                      </div>
                    </div>
                  </>
                )}

                {activeReconnect && !inputText && !drafts[activeRoomId] && !editingId && !replyTo &&
                  !isComposerSendDisabled && !isRecording && !voiceReview && !sending &&
                  sameId(loadedContactOwner, chatUser?.id) && (
                    <ReconnectStarter
                      key={activeRoomId}
                      starters={activeReconnect.starters}
                      onChoose={chooseReconnectStarter}
                      isLight={isLight}
                    />
                  )}
                {replyTo && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-[background-color,border-color,opacity] shadow-md animate-in fade-in slide-in-from-bottom-2 duration-150 overflow-hidden relative border ${
                    isLight
                      ? 'bg-amber-50/95 border-amber-200/80 text-slate-800 shadow-slate-200/50'
                      : 'bg-[#18181b] border-white/5 text-zinc-100 shadow-black/40'
                  }`}>
                    {/* Solid accent bar on left - 100% immune to WebKit asymmetric border distortion */}
                    <div className={`absolute left-0 top-0 bottom-0 w-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 pl-1">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/15 text-[#facc15]'
                      }`}>
                        <Reply className="w-3.5 h-3.5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`text-[10px] font-black truncate uppercase tracking-wider ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                          Replying to {replyTo.sender_name || 'Message'}
                        </p>
                        <p className="text-[11px] truncate opacity-90 font-medium">
                          {replyTo.deleted || replyTo.message_type === 'deleted'
                            ? 'This message was deleted'
                            : (getMeaningfulMessageText(replyTo) || getMessageMediaFallbackLabel(replyTo) || 'Message')}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setReplyTo(null)}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                      }`}
                      title="Cancel reply"
                      aria-label="Cancel reply"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                {editingId && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl flex items-center justify-between gap-2.5 transition-[background-color,border-color,opacity] shadow-md animate-in fade-in slide-in-from-bottom-2 duration-150 overflow-hidden relative border ${
                    isLight
                      ? 'bg-amber-50/95 border-amber-200/80 text-slate-800 shadow-slate-200/50'
                      : 'bg-[#18181b] border-white/5 text-zinc-100 shadow-black/40'
                  }`}>
                    {/* Solid accent bar on left */}
                    <div className={`absolute left-0 top-0 bottom-0 w-1 ${isLight ? 'bg-amber-500' : 'bg-[#facc15]'}`} />
                    <div className="flex items-center gap-2.5 min-w-0 flex-1 pl-1">
                      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${
                        isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/15 text-[#facc15]'
                      }`}>
                        <Edit3 className="w-3.5 h-3.5 stroke-[2.2]" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className={`text-[10px] font-black uppercase tracking-wider ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                          Editing message
                        </p>
                        <p className="text-[11px] truncate opacity-90 font-medium">
                          Press Enter or Send to save changes
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(null)
                        setInputText('')
                        if (textareaRef.current) textareaRef.current.style.height = 'auto'
                      }}
                      className={`p-1.5 rounded-lg shrink-0 transition-colors cursor-pointer ${
                        isLight ? 'hover:bg-slate-200/70 text-slate-500 hover:text-slate-800' : 'hover:bg-white/10 text-zinc-400 hover:text-white'
                      }`}
                      title="Cancel edit"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}
                {isBlockedConversation && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl text-[11px] font-bold text-center border flex items-center justify-center gap-2 animate-composer-bar ${
                    isLight
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                  }`}>
                    <span>
                      {activeConversation?.blocked_by_me
                        ? 'You blocked this user.'
                        : 'You can\'t message this user.'}
                    </span>
                    {activeConversation?.blocked_by_me && (
                      <button
                        type="button"
                        onClick={async () => {
                          const targetId = activeConversation?.other_user?.id
                          if (!targetId) return
                          triggerHaptic('medium')
                          const ok = await unblockUser(targetId)
                          if (ok) toast.success('User unblocked')
                          else toast.error('Could not unblock user')
                        }}
                        className="underline text-amber-500 hover:text-amber-400 font-black cursor-pointer ml-1"
                      >
                        Unblock
                      </button>
                    )}
                  </div>
                )}
                {!isBlockedConversation && !e2eeSendBlock && activeGroupPostRestricted && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl text-[11px] font-semibold border flex items-center justify-center gap-2 animate-composer-bar ${
                    isLight
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  }`}>
                    <Lock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="text-center">Only admins can send messages in this group.</span>
                  </div>
                )}
                {!isBlockedConversation && isHardE2eeBlock && (
                  <div className={`max-w-4xl mx-auto mb-2 px-3 py-2 rounded-xl text-[11px] font-semibold border flex flex-wrap items-center justify-center gap-2 animate-composer-bar ${
                    isLight
                      ? 'bg-amber-50 border-amber-200 text-amber-900'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  }`}>
                    <ShieldAlert className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                    <span className="text-center">{e2eeSendBlock.warning}</span>
                    {e2eeSendBlock.reason === 'pin_required' ? (
                      <button
                        type="button"
                        onClick={() => openRecoverySetup()}
                        className="underline text-amber-600 dark:text-amber-300 font-black cursor-pointer"
                      >
                        Unlock PIN
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={handleRefreshEncryptionKeys}
                        disabled={isRefreshingKeys}
                        className="inline-flex items-center gap-1 underline text-amber-600 dark:text-amber-300 font-black cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                      >
                        <RefreshCw className={`w-3 h-3 ${isRefreshingKeys ? 'animate-spin' : ''}`} />
                        <span>{isRefreshingKeys ? 'Checking keys…' : 'Refresh keys'}</span>
                      </button>
                    )}
                  </div>
                )}
                <form onSubmit={handleSendMessage}
                  onPointerMove={handleMicPointerMove}
                  onPointerUp={handleMicPointerEnd}
                  onPointerCancel={handleMicPointerEnd}
                  onLostPointerCapture={handleMicPointerEnd}
                  className="w-full max-w-4xl min-w-0 mx-auto flex items-end gap-1.5 sm:gap-2 relative">
                  <input
                    type="file"
                    ref={fileInputRef}
                    onChange={handleMediaSelect}
                    disabled={isComposerSendDisabled}
                    accept="image/*,audio/*,video/*,.pdf"
                    multiple
                    className="hidden"
                  />
                  <input
                    type="file"
                    ref={addMoreImagesInputRef}
                    onChange={handleAddMoreImages}
                    disabled={isComposerSendDisabled}
                    accept="image/*"
                    multiple
                    className="hidden"
                  />

                  {/* Center Composer: Voice Review Mode OR Live Recording Bar OR Unified Pill Input Capsule */}
                  {voiceReview ? (
                    <div className={`flex flex-1 min-w-0 animate-in items-center justify-between rounded-[24px] border px-2.5 py-2 transition-all fade-in duration-200 sm:px-3.5 sm:py-2.5 ${
                      isLight ? 'border-amber-300/70 bg-amber-50' : 'border-amber-500/20 bg-[#16191e]'
                    }`}>
                      {/* Hidden audio element for preview */}
                      <audio
                        ref={reviewAudioRef}
                        src={voiceReview.url}
                        preload="auto"
                        onTimeUpdate={() => {
                          if (reviewAudioRef.current) {
                            setVoiceReview((prev) => prev ? { ...prev, currentTime: reviewAudioRef.current.currentTime } : null)
                          }
                        }}
                        onEnded={() => {
                          setVoiceReview((prev) => prev ? { ...prev, isPlaying: false, currentTime: 0 } : null)
                          if (reviewAudioRef.current) reviewAudioRef.current.currentTime = 0
                        }}
                      />

                      {/* Discard Trash Button */}
                      <button
                        type="button"
                        onClick={discardVoiceReview}
                        title="Discard voice note"
                        className="p-1.5 sm:p-2 rounded-xl text-zinc-400 hover:text-rose-500 hover:bg-rose-500/10 active:scale-95 transition cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-4 h-4 sm:w-4.5 sm:h-4.5 text-rose-500" />
                      </button>

                      {/* Play / Pause Circular Button */}
                      <button
                        type="button"
                        onClick={toggleReviewPlay}
                        title={voiceReview.isPlaying ? 'Pause preview' : 'Play preview'}
                        className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] flex items-center justify-center shrink-0 shadow-md active:scale-90 hover:scale-105 transition cursor-pointer ml-1"
                      >
                        {voiceReview.isPlaying ? (
                          <Pause className="w-4 h-4 fill-current" />
                        ) : (
                          <Play className="w-4 h-4 fill-current ml-0.5" />
                        )}
                      </button>

                      {/* Scrubbing Track */}
                      <div
                        onClick={handleReviewScrub}
                        className="flex-1 h-6 flex items-center cursor-pointer group py-1 mx-2 min-w-0"
                        title="Click to seek"
                      >
                        <div className={`relative h-1.5 w-full overflow-hidden rounded-full sm:h-2 ${isLight ? 'bg-amber-200/80' : 'bg-white/10'}`}>
                          <div
                            style={{
                              width: `${
                                voiceReview.duration > 0
                                  ? Math.min(100, Math.max(0, (voiceReview.currentTime / voiceReview.duration) * 100))
                                  : 0
                              }%`
                            }}
                            className={`h-full rounded-full transition-all duration-75 ${isLight ? 'bg-amber-600' : 'bg-amber-400'}`}
                          />
                        </div>
                      </div>

                      {/* Current Time / Duration */}
                      <span className={`mr-1.5 shrink-0 select-none text-[11px] font-medium tabular-nums ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        {formatRecordingDuration(Math.round(voiceReview.isPlaying ? voiceReview.currentTime : (voiceReview.duration || 0)))}
                      </span>

                      {/* Speed Cycle Button */}
                      <button
                        type="button"
                        onClick={cycleReviewSpeed}
                        className={`shrink-0 cursor-pointer rounded-md px-2 py-1 text-[10px] font-semibold tabular-nums transition active:scale-95 ${
                          isLight
                            ? 'bg-amber-500/15 text-amber-800 hover:bg-amber-500/25'
                            : 'bg-white/10 text-amber-300 hover:bg-white/15'
                        }`}
                        title="Playback speed (1x / 1.5x / 2x)"
                      >
                        {reviewPlaybackRate}x
                      </button>
                    </div>
                  ) : isRecording ? (
                    <div className={`flex flex-1 min-w-0 animate-in items-center justify-between gap-1.5 rounded-[24px] border px-3 py-2.5 transition-all fade-in duration-200 sm:px-4 ${
                      isLight ? 'border-rose-200 bg-rose-50' : 'border-rose-500/25 bg-rose-500/[0.08]'
                    }`}>
                      {/* Left: Pulsing Red Recording Indicator & Duration */}
                      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <span className="relative flex h-3 w-3 sm:h-3.5 sm:w-3.5 shrink-0">
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                          <span className="relative inline-flex rounded-full h-3 w-3 sm:h-3.5 sm:w-3.5 bg-rose-500 shadow-xs shadow-rose-500/50 animate-mic-recording"></span>
                        </span>
                        <span className="text-xs font-mono font-black text-rose-500 tracking-wider shrink-0">
                          {formatRecordingDuration(recordingDuration)}
                        </span>
                        {/* Dynamic Audio Waves Visualizer */}
                        <div className="hidden sm:flex items-center gap-1 ml-1 h-5">
                          {[40, 85, 55, 100, 70, 45, 90, 60, 35].map((h, i) => (
                            <span
                              key={i}
                              style={{ height: `${h}%`, animationDuration: `${600 + (i % 3) * 200}ms` }}
                              className="w-1 bg-rose-500 rounded-full animate-pulse"
                            />
                          ))}
                        </div>
                      </div>

                      {/* Right: Stop & Review button + Discard button */}
                      <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                        <button
                          type="button"
                          onClick={cancelVoiceRecording}
                          title="Discard recording"
                          className="px-2 sm:px-3 py-1.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 active:scale-95 text-rose-500 transition-all cursor-pointer flex items-center gap-1 text-xs font-black border border-rose-500/20"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Cancel</span>
                        </button>
                        <button
                          type="button"
                          onClick={stopVoiceRecordingToReview}
                          title="Pause & Review recording"
                          className="px-2 sm:px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 active:scale-95 text-[#facc15] transition-all cursor-pointer flex items-center gap-1 text-[11px] sm:text-xs font-black border border-yellow-500/30"
                        >
                          <Square className="w-3 h-3 sm:w-3.5 sm:h-3.5 fill-current" />
                          <span>Review</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className={`flex flex-1 min-w-0 items-end rounded-[24px] border py-1 pl-1.5 pr-1.5 transition-colors ${
                      isLight
                        ? 'border-slate-200/80 bg-[#f2f4f7] hover:bg-[#eef0f4] focus-within:border-amber-500/45 focus-within:bg-white'
                        : 'border-white/[0.07] bg-[#16191e] hover:border-white/15 focus-within:border-amber-500/35 focus-within:bg-[#171b21]'
                    }`}>
                      {/* Emoji Smile Button */}
                      <button
                        type="button"
                        onClick={() => {
                          setShowEmojiPicker((prev) => !prev)
                          setShowAttachmentTray(false)
                        }}
                        aria-expanded={showEmojiPicker}
                        aria-label="Choose emoji"
                        title="Choose emoji"
                        className={`mb-0.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center self-end rounded-full transition-colors active:scale-95 ${
                          showEmojiPicker
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : isLight
                              ? 'text-slate-500 hover:bg-slate-200/70 hover:text-amber-600'
                              : 'text-zinc-400 hover:bg-white/5 hover:text-amber-300'
                        }`}
                      >
                        <Smile className="w-[19px] h-[19px] stroke-[1.9]" />
                      </button>

                      {/* Auto-expanding Textarea */}
                      <textarea
                        ref={textareaRef}
                        data-chat-composer="true"
                        rows={1}
                        cols={1}
                        placeholder={mobileView === 'chat' ? "Message…" : (enterToSend ? "Type a message (Shift+Enter for new line)…" : "Type a message (Enter for new line)…")}
                        value={inputText}
                        enterKeyHint={enterToSend ? "send" : "enter"}
                        onSelect={e => trackMention(e.target)}
                        onFocus={e => {
                          setShowAttachmentTray(false)
                          trackMention(e.target)
                          if (typeof window !== 'undefined') {
                            window.scrollTo(0, 0)
                          }
                          syncVisualViewportRef.current?.()
                          focusViewportTimersRef.current.forEach((id) => clearTimeout(id))
                          focusViewportTimersRef.current = [80, 220, 380].map((delay) =>
                            setTimeout(() => {
                              if (typeof window !== 'undefined') {
                                window.scrollTo(0, 0)
                              }
                              syncVisualViewportRef.current?.()
                              if (mobileView === 'chat') {
                                scrollToBottom(false)
                              }
                            }, delay)
                          )
                        }}
                        onBlur={() => { stopTyping(activeRoomId); setMentionCaret(null) }}
                        onPaste={handlePaste}
                        onChange={(e) => {
                          const val = e.target.value
                          trackMention(e.target)
                          setInputText(val)
                          updateDraft(activeRoomId, val)
                          adjustTextareaHeight()
                          if (val.trim()) sendTyping(activeRoomId)
                          else stopTyping(activeRoomId)
                        }}
                        onKeyDown={(e) => {
                          if (e.nativeEvent.isComposing) return
                          if (mention && !e.shiftKey && ['Escape', 'ArrowDown', 'ArrowUp', 'Tab', 'Enter'].includes(e.key)) {
                            e.preventDefault()
                            e.stopPropagation()
                            if (e.key === 'Escape') setMentionCaret(null)
                            else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                              const n = mention.choices.length
                              setMentionIndex(i => (i + n + (e.key === 'ArrowDown' ? 1 : -1)) % n)
                            } else chooseMention(mention.choices[mentionIndex] || mention.choices[0])
                            return
                          }
                          if (e.key === 'Enter' && !e.shiftKey) {
                            if (enterToSend) {
                              e.preventDefault()
                              handleSendMessage(e)
                            }
                          }
                        }}
                        disabled={isTextComposerDisabled}
                        className={`flex-1 w-full min-w-0 px-2 py-1.5 sm:py-2 bg-transparent border-0 focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 no-focus-outline text-[14.5px] sm:text-sm font-medium resize-none overflow-x-hidden overflow-y-auto max-h-[120px] leading-relaxed ${
                          isLight ? 'text-slate-900 placeholder:text-slate-400' : 'text-white placeholder:text-zinc-400'
                        }`}
                      />

                      {/* Clear text button */}
                      {inputText && (
                        <button
                          type="button"
                          onClick={() => {
                            stopTyping(activeRoomId)
                            setInputText('')
                            updateDraft(activeRoomId, '')
                            adjustTextareaHeight()
                          }}
                          className={`p-1.5 rounded-full opacity-55 hover:opacity-100 transition-opacity shrink-0 self-end mb-1 cursor-pointer ${
                            isLight ? 'text-slate-500 hover:bg-slate-200/60' : 'text-zinc-400 hover:bg-white/10'
                          }`}
                          title="Clear text"
                          aria-label="Clear message text"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}

                      {/* Attachment Button Inside Input Pill */}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          const willOpen = !showAttachmentTray
                          if (willOpen && isKeyboardOpen) {
                            textareaRef.current?.blur()
                          }
                          setShowAttachmentTray(willOpen)
                          setShowEmojiPicker(false)
                          if (willOpen && messagesContainerRef.current) {
                            const el = messagesContainerRef.current
                            const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight
                            if (distFromBottom < 180) {
                              requestAnimationFrame(() => scrollToBottom(false))
                              setTimeout(() => scrollToBottom(false), 240)
                            }
                          }
                        }}
                        disabled={uploadingImage || isRecording || Boolean(voiceReview) || isComposerSendDisabled}
                        aria-expanded={showAttachmentTray}
                        aria-controls={attachmentTrayPresence.mounted ? 'chat-attachment-tray' : undefined}
                        aria-label={isBlockedConversation ? 'Unblock this user to attach files' : (e2eeSendBlock ? e2eeSendBlock.warning : 'Attach photo, video, document or audio')}
                        title={isBlockedConversation ? 'Unblock this user to attach files' : (e2eeSendBlock ? e2eeSendBlock.warning : 'Attach photo, video, document or audio')}
                        className={`mb-0.5 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center self-end rounded-full transition-colors active:scale-95 ${
                          showAttachmentTray
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-300'
                            : isLight
                              ? 'text-slate-500 hover:bg-slate-200/70 hover:text-amber-600'
                              : 'text-zinc-400 hover:bg-white/5 hover:text-amber-300'
                        }`}
                      >
                        {uploadingImage ? (
                          <div className={`w-4 h-4 border-2 border-t-transparent rounded-full animate-spin ${
                            isLight ? 'border-amber-600' : 'border-[#facc15]'
                          }`}></div>
                        ) : (
                          <Paperclip className="w-[18px] h-[18px] stroke-[1.9] -rotate-45" />
                        )}
                      </button>
                    </div>
                  )}

                  {isRecording && !isVoiceLocked && (
                    <div role="group" aria-label="Recording gestures" className="pointer-events-none absolute bottom-full right-0 z-30 mb-3 flex select-none items-center gap-1 rounded-full border border-black/10 bg-white p-1 text-xs font-semibold text-slate-600 shadow-md dark:border-white/10 dark:bg-zinc-800 dark:text-zinc-200">
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 ${voiceSlideX < -8 && -voiceSlideX / 80 >= -voiceSlideY / 55 ? 'bg-rose-100 text-rose-800 dark:bg-rose-900 dark:text-rose-100' : ''}`}>
                        <ChevronLeft className="size-4" /> Cancel
                      </span>
                      <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1.5 ${voiceSlideY < -8 && -voiceSlideY / 55 > -voiceSlideX / 80 ? 'bg-amber-200 text-amber-950' : ''}`}>
                        <ChevronUp className="size-4" /> Lock
                      </span>
                    </div>
                  )}

                  {/* Send / Mic / Stop Recording Action Button */}
                  {voiceReview ? (
                    <button
                      key="send-voice-review"
                      type="button"
                      onClick={sendReviewedVoiceNote}
                      title="Send voice note"
                      aria-label="Send voice note"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-md shadow-amber-500/20 transition-[background-color,transform,opacity] zoom-in-90 fade-in duration-150 hover:bg-amber-300 active:scale-95"
                    >
                      <Send className="h-[19px] w-[19px] ml-0.5" />
                    </button>
                  ) : isRecording ? (
                    <button
                      key="send-voice-live"
                      type="button"
                      onClick={() => {
                        if (!voiceTouchStartRef.current) stopVoiceRecording()
                      }}
                      title="Send immediately"
                      aria-label="Send voice note immediately"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-emerald-600 text-white shadow-md shadow-emerald-600/25 transition-[background-color,transform,opacity] zoom-in-90 fade-in duration-150 hover:bg-emerald-500 active:scale-95"
                    >
                      <Send className="w-[19px] h-[19px] ml-0.5" />
                    </button>
                  ) : inputText.trim() ? (
                    <button
                      key="send-text"
                      type="submit"
                      disabled={isTextComposerDisabled}
                      title={isHardE2eeBlock ? e2eeSendBlock.warning : 'Send message (Enter)'}
                      aria-label="Send message"
                      className="flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full bg-amber-400 text-[#171204] shadow-md shadow-amber-500/20 transition-[background-color,transform,opacity] zoom-in-90 fade-in duration-150 hover:bg-amber-300 active:scale-95 disabled:opacity-45 disabled:cursor-not-allowed"
                    >
                      <Send className="h-[19px] w-[19px] ml-0.5" />
                    </button>
                  ) : (
                    <button
                      key="record-voice"
                      type="button"
                      onClick={() => {
                        if (Date.now() - lastVoiceTouchEndAtRef.current < 600) return
                        setIsVoiceLocked(true)
                        startVoiceRecording()
                      }}
                      onPointerDown={handleMicPointerDown}
                      disabled={uploadingImage || isComposerSendDisabled}
                      title={e2eeSendBlock ? e2eeSendBlock.warning : 'Record voice note (Hold to speak, slide left to cancel, slide up to lock)'}
                      aria-label="Record voice note"
                      className={`touch-none flex h-11 w-11 shrink-0 animate-in cursor-pointer items-center justify-center rounded-full border transition-[background-color,border-color,color,transform,opacity] zoom-in-90 fade-in duration-150 active:scale-95 ${
                        isLight
                          ? 'border-slate-200/90 bg-white text-slate-600 shadow-xs hover:border-amber-300 hover:bg-amber-50 hover:text-amber-700'
                          : 'border-white/[0.08] bg-[#16191e] text-zinc-300 hover:border-amber-500/30 hover:text-amber-300'
                      }`}
                    >
                      <Mic className="w-5 h-5 stroke-[1.9]" />
                    </button>
                  )}
                </form>

                {/* ── DOCKED ATTACHMENT TRAY (Below composer, WhatsApp-style clean neutral sheet) ── */}
                {attachmentTrayPresence.mounted && (() => {
                  const showCapsule = featureFlags?.secret_capsule !== false
                  const showGroupPoll = Boolean(groupDetails && !activeGroupPostRestricted)
                  const showDirectPoll = Boolean(!groupDetails && activeConversation?.room_type === 'direct')
                  const groupPollFullLabel = groupDetails?.poll && !groupDetails.poll.closed ? 'View group poll' : 'Create poll'
                  const groupPollShortLabel = groupDetails?.poll && !groupDetails.poll.closed ? 'View poll' : 'Poll'
                  const withMusic = !isTeamSystemIdentity(activeConversation) && (featureFlags.music_share || featureFlags.music_listen)
                  const attachCount = 4 + (withMusic ? 1 : 0) + (showCapsule ? 1 : 0) + (showGroupPoll || showDirectPoll ? 1 : 0)
                  const gridColsClass = attachCount > 6 ? 'grid-cols-4 sm:grid-cols-7' : attachCount >= 6
                    ? 'grid-cols-3 sm:grid-cols-6'
                    : attachCount === 5
                      ? 'grid-cols-3 sm:grid-cols-5'
                      : 'grid-cols-4'
                  const tileCircleClass = isLight
                    ? 'w-12 h-12 sm:w-[50px] sm:h-[50px] rounded-full flex items-center justify-center bg-[#f2f4f7] border border-slate-200/80 group-hover:bg-[#e8ecf2] group-active:scale-95 transition-[transform,background-color,border-color]'
                    : 'w-12 h-12 sm:w-[50px] sm:h-[50px] rounded-full flex items-center justify-center bg-white/[0.05] border border-white/[0.08] group-hover:bg-white/[0.1] group-hover:border-white/[0.14] group-active:scale-95 transition-[transform,background-color,border-color]'
                  const tileLabelClass = `text-[11.5px] font-medium leading-tight tracking-normal ${isLight ? 'text-slate-600' : 'text-zinc-300/90'}`

                  return (
                    <div
                      id="chat-attachment-tray"
                      role="region"
                      aria-label="Attachment options"
                      className={`grid ${attachmentTrayPresence.isClosing ? 'animate-tray-collapse pointer-events-none' : 'animate-tray-expand'}`}
                    >
                      <div className="min-h-0 overflow-hidden">
                        <div className={`mt-2.5 pt-3.5 pb-1.5 sm:pt-4 sm:pb-2 border-t ${isLight ? 'border-slate-200/80' : 'border-white/[0.06]'}`}>
                          <div className={`max-w-4xl mx-auto grid ${gridColsClass} gap-x-2 gap-y-3.5 sm:gap-3 px-1 sm:px-2`}>
                            {withMusic && (
                              <button type="button" className="flex flex-col items-center gap-1.5 py-0.5 group" onClick={() => {
                                setShowAttachmentTray(false)
                                openMusic('chat', { roomId: activeRoomId })
                              }}>
                                <span className={tileCircleClass}><Music size={20} /></span>
                                <span className={tileLabelClass}>Vibe</span>
                              </button>
                            )}
                            {/* Option 1: Gallery (Photos & Videos) */}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                pauseBlurShield(8000)
                                if (fileInputRef.current) {
                                  fileInputRef.current.accept = 'image/*,video/*'
                                  fileInputRef.current.click()
                                }
                                setShowAttachmentTray(false)
                              }}
                              className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                            >
                              <span className={tileCircleClass}>
                                <ImageIcon className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-indigo-600' : 'text-indigo-300/85'}`} />
                              </span>
                              <span className={tileLabelClass}>Gallery</span>
                            </button>

                            {/* Option 2: Documents (PDF) */}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                pauseBlurShield(8000)
                                if (fileInputRef.current) {
                                  fileInputRef.current.accept = '.pdf,application/pdf'
                                  fileInputRef.current.click()
                                }
                                setShowAttachmentTray(false)
                              }}
                              className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                            >
                              <span className={tileCircleClass}>
                                <FileText className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-sky-600' : 'text-sky-300/85'}`} />
                              </span>
                              <span className={tileLabelClass}>Document</span>
                            </button>

                            {/* Option 3: Music (in-app list; device file picker inside the menu) */}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setShowAttachmentTray(false)
                                openMusic('chat', { roomId: activeRoomId, onDeviceAudio: handleDeviceAudioPick })
                              }}
                              title="Music"
                              className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                            >
                              <span className={tileCircleClass}>
                                <Music className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-emerald-600' : 'text-emerald-300/85'}`} />
                              </span>
                              <span className={tileLabelClass}>Music</span>
                            </button>

                            {/* Option 4: Location (current / live sharing) */}
                            <button
                              type="button"
                              onClick={() => {
                                triggerHaptic('light')
                                setShowAttachmentTray(false)
                                setShowLocationSheet(true)
                              }}
                              className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                            >
                              <span className={tileCircleClass}>
                                <MapPin className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-rose-600' : 'text-rose-300/85'}`} />
                              </span>
                              <span className={tileLabelClass}>Location</span>
                            </button>

                            {/* Option 5: Secret Message Capsule (Order 2 MVP) */}
                            {showCapsule && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setShowAttachmentTray(false)
                                  openCapsuleModal('compose')
                                }}
                                className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                              >
                                <span className={tileCircleClass}>
                                  <Hourglass className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-amber-600' : 'text-amber-300/90'}`} />
                                </span>
                                <span className={tileLabelClass}>Capsule</span>
                              </button>
                            )}

                            {/* Option 6: Poll (Group or Direct) */}
                            {showGroupPoll && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  openGroupPollSheet(groupDetails.poll && !groupDetails.poll.closed ? 'view' : 'create')
                                }}
                                aria-label={groupPollFullLabel}
                                title={groupPollFullLabel}
                                className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                              >
                                <span className={tileCircleClass}>
                                  <ChartNoAxesColumn className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-teal-700' : 'text-teal-300/85'}`} />
                                </span>
                                <span className={tileLabelClass}>{groupPollShortLabel}</span>
                              </button>
                            )}
                            {showDirectPoll && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  openDirectPollSheet('create')
                                }}
                                aria-label="Poll"
                                title="Poll"
                                className="flex flex-col items-center gap-1.5 py-0.5 group cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/60 rounded-2xl"
                              >
                                <span className={tileCircleClass}>
                                  <ChartNoAxesColumn className={`w-[21px] h-[21px] stroke-[1.7] ${isLight ? 'text-teal-700' : 'text-teal-300/85'}`} />
                                </span>
                                <span className={tileLabelClass}>Poll</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                })()}
              </footer>
            </>
          ) : (!conversationsLoaded ? (
            <div className={`flex flex-1 flex-col items-center justify-center p-6 text-center ${
              isLight ? 'bg-[#f8f9fb]' : 'bg-[#0b0d10]'
            }`}>
              <div className={`h-8 w-8 animate-spin rounded-full border-2 border-t-transparent ${
                isLight ? 'border-slate-300 border-t-amber-600' : 'border-white/15 border-t-amber-400'
              }`} />
              <p className={`mt-3 text-xs font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                Loading your chats…
              </p>
            </div>
          ) : (
            /* Empty State Hero on Desktop / Wide screens (WhatsApp Web style) */
            <div className={`flex flex-1 select-none flex-col items-center justify-center p-6 text-center ${
              isLight ? 'bg-[#f8f9fb]' : 'bg-[#0b0d10]'
            }`}>
              <div className={`mb-5 flex h-16 w-16 items-center justify-center overflow-hidden rounded-2xl border p-1.5 ${
                isLight 
                  ? 'border-[#e4e7ec] bg-white shadow-sm' 
                  : 'border-white/[0.07] bg-[#14171b]'
              }`}>
                <img
                  src={officialChatLogo || '/logo192.png'}
                  alt={chatBrandName || "JDLX Chat"}
                  className="h-full w-full rounded-xl object-contain"
                />
              </div>
              <h2 className={`mb-2 text-xl font-semibold tracking-tight sm:text-2xl ${
                isLight ? 'text-slate-900' : 'text-white'
              }`}>
                {chatBrandName}
              </h2>
              <p className={`mb-6 max-w-sm text-[13px] leading-relaxed ${
                isLight ? 'text-slate-600' : 'text-zinc-400'
              }`}>
                Select a conversation to continue, or start a new private chat with a friend.
              </p>
              <div className="flex flex-wrap items-center justify-center gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowAddFriendModal(true)
                    setFriendModalTab('search')
                  }}
                  className="ui-btn ui-btn-primary text-xs"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>Add friend by @username</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setShowAddFriendModal(true)
                    setFriendModalTab('invite')
                  }}
                  className="ui-btn ui-btn-secondary text-xs"
                >
                  <Share2 className="h-4 w-4" />
                  <span>Invite friends</span>
                </button>
              </div>
              <div className={`mt-8 flex items-center gap-1.5 text-[11px] font-medium ${isLight ? 'text-emerald-700' : 'text-emerald-400'}`}>
                <Lock className="h-3.5 w-3.5" />
                <span>Encrypted private messaging</span>
              </div>
            </div>
          ))}
        </main>
      </div>

      {/* ── ADD FRIEND & GLOBAL SEARCH MODAL (WhatsApp User Discovery) ── */}
      {addFriendModalPresence.mounted && (
        <div 
          onClick={() => {
            setShowAddFriendModal(false)
            setGlobalSearchQuery('')
            setGlobalSearchResults([])
          }}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4 ${backdropMotionClass(addFriendModalPresence.isClosing)}`}
        >
          <div 
            onClick={(e) => e.stopPropagation()}
            ref={addFriendDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Add friend"
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b p-5 sm:p-6 shadow-2xl flex flex-col space-y-4 max-h-[88dvh] overflow-hidden pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${sheetModalMotionClass(addFriendModalPresence.isClosing, 'sm')} ${
              isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-[#f4f4f5]'
            }`}
          >
            <SheetGrabHandle onDismiss={() => {
              setShowAddFriendModal(false)
              setGlobalSearchQuery('')
              setGlobalSearchResults([])
            }} />

            {/* Modal Header */}
            <div className={`flex items-center justify-between pb-3 border-b ${
              isLight ? 'border-slate-200' : 'border-white/[0.07]'
            }`}>
              <div className="flex items-center gap-2">
                <UserPlus className={`w-5 h-5 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                <h3 className={`font-semibold text-sm ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  Add Friends &amp; Connect
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowAddFriendModal(false)
                  setGlobalSearchQuery('')
                  setGlobalSearchResults([])
                }}
                aria-label="Close add friend dialog"
                className="ui-icon-btn h-9 w-9"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {/* Segmented Tab Bar */}
            <div
              role="tablist"
              aria-label="Add friend options"
              className={`grid grid-cols-4 gap-1 rounded-lg p-1 text-xs font-medium ${
                isLight ? 'bg-slate-100 text-slate-600' : 'bg-white/[0.05] text-zinc-400'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('search')
                }}
                role="tab"
                aria-selected={friendModalTab === 'search'}
                className={`cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'search'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Find
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('contacts')
                }}
                role="tab"
                aria-selected={friendModalTab === 'contacts'}
                className={`relative cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'contacts'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>Contacts</span>
                {unconnectedContactSuggestions.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-emerald-500 text-white font-black">
                    {unconnectedContactSuggestions.length}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('requests')
                }}
                role="tab"
                aria-selected={friendModalTab === 'requests'}
                className={`relative cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'requests'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <span>Requests</span>
                {pendingRequestsCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full text-[9px] bg-rose-500 text-white font-black">
                    {pendingRequestsCount}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setFriendModalTab('invite')
                }}
                role="tab"
                aria-selected={friendModalTab === 'invite'}
                className={`cursor-pointer rounded-md py-1.5 transition-all ${
                  friendModalTab === 'invite'
                    ? isLight ? 'bg-white font-semibold text-slate-900 shadow-sm' : 'bg-white/[0.1] font-semibold text-white'
                    : 'hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                Invite
              </button>
            </div>

            {/* TAB 1: GLOBAL USER SEARCH */}
            {friendModalTab === 'search' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-3">
                <form onSubmit={handleGlobalSearch} className="flex items-center gap-2">
                  <div className="relative flex-1 flex items-center">
                    <span className={`pointer-events-none absolute inset-y-0 left-3.5 flex select-none items-center text-xs font-semibold ${
                      isLight ? 'text-amber-700' : 'text-amber-400'
                    }`}>@</span>
                    <input
                      type="text"
                      placeholder="@username, name, email or phone"
                      value={globalSearchQuery}
                      onChange={(e) => setGlobalSearchQuery(e.target.value)}
                      aria-label="Search people by username, name, email or phone"
                      className="ui-input h-10 rounded-xl pl-8 pr-9 text-xs"
                    />
                    {searchingGlobal ? (
                      <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-amber-500" />
                    ) : globalSearchQuery ? (
                      <button
                        type="button"
                        onClick={() => {
                          setGlobalSearchQuery('')
                          setGlobalSearchResults([])
                        }}
                        title="Clear search"
                        className="absolute right-2 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-md text-zinc-400 transition-colors hover:bg-black/10 hover:text-zinc-600 dark:hover:bg-white/10 dark:hover:text-zinc-200 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                  </div>
                  <button
                    type="submit"
                    disabled={searchingGlobal || !globalSearchQuery.trim()}
                    className="ui-btn ui-btn-primary h-10 shrink-0 rounded-xl px-4 text-xs"
                  >
                    {searchingGlobal ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>Searching</span>
                      </>
                    ) : (
                      'Search'
                    )}
                  </button>
                </form>

                {/* Results list */}
                <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-1 max-h-[50dvh] sm:max-h-72">
                  {searchingGlobal && globalSearchResults.length === 0 ? (
                    <div className="py-8 text-center space-y-2">
                      <Loader2 className="w-6 h-6 animate-spin mx-auto text-amber-500" />
                      <p className={`text-xs ${isLight ? 'text-slate-400' : 'text-[#71717a]'}`}>
                        Searching for users matching &ldquo;{globalSearchQuery}&rdquo;...
                      </p>
                    </div>
                  ) : globalSearchResults.length === 0 ? (
                    isSearchingOwnPhone ? (
                      <div className={`p-4 rounded-2xl border text-center space-y-1.5 ${
                        isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                      }`}>
                        <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                          {formatIndianPhoneDisplay(searchedPhoneCandidate)}
                        </div>
                        <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          This is your own registered mobile number (@{chatUser?.username}).
                        </p>
                      </div>
                    ) : searchedPhoneCandidate ? (
                      <div className={`p-3.5 rounded-2xl border space-y-3 ${
                        isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-yellow-500/[0.06] border-yellow-500/20'
                      }`}>
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                              isLight ? 'bg-amber-100 text-amber-700' : 'bg-yellow-500/20 text-[#facc15]'
                            }`}>
                              <Phone className="w-4 h-4" />
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-black truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {formatIndianPhoneDisplay(searchedPhoneCandidate)}
                              </div>
                              <div className={`text-[10px] font-medium ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                                Not registered on {chatBrandName} yet
                              </div>
                            </div>
                          </div>
                          <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider shrink-0 ${
                            isLight ? 'bg-amber-200/70 text-amber-900' : 'bg-yellow-500/20 text-[#facc15]'
                          }`}>
                            Invite
                          </span>
                        </div>
                        <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                          Invite this friend via SMS or WhatsApp so they can join with their mobile number and connect with you directly.
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => handleInvitePhoneViaSms(searchedPhoneCandidate)}
                            className={`py-2 px-3 rounded-xl border font-black text-[11px] flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all ${
                              isLight
                                ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                                : 'bg-[#18181b] border-white/15 text-white hover:bg-[#27272a]'
                            }`}
                          >
                            <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                            <span>Invite by SMS</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleInvitePhoneViaWhatsapp(searchedPhoneCandidate)}
                            className="py-2 px-3 rounded-xl bg-emerald-600 text-white font-black text-[11px] hover:bg-emerald-700 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition-all shadow-sm"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </button>
                        </div>
                      </div>
                    ) : !globalSearchQuery.trim() && contactSuggestions && contactSuggestions.length > 0 ? (() => {
                      const statusRank = { pending_received: 0, none: 1, pending_sent: 2, friends: 3 }
                      const prioritizedContacts = [...contactSuggestions].sort((a, b) => (
                        (statusRank[a.friend_status] ?? 1) - (statusRank[b.friend_status] ?? 1)
                      ))
                      const previewContacts = prioritizedContacts.slice(0, 5)
                      const remainingCount = Math.max(0, contactSuggestions.length - previewContacts.length)
                      const unconnectedCount = unconnectedContactSuggestions.length

                      return (
                        <div className="space-y-2.5">
                          {/* Contacts on JDLX Chat summary card (moved from chat list) */}
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              setFriendModalTab('contacts')
                            }}
                            className={`w-full rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition active:scale-[0.99] cursor-pointer ${
                              isLight
                                ? 'border-emerald-200/80 bg-emerald-50/80 hover:bg-emerald-50'
                                : 'border-emerald-500/20 bg-emerald-500/[0.08] hover:bg-emerald-500/[0.12]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${
                                isLight ? 'bg-emerald-500/15 text-emerald-700' : 'bg-emerald-500/20 text-emerald-400'
                              }`}>
                                <Users className="h-4 w-4" />
                              </span>
                              <div className="min-w-0">
                                <p className={`text-[12.5px] font-bold leading-tight truncate ${
                                  isLight ? 'text-emerald-950' : 'text-emerald-100'
                                }`}>
                                  {unconnectedCount > 0
                                    ? `${unconnectedCount} contact${unconnectedCount > 1 ? 's' : ''} using ${chatBrandName}`
                                    : `Contacts on ${chatBrandName}`}
                                </p>
                                <p className={`text-[11px] leading-snug truncate ${
                                  isLight ? 'text-emerald-800/75' : 'text-emerald-300/75'
                                }`}>
                                  {unconnectedCount > 0
                                    ? 'From your phonebook · tap to manage'
                                    : 'All matched contacts are connected'}
                                </p>
                              </div>
                            </div>
                            <span className={`inline-flex items-center gap-0.5 shrink-0 rounded-full px-2.5 py-1 text-[10.5px] font-bold ${
                              isLight ? 'bg-white text-emerald-700 shadow-xs border border-emerald-200/70' : 'bg-emerald-500/20 text-emerald-300'
                            }`}>
                              <span>See all</span>
                              <ChevronRight className="h-3 w-3" />
                            </span>
                          </button>

                          {/* Clean grouped contact list */}
                          <div className={`rounded-2xl border overflow-hidden divide-y ${
                            isLight
                              ? 'border-slate-200/90 bg-slate-50/70 divide-slate-200/70'
                              : 'border-white/[0.08] bg-white/[0.025] divide-white/[0.06]'
                          }`}>
                            {previewContacts.map((u) => {
                              const isFriend = u.friend_status === 'friends'
                              const isPendingSent = u.friend_status === 'pending_sent'
                              const isPendingRecv = u.friend_status === 'pending_received'
                              const isActionBusy = requestActionLoading === u.id
                              const isRecvBusy = requestActionLoading === u.friend_request_id
                              const displayName = u.contact_name || u.name || 'User'
                              return (
                                <div
                                  key={`sugg-preview-${u.id}`}
                                  className={`px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors ${
                                    isLight ? 'hover:bg-slate-100/80' : 'hover:bg-white/[0.04]'
                                  }`}
                                >
                                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                    <div className="relative shrink-0">
                                      <div className={`w-9 h-9 rounded-full overflow-hidden font-bold text-xs flex items-center justify-center border ${
                                        isLight
                                          ? 'bg-emerald-100 text-emerald-700 border-emerald-200/90'
                                          : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/25'
                                      }`}>
                                        <AvatarImage
                                          src={u.profile_image}
                                          className="w-full h-full object-cover rounded-full"
                                          fallback={displayName[0].toUpperCase()}
                                        />
                                      </div>
                                      {u.is_online && (
                                        <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 ${
                                          isLight ? 'border-slate-50' : 'border-[#121418]'
                                        }`} />
                                      )}
                                    </div>
                                    <div className="min-w-0">
                                      <div className={`text-[13px] font-semibold leading-tight truncate ${
                                        isLight ? 'text-slate-900' : 'text-zinc-100'
                                      }`}>
                                        {displayName}
                                      </div>
                                      <div className={`text-[11px] truncate mt-0.5 ${
                                        isLight ? 'text-slate-500' : 'text-zinc-400'
                                      }`}>
                                        @{u.username}
                                      </div>
                                    </div>
                                  </div>
                                  <div className="shrink-0">
                                    {isFriend ? (
                                      <button
                                        type="button"
                                        onClick={() => handleDirectChatStart(u)}
                                        className="min-h-8 px-3 rounded-full bg-[#facc15] hover:bg-yellow-300 text-[#171204] text-[11px] font-bold cursor-pointer active:scale-95 transition"
                                      >
                                        Message
                                      </button>
                                    ) : isPendingSent ? (
                                      <span className={`inline-flex items-center min-h-8 px-3 rounded-full text-[11px] font-semibold border ${
                                        isLight
                                          ? 'bg-white text-slate-500 border-slate-200'
                                          : 'bg-white/[0.06] text-zinc-400 border-white/[0.08]'
                                      }`}>
                                        Sent
                                      </span>
                                    ) : isPendingRecv ? (
                                      <button
                                        type="button"
                                        disabled={isRecvBusy}
                                        onClick={() => handleRespondRequest(u.friend_request_id, 'accept')}
                                        className="min-h-8 px-3 rounded-full bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-bold cursor-pointer active:scale-95 transition disabled:opacity-60"
                                      >
                                        {isRecvBusy ? '…' : 'Accept'}
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        disabled={isActionBusy}
                                        onClick={() => handleSendFriendRequest(u)}
                                        className={`min-h-8 px-3 rounded-full border text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer active:scale-95 transition disabled:opacity-60 ${
                                          isLight
                                            ? 'bg-amber-100 hover:bg-amber-200/80 text-amber-900 border-amber-300/80'
                                            : 'bg-[#facc15]/12 hover:bg-[#facc15]/20 text-[#facc15] border-[#facc15]/30'
                                        }`}
                                      >
                                        <UserPlus className="w-3 h-3" />
                                        <span>{isActionBusy ? '…' : 'Add'}</span>
                                      </button>
                                    )}
                                  </div>
                                </div>
                              )
                            })}
                            {remainingCount > 0 && (
                              <button
                                type="button"
                                onClick={() => {
                                  triggerHaptic('light')
                                  setFriendModalTab('contacts')
                                }}
                                className={`w-full py-2.5 text-[11.5px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                                  isLight
                                    ? 'text-amber-700 hover:bg-amber-50/70'
                                    : 'text-[#facc15] hover:bg-white/[0.04]'
                                }`}
                              >
                                <span>View {remainingCount} more contact{remainingCount > 1 ? 's' : ''}</span>
                                <ChevronRight className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })() : (
                      <div className="py-8 text-center space-y-2">
                        <p className={`text-xs ${isLight ? 'text-slate-400' : 'text-[#71717a]'}`}>
                          {globalSearchQuery ? 'No users found matching that query.' : 'Type @username, name, or a 10-digit mobile number to find or invite anyone.'}
                        </p>
                        {globalSearchQuery && (
                          <button
                            type="button"
                            onClick={() => setFriendModalTab('invite')}
                            className={`text-xs font-bold underline cursor-pointer ${
                              isLight ? 'text-amber-700' : 'text-[#facc15]'
                            }`}
                          >
                            Invite this friend to {chatBrandName} →
                          </button>
                        )}
                      </div>
                    )
                  ) : (
                    globalSearchResults.map((u) => {
                      const isFriend = u.friend_status === 'friends'
                      const isPendingSent = u.friend_status === 'pending_sent'
                      const isPendingRecv = u.friend_status === 'pending_received'
                      const isActionBusy = requestActionLoading === u.id

                      return (
                        <div
                          key={u.id}
                          className={`p-3 rounded-2xl border flex items-center justify-between gap-3 ${
                            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-9 h-9 rounded-xl overflow-hidden font-black text-xs flex items-center justify-center shrink-0 border ${
                              isLight 
                                ? 'bg-amber-100 text-amber-700 border-amber-300' 
                                : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                            }`}>
                              <AvatarImage
                                src={u.profile_image}
                                className="w-full h-full object-cover rounded-xl"
                                fallback={u.name?.[0]?.toUpperCase() || 'U'}
                              />
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-bold truncate ${
                                isLight ? 'text-slate-900' : 'text-white'
                              }`}>
                                {u.name}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${
                                isLight ? 'text-amber-700' : 'text-[#facc15]'
                              }`}>
                                @{u.username || `user_${u.id}`}
                              </div>
                            </div>
                          </div>

                          {/* Action Button */}
                          <div className="shrink-0">
                            {isFriend ? (
                              <button type="button"
                                onClick={() => handleDirectChatStart(u)}
                                className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                              >
                                Message
                              </button>
                            ) : isPendingSent ? (
                              <span className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border ${
                                isLight ? 'bg-slate-200 text-slate-600 border-slate-300' : 'bg-[#27272a] text-zinc-300 border-[#3f3f46]'
                              }`}>
                                Request Sent
                              </span>
                            ) : isPendingRecv ? (
                              <button type="button"
                                disabled={requestActionLoading === u.friend_request_id}
                                onClick={() => handleRespondRequest(u.friend_request_id, 'accept')}
                                className="px-3 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-1 min-w-[64px]"
                              >
                                {requestActionLoading === u.friend_request_id ? (
                                  <>
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    <span>…</span>
                                  </>
                                ) : 'Accept'}
                              </button>
                            ) : (
                              <button type="button"
                                disabled={isActionBusy}
                                onClick={() => handleSendFriendRequest(u)}
                                className={`px-3 py-1.5 rounded-xl border text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all ${
                                  isLight 
                                    ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300' 
                                    : 'bg-yellow-500/10 hover:bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                                }`}
                              >
                                <UserPlus className="w-3 h-3" />
                                <span>{isActionBusy ? '...' : 'Add Friend'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })
                  )}
                </div>
              </div>
            )}

            {/* TAB 2: CONTACT SUGGESTIONS & PHONEBOOK INVITES */}
            {friendModalTab === 'contacts' && (
              <div className="flex-1 flex flex-col min-h-0 space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 w-3.5 h-3.5 ${
                      isLight ? 'text-slate-400' : 'text-zinc-500'
                    }`} />
                    <input
                      type="text"
                      placeholder="Filter contacts by name or number..."
                      value={contactsTabFilter}
                      onChange={(e) => setContactsTabFilter(e.target.value)}
                      className="ui-input pl-8 pr-3 text-xs"
                    />
                  </div>
                  <button
                    type="button"
                    disabled={contactsSyncing}
                    onClick={() => handleSyncContactsAction({ requestPermission: true })}
                    className="ui-btn ui-btn-primary h-10 shrink-0 px-3 text-xs flex items-center gap-1.5"
                    title="Sync device contacts"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${contactsSyncing ? 'animate-spin' : ''}`} />
                    <span>{isCapacitorNative() ? 'Sync' : isWebContactPickerSupported() ? 'Pick' : 'Refresh'}</span>
                  </button>
                </div>

                <div className="flex-1 min-h-0 overflow-y-auto space-y-3 pr-1 max-h-[50dvh] sm:max-h-72">
                  {isCapacitorNative() && contactsPermission !== 'granted' ? (
                    <div className={`p-4 rounded-2xl border text-center space-y-2.5 ${
                      isLight ? 'bg-amber-50/70 border-amber-200' : 'bg-yellow-500/[0.06] border-yellow-500/20'
                    }`}>
                      <Users className={`w-7 h-7 mx-auto ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`} />
                      <div className={`text-xs font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                        Find friends from your phonebook
                      </div>
                      <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                        Allow Contacts permission to see which friends are already on {chatBrandName} and invite others via SMS or WhatsApp.
                      </p>
                      <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                        <button
                          type="button"
                          disabled={contactsSyncing}
                          onClick={() => handleSyncContactsAction({ requestPermission: true })}
                          className="ui-btn ui-btn-primary px-4 py-2 text-xs"
                        >
                          {contactsSyncing ? 'Checking…' : 'Allow Contacts'}
                        </button>
                        {contactsPermission === 'denied' && (
                          <button
                            type="button"
                            onClick={() => openNativeAppSettings()}
                            className="ui-btn ui-btn-secondary px-3 py-2 text-xs"
                          >
                            Open App Settings
                          </button>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {(!filteredContactSuggestions.length && !filteredUnregisteredContacts.length) && (contactsPermission === 'granted' || !isCapacitorNative()) ? (
                    <div className={`p-4 rounded-2xl border text-center space-y-2 ${
                      isLight ? 'bg-slate-50 border-slate-200 text-slate-600' : 'bg-[#18181b] border-white/[0.07] text-zinc-400'
                    }`}>
                      <p className="text-xs font-medium">
                        {contactsTabFilter.trim()
                          ? 'No contacts match that filter.'
                          : isCapacitorNative()
                            ? 'Tap Sync above to scan your phonebook for friends using JDLX Chat.'
                            : isWebContactPickerSupported()
                              ? 'Tap Pick above to check which of your contacts use JDLX Chat.'
                              : 'Sync phonebook contacts automatically in the JDLX Chat Android app, or search any 10-digit number in the Find tab to connect or invite.'}
                      </p>
                    </div>
                  ) : null}

                  {filteredContactSuggestions.length > 0 && (
                    <div className="space-y-1.5">
                      <h4 className={`text-[10px] font-black uppercase tracking-wider px-0.5 ${
                        isLight ? 'text-emerald-700' : 'text-emerald-400'
                      }`}>
                        Using {chatBrandName} ({filteredContactSuggestions.length})
                      </h4>
                      {filteredContactSuggestions.map((u) => {
                        const isFriend = u.friend_status === 'friends'
                        const isPendingSent = u.friend_status === 'pending_sent'
                        const isPendingRecv = u.friend_status === 'pending_received'
                        const isActionBusy = requestActionLoading === u.id
                        return (
                          <div
                            key={`contact-reg-${u.id}`}
                            className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2.5 ${
                              isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                            }`}
                          >
                            <div className="flex items-center gap-2.5 min-w-0 flex-1">
                              <div className="relative shrink-0">
                                <div className={`w-9 h-9 rounded-xl overflow-hidden font-black text-xs flex items-center justify-center border ${
                                  isLight ? 'bg-emerald-100 text-emerald-700 border-emerald-300' : 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30'
                                }`}>
                                  <AvatarImage
                                    src={u.profile_image}
                                    className="w-full h-full object-cover rounded-xl"
                                    fallback={(u.contact_name || u.name || 'U')[0].toUpperCase()}
                                  />
                                </div>
                                {u.is_online && (
                                  <span className="absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#18181b]" />
                                )}
                              </div>
                              <div className="min-w-0">
                                <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                  {u.contact_name || u.name}
                                </div>
                                <div className={`text-[10px] font-mono truncate ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                                  @{u.username}
                                  {u.name && u.contact_name && u.name.toLowerCase() !== u.contact_name.toLowerCase() ? ` · ${u.name}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="shrink-0">
                              {isFriend ? (
                                <button
                                  type="button"
                                  onClick={() => handleDirectChatStart(u)}
                                  className="px-3 py-1.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                                >
                                  Message
                                </button>
                              ) : isPendingSent ? (
                                <span className={`px-2.5 py-1 rounded-xl text-[10px] font-bold border ${
                                  isLight ? 'bg-slate-200 text-slate-600 border-slate-300' : 'bg-[#27272a] text-zinc-300 border-[#3f3f46]'
                                }`}>
                                  Request Sent
                                </span>
                              ) : isPendingRecv ? (
                                <button
                                  type="button"
                                  disabled={requestActionLoading === u.friend_request_id}
                                  onClick={() => handleRespondRequest(u.friend_request_id, 'accept')}
                                  className="px-3 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                                >
                                  Accept
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isActionBusy}
                                  onClick={() => handleSendFriendRequest(u)}
                                  className={`px-3 py-1.5 rounded-xl border text-[11px] font-black flex items-center gap-1 cursor-pointer active:scale-95 transition-all ${
                                    isLight
                                      ? 'bg-amber-100 hover:bg-amber-200 text-amber-800 border-amber-300'
                                      : 'bg-yellow-500/10 hover:bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                                  }`}
                                >
                                  <UserPlus className="w-3 h-3" />
                                  <span>{isActionBusy ? '...' : 'Add Friend'}</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}

                  {filteredUnregisteredContacts.length > 0 && (
                    <div className="space-y-1.5 pt-1">
                      <h4 className={`text-[10px] font-black uppercase tracking-wider px-0.5 ${
                        isLight ? 'text-slate-500' : 'text-zinc-400'
                      }`}>
                        Invite to {chatBrandName} ({filteredUnregisteredContacts.length})
                      </h4>
                      {filteredUnregisteredContacts.slice(0, 80).map((c) => (
                        <div
                          key={`contact-unreg-${c.phone}`}
                          className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 ${
                            isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div className={`w-8 h-8 rounded-xl font-bold text-xs flex items-center justify-center shrink-0 ${
                              isLight ? 'bg-slate-200 text-slate-600' : 'bg-white/[0.06] text-zinc-300'
                            }`}>
                              {(c.contact_name || '#')[0].toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <div className={`text-xs font-bold truncate ${isLight ? 'text-slate-900' : 'text-white'}`}>
                                {c.contact_name || formatIndianPhoneDisplay(c.phone)}
                              </div>
                              <div className={`text-[10px] font-mono truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                                {formatIndianPhoneDisplay(c.phone)}
                              </div>
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleInvitePhoneViaSms(c.phone, c.contact_name)}
                              title="Invite via SMS"
                              className={`px-2 py-1 rounded-xl border text-[10px] font-black cursor-pointer active:scale-95 transition-all ${
                                isLight
                                  ? 'bg-white border-slate-300 text-slate-700 hover:bg-slate-100'
                                  : 'bg-[#27272a] border-[#3f3f46] text-zinc-200 hover:bg-[#3f3f46]'
                              }`}
                            >
                              SMS
                            </button>
                            <button
                              type="button"
                              onClick={() => handleInvitePhoneViaWhatsapp(c.phone, c.contact_name)}
                              title="Invite via WhatsApp"
                              className="px-2 py-1 rounded-xl bg-emerald-600 text-white text-[10px] font-black hover:bg-emerald-700 cursor-pointer active:scale-95 transition-all"
                            >
                              WhatsApp
                            </button>
                          </div>
                        </div>
                      ))}
                      {filteredUnregisteredContacts.length > 80 && (
                        <p className={`text-[10px] text-center py-1 ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
                          Showing 80 of {filteredUnregisteredContacts.length} — use search above to find anyone
                        </p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: FRIEND REQUESTS */}
            {friendModalTab === 'requests' && (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-3 max-h-[52dvh] sm:max-h-72 pr-1">
                <div>
                  <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}>
                    Incoming Requests ({incomingRequests.length})
                  </h4>
                  {(!incomingRequests || incomingRequests.length === 0) ? (
                    <div className={`p-4 rounded-2xl border text-center text-xs ${
                      isLight ? 'bg-slate-50 border-slate-200 text-slate-500' : 'bg-[#18181b] border-white/[0.07] text-zinc-400'
                    }`}>
                      No incoming friend requests.
                    </div>
                  ) : (
                    (incomingRequests || []).map((req) => (
                      <div
                        key={req.request_id}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 mb-2 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0 flex-1">
                          <div className={`w-9 h-9 rounded-xl font-black text-xs flex items-center justify-center shrink-0 border ${
                            isLight ? 'bg-amber-100 text-amber-700 border-amber-300' : 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                          }`}>
                            {req.name?.[0]?.toUpperCase() || 'U'}
                          </div>
                          <div className="min-w-0">
                            <div className={`text-xs font-bold truncate ${
                              isLight ? 'text-slate-900' : 'text-white'
                            }`}>
                              {req.name}
                            </div>
                            <div className={`text-[10px] font-mono truncate ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`}>
                              @{req.username}
                            </div>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button type="button"
                            disabled={requestActionLoading === req.request_id}
                            onClick={() => handleRespondRequest(req.request_id, 'accept')}
                            className="px-2.5 py-1.5 rounded-xl bg-emerald-500 text-white text-[11px] font-black active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait flex items-center justify-center gap-1 min-w-[64px]"
                          >
                            {requestActionLoading === req.request_id ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>Accepting…</span>
                              </>
                            ) : 'Accept'}
                          </button>
                          <button type="button"
                            disabled={requestActionLoading === req.request_id}
                            onClick={() => handleRespondRequest(req.request_id, 'decline')}
                            className={`px-2 py-1.5 rounded-xl border text-[11px] font-medium active:scale-95 transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                              isLight ? 'bg-white border-slate-200 text-slate-600' : 'bg-[#27272a] border-[#3f3f46] text-zinc-300 hover:text-white'
                            }`}
                          >
                            {requestActionLoading === req.request_id ? '…' : 'Decline'}
                          </button>
                        </div>
                      </div>
                    ))
                  )}
                </div>

                {outgoingRequests && outgoingRequests.length > 0 && (
                  <div>
                    <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}>
                      Sent Requests ({outgoingRequests.length})
                    </h4>
                    {(outgoingRequests || []).map((req) => (
                      <div
                        key={req.request_id}
                        className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 mb-1.5 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className={`text-xs font-bold truncate ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          @{req.username}
                        </div>
                        <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                          isLight ? 'bg-slate-200 text-slate-600' : 'bg-[#27272a] text-zinc-300'
                        }`}>
                          Pending
                        </span>
                      </div>
                    ))}
                  </div>
                )}

                {friends && friends.length > 0 && (
                  <div className={`pt-2 border-t ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
                    <h4 className={`text-xs font-black uppercase tracking-wider mb-2 ${
                      isLight ? 'text-slate-900' : 'text-white'
                    }`}>
                      Connected Friends ({friends.length})
                    </h4>
                    {(friends || []).map((fr) => (
                      <div
                        key={fr.friend_id}
                        className={`p-2.5 rounded-2xl border flex items-center justify-between gap-2 mb-1.5 ${
                          isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
                        }`}
                      >
                        <div className={`text-xs font-bold truncate ${
                          isLight ? 'text-slate-900' : 'text-white'
                        }`}>
                          @{fr.username || fr.name}
                        </div>
                        <button type="button"
                          onClick={() => handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })}
                          className="px-2.5 py-1 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-[10px] font-black cursor-pointer shadow-sm active:scale-95 transition-all"
                        >
                          Message
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* TAB 3: INVITE FRIENDS TO OFFICIAL CHAT */}
            {friendModalTab === 'invite' && (
              <div className="space-y-3.5">
                <div className={`p-4 rounded-2xl border text-center space-y-2 ${
                  isLight ? 'bg-amber-50/70 border-amber-300' : 'bg-yellow-500/10 border-yellow-500/20'
                }`}>
                  <Share2 className={`w-8 h-8 mx-auto ${isLight ? 'text-amber-700' : 'text-[#facc15]'}`} />
                  <h4 className={`text-sm font-black ${
                    isLight ? 'text-slate-900' : 'text-white'
                  }`}>
                    Invite Friends to {chatBrandName}
                  </h4>
                  <p className={`text-xs ${isLight ? 'text-slate-600' : 'text-zinc-200'}`}>
                    Share your personal chat link. When friends open it, they can immediately find your handle and start chatting over encrypted messages.
                  </p>
                </div>

                {/* Invite Link Display Box */}
                <div className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 font-mono text-xs ${
                  isLight ? 'bg-slate-50 border-slate-200 text-slate-800' : 'bg-[#18181b] border-white/[0.07] text-white'
                }`}>
                  <span className="truncate">
                    {inviteLink}
                  </span>
                  <button
                    type="button"
                    onClick={handleCopyInviteLink}
                    title="Copy invite link"
                    aria-label="Copy invite link"
                    className={`shrink-0 cursor-pointer rounded-lg border p-1.5 transition-all active:scale-95 ${
                      isLight ? 'border-slate-200 bg-white text-amber-700 hover:bg-slate-100' : 'border-[#3f3f46] bg-[#27272a] text-[#facc15] hover:bg-[#3f3f46]'
                    }`}
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2">
                  <button type="button"
                    onClick={handleShareInviteSms}
                    className={`w-full py-2.5 px-2.5 rounded-xl border font-black text-xs active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm ${
                      isLight
                        ? 'bg-white border-slate-300 text-slate-800 hover:bg-slate-50'
                        : 'bg-[#18181b] border-white/15 text-white hover:bg-[#27272a]'
                    }`}
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-amber-500" />
                    <span>SMS</span>
                  </button>
                  <button type="button"
                    onClick={handleShareInviteWhatsapp}
                    className="w-full py-2.5 px-2.5 rounded-xl bg-emerald-600 text-white font-black text-xs hover:bg-emerald-700 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Share2 className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>
                  <button type="button"
                    onClick={handleCopyInviteLink}
                    className="w-full py-2.5 px-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] font-black text-xs hover:brightness-105 active:scale-95 transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span>Copy Link</span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ── LUXURY EDITABLE PROFILE & COMPREHENSIVE SETTINGS HUB ── */}
      <ProfileSettingsModal
        presence={profileDrawerPresence}
        dialogRef={profileDialogRef}
        isLight={isLight}
        screenSecurity={screenSecurity}
        profileTab={profileTab}
        setProfileTab={setProfileTab}
        onClose={() => setShowProfileDrawer(false)}
        chatUser={chatUser}
        avatarFileInputRef={avatarFileInputRef}
        isUploadingAvatar={isUploadingAvatar}
        onAvatarSelect={handleAvatarSelect}
        onOpenAvatarLightbox={() => {
          if (!chatUser?.profile_image) return
          triggerHaptic('light')
          openLightbox(
            resolveMediaUrl(chatUser.profile_image),
            [{
              url: resolveMediaUrl(chatUser.profile_image),
              id: 'my-avatar',
              caption: '',
              sender_name: chatUser?.name || 'My Profile',
              subtitle: chatUser?.username ? `@${chatUser.username}` : '',
              title: 'Profile Photo',
              is_avatar: true,
            }]
          )
        }}
        onRemoveAvatar={() => {
          triggerHaptic('light')
          requestConfirm({
            title: 'Remove profile photo?',
            message: 'Your name, status and chats stay as they are. Only the photo is removed.',
            confirmLabel: 'Remove photo',
            destructive: true,
            onConfirm: async () => {
              const res = await updateChatProfile({ profile_image: null })
              if (res.success) toast.success('Profile photo removed')
              else toast.error(res.error || 'Could not remove profile photo')
            },
          })
        }}
        editName={editName}
        setEditName={setEditName}
        editUsername={editUsername}
        setEditUsername={setEditUsername}
        usernameError={usernameError}
        setUsernameError={setUsernameError}
        editBio={editBio}
        setEditBio={setEditBio}
        editGender={editGender}
        setEditGender={setEditGender}
        isSavingProfile={isSavingProfile}
        onSaveProfile={handleSaveProfile}
        blockedUsers={blockedUsers}
        blockedUsersLoading={blockedUsersLoading}
        unblockingUserId={unblockingUserId}
        onRefreshBlockedUsers={() => fetchBlockedUsers()}
        onUnblockUser={(blocked) => {
          const targetId = blocked?.id
          if (!targetId) return
          const targetName =
            blocked?.name ||
            (blocked?.username ? `@${blocked.username}` : 'this user')
          requestConfirm({
            title: `Unblock ${targetName}?`,
            message: 'This contact will be able to send you messages and calls again.',
            confirmLabel: 'Unblock',
            destructive: false,
            icon: 'check',
            onConfirm: async () => {
              triggerHaptic('medium')
              setUnblockingUserId(targetId)
              try {
                const ok = await unblockUser(targetId)
                if (ok) toast.success(`${targetName} unblocked`)
                else toast.error('Could not unblock contact')
              } finally {
                setUnblockingUserId((prev) =>
                  prev !== null && prev !== undefined && String(prev) === String(targetId) ? null : prev
                )
              }
            },
          })
        }}
        chatTheme={chatTheme}
        resolvedChatTheme={resolvedChatTheme}
        setChatTheme={setChatTheme}
        isIOS={isIOS}
        onOpenIosThemeAlert={openIosThemeAlert}
        enterToSend={enterToSend}
        onToggleEnterToSend={handleToggleEnterToSend}
        chatSounds={chatSounds}
        onToggleChatSounds={handleToggleChatSounds}
        showDoodle={showDoodle}
        onToggleDoodle={handleToggleDoodle}
        activeConversation={activeConversation}
        activeWallpaperPreset={activeWallpaperPreset}
        onOpenWallpapers={() => {
          if (activeConversation) {
            setShowProfileDrawer(false)
            setShowWallpaperModal(true)
          } else {
            toast('Open any chat conversation to customize its wallpaper', { icon: '🎨' })
          }
        }}
        featureFlags={featureFlags}
        myMood={myMood}
        onOpenMoodConnect={() => {
          setShowProfileDrawer(false)
          setMoodModalTab('mine')
          setShowMoodModal(true)
        }}
        reconnectSettings={reconnectSettings}
        memoriesStats={memoriesStats}
        onOpenMemories={() => {
          setShowProfileDrawer(false)
          setShowMemoriesModal(true)
        }}
        activeRoomId={activeRoomId}
        activeChatDisplayName={getContactDisplayName(activeConversation)}
        onOpenCapsule={() => {
          setShowProfileDrawer(false)
          openCapsuleModal('compose')
        }}
        fullScreenCallUi={fullScreenCallUi}
        onToggleFullScreenCallUi={handleToggleFullScreenCallUi}
        isNative={isCapacitorNative()}
        appPermissions={appPermissions}
        requestingPermAlias={requestingPermAlias}
        onRequestPermission={handleRequestPermissionFromSettings}
        onOpenNativeAppSettings={() => openNativeAppSettings()}
        onOpenFullScreenSettings={handleFullScreenSettings}
        showNotificationPreview={showNotificationPreview}
        onToggleNotificationPreview={handleToggleNotificationPreview}
        pushUiState={pushUiState}
        onEnablePush={handleEnablePush}
        onOpenNotificationSettings={() => {
          setShowProfileDrawer(false)
          setShowNotificationSettings(true)
        }}
        downloadDestination={downloadDestination}
        onChangeDownloadDestination={(val) => {
          const next = setDownloadDestination(val)
          setDownloadDestinationState(next)
          triggerHaptic('light')
          toast(next === 'gallery' ? 'Downloads will save to Gallery' : 'Downloads will stay inside JDLX Chat', {
            icon: next === 'gallery' ? '🖼️' : '🔒',
            duration: 2500,
            style: { background: '#18181b', color: '#facc15', border: '1px solid rgba(250, 204, 21, 0.4)', fontSize: '12px' },
          })
        }}
        storageSummary={storageSummaryText}
        onOpenManageStorage={() => {
          setShowProfileDrawer(false)
          setShowManageStorageModal(true)
        }}
        isPwaInstalled={isPwaInstalled}
        onTriggerPwaInstall={triggerPwaInstall}
        onNavigateAbout={() => {
          setShowProfileDrawer(false)
          navigate('/about')
        }}
        onNavigateSupport={() => {
          setShowProfileDrawer(false)
          navigate('/support')
        }}
        onLogout={() => {
          requestConfirm({
            title: 'Log out of this device?',
            message: 'Logging out removes local messages and media from this device. History already removed from the server cannot be restored by your Recovery PIN.',
            confirmLabel: 'Log out',
            destructive: true,
            icon: 'logout',
            onConfirm: () => {
              chatLogout(true)
              setShowProfileDrawer(false)
            },
          })
        }}
        onNavigateDeleteAccount={() => {
          setShowProfileDrawer(false)
          navigate('/delete-account')
        }}
        ghostSettings={ghostSettings}
        onOpenGhostMode={() => {
          triggerHaptic('light')
          setShowProfileDrawer(false)
          setShowGhostModal(true)
        }}
        stealthMode={stealthMode}
        onToggleStealthMode={() => {
          const next = toggleStealthMode()
          setStealthMode(next)
          triggerHaptic('light')
          toast(next ? '👁️ Stealth Anti-Screenshot Mask Enabled' : 'Stealth Mask Disabled', {
            icon: next ? '👁️' : '🛡️',
            duration: 2500,
            style: { background: '#18181b', color: '#facc15', border: '1px solid rgba(250, 204, 21, 0.4)', fontSize: '12px' },
          })
        }}
        quitMode={quitMode}
        onToggleQuitMode={handleToggleQuitMode}
        appLockEnabled={appLockEnabled}
        onToggleAppLock={handleToggleAppLock}
        onChangeAppLockPin={() => setAppLockPinModalMode('change')}
        appLockBiometricAvailable={appLockBiometricAvailable}
        appLockBiometricEnabled={appLockBiometricEnabled}
        onToggleAppLockBiometric={handleToggleAppLockBiometric}
        identityPublicKey={identityPublicKey}
        onCopyPublicKey={handleCopyPublicKey}
        hasRecoveryPin={hasRecoveryPin}
        onOpenRecoverySetup={() => {
          setShowProfileDrawer(false)
          openRecoverySetup()
        }}
        chatSessions={chatSessions}
        sessionsLoading={sessionsLoading}
        sessionActionBusy={sessionActionBusy}
        onRefreshSessions={loadChatSessions}
        onRevokeSession={revokeChatSession}
        onRevokeOtherSessions={revokeOtherChatSessions}
        onLogoutEverywhere={() => requestConfirm({
          title: 'Log out of all devices?',
          message: 'This signs you out everywhere and removes local messages and media from this device. History removed from the server cannot be restored by your Recovery PIN.',
          confirmLabel: 'Log out everywhere',
          destructive: true,
          icon: 'logout',
          onConfirm: () => {
            chatLogout(true, 'all')
            setShowProfileDrawer(false)
          },
        })}
        formatSessionTime={formatSessionTime}
        onNavigateChangePassword={() => {
          triggerHaptic('light')
          setShowProfileDrawer(false)
          navigate('/login?change-password=1')
        }}
        friends={friends}
        onOpenAddFriends={() => {
          setShowProfileDrawer(false)
          setShowAddFriendModal(true)
          setFriendModalTab('search')
        }}
        onStartDirectChat={(fr) => {
          setShowProfileDrawer(false)
          handleDirectChatStart({ id: fr.friend_id, username: fr.username, name: fr.name })
        }}
      />

      {/* ── NOTIFICATIONS CENTER DRAWER ── */}
      <NotificationsCenterDrawer
        presence={notificationsDrawerPresence}
        dialogRef={notificationsDialogRef}
        isLight={isLight}
        notifications={notifications || []}
        conversations={conversations || []}
        getContactDisplayName={getContactDisplayName}
        teamUpdatesAvatar={teamUpdatesSummary?.contact_avatar}
        officialChatLogo={officialChatLogo}
        pushUiState={pushUiState}
        onClose={() => setShowNotificationsDrawer(false)}
        onNotificationClick={handleNotificationClick}
        onMarkRead={markNotificationRead}
        onMarkAllRead={markAllNotificationsRead}
        onDeleteNotification={deleteNotification}
        onQuickEnablePush={handleEnablePush}
        onOpenPushSettings={() => {
          setShowNotificationsDrawer(false)
          setShowNotificationSettings(true)
        }}
      />

      {/* ── PUSH & NOTIFICATION PREFERENCES SHEET ── */}
      <NotificationSettingsSheet
        presence={notificationSettingsPresence}
        dialogRef={notificationSettingsDialogRef}
        isLight={isLight}
        isNative={isCapacitorNative()}
        isIOS={isIOS}
        pushUiState={pushUiState}
        chatSounds={chatSounds}
        showNotificationPreview={showNotificationPreview}
        fullScreenCallUi={fullScreenCallUi}
        lockScreenCall={lockScreenCall}
        appPermissions={appPermissions}
        mutedRooms={mutedRooms}
        conversations={conversations}
        getContactDisplayName={getContactDisplayName}
        onClose={() => setShowNotificationSettings(false)}
        onEnablePush={handleEnablePush}
        onDisablePush={handleDisablePush}
        onRefreshPushState={handleRefreshPushSync}
        onToggleChatSounds={handleToggleChatSounds}
        onToggleNotificationPreview={handleToggleNotificationPreview}
        onToggleFullScreenCallUi={handleToggleFullScreenCallUi}
        onToggleLockScreenCall={handleToggleLockScreenCall}
        onUnmuteRoom={unmuteRoom}
        onOpenNativeAppSettings={openNativeAppSettings}
        onOpenNativeFullScreenIntentSettings={handleFullScreenSettings}
      />

      {/* ── WHATSAPP-STYLE MANAGE STORAGE MODAL (APK & PWA) ── */}
      <ManageStorageModal
        open={showManageStorageModal}
        presence={manageStoragePresence}
        dialogRef={manageStorageDialogRef}
        isLight={isLight}
        isNative={isCapacitorNative()}
        uid={chatUser?.id}
        identity={identityKeypair}
        conversations={conversations}
        getContactDisplayName={getContactDisplayName}
        downloadDestination={downloadDestination}
        onChangeDownloadDestination={(val) => {
          const next = setDownloadDestination(val)
          setDownloadDestinationState(next)
          triggerHaptic('light')
          toast(next === 'gallery' ? 'Downloads will save to Gallery' : 'Downloads will stay inside JDLX Chat', {
            icon: next === 'gallery' ? '🖼️' : '🔒',
            duration: 2500,
            style: { background: '#18181b', color: '#facc15', border: '1px solid rgba(250, 204, 21, 0.4)', fontSize: '12px' },
          })
        }}
        onClearChat={(chat, onCleared) => {
          openClearConversationConfirm(chat.roomId, chat.title, {
            onSuccess: () => {
              onCleared?.()
            },
          })
        }}
        requestConfirm={requestConfirm}
        onStatsUpdated={(nextStats) => {
          if (nextStats?.formattedTotal != null) {
            setStorageSummaryText(`${nextStats.formattedTotal} used · ${nextStats.totalMediaCount} files`)
          }
        }}
        onToast={toast}
        onClose={() => setShowManageStorageModal(false)}
      />

      {/* ── FULL-SCREEN CALL ALERTS PERMISSION MODAL (ANDROID APK) ── */}
      <FullScreenAlertStartupModal
        presence={fullScreenPromptPresence}
        dialogRef={fullScreenPromptDialogRef}
        isLight={isLight}
        onAllow={handleAllowFullScreenAlerts}
        onLater={() => {
          markFullScreenPromptShown(
            typeof localStorage !== 'undefined' ? localStorage : null,
            chatUser?.id
          )
          setShowFullScreenPromptModal(false)
        }}
      />

      {/* ── FLOATING MESSAGE ACTIONS POPUP (WhatsApp Style Floating Popover) ── */}
      {actionMenuPresence.mounted && ((actionMessage, actionMessageAnchor) => {
        if (!actionMessage) return null
        const isUnsentOptimistic = typeof actionMessage.id === 'number' && actionMessage.id < 0
        const isUser = isOwnChatMessage(actionMessage, chatUser?.id)
        const vw = typeof window !== 'undefined' ? window.innerWidth : 380
        const vh = typeof window !== 'undefined' ? window.innerHeight : 700

        // Calculate positioning relative to anchored message bubble
        const anchor = actionMessageAnchor
        const hasAnchor = Boolean(anchor && anchor.top !== undefined && anchor.bottom !== undefined)

        // Safe screen bounds (status header & dynamic footer height)
        const headerSafeTop = 64
        const footerSafeBottom = footerRef.current?.offsetHeight ? footerRef.current.offsetHeight + 10 : 76

        const bubbleTop = hasAnchor ? Math.max(headerSafeTop, anchor.top) : vh / 2
        const bubbleBottom = hasAnchor ? Math.min(vh - footerSafeBottom, anchor.bottom) : vh / 2
        const spaceAbove = bubbleTop - headerSafeTop
        const spaceBelow = vh - footerSafeBottom - bubbleBottom

        // Decide placement: If at least 210px space above or spaceAbove > spaceBelow, place above!
        const placeAbove = spaceAbove >= 210 || spaceAbove > spaceBelow

        // Floating Horizontal Alignment:
        // Sent messages align to right; received messages align to left
        const alignRight = isUser
        const horizontalStyle = alignRight
          ? {
              right: hasAnchor ? `${Math.max(12, Math.min(vw - anchor.right, vw - 240))}px` : '16px',
              left: 'auto',
            }
          : {
              left: hasAnchor ? `${Math.max(12, Math.min(anchor.left, vw - 240))}px` : '16px',
              right: 'auto',
            }

        const emojiHorizontalStyle = alignRight
          ? {
              right: hasAnchor ? `${Math.max(12, Math.min(vw - anchor.right, vw - 315))}px` : '16px',
              left: 'auto',
            }
          : {
              left: hasAnchor ? `${Math.max(12, Math.min(anchor.left, vw - 315))}px` : '16px',
              right: 'auto',
            }

        // Available vertical room for the action menu in each placement
        // branch. The menu content (~340px with all actions) is taller
        // than the old fixed 170px assumption, so a below-bubble menu
        // could extend past the viewport bottom and its lower actions
        // became unreachable. Clamp maxHeight to the real available
        // space instead — the menu already scrolls internally, so every
        // action stays reachable within the viewport.
        const menuBelowTop = bubbleBottom + 8
        const menuBelowMaxHeight = Math.max(120, vh - footerSafeBottom - menuBelowTop - 12)
        const menuDropTop = Math.max(headerSafeTop + 60, bubbleBottom + 58)
        const menuDropMaxHeight = Math.max(120, vh - footerSafeBottom - menuDropTop - 12)
        const menuAboveBottom = Math.max(footerSafeBottom + 120, vh - bubbleTop + 62)
        const menuAboveMaxHeight = Math.max(120, vh - headerSafeTop - menuAboveBottom - 8)
        // Short-viewport fallback (e.g. landscape phones): when neither
        // side fits a usable menu, anchor it to the full safe band instead
        // of letting the fixed offsets push it off-screen.
        const chosenMenuMaxHeight = placeAbove
          ? (spaceBelow >= 170 ? menuBelowMaxHeight : menuAboveMaxHeight)
          : menuDropMaxHeight
        const useMenuFallback = chosenMenuMaxHeight < 160
        const menuPlacementStyle = useMenuFallback
          ? { top: `${headerSafeTop + 8}px`, maxHeight: `${Math.max(96, vh - headerSafeTop - footerSafeBottom - 16)}px` }
          : placeAbove
            ? (spaceBelow >= 170
                ? { top: `${menuBelowTop}px`, maxHeight: `${menuBelowMaxHeight}px` }
                : { bottom: `${menuAboveBottom}px`, maxHeight: `${menuAboveMaxHeight}px` })
            : { top: `${menuDropTop}px`, maxHeight: `${menuDropMaxHeight}px` }

        return (
          <div
            onClick={handleCloseActionMenu}
            className={`fixed inset-0 z-50 bg-black/60 backdrop-blur-[2.5px] select-none overflow-hidden touch-none ${backdropMotionClass(actionMenuPresence.isClosing)}`}
          >
            {/* 1. Floating Quick Emoji Pill (only for confirmed messages) */}
            {!isUnsentOptimistic && (
              <div
                onClick={(e) => e.stopPropagation()}
                style={{
                  position: 'fixed',
                  ...(placeAbove
                    ? { bottom: `${Math.max(footerSafeBottom + 60, vh - bubbleTop + 8)}px` }
                    : { top: `${Math.max(headerSafeTop + 8, bubbleBottom + 8)}px` }
                  ),
                  ...emojiHorizontalStyle,
                }}
                className={`z-50 max-w-[calc(100vw-24px)] overflow-x-auto scrollbar-none p-1 sm:p-1.5 rounded-full border shadow-2xl backdrop-blur-2xl flex items-center gap-0.5 sm:gap-1 ${popoverMotionClass(actionMenuPresence.isClosing)} origin-center ${
                  isLight 
                    ? 'bg-white/95 border-slate-200/90 shadow-slate-400/30 text-slate-800' 
                    : 'bg-[#1e1e24]/95 border-[#32323a] shadow-black/90 text-white'
                }`}
              >
                {['❤️', '👍', '🔥', '😂', '😮', '😢', '🙏'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    aria-label={`React with ${emoji}`}
                    onClick={async (event) => {
                      animateReactionTap(event.currentTarget)
                      triggerHaptic('medium')
                      await toggleReaction(actionMessage.id, emoji)
                      handleCloseActionMenu()
                    }}
                    className="w-9 h-9 sm:w-10 sm:h-10 shrink-0 rounded-full flex items-center justify-center text-xl sm:text-2xl hover:scale-130 active:scale-95 transition-all duration-150 cursor-pointer hover:bg-amber-500/15"
                  >
                    <span>{emoji}</span>
                  </button>
                ))}
              </div>
            )}

            {/* 2. Floating Contextual Action Menu */}
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                position: 'fixed',
                ...menuPlacementStyle,
                ...horizontalStyle,
              }}
              className={`z-50 w-52 sm:w-56 max-h-[calc(100dvh-140px)] overflow-y-auto p-1.5 rounded-2xl border shadow-2xl backdrop-blur-2xl transition-colors ${popoverMotionClass(actionMenuPresence.isClosing)} space-y-0.5 custom-scrollbar ${
                isLight 
                  ? 'bg-white/95 border-slate-200/90 text-slate-800 shadow-slate-400/40' 
                  : 'bg-[#18181d]/95 border-[#2c2c34] text-white shadow-black/90'
              }`}
            >
              {/* Retry Failed Local Message */}
              {isUnsentOptimistic && (actionMessage._uploadFailed || actionMessage._failed) && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    const targetMsg = actionMessage
                    handleCloseActionMenu()
                    handleRetryAnyMessage(targetMsg)
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-amber-50 text-amber-700' : 'hover:bg-amber-500/15 text-[#facc15]'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <RotateCw className="w-4 h-4 shrink-0" />
                    <span>Retry Send</span>
                  </div>
                </button>
              )}

              {/* Action 1: Reply */}
              {!isUnsentOptimistic && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setReplyTo(actionMessage)
                    handleCloseActionMenu()
                    focusComposerForReply()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Reply className="w-4 h-4 text-amber-500 shrink-0" />
                    <span>Reply</span>
                  </div>
                </button>
              )}

              {/* Action 1b: Forward (text + media + location; deleted/locked/view-once excluded) */}
              {!isUnsentOptimistic && !actionMessage._locked && !actionMessage.deleted && !actionMessage.view_once && actionMessage.message_type !== 'deleted' && (Boolean(actionMessage.media_url) || Boolean(getMeaningfulMessageText(actionMessage)) || Boolean(parseLocationMessage(actionMessage))) && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setForwardMessage(actionMessage)
                    setForwardSearch('')
                    handleCloseActionMenu()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Forward className="w-4 h-4 text-violet-400 shrink-0" />
                    <span>Forward</span>
                  </div>
                </button>
              )}

              {/* Action 2: Copy Text */}
              {(Boolean(getMeaningfulMessageText(actionMessage)) || parseLocationMessage(actionMessage)) && !actionMessage._locked && !roomScreenshotProtected && (
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('light')
                    const locPayload = parseLocationMessage(actionMessage)
                    const copied = await copyTextToClipboard(locPayload ? mapsUrl(locPayload.lat, locPayload.lng) : getMeaningfulMessageText(actionMessage))
                    if (copied) toast.success(locPayload ? 'Location link copied' : 'Text copied to clipboard')
                    else toast.error(locPayload ? 'Could not copy location link' : 'Could not copy text')
                    handleCloseActionMenu()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Copy className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>{parseLocationMessage(actionMessage) ? 'Copy location link' : 'Copy Text'}</span>
                  </div>
                </button>
              )}

              {/* Action 2b: Download Media (media messages; hidden in protected chats and view-once) */}
              {!isUnsentOptimistic && actionMessage.media_url && !actionMessage.deleted && !actionMessage.view_once && !roomScreenshotProtected && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    handleCloseActionMenu()
                    handleDownloadMedia(
                      sanitizeSafeUrl(chatMediaSource(actionMessage)),
                      actionMessage._encMedia?.name || actionMessage.media_name || actionMessage.file_name || '',
                      'JDLX_Download',
                      '',
                      actionMessage
                    )
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Download className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Download</span>
                  </div>
                </button>
              )}

              {/* Action 3: Edit Message (Own text messages only) */}
              {!isUnsentOptimistic && isUser && !actionMessage.deleted && actionMessage.message_type !== 'location' && actionMessage.message_type !== 'live_location' && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    draftRecovery.cancel(activeRoomId)
                    setEditingId(actionMessage.id)
                    setInputText(getMeaningfulMessageText(actionMessage))
                    handleCloseActionMenu()
                    if (textareaRef.current) {
                      textareaRef.current.focus()
                      adjustTextareaHeight()
                    }
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Edit3 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>Edit Message</span>
                  </div>
                </button>
              )}

              {groupDetails && activeGroupIsAdmin && Number(actionMessage.id) > 0 &&
                !actionMessage._locked && !actionMessage.deleted && actionMessage.message_type !== 'deleted' &&
                messages.some(m => sameId(m.id, actionMessage.id)) && (
                <button type="button" disabled={toolBusy}
                  className="flex w-full items-center gap-2.5 rounded-xl px-3.5 py-2.5 text-left text-xs font-bold hover:bg-amber-500/10"
                  onClick={() => {
                    const unpin = sameId(groupDetails.pin?.id, actionMessage.id)
                    handleCloseActionMenu()
                    const updatePin = () => groupAction({ action: unpin ? 'unpin' : 'pin', message_id: Number(actionMessage.id), hours: 168 })
                    if (groupDetails.pin && !unpin) requestConfirm({
                      title: 'Replace the pinned message?', message: 'The new message will be pinned for 7 days.',
                      confirmLabel: 'Replace', onConfirm: updatePin,
                    })
                    else updatePin()
                  }}>
                  <Pin className="h-4 w-4 text-amber-500" />
                  {sameId(groupDetails.pin?.id, actionMessage.id) ? 'Unpin message' : 'Pin for 7 days'}
                </button>
              )}

              {/* Action 4: Star / Unstar Message (Item 2.8) */}
              {!isUnsentOptimistic && !actionMessage.deleted && !actionMessage.view_once && actionMessage.message_type !== 'deleted' && (
                <button
                  type="button"
                  onClick={() => {
                    toggleStarMessage(actionMessage)
                    handleCloseActionMenu()
                  }}
                  className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Star className={`w-4 h-4 shrink-0 ${isMessageStarred(actionMessage.id) ? 'text-amber-400 fill-amber-400' : 'text-amber-500'}`} />
                    <span>{isMessageStarred(actionMessage.id) ? 'Unstar Message' : 'Star Message'}</span>
                  </div>
                  {isMessageStarred(actionMessage.id) && (
                    <span className="text-[10px] font-mono text-amber-500 font-bold">Starred</span>
                  )}
                </button>
              )}

              {/* Action 4b: Save / Unsave to Our Memories (Order 2 MVP — private per-user E2EE save) */}
              {!isUnsentOptimistic && featureFlags?.our_memories !== false && !actionMessage.deleted && !actionMessage.view_once && actionMessage.message_type !== 'deleted' && !actionMessage._locked && Number(actionMessage.id) > 0 && (() => {
                const isSavedMem = (savedMemoryMessageIds || []).some((sid) => sameId(sid, actionMessage.id))
                return (
                  <button
                    type="button"
                    onClick={async () => {
                      const targetMsg = actionMessage
                      handleCloseActionMenu()
                      if (isSavedMem) {
                        const ok = await unsaveMemoryByMessage(targetMsg.id)
                        if (ok) toast.success('Removed from Our Memories')
                        else toast.error('Could not remove memory')
                      } else {
                        const res = await saveMemory({
                          message: targetMsg,
                          roomId: activeRoomId,
                          roomTitle: getContactDisplayName(activeConversation) || 'Chat',
                          label: targetMsg.media_url ? 'photo' : 'moment',
                        })
                        if (res?.success) {
                          toast.success(res.alreadySaved ? 'Already saved in Our Memories' : 'Saved privately to Our Memories')
                        } else {
                          toast.error(res?.error || 'Could not save to Memories')
                        }
                      }
                    }}
                    className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#25252e] text-zinc-100'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Bookmark className={`w-4 h-4 shrink-0 ${isSavedMem ? 'text-rose-500 fill-rose-500' : 'text-rose-500'}`} />
                      <span>{isSavedMem ? 'Saved in Memories' : 'Save to Memories'}</span>
                    </div>
                    {isSavedMem && (
                      <span className="text-[10px] font-mono text-rose-500 font-bold">Private</span>
                    )}
                  </button>
                )
              })()}

              {/* Divider */}
              <div className={`h-px my-1 ${isLight ? 'bg-slate-100' : 'bg-white/5'}`} />

              {/* Action 4: Delete for me / Remove unsent message (hidden once already deleted) */}
              {(isUnsentOptimistic || !actionMessage.deleted) && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium')
                  const targetId = actionMessage.id
                  handleCloseActionMenu()
                  if (isUnsentOptimistic) {
                    handleCancelUpload(targetId)
                    return
                  }
                  deleteMessage(targetId, 'me').then((ok) => {
                    if (ok) toast.success('Deleted for you')
                    else toast.error('Could not delete message')
                  })
                }}
                className={`w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                  isUnsentOptimistic
                    ? 'text-rose-500 hover:bg-rose-500/10'
                    : isLight ? 'hover:bg-slate-100 text-slate-700' : 'hover:bg-[#25252e] text-zinc-300'
                }`}
              >
                <div className="flex items-center gap-2.5">
                  <Trash2 className={`w-4 h-4 shrink-0 ${isUnsentOptimistic ? 'text-rose-500' : 'opacity-60'}`} />
                  <span>{isUnsentOptimistic ? 'Delete message' : 'Delete for me'}</span>
                </div>
              </button>
              )}

              {/* Action 5: Delete for everyone (Confirmed own messages only) */}
              {!isUnsentOptimistic && isUser && !actionMessage.deleted && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    const targetId = actionMessage.id
                    handleCloseActionMenu()
                    requestConfirm({
                      title: 'Delete for everyone?',
                      message: 'This message will be permanently deleted for all participants in this chat.',
                      confirmLabel: 'Delete for everyone',
                      destructive: true,
                      icon: 'trash',
                      onConfirm: async () => {
                        const ok = await deleteMessage(targetId, 'everyone')
                        if (ok) toast.success('Deleted for everyone')
                        else toast.error('Could not delete message')
                      }
                    })
                  }}
                  className="w-full text-left px-3.5 py-2.5 rounded-xl text-xs font-bold flex items-center justify-between text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="w-4 h-4 text-rose-500 shrink-0" />
                    <span>Delete for everyone</span>
                  </div>
                </button>
              )}
            </div>
          </div>
        )
      })(actionMenuPresence.data?.msg || actionMessage, actionMenuPresence.data?.anchor || actionMessageAnchor)}

      {/* ── FORWARD MESSAGE PICKER (text messages) ── */}
      {forwardPresence.mounted && forwardPresence.data && (() => {
        const msg = forwardPresence.data
        const closePicker = () => {
          if (forwardingToId) return
          setForwardMessage(null)
          setForwardSearch('')
        }
        const targets = selectChatTargets(forwardSearch)
        return (
          <div
            onClick={closePicker}
            className={`fixed inset-0 z-[65] flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-sm ${backdropMotionClass(forwardPresence.isClosing)}`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              ref={forwardDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Forward message"
              tabIndex={-1}
              className={`w-full max-w-sm max-h-[85dvh] overflow-hidden rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b flex flex-col p-5 sm:p-6 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-3 ${sheetModalMotionClass(forwardPresence.isClosing, 'sm')} ${
                isLight ? 'bg-white border-slate-200' : 'bg-[#121214] border-white/[0.07]'
              }`}
            >
              <SheetGrabHandle onDismiss={closePicker} />

              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${isLight ? 'bg-violet-100 text-violet-600' : 'bg-violet-500/15 text-violet-300'}`}>
                    <Forward className="w-4 h-4" />
                  </span>
                  <h3 className={`text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                    Forward message
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={closePicker}
                  aria-label="Close"
                  className={`shrink-0 rounded-full p-1.5 transition-colors cursor-pointer ${isLight ? 'hover:bg-slate-100 text-slate-500' : 'hover:bg-white/10 text-zinc-400'}`}
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className={`rounded-xl border px-3.5 py-2.5 text-[13px] leading-relaxed line-clamp-3 ${isLight ? 'border-slate-200 bg-slate-50 text-slate-700' : 'border-white/10 bg-white/5 text-zinc-300'}`}>
                {getMeaningfulMessageText(msg) || getMessageMediaFallbackLabel(msg)}
              </div>

              <div className="relative shrink-0">
                <Search className={`absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 pointer-events-none ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
                <input
                  type="text"
                  value={forwardSearch}
                  onChange={(event) => setForwardSearch(event.target.value)}
                  placeholder="Search chats…"
                  aria-label="Search chats to forward to"
                  className={`w-full rounded-xl border pl-9 pr-3.5 py-2.5 text-sm outline-none transition-colors ${isLight ? 'border-slate-200 bg-slate-50 text-slate-800 placeholder:text-slate-400 focus:border-violet-300' : 'border-white/10 bg-white/5 text-zinc-100 placeholder:text-zinc-500 focus:border-violet-400/40'}`}
                />
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain custom-scrollbar space-y-0.5 -mx-1 px-1">
                {targets.length === 0 ? (
                  <div className={`py-8 text-center text-sm ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                    {forwardSearch.trim() ? 'No chats match your search' : 'No conversations to forward to yet'}
                  </div>
                ) : (
                  targets.map((c) => {
                    const displayName = getContactDisplayName(c) || 'Chat'
                    const isTargetGroup = isGroupConversation(c)
                    const avatarSrc = isTargetGroup ? (c.contact_avatar || c.avatar || '') : (c.contact_avatar || c.other_user?.profile_image || '')
                    const subLabel = isTargetGroup ? 'Group chat' : (c.contact_username || c.other_user?.username ? `@${c.contact_username || c.other_user?.username}` : 'Chat')
                    const isSending = sameId(forwardingToId, c.id)
                    return (
                      <button
                        key={c.id}
                        type="button"
                        disabled={Boolean(forwardingToId)}
                        onClick={() => handleForwardMessage(c)}
                        className={`w-full flex items-center gap-3 text-left px-2.5 py-2.5 rounded-xl transition-colors disabled:opacity-60 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-white/5'}`}
                      >
                        <span className={`w-10 h-10 rounded-full shrink-0 overflow-hidden flex items-center justify-center text-sm font-bold ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-zinc-200'}`}>
                          <AvatarImage
                            src={avatarSrc}
                            alt={displayName}
                            className="w-full h-full object-cover"
                            fallback={isTargetGroup ? <Users className="w-4 h-4" /> : (displayName[0] || 'U').toUpperCase()}
                          />
                        </span>
                        <span className="flex-1 min-w-0">
                          <span className={`block truncate text-sm font-bold ${isLight ? 'text-slate-900' : 'text-zinc-100'}`}>{displayName}</span>
                          <span className={`block truncate text-xs ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>{subLabel}</span>
                        </span>
                        {isSending
                          ? <Loader2 className="w-4 h-4 shrink-0 animate-spin text-violet-400" />
                          : <Forward className={`w-4 h-4 shrink-0 ${isLight ? 'text-slate-300' : 'text-zinc-600'}`} />}
                      </button>
                    )
                  })
                )}
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── APP LOCK GATE (above chat UI, below call surfaces) ── */}
      {appLockEnabled && !appLockUnlocked && <AppLockScreen />}
      {isActiveChatLocked && (
        <ChatLockGate
          key={String(activeRoomId)}
          conv={activeConversation}
          title={getContactDisplayName(activeConversation) || activeConversation?.contact_name || activeConversation?.other_user?.name || activeConversation?.title || 'Chat'}
          isLight={isLight}
          onClose={handleCloseLockedChat}
          onUnlocked={handleLockedChatUnlocked}
          onSetupPin={() => {
            pendingLockRoomIdRef.current = null
            setShowChatLockPinSetup(true)
          }}
          onRemoveLock={(conv) => {
            const uid = useChatStore.getState().chatUser?.id
            const rid = conv?.id ?? activeRoomId
            if (uid && rid != null) {
              setChatLocked(uid, rid, false)
              toast.success('Chat lock removed')
              handleLockedChatUnlocked(conv)
            }
          }}
        />
      )}

      {appLockPinModalMode && (
        <AppLockPinModal
          mode={appLockPinModalMode}
          isLight={isLight}
          onClose={() => setAppLockPinModalMode(null)}
          onSuccess={(kind) => {
            setAppLockPinModalMode(null)
            if (kind === 'disabled') {
              setAppLockBiometricEnabled(false)
              toast.success('App Lock disabled')
            } else if (kind === 'changed') {
              toast.success('App Lock PIN updated')
            } else {
              toast.success('App Lock enabled')
            }
          }}
        />
      )}

      {/* ── REPORT USER MODAL ── */}
      {reportModalPresence.mounted && (
        <div
          onClick={() => setShowReportModal(false)}
          className={`fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 p-0 sm:p-4 backdrop-blur-sm ${backdropMotionClass(reportModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            ref={reportDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Report user"
            tabIndex={-1}
            className={`w-full max-w-sm max-h-[90dvh] overflow-y-auto overscroll-contain rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b p-5 sm:p-6 space-y-4 ${sheetModalMotionClass(reportModalPresence.isClosing, 'sm')} pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-6 ${
              isLight ? 'bg-white border-slate-200' : 'bg-[#121214] border-white/[0.07]'
            }`}
          >
            <SheetGrabHandle onDismiss={() => setShowReportModal(false)} />

            <div className="flex items-center justify-between">
              <h3 className={`text-sm font-black ${isLight ? 'text-slate-900' : 'text-white'}`}>
                Report @{activeConversation?.contact_username || 'user'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light')
                  setShowReportModal(false)
                }}
                title="Close report dialog"
                aria-label="Close report dialog"
                className={`rounded-lg p-1 ${isLight ? 'hover:bg-slate-100' : 'hover:bg-[#27272a]'}`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <select
              value={reportReason}
              onChange={(e) => setReportReason(e.target.value)}
              aria-label="Reason for reporting"
              className={`w-full px-3 py-2.5 rounded-xl border text-xs font-bold ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-900'
                  : 'bg-[#18181b] border-white/[0.07] text-white'
              }`}
            >
              <option value="spam">Spam</option>
              <option value="harassment">Harassment / abuse</option>
              <option value="scam">Scam / fraud</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other</option>
            </select>

            <textarea
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              rows={3}
              maxLength={2000}
              placeholder="What happened? (optional)"
              className={`w-full px-3 py-2.5 rounded-xl border text-xs font-medium resize-none ${
                isLight
                  ? 'bg-slate-50 border-slate-200 text-slate-900 placeholder:text-slate-400'
                  : 'bg-[#18181b] border-white/[0.07] text-white placeholder:text-zinc-500'
              }`}
            />

            <button type="button"
              onClick={submitReport}
              className="w-full py-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-[#09090b] text-xs font-black active:scale-95 transition-all"
            >
              Submit report
            </button>
            <p className={`text-[10px] text-center ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
              Reports are reviewed by the JDLX team. Blocking works instantly.
            </p>
          </div>
        </div>
      )}

      {/* ── PRE-SEND IMAGE PREVIEW & CAPTION MODAL (Galaxy / WhatsApp Full-Screen Standard) ── */}
      {imageSendPresence.mounted && ((imageSendModal) => {
        if (!imageSendModal?.items?.length) return null
        const activeItem = imageSendModal.items[imageSendModal.activeIndex] || imageSendModal.items[0]
        const compressEnabled = Boolean(imageSendModal.compressEnabled)
        const isGif = activeItem.file?.type === 'image/gif'
        const normalizedRotation = ((Number(activeItem.rotation) || 0) % 360 + 360) % 360
        const expectedKey = `${compressEnabled ? 'compressed' : 'original'}:${normalizedRotation}`
        const isPrepared = activeItem.preparedKey === expectedKey && Boolean(activeItem.preparedFile)
        const estimatedDims = computeScaledImageDimensions(activeItem.width, activeItem.height, {
          rotation: normalizedRotation,
          maxDimension: isGif || !compressEnabled ? 0 : getImageCompressionOptions(false).maxDimension,
        })
        const displayWidth = isPrepared && activeItem.preparedWidth ? activeItem.preparedWidth : estimatedDims.width
        const displayHeight = isPrepared && activeItem.preparedHeight ? activeItem.preparedHeight : estimatedDims.height
        const displaySizeLabel = isGif || !compressEnabled
          ? formatMediaByteSize((isPrepared && activeItem.preparedSize) || activeItem.size)
          : isPrepared
            ? formatMediaByteSize(activeItem.preparedSize)
            : 'Compressing…'
        const qualityLabel = isGif ? 'GIF' : (compressEnabled ? 'Compressed' : 'Original')
        const imageLimitBytes = CHAT_UPLOAD_LIMITS_MB.image * 1024 * 1024
        const oversizedCount = imageSendModal.items.filter((it) => (it?.file?.size || 0) > imageLimitBytes).length
        const isActiveOversized = (activeItem.file?.size || 0) > imageLimitBytes
        const showOversizeSuggestion = !isGif && !compressEnabled && (isActiveOversized || oversizedCount > 0)
        const totalItems = imageSendModal.items.length
        const hasPrev = totalItems > 1 && imageSendModal.activeIndex > 0
        const hasNext = totalItems > 1 && imageSendModal.activeIndex < totalItems - 1
        const captionedCount = imageSendModal.items.filter((it) => Boolean(it.caption?.trim())).length
        const glassCircleClass = isLight
          ? 'bg-white/85 hover:bg-white text-slate-800 border border-slate-200/90 shadow-lg backdrop-blur-xl'
          : 'bg-zinc-900/75 hover:bg-white/15 text-white border border-white/15 shadow-xl backdrop-blur-xl'
        const toggleCompression = () => {
          triggerHaptic('light')
          setImageSendModal((prev) => (
            prev ? { ...prev, compressEnabled: !prev.compressEnabled } : prev
          ))
        }
        return (
          <div
            style={{
              backgroundColor: isLight ? 'rgba(248, 250, 252, 0.98)' : 'rgba(5, 5, 8, 0.98)',
            }}
            className={`fixed inset-0 z-[60] backdrop-blur-2xl select-none overflow-hidden jdlx-privacy-sensitive ${
              isLight ? 'text-slate-900' : 'text-white'
            } ${
              imageSendPresence.isClosing ? 'animate-viewer-backdrop-exit pointer-events-none' : 'animate-viewer-backdrop'
            }`}
            role="dialog"
            aria-modal="true"
            aria-label="Media preview and caption"
            ref={imageSendDialogRef}
            tabIndex={-1}
          >
            {/* Subtle Ambient Radial Stage Glow */}
            <div
              aria-hidden="true"
              className={`pointer-events-none fixed inset-0 transition-opacity duration-300 ${
                isLight
                  ? 'bg-[radial-gradient(circle_at_center,rgba(15,23,42,0.03)_0%,rgba(248,250,252,0)_65%)]'
                  : 'bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.04)_0%,rgba(9,9,11,0)_62%)]'
              }`}
            />

            {/* Full-Screen Edge-to-Edge Media Stage */}
            <div
              onTouchStart={(e) => {
                if (totalItems <= 1 || e.touches.length !== 1) return
                imageSendSwipeStartRef.current = {
                  x: e.touches[0].clientX,
                  y: e.touches[0].clientY,
                }
              }}
              onTouchEnd={(e) => {
                const start = imageSendSwipeStartRef.current
                imageSendSwipeStartRef.current = null
                if (!start || totalItems <= 1 || !e.changedTouches?.length) return
                const dx = e.changedTouches[0].clientX - start.x
                const dy = e.changedTouches[0].clientY - start.y
                if (Math.abs(dx) > 55 && Math.abs(dy) < 50) {
                  if (dx < 0 && hasNext) {
                    setImageSendModal((prev) => (prev ? { ...prev, activeIndex: Math.min(prev.items.length - 1, prev.activeIndex + 1) } : prev))
                  } else if (dx > 0 && hasPrev) {
                    setImageSendModal((prev) => (prev ? { ...prev, activeIndex: Math.max(0, prev.activeIndex - 1) } : prev))
                  }
                }
              }}
              className="relative w-full h-full flex items-center justify-center overflow-hidden px-0 py-0 sm:px-16 sm:py-20"
            >
              {/* Directional Navigation Arrows — shown only when Prev / Next photo exists */}
              {hasPrev && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic('light')
                    setImageSendModal((prev) => (
                      prev && prev.activeIndex > 0 ? { ...prev, activeIndex: prev.activeIndex - 1 } : prev
                    ))
                  }}
                  aria-label="Previous photo"
                  title="Previous photo (Left Arrow)"
                  className={`absolute left-[max(0.5rem,env(safe-area-inset-left,0px))] sm:left-[max(1.25rem,env(safe-area-inset-left,0px))] top-1/2 -translate-y-1/2 z-30 w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${glassCircleClass} ${
                    isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
                  }`}
                >
                  <ChevronLeft className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              )}
              {hasNext && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    triggerHaptic('light')
                    setImageSendModal((prev) => (
                      prev && prev.activeIndex < prev.items.length - 1 ? { ...prev, activeIndex: prev.activeIndex + 1 } : prev
                    ))
                  }}
                  aria-label="Next photo"
                  title="Next photo (Right Arrow)"
                  className={`absolute right-[max(0.5rem,env(safe-area-inset-right,0px))] sm:right-[max(1.25rem,env(safe-area-inset-right,0px))] top-1/2 -translate-y-1/2 z-30 w-9 h-9 sm:w-11 sm:h-11 rounded-full flex items-center justify-center transition-all duration-200 hover:scale-105 active:scale-95 cursor-pointer ${glassCircleClass} ${
                    isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
                  }`}
                >
                  <ChevronRight className="w-5 h-5 sm:w-6 sm:h-6" />
                </button>
              )}

              <div
                key={activeItem.id || activeItem.url}
                className={`flex items-center justify-center w-full h-full ${
                  imageSendPresence.isClosing ? 'animate-viewer-image-exit' : 'animate-viewer-image'
                }`}
              >
                <img
                  src={activeItem.url}
                  alt="Selected"
                  style={{
                    transform: `rotate(${activeItem.rotation}deg)`,
                    transition: 'transform 0.2s cubic-bezier(0.16, 1, 0.3, 1)',
                  }}
                  className={`object-contain rounded-none sm:rounded-2xl transition-shadow ${
                    isLight
                      ? 'sm:shadow-[0_24px_80px_rgba(15,23,42,0.18)] sm:ring-1 sm:ring-slate-900/10'
                      : 'sm:shadow-[0_24px_80px_rgba(0,0,0,0.85)] sm:ring-1 sm:ring-white/10'
                  } ${
                    normalizedRotation % 180 !== 0
                      ? 'max-w-[82dvh] sm:max-w-[70dvh] max-h-[96vw] sm:max-h-[78vw]'
                      : 'max-h-[100dvh] sm:max-h-[78dvh] max-w-[100vw] sm:max-w-[84vw] w-auto h-auto'
                  }`}
                />
              </div>
            </div>

            {/* Floating Top Header Overlay */}
            <header
              onClick={(e) => e.stopPropagation()}
              className={`absolute top-0 inset-x-0 z-30 w-full flex items-center justify-between gap-2 pl-[max(0.75rem,env(safe-area-inset-left,0px))] pr-[max(0.75rem,env(safe-area-inset-right,0px))] sm:pl-[max(1.5rem,env(safe-area-inset-left,0px))] sm:pr-[max(1.5rem,env(safe-area-inset-right,0px))] pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-5 transition-[opacity,transform] duration-200 ${
                isLight
                  ? 'bg-gradient-to-b from-white/95 via-white/75 to-transparent'
                  : 'bg-gradient-to-b from-black/85 via-black/45 to-transparent'
              } ${
                imageSendPresence.isClosing ? 'animate-viewer-header-exit' : 'animate-viewer-header'
              }`}
            >
              <button
                type="button"
                onClick={handleRequestCloseImageSendModal}
                className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer shrink-0 ${glassCircleClass}`}
                title="Back / Discard"
                aria-label="Back"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>

              {/* Center Details */}
              <div className="flex-1 flex flex-col items-center min-w-0 px-1 text-center">
                <span className={`text-[13px] sm:text-[15px] font-bold tracking-tight truncate max-w-full ${isLight ? 'text-slate-900' : 'text-white'}`}>
                  {directChatTitle(getContactDisplayName(activeConversation), activeConversation, chatUser?.name) || 'Send Photo'}
                </span>
                <span className={`text-[10.5px] font-mono block truncate max-w-full ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                  {displayWidth && displayHeight ? `${displayWidth}×${displayHeight}` : ''}
                  {displaySizeLabel ? ` • ${displaySizeLabel}` : ''}
                  <span
                    className={`font-semibold ${
                      compressEnabled && !isGif
                        ? isLight ? 'text-amber-700' : 'text-[#facc15]'
                        : isLight ? 'text-emerald-700' : 'text-emerald-400'
                    }`}
                  >
                    {` • ${qualityLabel}`}
                  </span>
                </span>
              </div>

              {/* Right Tools: Reset, Compress Icon Toggle, Rotate 90° & Close */}
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                {!isGif && activeItem.rotation !== 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setImageSendModal((prev) => {
                        if (!prev || !prev.items[prev.activeIndex]) return prev
                        const next = [...prev.items]
                        next[prev.activeIndex] = { ...next[prev.activeIndex], rotation: 0 }
                        return { ...prev, items: next }
                      })
                    }}
                    title="Reset rotation"
                    aria-label="Reset rotation"
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer ${glassCircleClass}`}
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                )}
                {!isGif && (
                  <button
                    type="button"
                    aria-pressed={compressEnabled}
                    onClick={toggleCompression}
                    className={`h-9 sm:h-10 ${compressEnabled ? 'px-2.5 sm:px-3 gap-1.5' : 'w-9 sm:w-auto sm:px-3 sm:gap-1.5'} rounded-full text-[11px] font-bold flex items-center justify-center transition border backdrop-blur-xl cursor-pointer active:scale-95 ${
                      compressEnabled
                        ? isLight
                          ? 'bg-amber-500/20 border-amber-500/60 text-amber-800 shadow-md'
                          : 'bg-[#facc15]/20 border-[#facc15] text-[#facc15] shadow-md shadow-yellow-500/20'
                        : showOversizeSuggestion
                          ? isLight
                            ? 'bg-amber-50/95 border-amber-400 text-amber-800 ring-2 ring-amber-400/50 shadow-lg'
                            : 'bg-zinc-900/85 border-[#facc15]/60 text-[#facc15] ring-2 ring-[#facc15]/40 shadow-xl'
                          : glassCircleClass
                    }`}
                    title={
                      compressEnabled
                        ? 'Compression active — tap to send Original quality'
                        : 'Original quality — tap to compress photo before sending'
                    }
                    aria-label={
                      compressEnabled
                        ? 'Compression enabled, switch to Original quality'
                        : 'Compress photo'
                    }
                  >
                    <Minimize2 className="w-4 h-4 shrink-0" />
                    <span className={compressEnabled ? 'inline' : 'hidden sm:inline'}>
                      {compressEnabled ? 'Compressed' : 'Compress'}
                    </span>
                  </button>
                )}
                {!isGif && (
                  <button
                    type="button"
                    onClick={handleRotateActiveImage}
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition active:scale-95 cursor-pointer ${glassCircleClass} ${
                      isLight ? 'hover:text-amber-700' : 'hover:text-[#facc15]'
                    }`}
                    title="Rotate 90° (R)"
                    aria-label="Rotate 90 degrees"
                  >
                    <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleRequestCloseImageSendModal}
                  className={`hidden sm:flex w-10 h-10 rounded-full items-center justify-center transition-all active:scale-95 cursor-pointer group ${glassCircleClass} ${
                    isLight ? 'hover:bg-rose-500 hover:text-white hover:border-rose-500' : 'hover:bg-rose-500/85'
                  }`}
                  title="Close (Esc)"
                  aria-label="Close"
                >
                  <X className="w-5 h-5 transition-transform group-hover:scale-110" />
                </button>
              </div>
            </header>

            {/* Floating Bottom Controls Overlay */}
            <footer
              onClick={(e) => e.stopPropagation()}
              className={`absolute bottom-0 inset-x-0 z-30 w-full pt-8 pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] pl-[max(0rem,env(safe-area-inset-left,0px))] pr-[max(0rem,env(safe-area-inset-right,0px))] flex flex-col gap-2.5 transition-[opacity,transform] duration-200 ${
                isLight
                  ? 'bg-gradient-to-t from-white/95 via-white/80 to-transparent'
                  : 'bg-gradient-to-t from-black/90 via-black/65 to-transparent'
              } ${
                imageSendPresence.isClosing ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
              }`}
            >
              {/* Server Limit / Large File Compression Suggestion Pill */}
              {showOversizeSuggestion && (
                <div className="w-full max-w-2xl mx-auto px-3 sm:px-4">
                  <div
                    className={`flex items-center justify-between gap-2.5 rounded-2xl border px-3.5 py-2 backdrop-blur-xl shadow-lg text-xs ${
                      isLight
                        ? 'bg-amber-50/95 border-amber-300 text-amber-950'
                        : 'bg-[#1c1910]/95 border-[#facc15]/40 text-amber-100'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <AlertTriangle className={`w-4 h-4 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} />
                      <span className="truncate font-semibold">
                        {isActiveOversized
                          ? `Large file (${formatMediaByteSize(activeItem.file?.size || 0)}) exceeds ${CHAT_UPLOAD_LIMITS_MB.image} MB limit — compress to deliver`
                          : `${oversizedCount} large ${oversizedCount === 1 ? 'photo exceeds' : 'photos exceed'} ${CHAT_UPLOAD_LIMITS_MB.image} MB limit — compress to deliver`}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={toggleCompression}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-[11px] font-black shrink-0 shadow cursor-pointer hover:brightness-105 active:scale-95 transition"
                    >
                      <Minimize2 className="w-3 h-3" />
                      <span>Compress now</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Per-photo index & caption status indicator when sending multiple photos */}
              {totalItems > 1 && (
                <div className={`flex items-center justify-center gap-2 px-4 text-[10.5px] font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                  <span
                    className={`px-2.5 py-0.5 rounded-full border backdrop-blur-md ${
                      isLight ? 'bg-white/90 text-slate-800 border-slate-200 shadow-xs' : 'bg-white/10 text-zinc-200 border-white/15'
                    }`}
                  >
                    Photo {imageSendModal.activeIndex + 1} of {totalItems}
                  </span>
                  {captionedCount > 0 && (
                    <span className={isLight ? 'text-amber-700' : 'text-[#facc15]'}>
                      {captionedCount} {captionedCount === 1 ? 'caption' : 'captions'} added
                    </span>
                  )}
                </div>
              )}

              {/* Floating Thumbnail Strip */}
              <div
                ref={previewThumbStripRef}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-2xl border backdrop-blur-xl shadow-lg overflow-x-auto w-fit max-w-[calc(100%-1.5rem)] sm:max-w-xl mx-auto scrollbar-none ${
                  isLight
                    ? 'bg-white/80 border-slate-200/90'
                    : 'bg-zinc-900/75 border-white/15'
                }`}
              >
                {imageSendModal.items.map((item, idx) => (
                  <div
                    key={item.id}
                    data-preview-thumb-idx={idx}
                    onClick={() => setImageSendModal((prev) => ({ ...prev, activeIndex: idx }))}
                    className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-xl overflow-hidden cursor-pointer shrink-0 transition-all ${
                      idx === imageSendModal.activeIndex
                        ? 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-md shadow-yellow-500/20'
                        : 'opacity-55 hover:opacity-90'
                    }`}
                  >
                    <img
                      src={item.url}
                      alt=""
                      style={{ transform: `rotate(${item.rotation}deg)` }}
                      className="w-full h-full object-cover"
                    />
                    {Boolean(item.caption?.trim()) && (
                      <span
                        title="Caption added"
                        className="absolute bottom-1 left-1 w-2 h-2 rounded-full bg-[#facc15] ring-1 ring-black/80 shadow-xs"
                      />
                    )}
                    {totalItems > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation()
                          handleRemovePreviewImage(idx)
                        }}
                        className="absolute top-0.5 right-0.5 w-4 h-4 rounded-full bg-black/80 text-white flex items-center justify-center hover:bg-rose-500 transition cursor-pointer"
                        title="Remove"
                      >
                        <X className="w-2.5 h-2.5" />
                      </button>
                    )}
                  </div>
                ))}
                <button
                  type="button"
                  disabled={totalItems >= MAX_IMAGE_BATCH_COUNT}
                  onClick={() => {
                    pauseBlurShield(8000)
                    addMoreImagesInputRef.current?.click()
                  }}
                  className={`w-11 h-11 sm:w-12 sm:h-12 rounded-xl border border-dashed flex flex-col items-center justify-center gap-0.5 shrink-0 transition cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
                    isLight
                      ? 'border-slate-300 hover:border-amber-500 hover:bg-amber-50/70 text-slate-600 hover:text-amber-700'
                      : 'border-white/25 hover:border-yellow-400/60 hover:bg-white/5 text-zinc-400 hover:text-[#facc15]'
                  }`}
                  title={
                    totalItems >= MAX_IMAGE_BATCH_COUNT
                      ? `Maximum ${MAX_IMAGE_BATCH_COUNT} photos per batch`
                      : 'Add more photos'
                  }
                >
                  <Plus className="w-4 h-4" />
                  <span className="text-[9px] font-bold">Add</span>
                </button>
              </div>

              {/* Quick Emoji Strip */}
              {imageSendModal.showEmoji && (
                <div className="w-full max-w-2xl mx-auto px-4 pb-1 flex items-center justify-center gap-2 overflow-x-auto scrollbar-none animate-in fade-in slide-in-from-bottom-2">
                  {['❤️', '😂', '👍', '🔥', '😍', '🙏', '🎉', '💯', '👏', '🥳', '✨', '🚀'].map((em) => (
                    <button
                      key={em}
                      type="button"
                      onClick={() => handleCaptionChange((activeItem.caption || '') + em)}
                      className="text-xl p-1 hover:scale-125 active:scale-95 transition-transform cursor-pointer"
                    >
                      {em}
                    </button>
                  ))}
                </div>
              )}

              {/* Floating Caption Input Capsule + Send Button */}
              {totalItems === 1 && imageSendModal.viewOnce && (
                <div className="mb-2 flex justify-center px-3">
                  <span className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-medium backdrop-blur-sm ${
                    isLight
                      ? 'border-amber-300 bg-amber-50/95 text-amber-800 shadow-xs'
                      : 'border-amber-400/30 bg-amber-400/12 text-amber-300'
                  }`}>
                    <ViewOnceIcon size={13} />
                    <span>Photo disappears after being opened once</span>
                  </span>
                </div>
              )}
              <div className="w-full max-w-2xl mx-auto px-3 sm:px-4 flex items-center gap-2.5">
                <div
                  className={`flex-1 min-w-0 flex items-center gap-2 border rounded-full px-3.5 py-2 backdrop-blur-xl transition-all focus-within:border-yellow-500/50 focus-within:ring-2 focus-within:ring-yellow-500/15 ${
                    isLight
                      ? 'bg-white/95 border-slate-200 shadow-lg'
                      : 'bg-[#18181b]/90 border-white/15 shadow-2xl'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setImageSendModal((prev) => ({ ...prev, showEmoji: !prev.showEmoji }))}
                    className={`p-1 rounded-full transition shrink-0 cursor-pointer ${
                      imageSendModal.showEmoji
                        ? isLight ? 'text-amber-600' : 'text-[#facc15]'
                        : isLight ? 'text-slate-500 hover:text-slate-900' : 'text-zinc-400 hover:text-white'
                    }`}
                    title="Add emojis"
                  >
                    <Smile className="w-5 h-5" />
                  </button>
                  <input
                    type="text"
                    data-image-caption-input="true"
                    placeholder={
                      totalItems > 1
                        ? `Caption for photo ${imageSendModal.activeIndex + 1} of ${totalItems}...`
                        : 'Add a caption...'
                    }
                    value={activeItem.caption || ''}
                    onChange={(e) => handleCaptionChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault()
                        handleConfirmSendImages()
                      }
                    }}
                    maxLength={1000}
                    className={`flex-1 min-w-0 bg-transparent text-sm focus:outline-none focus-visible:outline-none focus:ring-0 focus-visible:ring-0 no-focus-outline ${
                      isLight ? 'text-slate-900 placeholder:text-slate-400' : 'text-white placeholder:text-zinc-500'
                    }`}
                  />
                  {activeItem.caption && (
                    <button
                      type="button"
                      onClick={() => handleCaptionChange('')}
                      className={`p-1 rounded-full shrink-0 transition cursor-pointer ${
                        isLight ? 'text-slate-400 hover:text-slate-700' : 'text-zinc-500 hover:text-white'
                      }`}
                      title="Clear caption"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                  {totalItems === 1 && (
                    <button
                      type="button"
                      onClick={() => setImageSendModal((prev) => (prev ? { ...prev, viewOnce: !prev.viewOnce } : prev))}
                      aria-pressed={Boolean(imageSendModal.viewOnce)}
                      aria-label={imageSendModal.viewOnce ? 'Turn off view once' : 'Send as view once'}
                      title={imageSendModal.viewOnce ? 'View once on — photo disappears after viewing' : 'View once off — tap to send a view-once photo'}
                      style={imageSendModal.viewOnce ? { '--vo-active-fg': '#09090b' } : undefined}
                      className={`flex h-8 w-8 items-center justify-center rounded-full transition-colors shrink-0 cursor-pointer active:scale-95 ${
                        imageSendModal.viewOnce
                          ? 'bg-amber-400 text-[#09090b]'
                          : isLight ? 'text-slate-500 hover:bg-slate-200/70 hover:text-slate-900' : 'text-zinc-400 hover:bg-white/10 hover:text-white'
                      }`}
                    >
                      <ViewOnceIcon size={19} active={Boolean(imageSendModal.viewOnce)} />
                    </button>
                  )}
                </div>

                {/* Floating Yellow Send Button */}
                <button
                  type="button"
                  onClick={() => handleConfirmSendImages()}
                  className="w-12 h-12 rounded-full bg-gradient-to-tr from-[#facc15] to-[#eab308] text-[#09090b] flex items-center justify-center shadow-lg shadow-yellow-500/30 hover:scale-105 active:scale-95 transition-all shrink-0 cursor-pointer disabled:opacity-50"
                  title="Send photo"
                >
                  <Send className="w-5 h-5 ml-0.5" />
                </button>
              </div>
            </footer>
          </div>
        )
      })(imageSendModal?.items?.length ? imageSendModal : imageSendPresence.data)}

      <ImageLightboxModal
        isLight={isLight}
        selectedPreviewImage={selectedPreviewImage}
        setSelectedPreviewImage={setSelectedPreviewImage}
        previewImages={previewImages}
        previewIndex={previewIndex}
        isClosingPreview={isClosingPreview}
        lightboxDialogRef={lightboxDialogRef}
        activeConversation={activeConversation}
        chatUser={chatUser}
        previewZoom={previewZoom}
        setPreviewZoom={setPreviewZoom}
        panOffset={panOffset}
        setPanOffset={setPanOffset}
        previewRotation={previewRotation}
        setPreviewRotation={setPreviewRotation}
        downloadingPreview={downloadingPreview}
        isFullscreen={isFullscreen}
        toggleFullscreen={toggleFullscreen}
        previewImageFailed={previewImageFailed}
        setPreviewImageFailed={setPreviewImageFailed}
        isPanningRef={isPanningRef}
        panStartRef={panStartRef}
        swipeTouchStartRef={swipeTouchStartRef}
        touchDistRef={touchDistRef}
        handleClosePreview={handleClosePreview}
        handleNextPreview={handleNextPreview}
        handlePrevPreview={handlePrevPreview}
        handleJumpToPreview={handleJumpToPreview}
        handleCopyMedia={handleCopyMedia}
        handleDownloadMedia={handleDownloadMedia}
        onCheckLocalArchive={async (msg) => {
          const state = useChatStore.getState()
          if (!state.chatUser?.id || !state.identityKeypair?.privateKey || !msg?.archive_version) return null
          try {
            return await readHistoryFile(state.chatUser.id, msg, state.identityKeypair)
          } catch {
            return null
          }
        }}
        onRequestResendMedia={(msg, senderLabel) => {
          handleClosePreview()
          if (!msg) return
          setReplyTo(msg)
          const requestText = 'This image is unavailable on my device. Could you please send it again?'
          setInputText((prev) => (prev && prev.trim() ? prev : requestText))
          setTimeout(() => {
            textareaRef.current?.focus?.()
            adjustTextareaHeight?.()
          }, 80)
          toast.success(
            senderLabel
              ? `Reply ready — tap Send to ask ${senderLabel} to resend`
              : 'Reply ready — tap Send to request resend'
          )
        }}
        onForwardPreviewImage={() => {
          const current = previewImages[previewIndex]
          const found = current?.id != null
            ? (messages || []).find((x) => sameId(x.id, current.id))
            : null
          const target = found || (current ? {
            id: current.id,
            message: current.caption || '',
            media_url: selectedPreviewImage,
            message_type: 'image',
          } : null)
          if (target) {
            setForwardMessage(target)
            setForwardSearch('')
          }
        }}
      />

      {/* ── GROUP INFO SHEET (members, rename, add/remove, leave) ── */}
      {contactInfoPresence.mounted && (activeConversation || contactInfoPresence.data)?.is_group && ((activeConversation) => (
        <div
          onClick={() => setShowContactInfoModal(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(contactInfoPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Group info"
            onClick={(e) => e.stopPropagation()}
            ref={contactDialogRef}
            tabIndex={-1}
            className={`flex max-h-[92dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-t shadow-2xl ${sheetModalMotionClass(contactInfoPresence.isClosing, 'md')} md:rounded-2xl md:border ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle breakpoint="md" onDismiss={() => setShowContactInfoModal(false)} />
            <div className={`flex shrink-0 items-center justify-between border-b px-4 py-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <div className="flex items-center gap-2">
                <Users className="h-4 w-4 text-amber-500" />
                <h3 className="text-sm font-bold">Group Info</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowContactInfoModal(false)}
                aria-label="Close group info"
                className="ui-icon-btn h-8 w-8"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="custom-scrollbar min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
              <div className="flex flex-col items-center gap-2 text-center">
                <div className="relative">
                  <div className={`flex h-20 w-20 items-center justify-center overflow-hidden rounded-3xl border text-2xl font-black ${isLight ? 'border-amber-200 bg-amber-50 text-amber-700' : 'border-amber-500/25 bg-amber-500/10 text-amber-300'}`}>
                    <AvatarImage
                      src={groupDetails?.avatar || activeConversation.contact_avatar}
                      className="h-full w-full object-cover"
                      fallback={<Users className="h-8 w-8" />}
                    />
                    {isUploadingGroupAvatar && (
                      <span className="absolute inset-0 flex items-center justify-center bg-black/50">
                        <Loader2 className="h-6 w-6 animate-spin text-white" />
                      </span>
                    )}
                  </div>
                  {activeGroupIsAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        pauseBlurShield(8000)
                        groupAvatarInputRef.current?.click()
                      }}
                      disabled={isUploadingGroupAvatar}
                      className="absolute -bottom-1 -right-1 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-amber-500 text-black shadow-md transition-all active:scale-95 disabled:opacity-60 dark:border-[#0f1114]"
                      title="Change group picture"
                      aria-label="Change group picture"
                    >
                      <Camera className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <input
                    ref={groupAvatarInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/avif,image/heic,image/heif"
                    className="hidden"
                    onChange={handleGroupAvatarChange}
                  />
                </div>
                {isEditingGroupName ? (
                  <div className="flex w-full items-center gap-1.5">
                    <input
                      type="text"
                      value={groupNameDraft}
                      onChange={(e) => setGroupNameDraft(e.target.value)}
                      maxLength={80}
                      autoFocus
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') { e.preventDefault(); handleRenameGroup() }
                        if (e.key === 'Escape') setIsEditingGroupName(false)
                      }}
                      className={`w-full rounded-xl border px-3 py-2 text-sm font-bold focus:outline-hidden focus:ring-2 ${isLight ? 'border-amber-300 bg-white text-slate-900 focus:ring-amber-400' : 'border-yellow-500/40 bg-[#18181b] text-zinc-100 focus:ring-yellow-500/30'}`}
                    />
                    <button
                      type="button"
                      onClick={handleRenameGroup}
                      disabled={groupActionBusy}
                      className="shrink-0 rounded-xl bg-amber-500 p-2 text-black disabled:opacity-60"
                      aria-label="Save group name"
                    >
                      <Check className="h-4 w-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsEditingGroupName(false)}
                      className={`shrink-0 rounded-xl border p-2 ${isLight ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-zinc-700 bg-zinc-800 text-zinc-300'}`}
                      aria-label="Cancel rename"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center justify-center gap-2">
                    <h3 className="text-lg font-black tracking-tight">{activeConversation.contact_name || 'Group'}</h3>
                    {activeGroupIsAdmin && (
                      <button
                        type="button"
                        onClick={() => {
                          setGroupNameDraft(activeConversation.contact_name || '')
                          setIsEditingGroupName(true)
                        }}
                        className={`rounded-lg border p-1.5 ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-yellow-500/30 bg-yellow-500/10 text-[#facc15]'}`}
                        title="Rename group"
                        aria-label="Rename group"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                )}
                <p className={`text-xs font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  {activeGroupMemberCount} member{activeGroupMemberCount === 1 ? '' : 's'}
                  {groupDetails?.is_creator ? ' · You own this group' : activeGroupIsAdmin ? ' · You are an admin' : ''}
                  {otherOnlineCount > 0 && ' · ' + otherOnlineCount + (otherOnlineCount === 1 ? ' other online' : ' others online')}
                </p>
              </div>

              {groupError && <button type="button" onClick={refreshGroupDetails}
                className="w-full rounded-xl bg-rose-500/10 p-3 text-xs text-rose-500">{groupError} · Retry</button>}
              {groupDetails && <GroupTools key={groupDetails.id} group={groupDetails} userId={chatUser?.id}
                admin={activeGroupIsAdmin} busy={toolBusy || groupActionBusy} onAction={groupAction}
                focusPoll={focusGroupPoll} confirm={requestConfirm} muted={isRoomMuted(activeRoomId)}
                isLight={isLight}
                shortcuts={[
                  () => { setShowContactInfoModal(false); setIsSearchingChat(true); setTimeout(() => chatSearchInputRef.current?.focus(), 180) },
                  () => { setShowContactInfoModal(false); setShowMuteModal(true) },
                  () => { setShowContactInfoModal(false); setShowWallpaperModal(true) },
                  () => { setShowContactInfoModal(false); setShowStarredModal(true) },
                ]} />}

              <div className={`rounded-2xl border p-3 text-left ${isLight ? 'border-slate-200 bg-slate-50' : 'border-white/[0.07] bg-white/[0.03]'}`}>
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className={`text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Description</span>
                  {activeGroupIsAdmin && !isEditingGroupDescription && (
                    <button
                      type="button"
                      onClick={() => {
                        setGroupDescriptionDraft(activeGroupSettings.description || '')
                        setIsEditingGroupDescription(true)
                      }}
                      className={`rounded-lg border px-2 py-1 text-[10px] font-bold transition-all active:scale-95 ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-yellow-500/30 bg-yellow-500/10 text-[#facc15]'}`}
                    >
                      {activeGroupSettings.description ? 'Edit' : 'Add'}
                    </button>
                  )}
                </div>
                {isEditingGroupDescription ? (
                  <div className="space-y-2">
                    <textarea
                      value={groupDescriptionDraft}
                      onChange={(e) => setGroupDescriptionDraft(e.target.value)}
                      maxLength={512}
                      rows={3}
                      autoFocus
                      placeholder="What is this group about?"
                      className={`w-full resize-none rounded-xl border px-3 py-2 text-xs focus:outline-hidden focus:ring-2 ${isLight ? 'border-amber-300 bg-white text-slate-900 focus:ring-amber-400' : 'border-yellow-500/40 bg-[#18181b] text-zinc-100 focus:ring-yellow-500/30'}`}
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setIsEditingGroupDescription(false)}
                        className={`rounded-xl border px-2.5 py-1.5 text-[11px] font-bold ${isLight ? 'border-slate-300 bg-slate-100 text-slate-700' : 'border-zinc-700 bg-zinc-800 text-zinc-300'}`}
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveGroupDescription}
                        disabled={groupActionBusy}
                        className="rounded-xl bg-amber-500 px-2.5 py-1.5 text-[11px] font-bold text-black disabled:opacity-60"
                      >
                        Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <p className={`whitespace-pre-wrap break-words text-xs ${activeGroupSettings.description ? (isLight ? 'text-slate-700' : 'text-zinc-200') : (isLight ? 'text-slate-400' : 'text-zinc-500')}`}>
                    {activeGroupSettings.description || (activeGroupIsAdmin ? 'Add a description for this group.' : 'No description added.')}
                  </p>
                )}
              </div>

              {activeGroupIsAdmin && (
                <div>
                  <div className={`mb-1.5 text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Group controls</div>
                  <div className={`divide-y overflow-hidden rounded-2xl border ${isLight ? 'divide-slate-100 border-slate-200' : 'divide-white/[0.05] border-white/[0.07]'}`}>
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>Only admins can send messages</p>
                        <p className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Members can read, but only admins can post.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activeGroupSettings.only_admins_post}
                        aria-label="Only admins can send messages"
                        onClick={() => {
                          triggerHaptic('light')
                          handleToggleGroupSetting('only_admins_post', !activeGroupSettings.only_admins_post)
                        }}
                        disabled={groupActionBusy}
                        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${activeGroupSettings.only_admins_post ? 'bg-amber-500' : (isLight ? 'bg-slate-300' : 'bg-zinc-700')}`}
                      >
                        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${activeGroupSettings.only_admins_post ? 'left-[22px]' : 'left-0.5'}`} />
                      </button>
                    </div>
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className={`text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>Members can add people</p>
                        <p className={`text-[10px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Allow any member to add their friends to this group.</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={activeGroupSettings.members_can_add}
                        aria-label="Members can add people"
                        onClick={() => {
                          triggerHaptic('light')
                          handleToggleGroupSetting('members_can_add', !activeGroupSettings.members_can_add)
                        }}
                        disabled={groupActionBusy}
                        className={`relative h-6 w-11 shrink-0 rounded-full transition-colors disabled:opacity-60 ${activeGroupSettings.members_can_add ? 'bg-amber-500' : (isLight ? 'bg-slate-300' : 'bg-zinc-700')}`}
                      >
                        <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow-sm transition-all ${activeGroupSettings.members_can_add ? 'left-[22px]' : 'left-0.5'}`} />
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                {activeGroupCanAddMembers && (
                  <button
                    type="button"
                    disabled={!groupDetails || !availablePlaces}
                    onClick={() => {
                      triggerHaptic('light')
                      setAddGroupMemberIds([])
                      setShowAddGroupMembers(true)
                      fetchFriendsAndRequests()
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold transition-all active:scale-95 ${isLight ? 'border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100' : 'border-amber-500/25 bg-amber-500/10 text-amber-300 hover:bg-amber-500/15'}`}
                  >
                    <UserPlus className="h-4 w-4" />
                    {availablePlaces ? 'Add members' : 'Group full · 50'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleLeaveGroup}
                  disabled={groupActionBusy}
                  className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2.5 text-xs font-bold text-rose-500 transition-all active:scale-95 disabled:opacity-60 ${isLight ? 'border-rose-200 bg-rose-50 hover:bg-rose-100' : 'border-rose-500/25 bg-rose-500/10 hover:bg-rose-500/15'} ${activeGroupCanAddMembers ? '' : 'col-span-2'}`}
                >
                  <LogOut className="h-4 w-4" />
                  Leave group
                </button>
              </div>

              <div>
                <div className={`mb-1.5 flex items-center justify-between text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  <span>Members</span>
                  {groupDetailsLoading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                </div>
                {groupDetails && <GroupPersonSearch label="Search members" query={memberQuery} setQuery={setMemberQuery}
                  admins={adminsOnly} setAdmins={setAdminsOnly} />}
                <div className={`divide-y overflow-hidden rounded-2xl border ${isLight ? 'divide-slate-100 border-slate-200' : 'divide-white/[0.05] border-white/[0.07]'}`}>
                  {activeGroupMembers.length === 0 && groupDetailsLoading ? (
                    <div className={`px-3 py-4 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Loading members…</div>
                  ) : activeGroupMembers.length === 0 ? (
                    <div className={`px-3 py-4 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>No members loaded.</div>
                  ) : !visibleGroupMembers.length ? (
                    <p className="p-4 text-center text-xs opacity-75">No matching members</p>
                  ) : visibleGroupMembers.map((member) => {
                    const memberId = member.id
                    const isMe = sameId(memberId, chatUser?.id)
                    const isCreator = sameId(memberId, groupDetails?.creator_id)
                    const canRemove = activeGroupIsAdmin && !isMe && !isCreator
                    return (
                      <div key={memberId} className="flex flex-wrap items-center gap-2 px-3 py-2">
                        <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-xs font-bold ${isLight ? 'border-slate-200 bg-amber-50 text-amber-800' : 'border-white/10 bg-[#1a1d22] text-amber-300'}`}>
                          <AvatarImage
                            src={member.profile_image}
                            className="h-full w-full object-cover"
                            fallback={(member.name || member.username || 'U')[0]?.toUpperCase()}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-xs font-bold ${isLight ? 'text-slate-900' : 'text-white'}`}>
                            {member.name || member.username || 'Member'}{isMe ? ' (you)' : ''}
                          </p>
                          {member.username && (
                            <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{member.username}</p>
                          )}
                          {member.member_tag && <p className="truncate text-[11px] opacity-80">{member.member_tag}</p>}
                        </div>
                        {(isCreator || member.role === 'admin') && (
                          <span className="shrink-0 rounded-full border border-amber-500/30 bg-amber-500/10 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
                            {isCreator ? 'Owner' : 'Admin'}
                          </span>
                        )}
                        {canRemove && <MemberOptions member={member} owner={groupDetails.is_creator}
                          onRole={confirmMemberRole} onRemove={handleRemoveGroupMember} onTransfer={transferOwnership}
                          busy={groupActionBusy || toolBusy} />}
                      </div>
                    )
                  })}
                </div>
              </div>
              {renderSharedMediaPanel(activeConversation)}
            </div>
          </div>
        </div>
      ))(activeConversation || contactInfoPresence.data)}

      {/* ── ADD GROUP MEMBERS SHEET ── */}
      {addGroupMembersPresence.mounted && (activeConversation || addGroupMembersPresence.data)?.is_group && (
        <div
          onClick={() => setShowAddGroupMembers(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(addGroupMembersPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Add group members"
            onClick={(e) => e.stopPropagation()}
            ref={addGroupMembersDialogRef}
            tabIndex={-1}
            className={`flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:pb-4 shadow-2xl ${sheetModalMotionClass(addGroupMembersPresence.isClosing, 'md')} md:rounded-2xl ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle breakpoint="md" onDismiss={() => setShowAddGroupMembers(false)} />
            <div className={`mb-3 flex items-center justify-between border-b pb-2 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <h3 className="flex items-center gap-2 text-sm font-bold"><UserPlus className="h-4 w-4 text-amber-500" /> Add members</h3>
              <button type="button" onClick={() => setShowAddGroupMembers(false)} aria-label="Close add members" className="ui-icon-btn h-8 w-8"><X className="h-4 w-4" /></button>
            </div>
            <GroupPersonSearch label="Search friends" query={friendQuery} setQuery={setFriendQuery}
              count={addGroupMemberIds.length + ' / ' + availablePlaces} />
            <div className="custom-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto py-1">
              {addableGroupFriends.length === 0 ? (
                <p className={`px-2 py-6 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>All your friends are already in this group.</p>
              ) : !visibleAddFriends.length ? (
                <p className="p-4 text-center text-xs opacity-75">No matching friends</p>
              ) : visibleAddFriends.map((friend) => {
                const id = Number(friend.friend_id ?? friend.id)
                const selected = addGroupMemberIds.includes(id)
                return (
                  <button
                    key={id}
                    aria-pressed={selected}
                    disabled={!selected && addGroupMemberIds.length >= availablePlaces}
                    type="button"
                    onClick={() => setAddGroupMemberIds((prev) => (selected ? prev.filter((x) => x !== id) : [...prev, id]))}
                    className={`flex disabled:opacity-40 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${selected ? (isLight ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/10') : (isLight ? 'border-slate-200 bg-white hover:bg-slate-50' : 'border-white/[0.07] bg-[#14161a] hover:bg-white/[0.04]')}`}
                  >
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border text-xs font-bold ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/10 bg-[#1a1d22] text-zinc-200'}`}>
                      <AvatarImage
                        src={friend.profile_image}
                        className="h-full w-full object-cover"
                        fallback={(friend.name || friend.username || 'U')[0]?.toUpperCase()}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{friend.name || friend.username || 'Friend'}</p>
                      {friend.username && <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{friend.username}</p>}
                    </div>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-amber-500 bg-amber-500 text-black' : isLight ? 'border-slate-300' : 'border-zinc-600'}`}>
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className={`mt-3 flex items-center justify-end gap-2 border-t pt-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <button type="button" onClick={() => setShowAddGroupMembers(false)} className={`rounded-xl px-3 py-2 text-xs font-bold ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/[0.06] text-zinc-300'}`}>Cancel</button>
              <button
                type="button"
                onClick={handleAddGroupMembers}
                disabled={groupActionBusy || !addGroupMemberIds.length || addGroupMemberIds.length > availablePlaces}
                className="rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-black disabled:opacity-60"
              >
                {groupActionBusy ? 'Adding…' : `Add ${addGroupMemberIds.length || ''}`.trim()}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CREATE GROUP SHEET ── */}
      {createGroupPresence.mounted && (
        <div
          onClick={() => setShowCreateGroupModal(false)}
          className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs ${backdropMotionClass(createGroupPresence.isClosing)} md:items-center md:bg-black/50 md:p-4`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Create group"
            onClick={(e) => e.stopPropagation()}
            ref={createGroupDialogRef}
            tabIndex={-1}
            className={`flex max-h-[88dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border p-4 pb-[max(1rem,env(safe-area-inset-bottom,0px))] md:pb-4 shadow-2xl ${sheetModalMotionClass(createGroupPresence.isClosing, 'md')} md:rounded-2xl ${isLight ? 'border-slate-200 bg-white text-slate-900' : 'border-white/[0.07] bg-[#0f1114] text-white'}`}
          >
            <SheetGrabHandle breakpoint="md" onDismiss={() => setShowCreateGroupModal(false)} />
            <div className={`mb-3 flex items-center justify-between border-b pb-2 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <h3 className="flex items-center gap-2 text-sm font-bold"><Users className="h-4 w-4 text-amber-500" /> New group</h3>
              <button type="button" onClick={() => setShowCreateGroupModal(false)} aria-label="Close create group" className="ui-icon-btn h-8 w-8"><X className="h-4 w-4" /></button>
            </div>
            <div className="mb-3">
              <div className="mb-1 flex items-center justify-between">
                <label
                  htmlFor="new-group-name-input"
                  className={`text-[11px] font-bold uppercase tracking-wider ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}
                >
                  Group name <span className="text-amber-500">*</span>
                </label>
                <span className={`text-[10px] font-medium ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Min 2 characters
                </span>
              </div>
              <input
                id="new-group-name-input"
                ref={newGroupNameInputRef}
                type="text"
                value={newGroupName}
                onChange={(e) => {
                  setNewGroupName(e.target.value)
                  if (newGroupError?.field === 'name') setNewGroupError(null)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    handleCreateGroup()
                  }
                }}
                placeholder="Enter group name"
                maxLength={80}
                aria-invalid={newGroupError?.field === 'name'}
                className={`w-full rounded-xl border px-3 py-2.5 text-base md:text-sm font-semibold focus:outline-hidden focus:ring-2 ${
                  newGroupError?.field === 'name'
                    ? (isLight ? 'border-rose-400 bg-rose-50/40 text-slate-900 focus:ring-rose-300' : 'border-rose-500/70 bg-[#18181b] text-zinc-100 focus:ring-rose-500/30')
                    : (isLight ? 'border-slate-200 bg-slate-50 text-slate-900 focus:ring-amber-400' : 'border-white/10 bg-[#18181b] text-zinc-100 focus:ring-yellow-500/30')
                }`}
              />
              {newGroupError?.field === 'name' && (
                <p role="alert" className="mt-1 text-[11px] font-semibold text-rose-500">
                  {newGroupError.message}
                </p>
              )}
            </div>
            <div className={`mb-1.5 flex items-center justify-between text-[11px] font-black uppercase tracking-wider ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              <span>Add friends · {newGroupValidation.memberIds.length} selected</span>
              {newGroupError?.field === 'members' && (
                <span role="alert" className="text-[10px] font-semibold normal-case tracking-normal text-rose-500">
                  {newGroupError.message}
                </span>
              )}
            </div>
            <GroupPersonSearch label="Search friends" query={friendQuery} setQuery={setFriendQuery}
              count={newGroupMemberIds.length + ' / ' + 49} />
            <div className="custom-scrollbar min-h-0 flex-1 space-y-1.5 overflow-y-auto py-1">
              {selectableGroupFriends.length === 0 ? (
                <p className={`px-2 py-6 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Add friends first, then create a group with them.</p>
              ) : !visibleCreateFriends.length ? (
                <p className="p-4 text-center text-xs opacity-75">No matching friends</p>
              ) : visibleCreateFriends.map((friend) => {
                const id = Number(friend.friend_id ?? friend.id)
                const selected = newGroupMemberIds.includes(id)
                return (
                  <button
                    key={id}
                    aria-pressed={selected}
                    disabled={!selected && newGroupMemberIds.length >= 49}
                    type="button"
                    onClick={() => toggleNewGroupMember(id)}
                    className={`flex disabled:opacity-40 w-full items-center gap-2.5 rounded-xl border px-3 py-2 text-left transition-colors ${selected ? (isLight ? 'border-amber-300 bg-amber-50' : 'border-amber-500/40 bg-amber-500/10') : (isLight ? 'border-slate-200 bg-white hover:bg-slate-50' : 'border-white/[0.07] bg-[#14161a] hover:bg-white/[0.04]')}`}
                  >
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-full border text-xs font-bold ${isLight ? 'border-slate-200 bg-slate-100 text-slate-700' : 'border-white/10 bg-[#1a1d22] text-zinc-200'}`}>
                      <AvatarImage
                        src={friend.profile_image}
                        className="h-full w-full object-cover"
                        fallback={(friend.name || friend.username || 'U')[0]?.toUpperCase()}
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-bold">{friend.name || friend.username || 'Friend'}</p>
                      {friend.username && <p className={`truncate text-[10px] font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>@{friend.username}</p>}
                    </div>
                    <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border ${selected ? 'border-amber-500 bg-amber-500 text-black' : isLight ? 'border-slate-300' : 'border-zinc-600'}`}>
                      {selected && <Check className="h-3.5 w-3.5" />}
                    </span>
                  </button>
                )
              })}
            </div>
            <div className={`mt-3 flex items-center justify-end gap-2 border-t pt-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
              <button type="button" onClick={() => setShowCreateGroupModal(false)} className={`rounded-xl px-3 py-2 text-xs font-bold ${isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/[0.06] text-zinc-300'}`}>Cancel</button>
              <button
                type="button"
                onClick={handleCreateGroup}
                disabled={creatingGroup}
                aria-disabled={creatingGroup || !newGroupValidation.valid}
                className={`rounded-xl px-3 py-2 text-xs font-bold transition-colors ${
                  creatingGroup || !newGroupValidation.valid
                    ? (isLight ? 'bg-amber-200 text-amber-900/60' : 'bg-amber-500/25 text-amber-200/70')
                    : 'bg-amber-500 text-black hover:bg-amber-400 active:scale-[0.98] cursor-pointer'
                } disabled:opacity-60`}
              >
                {creatingGroup ? 'Creating…' : 'Create group'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ── CONTACT PROFILE & SECURITY MODAL (Telegram / WhatsApp Luxury Standard) ── */}
      {contactInfoPresence.mounted && (activeConversation || contactInfoPresence.data) && !(activeConversation || contactInfoPresence.data)?.is_group && ((activeConversation) => (
        <div
          onClick={() => setShowContactInfoModal(false)}
          className={`fixed inset-0 bg-black/70 md:bg-black/40 backdrop-blur-xs z-50 flex items-end md:items-stretch justify-center md:justify-end p-0 ${backdropMotionClass(contactInfoPresence.isClosing)}`}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Contact profile"
            onClick={(e) => e.stopPropagation()}
            ref={contactDialogRef}
            tabIndex={-1}
            className={`w-full max-w-md md:max-w-[420px] lg:max-w-[450px] md:h-full max-h-[92dvh] md:max-h-full rounded-t-[24px] md:rounded-none md:rounded-l-3xl border-t md:border-t-0 md:border-l shadow-2xl overflow-hidden ${drawerMotionClass(contactInfoPresence.isClosing, 'md')} flex flex-col jdlx-privacy-sensitive ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-400/30' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Top Sheet Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/10 via-yellow-500/5 to-transparent shrink-0">
              <SheetGrabHandle breakpoint="md" onDismiss={() => setShowContactInfoModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5" />
                    Contact Info
                  </span>
                  {Boolean(activeConversation?.screenshot_protection || activeConversation?.profile_screenshot_protection) && (
                    <span className="px-1.5 py-0.2 rounded-full text-[8.5px] font-bold uppercase tracking-wider bg-emerald-500/15 border border-emerald-500/30 text-emerald-500 flex items-center gap-1">
                      <Lock className="w-2.5 h-2.5" />
                      <span>Protected</span>
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      const el = document.getElementById('contact-chat-settings-section')
                      if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' })
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Friend & Chat Settings"
                    aria-label="Friend and chat settings"
                  >
                    <Settings className="w-4 h-4 text-amber-500" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(false)
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Close (Esc)"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-5 sm:px-6 py-2 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] sm:pb-6 space-y-4 custom-scrollbar">
              {/* Avatar & Contact Details (Item 3.3: Luxury Avatar & Ambient Glow) */}
              <div className="flex flex-col items-center text-center pt-2 pb-1">
                <div 
                  onClick={() => {
                    if (activeConversation.contact_avatar) {
                      triggerHaptic('light')
                      openLightbox(
                        resolveMediaUrl(activeConversation.contact_avatar),
                        [{
                          url: resolveMediaUrl(activeConversation.contact_avatar),
                          id: 'contact-avatar',
                          caption: '',
                          sender_name: getContactDisplayName(activeConversation),
                          subtitle: activeConversation.contact_username ? `@${activeConversation.contact_username}` : '',
                          title: 'Profile Photo',
                          is_avatar: true
                        }]
                      )
                    }
                  }}
                  className={`relative group cursor-pointer ${activeConversation.contact_avatar ? 'hover:scale-[1.03] active:scale-95' : ''} transition-all duration-300`}
                  title={activeConversation.contact_avatar ? "Click to view full photo" : ""}
                >
                  {/* Multi-layered Ambient Glow Aura */}
                  <div 
                    className={`absolute -inset-3 sm:-inset-4 rounded-[42px] blur-2xl pointer-events-none -z-10 animate-ambient-glow transition-all duration-700 ${
                      peerTyping
                        ? 'bg-gradient-to-tr from-amber-500/40 via-yellow-400/40 to-amber-600/30'
                        : isContactOnline
                          ? 'bg-gradient-to-tr from-emerald-500/35 via-yellow-400/30 to-amber-500/25'
                          : isLight
                            ? 'bg-gradient-to-tr from-amber-400/20 to-yellow-300/25'
                            : 'bg-gradient-to-tr from-yellow-500/15 via-amber-500/10 to-transparent'
                    }`} 
                  />

                  {/* Luxury Squircle Bezel with Gold Gradient Rim */}
                  <div className={`p-1 rounded-[34px] bg-gradient-to-tr transition-all duration-300 shadow-2xl ${
                    peerTyping
                      ? 'from-amber-400 via-yellow-400 to-amber-600 shadow-amber-500/20'
                      : isContactOnline
                        ? 'from-[#facc15] via-emerald-400/70 to-[#eab308] shadow-emerald-500/15'
                        : isLight
                          ? 'from-amber-200 via-amber-300 to-amber-400 shadow-amber-500/20'
                          : 'from-yellow-500/40 via-amber-500/20 to-[#27272a] shadow-yellow-500/15'
                  }`}>
                    <div className={`w-24 h-24 sm:w-28 sm:h-28 rounded-[30px] flex items-center justify-center font-black text-3xl border overflow-hidden relative shadow-inner ${
                      isLight 
                        ? 'bg-gradient-to-tr from-amber-100 to-amber-200 text-amber-800 border-white/80' 
                        : 'bg-gradient-to-tr from-[#1a1a20] to-[#121215] text-[#facc15] border-white/10'
                    }`}>
                      <AvatarImage
                        src={activeConversation.contact_avatar}
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105 jdlx-protected-image"
                        fallback={getContactDisplayName(activeConversation)?.[0]?.toUpperCase() || 'U'}
                        {...protectedMediaProps}
                      />
                    </div>
                  </div>

                  {/* Online / Typing Glowing Pulse Beacon Badge */}
                  {peerTyping ? (
                    <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center pointer-events-none z-10" title="Typing a message…">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-amber-400 opacity-75" />
                      <span className="relative inline-flex h-5 w-5 rounded-full bg-amber-500 border-2 border-white dark:border-[#121215] shadow-md items-center justify-center text-black">
                        <PenLine className="w-2.5 h-2.5 stroke-[2.5]" />
                      </span>
                    </span>
                  ) : isContactOnline ? (
                    <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center pointer-events-none z-10" title="Online now">
                      <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                      <span className="relative inline-flex h-4.5 w-4.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#121215] shadow-md presence-beacon ring-2 ring-emerald-500/30" />
                    </span>
                  ) : null}

                  {/* Hover Fullscreen Overlay Hint */}
                  {activeConversation.contact_avatar && (
                    <span className="absolute inset-1 rounded-[30px] bg-black/40 opacity-0 group-hover:opacity-100 flex items-center justify-center text-white text-xs font-bold transition-opacity backdrop-blur-[1px]">
                      <Maximize2 className="w-6 h-6 text-white drop-shadow-md transition-transform duration-200 group-hover:scale-110" />
                    </span>
                  )}
                </div>

                <div className="mt-3.5 space-y-1.5 w-full">
                  {/* Custom Nickname Editor / Display (Item 2.5) */}
                  {isEditingNickname ? (
                    <div className="flex items-center justify-center gap-1.5 px-2 max-w-sm mx-auto">
                      <div className="relative flex-1">
                        <input
                          type="text"
                          value={nicknameDraft}
                          onChange={(e) => setNicknameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter') {
                              e.preventDefault()
                              triggerHaptic('light')
                              saveContactCustomData(activeConversation, { nickname: nicknameDraft.trim() })
                              setIsEditingNickname(false)
                              toast.success(nicknameDraft.trim() ? 'Custom name saved on this device!' : 'Name reset to original')
                            } else if (e.key === 'Escape') {
                              setIsEditingNickname(false)
                              setNicknameDraft(getContactCustomNickname(activeConversation))
                            }
                          }}
                          placeholder={`Custom name for ${activeConversation.contact_name || 'friend'}…`}
                          autoFocus
                          maxLength={32}
                          className={`w-full px-3 py-1.5 text-xs sm:text-sm font-bold rounded-xl border focus:outline-hidden focus:ring-2 transition-all ${
                            isLight
                              ? 'bg-white border-amber-300 text-slate-900 focus:ring-amber-400'
                              : 'bg-[#18181b] border-yellow-500/40 text-zinc-100 focus:ring-yellow-500/30'
                          }`}
                        />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          saveContactCustomData(activeConversation, { nickname: nicknameDraft.trim() })
                          setIsEditingNickname(false)
                          toast.success(nicknameDraft.trim() ? 'Custom name saved on this device!' : 'Name reset to original')
                        }}
                        className="p-1.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-black font-bold transition cursor-pointer shadow-xs shrink-0"
                        title="Save custom name"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          setIsEditingNickname(false)
                          setNicknameDraft(getContactCustomNickname(activeConversation))
                        }}
                        className={`p-1.5 rounded-xl border transition cursor-pointer shrink-0 ${
                          isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                        }`}
                        title="Cancel"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center">
                      <div className="flex items-center justify-center gap-2">
                        <h3 
                          onClick={() => {
                            triggerHaptic('light')
                            setNicknameDraft(getContactCustomNickname(activeConversation) || activeConversation.contact_name || '')
                            setIsEditingNickname(true)
                          }}
                          className="text-lg sm:text-xl font-black tracking-tight cursor-pointer hover:opacity-85 transition-opacity"
                          title="Click to edit name on this device"
                        >
                          {getContactDisplayName(activeConversation)}
                        </h3>
                        {activeVerificationState === 'changed' ? (
                          <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0" title="Security Key Changed — Re-verify" />
                        ) : activeVerificationState === 'verified' ? (
                          <ShieldCheck className="w-5 h-5 text-emerald-500 shrink-0" title="Security Code Verified" />
                        ) : (
                          <ShieldCheck className={`w-5 h-5 shrink-0 ${isLight ? 'text-amber-600' : 'text-[#facc15]'}`} title="Verified JDLX Contact" />
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setNicknameDraft(getContactCustomNickname(activeConversation) || activeConversation.contact_name || '')
                            setIsEditingNickname(true)
                          }}
                          className={`p-1.5 rounded-xl border transition-all cursor-pointer shadow-xs active:scale-95 ${
                            isLight 
                              ? 'bg-amber-50 hover:bg-amber-100 border-amber-200 text-amber-800' 
                              : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/30 text-[#facc15]'
                          }`}
                          title={getContactCustomNickname(activeConversation) ? "Edit custom nickname" : "Set custom name on this device"}
                          aria-label="Edit contact name"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      {/* If custom nickname is set, show original contact name below */}
                      {getContactCustomNickname(activeConversation) && (
                        <div className="flex items-center gap-1 pt-0.5 text-[11px] font-semibold opacity-65">
                          <Tag className="w-3 h-3 text-amber-500" />
                          <span>Original: {activeConversation.contact_name}</span>
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('light')
                              saveContactCustomData(activeConversation, { nickname: '' })
                              setNicknameDraft('')
                              toast.success('Nickname reset to original name')
                            }}
                            className="text-[10px] text-rose-500 hover:underline ml-1 cursor-pointer font-bold"
                            title="Reset to original name"
                          >
                            (Reset)
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Copyable @username pill with micro-interaction (Item 3.3) */}
                  <div>
                    <button
                      type="button"
                      onClick={async () => {
                        triggerHaptic('light')
                        const username = activeConversation.contact_username
                        if (!username) {
                          toast.error('This contact has no username set')
                          return
                        }
                        const handle = `@${username}`
                        const copied = await copyTextToClipboard(handle)
                        if (copied) {
                          setCopiedUsername(true)
                          toast.success('Username copied to clipboard!')
                          setTimeout(() => setCopiedUsername(false), 2000)
                        } else {
                          toast.error('Could not copy username')
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-1.2 rounded-full text-xs font-mono font-bold border transition-all duration-200 active:scale-95 cursor-pointer shadow-xs ${
                        copiedUsername
                          ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/40 ring-2 ring-emerald-400/20'
                          : isLight 
                            ? 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100' 
                            : 'bg-yellow-500/10 text-[#facc15] border-yellow-500/30 hover:bg-yellow-500/20'
                      }`}
                      title="Click to copy handle"
                    >
                      {activeConversation.contact_username ? (
                        <>
                          <span>@{activeConversation.contact_username}</span>
                          {copiedUsername ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-500 animate-in zoom-in duration-200" />
                              <span className="text-[10px] font-sans font-black text-emerald-500 tracking-tight">Copied!</span>
                            </>
                          ) : (
                            <Copy className="w-3 h-3 opacity-60" />
                          )}
                        </>
                      ) : (
                        <span className="text-rose-400">No username</span>
                      )}
                    </button>
                  </div>

                  {/* Live Status Indicator Badge (Item 3.3) */}
                  <div className="flex items-center justify-center pt-0.5">
                    <div className={`inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold border transition-all shadow-xs ${
                      peerTyping
                        ? 'bg-amber-500/15 text-amber-500 border-amber-500/30 ring-2 ring-amber-400/20 animate-pulse'
                        : isContactOnline
                          ? isLight
                            ? 'bg-emerald-50 text-emerald-700 border-emerald-200 shadow-emerald-500/5'
                            : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30 shadow-emerald-500/10'
                          : isLight
                            ? 'bg-slate-100 text-slate-500 border-slate-200'
                            : 'bg-[#18181b] text-zinc-400 border-white/[0.07]'
                    }`}>
                      <span className="relative flex h-2 w-2 shrink-0">
                        {isContactOnline && !peerTyping && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        )}
                        {peerTyping && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                        )}
                        <span className={`relative inline-flex rounded-full h-2 w-2 ${
                          peerTyping ? 'bg-amber-400' : isContactOnline ? 'bg-emerald-500' : 'bg-zinc-400 opacity-60'
                        }`} />
                      </span>
                      <span className="tracking-tight">
                        {peerTyping ? 'typing a message…' : (isContactOnline ? 'Active now' : 'Offline')}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              {/* Quick Action Tiles (Telegram & WhatsApp Style: Audio, Video, Search, Mute) */}
              <div className="grid grid-cols-4 gap-2 sm:gap-2.5 pt-1">
                {/* 1. Voice Call */}
                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false)
                    if (activeConversation?.is_group) openGroupCallPicker('voice')
                    else startCall('voice')
                  }}
                  disabled={callStarting || groupCallSessionActive || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Voice call"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Phone className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Audio</span>
                    <span className="text-[9px] font-medium opacity-50">Call</span>
                  </div>
                </button>

                {/* 2. Video Call */}
                <button
                  type="button"
                  onClick={() => {
                    setShowContactInfoModal(false)
                    if (activeConversation?.is_group) openGroupCallPicker('video')
                    else startCall('video')
                  }}
                  disabled={callStarting || groupCallSessionActive || Boolean(activeCall?.state === 'ringing' || activeCall?.state === 'active')}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Video call"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Video className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Video</span>
                    <span className="text-[9px] font-medium opacity-50">Call</span>
                  </div>
                </button>

                {/* 3. Search in Conversation */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowContactInfoModal(false)
                    setIsSearchingChat(true)
                    setTimeout(() => chatSearchInputRef.current?.focus(), 120)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isLight 
                      ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                      : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Search in conversation"
                >
                  <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-amber-500/15 text-amber-500 dark:text-[#facc15] border border-amber-500/25 group-hover:border-amber-400/50 flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105">
                    <Search className="w-5 h-5" />
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">Search</span>
                    <span className="text-[9px] font-medium opacity-50">Chat</span>
                  </div>
                </button>

                {/* 4. Mute Notifications */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(true)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex flex-col items-center gap-1.5 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    isRoomMuted(activeRoomId)
                      ? isLight
                        ? 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-300 text-amber-900 hover:shadow-md shadow-amber-500/5'
                        : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/35 text-amber-300 hover:shadow-black/40 shadow-yellow-500/10'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title={isRoomMuted(activeRoomId) ? `Muted (${getMuteRemainingLabel(activeRoomId)}) - Tap to change or unmute` : "Mute Notifications"}
                >
                  <div className={`w-10 h-10 sm:w-11 sm:h-11 rounded-2xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                    isRoomMuted(activeRoomId)
                      ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 ring-1 ring-yellow-500/30'
                      : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25 group-hover:border-emerald-400/50'
                  }`}>
                    {isRoomMuted(activeRoomId) ? (
                      <VolumeX className="w-5 h-5 text-amber-500 dark:text-[#facc15]" />
                    ) : (
                      <Volume2 className="w-5 h-5 text-emerald-500" />
                    )}
                  </div>
                  <div className="flex flex-col items-center leading-tight">
                    <span className="text-[11px] font-bold">
                      {isRoomMuted(activeRoomId) ? 'Muted' : 'Mute'}
                    </span>
                    <span className={`text-[9px] font-bold font-mono px-1 rounded-full ${
                      isRoomMuted(activeRoomId) 
                        ? 'bg-amber-500/20 text-[#facc15]' 
                        : 'text-emerald-500 opacity-80'
                    }`}>
                      {isRoomMuted(activeRoomId) ? getMuteRemainingLabel(activeRoomId) : 'Alerts'}
                    </span>
                  </div>
                </button>
              </div>

              {!isBlockedConversation && !isGroupConversation(activeConversation) && (
                <ProfileMusic owner={resolveConversationPeerId(activeConversation, chatUser?.id) ?? activeConversation?.contact_id}
                  mood={activeFriendMood} light={isLight} />
              )}
              {/* Secondary Action Tiles: Starred Messages & Share Contact */}
              <div className="grid grid-cols-2 gap-2 sm:gap-2.5">
                {/* Starred Messages */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowStarredModal(true)
                  }}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex items-center justify-center gap-3 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    activeRoomStarredMessages.length > 0
                      ? isLight
                        ? 'bg-amber-50/90 hover:bg-amber-100/90 border-amber-300 text-amber-900 hover:shadow-md'
                        : 'bg-yellow-500/10 hover:bg-yellow-500/20 border-yellow-500/35 text-amber-300 hover:shadow-black/40 shadow-yellow-500/10'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title={activeRoomStarredMessages.length > 0 ? `${activeRoomStarredMessages.length} Starred Messages` : "Starred Messages"}
                >
                  <div className="relative">
                    <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                      activeRoomStarredMessages.length > 0
                        ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                        : 'bg-amber-500/15 text-amber-500 border-amber-500/25 group-hover:border-amber-400/50'
                    }`}>
                      <Star className={`w-4 h-4 sm:w-5 sm:h-5 ${activeRoomStarredMessages.length > 0 ? 'text-amber-400 fill-amber-400' : 'text-amber-500'}`} />
                    </div>
                    {activeRoomStarredMessages.length > 0 && (
                      <span className="absolute -top-1 -right-1 px-1.5 py-0.2 min-w-[16px] text-[9px] font-mono font-black rounded-full bg-amber-500 text-black leading-none flex items-center justify-center shadow-xs">
                        {activeRoomStarredMessages.length}
                      </span>
                    )}
                  </div>
                  <div className="flex flex-col items-start leading-tight">
                    <span className="text-[11px] font-bold">Starred Messages</span>
                    <span className="text-[9px] font-mono opacity-60">
                      {activeRoomStarredMessages.length > 0 ? `${activeRoomStarredMessages.length} saved` : 'Saved in this chat'}
                    </span>
                  </div>
                </button>

                {/* Share Contact Card */}
                <button
                  type="button"
                  onClick={handleShareContact}
                  className={`p-2.5 sm:p-3 rounded-2xl border flex items-center justify-center gap-3 transition-all duration-200 hover:-translate-y-0.5 active:translate-y-0 active:scale-95 cursor-pointer group shadow-xs ${
                    sharedContactCard
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                      : isLight 
                        ? 'bg-slate-50/90 hover:bg-slate-100/90 border-slate-200/90 text-slate-800 hover:shadow-md' 
                        : 'bg-[#16161a] hover:bg-[#1e1e24] border-[#26262c] hover:border-[#383842] text-zinc-200 hover:shadow-black/40'
                  }`}
                  title="Share contact card / link"
                >
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-xl flex items-center justify-center shadow-xs transition-transform duration-200 group-hover:scale-105 border ${
                    sharedContactCard
                      ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/40 ring-1 ring-emerald-400/30'
                      : 'bg-sky-500/15 text-sky-400 border-sky-500/25 group-hover:border-sky-400/50'
                  }`}>
                    {sharedContactCard ? (
                      <Check className="w-4 h-4 sm:w-5 sm:h-5 text-emerald-400 animate-in zoom-in duration-200" />
                    ) : (
                      <Share2 className="w-4 h-4 sm:w-5 sm:h-5 text-sky-400" />
                    )}
                  </div>
                  <div className="flex flex-col items-start leading-tight">
                    <span className="text-[11px] font-bold">
                      {sharedContactCard ? 'Shared!' : 'Share Contact'}
                    </span>
                    <span className={`text-[9px] font-medium ${sharedContactCard ? 'text-emerald-400 font-bold' : 'opacity-50'}`}>
                      {sharedContactCard ? 'Copied to clipboard' : 'Send contact link'}
                    </span>
                  </div>
                </button>
              </div>

              {activeConversation?.room_type === 'direct' && activeRoomId && (
                <DirectPollSection
                  roomId={activeRoomId}
                  focusPoll={focusDirectPoll}
                  confirm={requestConfirm}
                  isLight={isLight}
                />
              )}

              {/* About / Bio Status Card */}
              <div className={`p-4 rounded-2xl border space-y-1.5 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
              }`}>
                <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 block">
                  About &amp; Status
                </span>
                <p className="text-xs font-medium leading-relaxed">
                  {activeConversation.contact_bio || activeConversation.other_user?.bio || "Hey there! I am using JDLX Chat"}
                </p>
              </div>

              {/* ── PRIVATE CONTACT NOTE CARD (Item 2.5: Only You Can See This) ── */}
              <div className={`p-3.5 rounded-2xl border space-y-2 transition-all shadow-xs ${
                isLight 
                  ? 'bg-amber-50/50 border-amber-200 text-amber-950' 
                  : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5">
                    <StickyNote className="w-3.5 h-3.5 text-amber-500" />
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-500">
                      Private Note
                    </span>
                    <span className={`text-[9px] font-bold px-1.5 py-0.2 rounded-full border flex items-center gap-0.5 ${
                      isLight ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-yellow-500/10 text-[#facc15] border-yellow-500/25'
                    }`}>
                      <Lock className="w-2.5 h-2.5" />
                      Only you
                    </span>
                  </div>

                  {!isEditingNote && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        setNoteDraft(getContactPrivateNote(activeConversation))
                        setIsEditingNote(true)
                      }}
                      className={`text-[11px] font-bold px-2 py-0.5 rounded-lg flex items-center gap-1 transition cursor-pointer ${
                        isLight 
                          ? 'hover:bg-amber-100 text-amber-800' 
                          : 'hover:bg-yellow-500/20 text-[#facc15]'
                      }`}
                    >
                      <Edit3 className="w-3 h-3" />
                      <span>{getContactPrivateNote(activeConversation) ? 'Edit' : 'Add Note'}</span>
                    </button>
                  )}
                </div>

                {isEditingNote ? (
                  <div className="space-y-2 pt-0.5">
                    <textarea
                      value={noteDraft}
                      onChange={(e) => setNoteDraft(e.target.value)}
                      placeholder="Add private notes (e.g. Senior dev, met at meetup, birthday Nov 20, prefers calls)..."
                      rows={3}
                      maxLength={500}
                      autoFocus
                      className={`w-full p-2.5 rounded-xl text-xs font-medium border resize-none focus:outline-hidden focus:ring-2 transition-all leading-relaxed ${
                        isLight
                          ? 'bg-white border-amber-300 text-slate-900 focus:ring-amber-400 placeholder:text-slate-400'
                          : 'bg-[#121214] border-yellow-500/30 text-zinc-100 focus:ring-yellow-500/30 placeholder:text-zinc-500'
                      }`}
                    />
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-mono opacity-50">
                        {noteDraft.length} / 500
                      </span>
                      <div className="flex items-center gap-1.5">
                        {getContactPrivateNote(activeConversation) && (
                          <button
                            type="button"
                            onClick={() => {
                              triggerHaptic('medium')
                              saveContactCustomData(activeConversation, { note: '' })
                              setNoteDraft('')
                              setIsEditingNote(false)
                              toast.success('Private note deleted')
                            }}
                            className="px-2 py-1 rounded-lg text-xs font-bold text-rose-500 hover:bg-rose-500/10 transition cursor-pointer"
                          >
                            Delete
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            setIsEditingNote(false)
                            setNoteDraft(getContactPrivateNote(activeConversation))
                          }}
                          className={`px-2.5 py-1 rounded-lg text-xs font-bold border transition cursor-pointer ${
                            isLight ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                          }`}
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            saveContactCustomData(activeConversation, { note: noteDraft.trim() })
                            setIsEditingNote(false)
                            toast.success(noteDraft.trim() ? 'Private note saved!' : 'Private note cleared')
                          }}
                          className="px-3 py-1 rounded-lg text-xs font-bold bg-amber-500 hover:bg-amber-600 text-black transition cursor-pointer shadow-xs"
                        >
                          Save
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div>
                    {getContactPrivateNote(activeConversation) ? (
                      <div className="space-y-1">
                        <p className="text-xs leading-relaxed whitespace-pre-wrap font-medium">
                          {getContactPrivateNote(activeConversation)}
                        </p>
                        {contactCustomData[getContactKey(activeConversation)]?.updatedAt && (
                          <span className="text-[9.5px] font-mono opacity-40 block">
                            Last edited {formatTime(contactCustomData[getContactKey(activeConversation)].updatedAt)}
                          </span>
                        )}
                      </div>
                    ) : (
                      <p 
                        onClick={() => {
                          triggerHaptic('light')
                          setNoteDraft('')
                          setIsEditingNote(true)
                        }}
                        className="text-xs italic opacity-50 cursor-pointer hover:opacity-80 transition py-0.5"
                      >
                        Tap to add a private note or reminder about this person…
                      </p>
                    )}
                  </div>
                )}
              </div>

              {/* ── DEDICATED FRIEND & CHAT SETTINGS HUB ── */}
              <div id="contact-chat-settings-section" className="space-y-3 pt-2">
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <Sliders className="w-3.5 h-3.5" />
                    Friend &amp; Chat Settings
                  </span>
                  <span className="text-[9.5px] font-mono opacity-50">Saved for this friend</span>
                </div>

                {/* ── CHAT LOCK CARD (device-local PIN lock for this chat) ── */}
                {activeRoomId && !isTeamSystemIdentity(activeConversation) && (
                  <div
                    className={`p-3.5 rounded-2xl border transition-all shadow-xs ${
                      lockedRoomIds.has(String(activeRoomId))
                        ? isLight
                          ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10'
                          : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                        : isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-800'
                          : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          lockedRoomIds.has(String(activeRoomId))
                            ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                            : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                        }`}>
                          {lockedRoomIds.has(String(activeRoomId)) ? <Lock className="w-4.5 h-4.5" /> : <LockOpen className="w-4.5 h-4.5" />}
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-bold block truncate">
                            Chat Lock
                          </span>
                          <span className="text-[11px] opacity-70 block">
                            {lockedRoomIds.has(String(activeRoomId))
                              ? 'On — this chat needs your PIN to open on this device'
                              : 'Off — this chat opens freely on this device'}
                          </span>
                        </div>
                      </div>
                      {lockedRoomIds.has(String(activeRoomId)) ? (
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light')
                            const uid = useChatStore.getState().chatUser?.id
                            if (uid && activeRoomId) {
                              setChatLocked(uid, activeRoomId, false)
                              toast.success('Chat lock removed')
                            }
                          }}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-3 py-2 text-[11px] font-black text-black transition active:scale-95 cursor-pointer"
                          title="Remove Chat Lock"
                        >
                          <LockOpen className="w-3.5 h-3.5" />
                          Remove
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={(e) => {
                            triggerHaptic('light')
                            setShowContactInfoModal(false)
                            handleToggleChatLock(e, activeRoomId)
                          }}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-[11px] font-black text-black transition active:scale-95 cursor-pointer"
                          title="Lock Chat"
                        >
                          <Lock className="w-3.5 h-3.5" />
                          Lock
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* ── SCREENSHOT PROTECTION CARD (per-chat, both participants) ── */}
                {!activeConversation?.is_group && (
                  <div
                    className={`p-3.5 rounded-2xl border transition-all shadow-xs ${
                      roomScreenshotProtected
                        ? isLight
                          ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10'
                          : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                        : isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-800'
                          : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          roomScreenshotProtected
                            ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                            : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                        }`}>
                          <CameraOff className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-bold block truncate">
                            Screenshot Protection
                          </span>
                          <span className="text-[11px] opacity-70 block">
                            {roomScreenshotProtected
                              ? 'On — blocked for both of you in this chat'
                              : 'Off — screenshots allowed in this chat'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={roomScreenshotProtected}
                        aria-label="Screenshot protection for this chat"
                        disabled={roomProtectionBusy}
                        onClick={() => handleToggleRoomScreenshotProtection(!roomScreenshotProtected)}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out disabled:opacity-50 ${
                          roomScreenshotProtected ? 'bg-amber-500' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            roomScreenshotProtected ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                    <div className={`mt-3 pt-3 border-t flex items-center justify-between gap-3 ${
                      isLight ? 'border-amber-500/10' : 'border-white/[0.08]'
                    }`}>
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                          roomProfileProtected
                            ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                            : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                        }`}>
                          <User className="w-4.5 h-4.5" />
                        </div>
                        <div className="min-w-0">
                          <span className="text-xs font-bold block truncate">
                            Profile Screenshot Protection
                          </span>
                          <span className="text-[11px] opacity-70 block">
                            {roomProfileProtected
                              ? 'On — blocked for both of you on this profile'
                              : 'Off — screenshots allowed of this profile'}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={roomProfileProtected}
                        aria-label="Profile screenshot protection for this contact"
                        disabled={roomProtectionBusy}
                        onClick={() => handleToggleRoomScreenshotProtection(!roomProfileProtected, 'profile')}
                        className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 ease-in-out disabled:opacity-50 ${
                          roomProfileProtected ? 'bg-amber-500' : isLight ? 'bg-slate-300' : 'bg-zinc-700'
                        }`}
                      >
                        <span
                          className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow-lg ring-0 transition duration-200 ease-in-out ${
                            roomProfileProtected ? 'translate-x-5' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    </div>
                    <p className="text-[10px] opacity-60 leading-snug pt-2">
                      When ON, screenshots are blocked inside this chat for both of you and download buttons are hidden. On Android 14+, the other person also gets alerted if a screenshot is attempted. A photo of the screen from another device can still be taken.
                    </p>
                  </div>
                )}

                {/* ── DISAPPEARING MESSAGES CARD (Timers) ── */}
                <div 
                  className={`p-3.5 rounded-2xl border transition-all shadow-xs space-y-2.5 ${
                    currentDisappearingMode !== 'off'
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] border-white/[0.07] text-zinc-200'
                  }`}
                >
                  <div 
                    onClick={() => {
                      triggerHaptic('light')
                      setDisappearingModalContact(activeConversation)
                      setShowDisappearingModal(true)
                    }}
                    className="flex items-center justify-between gap-3 cursor-pointer group"
                    title="Configure disappearing messages timer"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                        currentDisappearingMode !== 'off'
                          ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/40'
                          : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                      }`}>
                        <Timer className="w-4.5 h-4.5" />
                      </div>
                      <div className="min-w-0">
                        <span className="text-xs font-bold block truncate">
                          Auto-Delete Messages
                        </span>
                        <span className="text-[11px] opacity-70 block truncate">
                          {currentDisappearingMode === 'off'
                            ? 'Off (Messages kept indefinitely)'
                            : currentDisappearingMode === 'instant'
                              ? 'Disappears after viewing, on next visit'
                              : `Expires in ${currentDisappearingMode}`}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                        currentDisappearingMode !== 'off'
                          ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                          : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                      }`}>
                        {currentDisappearingMode === 'off' ? 'Off' : currentDisappearingMode === 'instant' ? 'Instant' : currentDisappearingMode}
                      </span>
                      <ChevronRight className="w-4 h-4 opacity-50 group-hover:translate-x-0.5 transition-transform" />
                    </div>
                  </div>

                  {/* 4 One-Tap Direct Selectors */}
                  <div className="grid grid-cols-5 gap-1.5 pt-1 border-t border-amber-500/10">
                    {[
                      { id: 'off', label: 'Off', Icon: CircleOff },
                      { id: 'instant', label: 'Instant', Icon: Zap },
                      { id: '5m', label: '5 Min', Icon: Timer },
                      { id: '1h', label: '1 Hour', Icon: Clock },
                      { id: '24h', label: '24 Hours', Icon: Hourglass },
                    ].map((chip) => {
                      const isCur = currentDisappearingMode === chip.id
                      return (
                        <button
                          key={chip.id}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation()
                            setRoomDisappearingMode(activeConversation, chip.id)
                          }}
                          className={`py-1.5 px-1 rounded-xl text-[10.5px] font-bold flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                            isCur
                              ? isLight
                                ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs ring-1 ring-amber-400/40'
                                : 'bg-yellow-500/25 border-yellow-500/60 text-[#facc15] font-black shadow-xs ring-1 ring-yellow-500/40'
                              : isLight
                                ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                                : 'bg-[#141417] hover:bg-[#1f1f24] border-[#2b2b32] text-zinc-300'
                          }`}
                        >
                          <chip.Icon className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                          <span className="truncate w-full text-center leading-tight">{chip.label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* ── CHAT WALLPAPER & THEME CARD (Item 2.7) ── */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowWallpaperModal(true)
                  }}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all shadow-xs ${
                    activeWallpaperPreset.id !== 'default'
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                  }`}
                  title="Change chat wallpaper & theme"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      activeWallpaperPreset.id !== 'default'
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 shadow-xs'
                        : isLight ? 'bg-slate-200/80 text-slate-600 border-slate-300' : 'bg-white/10 text-zinc-400 border-white/10'
                    }`}>
                      <Palette className="w-4.5 h-4.5 text-amber-500" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold block truncate">
                        Chat Wallpaper &amp; Theme
                      </span>
                      <span className="text-[11px] opacity-70 block truncate">
                        Choose a photo or theme
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                      activeWallpaperPreset.id !== 'default'
                        ? 'bg-yellow-500/20 text-[#facc15] border-yellow-500/30'
                        : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                    }`}>
                      {activeWallpaperPreset.label}
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </div>
                </div>

                {/* ── NOTIFICATIONS & MUTE CARD ── */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(true)
                  }}
                  className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all shadow-xs ${
                    isRoomMuted(activeRoomId)
                      ? isLight 
                        ? 'bg-amber-50/90 border-amber-300 text-amber-950 shadow-amber-500/10' 
                        : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200 shadow-yellow-500/10'
                      : isLight
                        ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                        : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                  }`}
                  title="Configure notification sounds & mute"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 border ${
                      isRoomMuted(activeRoomId)
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/40 ring-1 ring-yellow-500/30'
                        : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25'
                    }`}>
                      {isRoomMuted(activeRoomId) ? (
                        <VolumeX className="w-4.5 h-4.5 text-amber-500 dark:text-[#facc15]" />
                      ) : (
                        <Volume2 className="w-4.5 h-4.5 text-emerald-500" />
                      )}
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-bold block truncate">
                        Notifications &amp; Sound Alerts
                      </span>
                      <span className="text-[11px] opacity-70 block truncate">
                        {isRoomMuted(activeRoomId) ? `Muted until ${getMuteRemainingLabel(activeRoomId)}` : 'Alerts enabled with sound'}
                      </span>
                    </div>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                      isRoomMuted(activeRoomId)
                        ? 'bg-amber-500/20 text-[#facc15] border-yellow-500/30'
                        : 'bg-emerald-500/15 text-emerald-500 border-emerald-500/25'
                    }`}>
                      {isRoomMuted(activeRoomId) ? getMuteRemainingLabel(activeRoomId) : 'Unmuted'}
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-50" />
                  </div>
                </div>
              </div>

              {renderSharedMediaPanel(activeConversation)}

              {/* Encryption & Security Verification Card */}
              {!activeConversation.contact_public_key ? (
                <div className={`p-4 rounded-2xl border space-y-2.5 ${
                  isLight
                    ? 'bg-amber-50/80 border-amber-200 text-amber-950'
                    : 'bg-amber-950/20 border-amber-500/30 text-amber-100'
                }`}>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-black text-xs text-amber-600 dark:text-amber-400">
                      <ShieldAlert className="w-4 h-4 shrink-0" />
                      <span>End-to-End Encryption Unavailable</span>
                    </div>
                    <span className="text-[9px] font-black uppercase px-2 py-0.5 rounded-full border bg-amber-500/20 text-amber-600 dark:text-amber-300 border-amber-500/30">
                      Key Missing
                    </span>
                  </div>
                  <p className="text-[11px] leading-relaxed opacity-90">
                    This contact does not have an active E2EE public key yet. Sending is blocked so messages are never downgraded or sent unencrypted.
                  </p>
                  <button
                    type="button"
                    onClick={handleRefreshEncryptionKeys}
                    disabled={isRefreshingKeys}
                    className={`w-full py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer disabled:opacity-60 disabled:cursor-wait ${
                      isLight
                        ? 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
                        : 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border-amber-500/40'
                    }`}
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRefreshingKeys ? 'animate-spin' : ''}`} />
                    <span>{isRefreshingKeys ? 'Checking Encryption Keys…' : 'Refresh Encryption Keys'}</span>
                  </button>
                </div>
              ) : (
              <div className={`p-4 rounded-2xl border space-y-3 ${
                isLight 
                  ? 'bg-emerald-50/70 border-emerald-200 text-emerald-950' 
                  : 'bg-emerald-950/20 border-emerald-500/30 text-emerald-100'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2 font-black text-xs text-emerald-500">
                    <Lock className="w-4 h-4 shrink-0" />
                    <span>End-to-End Encrypted (ECDH v2)</span>
                  </div>
                  <span className={`text-[9px] font-black uppercase px-2 py-0.5 rounded-full border ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-500 text-white border-rose-600 shadow-xs'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 text-white border-emerald-600 shadow-xs'
                        : 'bg-emerald-500/20 text-emerald-500 border-emerald-500/30'
                  }`}>
                    {activeVerificationState === 'changed'
                      ? 'Key Changed!'
                      : activeVerificationState === 'verified'
                        ? 'Verified ✓'
                        : 'ECDH Active'}
                  </span>
                </div>
                {activeVerificationState === 'changed' ? (
                  <p className="text-[11px] leading-relaxed font-semibold text-rose-500">
                    Warning: this contact&apos;s security key changed since you verified them (new device or reinstall). Compare their safety number before sharing sensitive information.
                  </p>
                ) : (
                  <p className="text-[11px] leading-relaxed opacity-85">
                    Messages in this conversation are cryptographically secured with client-side ECDH keys. Nobody outside this chat, not even JDLX servers, can read your text messages.
                  </p>
                )}

                {/* Safety Number Fingerprint (Signal/WhatsApp standard - Clickable) */}
                <div 
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(true)
                  }}
                  className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 font-mono text-[11px] cursor-pointer hover:scale-[1.01] active:scale-[0.99] transition-all ${
                    isLight 
                      ? 'bg-white/80 hover:bg-white border-emerald-200 text-emerald-900 shadow-xs' 
                      : 'bg-[#101014]/80 hover:bg-[#15151a] border-emerald-500/20 text-emerald-300'
                  }`}
                  title="Click to view full security code & QR"
                >
                  <div className="min-w-0">
                    <span className="text-[9px] uppercase tracking-wider block font-bold text-emerald-600 dark:text-emerald-400">
                      Safety Key Fingerprint (Tap to verify)
                    </span>
                    <span className="tracking-widest font-black text-xs">
                      {formatSafetyFingerprint(activeConversation.id, activeConversation.contact_public_key)}
                    </span>
                  </div>
                  <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                </div>

                {/* Direct Button to open QR & 60-digit Verification Modal */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(true)
                  }}
                  className={`w-full py-2 px-3 rounded-xl border text-xs font-bold flex items-center justify-between transition-all active:scale-95 cursor-pointer shadow-xs ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-700 shadow-rose-500/20'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 hover:bg-emerald-600 text-white border-emerald-600 shadow-emerald-500/20'
                        : isLight
                          ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700 shadow-emerald-600/15'
                          : 'bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <QrCode className="w-4 h-4" />
                    <span>
                      {activeVerificationState === 'changed'
                        ? 'Key Changed — Re-verify Now'
                        : activeVerificationState === 'verified'
                          ? 'Security Code Verified (View QR)'
                          : 'Verify Security Code & QR'}
                    </span>
                  </div>
                  <ChevronRight className="w-3.5 h-3.5 opacity-70" />
                </button>
              </div>
              )}

              {/* Chat Management & Safety (Destructive Actions) */}
              <div className={`rounded-2xl border divide-y overflow-hidden ${
                isLight ? 'bg-slate-50 border-slate-200 divide-slate-200' : 'bg-[#18181b] border-white/[0.07] divide-[#27272a]'
              }`}>
                {/* Clear Conversation */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium')
                    openClearConversationConfirm(activeRoomId, getContactDisplayName(activeConversation), {
                      onSuccess: () => setShowContactInfoModal(false),
                    })
                  }}
                  className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Trash2 className="w-4 h-4 text-amber-500" />
                    <span>Clear Chat History</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {renderRemoveFriendButton(activeConversation.other_user?.id ?? activeConversation.contact_id)}

                {/* Block / Unblock Contact */}
                {activeConversation?.other_user?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = activeConversation.other_user.id
                      const wasBlocked = Boolean(activeConversation.blocked_by_me)
                      const contactName = getContactDisplayName(activeConversation)
                      triggerHaptic('medium')

                      if (!wasBlocked) {
                        requestConfirm({
                          title: `Block ${contactName}?`,
                          message: 'Blocked contacts will no longer be able to send you messages or make calls. You can unblock them at any time.',
                          confirmLabel: 'Block',
                          destructive: true,
                          icon: 'ban',
                          onConfirm: async () => {
                            setShowContactInfoModal(false)
                            triggerHaptic('medium')
                            const ok = await blockUser(targetId)
                            if (ok) toast.success(`${contactName} blocked`)
                            else toast.error('Could not block contact')
                          }
                        })
                      } else {
                        requestConfirm({
                          title: `Unblock ${contactName}?`,
                          message: 'This contact will be able to send you messages and calls again.',
                          confirmLabel: 'Unblock',
                          destructive: false,
                          icon: 'check',
                          onConfirm: async () => {
                            setShowContactInfoModal(false)
                            triggerHaptic('medium')
                            const ok = await unblockUser(targetId)
                            if (ok) toast.success(`${contactName} unblocked`)
                            else toast.error('Could not unblock contact')
                          }
                        })
                      }
                    }}
                    className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      activeConversation.blocked_by_me
                        ? isLight ? 'hover:bg-emerald-50 text-emerald-600' : 'hover:bg-emerald-950/20 text-emerald-400'
                        : isLight ? 'hover:bg-rose-50 text-rose-600' : 'hover:bg-rose-950/20 text-rose-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Ban className="w-4 h-4" />
                      <span>{activeConversation.blocked_by_me ? 'Unblock Contact' : 'Block Contact'}</span>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-40" />
                  </button>
                )}

                {/* Report Contact */}
                {activeConversation?.other_user?.id && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowContactInfoModal(false)
                      setShowReportModal(true)
                    }}
                    className={`w-full px-4 py-3 text-left text-xs font-bold flex items-center justify-between transition-colors cursor-pointer ${
                      isLight ? 'hover:bg-amber-50 text-amber-700' : 'hover:bg-amber-950/20 text-amber-400'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <Flag className="w-4 h-4" />
                      <span>Report Contact</span>
                    </div>
                    <ChevronRight className="w-4 h-4 opacity-40" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || contactInfoPresence.data)}

      {/* ── INTERACTIVE E2EE SAFETY CODE & QR VERIFICATION MODAL (Item 2.3) ── */}
      {safetyModalPresence.mounted && (activeConversation || safetyModalPresence.data) && ((activeConversation) => (
        <div
          onClick={() => setShowSafetyVerificationModal(false)}
          className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(safetyModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            ref={safetyDialogRef}
            role="dialog"
            aria-modal="true"
            aria-label="Safety number verification"
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(safetyModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Top Sheet Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-emerald-500/15 via-emerald-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowSafetyVerificationModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-emerald-500 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  Verify Security Code
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowSafetyVerificationModal(false)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Scrollable Content */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar text-center">
              <div className="space-y-1">
                <h3 className="text-base sm:text-lg font-black tracking-tight flex items-center justify-center gap-1.5">
                  <span>{getContactDisplayName(activeConversation)}</span>
                  <ShieldCheck className={`w-4.5 h-4.5 ${
                    activeVerificationState === 'changed'
                      ? 'text-rose-500'
                      : activeVerificationState === 'verified'
                        ? 'text-emerald-500'
                        : 'text-zinc-400'
                  }`} />
                </h3>
                <p className="text-xs text-zinc-400 max-w-xs mx-auto leading-relaxed">
                  {activeConversation.contact_username
                    ? `Messages and files with @${activeConversation.contact_username} are cryptographically secured with client-side ECDH keys.`
                    : 'Messages and files with this contact are cryptographically secured with client-side ECDH keys.'}
                </p>
              </div>

              {/* QR Code Container */}
              <div className="flex flex-col items-center justify-center py-1">
                <div className="relative p-3 rounded-2xl bg-white border-2 border-emerald-500/40 shadow-xl shadow-emerald-500/10 flex items-center justify-center">
                  {qrCodeDataUrl ? (
                    <img
                      src={qrCodeDataUrl}
                      alt="E2EE Verification QR Code"
                      className="w-44 h-44 sm:w-48 sm:h-48 object-contain"
                    />
                  ) : (
                    <div className="w-44 h-44 sm:w-48 sm:h-48 flex items-center justify-center">
                      <RotateCw className="w-8 h-8 animate-spin text-emerald-500" />
                    </div>
                  )}
                  {/* Center Lock Badge */}
                  <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                    <div className="w-9 h-9 rounded-xl bg-white shadow-lg border-2 border-emerald-500 flex items-center justify-center text-emerald-600">
                      <Lock className="w-4.5 h-4.5 fill-emerald-500/20" />
                    </div>
                  </div>
                </div>
                <span className="text-[10.5px] text-zinc-400 font-mono mt-2">
                  Scan code with another device to verify
                </span>
              </div>

              {/* 60-Digit Safety Number Grid */}
              <div className={`p-3.5 rounded-2xl border space-y-2 text-left ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181c] border-white/[0.07]'
              }`}>
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-500 font-mono">
                    60-Digit Safety Number
                  </span>
                  <button
                    type="button"
                    onClick={async () => {
                      triggerHaptic('light')
                      const copied = await copyTextToClipboard(safetyNumberBlocks.join('  '))
                      if (copied) toast.success('60-digit safety number copied!')
                      else toast.error('Could not copy safety number')
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-500 hover:text-amber-400 cursor-pointer"
                    title="Copy all digits"
                  >
                    <Copy className="w-3 h-3" />
                    <span>Copy All</span>
                  </button>
                </div>

                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2 font-mono text-center">
                  {safetyNumberBlocks.length > 0 ? (
                    safetyNumberBlocks.map((block, bIdx) => (
                      <div
                        key={bIdx}
                        className={`py-1.5 px-1 rounded-lg text-xs sm:text-sm font-black tracking-widest border select-all ${
                          isLight 
                            ? 'bg-white border-slate-200 text-slate-800' 
                            : 'bg-[#0f1114] border-[#292930] text-emerald-400'
                        }`}
                      >
                        {block}
                      </div>
                    ))
                  ) : (
                    <div className="col-span-3 py-2 text-center text-xs opacity-50">
                      Generating safety key digits…
                    </div>
                  )}
                </div>
              </div>

              {/* Verification Status & Toggle Action */}
              <div className="pt-1 pb-2 space-y-2.5">
                {activeVerificationState === 'changed' && (
                  <div className={`p-3 rounded-xl border text-xs font-semibold text-left ${
                    isLight ? 'bg-rose-50 border-rose-200 text-rose-700' : 'bg-rose-950/30 border-rose-500/30 text-rose-300'
                  }`}>
                    This contact&apos;s encryption key changed after your previous verification. Compare the 60-digit code above before pinning the new key.
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => toggleContactVerification(activeConversation.id)}
                  className={`w-full py-3 px-4 rounded-2xl font-black text-xs sm:text-sm flex items-center justify-center gap-2 transition-all active:scale-95 cursor-pointer shadow-md ${
                    activeVerificationState === 'changed'
                      ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-rose-500/25'
                      : activeVerificationState === 'verified'
                        ? 'bg-emerald-500 hover:bg-emerald-600 text-white shadow-emerald-500/25'
                        : isLight
                          ? 'bg-slate-900 hover:bg-slate-800 text-white'
                          : 'bg-[#facc15] hover:bg-[#eab308] text-black shadow-yellow-500/20'
                  }`}
                >
                  <ShieldCheck className="w-4.5 h-4.5" />
                  <span>
                    {activeVerificationState === 'changed'
                      ? 'Re-verify & Pin New Security Code'
                      : activeVerificationState === 'verified'
                        ? 'Verified Contact ✓ (Tap to unmark)'
                        : 'Mark as Verified'}
                  </span>
                </button>

                <p className="text-[11px] text-zinc-400 leading-relaxed max-w-sm mx-auto">
                  To verify that messages are protected from interception or impersonation, compare the 60-digit number above with {getContactDisplayName(activeConversation)}.
                </p>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || safetyModalPresence.data)}

      {/* ── DISAPPEARING MESSAGES SELECTOR MODAL (Telegram / WhatsApp Standard) ── */}
      {disappearingModalPresence.mounted && (disappearingModalContact || activeConversation || disappearingModalPresence.data) && (() => {
        const targetContact = disappearingModalContact || activeConversation || disappearingModalPresence.data
        const currentMode = getDisappearingMode(targetContact)

        return (
          <div
            onClick={() => setShowDisappearingModal(false)}
            className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(disappearingModalPresence.isClosing)}`}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              ref={disappearingDialogRef}
              role="dialog"
              aria-modal="true"
              aria-label="Disappearing messages"
              tabIndex={-1}
              className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(disappearingModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
                isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
              }`}
            >
              {/* Modal Header */}
              <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-yellow-500/5 to-transparent shrink-0">
                <SheetGrabHandle onDismiss={() => setShowDisappearingModal(false)} />
                <div className="flex items-center justify-between mt-1">
                  <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                    <Timer className="w-4 h-4" />
                    Disappearing Messages
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setShowDisappearingModal(false)
                    }}
                    className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                      isLight 
                        ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                        : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                    }`}
                    title="Close"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Content & Options */}
              <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar">
                {/* Hero explanation */}
                <div className="space-y-1 text-center">
                  <div className="w-12 h-12 rounded-2xl mx-auto flex items-center justify-center bg-amber-500/15 text-amber-400 border border-amber-500/30">
                    <Timer className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-black tracking-tight pt-1">
                    Message Privacy &amp; Auto-Delete
                  </h3>
                  <p className="text-xs text-zinc-400 leading-relaxed max-w-xs mx-auto">
                    Set messages in your chat with <span className="font-bold text-amber-400">{getContactDisplayName(targetContact)}</span> to automatically vanish.
                  </p>
                </div>

                {/* Radio Options List */}
                <div className="space-y-2">
                  {DISAPPEARING_OPTIONS.map((opt) => {
                    const isSelected = currentMode === opt.id
                    return (
                      <div
                        key={opt.id}
                        onClick={() => {
                          setRoomDisappearingMode(targetContact, opt.id)
                          setTimeout(() => setShowDisappearingModal(false), 200)
                        }}
                        className={`p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all active:scale-[0.98] ${
                          isSelected
                            ? isLight 
                              ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/40 text-amber-950 shadow-xs' 
                              : 'bg-yellow-500/15 border-yellow-500/60 ring-2 ring-yellow-500/30 text-white shadow-xs'
                            : isLight
                              ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                              : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border ${
                            isSelected
                              ? 'bg-amber-500 text-black border-amber-400'
                              : 'bg-black/10 dark:bg-white/10 text-zinc-400 border-transparent'
                          }`}>
                            {opt.id === 'off' ? (
                              <X className="w-4 h-4" />
                            ) : opt.id === 'instant' ? (
                              <Zap className="w-4 h-4" />
                            ) : (
                              <Timer className="w-4 h-4" />
                            )}
                          </div>
                          <div className="min-w-0">
                            <p className="text-xs font-bold leading-tight flex items-center gap-1.5">
                              <span>{opt.label}</span>
                            </p>
                            <p className="text-[11px] opacity-70 leading-tight pt-0.5">
                              {opt.subtitle}
                            </p>
                          </div>
                        </div>

                        {/* Radio Circle */}
                        <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                          isSelected
                            ? 'border-amber-400 bg-amber-400'
                            : 'border-zinc-500/40 bg-transparent'
                        }`}>
                          {isSelected && <div className="w-2 h-2 rounded-full bg-black" />}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </div>
            </div>
          </div>
        )
      })()}

      {/* ── FRIEND QUICK ACTIONS & SETTINGS SHEET (Mobile Tap & Hold / Desktop 3-Dot) ── */}
      {friendQuickPresence.mounted && ((friendQuickActionsTarget) => {
        if (!friendQuickActionsTarget) return null
        return (
        <div
          onClick={() => setFriendQuickActionsTarget(null)}
          className={`fixed inset-0 bg-black/75 md:bg-black/50 backdrop-blur-xs z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(friendQuickPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label={`Settings for ${friendQuickActionsTarget.name || friendQuickActionsTarget.username}`}
            tabIndex={-1}
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(friendQuickPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Grab Handle & Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-yellow-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setFriendQuickActionsTarget(null)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 flex items-center gap-1.5">
                  <Sliders className="w-3.5 h-3.5" />
                  Friend Settings
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setFriendQuickActionsTarget(null)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Friend Profile Summary Card */}
            <div className="p-4 sm:p-5 flex items-center gap-3.5 border-b border-amber-500/10">
              <div className="relative shrink-0">
                <div className={`w-14 h-14 rounded-2xl flex items-center justify-center font-black text-lg border overflow-hidden ${
                  isLight ? 'bg-amber-100 text-amber-800 border-amber-200' : 'bg-yellow-500/15 text-[#facc15] border-yellow-500/30'
                }`}>
                  <AvatarImage
                    src={friendQuickActionsTarget.profile_image}
                    className="w-full h-full object-cover"
                    fallback={(friendQuickActionsTarget.name?.[0] || friendQuickActionsTarget.username?.[0] || 'U').toUpperCase()}
                  />
                </div>
                {friendQuickActionsTarget.is_online ? (
                  <span className="absolute -bottom-0.5 -right-0.5 flex h-3.5 w-3.5 items-center justify-center">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                    <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500 border-2 border-white dark:border-[#121215]" />
                  </span>
                ) : null}
              </div>

              <div className="min-w-0 flex-1">
                <h4 className="text-base font-black tracking-tight truncate">
                  {getContactDisplayName(friendQuickActionsTarget) || friendQuickActionsTarget.name || `@${friendQuickActionsTarget.username}`}
                </h4>
                <p className="text-xs font-mono opacity-65 truncate">
                  @{friendQuickActionsTarget.username}
                </p>
                <div className="flex items-center gap-2 pt-1">
                  <span className={`text-[10px] font-bold px-2 py-0.2 rounded-full border ${
                    friendQuickActionsTarget.is_online 
                      ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' 
                      : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                  }`}>
                    {friendQuickActionsTarget.is_online ? 'Active now' : 'Offline'}
                  </span>
                  <span className={`text-[10px] font-mono font-bold px-2 py-0.2 rounded-full border ${
                    getDisappearingMode(friendQuickActionsTarget) !== 'off'
                      ? 'bg-yellow-500/15 text-[#facc15] border-yellow-500/25'
                      : 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20'
                  }`}>
                    {getDisappearingMode(friendQuickActionsTarget) === 'off'
                      ? 'Auto-delete: Off'
                      : getDisappearingMode(friendQuickActionsTarget) === 'instant'
                        ? 'Auto-delete: Instant'
                        : `Expires ${getDisappearingMode(friendQuickActionsTarget)}`}
                  </span>
                </div>
              </div>
            </div>

            {/* Scrollable Actions List */}
            <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 custom-scrollbar">
              {/* Primary Direct Chat Button */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium')
                  const target = friendQuickActionsTarget
                  setFriendQuickActionsTarget(null)
                  handleDirectChatStart({
                    id: target.friend_id,
                    username: target.username,
                    name: target.name
                  })
                }}
                className="w-full py-2.5 px-4 rounded-2xl bg-amber-500 hover:bg-amber-600 active:scale-[0.98] text-black font-black text-xs flex items-center justify-center gap-2 shadow-md cursor-pointer transition-all"
              >
                <MessageSquare className="w-4 h-4" />
                <span>Open Direct Conversation</span>
              </button>

              {/* ── Auto-Delete / Disappearing Messages Quick Picker for this Friend ── */}
              <div className={`p-3.5 rounded-2xl border space-y-2.5 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#18181b] border-white/[0.07]'
              }`}>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className="w-7 h-7 rounded-lg bg-amber-500/15 text-amber-400 flex items-center justify-center">
                      <Timer className="w-4 h-4" />
                    </div>
                    <div>
                      <span className="text-xs font-bold block">Auto-Delete Messages</span>
                      <span className="text-[10px] opacity-60 block">Vanishing messages for this friend</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light')
                      setDisappearingModalContact(friendQuickActionsTarget)
                      setShowDisappearingModal(true)
                    }}
                    className="text-[11px] font-bold text-amber-500 hover:underline cursor-pointer"
                  >
                    More timers →
                  </button>
                </div>

                {/* 4 Quick Chips */}
                <div className="grid grid-cols-5 gap-1.5 pt-1">
                  {[
                    { id: 'off', label: 'Off', Icon: CircleOff },
                    { id: 'instant', label: 'Instant', Icon: Zap },
                    { id: '5m', label: '5 Min', Icon: Timer },
                    { id: '1h', label: '1 Hour', Icon: Clock },
                    { id: '24h', label: '24 Hours', Icon: Hourglass },
                  ].map((chip) => {
                    const isCur = getDisappearingMode(friendQuickActionsTarget) === chip.id
                    return (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => {
                          setRoomDisappearingMode(friendQuickActionsTarget, chip.id)
                        }}
                        className={`py-1.5 px-1 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 border transition-all cursor-pointer ${
                          isCur
                            ? isLight
                              ? 'bg-amber-100 border-amber-400 text-amber-950 font-black shadow-xs ring-1 ring-amber-400/40'
                              : 'bg-yellow-500/25 border-yellow-500/60 text-[#facc15] font-black shadow-xs ring-1 ring-yellow-500/40'
                            : isLight
                              ? 'bg-white hover:bg-slate-100 border-slate-200 text-slate-700'
                              : 'bg-[#0f1114] hover:bg-[#1f1f24] border-[#2b2b32] text-zinc-300'
                        }`}
                      >
                        <chip.Icon className="w-3.5 h-3.5 shrink-0 stroke-[2]" />
                        <span className="truncate w-full text-center leading-tight">{chip.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {renderRemoveFriendButton(friendQuickActionsTarget.friend_id)}

              {/* Action List Grid */}
              <div className={`rounded-2xl border divide-y overflow-hidden ${
                isLight ? 'bg-slate-50 border-slate-200 divide-slate-200' : 'bg-[#18181b] border-white/[0.07] divide-[#27272a]'
              }`}>
                {/* View Full Profile */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowContactInfoModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <User className="w-4 h-4 text-amber-500" />
                    <span>View Contact Profile &amp; Bio</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* Pin / Unpin Chat */}
                {(() => {
                  const matchingConv = getConversationForFriend(friendQuickActionsTarget)
                  if (!matchingConv || matchingConv.id === 'jdlx-team') return null
                  const isConvPinned = pinnedRoomIds.some((id) => sameId(id, matchingConv.id))
                  return (
                    <button
                      type="button"
                      onClick={(e) => {
                        triggerHaptic('medium')
                        togglePinConversation(e, matchingConv.id)
                        setFriendQuickActionsTarget(null)
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                        isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Pin className={`w-4 h-4 text-amber-500 ${isConvPinned ? 'fill-amber-500' : ''}`} />
                        <span>{isConvPinned ? 'Unpin Chat' : 'Pin Chat to Top'}</span>
                      </div>
                      <ChevronRight className="w-4 h-4 opacity-40" />
                    </button>
                  )
                })()}

                {/* Hide / Restore Chat from List */}
                {(() => {
                  const matchingConv = getConversationForFriend(friendQuickActionsTarget)
                  if (!matchingConv || matchingConv.id === 'jdlx-team') return null
                  const isConvHidden = hiddenRoomIds.some((id) => sameId(id, matchingConv.id))
                  return (
                    <button
                      type="button"
                      onClick={(e) => {
                        triggerHaptic('medium')
                        toggleHideConversationFromList(e, matchingConv.id)
                        setFriendQuickActionsTarget(null)
                      }}
                      className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                        isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        {isConvHidden ? (
                          <>
                            <Eye className="w-4 h-4 text-amber-500" />
                            <span>Restore to Chat List</span>
                          </>
                        ) : (
                          <>
                            <EyeOff className="w-4 h-4 text-amber-500" />
                            <span>Hide from Chat List</span>
                          </>
                        )}
                      </div>
                      <ChevronRight className="w-4 h-4 opacity-40" />
                    </button>
                  )
                })()}

                {/* Edit Device Nickname */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => {
                      setNicknameDraft(getContactCustomNickname(target) || target.name || '')
                      setIsEditingNickname(true)
                      setShowContactInfoModal(true)
                    }, 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Edit3 className="w-4 h-4 text-amber-500" />
                    <span>Edit Custom Name on this Device</span>
                  </div>
                  <span className="text-[10px] font-mono opacity-50 truncate max-w-[100px]">
                    {getContactCustomNickname(friendQuickActionsTarget) || 'Default'}
                  </span>
                </button>

                {/* Chat Wallpaper & Theme */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowWallpaperModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <Palette className="w-4 h-4 text-amber-500" />
                    <span>Chat Wallpaper &amp; Theme</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* Mute Notifications */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                    } else {
                      handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                    }
                    setTimeout(() => setShowMuteModal(true), 150)
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <VolumeX className="w-4 h-4 text-amber-500 dark:text-[#facc15]" />
                    <span>Mute Chat Notifications</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>

                {/* E2EE Safety Number & QR Verification */}
                <button
                  type="button"
                  onClick={async () => {
                    triggerHaptic('light')
                    const target = friendQuickActionsTarget
                    const matchingConv = getConversationForFriend(target)
                    setFriendQuickActionsTarget(null)
                    if (matchingConv) {
                      handleSelectConversation(matchingConv)
                      setTimeout(() => setShowSafetyVerificationModal(true), 120)
                    } else if (target) {
                      await handleDirectChatStart({
                        id: target.friend_id,
                        username: target.username,
                        name: target.name
                      })
                      if (useChatStore.getState().activeConversation) {
                        setShowSafetyVerificationModal(true)
                      }
                    }
                  }}
                  className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    isLight ? 'hover:bg-slate-100 text-slate-800' : 'hover:bg-[#202026] text-zinc-200'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <span>Verify Security Code &amp; QR</span>
                  </div>
                  <ChevronRight className="w-4 h-4 opacity-40" />
                </button>
                {getConversationForFriend(friendQuickActionsTarget) && (
                  <button
                    type="button"
                    onClick={() => {
                      const conv = getConversationForFriend(friendQuickActionsTarget)
                      setFriendQuickActionsTarget(null)
                      if (conv) handleDeleteChat(conv)
                    }}
                    className={`w-full px-3.5 py-2.5 text-left text-xs font-bold flex items-center justify-between cursor-pointer transition-colors text-rose-500 ${isLight ? 'hover:bg-rose-50' : 'hover:bg-rose-500/10'}`}
                  >
                    <span className="flex items-center gap-2.5">
                      <Trash2 className="w-4 h-4 text-rose-500" />
                      <span>Delete Chat</span>
                    </span>
                    <ChevronRight className="w-4 h-4 opacity-40" />
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
        )
      })(friendQuickActionsTarget || friendQuickPresence.data)}

      {/* ── MUTE NOTIFICATIONS DURATION SELECTOR MODAL (WhatsApp / Telegram Standard - Item 2.6) ── */}
      {muteModalPresence.mounted && (activeConversation || muteModalPresence.data) && ((activeConversation) => (
        <div
          onClick={() => setShowMuteModal(false)}
          className={`fixed inset-0 bg-black/85 backdrop-blur-xl z-[85] flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(muteModalPresence.isClosing)}`}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Mute notifications"
            className={`w-full max-w-md rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b shadow-2xl overflow-hidden ${sheetModalMotionClass(muteModalPresence.isClosing, 'sm')} max-h-[92dvh] flex flex-col pb-[max(1.25rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
              isLight ? 'bg-white border-slate-200 text-slate-900 shadow-slate-300/50' : 'bg-[#0f1114] border-white/[0.07] text-white shadow-black/90'
            }`}
          >
            {/* Modal Header */}
            <div className="relative pt-3 pb-2 px-5 sm:px-6 bg-gradient-to-b from-amber-500/15 via-amber-500/5 to-transparent shrink-0">
              <SheetGrabHandle onDismiss={() => setShowMuteModal(false)} />
              <div className="flex items-center justify-between mt-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-amber-500 dark:text-[#facc15] flex items-center gap-1.5">
                  <BellOff className="w-4 h-4" />
                  Mute Notifications
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light')
                    setShowMuteModal(false)
                  }}
                  className={`p-1.5 rounded-full border transition-all cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border-slate-200' 
                      : 'bg-[#1a1a20] hover:bg-[#25252c] text-zinc-300 border-[#2f2f38]'
                  }`}
                  title="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Content & Options */}
            <div className="flex-1 min-h-0 overflow-y-auto px-5 sm:px-6 py-4 space-y-4 custom-scrollbar">
              {/* Hero explanation */}
              <div className="space-y-1 text-center">
                <div className={`w-12 h-12 rounded-2xl mx-auto flex items-center justify-center border ${
                  isRoomMuted(activeRoomId)
                    ? 'bg-amber-500/15 text-amber-500 dark:text-[#facc15] border-amber-500/30 shadow-xs'
                    : isLight ? 'bg-slate-100 text-slate-700 border-slate-200' : 'bg-white/10 text-zinc-300 border-white/10'
                }`}>
                  <VolumeX className="w-6 h-6" />
                </div>
                <h3 className="text-base font-black tracking-tight pt-1">
                  Mute Chat Notifications
                </h3>
                <p className={`text-xs leading-relaxed max-w-xs mx-auto ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Silence sound alerts for messages from <span className={`font-bold ${isLight ? 'text-amber-700' : 'text-amber-400'}`}>{getContactDisplayName(activeConversation)}</span>. Other participants won't see that you muted them.
                </p>
              </div>

              {/* If Currently Muted: Active Status & Instant Unmute Tile */}
              {isRoomMuted(activeRoomId) && (
                <div className={`p-3.5 rounded-2xl border flex items-center justify-between gap-3 ${
                  isLight 
                    ? 'bg-amber-50/80 border-amber-200 text-amber-950' 
                    : 'bg-yellow-500/10 border-yellow-500/30 text-amber-200'
                }`}>
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-xl bg-amber-500/20 text-[#facc15] flex items-center justify-center shrink-0">
                      <BellOff className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs font-bold truncate">Currently Muted</p>
                      <p className="text-[11px] opacity-75 truncate font-mono">
                        {getMuteRemainingLabel(activeRoomId)}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      unmuteRoom(activeRoomId)
                      setTimeout(() => setShowMuteModal(false), 150)
                    }}
                    className="px-3 py-1.5 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-600 text-white transition active:scale-95 cursor-pointer shadow-xs shrink-0 flex items-center gap-1"
                  >
                    <Volume2 className="w-3.5 h-3.5" />
                    <span>Unmute</span>
                  </button>
                </div>
              )}

              {/* Duration Options */}
              <div className="space-y-2">
                <p className="text-[10.5px] font-black uppercase tracking-wider opacity-60">
                  {isRoomMuted(activeRoomId) ? 'Change Duration' : 'Choose Duration'}
                </p>
                {MUTE_DURATIONS.map((opt) => {
                  const currentMuteEntry = mutedRooms[activeRoomId]
                  const isCurrentActive = isRoomMuted(activeRoomId) && currentMuteEntry?.durationId === opt.id
                  const isSelected = selectedMuteDuration === opt.id

                  return (
                    <div
                      key={opt.id}
                      onClick={() => {
                        triggerHaptic('light')
                        setSelectedMuteDuration(opt.id)
                      }}
                      className={`p-3 rounded-2xl border flex items-center justify-between gap-3 cursor-pointer transition-all active:scale-[0.98] ${
                        isSelected
                          ? isLight 
                            ? 'bg-amber-50 border-amber-400 ring-2 ring-amber-400/30 text-amber-950 shadow-xs' 
                            : 'bg-yellow-500/15 border-yellow-500/60 ring-2 ring-yellow-500/30 text-white shadow-xs'
                          : isLight
                            ? 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-800'
                            : 'bg-[#18181b] hover:bg-[#202026] border-white/[0.07] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 border transition-colors ${
                          isSelected
                            ? 'bg-amber-500 text-black border-amber-400 font-bold shadow-xs'
                            : 'bg-black/10 dark:bg-white/10 text-zinc-400 border-transparent'
                        }`}>
                          {opt.id === '8h' ? (
                            <Clock className="w-4 h-4" />
                          ) : opt.id === '1w' ? (
                            <Calendar className="w-4 h-4" />
                          ) : (
                            <VolumeX className="w-4 h-4" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <p className="text-xs font-bold leading-tight flex items-center gap-1.5">
                            <span>{opt.label}</span>
                            {isCurrentActive && (
                              <span className="text-[9px] font-black uppercase px-1.5 py-0.2 rounded bg-amber-500/20 text-[#facc15] border border-yellow-500/30 font-mono">
                                Active
                              </span>
                            )}
                          </p>
                          <p className="text-[11px] opacity-70 leading-tight pt-0.5">
                            {opt.subtitle}
                          </p>
                        </div>
                      </div>

                      {/* Radio Circle */}
                      <div className={`w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-all ${
                        isSelected
                          ? 'border-[#facc15] bg-[#facc15]'
                          : 'border-zinc-500/40 bg-transparent'
                      }`}>
                        {isSelected && <div className="w-2 h-2 rounded-full bg-black" />}
                      </div>
                    </div>
                  )
                })}
              </div>

              {/* Action Buttons Row */}
              <div className="pt-2 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowMuteModal(false)}
                  className={`flex-1 py-2.5 px-4 rounded-xl text-xs font-bold border transition cursor-pointer ${
                    isLight 
                      ? 'bg-slate-100 hover:bg-slate-200 border-slate-300 text-slate-700' 
                      : 'bg-zinc-800 hover:bg-zinc-700 border-zinc-700 text-zinc-300'
                  }`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    muteRoomWithDuration(activeRoomId, selectedMuteDuration)
                    setShowMuteModal(false)
                  }}
                  className="flex-1 py-2.5 px-4 rounded-xl text-xs font-black bg-amber-500 hover:bg-amber-600 text-black transition active:scale-95 cursor-pointer shadow-md shadow-amber-500/20 flex items-center justify-center gap-1.5"
                >
                  <BellOff className="w-4 h-4" />
                  <span>{isRoomMuted(activeRoomId) ? 'Update Mute' : 'Mute Notifications'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      ))(activeConversation || muteModalPresence.data)}

      {wallpaperModalPresence.mounted && <WallpaperPickerModal
        key={`${chatUser?.id}-${activeRoomId}`}
        showDoodle={showDoodle}
        presence={wallpaperModalPresence}
        conversation={activeConversation || wallpaperModalPresence.data}
        scrollRef={messagesContainerRef}
        getContactDisplayName={getContactDisplayName}
        savedPreset={savedWallpaperPreset}
        savedPhoto={wallpaperPhoto}
        loading={loadingWallpaper}
        onApply={setContactWallpaper}
        onClose={handleCloseWallpaperModal}
      />}

      <StarredMessagesModal
        presence={starredModalPresence}
        isLight={isLight}
        chatUser={chatUser}
        activeConversation={activeConversation}
        activeRoomStarredMessages={activeRoomStarredMessages}
        getContactDisplayName={getContactDisplayName}
        toggleStarMessage={toggleStarMessage}
        onClose={handleCloseStarredModal}
        onJumpToMessage={handleJumpToStarredMessage}
      />

      <ViewportDragOverlay
        presence={dragOverlayPresence}
        activeConversation={activeConversation}
        getContactDisplayName={getContactDisplayName}
      />

      <PwaInstallModal
        presence={pwaInstallPresence}
        pwaDialogRef={pwaDialogRef}
        isLight={isLight}
        deferredPrompt={deferredPrompt}
        setDeferredPrompt={setDeferredPrompt}
        setIsPwaInstalled={setIsPwaInstalled}
        onClose={handleClosePwaInstallModal}
      />

      <ConfirmActionDialog
        presence={confirmDialogPresence}
        confirmDialog={confirmDialog}
        confirmDialogRef={confirmDialogRef}
        isLight={isLight}
        onClose={handleCloseConfirmDialog}
      />

      {/* JDLX Team Admin: Broadcast Composer Modal */}
      {showBroadcastComposer && (
        <div
          onClick={() => { if (!broadcastSending) setShowBroadcastComposer(false) }}
          className="fixed inset-0 z-[80] bg-black/70 backdrop-blur-md flex items-center justify-center p-4 sm:p-6"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="Team Broadcast"
            className={`w-full max-w-md max-h-[90dvh] overflow-y-auto rounded-2xl border p-6 sm:p-8 shadow-2xl ${
              isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.08] text-white'
            }`}
          >
            <div className="flex items-center justify-between gap-2 mb-3">
              <div className="flex items-center gap-2">
                <Megaphone className="w-5 h-5 text-amber-500" />
                <h3 className="text-lg font-black tracking-tight">Team Broadcast</h3>
              </div>
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setShowBroadcastComposer(false)}
                aria-label="Close broadcast composer"
                className={`p-1.5 rounded-full border cursor-pointer disabled:opacity-50 ${
                  isLight ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-[#1a1d22] border-white/10 text-zinc-300'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className={`text-xs mb-5 ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
              Send an update from JDLX Chat Team to all users or selected users. Each recipient can read it in their team chat.
            </p>

            <div className="space-y-3">
              <div>
                <label htmlFor="broadcast-title" className={`block text-xs font-medium mb-1 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  Title
                </label>
                <input
                  id="broadcast-title"
                  type="text"
                  value={broadcastTitle}
                  onChange={(e) => setBroadcastTitle(e.target.value)}
                  disabled={broadcastSending}
                  placeholder="JDLX Team Update"
                  className={`w-full px-3 py-2 rounded-xl border text-sm focus:border-amber-500 focus:outline-none ${
                    isLight ? 'border-slate-200 bg-slate-50 text-slate-900' : 'border-white/10 bg-[#1a1d22] text-white'
                  }`}
                />
              </div>

              <div>
                <label htmlFor="broadcast-message" className={`block text-xs font-medium mb-1 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  Message
                </label>
                <textarea
                  id="broadcast-message"
                  rows="3"
                  value={broadcastMessage}
                  onChange={(e) => setBroadcastMessage(e.target.value)}
                  disabled={broadcastSending}
                  placeholder="Type your announcement…"
                  className={`w-full px-3 py-2 rounded-xl border text-sm focus:border-amber-500 focus:outline-none ${
                    isLight ? 'border-slate-200 bg-slate-50 text-slate-900' : 'border-white/10 bg-[#1a1d22] text-white'
                  }`}
                />
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="broadcast-mode-all"
                  type="radio"
                  name="broadcast-mode"
                  value="all"
                  checked={broadcastMode === 'all'}
                  onChange={() => setBroadcastMode('all')}
                  disabled={broadcastSending}
                  className="w-4 h-4 text-amber-500 focus:ring-amber-500"
                />
                <label htmlFor="broadcast-mode-all" className={`text-sm cursor-pointer ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  All Users
                </label>
                <input
                  id="broadcast-mode-selected"
                  type="radio"
                  name="broadcast-mode"
                  value="selected"
                  checked={broadcastMode === 'selected'}
                  onChange={() => setBroadcastMode('selected')}
                  disabled={broadcastSending}
                  className="w-4 h-4 text-amber-500 focus:ring-amber-500 ml-4"
                />
                <label htmlFor="broadcast-mode-selected" className={`text-sm cursor-pointer ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                  Selected Users
                </label>
              </div>

              {broadcastMode === 'selected' && (
                <div id="broadcast-selected-users" className="mt-2">
                  <label htmlFor="broadcast-user-ids" className={`block text-xs font-medium mb-1 ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                    User IDs (comma-separated)
                  </label>
                  <input
                    id="broadcast-user-ids"
                    type="text"
                    value={broadcastUserIds}
                    onChange={(e) => setBroadcastUserIds(e.target.value)}
                    disabled={broadcastSending}
                    placeholder="1, 2, 3"
                    className={`w-full px-3 py-2 rounded-xl border text-sm focus:border-amber-500 focus:outline-none ${
                      isLight ? 'border-slate-200 bg-slate-50 text-slate-900' : 'border-white/10 bg-[#1a1d22] text-white'
                    }`}
                  />
                </div>
              )}
            </div>

            <div className="mt-6 flex gap-2">
              <button
                type="button"
                disabled={broadcastSending}
                onClick={() => setShowBroadcastComposer(false)}
                className={`flex-1 py-2.5 rounded-xl text-xs font-medium border bg-transparent cursor-pointer disabled:opacity-50 ${
                  isLight ? 'border-slate-200 text-slate-600 hover:bg-slate-100' : 'border-white/10 text-zinc-400 hover:bg-white/5'
                }`}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={broadcastSending || !broadcastMessage.trim()}
                onClick={async () => {
                  const title = broadcastTitle.trim() || 'JDLX Team Update'
                  const message = broadcastMessage.trim()
                  if (!message) {
                    toast.error('Please enter a broadcast message')
                    return
                  }
                  let userIds
                  if (broadcastMode === 'selected') {
                    userIds = broadcastUserIds
                      .split(',')
                      .map((s) => Number(s.trim()))
                      .filter((n) => Number.isInteger(n) && n > 0)
                    if (!userIds.length) {
                      toast.error('Enter at least one valid numeric user ID')
                      return
                    }
                  }

                  setBroadcastSending(true)
                  try {
                    const result = await sendBroadcastNotice({ title, message, mode: broadcastMode, userIds })
                    if (result.success) {
                      setBroadcastTitle('')
                      setBroadcastMessage('')
                      setBroadcastMode('all')
                      setBroadcastUserIds('')
                      setShowBroadcastComposer(false)
                      triggerHaptic('light')
                      toast.success(`Broadcast sent to ${result.data?.delivered ?? 0} user(s)`)
                    } else {
                      toast.error(result.error || 'Could not send broadcast')
                    }
                  } finally {
                    setBroadcastSending(false)
                  }
                }}
                className="flex-1 py-2.5 rounded-xl text-xs font-black bg-gradient-to-r from-amber-500 to-amber-600 text-[#09090b] hover:from-amber-400 hover:to-amber-500 shadow-amber-500/25 cursor-pointer disabled:opacity-60"
              >
                {broadcastSending ? 'Sending…' : 'Send Broadcast'}
              </button>
            </div>

            {broadcastHistory && broadcastHistory.length > 0 && (
              <div className={`mt-5 pt-4 border-t ${isLight ? 'border-slate-200' : 'border-white/10'}`}>
                <p className={`text-[11px] font-bold uppercase tracking-wider mb-2 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                  Recent Broadcasts
                </p>
                <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                  {broadcastHistory.slice(0, 5).map((item, idx) => (
                    <div
                      key={`${item.created_at || idx}-${item.title}`}
                      className={`rounded-xl border px-3 py-2 text-xs ${
                        isLight ? 'border-slate-200 bg-slate-50 text-slate-800' : 'border-white/10 bg-[#1a1d22] text-zinc-200'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold truncate">{item.title}</span>
                        <span className="text-[10px] opacity-60 shrink-0">{item.delivery_count} sent</span>
                      </div>
                      <p className="mt-0.5 truncate opacity-75">{item.message}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <SocialHost suspended={Boolean(moodLocked || showShield || hasAnyActiveCall || (!isVibeRoute && isActiveChatLocked))}
        activeChat={directChat} activeChatName={togetherName} recording={isRecording || Boolean(voiceReview)}
        light={isLight} targets={musicTargets} />
      <VibeYouTubeHost isLight={isLight}
        surface={isVibeRoute ? 'vibe' : ((inChatRoom || (isWideViewport && activeConversation && !teamUpdatesOpen)) ? 'room' : 'list')}
        topClearancePx={isVibeRoute ? 12 : 66}
        bottomClearancePx={showVibeNav ? (92 + (isVibeRoute ? 0 : (adsSnapshot?.spacerPx || 0))) : (14 + (isVibeRoute ? 0 : (adsSnapshot?.spacerPx || 0)))}
        sheetHidden={!isVibeRoute && hideChatPlayer}
        keyboardOpen={Boolean(isKeyboardOpen || docKeyboardOpen)}
        suspended={Boolean(moodLocked || showShield || hasAnyActiveCall || (!isVibeRoute && isActiveChatLocked))} />
      {!isVibeRoute && !hideChatPlayer && <VibeChatSheet isLight={isLight} dismissRef={dismissChatPlayerRef}
        onTogether={togetherEntry ? openChatTogether : undefined} />}
      {vibePagePresence.mounted && (
        <Suspense fallback={<PageLoader isDark={!isLight} label="Opening Vibe…" overlay zIndexClass="z-[45]" allowRetry />}>
          <VibePage isLight={isLight} closing={vibePagePresence.isClosing}
            onCatalogueScroll={isVibeRoute ? handleNavScroll : undefined} />
        </Suspense>
      )}

      {showVibeNav && (
        <VibeBottomNav
          activeRoute={isVibeRoute ? 'vibe' : 'chat'}
          scrollHandlerRef={navScrollRef}
          chatListRef={convListRef}
          isLight={isLight}
          adSpacerPx={isVibeRoute ? 0 : (adsSnapshot?.spacerPx || 0)}
          onSelectChats={handleSelectChatsTab}
          onSelectVibe={handleSelectVibeTab}
        />
      )}

      <PrivacyShieldOverlay show={showShield} onDismiss={dismissShield} />

      {/* ── INCOMING CALL MODAL / ACTIVE CALL SCREEN ── */}
      <IncomingCallModal nickname={activeCallNickname} />
      <CallRejoinModal />
      <CallScreen nickname={activeCallNickname} />
      <GroupCallScreen members={groupDetails?.members || []} onRefreshMembers={refreshGroupDetails} />
      <LocationShareSheet
        open={showLocationSheet}
        onClose={() => setShowLocationSheet(false)}
        isLight={isLight}
        onShareCurrent={(options) => useChatStore.getState().shareCurrentLocation(activeRoomIdRef.current || useChatStore.getState().activeRoomId, options)}
        onShareLive={(durationMin, options) => useChatStore.getState().startLiveLocation(activeRoomIdRef.current || useChatStore.getState().activeRoomId, durationMin, options)}
      />
      <PollSheet
        presence={pollSheetPresence}
        mode={isGroupConversation(activeConversation || pollSheetPresence.data) ? 'group' : 'direct'}
        initialIntent={pollSheetIntent}
        roomId={activeRoomId || pollSheetPresence.data?.id}
        group={groupDetails}
        userId={chatUser?.id}
        admin={activeGroupIsAdmin}
        busy={toolBusy || groupActionBusy}
        onGroupAction={groupAction}
        onRefreshDirect={refreshDirectPollSheet}
        onRefreshGroup={refreshGroupDetails}
        confirm={requestConfirm}
        isLight={isLight}
        dialogRef={pollDialogRef}
        onClose={() => setShowPollSheet(false)}
      />
      <ViewOnceViewer
        message={viewOnceMsg}
        isLight={isLight}
        isUser={Boolean(viewOnceMsg && isOwnChatMessage(viewOnceMsg, chatUser?.id, chatUser?.username))}
        senderLabel={viewOnceMsg
          ? (isOwnChatMessage(viewOnceMsg, chatUser?.id, chatUser?.username)
            ? 'You'
            : (viewOnceMsg.sender_name || getContactDisplayName(activeConversation) || 'Contact'))
          : ''}
        timeLabel={viewOnceMsg ? formatMessageTime(viewOnceMsg.created_at) : ''}
        closeRef={viewOnceCloseRef}
        onDismiss={() => setViewOnceMsg(null)}
      />
      <VideoSendPreviewSheet
        modal={videoSendModal}
        isLight={isLight}
        onChange={(patch) => setVideoSendModal((prev) => (prev ? { ...prev, ...patch } : prev))}
        onCancel={() => setVideoSendModal(null)}
        onSend={() => {
          const current = videoSendModal
          if (!current?.file) return
          setVideoSendModal(null)
          uploadChatMedia(
            current.file,
            'video',
            current.caption?.trim() || null,
            current.targetRoomId,
            { viewOnce: Boolean(current.viewOnce) },
          )
        }}
      />
      <ChatLockPinSetupSheet
        open={showChatLockPinSetup}
        onClose={() => { setShowChatLockPinSetup(false); pendingLockRoomIdRef.current = null }}
        isLight={isLight}
        submitLabel={pendingLockRoomIdRef.current ? 'Lock chat' : 'Save PIN'}
        onSaved={() => {
          const rid = pendingLockRoomIdRef.current
          pendingLockRoomIdRef.current = null
          const uid = useChatStore.getState().chatUser?.id
          if (rid && uid) {
            setChatLocked(uid, rid, true)
            if (sameId(useChatStore.getState().activeRoomId, rid)) {
              handleCloseLockedChat()
            }
            toast.success('Chat locked')
          } else {
            toast.success('PIN saved')
          }
        }}
      />
      {showGroupCallPicker && (
        <GroupCallPicker
          members={groupDetails?.members || []}
          selfId={chatUser?.id}
          initialType={groupCallPickerType}
          onOpen={() => refreshGroupDetails?.()}
          onClose={() => setShowGroupCallPicker(false)}
          onStart={async (callType, ids) => {
            const res = await useGroupCallStore.getState().startGroupCall({
              roomId: activeRoomId,
              callType,
              inviteeIds: ids,
              groupName: groupDetails?.title || activeConversation?.title || 'Group',
            })
            if (!res?.success) {
              toast.error(res?.error || 'Could not start group call')
            } else {
              setShowGroupCallPicker(false)
            }
          }}
        />
      )}
      {/* Post-call summary + the call history sheet they can open from */}
      <CallEndedScreen getCallNickname={getCallNickname} />
      <DeferredChatDialog
        load={loadCallHistory}
        getCallNickname={getCallNickname}
        label="Call history"
        open={callHistoryOpen}
        onClose={closeCallHistory}
      />

      {/* ── INNOVATION ORDER 1 MODALS (MOOD, PRIVACY SHIELD, APP-ONLY FALLBACK) ── */}
      {flyingMood && (
        <MoodFlight flight={flyingMood} target={moodTarget} onFinish={setMoodFlight} />
      )}
      {moodPresence.mounted && !activeCall && !moodLocked && moodEnabled && (
        <MoodCheckIn
          key={moodPresence.data}
          morning={moodPresence.data === 'morning'}
          closing={moodPresence.isClosing}
          user={chatUser}
          onFlight={setMoodFlight}
          onDismiss={dismissMood}
          onClose={() => setShowMoodModal(false)}
          onAdvanced={() => setMoodModalTab('mine')}
        />
      )}
      <MoodConnectModal
        onFlight={setMoodFlight}
        open={showMoodModal && !dailyOpen}
        initialTab={moodModalTab}
        onClose={() => setShowMoodModal(false)}
        isLight={isLight}
      />
      <PrivacyShieldModal
        url={privacyShieldTarget?.url || ''}
        roomId={privacyShieldTarget?.roomId || null}
        senderId={privacyShieldTarget?.senderId || null}
        senderName={privacyShieldTarget?.senderName || ''}
        serverCheckDisabled={Boolean(privacyShieldTarget?.serverCheckDisabled)}
        onClose={() => setPrivacyShieldTarget(null)}
        isLight={isLight}
      />
      {/* ── INNOVATION ORDER 2 MODALS (CAPSULES, OUR MEMORIES) ── */}
      <CapsuleComposerModal
        open={showCapsuleModal}
        initialTab={capsuleModalTab}
        onClose={() => setShowCapsuleModal(false)}
        roomId={activeRoomId}
        roomTitle={getContactDisplayName(activeConversation) || 'Chat'}
        e2eeSendBlock={isBlockedConversation ? null : e2eeSendBlock}
        isRefreshingKeys={isRefreshingKeys}
        onRefreshKeys={handleRefreshEncryptionKeys}
        onUnlockPin={openRecoverySetup}
        onJumpToMessage={(msgId) => {
          setShowCapsuleModal(false)
          scrollToMessageId(msgId, { ringHighlight: true })
        }}
        onOpenAppOnlyNotice={(title, msg) => openAppOnlyNoticeModal(title || 'JDLX Chat App Feature', msg || null)}
        isLight={isLight}
      />
      <DeferredChatDialog
        load={loadMemories}
        label="Our Memories"
        open={showMemoriesModal}
        onClose={() => setShowMemoriesModal(false)}
        activeRoomId={activeRoomId}
        onOpenAppOnlyNotice={(title, msg) => openAppOnlyNoticeModal(title || 'JDLX Chat App Feature', msg || null)}
        isLight={isLight}
      />
      <GhostModeModal
        open={showGhostModal}
        onClose={() => setShowGhostModal(false)}
        onOpenAppOnlyNotice={(title, msg) => openAppOnlyNoticeModal(title || 'JDLX Chat App Feature', msg || null)}
        isLight={isLight}
      />
      <DeferredChatDialog
        key={chatUser?.id}
        load={loadStatusComposer}
        label="Status composer"
        open={showStatusComposer}
        onClose={() => setShowStatusComposer(false)}
        isLight={isLight}
      />
      <StatusViewerModal
        open={Boolean(statusViewerState && statusBundles.length > 0)}
        bundles={statusBundles}
        initialBundleIndex={statusViewerState?.bundleIndex || 0}
        initialStatusIndex={statusViewerState?.statusIndex || 0}
        onClose={() => setStatusViewerState(null)}
        onOpenComposer={() => setShowStatusComposer(true)}
        onReplyToStatus={handleReplyToStatus}
      />
      <ShareToChatSheet
        share={incomingShare && !(appLockEnabled && !appLockUnlocked) && !hasAnyActiveCall ? incomingShare : null}
        conversations={conversations}
        lockedRoomIds={lockedRoomIds}
        isLight={isLight}
        getDisplayName={getContactDisplayName}
        isSystem={isTeamSystemIdentity}
        isDeleted={isConversationDeleted}
        onSelectConversation={handleSelectShareRecipient}
        onCancel={() => setIncomingShare(null)}
      />
      <AppOnlyFeatureNotice
        open={Boolean(appOnlyNoticeTitle)}
        eyebrow={appOnlyNoticeMeta?.eyebrow}
        featureTitle={appOnlyNoticeTitle || 'Android App Feature'}
        message={appOnlyNoticeMeta?.message}
        detail={appOnlyNoticeMeta?.detail}
        onClose={() => {
          setAppOnlyNoticeTitle('')
          setAppOnlyNoticeMeta(null)
        }}
        isLight={isLight}
      />
    </div>
  )
}
