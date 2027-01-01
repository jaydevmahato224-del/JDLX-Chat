import { useState, useEffect, useCallback, useRef, lazy, Suspense } from 'react'
import {
  AudioWaveform,
  Shield,
  Users,
  MessageCircle,
  MessageSquareHeart,
  BarChart3,
  Lock,
  AlertTriangle,
  Activity,
  Settings,
  LogOut,
  Send,
  Trash2,
  Edit,
  Pin,
  Clock,
  Plus,
  Search,
  ChevronRight,
  X,
  CheckCircle2,
  Ban,
  Unlock,
  RefreshCw,
  LifeBuoy,
  Paperclip,
  Smartphone,
  KeyRound,
  Mail,
  RotateCcw,
  Database,
  Phone,
  Flag,
  Globe,
  Server,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import {
  setMemoryAdminToken,
  clearMemoryAdminToken,
  getAdminRole,
  adminLogin,
  adminLogout,
  getAdminStats,
  getAdminRooms,
  getAdminRoomMessages,
  postAdminReply,
  updateAdminRoomStatus,
  getAdminBroadcastHistory,
  postAdminBroadcast,
  getAdminSettings,
  updateAdminSettings,
  getSecurityStats,
  getSecurityEvents,
  getBlockedUsers,
  getRateLimits,
  unblockUser,
  resolveSecurityEvent,
  getSecurityRetention,
  runSecurityRetention,
  isAdminAuthenticated,
  getAdminFeatureFlags,
  postAdminFeatureFlag,
  getAdminInnovationAnalytics,
  getAdminSupportTickets,
  getAdminSupportTicket,
  postAdminSupportReply,
  updateAdminSupportTicket,
  getAdminOverview,
  getServicesStatus,
  getAdminControlStatus,
  getAdminHealthProbe,
  postAdminMaintenance,
  getAdminChatUsers,
  createAdminChatUser,
  getAdminChatUser,
  patchAdminChatUser,
  forceLogoutAdminChatUser,
  resetAdminChatUserPassword,
  deleteAdminChatUser,
  getAdminStaff,
  createAdminStaff,
  patchAdminStaff,
  mintAdminStaffToken,
  getAdminRoomDetail,
  addAdminRoomMember,
  patchAdminRoomMember,
  removeAdminRoomMember,
  deleteAdminMessage,
  deleteAdminRoom,
  getAdminCalls,
  forceEndAdminCall,
  getAdminReports,
  patchAdminReport,
  getAdminBlocks,
  deleteAdminBlock,
  getAdminNotifications,
  deleteAdminNotification,
  getAdminPushDevices,
  deleteAdminPushDevice,
  getAdminContacts,
  getAdminFriendRequests,
  patchAdminFriendRequest,
  deleteAdminFriendRequest,
  getAdminSystemSettings,
  postAdminSystemSettings,
  deleteAdminSystemSetting,
  getAdminLegal,
  postAdminLegal,
  getAdminMedia,
  deleteAdminMedia,
  clearAdminRateLimits,
  getAdminDbTables,
  getAdminDbTable,
  postAdminDbQuery,
  uploadAdminLogoFile,
  getAdminEnvOverrides,
  postAdminEnvOverride,
  deleteAdminEnvOverride,
  getAdminReconnectConfig,
  getAdminReconnectSweepStatus,
  updateAdminReconnectConfig,
  triggerAdminReconnectRun,
} from './adminApi'
import { isCapacitorNative, DEFAULT_SUPPORT_EMAIL, IS_PLAY_BUILD, isTrustedApkDownloadUrl, normalizeApkSha256, resolveAdminMediaUrl } from './config'
import { registerNativeBackHandler } from './nativeBackHandler'

const VibeAdminSection = lazy(() => import('./vibe/VibeAdminSection'))
const FeedbackAdminSection = lazy(() => import('./FeedbackAdminSection'))

const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { id: 'rooms', label: 'Chats', icon: MessageCircle },
  { id: 'users', label: 'Users', icon: Users },
  { id: 'calls', label: 'Calls', icon: Phone },
  { id: 'reports', label: 'Reports', icon: Flag },
  { id: 'contacts', label: 'Contacts', icon: Smartphone },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'broadcast', label: 'Broadcast', icon: Activity },
  { id: 'support', label: 'Support', icon: LifeBuoy },
  { id: 'feedback', label: 'Feedback', icon: MessageSquareHeart },
  { id: 'flows', label: 'Flow Health', icon: Activity },
  { id: 'services', label: 'Services', icon: Globe },
  { id: 'staff', label: 'Staff', icon: ShieldCheck },
  { id: 'system', label: 'System', icon: Server },
  { id: 'settings', label: 'Settings', icon: Settings },
]

// Mirrors the backend guards: POST /admin/settings needs a config admin
// (CHAT_CONFIG_ADMIN_ROLES) and broadcast notices need a team admin role.
// Showing those sections to other roles only produced 403s after they typed.
const SETTINGS_ROLES = new Set(['super_admin', 'admin', 'manager'])
const BROADCAST_ROLES = new Set(['super_admin', 'admin', 'team_admin'])
const FLOWS_ROLES = new Set(['super_admin', 'admin', 'manager', 'team_admin', 'support_admin'])
const SUPPORT_ROLES = new Set(['super_admin', 'admin', 'manager', 'support_admin'])

const canUseSection = (sectionId, role) => {
  if (sectionId === 'settings' || sectionId === 'system' || sectionId === 'services') return SETTINGS_ROLES.has(role)
  if (sectionId === 'broadcast') return BROADCAST_ROLES.has(role)
  if (sectionId === 'flows') return FLOWS_ROLES.has(role)
  if (sectionId === 'support' || sectionId === 'feedback' || sectionId === 'vibe') return SUPPORT_ROLES.has(role)
  if (sectionId === 'staff') return role === 'super_admin'
  return true
}

export default function AdminPanel({
  initialSection = 'dashboard',
  initialReconnectConfig = null,
} = {}) {
  const [isAuthenticated, setIsAuthenticated] = useState(() => isAdminAuthenticated())
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')

  // Login form state
  const [loginUsername, setLoginUsername] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginLoading, setLoginLoading] = useState(false)

  // Dashboard state
  const [stats, setStats] = useState(null)
  const [statsLoading, setStatsLoading] = useState(false)

  // Rooms state
  const [rooms, setRooms] = useState([])
  const [roomsLoading, setRoomsLoading] = useState(false)
  const [roomFilter, setRoomFilter] = useState('all')
  const [roomSearch, setRoomSearch] = useState('')
  const [selectedRoom, setSelectedRoom] = useState(null)
  const [roomMessages, setRoomMessages] = useState([])
  const [roomMessagesLoading, setRoomMessagesLoading] = useState(false)
  const [replyMessage, setReplyMessage] = useState('')
  const [replyLoading, setReplyLoading] = useState(false)
  const [specialistName, setSpecialistName] = useState('JDLX Senior Specialist (Verified)')

  // Security state
  const [securityStats, setSecurityStats] = useState(null)
  const [securityEvents, setSecurityEvents] = useState([])
  const [blockedUsers, setBlockedUsers] = useState([])
  const [rateLimits, setRateLimits] = useState([])
  const [securityLoading, setSecurityLoading] = useState(false)
  const [securityTab, setSecurityTab] = useState('events')
  const [securityRetention, setSecurityRetention] = useState(null)
  const [retentionRunning, setRetentionRunning] = useState(false)

  // Broadcast state
  const [broadcastTitle, setBroadcastTitle] = useState('')
  const [broadcastMessage, setBroadcastMessage] = useState('')
  const [broadcastLoading, setBroadcastLoading] = useState(false)
  const [broadcastHistory, setBroadcastHistory] = useState([])
  const [broadcastHistoryLoading, setBroadcastHistoryLoading] = useState(false)

  // Settings state
  const [settings, setSettings] = useState({ official_chat_logo: '', official_chat_name: 'JDLX Chat' })
  const [settingsLoading, setSettingsLoading] = useState(false)
  const [settingsLogo, setSettingsLogo] = useState('')
  const [settingsName, setSettingsName] = useState('JDLX Chat')
  // Android and website ads toggles (default OFF/fail-closed; enabling requires a
  // super-admin — the backend rejects config writes from other roles).
  const [settingsAdsEnabled, setSettingsAdsEnabled] = useState(false)
  const [settingsAdsBannerEnabled, setSettingsAdsBannerEnabled] = useState(false)
  const [settingsAdsNativeEnabled, setSettingsAdsNativeEnabled] = useState(false)
  // Panel runtime controls (defaults mirror the backend's historical values)
  const [settingsRegistrationEnabled, setSettingsRegistrationEnabled] = useState(true)
  const [settingsMaintenanceEnabled, setSettingsMaintenanceEnabled] = useState(false)
  const [settingsMaintenanceMessage, setSettingsMaintenanceMessage] = useState('')
  const [settingsSupportEmail, setSettingsSupportEmail] = useState(DEFAULT_SUPPORT_EMAIL)
  const [supportEmailSaving, setSupportEmailSaving] = useState(false)
  const [settingsSmartlinkUrl, setSettingsSmartlinkUrl] = useState('')
  const [settingsInpageZone, setSettingsInpageZone] = useState('')
  const [settingsApkVersionName, setSettingsApkVersionName] = useState('')
  const [settingsApkVersionCode, setSettingsApkVersionCode] = useState('')
  const [settingsApkMinVersionCode, setSettingsApkMinVersionCode] = useState('')
  const [settingsApkForceUpdate, setSettingsApkForceUpdate] = useState(false)
  const [settingsApkDownloadUrl, setSettingsApkDownloadUrl] = useState('')
  const [settingsApkSha256, setSettingsApkSha256] = useState('')
  const [settingsAccessTtlHours, setSettingsAccessTtlHours] = useState(24)
  const [settingsRefreshTtlDays, setSettingsRefreshTtlDays] = useState(90)
  const [settingsMediaCaps, setSettingsMediaCaps] = useState({ image: 32, avatar: 5, audio: 15, video: 32, document: 20 })
  const [settingsRateLimitsDisabled, setSettingsRateLimitsDisabled] = useState(false)
  const [settingsRateLimitsDisabledUntil, setSettingsRateLimitsDisabledUntil] = useState(0)
  const [showRateLimitStepUp, setShowRateLimitStepUp] = useState(false)
  const [rateLimitStepUpPassword, setRateLimitStepUpPassword] = useState('')
  const [rateLimitStepUpConfirm, setRateLimitStepUpConfirm] = useState('')
  const [rateLimitDisableMinutes, setRateLimitDisableMinutes] = useState(15)
  const [rateLimitActionSaving, setRateLimitActionSaving] = useState(false)

  // Env overrides (System section)
  const [envItems, setEnvItems] = useState([])
  const [envBootStatus, setEnvBootStatus] = useState(null)
  const [envLoading, setEnvLoading] = useState(false)
  const [envKey, setEnvKey] = useState('')
  const [envValue, setEnvValue] = useState('')
  const [envSaving, setEnvSaving] = useState(false)

  // Support tickets state
  const [supportTickets, setSupportTickets] = useState([])
  const [supportSummary, setSupportSummary] = useState({ counts: {}, urgent_open: 0, pending_appeals: 0 })
  const [supportLoading, setSupportLoading] = useState(false)
  const [supportStatus, setSupportStatus] = useState('open')
  const [supportPriority, setSupportPriority] = useState('')
  const [supportSearch, setSupportSearch] = useState('')
  const [supportTicket, setSupportTicket] = useState(null)
  const [supportTicketLoading, setSupportTicketLoading] = useState(false)
  const [supportReply, setSupportReply] = useState('')
  const [supportResolutionNote, setSupportResolutionNote] = useState('')
  const [supportSaving, setSupportSaving] = useState(false)

  // Flow Health state
  const [featureFlags, setFeatureFlags] = useState({})
  const [featureFlagsLoading, setFeatureFlagsLoading] = useState(false)
  const [innovationAnalytics, setInnovationAnalytics] = useState([])
  const [analyticsLoading, setAnalyticsLoading] = useState(false)
  const [flowHealth, setFlowHealth] = useState(null)
  const [reconnectAdminConfig, setReconnectAdminConfig] = useState(() => (
    initialReconnectConfig || {
      enabled: true,
      configured: false,
      locked: true,
      milestones: [7, 15, 30],
      quiet_start: '22:00',
      quiet_end: '08:00',
      lock_screen_privacy: true,
      timezone: 'Asia/Kolkata',
      reminder_language: 'mixed',
      stats: { deliveries_total: 0, active_users: 0, snoozed_rooms: 0, muted_rooms: 0 },
    }
  ))
  const [reconnectAdminLoading, setReconnectAdminLoading] = useState(false)
  const [reconnectAdminSaving, setReconnectAdminSaving] = useState(false)
  const [reconnectAdminRunning, setReconnectAdminRunning] = useState(false)
  const [reconnectAdminError, setReconnectAdminError] = useState('')
  const [reconnectSweepProgress, setReconnectSweepProgress] = useState(null)
  const reconnectPollTimerRef = useRef(null)
  const reconnectMountedRef = useRef(true)

  useEffect(() => {
    reconnectMountedRef.current = true
    return () => {
      reconnectMountedRef.current = false
      if (reconnectPollTimerRef.current) {
        clearTimeout(reconnectPollTimerRef.current)
        reconnectPollTimerRef.current = null
      }
    }
  }, [])

  // Connected-services inventory (presence + live reachability, no secrets)
  const [servicesData, setServicesData] = useState(null)
  const [servicesLoading, setServicesLoading] = useState(false)
  const [servicesError, setServicesError] = useState('')

  // Control Center state (ported from the local_admin tool)
  const [chatUsersList, setChatUsersList] = useState([])
  const [chatUsersTotal, setChatUsersTotal] = useState(0)
  const [chatUsersLoading, setChatUsersLoading] = useState(false)
  const [userSearch, setUserSearch] = useState('')
  const [userStatusFilter, setUserStatusFilter] = useState('all')
  const [userSort, setUserSort] = useState({ key: 'id', dir: 'desc' })
  const [userOffset, setUserOffset] = useState(0)
  const [showCreateUser, setShowCreateUser] = useState(false)
  const [createUserForm, setCreateUserForm] = useState({ full_name: '', username: '', phone: '', email: '', gender: 'prefer_not_to_say', role: 'customer', password: '' })
  const [createUserLoading, setCreateUserLoading] = useState(false)
  const [manageUser, setManageUser] = useState(null)
  const [manageForm, setManageForm] = useState({ name: '', username: '', phone: '', email: '', bio: '', gender: '', role: 'customer' })
  const [manageLoading, setManageLoading] = useState(false)
  const [userActionLoading, setUserActionLoading] = useState(false)
  const [resetPasswordValue, setResetPasswordValue] = useState('')

  const [staffAdminsList, setStaffAdminsList] = useState([])
  const [staffLoading, setStaffLoading] = useState(false)
  const [staffForm, setStaffForm] = useState({ name: '', email: '', role: 'admin', password: '' })
  const [mintedToken, setMintedToken] = useState('')

  const [adminCalls, setAdminCalls] = useState([])
  const [callsLoading, setCallsLoading] = useState(false)
  const [callsStateFilter, setCallsStateFilter] = useState('all')
  const [callsAutoRefresh, setCallsAutoRefresh] = useState(false)

  const [adminReports, setAdminReports] = useState([])
  const [reportsLoading, setReportsLoading] = useState(false)
  const [reportStatusFilter, setReportStatusFilter] = useState('all')
  const [adminBlocksPairs, setAdminBlocksPairs] = useState([])

  const [adminContacts, setAdminContacts] = useState([])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [contactSearch, setContactSearch] = useState('')
  const [friendRequests, setFriendRequests] = useState([])
  const [friendStatusFilter, setFriendStatusFilter] = useState('all')

  const [sysOverview, setSysOverview] = useState(null)
  const [sysStatus, setSysStatus] = useState(null)
  const [sysHealth, setSysHealth] = useState(null)
  const [sysLoading, setSysLoading] = useState(false)
  const [sysTab, setSysTab] = useState('overview')
  const [systemSettingsList, setSystemSettingsList] = useState([])
  const [settingForm, setSettingForm] = useState({ key: '', value: '' })
  const [legalTexts, setLegalTexts] = useState({ terms: '', privacy: '', grievance: '', child_safety: '', account_deletion: '' })
  const [mediaList, setMediaList] = useState([])
  const [mediaLoading, setMediaLoading] = useState(false)
  const [dbTables, setDbTables] = useState([])
  const [dbIncludeCounts, setDbIncludeCounts] = useState(true)
  const [dbTableSearch, setDbTableSearch] = useState('')
  const [dbSelectedTable, setDbSelectedTable] = useState('')
  const [dbRowsData, setDbRowsData] = useState(null)
  const [dbOffset, setDbOffset] = useState(0)
  const [sqlText, setSqlText] = useState('SELECT COUNT(*) AS users FROM chat_users')
  const [sqlAllowWrite, setSqlAllowWrite] = useState(false)
  const [sqlResult, setSqlResult] = useState(null)
  const [sqlHistory, setSqlHistory] = useState([])

  const [roomDetailData, setRoomDetailData] = useState(null)
  const [memberIdentifier, setMemberIdentifier] = useState('')
  const [memberRoleInput, setMemberRoleInput] = useState('member')

  const [broadcastMode, setBroadcastMode] = useState('all')
  const [broadcastUserIdsText, setBroadcastUserIdsText] = useState('')
  const [broadcastSingleUserId, setBroadcastSingleUserId] = useState('')
  const [broadcastSendPush, setBroadcastSendPush] = useState(true)
  const [pushDevices, setPushDevices] = useState({ fcm: [], web: [] })
  const [adminNotifications, setAdminNotifications] = useState([])
  const [broadcastExtrasLoading, setBroadcastExtrasLoading] = useState(false)

  const [activeSection, setActiveSection] = useState(initialSection)
  const lastChatSectionRef = useRef(initialSection === 'vibe' ? 'dashboard' : initialSection)
  const [adminRole, setAdminRole] = useState(() => getAdminRole())
  const canWriteSettings = SETTINGS_ROLES.has(adminRole)
  const isSuperAdmin = adminRole === 'super_admin'
  const canUseVibe = canUseSection('vibe', adminRole)
  const isVibeMode = activeSection === 'vibe' && canUseVibe

  const openChatWorkspace = useCallback(() => {
    const next = lastChatSectionRef.current && lastChatSectionRef.current !== 'vibe'
      ? lastChatSectionRef.current
      : 'dashboard'
    setActiveSection(next)
  }, [])

  const openVibeWorkspace = useCallback(() => {
    if (!canUseVibe) return
    if (activeSection !== 'vibe') {
      lastChatSectionRef.current = activeSection
    }
    setActiveSection('vibe')
  }, [activeSection, canUseVibe])

  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    if (isVibeMode) {
      return registerNativeBackHandler(() => {
        openChatWorkspace()
        return true
      })
    }
    if (activeSection !== 'rooms' || !selectedRoom) return undefined
    return registerNativeBackHandler(() => {
      setSelectedRoom(null)
      setRoomMessages([])
      return true
    })
  }, [activeSection, selectedRoom, isVibeMode, openChatWorkspace])

  useEffect(() => {
    setIsAuthenticated(isAdminAuthenticated())
    setAdminRole(getAdminRole())
    if (isAdminAuthenticated()) {
      loadStats()
      loadSecurityStats()
    }
  }, [])

  const visibleSections = SECTIONS.filter((section) => canUseSection(section.id, adminRole))

  const clearMessages = useCallback(() => {
    setError('')
    setSuccess('')
  }, [])

  // ── Auth ──

  const handleLogin = async (e) => {
    e.preventDefault()
    clearMessages()
    setLoginLoading(true)
    try {
      const result = await adminLogin({ username: loginUsername, password: loginPassword })
      if (result.success) {
        setIsAuthenticated(true)
        setAdminRole(String(result.data?.user?.role || getAdminRole()).toLowerCase())
        setActiveSection('dashboard')
        loadStats()
        loadSecurityStats()
        setSuccess('Admin login successful')
      } else {
        setError(result.error || 'Login failed')
      }
    } catch (err) {
      setError(err.message || 'Login failed')
    } finally {
      setLoginLoading(false)
    }
  }

  const handleLogout = () => {
    adminLogout()
    setIsAuthenticated(false)
    setAdminRole('')
    setActiveSection('dashboard')
    setStats(null)
    setRooms([])
    setSecurityStats(null)
    setSecurityEvents([])
    setBlockedUsers([])
    setRateLimits([])
  }

  // ── Dashboard ──

  const loadStats = async () => {
    setStatsLoading(true)
    try {
      const result = await getAdminStats()
      if (result.success) setStats(result.data)
      else setError(result.error || 'Failed to load stats')
    } catch (err) {
      setError(err.message || 'Failed to load stats')
    } finally {
      setStatsLoading(false)
    }
  }

  // ── Rooms ──

  const loadRooms = async () => {
    setRoomsLoading(true)
    try {
      const result = await getAdminRooms({ status: roomFilter, q: roomSearch })
      if (result.success) setRooms(result.data || [])
      else setError(result.error || 'Failed to load rooms')
    } catch (err) {
      setError(err.message || 'Failed to load rooms')
    } finally {
      setRoomsLoading(false)
    }
  }

  // Load the inbox as soon as the section opens. Previously rooms only loaded
  // from Apply/Refresh, so the first visit always showed "No rooms found".
  // Depending on loadRooms itself would re-fetch on every render (it is a new
  // function each time), hence the section-only dependency.
  useEffect(() => {
    if (activeSection === 'rooms') loadRooms()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection])

  const openRoomReqRef = useRef(0)
  const openRoom = async (room) => {
    const reqId = ++openRoomReqRef.current
    setSelectedRoom(room)
    setRoomMessages([])
    setRoomMessagesLoading(true)
    try {
      const result = await getAdminRoomMessages(room.id)
      if (reqId !== openRoomReqRef.current) return
      if (result.success) {
        setRoomMessages(result.data?.messages || [])
        const roomData = result.data?.room || room
        setSelectedRoom(roomData)
      } else {
        setError(result.error || 'Failed to load messages')
      }
    } catch (err) {
      if (reqId !== openRoomReqRef.current) return
      setError(err.message || 'Failed to load messages')
    } finally {
      if (reqId === openRoomReqRef.current) setRoomMessagesLoading(false)
    }
  }

  const closeRoom = () => {
    openRoomReqRef.current += 1
    setSelectedRoom(null)
    setRoomMessages([])
  }

  const sendReply = async (e) => {
    e.preventDefault()
    if (!replyMessage.trim()) return
    setReplyLoading(true)
    clearMessages()
    try {
      const result = await postAdminReply(selectedRoom.id, {
        message: replyMessage.trim(),
        specialistName: specialistName.trim() || 'JDLX Senior Specialist (Verified)',
      })
      if (result.success) {
        setSuccess('Reply sent')
        setReplyMessage('')
        const fresh = await getAdminRoomMessages(selectedRoom.id)
        if (fresh.success) setRoomMessages(fresh.data?.messages || [])
      } else {
        setError(result.error || 'Failed to send reply')
      }
    } catch (err) {
      setError(err.message || 'Failed to send reply')
    } finally {
      setReplyLoading(false)
    }
  }

  const updateRoomStatus = async (roomId, newStatus, specialist = undefined) => {
    setRoomsLoading(true)
    try {
      const result = await updateAdminRoomStatus(roomId, { status: newStatus, assignedSpecialist: specialist })
      if (result.success) {
        setSuccess('Room updated')
        loadRooms()
        if (selectedRoom && selectedRoom.id === roomId) {
          setSelectedRoom((prev) => (prev && prev.id === roomId ? { ...prev, ...(result.data || {}) } : prev))
        }
      } else {
        setError(result.error || 'Failed to update room')
      }
    } catch (err) {
      setError(err.message || 'Failed to update room')
    } finally {
      setRoomsLoading(false)
    }
  }

  // ── Security ──

  const loadSecurityStats = async () => {
    try {
      const result = await getSecurityStats()
      if (result.success) setSecurityStats(result.data)
      else setError(result.error || 'Failed to load security stats')
    } catch (err) {
      setError(err.message || 'Failed to load security stats')
    }
  }

  const loadSecurityEvents = async () => {
    setSecurityLoading(true)
    try {
      const result = await getSecurityEvents({ limit: 100 })
      if (result.success) setSecurityEvents(result.data || [])
      else setError(result.error || 'Failed to load security events')
    } catch (err) {
      setError(err.message || 'Failed to load security events')
    } finally {
      setSecurityLoading(false)
    }
  }

  const loadBlockedUsers = async () => {
    setSecurityLoading(true)
    try {
      const result = await getBlockedUsers({ limit: 100 })
      if (result.success) setBlockedUsers(result.data || [])
      else setError(result.error || 'Failed to load blocked users')
    } catch (err) {
      setError(err.message || 'Failed to load blocked users')
    } finally {
      setSecurityLoading(false)
    }
  }

  const loadRateLimits = async () => {
    setSecurityLoading(true)
    try {
      const result = await getRateLimits({ limit: 100 })
      if (result.success) setRateLimits(result.data || [])
      else setError(result.error || 'Failed to load rate limits')
    } catch (err) {
      setError(err.message || 'Failed to load rate limits')
    } finally {
      setSecurityLoading(false)
    }
  }

  const loadSecurityRetention = async () => {
    try {
      const result = await getSecurityRetention()
      if (result.success) setSecurityRetention(result.data || null)
    } catch {
      /* retention status is informational only */
    }
  }

  const handleRunRetention = async () => {
    if (retentionRunning) return
    setRetentionRunning(true)
    try {
      const result = await runSecurityRetention()
      if (result.success) {
        await loadSecurityRetention()
        await loadSecurityStats()
      } else {
        setError(result.error || 'Failed to run retention sweep')
      }
    } catch (err) {
      setError(err.message || 'Failed to run retention sweep')
    } finally {
      setRetentionRunning(false)
    }
  }

  const handleUnblock = async (userId) => {
    clearMessages()
    try {
      const result = await unblockUser(userId)
      if (result.success) {
        setSuccess('User unblocked')
        loadBlockedUsers()
        loadSecurityStats()
      } else {
        setError(result.error || 'Failed to unblock user')
      }
    } catch (err) {
      setError(err.message || 'Failed to unblock user')
    }
  }

  const handleResolveEvent = async (eventId) => {
    clearMessages()
    try {
      const result = await resolveSecurityEvent(eventId)
      if (result.success) {
        setSuccess('Event resolved')
        loadSecurityEvents()
      } else {
        setError(result.error || 'Failed to resolve event')
      }
    } catch (err) {
      setError(err.message || 'Failed to resolve event')
    }
  }

  useEffect(() => {
    if (activeSection === 'security') {
      if (securityTab === 'events') loadSecurityEvents()
      else if (securityTab === 'blocked') loadBlockedUsers()
      else if (securityTab === 'rate-limits') loadRateLimits()
      loadSecurityRetention()
    }
  }, [activeSection, securityTab])

  // ── Broadcast ──

  const loadBroadcastHistory = async () => {
    setBroadcastHistoryLoading(true)
    try {
      const result = await getAdminBroadcastHistory()
      if (result.success) setBroadcastHistory(result.data || [])
      else setError(result.error || 'Failed to load broadcast history')
    } catch (err) {
      setError(err.message || 'Failed to load broadcast history')
    } finally {
      setBroadcastHistoryLoading(false)
    }
  }

  const sendBroadcast = async (e) => {
    e.preventDefault()
    if (!broadcastTitle.trim() || !broadcastMessage.trim()) return
    const payload = {
      title: broadcastTitle.trim(),
      message: broadcastMessage.trim(),
      mode: broadcastMode,
      sendPush: broadcastSendPush,
    }
    if (broadcastMode === 'selected') {
      const ids = broadcastUserIdsText.split(/[,\s]+/).map((s) => s.trim()).filter(Boolean)
      if (ids.length === 0) {
        setError('Enter at least one user ID for Selected users mode')
        return
      }
      payload.userIds = ids
    }
    if (broadcastMode === 'user') {
      if (!broadcastSingleUserId.trim()) {
        setError('Enter a target user ID')
        return
      }
      payload.userId = broadcastSingleUserId.trim()
    }
    setBroadcastLoading(true)
    clearMessages()
    try {
      const result = await postAdminBroadcast(payload)
      if (result.success) {
        const delivered = result.data?.delivered
        setSuccess(delivered != null ? `Broadcast delivered to ${delivered} target(s)` : 'Broadcast sent')
        setBroadcastTitle('')
        setBroadcastMessage('')
        loadBroadcastHistory()
        loadBroadcastExtras()
      } else {
        setError(result.error || 'Failed to send broadcast')
      }
    } catch (err) {
      setError(err.message || 'Failed to send broadcast')
    } finally {
      setBroadcastLoading(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'broadcast') {
      loadBroadcastHistory()
      loadBroadcastExtras()
    }
  }, [activeSection])

  // ── Control Center handlers (ported from local_admin) ──

  const loadChatUsers = useCallback(async (offset = userOffset) => {
    setChatUsersLoading(true)
    try {
      const result = await getAdminChatUsers({ q: userSearch, status: userStatusFilter, sort: userSort.key, dir: userSort.dir, limit: 50, offset })
      if (result.success) {
        setChatUsersList(result.data?.users || [])
        setChatUsersTotal(result.data?.total || 0)
      } else {
        setError(result.error || 'Failed to load users')
      }
    } catch (err) {
      setError(err.message || 'Failed to load users')
    } finally {
      setChatUsersLoading(false)
    }
  }, [userSearch, userStatusFilter, userSort, userOffset])

  useEffect(() => {
    if (activeSection === 'users') loadChatUsers(0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, userSearch, userStatusFilter, userSort])

  const handleCreateUser = async (e) => {
    e.preventDefault()
    setCreateUserLoading(true)
    clearMessages()
    try {
      const result = await createAdminChatUser(createUserForm)
      if (result.success) {
        setSuccess(`User @${result.data?.user?.username || createUserForm.username} created`)
        setShowCreateUser(false)
        setCreateUserForm({ full_name: '', username: '', phone: '', email: '', gender: 'prefer_not_to_say', role: 'customer', password: '' })
        loadChatUsers(0)
      } else {
        setError(result.error || 'Failed to create user')
      }
    } catch (err) {
      setError(err.message || 'Failed to create user')
    } finally {
      setCreateUserLoading(false)
    }
  }

  const openManageUser = async (uid) => {
    setManageLoading(true)
    clearMessages()
    try {
      const result = await getAdminChatUser(uid)
      if (result.success) {
        setManageUser(result.data)
        const u = result.data?.user || {}
        setManageForm({
          name: u.name || '', username: u.username || '', phone: u.phone || '', email: u.email || '',
          bio: u.bio || '', gender: u.gender || '', role: u.role || 'customer',
        })
        setResetPasswordValue('')
      } else {
        setError(result.error || 'Failed to load user')
      }
    } catch (err) {
      setError(err.message || 'Failed to load user')
    } finally {
      setManageLoading(false)
    }
  }

  const refreshManageUser = () => {
    if (manageUser?.user?.id) openManageUser(manageUser.user.id)
  }

  const handleSaveManageUser = async (e) => {
    e.preventDefault()
    if (!manageUser?.user?.id) return
    setUserActionLoading(true)
    clearMessages()
    try {
      const result = await patchAdminChatUser(manageUser.user.id, manageForm)
      if (result.success) {
        setSuccess('User updated')
        refreshManageUser()
        loadChatUsers(userOffset)
      } else {
        setError(result.error || 'Failed to update user')
      }
    } catch (err) {
      setError(err.message || 'Failed to update user')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleUserToggleActive = async (user) => {
    setUserActionLoading(true)
    clearMessages()
    try {
      const result = await patchAdminChatUser(user.id, { is_active: !(user.is_active === 1 || user.is_active === true) })
      if (result.success) {
        setSuccess(user.is_active ? 'User disabled' : 'User enabled')
        loadChatUsers(userOffset)
        refreshManageUser()
      } else {
        setError(result.error || 'Failed to update user status')
      }
    } catch (err) {
      setError(err.message || 'Failed to update user status')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleForceLogoutUser = async (uid) => {
    setUserActionLoading(true)
    clearMessages()
    try {
      const result = await forceLogoutAdminChatUser(uid)
      if (result.success) {
        setSuccess('User signed out everywhere')
        refreshManageUser()
      } else {
        setError(result.error || 'Force logout failed')
      }
    } catch (err) {
      setError(err.message || 'Force logout failed')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleResetUserPassword = async (e) => {
    e.preventDefault()
    if (!manageUser?.user?.id || !resetPasswordValue) return
    setUserActionLoading(true)
    clearMessages()
    try {
      const result = await resetAdminChatUserPassword(manageUser.user.id, resetPasswordValue)
      if (result.success) {
        setSuccess('Password reset — user must sign in again')
        setResetPasswordValue('')
        refreshManageUser()
      } else {
        setError(result.error || 'Password reset failed')
      }
    } catch (err) {
      setError(err.message || 'Password reset failed')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleDeleteChatUser = async (user) => {
    if (!window.confirm(`Delete user @${user.username || user.id}? This permanently removes their direct chats and account. This cannot be undone.`)) return
    setUserActionLoading(true)
    clearMessages()
    try {
      const result = await deleteAdminChatUser(user.id)
      if (result.success) {
        setSuccess('User deleted')
        setManageUser(null)
        loadChatUsers(userOffset)
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    } finally {
      setUserActionLoading(false)
    }
  }

  const handleUserSort = (key) => {
    setUserSort((prev) => (prev.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'desc' }))
  }

  const loadStaffAdmins = async () => {
    setStaffLoading(true)
    try {
      const result = await getAdminStaff()
      if (result.success) setStaffAdminsList(result.data?.admins || [])
      else setError(result.error || 'Failed to load staff')
    } catch (err) {
      setError(err.message || 'Failed to load staff')
    } finally {
      setStaffLoading(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'staff') loadStaffAdmins()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection])

  const handleStaffUpsert = async (e) => {
    e.preventDefault()
    clearMessages()
    try {
      const result = await createAdminStaff(staffForm)
      if (result.success) {
        setSuccess('Staff admin saved')
        setStaffForm({ name: '', email: '', role: 'admin', password: '' })
        loadStaffAdmins()
      } else {
        setError(result.error || 'Failed to save staff admin')
      }
    } catch (err) {
      setError(err.message || 'Failed to save staff admin')
    }
  }

  const handleMintStaffToken = async (uid) => {
    clearMessages()
    try {
      const result = await mintAdminStaffToken(uid)
      if (result.success) {
        setMintedToken(result.data?.token || '')
        setSuccess('Panel token minted (valid 1 hour)')
      } else {
        setError(result.error || 'Mint failed')
      }
    } catch (err) {
      setError(err.message || 'Mint failed')
    }
  }

  const handlePatchStaff = async (uid, payload) => {
    clearMessages()
    try {
      const result = await patchAdminStaff(uid, payload)
      if (result.success) {
        setSuccess('Staff admin updated')
        loadStaffAdmins()
      } else {
        setError(result.error || 'Staff update failed')
      }
    } catch (err) {
      setError(err.message || 'Staff update failed')
    }
  }

  const loadAdminCallsList = useCallback(async () => {
    setCallsLoading(true)
    try {
      const result = await getAdminCalls({ state: callsStateFilter, limit: 100 })
      if (result.success) setAdminCalls(result.data?.calls || [])
      else setError(result.error || 'Failed to load calls')
    } catch (err) {
      setError(err.message || 'Failed to load calls')
    } finally {
      setCallsLoading(false)
    }
  }, [callsStateFilter])

  useEffect(() => {
    if (activeSection === 'calls') loadAdminCallsList()
  }, [activeSection, loadAdminCallsList])

  useEffect(() => {
    if (activeSection !== 'calls' || !callsAutoRefresh) return undefined
    const timer = setInterval(() => { loadAdminCallsList() }, 4000)
    return () => clearInterval(timer)
  }, [activeSection, callsAutoRefresh, loadAdminCallsList])

  const handleForceEndCall = async (callId) => {
    clearMessages()
    try {
      const result = await forceEndAdminCall(callId)
      if (result.success) {
        setSuccess('Call ended')
        loadAdminCallsList()
      } else {
        setError(result.error || 'Force-end failed')
      }
    } catch (err) {
      setError(err.message || 'Force-end failed')
    }
  }

  const loadReportsAndBlocks = async () => {
    setReportsLoading(true)
    try {
      const [reportsResult, blocksResult] = await Promise.all([
        getAdminReports(reportStatusFilter),
        getAdminBlocks(),
      ])
      if (reportsResult.success) setAdminReports(reportsResult.data?.reports || [])
      else setError(reportsResult.error || 'Failed to load reports')
      if (blocksResult.success) setAdminBlocksPairs(blocksResult.data?.blocks || [])
    } catch (err) {
      setError(err.message || 'Failed to load reports')
    } finally {
      setReportsLoading(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'reports') loadReportsAndBlocks()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, reportStatusFilter])

  const handlePatchReport = async (reportId, payload) => {
    clearMessages()
    try {
      const result = await patchAdminReport(reportId, payload)
      if (result.success) {
        setSuccess('Report updated')
        loadReportsAndBlocks()
      } else {
        setError(result.error || 'Report update failed')
      }
    } catch (err) {
      setError(err.message || 'Report update failed')
    }
  }

  const handleUnblockPair = async (blockerId, blockedId) => {
    clearMessages()
    try {
      const result = await deleteAdminBlock(blockerId, blockedId)
      if (result.success) {
        setSuccess('Block removed')
        loadReportsAndBlocks()
      } else {
        setError(result.error || 'Unblock failed')
      }
    } catch (err) {
      setError(err.message || 'Unblock failed')
    }
  }

  const loadContactsAndFriends = async () => {
    setContactsLoading(true)
    try {
      const [contactsResult, friendsResult] = await Promise.all([
        getAdminContacts(contactSearch),
        getAdminFriendRequests(friendStatusFilter),
      ])
      if (contactsResult.success) setAdminContacts(contactsResult.data?.contacts || [])
      else setError(contactsResult.error || 'Failed to load contacts')
      if (friendsResult.success) setFriendRequests(friendsResult.data?.requests || [])
    } catch (err) {
      setError(err.message || 'Failed to load contacts')
    } finally {
      setContactsLoading(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'contacts') loadContactsAndFriends()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, friendStatusFilter])

  const handleFriendPatch = async (frId, status) => {
    clearMessages()
    try {
      const result = await patchAdminFriendRequest(frId, status)
      if (result.success) {
        setSuccess('Friend request updated')
        loadContactsAndFriends()
      } else {
        setError(result.error || 'Update failed')
      }
    } catch (err) {
      setError(err.message || 'Update failed')
    }
  }

  const handleFriendDelete = async (frId) => {
    clearMessages()
    try {
      const result = await deleteAdminFriendRequest(frId)
      if (result.success) {
        setSuccess('Friend request deleted')
        loadContactsAndFriends()
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const loadBroadcastExtras = async () => {
    setBroadcastExtrasLoading(true)
    try {
      const [devicesResult, notificationsResult] = await Promise.all([
        getAdminPushDevices(),
        getAdminNotifications(),
      ])
      if (devicesResult.success) setPushDevices(devicesResult.data || { fcm: [], web: [] })
      if (notificationsResult.success) setAdminNotifications(notificationsResult.data?.notifications || [])
    } catch (err) {
      setError(err.message || 'Failed to load push devices')
    } finally {
      setBroadcastExtrasLoading(false)
    }
  }

  const handleDeletePushDevice = async (kind, deviceId) => {
    clearMessages()
    try {
      const result = await deleteAdminPushDevice(kind, deviceId)
      if (result.success) {
        setSuccess('Push device removed')
        loadBroadcastExtras()
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const handleDeleteNotification = async (nid) => {
    clearMessages()
    try {
      const result = await deleteAdminNotification(nid)
      if (result.success) {
        setSuccess('Notification deleted')
        loadBroadcastExtras()
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const loadRoomDetailData = useCallback(async (roomId) => {
    if (!roomId) {
      setRoomDetailData(null)
      return
    }
    const result = await getAdminRoomDetail(roomId)
    if (result.success) setRoomDetailData(result.data)
  }, [])

  useEffect(() => {
    if (activeSection === 'rooms' && selectedRoom?.id) loadRoomDetailData(selectedRoom.id)
    if (!selectedRoom) setRoomDetailData(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, selectedRoom?.id])

  const handleAddRoomMember = async (e) => {
    e.preventDefault()
    if (!selectedRoom?.id || !memberIdentifier.trim()) return
    clearMessages()
    try {
      const result = await addAdminRoomMember(selectedRoom.id, { identifier: memberIdentifier.trim(), role: memberRoleInput })
      if (result.success) {
        setSuccess('Member saved')
        setMemberIdentifier('')
        loadRoomDetailData(selectedRoom.id)
      } else {
        setError(result.error || 'Add member failed')
      }
    } catch (err) {
      setError(err.message || 'Add member failed')
    }
  }

  const handlePatchRoomMember = async (memberId, role) => {
    if (!selectedRoom?.id) return
    clearMessages()
    try {
      const result = await patchAdminRoomMember(selectedRoom.id, memberId, role)
      if (result.success) {
        setSuccess('Member updated')
        loadRoomDetailData(selectedRoom.id)
      } else {
        setError(result.error || 'Member update failed')
      }
    } catch (err) {
      setError(err.message || 'Member update failed')
    }
  }

  const handleRemoveRoomMember = async (memberId) => {
    if (!selectedRoom?.id) return
    clearMessages()
    try {
      const result = await removeAdminRoomMember(selectedRoom.id, memberId)
      if (result.success) {
        setSuccess('Member removed')
        loadRoomDetailData(selectedRoom.id)
      } else {
        setError(result.error || 'Remove failed')
      }
    } catch (err) {
      setError(err.message || 'Remove failed')
    }
  }

  const handleDeleteRoomMessage = async (msgId, hard = false) => {
    clearMessages()
    try {
      const result = await deleteAdminMessage(msgId, hard)
      if (result.success) {
        setSuccess('Message deleted')
        if (selectedRoom?.id) {
          const fresh = await getAdminRoomMessages(selectedRoom.id)
          if (fresh.success) setRoomMessages(fresh.data?.messages || [])
          loadRoomDetailData(selectedRoom.id)
        }
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const handleDeleteSelectedRoom = async () => {
    if (!selectedRoom?.id) return
    if (!window.confirm(`Delete room #${selectedRoom.id} permanently? All its messages will be removed. This cannot be undone.`)) return
    clearMessages()
    try {
      const result = await deleteAdminRoom(selectedRoom.id)
      if (result.success) {
        setSuccess('Room deleted')
        setSelectedRoom(null)
        setRoomMessages([])
        loadRooms()
      } else {
        setError(result.error || 'Delete room failed')
      }
    } catch (err) {
      setError(err.message || 'Delete room failed')
    }
  }

  const handleClearRateLimit = async (key) => {
    clearMessages()
    try {
      const result = await clearAdminRateLimits(key || undefined)
      if (result.success) {
        setSuccess(`Cleared ${result.data?.cleared ?? 0} rate-limit bucket(s)`)
        loadRateLimits()
      } else {
        setError(result.error || 'Clear failed')
      }
    } catch (err) {
      setError(err.message || 'Clear failed')
    }
  }

  const loadSystemAll = useCallback(async () => {
    setSysLoading(true)
    try {
      const [overviewResult, statusResult, settingsResult, mediaResult] = await Promise.all([
        getAdminOverview(),
        getAdminControlStatus(),
        getAdminSystemSettings(),
        getAdminMedia(),
      ])
      if (overviewResult.success) setSysOverview(overviewResult.data)
      if (statusResult.success) setSysStatus(statusResult.data)
      if (settingsResult.success) setSystemSettingsList(settingsResult.data?.settings || [])
      if (mediaResult.success) setMediaList(mediaResult.data?.media || [])
    } catch (err) {
      setError(err.message || 'Failed to load system data')
    } finally {
      setSysLoading(false)
    }
  }, [])

  const loadEnvOverrides = useCallback(async () => {
    setEnvLoading(true)
    try {
      const result = await getAdminEnvOverrides()
      if (result.success) {
        const items = result.data?.items || []
        setEnvItems(items)
        setEnvBootStatus(result.data?.boot_status || null)
        setEnvKey((prev) => prev || items.find((i) => i.key === 'TURN_URLS')?.key || items[0]?.key || '')
      }
    } catch {
      /* presence list is diagnostic only; keep the last known state */
    } finally {
      setEnvLoading(false)
    }
  }, [])

  const handleSetEnvOverride = async () => {
    if (!envKey || !envValue.trim()) {
      setError('Choose an env key and enter a value')
      return
    }
    if (!window.confirm(`Set panel override for ${envKey}?${envItems.find((i) => i.key === envKey)?.restart_required ? ' This key applies after a backend restart.' : ''}`)) return
    setEnvSaving(true)
    clearMessages()
    try {
      const result = await postAdminEnvOverride(envKey, envValue)
      if (result.success) {
        setSuccess(
          result.data?.restart_required
            ? `${envKey} saved — applies after backend restart (Railway redeploy/restart)`
            : `${envKey} saved and applied`,
        )
        setEnvValue('')
        loadEnvOverrides()
      } else {
        setError(result.error || 'Failed to save env override')
      }
    } catch (err) {
      setError(err.message || 'Failed to save env override')
    } finally {
      setEnvSaving(false)
    }
  }

  const handleDeleteEnvOverride = async (key) => {
    if (!window.confirm(`Remove panel override for ${key}? The hosting environment value (if any) takes over again.`)) return
    clearMessages()
    try {
      const result = await deleteAdminEnvOverride(key)
      if (result.success) {
        setSuccess(`${key} override removed`)
        loadEnvOverrides()
      } else {
        setError(result.error || 'Failed to remove env override')
      }
    } catch (err) {
      setError(err.message || 'Failed to remove env override')
    }
  }

  useEffect(() => {
    if (activeSection === 'system') {
      loadSystemAll()
      loadEnvOverrides()
    }
  }, [activeSection, loadSystemAll, loadEnvOverrides])

  const handleHealthProbe = async () => {
    clearMessages()
    try {
      const result = await getAdminHealthProbe()
      if (result.success) setSysHealth(result.data)
      else setError(result.error || 'Health probe failed')
    } catch (err) {
      setError(err.message || 'Health probe failed')
    }
  }

  const handleMaintenance = async (action) => {
    if (action === 'init_db' && !window.confirm('Run schema init/verify on the production database?')) return
    clearMessages()
    try {
      const result = await postAdminMaintenance(action)
      if (result.success) {
        setSuccess(result.data?.affected != null ? `Done — ${result.data.affected} row(s)` : 'Done')
        loadSystemAll()
        loadAdminCallsList()
      } else {
        setError(result.error || 'Maintenance failed')
      }
    } catch (err) {
      setError(err.message || 'Maintenance failed')
    }
  }

  const handleSaveSystemSetting = async (e) => {
    e.preventDefault()
    if (!settingForm.key.trim()) return
    clearMessages()
    try {
      const result = await postAdminSystemSettings({ key: settingForm.key.trim(), value: settingForm.value })
      if (result.success) {
        setSuccess('Setting saved')
        setSettingForm({ key: '', value: '' })
        loadSystemAll()
      } else {
        setError(result.error || 'Save failed')
      }
    } catch (err) {
      setError(err.message || 'Save failed')
    }
  }

  const handleDeleteSystemSetting = async (key) => {
    if (!window.confirm(`Delete setting "${key}"? The app default will be restored.`)) return
    clearMessages()
    try {
      const result = await deleteAdminSystemSetting(key)
      if (result.success) {
        setSuccess('Setting deleted')
        loadSystemAll()
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const loadLegalText = async (page) => {
    const result = await getAdminLegal(page)
    if (result.success) {
      setLegalTexts((prev) => ({ ...prev, [page]: result.data?.content || '' }))
    }
  }

  useEffect(() => {
    if (activeSection !== 'system') return
    ;['terms', 'privacy', 'grievance', 'child_safety', 'account_deletion'].forEach((page) => { loadLegalText(page) })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection])

  const handleSaveLegal = async (page) => {
    const content = legalTexts[page]
    if (!content?.trim()) {
      setError('Legal text cannot be empty — delete the setting key to restore the app default.')
      return
    }
    clearMessages()
    try {
      const result = await postAdminLegal(page, content)
      if (result.success) setSuccess('Legal text saved')
      else setError(result.error || 'Save failed')
    } catch (err) {
      setError(err.message || 'Save failed')
    }
  }

  const handleDeleteMedia = async (filename) => {
    if (!window.confirm(`Delete media file "${filename}"?`)) return
    clearMessages()
    try {
      const result = await deleteAdminMedia(filename)
      if (result.success) {
        setSuccess('Media deleted')
        loadSystemAll()
      } else {
        setError(result.error || 'Delete failed')
      }
    } catch (err) {
      setError(err.message || 'Delete failed')
    }
  }

  const handleUploadLogoFile = async (e) => {
    const file = e.target.files?.[0]
    if (!file) return
    clearMessages()
    try {
      const result = await uploadAdminLogoFile(file)
      if (result.success) {
        setSuccess('Logo uploaded')
        setSettingsLogo(result.data?.url || settingsLogo)
        loadSystemAll()
      } else {
        setError(result.error || 'Upload failed')
      }
    } catch (err) {
      setError(err.message || 'Upload failed')
    } finally {
      e.target.value = ''
    }
  }

  const loadDbTables = useCallback(async () => {
    const result = await getAdminDbTables({ counts: dbIncludeCounts, columns: false })
    if (result.success) setDbTables(result.data?.tables || [])
  }, [dbIncludeCounts])

  useEffect(() => {
    if (activeSection === 'system' && sysTab === 'db') loadDbTables()
  }, [activeSection, sysTab, loadDbTables])

  const openDbTable = async (tableName, offset = 0) => {
    setDbSelectedTable(tableName)
    setDbOffset(offset)
    clearMessages()
    try {
      const result = await getAdminDbTable(tableName, { limit: 50, offset })
      if (result.success) setDbRowsData(result.data)
      else setError(result.error || 'Failed to load table rows')
    } catch (err) {
      setError(err.message || 'Failed to load table rows')
    }
  }

  const handleDbQuery = async () => {
    if (!sqlText.trim()) return
    clearMessages()
    try {
      const result = await postAdminDbQuery({ sql: sqlText.trim(), allowWrite: sqlAllowWrite })
      if (result.success) {
        setSqlResult(result.data)
        setSqlHistory((prev) => [sqlText.trim(), ...prev.filter((q) => q !== sqlText.trim())].slice(0, 8))
      } else {
        setError(result.error || 'Query failed')
        setSqlResult(null)
      }
    } catch (err) {
      setError(err.message || 'Query failed')
    }
  }

  // ── Settings ──

  const loadSettings = async () => {
    setSettingsLoading(true)
    try {
      const result = await getAdminSettings()
      if (result.success) {
        const s = result.data || {}
        setSettings(s)
        setSettingsLogo(s.official_chat_logo || '')
        setSettingsName(s.official_chat_name || 'JDLX Chat')
        setSettingsAdsEnabled(s.ads_enabled === 'true')
        setSettingsAdsBannerEnabled(s.ads_banner_enabled === 'true')
        setSettingsAdsNativeEnabled(s.ads_native_enabled === 'true')
        setSettingsRegistrationEnabled(s.registration_enabled !== false)
        setSettingsMaintenanceEnabled(s.construction_mode === true)
        setSettingsMaintenanceMessage(s.construction_mode_message || '')
        setSettingsSupportEmail(s.support_email || DEFAULT_SUPPORT_EMAIL)
        setSettingsSmartlinkUrl(s.ads_smartlink_url || '')
        setSettingsInpageZone(s.ads_inpage_zone || '')
        setSettingsApkVersionName(s.apk_version_name || '')
        setSettingsApkVersionCode(s.apk_version_code ?? '')
        setSettingsApkMinVersionCode(s.apk_min_version_code ?? '')
        setSettingsApkForceUpdate(s.apk_force_update === true)
        setSettingsApkDownloadUrl(s.apk_download_url || '')
        setSettingsApkSha256(s.apk_sha256 || '')
        setSettingsAccessTtlHours(s.session_access_ttl_hours ?? 24)
        setSettingsRefreshTtlDays(s.session_refresh_ttl_days ?? 90)
        setSettingsMediaCaps({
          image: s.media_image_max_mb ?? 32,
          avatar: s.media_avatar_max_mb ?? 5,
          audio: s.media_audio_max_mb ?? 15,
          video: s.media_video_max_mb ?? 32,
          document: s.media_document_max_mb ?? 20,
        })
        setSettingsRateLimitsDisabled(s.rate_limits_disabled === true)
        setSettingsRateLimitsDisabledUntil(Number(s.rate_limits_disabled_until || 0))
      } else {
        setError(result.error || 'Failed to load settings')
      }
    } catch (err) {
      setError(err.message || 'Failed to load settings')
    } finally {
      setSettingsLoading(false)
    }
  }

  const normalizeSupportEmailInput = (rawValue) => {
    const trimmed = String(rawValue || '').trim()
    if (trimmed && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return { valid: false, trimmed: '' }
    }
    return { valid: true, trimmed }
  }

  const syncSavedSupportEmail = (trimmedValue) => {
    const resolvedEmail = trimmedValue || DEFAULT_SUPPORT_EMAIL
    setSettingsSupportEmail(resolvedEmail)
    // Standalone panel has no chat store to mirror into; the backend save
    // already happened and this panel's own state above is in sync.
    return resolvedEmail
  }

  const saveSettings = async (e) => {
    e.preventDefault()
    const check = normalizeSupportEmailInput(settingsSupportEmail)
    if (!check.valid) {
      setError(`Please enter a valid support email address (e.g. ${DEFAULT_SUPPORT_EMAIL})`)
      return
    }
    const trimmedApkUrl = settingsApkDownloadUrl.trim()
    if (trimmedApkUrl && !isTrustedApkDownloadUrl(trimmedApkUrl)) {
      setError('APK download URL must use https:// on an official JDLX host (jdlx-chat.vercel.app, chat.jdlxmobile.in, www.chat.jdlxmobile.in, jdlx-chat-production.up.railway.app) ending in .apk or /api/chat/download/apk.')
      return
    }
    const trimmedApkSha = settingsApkSha256.trim().toLowerCase()
    if (trimmedApkSha && !normalizeApkSha256(trimmedApkSha)) {
      setError('APK SHA-256 must be 64 hexadecimal characters (0-9, a-f).')
      return
    }
    setSettingsLoading(true)
    clearMessages()
    try {
      const result = await updateAdminSettings({
        officialChatLogo: settingsLogo,
        officialChatName: settingsName,
        adsEnabled: settingsAdsEnabled,
        adsBannerEnabled: settingsAdsBannerEnabled,
        adsNativeEnabled: settingsAdsNativeEnabled,
        registrationEnabled: settingsRegistrationEnabled,
        maintenanceEnabled: settingsMaintenanceEnabled,
        maintenanceMessage: settingsMaintenanceMessage,
        supportEmail: check.trimmed,
        adsSmartlinkUrl: settingsSmartlinkUrl,
        adsInpageZone: settingsInpageZone,
        apkVersionName: settingsApkVersionName,
        apkVersionCode: settingsApkVersionCode,
        apkMinVersionCode: settingsApkMinVersionCode,
        apkForceUpdate: settingsApkForceUpdate,
        apkDownloadUrl: trimmedApkUrl,
        apkSha256: trimmedApkSha,
        accessTtlHours: settingsAccessTtlHours,
        refreshTtlDays: settingsRefreshTtlDays,
        mediaCapsMb: settingsMediaCaps,
      })
      if (result.success) {
        syncSavedSupportEmail(check.trimmed)
        setSuccess('Settings saved')
        loadSettings()
      } else {
        setError(result.error || 'Failed to save settings')
      }
    } catch (err) {
      setError(err.message || 'Failed to save settings')
    } finally {
      setSettingsLoading(false)
    }
  }

  const handlePauseRateLimits = async (e) => {
    e.preventDefault()
    if (!isSuperAdmin) return
    const phrase = String(rateLimitStepUpConfirm || '').trim().toUpperCase()
    if (phrase !== 'DISABLE RATE LIMITS') {
      setError('Type DISABLE RATE LIMITS exactly to confirm pausing chat rate limits.')
      return
    }
    if (!rateLimitStepUpPassword) {
      setError('Enter your super-admin password to complete step-up verification.')
      return
    }
    setRateLimitActionSaving(true)
    clearMessages()
    try {
      const mins = Math.max(5, Math.min(60, Number(rateLimitDisableMinutes) || 15))
      const result = await updateAdminSettings({
        rateLimitsDisabled: true,
        confirmPassword: rateLimitStepUpPassword,
        rateLimitsConfirm: 'DISABLE RATE LIMITS',
        rateLimitsDisableMinutes: mins,
      })
      if (result.success) {
        setRateLimitStepUpPassword('')
        setRateLimitStepUpConfirm('')
        setShowRateLimitStepUp(false)
        setSuccess(`General chat rate limits paused for ${mins} minutes (login & brute-force lockouts remain active).`)
        loadSettings()
      } else {
        setError(result.error || 'Failed to pause rate limits')
      }
    } catch (err) {
      setError(err.message || 'Failed to pause rate limits')
    } finally {
      setRateLimitActionSaving(false)
    }
  }

  const handleResumeRateLimits = async () => {
    if (!isSuperAdmin) return
    setRateLimitActionSaving(true)
    clearMessages()
    try {
      const result = await updateAdminSettings({ rateLimitsDisabled: false })
      if (result.success) {
        setSettingsRateLimitsDisabled(false)
        setSettingsRateLimitsDisabledUntil(0)
        setShowRateLimitStepUp(false)
        setSuccess('General chat rate limits restored cleanly.')
        loadSettings()
      } else {
        setError(result.error || 'Failed to restore rate limits')
      }
    } catch (err) {
      setError(err.message || 'Failed to restore rate limits')
    } finally {
      setRateLimitActionSaving(false)
    }
  }

  const formatRateLimitUntil = (untilUnix) => {
    if (!untilUnix || untilUnix <= 0) return ''
    try {
      return new Date(untilUnix * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    } catch {
      return ''
    }
  }

  const saveSupportEmailOnly = async (targetEmail = settingsSupportEmail) => {
    const check = normalizeSupportEmailInput(targetEmail)
    if (!check.valid) {
      setError(`Please enter a valid support email address (e.g. ${DEFAULT_SUPPORT_EMAIL})`)
      return
    }
    setSupportEmailSaving(true)
    clearMessages()
    try {
      const result = await updateAdminSettings({ supportEmail: check.trimmed })
      if (result.success) {
        const resolvedEmail = syncSavedSupportEmail(check.trimmed)
        setSuccess(`Support email updated to ${resolvedEmail}`)
        loadSettings()
      } else {
        setError(result.error || 'Failed to update support email')
      }
    } catch (err) {
      setError(err.message || 'Failed to update support email')
    } finally {
      setSupportEmailSaving(false)
    }
  }

  // ── Flow Health ──

  const loadFeatureFlags = async () => {
    setFeatureFlagsLoading(true)
    try {
      const result = await getAdminFeatureFlags()
      // Backend wraps flags as { flags: {...} }; accept both shapes so a
      // shape/contract change can never poison this state again.
      const rawFlags = result.success ? (result.data?.flags ?? result.data) : null
      if (result.success) setFeatureFlags(rawFlags && typeof rawFlags === 'object' && !Array.isArray(rawFlags) ? rawFlags : {})
      else setError(result.error || 'Failed to load feature flags')
    } catch (err) {
      setError(err.message || 'Failed to load feature flags')
    } finally {
      setFeatureFlagsLoading(false)
    }
  }

  const loadInnovationAnalytics = async () => {
    setAnalyticsLoading(true)
    try {
      const result = await getAdminInnovationAnalytics()
      // Backend wraps rows as { metrics: [...] }; normalizing here (and the
      // Array.isArray guard in computeFlowHealth) prevents the crash where
      // a non-array reached .filter/.map in the Flow Health render.
      const rawMetrics = result.success ? (result.data?.metrics ?? result.data) : null
      if (result.success) setInnovationAnalytics(Array.isArray(rawMetrics) ? rawMetrics : [])
      else setError(result.error || 'Failed to load analytics')
    } catch (err) {
      setError(err.message || 'Failed to load analytics')
    } finally {
      setAnalyticsLoading(false)
    }
  }

  const computeFlowHealth = useCallback(() => {
    const flags = featureFlags && typeof featureFlags === 'object' && !Array.isArray(featureFlags) ? featureFlags : {}
    const metrics = Array.isArray(innovationAnalytics) ? innovationAnalytics : []

    const flowList = [
      { key: 'reconnect_mvp', label: 'JDLX Reconnect', category: 'Connection' },
      { key: 'mood_connect', label: 'Mood Connect', category: 'Social' },
      { key: 'privacy_shield', label: 'Privacy Shield', category: 'Safety' },
      { key: 'secret_capsule', label: 'Secret Capsule', category: 'Messaging' },
      { key: 'our_memories', label: 'Our Memories', category: 'Media' },
      { key: 'ghost_mode', label: 'Ghost Mode', category: 'Privacy' },
      { key: 'status_stories', label: 'Status Stories', category: 'Social' },
    ]

    const flows = flowList.map((f) => {
      const enabled = Boolean(flags[f.key])
      const hits = metrics
        .filter((m) => m.feature_key === f.key)
        .reduce((sum, m) => sum + Number(m.total_count || 0), 0)
      let status = 'working'
      if (!enabled) status = 'disabled'
      else if (hits === 0) status = 'idle'
      else if (hits < 5) status = 'low_activity'
      return { ...f, enabled, hits, status }
    })

    const workingCount = flows.filter((f) => f.status === 'working').length
    const disabledCount = flows.filter((f) => !f.enabled).length
    const idleCount = flows.filter((f) => f.status === 'idle').length
    const lowCount = flows.filter((f) => f.status === 'low_activity').length

    let overall = 'healthy'
    if (disabledCount > 0) overall = 'degraded'
    if (disabledCount >= 4) overall = 'critical'

    return { flows, overall, totals: { workingCount, disabledCount, idleCount, lowCount } }
  }, [featureFlags, innovationAnalytics])

  const toggleFeatureFlag = async (flagKey, currentEnabled) => {
    clearMessages()
    try {
      const result = await postAdminFeatureFlag({ flagKey, enabled: !currentEnabled })
      if (result.success) {
        setSuccess(`Feature "${flagKey}" ${!currentEnabled ? 'enabled' : 'disabled'}`)
        loadFeatureFlags()
        if (flagKey === 'reconnect_mvp') loadAdminReconnect()
      } else {
        setError(result.error || 'Failed to update feature flag')
      }
    } catch (err) {
      setError(err.message || 'Failed to update feature flag')
    }
  }

  const loadAdminReconnect = async () => {
    setReconnectAdminLoading(true)
    setReconnectAdminError('')
    try {
      const result = await getAdminReconnectConfig()
      if (result.success && result.data) {
        const d = result.data
        setReconnectAdminConfig({
          enabled: d.enabled !== false,
          configured: Boolean(d.configured),
          locked: d.configured ? Boolean(d.locked) : true,
          milestones: Array.isArray(d.milestones) && d.milestones.length ? d.milestones : [7, 15, 30],
          quiet_start: d.quiet_start || '22:00',
          quiet_end: d.quiet_end || '08:00',
          lock_screen_privacy: Boolean(d.lock_screen_privacy),
          timezone: d.timezone || 'Asia/Kolkata',
          reminder_language: d.reminder_language || 'mixed',
          stats: d.stats || { deliveries_total: 0, active_users: 0, snoozed_rooms: 0, muted_rooms: 0 },
        })
      } else {
        setReconnectAdminError(result.error || 'Failed to load JDLX Reconnect configuration')
      }
    } catch (err) {
      setReconnectAdminError(err.message || 'Failed to load JDLX Reconnect configuration')
    } finally {
      setReconnectAdminLoading(false)
    }
  }

  const handleSaveAdminReconnect = async (e) => {
    if (e?.preventDefault) e.preventDefault()
    clearMessages()
    setReconnectAdminError('')
    const chosenMilestones = (reconnectAdminConfig.milestones || []).filter((m) => [7, 15, 30].includes(Number(m)))
    if (chosenMilestones.length === 0) {
      setReconnectAdminError('Select at least one inactivity milestone (7, 15, or 30 days).')
      return
    }
    setReconnectAdminSaving(true)
    try {
      const result = await updateAdminReconnectConfig({
        enabled: Boolean(reconnectAdminConfig.enabled),
        locked: Boolean(reconnectAdminConfig.locked),
        milestones: chosenMilestones,
        quiet_start: reconnectAdminConfig.quiet_start || '22:00',
        quiet_end: reconnectAdminConfig.quiet_end || '08:00',
        lock_screen_privacy: Boolean(reconnectAdminConfig.lock_screen_privacy),
        timezone: (reconnectAdminConfig.timezone || 'Asia/Kolkata').trim() || 'Asia/Kolkata',
        reminder_language: reconnectAdminConfig.reminder_language || 'mixed',
      })
      if (result.success) {
        if (result.data) setReconnectAdminConfig((prev) => ({ ...prev, ...result.data }))
        setSuccess('JDLX Reconnect admin policy saved and applied')
        loadFeatureFlags()
      } else {
        setReconnectAdminError(result.error || 'Failed to save JDLX Reconnect configuration')
      }
    } catch (err) {
      setReconnectAdminError(err.message || 'Failed to save JDLX Reconnect configuration')
    } finally {
      setReconnectAdminSaving(false)
    }
  }

  const scheduleReconnectSweepPoll = useCallback(() => {
    if (reconnectPollTimerRef.current) {
      clearTimeout(reconnectPollTimerRef.current)
      reconnectPollTimerRef.current = null
    }
    reconnectPollTimerRef.current = setTimeout(async () => {
      reconnectPollTimerRef.current = null
      if (!reconnectMountedRef.current) return
      try {
        const statusRes = await getAdminReconnectSweepStatus()
        if (!reconnectMountedRef.current) return
        if (!statusRes.success) {
          setReconnectAdminRunning(false)
          setReconnectSweepProgress(null)
          setReconnectAdminError(statusRes.error || 'Failed to check Reconnect sweep status')
          return
        }
        const job = statusRes.data || {}
        if (job.running || job.status === 'running') {
          setReconnectSweepProgress({
            processed: Number(job.processed_users || 0),
            delivered: Number(job.delivered_count || 0),
          })
          scheduleReconnectSweepPoll()
          return
        }
        setReconnectAdminRunning(false)
        setReconnectSweepProgress(null)
        if (job.status === 'failed') {
          setReconnectAdminError(job.error || 'Failed to run Reconnect sweep')
          return
        }
        const count = Number(job.delivered_count || 0)
        setSuccess(`JDLX Reconnect sweep completed: ${count} reminder(s) delivered`)
        loadAdminReconnect()
        loadInnovationAnalytics()
      } catch (err) {
        if (!reconnectMountedRef.current) return
        setReconnectAdminRunning(false)
        setReconnectSweepProgress(null)
        setReconnectAdminError(err.message || 'Failed to check Reconnect sweep status')
      }
    }, 1500)
  }, [])

  const handleRunAdminReconnectSweep = async () => {
    if (reconnectAdminRunning) return
    clearMessages()
    setReconnectAdminError('')
    setReconnectAdminRunning(true)
    setReconnectSweepProgress(null)
    try {
      const result = await triggerAdminReconnectRun()
      if (!reconnectMountedRef.current) return
      if (result.success) {
        const job = result.data || {}
        if (job.running || job.status === 'running') {
          setReconnectSweepProgress({
            processed: Number(job.processed_users || 0),
            delivered: Number(job.delivered_count || 0),
          })
          setSuccess(
            job.already_running
              ? 'JDLX Reconnect sweep is already running in the background…'
              : 'JDLX Reconnect sweep started in the background…',
          )
          scheduleReconnectSweepPoll()
          return
        }
        const count = Number(job.delivered_count || 0)
        setSuccess(`JDLX Reconnect sweep completed: ${count} reminder(s) delivered`)
        loadAdminReconnect()
        loadInnovationAnalytics()
      } else {
        setReconnectAdminError(result.error || 'Failed to run Reconnect sweep')
      }
      setReconnectAdminRunning(false)
    } catch (err) {
      if (!reconnectMountedRef.current) return
      setReconnectAdminError(err.message || 'Failed to run Reconnect sweep')
      setReconnectAdminRunning(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'settings' || (activeSection === 'support' && canWriteSettings) || (activeSection === 'dashboard' && isSuperAdmin)) {
      loadSettings()
    }
  }, [activeSection, canWriteSettings, isSuperAdmin])

  useEffect(() => {
    if (activeSection === 'flows') {
      loadFeatureFlags()
      loadInnovationAnalytics()
      loadAdminReconnect()
      getAdminReconnectSweepStatus()
        .then((res) => {
          if (!reconnectMountedRef.current || !res?.success) return
          const job = res.data || {}
          if (job.running || job.status === 'running') {
            setReconnectAdminRunning(true)
            setReconnectSweepProgress({
              processed: Number(job.processed_users || 0),
              delivered: Number(job.delivered_count || 0),
            })
            scheduleReconnectSweepPoll()
          }
        })
        .catch(() => {})
    }
  }, [activeSection, scheduleReconnectSweepPoll])

  const loadServices = useCallback(async () => {
    setServicesLoading(true)
    try {
      const result = await getServicesStatus()
      if (result.success) {
        setServicesData(result.data || null)
        setServicesError('')
      } else {
        setServicesError(result.error || 'Failed to load services status')
      }
    } catch (err) {
      setServicesError(err.message || 'Failed to load services status')
    } finally {
      setServicesLoading(false)
    }
  }, [])

  // Refresh the inventory on open and once a minute while it stays open, so
  // a service going down or a recovered probe shows up without a reload.
  useEffect(() => {
    if (activeSection !== 'services') return undefined
    loadServices()
    const timer = setInterval(loadServices, 60000)
    return () => clearInterval(timer)
  }, [activeSection, loadServices])

  useEffect(() => {
    setFlowHealth(computeFlowHealth())
  }, [computeFlowHealth])

  // ── Support tickets ──

  const loadSupportTickets = useCallback(async () => {
    setSupportLoading(true)
    try {
      const result = await getAdminSupportTickets({
        status: supportStatus,
        priority: supportPriority,
        q: supportSearch.trim(),
      })
      if (result.success) {
        const data = result.data || {}
        setSupportTickets(data.tickets || [])
        setSupportSummary({
          counts: data.counts || {},
          urgent_open: data.urgent_open || 0,
          pending_appeals: data.pending_appeals || 0,
        })
      } else {
        setError(result.error || 'Failed to load support tickets')
      }
    } catch (err) {
      setError(err.message || 'Failed to load support tickets')
    } finally {
      setSupportLoading(false)
    }
  }, [supportStatus, supportPriority, supportSearch])

  const openSupportTicket = useCallback(async (ticketId) => {
    setSupportTicketLoading(true)
    try {
      const result = await getAdminSupportTicket(ticketId)
      if (result.success) {
        setSupportTicket(result.data)
        setSupportResolutionNote(result.data?.resolution_note || '')
      } else {
        setError(result.error || 'Failed to load support ticket')
      }
    } catch (err) {
      setError(err.message || 'Failed to load support ticket')
    } finally {
      setSupportTicketLoading(false)
    }
  }, [])

  const handleSupportReply = async () => {
    if (!supportTicket || !supportReply.trim()) return
    clearMessages()
    setSupportSaving(true)
    try {
      const result = await postAdminSupportReply(supportTicket.id, { message: supportReply.trim() })
      if (!result.success) {
        setError(result.error || 'Failed to send reply')
        return
      }
      setSupportReply('')
      setSuccess('Support reply sent')
      await openSupportTicket(supportTicket.id)
      loadSupportTickets()
    } catch (err) {
      setError(err.message || 'Failed to send reply')
    } finally {
      setSupportSaving(false)
    }
  }

  const handleSupportUpdate = async (payload) => {
    if (!supportTicket) return
    clearMessages()
    setSupportSaving(true)
    try {
      const result = await updateAdminSupportTicket(supportTicket.id, payload)
      if (!result.success) {
        setError(result.error || 'Failed to update ticket')
        return
      }
      setSupportTicket(result.data)
      setSupportResolutionNote(result.data?.resolution_note || '')
      setSuccess('Ticket updated')
      loadSupportTickets()
    } catch (err) {
      setError(err.message || 'Failed to update ticket')
    } finally {
      setSupportSaving(false)
    }
  }

  useEffect(() => {
    if (activeSection === 'support') loadSupportTickets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSection, supportStatus, supportPriority])

  useEffect(() => {
    if (activeSection !== 'support') {
      setSupportTicket(null)
      setSupportReply('')
    }
  }, [activeSection])

  // ── Helpers ──

  const statusColor = (status) => {
    switch (status) {
      case 'active': return 'bg-emerald-100 text-emerald-800 border-emerald-200'
      case 'closed': return 'bg-rose-100 text-rose-800 border-rose-200'
      case 'flagged': return 'bg-amber-100 text-amber-800 border-amber-200'
      default: return 'bg-slate-100 text-slate-800 border-slate-200'
    }
  }

  const severityColor = (type) => {
    const t = (type || '').toLowerCase()
    if (t.includes('failed') || t.includes('brute') || t.includes('suspicious')) return 'text-rose-600'
    if (t.includes('token') || t.includes('session')) return 'text-amber-600'
    return 'text-emerald-600'
  }

  const formatDate = (iso) => {
    if (!iso) return '-'
    try {
      return new Date(iso).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })
    } catch {
      return iso
    }
  }

  const truncate = (str, len = 40) => {
    if (!str) return ''
    return str.length > len ? str.slice(0, len) + '…' : str
  }

  // ── Render: Login ──

  if (!isAuthenticated) {
    return (
      <div
        className="min-h-[100dvh] bg-[#0f1114] flex items-center justify-center p-4"
        style={{
          paddingTop: 'calc(1rem + env(safe-area-inset-top))',
          paddingBottom: 'calc(1rem + env(safe-area-inset-bottom))',
          paddingLeft: 'calc(1rem + env(safe-area-inset-left))',
          paddingRight: 'calc(1rem + env(safe-area-inset-right))',
        }}
      >
        <div className="w-full max-w-md bg-white/5 border border-white/10 rounded-3xl p-6 sm:p-8 backdrop-blur-md shadow-2xl">
          <div className="flex items-start gap-2 mb-6">
            <Shield className="w-7 h-7 shrink-0 text-amber-500" />
            <h1 className="min-w-0 text-xl sm:text-2xl leading-tight font-black text-white tracking-tight break-words">JDLX CHAT ADMIN PANEL</h1>
          </div>
          <p className="text-slate-400 text-sm mb-8">Sign in to manage chats and security</p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1 uppercase tracking-wider">Admin Username / Email</label>
              <input
                type="text"
                autoComplete="username"
                required
                value={loginUsername}
                onChange={(e) => setLoginUsername(e.target.value)}
                className="w-full bg-[#0a0c0f] border border-slate-600 rounded-xl px-4 py-3 text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 transition-all"
                placeholder="admin@jdlxchat.in"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-300 mb-1 uppercase tracking-wider">Password</label>
              <input
                type="password"
                autoComplete="current-password"
                required
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                className="w-full bg-[#0a0c0f] border border-slate-600 rounded-xl px-4 py-3 text-slate-100 focus:border-amber-500 focus:outline-none focus:ring-1 focus:ring-amber-500 transition-all"
                placeholder="••••••••"
              />
            </div>
            <button
              type="submit"
              disabled={loginLoading}
              className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-black text-sm py-3 rounded-xl transition-all active:scale-[0.98]"
            >
              {loginLoading ? 'Signing in…' : 'Sign in'}
            </button>
          </form>

          {error && (
            <div className="mt-4 p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs">
              {error}
            </div>
          )}
          {success && (
            <div className="mt-4 p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs">
              {success}
            </div>
          )}
        </div>
      </div>
    )
  }

  // ── Render: Admin Panel ──

  return (
    <div
      className="h-[100dvh] flex flex-col overflow-hidden bg-[#0a0c0f] text-slate-100"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {/* Top bar */}
      <header className="shrink-0 border-b border-white/10 bg-[#0f1114]/80 backdrop-blur z-40">
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 px-3 sm:px-4 md:px-6 py-2.5 md:py-3.5">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            {isVibeMode ? (
              <AudioWaveform className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 text-amber-400" />
            ) : (
              <Shield className="w-5 h-5 sm:w-6 sm:h-6 shrink-0 text-amber-500" />
            )}
            <span className="min-w-0 text-sm sm:text-base md:text-lg font-black text-white tracking-tight truncate">
              {isVibeMode ? 'JDLX VIBE ADMIN' : 'JDLX CHAT ADMIN PANEL'}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3 ml-auto">
            {canUseVibe && (
              <div
                role="group"
                aria-label="Admin workspace"
                className="inline-flex shrink-0 items-center gap-1 rounded-xl border border-white/10 bg-[#0a0c0f]/90 p-1"
              >
                <button
                  type="button"
                  aria-pressed={!isVibeMode}
                  aria-label="Switch to JDLX Chat Admin"
                  onClick={openChatWorkspace}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    !isVibeMode
                      ? 'bg-amber-400 text-black shadow-[0_0_14px_rgba(250,204,21,0.28)]'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Chat</span>
                  <span className="hidden sm:inline">JDLX Chat</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isVibeMode}
                  aria-label="Switch to JDLX Vibe Admin"
                  onClick={openVibeWorkspace}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold whitespace-nowrap transition-all cursor-pointer ${
                    isVibeMode
                      ? 'bg-amber-400 text-black shadow-[0_0_14px_rgba(250,204,21,0.28)]'
                      : 'text-slate-400 hover:text-white hover:bg-white/5'
                  }`}
                >
                  <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
                  <span className="sm:hidden">Vibe</span>
                  <span className="hidden sm:inline">JDLX Vibe</span>
                </button>
              </div>
            )}
            <button
              onClick={handleLogout}
              className="flex shrink-0 items-center gap-1.5 sm:gap-2 whitespace-nowrap rounded-lg px-1.5 py-1.5 text-xs font-bold text-slate-400 hover:text-white transition-colors cursor-pointer"
              aria-label="Sign out"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile section tabs (Chat workspace only; sidebar is hidden below md) */}
      {!isVibeMode && (
        <nav className="md:hidden shrink-0 border-b border-white/10 bg-[#0f1114]/80 backdrop-blur">
          <div className="flex gap-2 overflow-x-auto px-3 py-2.5 overscroll-x-contain">
            {visibleSections.map((section) => {
              const active = activeSection === section.id
              return (
                <button
                  key={section.id}
                  onClick={() => setActiveSection(section.id)}
                  className={`flex shrink-0 items-center gap-2 px-3.5 py-3 rounded-full text-[13px] font-bold transition-colors ${
                    active
                      ? 'bg-amber-500/15 border border-amber-500/40 text-amber-400'
                      : 'border border-white/10 text-slate-400'
                  }`}
                >
                  <section.icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                  <span>{section.label}</span>
                </button>
              )
            })}
          </div>
        </nav>
      )}

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Sidebar (Chat workspace only) */}
        {!isVibeMode && (
          <nav className="w-64 shrink-0 overflow-y-auto border-r border-white/10 bg-[#0f1114]/50 hidden md:flex flex-col">
            <div className="p-6">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-6">Control Panel</p>
              {visibleSections.map((section) => {
                const active = activeSection === section.id
                return (
                  <button
                    key={section.id}
                    onClick={() => setActiveSection(section.id)}
                    className={`flex items-center gap-3 px-4 py-3 text-sm font-bold rounded-xl transition-all ${
                      active
                        ? 'bg-amber-500/10 border border-amber-500/30 text-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.15)]'
                        : 'text-slate-400 hover:text-white hover:bg-white/5 hover:border-white/10 border-transparent'
                    }`}
                  >
                    <section.icon className={`w-5 h-5 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                    <span>{section.label}</span>
                  </button>
                )
              })}
            </div>
            <div className="mt-auto p-6 border-t border-white/10">
              <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-3">Account</p>
              <button
                onClick={handleLogout}
                className="flex items-center gap-3 w-full px-4 py-3 text-xs font-bold text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 rounded-xl transition-colors"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
          </nav>
        )}

        {/* Main content */}
        <main className="flex-1 min-w-0 min-h-0 overflow-y-auto p-3 sm:p-4 md:p-8 pb-[calc(1rem+env(safe-area-inset-bottom))] sm:pb-[calc(1.5rem+env(safe-area-inset-bottom))] md:pb-[calc(2rem+env(safe-area-inset-bottom))]">
          {/* Alerts (Chat workspace only; JDLX Vibe renders its own isolated notice banner) */}
          {!isVibeMode && error && (
            <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {!isVibeMode && success && (
            <div className="mb-6 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-sm flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{success}</span>
            </div>
          )}
          {!isVibeMode && isSuperAdmin && settingsRateLimitsDisabled && (
            <div className="mb-6 p-4 rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-200 text-sm flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-white">General chat rate limits are temporarily paused</p>
                  <p className="text-xs text-rose-200/80 mt-0.5">
                    Auto-resumes {settingsRateLimitsDisabledUntil ? `at ${formatRateLimitUntil(settingsRateLimitsDisabledUntil)}` : 'shortly'}. Account login lockouts and brute-force guards remain active.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleResumeRateLimits}
                disabled={rateLimitActionSaving}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black transition cursor-pointer disabled:opacity-50"
              >
                {rateLimitActionSaving ? 'Restoring…' : 'Re-Enable Now'}
              </button>
            </div>
          )}

          {/* ── Dashboard ── */}
          {activeSection === 'dashboard' && (
            <>
              <div className="mb-8">
                <h2 className="text-2xl font-black text-white mb-2">Dashboard</h2>
                <p className="text-slate-400 text-sm">Overview of Official Chat system health</p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                {[
                  { label: 'Total Rooms', value: stats?.total_rooms ?? '--', icon: Users, color: 'text-amber-400' },
                  { label: 'Total Messages', value: stats?.total_messages ?? '--', icon: MessageCircle, color: 'text-emerald-400' },
                  { label: 'Unread Messages', value: stats?.unread_messages ?? '--', icon: Clock, color: 'text-rose-400' },
                  { label: 'Chat Users', value: stats?.total_chat_users ?? '--', icon: Activity, color: 'text-emerald-400' },
                ].map((card) => (
                  <div key={card.label} className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{card.label}</p>
                        <p className="text-3xl font-black text-white mt-1">{card.value}</p>
                      </div>
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/5 border border-white/10">
                        <card.icon className={`w-5 h-5 ${card.color}`} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                <h3 className="text-lg font-bold text-white mb-6">Quick Actions</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <button
                    onClick={() => setActiveSection('rooms')}
                    className="p-4 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-colors text-left"
                  >
                    <MessageCircle className="w-5 h-5 text-slate-400 mb-2" />
                    <span className="text-sm font-bold text-white block">Manage Chats</span>
                    <span className="text-xs text-slate-500 block">View rooms, reply, status</span>
                  </button>
                  <button
                    onClick={() => { setActiveSection('security'); setSecurityTab('events') }}
                    className="p-4 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-colors text-left"
                  >
                    <Shield className="w-5 h-5 text-slate-400 mb-2" />
                    <span className="text-sm font-bold text-white block">Security</span>
                    <span className="text-xs text-slate-500 block">Events, blocked, rate limits</span>
                  </button>
                  {canUseSection('broadcast', adminRole) && (
                    <button
                      onClick={() => setActiveSection('broadcast')}
                      className="p-4 bg-white/5 border border-white/10 rounded-xl hover:bg-white/10 transition-colors text-left"
                    >
                      <Activity className="w-5 h-5 text-slate-400 mb-2" />
                      <span className="text-sm font-bold text-white block">Broadcast</span>
                      <span className="text-xs text-slate-500 block">Send notices to all users</span>
                    </button>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Rooms ── */}
          {activeSection === 'rooms' && (
            <>
              <div className="flex items-center justify-between mb-6">
                <div>
                  <h2 className="text-2xl font-black text-white">Chat Rooms</h2>
                  <p className="text-slate-400 text-sm">Monitor and manage all customer conversations</p>
                </div>
                <button
                  onClick={loadRooms}
                  className="flex items-center gap-2 px-3 py-2 text-xs font-bold text-slate-400 hover:text-white border border-white/10 rounded-xl transition-colors"
                >
                  <RefreshCw className="w-4 h-4" /> Refresh
                </button>
              </div>

              <div className="flex gap-4 mb-6">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-500 absolute left-3 top-3" />
                  <input
                    type="text"
                    placeholder="Search users, rooms…"
                    value={roomSearch}
                    onChange={(e) => setRoomSearch(e.target.value)}
                    className="w-full pl-10 pr-4 py-2.5 bg-[#0f1114] border border-white/10 rounded-xl text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <select
                  value={roomFilter}
                  onChange={(e) => setRoomFilter(e.target.value)}
                  className="px-4 py-2.5 bg-[#0f1114] border border-white/10 rounded-xl text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="all">All Status</option>
                  <option value="active">Active</option>
                  <option value="closed">Closed</option>
                  <option value="flagged">Flagged</option>
                </select>
                <button
                  onClick={loadRooms}
                  disabled={roomsLoading}
                  className="px-4 py-2.5 bg-amber-500 text-black font-bold rounded-xl hover:bg-amber-600 disabled:opacity-60"
                >
                  {roomsLoading ? 'Loading…' : 'Apply'}
                </button>
              </div>

              {roomsLoading ? (
                <div className="h-64 flex items-center justify-center text-slate-500">Loading rooms…</div>
              ) : (
                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="overflow-x-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase">Room</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase">User</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase">Status</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase">Unread</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase text-right">Last Activity</th>
                        <th className="px-6 py-4 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {rooms.filter((r) => {
                        const q = roomSearch.toLowerCase()
                        return (
                          (r.user_name && r.user_name.toLowerCase().includes(q)) ||
                          (r.user_handle && r.user_handle.toLowerCase().includes(q)) ||
                          (r.room_username && r.room_username.toLowerCase().includes(q)) ||
                          (r.title && r.title.toLowerCase().includes(q)) ||
                          ((r.user_phone || r.phone) && String(r.user_phone || r.phone).includes(q))
                        )
                      }).map((room) => (
                        <tr key={room.id} className="hover:bg-white/5 transition-colors">
                          <td className="px-6 py-4">
                            <div className="flex items-center gap-3">
                              <div className="w-10 h-10 rounded-full flex items-center justify-center bg-white/5 text-slate-400 font-bold text-xs">
                                {(room.user_name || room.user_handle || 'U')[0]?.toUpperCase()}
                              </div>
                              <div>
                                <p className="text-sm font-bold text-white truncate">{room.user_name || room.user_handle || 'Unknown'}</p>
                                <p className="text-xs text-slate-500 truncate">@{room.user_handle || room.room_username || '-'}</p>
                              </div>
                            </div>
                          </td>
                          <td className="px-6 py-4">
                            <span className="text-sm text-slate-300 truncate max-w-xs">{room.title || 'Direct Chat'}</span>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`px-2.5 py-1 rounded-full text-xs font-bold ${statusColor(room.status || 'active')}`}>
                              {room.status || 'active'}
                            </span>
                          </td>
                          <td className="px-6 py-4">
                            <span className={`font-mono text-xs ${(room.unread_count || 0) > 0 ? 'text-rose-400 font-bold' : 'text-slate-500'}`}>
                              {room.unread_count || 0}
                            </span>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <span className="text-xs text-slate-500">{formatDate(room.last_message_at)}</span>
                          </td>
                          <td className="px-6 py-4 text-right">
                            <button
                              onClick={() => openRoom(room)}
                              className="text-xs font-bold text-amber-400 hover:text-amber-300"
                            >
                              Open
                            </button>
                          </td>
                        </tr>
                      ))}
                      {rooms.length === 0 && (
                        <tr>
                          <td colSpan="6" className="px-6 py-12 text-center text-slate-500">
                            No rooms found
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── Room Detail ── */}
          {/* Scoped to the Chats section: it used to render underneath the
              dashboard/security/broadcast/settings views whenever a room had
              been opened once. */}
          {activeSection === 'rooms' && selectedRoom && (
            <div className="max-w-4xl mx-auto mt-8">
              <div className="flex items-center justify-between mb-6">
                <button onClick={closeRoom} className="flex items-center gap-2 text-sm font-bold text-slate-400 hover:text-white mb-4">
                  <X className="w-4 h-4" /> Back to rooms
                </button>
                <div>
                  <h2 className="text-xl font-bold text-white">{selectedRoom.user_name || selectedRoom.user_handle || 'Room'}</h2>
                  <p className="text-xs text-slate-500">Room #{selectedRoom.id} · {selectedRoom.title || 'Direct'}</p>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => updateRoomStatus(selectedRoom.id, 'active')}
                    className="px-3 py-2 text-xs font-bold text-emerald-400 border border-emerald-500/30 rounded-lg hover:bg-emerald-500/10"
                  >
                    Mark Active
                  </button>
                  <button
                    onClick={() => updateRoomStatus(selectedRoom.id, 'closed')}
                    className="px-3 py-2 text-xs font-bold text-rose-400 border border-rose-500/30 rounded-lg hover:bg-rose-500/10"
                  >
                    Close Room
                  </button>
                  <button
                    onClick={() => updateRoomStatus(selectedRoom.id, 'flagged')}
                    className="px-3 py-2 text-xs font-bold text-amber-400 border border-amber-500/30 rounded-lg hover:bg-amber-500/10"
                  >
                    Flag
                  </button>
                  {canWriteSettings && (
                    <button
                      onClick={() => handleDeleteSelectedRoom()}
                      className="px-3 py-2 text-xs font-bold text-rose-400 border border-rose-500/40 rounded-lg hover:bg-rose-500/10 inline-flex items-center gap-1.5"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Delete Room
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden flex flex-col h-[600px]">
                <div className="p-6 border-b border-white/10 overflow-y-auto flex-1">
                  {roomMessagesLoading ? (
                    <div className="flex items-center justify-center h-40 text-slate-500">Loading messages…</div>
                  ) : (
                    <div className="space-y-4">
                      {roomMessages.map((msg) => (
                        <div
                          key={msg.id}
                          className={`flex ${msg.sender_type === 'specialist' ? 'justify-end' : 'justify-start'} `}
                        >
                          <div className={`max-w-[80%] rounded-2xl p-3 text-sm ${
                            msg.sender_type === 'specialist'
                              ? 'bg-amber-500 text-black text-right'
                              : 'bg-white/5 text-slate-200'
                          } border border-white/10`}>
                            <p className="whitespace-pre-wrap">
                              {msg.display_message ?? (
                                typeof msg.message === 'string' && (msg.message.startsWith('enc:v1:') || msg.message.startsWith('enc:v2:'))
                                  ? '[End-to-End Encrypted Message]'
                                  : msg.message
                              )}
                            </p>
                            <div className="flex items-center justify-between gap-2 mt-1">
                              <p className="text-[10px] opacity-50">
                                {msg.sender_name || 'Specialist'} · {formatDate(msg.created_at)}
                              </p>
                              {canWriteSettings && (
                                <button
                                  onClick={() => handleDeleteRoomMessage(msg.id, false)}
                                  title="Remove message"
                                  className="opacity-60 hover:opacity-100 shrink-0 cursor-pointer"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                <div className="p-4 border-t border-white/10 bg-[#0f1114]">
                  <form onSubmit={sendReply} className="flex gap-3">
                    <input
                      type="text"
                      value={replyMessage}
                      onChange={(e) => setReplyMessage(e.target.value)}
                      placeholder="Type your reply…"
                      disabled={replyLoading}
                      className="flex-1 bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                    />
                    <input
                      type="text"
                      value={specialistName}
                      onChange={(e) => setSpecialistName(e.target.value)}
                      placeholder="Your name"
                      className="w-32 bg-[#0a0c0f] border border-white/10 rounded-xl px-3 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={replyLoading || !replyMessage.trim()}
                      className="bg-amber-500 text-black font-bold px-6 py-3 rounded-xl hover:bg-amber-600 disabled:opacity-60 transition-colors"
                    >
                      {replyLoading ? 'Sending…' : 'Send'}
                    </button>
                  </form>
                </div>
              </div>

              {roomDetailData?.room?.room_type === 'group' && (
                <div className="mt-6 bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10">
                    <h3 className="text-sm font-bold text-white">Group Members ({roomDetailData.members?.length || 0})</h3>
                  </div>
                  <div className="divide-y divide-white/10">
                    {(roomDetailData.members || []).map((m) => (
                      <div key={m.user_id} className="px-5 py-3 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-200 truncate">{m.name || `#${m.user_id}`} <span className="text-slate-500 font-semibold">@{m.username || m.user_id}</span></p>
                          <p className="text-xs text-slate-500 font-mono">{m.phone || ''}</p>
                        </div>
                        <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold border shrink-0 ${m.role === 'admin' ? 'bg-amber-500/10 border-amber-500/30 text-amber-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                          {m.role}
                        </span>
                        {canWriteSettings && (
                          <div className="flex gap-1.5 shrink-0">
                            {m.role === 'admin' ? (
                              <button onClick={() => handlePatchRoomMember(m.user_id, 'member')} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-white/15 text-slate-300 hover:bg-white/5">Demote</button>
                            ) : (
                              <button onClick={() => handlePatchRoomMember(m.user_id, 'admin')} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10">Make Admin</button>
                            )}
                            <button onClick={() => handleRemoveRoomMember(m.user_id)} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10">Remove</button>
                          </div>
                        )}
                      </div>
                    ))}
                    {(roomDetailData.members || []).length === 0 && (
                      <p className="px-5 py-8 text-center text-xs text-slate-500">No members loaded</p>
                    )}
                  </div>
                  {canWriteSettings && (
                    <form onSubmit={handleAddRoomMember} className="p-4 border-t border-white/10 flex flex-wrap gap-2">
                      <input
                        type="text"
                        value={memberIdentifier}
                        onChange={(e) => setMemberIdentifier(e.target.value)}
                        placeholder="@username or user ID"
                        className="flex-1 min-w-[180px] bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      />
                      <select value={memberRoleInput} onChange={(e) => setMemberRoleInput(e.target.value)} className="bg-[#0a0c0f] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none">
                        <option value="member">Member</option>
                        <option value="admin">Admin</option>
                      </select>
                      <button type="submit" disabled={!memberIdentifier.trim()} className="px-4 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black disabled:opacity-40">Add Member</button>
                    </form>
                  )}
                </div>
              )}
            </div>
          )}

          {/* ── Security ── */}
          {activeSection === 'security' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Security Center</h2>
                <p className="text-slate-400 text-sm">Monitor threats, blocked users, and rate limits</p>
              </div>

              {/* Security tabs */}
              <div className="flex gap-2 mb-6">
                {[
                  { id: 'events', label: 'Security Events', icon: AlertTriangle },
                  { id: 'blocked', label: 'Blocked Users', icon: Ban },
                  { id: 'rate-limits', label: 'Rate Limits', icon: Clock },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSecurityTab(tab.id)}
                    className={`flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl transition-all ${
                      securityTab === tab.id
                        ? 'bg-amber-500/10 border border-amber-500/30 text-amber-400'
                        : 'text-slate-400 hover:text-white hover:bg-white/5 border-transparent border'
                    }`}
                  >
                    <tab.icon className="w-4 h-4 shrink-0" />
                    {tab.label}
                  </button>
                ))}
              </div>

              {/* Security stats cards */}
              <div className="grid grid-cols-1 md:grid-cols-4 gap-6 mb-8">
                {[
                  { label: 'Security Events', value: securityStats?.total_events ?? '--', icon: AlertTriangle, color: 'text-rose-400' },
                  { label: 'Unresolved Alerts', value: securityStats?.unresolved_alerts ?? '--', icon: Lock, color: 'text-amber-400' },
                  { label: 'Blocked Users', value: securityStats?.blocked_users ?? '--', icon: Ban, color: 'text-rose-400' },
                  { label: 'Failed Logins (24h)', value: securityStats?.failed_logins_today ?? '--', icon: Clock, color: 'text-amber-400' },
                  { label: 'Active Sessions', value: securityStats?.active_sessions ?? '--', icon: Smartphone, color: 'text-emerald-400' },
                  { label: 'New Device Alerts (30d)', value: securityStats?.new_device_logins_30d ?? '--', icon: Shield, color: 'text-amber-400' },
                  { label: 'E2EE Identities', value: securityStats?.e2ee_enabled_users ?? '--', icon: KeyRound, color: 'text-indigo-400' },
                  { label: 'Encrypted Backups', value: securityStats?.e2ee_backed_up_identities ?? '--', icon: Database, color: 'text-indigo-400' },
                ].map((card) => (
                  <div key={card.label} className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{card.label}</p>
                        <p className="text-3xl font-black text-white mt-1">{card.value}</p>
                      </div>
                      <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/5 border border-white/10">
                        <card.icon className={`w-5 h-5 ${card.color}`} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              {securityTab === 'events' && (
                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-white">Security Events</span>
                    <button
                      onClick={loadSecurityEvents}
                      className="text-xs font-bold text-amber-400 hover:text-amber-300"
                    >
                      <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Event</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">User</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">IP</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Time</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {securityEvents.map((evt) => (
                          <tr key={evt.id}>
                            <td className="px-6 py-3">
                              <span className={`text-xs font-bold ${severityColor(evt.event_type)}`}>
                                {evt.event_type}
                              </span>
                              <p className="text-xs text-slate-500 mt-1 truncate max-w-xs">{truncate(evt.details, 60)}</p>
                            </td>
                            <td className="px-6 py-3">
                              <span className="text-sm text-slate-300">#{evt.user_id}</span>
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-500 font-mono">{evt.ip_address || '-'}</td>
                            <td className="px-6 py-3 text-right">
                              <span className="text-xs text-slate-500 font-mono">{formatDate(evt.created_at)}</span>
                            </td>
                            <td className="px-6 py-3 text-right">
                              {evt.resolved ? (
                                <span className="text-xs font-bold text-emerald-400/70">✓ Resolved</span>
                              ) : canWriteSettings ? (
                                <button
                                  onClick={() => handleResolveEvent(evt.id)}
                                  className="text-xs font-bold text-emerald-400 hover:text-emerald-300"
                                >
                                  Resolve
                                </button>
                              ) : (
                                <span className="text-xs text-slate-600">Open</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {securityEvents.length === 0 && (
                          <tr>
                            <td colSpan="5" className="px-6 py-12 text-center text-slate-500">
                              No security events
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {securityTab === 'blocked' && (
                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-white">Blocked Users</span>
                    <button
                      onClick={loadBlockedUsers}
                      className="text-xs font-bold text-amber-400 hover:text-amber-300"
                    >
                      <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">User</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Blocked By</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Time</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {blockedUsers.map((u) => (
                          <tr key={`${u.blocker_id}-${u.user_id}`}>
                            <td className="px-6 py-3">
                              <div className="flex items-center gap-3">
                                <div className="w-8 h-8 rounded-full bg-white/10 flex items-center justify-center text-xs font-bold text-slate-400">
                                  {(u.name || u.username || 'U')[0]?.toUpperCase()}
                                </div>
                                <div>
                                  <span className="text-sm font-bold text-white truncate block">{u.name || u.username || 'Unknown'}</span>
                                  <span className="text-xs text-slate-500 block">@{u.username || '-'}</span>
                                </div>
                              </div>
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-500">#{u.blocker_id}</td>
                            <td className="px-6 py-3 text-right">
                              <span className="text-xs text-slate-500 font-mono">{formatDate(u.created_at)}</span>
                            </td>
                            <td className="px-6 py-3 text-right">
                              {canWriteSettings && (
                                <button
                                  onClick={() => handleUnblock(u.user_id)}
                                  className="text-xs font-bold text-emerald-400 hover:text-emerald-300"
                                >
                                  Unblock
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {blockedUsers.length === 0 && (
                          <tr>
                            <td colSpan="4" className="px-6 py-12 text-center text-slate-500">
                              No blocked users
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {securityTab === 'rate-limits' && (
                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <span className="text-sm font-bold text-white">Rate Limits</span>
                    <div className="flex items-center gap-3">
                      {isSuperAdmin && (
                        <button
                          onClick={() => handleClearRateLimit(null)}
                          className="px-3 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10"
                        >
                          Clear All
                        </button>
                      )}
                      <button
                        onClick={loadRateLimits}
                        className="text-xs font-bold text-amber-400 hover:text-amber-300"
                      >
                        <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                      </button>
                    </div>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Key</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Count</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Window Start</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {rateLimits.map((rl) => (
                          <tr key={`${rl.key}-${rl.window_start}`}>
                            <td className="px-6 py-3 text-sm text-slate-300 font-mono truncate max-w-xs">{rl.key}</td>
                            <td className="px-6 py-3 text-sm text-slate-300 text-right">{rl.count}</td>
                            <td className="px-6 py-3 text-right">
                              <span className="text-xs text-slate-500 font-mono">{formatDate(rl.window_start)}</span>
                            </td>
                            <td className="px-6 py-3 text-right">
                              {isSuperAdmin && (
                                <button onClick={() => handleClearRateLimit(rl.key)} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10">Reset</button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {rateLimits.length === 0 && (
                          <tr>
                            <td colSpan="4" className="px-6 py-12 text-center text-slate-500">
                              No rate limit entries
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Data Retention & Cleanup */}
              <div className="mt-8 bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Database className="w-4 h-4 text-emerald-400" />
                      Data Retention &amp; Cleanup
                    </h3>
                    <p className="text-xs text-slate-500 mt-1 max-w-xl">
                      Deletes only expired or resolved data: old read notifications, resolved alerts,
                      expired sessions and closed support tickets. Runs automatically once a day.
                    </p>
                  </div>
                  <button
                    onClick={handleRunRetention}
                    disabled={retentionRunning}
                    className="flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 hover:bg-emerald-500/20 transition-all disabled:opacity-50"
                  >
                    <RefreshCw className={`w-4 h-4 ${retentionRunning ? 'animate-spin' : ''}`} />
                    {retentionRunning ? 'Running cleanup…' : 'Run cleanup now'}
                  </button>
                </div>
                <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                  {[
                    ['Expired refresh tokens', securityRetention?.eligible?.expired_refresh_tokens],
                    ['Revoked refresh tokens', securityRetention?.eligible?.revoked_refresh_tokens],
                    ['Session revocations', securityRetention?.eligible?.session_revocations],
                    ['Resolved security events', securityRetention?.eligible?.resolved_security_events],
                    ['Read notifications', securityRetention?.eligible?.read_notifications],
                    ['Closed support tickets', securityRetention?.eligible?.closed_support_tickets],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-xl bg-white/5 border border-white/10 px-4 py-3">
                      <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">{label}</p>
                      <p className="text-xl font-black text-white mt-0.5">{value ?? '--'}</p>
                    </div>
                  ))}
                </div>
                <p className="text-[11px] text-slate-500 mt-3 leading-relaxed">
                  Policy: resolved security events {securityRetention?.policy?.security_events_days ?? 180}d ·
                  read notifications {securityRetention?.policy?.notifications_days ?? 90}d ·
                  closed support tickets {securityRetention?.policy?.support_tickets_days ?? 365}d ·
                  revoked sessions {securityRetention?.policy?.revoked_refresh_tokens_days ?? 30}d.
                  {' '}Last run: {securityRetention?.last_run?.ran_at
                    ? new Date(securityRetention.last_run.ran_at).toLocaleString()
                    : 'Never'}
                </p>
              </div>
            </>
          )}
          {activeSection === 'broadcast' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Broadcast Notice</h2>
                <p className="text-slate-400 text-sm">Send an update to every user’s JDLX Chat Team conversation</p>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                <form onSubmit={sendBroadcast} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Title</label>
                    <input
                      type="text"
                      value={broadcastTitle}
                      onChange={(e) => setBroadcastTitle(e.target.value)}
                      disabled={broadcastLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      placeholder="System Maintenance"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Message</label>
                    <textarea
                      value={broadcastMessage}
                      onChange={(e) => setBroadcastMessage(e.target.value)}
                      rows={4}
                      disabled={broadcastLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      placeholder="Your broadcast message here…"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Target Scope</label>
                    <select
                      value={broadcastMode}
                      onChange={(e) => setBroadcastMode(e.target.value)}
                      disabled={broadcastLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                    >
                      <option value="all">All active chat users</option>
                      <option value="selected">Selected users (IDs below)</option>
                      <option value="rooms">Support rooms (message in every open support chat)</option>
                      <option value="user">Single user</option>
                    </select>
                  </div>
                  {broadcastMode === 'selected' && (
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">User IDs (comma separated)</label>
                      <input
                        type="text"
                        value={broadcastUserIdsText}
                        onChange={(e) => setBroadcastUserIdsText(e.target.value)}
                        disabled={broadcastLoading}
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                        placeholder="12, 45, 78"
                      />
                    </div>
                  )}
                  {broadcastMode === 'user' && (
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Target User ID</label>
                      <input
                        type="text"
                        inputMode="numeric"
                        value={broadcastSingleUserId}
                        onChange={(e) => setBroadcastSingleUserId(e.target.value)}
                        disabled={broadcastLoading}
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                        placeholder="e.g. 42"
                      />
                    </div>
                  )}
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Dispatch OS Push (FCM / Web)</label>
                    <select
                      value={broadcastSendPush ? 'yes' : 'no'}
                      onChange={(e) => setBroadcastSendPush(e.target.value === 'yes')}
                      disabled={broadcastLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                    >
                      <option value="yes">Yes — send push notifications</option>
                      <option value="no">No — in-app only</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={broadcastLoading || !broadcastTitle.trim() || !broadcastMessage.trim()}
                    className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-bold text-sm py-3 rounded-xl transition-all active:scale-[0.98]"
                  >
                    {broadcastLoading ? 'Sending…' : 'Send Broadcast'}
                  </button>
                </form>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden mb-8">
                <div className="p-4 border-b border-white/10 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">Push Devices</h3>
                  <button onClick={() => loadBroadcastExtras()} className="text-xs font-bold text-slate-400 hover:text-white flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh
                  </button>
                </div>
                {broadcastExtrasLoading ? (
                  <div className="h-32 flex items-center justify-center text-slate-500">Loading…</div>
                ) : (
                  <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Kind</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">User</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Device / Endpoint</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {pushDevices.fcm.map((d) => (
                          <tr key={`fcm-${d.id}`}>
                            <td className="px-6 py-3 text-sm text-slate-300">FCM</td>
                            <td className="px-6 py-3 text-sm text-slate-300">@{d.username || `#${d.chat_user_id}`}</td>
                            <td className="px-6 py-3 text-xs text-slate-500 font-mono">{d.device_model || d.device_type || ''} · {d.token_preview}…</td>
                            <td className="px-6 py-3 text-right">
                              {canWriteSettings && (
                                <button onClick={() => handleDeletePushDevice('fcm', d.id)} className="text-rose-400 hover:text-rose-300 text-xs font-bold inline-flex items-center gap-1">
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {pushDevices.web.map((d) => (
                          <tr key={`web-${d.id}`}>
                            <td className="px-6 py-3 text-sm text-slate-300">Web</td>
                            <td className="px-6 py-3 text-sm text-slate-300">@{d.username || `#${d.chat_user_id}`}</td>
                            <td className="px-6 py-3 text-xs text-slate-500 font-mono">{d.device_model || ''} · {d.endpoint_preview}…</td>
                            <td className="px-6 py-3 text-right">
                              {canWriteSettings && (
                                <button onClick={() => handleDeletePushDevice('web', d.id)} className="text-rose-400 hover:text-rose-300 text-xs font-bold inline-flex items-center gap-1">
                                  <Trash2 className="w-3.5 h-3.5" /> Delete
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {pushDevices.fcm.length === 0 && pushDevices.web.length === 0 && (
                          <tr><td colSpan="4" className="px-6 py-12 text-center text-slate-500">No push devices registered</td></tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden mb-8">
                <div className="p-4 border-b border-white/10">
                  <h3 className="text-sm font-bold text-white">Recent Notifications</h3>
                </div>
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">User</th>
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Title & Message</th>
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {adminNotifications.map((n) => (
                        <tr key={n.id}>
                          <td className="px-6 py-3 text-sm text-slate-300">@{n.username || `#${n.user_id}`}</td>
                          <td className="px-6 py-3 text-sm text-slate-300">
                            <span className="font-bold text-slate-200">{n.title}</span>
                            <span className="block text-xs text-slate-500 truncate max-w-md">{n.message}</span>
                          </td>
                          <td className="px-6 py-3 text-right">
                            {canWriteSettings && (
                              <button onClick={() => handleDeleteNotification(n.id)} className="text-rose-400 hover:text-rose-300 text-xs font-bold inline-flex items-center gap-1">
                                <Trash2 className="w-3.5 h-3.5" /> Delete
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                      {adminNotifications.length === 0 && (
                        <tr><td colSpan="3" className="px-6 py-12 text-center text-slate-500">No notifications</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-white/10">
                  <h3 className="text-sm font-bold text-white">Broadcast History</h3>
                </div>
                <div className="overflow-x-auto">
                  {broadcastHistoryLoading ? (
                    <div className="h-40 flex items-center justify-center text-slate-500">Loading…</div>
                  ) : (
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Title</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Sent At</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {broadcastHistory.map((b, idx) => (
                          <tr key={b.id || `${b.title || 'untitled'}-${b.created_at || b.sent_at || ''}-${idx}`}>
                            <td className="px-6 py-3 text-sm text-slate-300">{b.title || 'Untitled'}</td>
                            <td className="px-6 py-3 text-right">
                              <span className="text-xs text-slate-500 font-mono">{formatDate(b.created_at || b.sent_at)}</span>
                            </td>
                          </tr>
                        ))}
                        {broadcastHistory.length === 0 && (
                          <tr>
                            <td colSpan="2" className="px-6 py-12 text-center text-slate-500">
                              No broadcasts sent
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Users ── */}
          {activeSection === 'users' && (
            <>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black text-white mb-2">Chat Users</h2>
                  <p className="text-slate-400 text-sm">{chatUsersTotal} registered · search, inspect and moderate accounts</p>
                </div>
                {canWriteSettings && (
                  <button onClick={() => setShowCreateUser(true)} className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black transition-all">
                    <Plus className="w-4 h-4" /> Create Chat User
                  </button>
                )}
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-4 mb-6 flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    value={userSearch}
                    onChange={(e) => { setUserSearch(e.target.value); setUserOffset(0) }}
                    placeholder="Search name, @username, mobile, email…"
                    className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <select
                  value={userStatusFilter}
                  onChange={(e) => { setUserStatusFilter(e.target.value); setUserOffset(0) }}
                  className="bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="all">All users</option>
                  <option value="active">Active</option>
                  <option value="disabled">Disabled</option>
                  <option value="online">Online (last 90s)</option>
                </select>
                <button onClick={() => loadChatUsers(userOffset)} className="inline-flex items-center gap-2 px-4 py-3 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  {chatUsersLoading ? (
                    <div className="h-40 flex items-center justify-center text-slate-500">Loading users…</div>
                  ) : (
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">
                            <button onClick={() => handleUserSort('id')} className="hover:text-white">ID {userSort.key === 'id' ? (userSort.dir === 'asc' ? '↑' : '↓') : ''}</button>
                          </th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">
                            <button onClick={() => handleUserSort('name')} className="hover:text-white">Name & Handle {userSort.key === 'name' ? (userSort.dir === 'asc' ? '↑' : '↓') : ''}</button>
                          </th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Mobile / Email</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Role & E2EE</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Devices / Contacts</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">
                            <button onClick={() => handleUserSort('status')} className="hover:text-white">Status {userSort.key === 'status' ? (userSort.dir === 'asc' ? '↑' : '↓') : ''}</button>
                          </th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Controls</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {chatUsersList.map((u) => (
                          <tr key={u.id} className="hover:bg-white/[0.02]">
                            <td className="px-6 py-3 text-sm text-slate-400 font-mono">#{u.id}</td>
                            <td className="px-6 py-3">
                              <span className="block text-sm font-bold text-slate-200">{u.name}</span>
                              <span className="block text-xs text-slate-500">@{u.username}</span>
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-300">
                              <span className="block">{u.phone || '—'}</span>
                              <span className="block text-xs text-slate-500">{u.email || ''}</span>
                            </td>
                            <td className="px-6 py-3">
                              <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300">{u.role}</span>
                              {u.has_e2ee === 1 && (
                                <span className="ml-2 inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-500/10 border border-sky-500/30 text-sky-300">E2EE</span>
                              )}
                            </td>
                            <td className="px-6 py-3 text-xs text-slate-400">
                              {u.fcm_count || 0} FCM · {u.web_push_count || 0} Web
                              <span className="block">{u.contacts_count || 0} contacts</span>
                            </td>
                            <td className="px-6 py-3">
                              {u.is_active === 1 || u.is_active === true ? (
                                <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">Active</span>
                              ) : (
                                <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-rose-500/10 border border-rose-500/30 text-rose-300">Disabled</span>
                              )}
                              {u.is_online === 1 && <span className="ml-2 text-[11px] font-bold text-emerald-400">Online</span>}
                            </td>
                            <td className="px-6 py-3 text-right whitespace-nowrap">
                              <button onClick={() => openManageUser(u.id)} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 mr-2">Manage</button>
                              {canWriteSettings && (u.is_active === 1 || u.is_active === true) && !(u.role === 'team_system') && (
                                <button onClick={() => handleUserToggleActive(u)} disabled={userActionLoading} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 disabled:opacity-50">Disable</button>
                              )}
                            </td>
                          </tr>
                        ))}
                        {chatUsersList.length === 0 && (
                          <tr><td colSpan="7" className="px-6 py-12 text-center text-slate-500">No users found</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
                <div className="p-4 border-t border-white/10 flex items-center justify-between">
                  <span className="text-xs text-slate-500">Showing {chatUsersList.length} of {chatUsersTotal}</span>
                  <div className="flex gap-2">
                    <button
                      disabled={chatUsersLoading || userOffset === 0}
                      onClick={() => { const next = Math.max(0, userOffset - 50); setUserOffset(next); loadChatUsers(next) }}
                      className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40"
                    >Prev</button>
                    <button
                      disabled={chatUsersLoading || userOffset + 50 >= chatUsersTotal}
                      onClick={() => { const next = userOffset + 50; setUserOffset(next); loadChatUsers(next) }}
                      className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40"
                    >Next</button>
                  </div>
                </div>
              </div>

              {showCreateUser && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                  <div className="w-full max-w-lg bg-[#0f1114] border border-white/10 rounded-2xl shadow-2xl max-h-[92dvh] overflow-y-auto">
                    <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
                      <h3 className="text-base font-black text-white">Create Chat User</h3>
                      <button onClick={() => setShowCreateUser(false)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
                    </div>
                    <form onSubmit={handleCreateUser} className="p-6 space-y-4">
                      {[
                        ['full_name', 'Full Name *', 'e.g. Ramesh Kumar'],
                        ['username', 'Username *', 'e.g. ramesh_01'],
                        ['phone', '10-Digit Mobile *', '98765 43210'],
                        ['email', 'Email (optional)', 'name@example.com'],
                        ['password', 'Password * (8+, Aa1)', ''],
                      ].map(([field, label, placeholder]) => (
                        <div key={field}>
                          <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">{label}</label>
                          <input
                            type={field === 'password' ? 'password' : 'text'}
                            value={createUserForm[field]}
                            onChange={(e) => setCreateUserForm((p) => ({ ...p, [field]: e.target.value }))}
                            placeholder={placeholder}
                            className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                          />
                        </div>
                      ))}
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Gender</label>
                          <select value={createUserForm.gender} onChange={(e) => setCreateUserForm((p) => ({ ...p, gender: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none">
                            <option value="prefer_not_to_say">Prefer not to say</option>
                            <option value="male">Male</option>
                            <option value="female">Female</option>
                            <option value="other">Other</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Role</label>
                          <select value={createUserForm.role} onChange={(e) => setCreateUserForm((p) => ({ ...p, role: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none">
                            <option value="customer">Customer</option>
                            <option value="specialist">Specialist</option>
                            <option value="admin">Admin</option>
                          </select>
                        </div>
                      </div>
                      <button type="submit" disabled={createUserLoading} className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-bold text-sm py-3 rounded-xl transition-all">
                        {createUserLoading ? 'Creating…' : 'Create User'}
                      </button>
                    </form>
                  </div>
                </div>
              )}

              {manageUser && (
                <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4">
                  <div className="w-full max-w-2xl bg-[#0f1114] border border-white/10 rounded-2xl shadow-2xl max-h-[92dvh] overflow-y-auto">
                    <div className="flex items-center justify-between px-6 py-4 border-b border-white/10 sticky top-0 bg-[#0f1114] z-10">
                      <div>
                        <h3 className="text-base font-black text-white">{manageUser.user?.name} <span className="text-slate-500 font-semibold">@{manageUser.user?.username} · #{manageUser.user?.id}</span></h3>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Joined {formatDate(manageUser.user?.created_at)} · Last seen {formatDate(manageUser.user?.last_seen_at)}
                        </p>
                      </div>
                      <button onClick={() => setManageUser(null)} className="text-slate-400 hover:text-white"><X className="w-5 h-5" /></button>
                    </div>
                    {manageLoading ? (
                      <div className="h-40 flex items-center justify-center text-slate-500">Loading…</div>
                    ) : (
                      <div className="p-6 space-y-6">
                        <div className="flex flex-wrap gap-2">
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300">{manageUser.friends_count || 0} friends</span>
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300">{manageUser.contacts_count || 0} contacts</span>
                          <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300">{manageUser.fcm_tokens?.length || 0} FCM · {manageUser.web_subs?.length || 0} Web</span>
                          {manageUser.user?.has_e2ee === 1 && <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-500/10 border border-sky-500/30 text-sky-300">E2EE key</span>}
                          {manageUser.user?.has_key_backup === 1 && <span className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-sky-500/10 border border-sky-500/30 text-sky-300">Key backup</span>}
                        </div>
                        <form onSubmit={handleSaveManageUser} className="space-y-4">
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                            {[
                              ['name', 'Name'], ['username', 'Username'], ['phone', 'Phone (10-digit)'], ['email', 'Email'],
                            ].map(([field, label]) => (
                              <div key={field}>
                                <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">{label}</label>
                                <input type="text" value={manageForm[field]} onChange={(e) => setManageForm((p) => ({ ...p, [field]: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                              </div>
                            ))}
                            <div>
                              <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Gender</label>
                              <input type="text" value={manageForm.gender} onChange={(e) => setManageForm((p) => ({ ...p, gender: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                            </div>
                            <div>
                              <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Role</label>
                              <select value={manageForm.role} onChange={(e) => setManageForm((p) => ({ ...p, role: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none">
                                <option value="customer">Customer</option>
                                <option value="specialist">Specialist</option>
                                <option value="admin">Admin</option>
                              </select>
                            </div>
                          </div>
                          <div>
                            <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Bio</label>
                            <textarea value={manageForm.bio} onChange={(e) => setManageForm((p) => ({ ...p, bio: e.target.value }))} rows={2} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            {canWriteSettings && (
                              <>
                                <button type="submit" disabled={userActionLoading} className="px-5 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black disabled:opacity-60">Save Changes</button>
                                <button type="button" onClick={() => handleUserToggleActive(manageUser.user)} disabled={userActionLoading} className="px-5 py-2.5 text-xs font-bold rounded-xl border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 disabled:opacity-60">
                                  {(manageUser.user?.is_active === 1 || manageUser.user?.is_active === true) ? 'Disable Account' : 'Enable Account'}
                                </button>
                                <button type="button" onClick={() => handleForceLogoutUser(manageUser.user.id)} disabled={userActionLoading} className="px-5 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-60">Force Logout</button>
                              </>
                            )}
                          </div>
                        </form>

                        {canWriteSettings && (
                          <form onSubmit={handleResetUserPassword} className="border-t border-white/10 pt-5">
                            <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Reset Password (8+ chars, Aa1)</label>
                            <div className="flex gap-2">
                              <input type="text" value={resetPasswordValue} onChange={(e) => setResetPasswordValue(e.target.value)} placeholder="New password" className="flex-1 bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                              <button type="submit" disabled={userActionLoading || !resetPasswordValue} className="px-5 py-3 text-xs font-bold rounded-xl border border-amber-500/30 text-amber-300 hover:bg-amber-500/10 disabled:opacity-50">Reset</button>
                            </div>
                          </form>
                        )}

                        <div>
                          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Rooms ({manageUser.rooms?.length || 0})</h4>
                          <div className="flex flex-wrap gap-2">
                            {(manageUser.rooms || []).map((r) => (
                              <span key={r.id} className="px-2.5 py-1.5 rounded-lg text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300">#{r.id} {r.title || r.room_type}</span>
                            ))}
                            {(manageUser.rooms || []).length === 0 && <span className="text-xs text-slate-500">No rooms</span>}
                          </div>
                        </div>

                        <div>
                          <h4 className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-3">Recent Security Events</h4>
                          <div className="space-y-2">
                            {(manageUser.security_events || []).slice(0, 6).map((ev) => (
                              <div key={ev.id} className="text-xs text-slate-400 bg-white/[0.03] border border-white/5 rounded-lg px-3 py-2">
                                <span className="font-bold text-slate-200">{ev.event_type}</span> · {formatDate(ev.created_at)}
                                {ev.details && <span className="block text-slate-500 truncate">{ev.details}</span>}
                              </div>
                            ))}
                            {(manageUser.security_events || []).length === 0 && <p className="text-xs text-slate-500">No events</p>}
                          </div>
                        </div>

                        {canWriteSettings && (
                          <div className="border-t border-rose-500/20 pt-5 flex items-center justify-between">
                            <p className="text-xs text-slate-500 max-w-sm">Deleting removes this account, its direct chats and devices. Group rooms survive without them.</p>
                            <button onClick={() => handleDeleteChatUser(manageUser.user)} disabled={userActionLoading} className="px-5 py-2.5 text-xs font-bold rounded-xl bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25 disabled:opacity-50">
                              Delete User
                            </button>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </>
          )}

          {/* ── Staff ── */}
          {activeSection === 'staff' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Staff Admins</h2>
                <p className="text-slate-400 text-sm">Panel accounts and roles · super-admin only · tokens expire in 1 hour</p>
              </div>

              {mintedToken && (
                <div className="mb-6 bg-emerald-500/10 border border-emerald-500/30 rounded-2xl p-4">
                  <p className="text-xs font-bold text-emerald-300 uppercase tracking-wider mb-2">Minted panel token (copy now — shown once)</p>
                  <div className="flex gap-2">
                    <input readOnly value={mintedToken} className="flex-1 bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-2.5 text-xs text-slate-200 font-mono truncate" />
                    <button
                      onClick={() => { navigator.clipboard?.writeText(mintedToken); setSuccess('Token copied') }}
                      className="px-4 py-2.5 text-xs font-bold rounded-xl bg-emerald-500/20 border border-emerald-500/40 text-emerald-200 hover:bg-emerald-500/30"
                    >Copy</button>
                    <button onClick={() => setMintedToken('')} className="px-3 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-400 hover:bg-white/5">Dismiss</button>
                  </div>
                </div>
              )}

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-6 max-w-xl">
                <h3 className="text-sm font-bold text-white mb-4">Add / Promote Staff Admin</h3>
                <form onSubmit={handleStaffUpsert} className="space-y-4">
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Name</label>
                    <input type="text" value={staffForm.name} onChange={(e) => setStaffForm((p) => ({ ...p, name: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="Full name" />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Email</label>
                    <input type="email" value={staffForm.email} onChange={(e) => setStaffForm((p) => ({ ...p, email: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="name@example.com" />
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Role</label>
                      <select value={staffForm.role} onChange={(e) => setStaffForm((p) => ({ ...p, role: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none">
                        <option value="super_admin">Super Admin</option>
                        <option value="admin">Admin</option>
                        <option value="manager">Manager</option>
                        <option value="support_admin">Support Admin</option>
                        <option value="inventory_admin">Inventory Admin</option>
                        <option value="delivery_admin">Delivery Admin</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Password (optional)</label>
                      <input type="text" value={staffForm.password} onChange={(e) => setStaffForm((p) => ({ ...p, password: e.target.value }))} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="Leave blank to keep existing" />
                    </div>
                  </div>
                  <button type="submit" className="w-full bg-amber-500 hover:bg-amber-600 text-black font-bold text-sm py-3 rounded-xl transition-all">Save Staff Admin</button>
                </form>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  {staffLoading ? (
                    <div className="h-40 flex items-center justify-center text-slate-500">Loading staff…</div>
                  ) : (
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Admin</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Role</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Status</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Tools</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {staffAdminsList.map((a) => (
                          <tr key={a.id} className="hover:bg-white/[0.02]">
                            <td className="px-6 py-3">
                              <span className="block text-sm font-bold text-slate-200">{a.name}</span>
                              <span className="block text-xs text-slate-500">{a.email}</span>
                            </td>
                            <td className="px-6 py-3">
                              <select
                                value={a.role}
                                onChange={(e) => handlePatchStaff(a.id, { role: e.target.value })}
                                className="bg-[#0a0c0f] border border-white/10 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-200 focus:border-amber-500 focus:outline-none"
                              >
                                {['super_admin', 'admin', 'manager', 'support_admin', 'inventory_admin', 'delivery_admin', 'user'].map((r) => (
                                  <option key={r} value={r}>{r}</option>
                                ))}
                              </select>
                            </td>
                            <td className="px-6 py-3">
                              <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold border ${a.account_status === 'active' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
                                {a.account_status}
                              </span>
                            </td>
                            <td className="px-6 py-3 text-right whitespace-nowrap">
                              <button onClick={() => handleMintStaffToken(a.id)} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10 mr-2 inline-flex items-center gap-1.5">
                                <KeyRound className="w-3.5 h-3.5" /> Mint Token
                              </button>
                              <button
                                onClick={() => handlePatchStaff(a.id, { account_status: a.account_status === 'active' ? 'disabled' : 'active' })}
                                className={`px-3 py-1.5 text-xs font-bold rounded-lg border ${a.account_status === 'active' ? 'border-rose-500/30 text-rose-300 hover:bg-rose-500/10' : 'border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10'}`}
                              >
                                {a.account_status === 'active' ? 'Disable' : 'Enable'}
                              </button>
                            </td>
                          </tr>
                        ))}
                        {staffAdminsList.length === 0 && (
                          <tr><td colSpan="4" className="px-6 py-12 text-center text-slate-500">No staff admins found</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Calls ── */}
          {activeSection === 'calls' && (
            <>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black text-white mb-2">Calls Monitor</h2>
                  <p className="text-slate-400 text-sm">Live and recent voice/video calls · force-end stuck calls</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={callsStateFilter}
                    onChange={(e) => setCallsStateFilter(e.target.value)}
                    className="bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                  >
                    <option value="all">All Calls</option>
                    <option value="live">Live (Ringing / Active)</option>
                    <option value="ended">Ended</option>
                  </select>
                  <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer select-none">
                    <input type="checkbox" checked={callsAutoRefresh} onChange={(e) => setCallsAutoRefresh(e.target.checked)} className="accent-amber-500 w-4 h-4" />
                    Auto-refresh 4s
                  </label>
                  {canWriteSettings && (
                    <button onClick={() => handleMaintenance('expire_stale_calls')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-amber-500/30 text-amber-300 hover:bg-amber-500/10">
                      Expire Stale Calls
                    </button>
                  )}
                  <button onClick={() => loadAdminCallsList()} className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">
                    <RefreshCw className="w-3.5 h-3.5" /> Refresh
                  </button>
                </div>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="overflow-x-auto">
                  {callsLoading ? (
                    <div className="h-40 flex items-center justify-center text-slate-500">Loading calls…</div>
                  ) : (
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Call</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Caller → Callee</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Type</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">State</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Talk Time</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {adminCalls.map((call) => (
                          <tr key={call.id} className="hover:bg-white/[0.02]">
                            <td className="px-6 py-3 text-sm text-slate-300 font-mono">#{call.id} · Room #{call.room_id}</td>
                            <td className="px-6 py-3 text-sm text-slate-300">
                              {call.caller_name || `#${call.caller_id}`} <span className="text-slate-500">→</span> {call.callee_name || `#${call.callee_id}`}
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-300 capitalize">{call.call_type}</td>
                            <td className="px-6 py-3">
                              <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold border ${call.state === 'active' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : call.state === 'ringing' ? 'bg-amber-500/10 border-amber-500/30 text-amber-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                                {call.state}
                              </span>
                              {call.stale && <span className="ml-2 px-2 py-1 rounded-full text-[10px] font-black bg-rose-500/20 border border-rose-500/40 text-rose-300">STALE</span>}
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-300 text-right font-mono">{call.duration_seconds || 0}s</td>
                            <td className="px-6 py-3 text-right">
                              {(call.state === 'ringing' || call.state === 'active') && canWriteSettings ? (
                                <button onClick={() => handleForceEndCall(call.id)} className="px-3 py-1.5 text-xs font-bold rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25">Force End</button>
                              ) : (
                                <span className="text-xs text-slate-600">Ended</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {adminCalls.length === 0 && (
                          <tr><td colSpan="6" className="px-6 py-12 text-center text-slate-500">No calls found</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Reports ── */}
          {activeSection === 'reports' && (
            <>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black text-white mb-2">Reports & Blocks</h2>
                  <p className="text-slate-400 text-sm">User reports with moderation actions, and active block pairs</p>
                </div>
                <select
                  value={reportStatusFilter}
                  onChange={(e) => setReportStatusFilter(e.target.value)}
                  className="bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                >
                  <option value="all">All reports</option>
                  <option value="open">Open</option>
                  <option value="reviewed">Reviewed</option>
                  <option value="resolved">Resolved</option>
                  <option value="dismissed">Dismissed</option>
                </select>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden mb-8">
                <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
                  {reportsLoading ? (
                    <div className="h-40 flex items-center justify-center text-slate-500">Loading reports…</div>
                  ) : (
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50 sticky top-0 bg-[#0f1114]">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">ID</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Reporter</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Reported User</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Reason & Details</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Status</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Moderation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                        {adminReports.map((r) => (
                          <tr key={r.id} className="hover:bg-white/[0.02]">
                            <td className="px-6 py-3 text-sm text-slate-400 font-mono">#{r.id}</td>
                            <td className="px-6 py-3 text-sm text-slate-300">@{r.reporter_username || `#${r.reporter_id}`}</td>
                            <td className="px-6 py-3 text-sm text-slate-300">
                              @{r.reported_username || `#${r.reported_id}`}
                              {r.reported_is_active === 0 && <span className="ml-2 px-2 py-0.5 rounded-full text-[10px] font-black bg-rose-500/15 border border-rose-500/40 text-rose-300">BANNED</span>}
                            </td>
                            <td className="px-6 py-3 text-sm text-slate-300">
                              <span className="font-bold text-slate-200">{r.reason}</span>
                              {r.details && <span className="block text-xs text-slate-500 truncate max-w-xs">{r.details}</span>}
                            </td>
                            <td className="px-6 py-3">
                              <span className="inline-block px-2.5 py-1 rounded-full text-[11px] font-bold bg-white/5 border border-white/10 text-slate-300 capitalize">{r.status || 'open'}</span>
                            </td>
                            <td className="px-6 py-3 text-right whitespace-nowrap">
                              {canWriteSettings ? (
                                <>
                                  <button onClick={() => handlePatchReport(r.id, { status: 'resolved' })} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10 mr-1.5">Resolve</button>
                                  <button onClick={() => handlePatchReport(r.id, { status: 'dismissed' })} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-white/15 text-slate-300 hover:bg-white/5 mr-1.5">Dismiss</button>
                                  <button onClick={() => handlePatchReport(r.id, { status: 'resolved', ban_reported: true, block_pair: true })} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-300 hover:bg-rose-500/25">Ban & Block</button>
                                </>
                              ) : (
                                <span className="text-xs text-slate-600">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                        {adminReports.length === 0 && (
                          <tr><td colSpan="6" className="px-6 py-12 text-center text-slate-500">No reports found</td></tr>
                        )}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-white/10">
                  <h3 className="text-sm font-bold text-white">Active Blocks</h3>
                </div>
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Blocker</th>
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Blocked User</th>
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Created</th>
                        <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-white/10">
                      {adminBlocksPairs.map((b, idx) => (
                        <tr key={`${b.blocker_id}-${b.blocked_id}-${idx}`} className="hover:bg-white/[0.02]">
                          <td className="px-6 py-3 text-sm text-slate-300">@{b.blocker_username || `#${b.blocker_id}`}</td>
                          <td className="px-6 py-3 text-sm text-slate-300">@{b.blocked_username || `#${b.blocked_id}`}</td>
                          <td className="px-6 py-3 text-xs text-slate-500 font-mono">{formatDate(b.created_at)}</td>
                          <td className="px-6 py-3 text-right">
                            {canWriteSettings && (
                              <button onClick={() => handleUnblockPair(b.blocker_id, b.blocked_id)} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10">Unblock</button>
                            )}
                          </td>
                        </tr>
                      ))}
                      {adminBlocksPairs.length === 0 && (
                        <tr><td colSpan="4" className="px-6 py-12 text-center text-slate-500">No active blocks</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </>
          )}

          {/* ── Contacts ── */}
          {activeSection === 'contacts' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Contacts & Friends</h2>
                <p className="text-slate-400 text-sm">Synced phonebooks and friend requests across the app</p>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-4 mb-6 flex flex-wrap items-center gap-3">
                <div className="relative flex-1 min-w-[220px]">
                  <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                  <input
                    type="text"
                    value={contactSearch}
                    onChange={(e) => setContactSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') loadContactsAndFriends() }}
                    placeholder="Phone, owner or contact name…"
                    className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl pl-10 pr-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <button onClick={() => loadContactsAndFriends()} className="inline-flex items-center gap-2 px-4 py-3 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black">
                  <Search className="w-3.5 h-3.5" /> Search
                </button>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Synced Contacts</h3>
                    <span className="text-xs text-slate-500">{adminContacts.length} shown</span>
                  </div>
                  <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
                    {contactsLoading ? (
                      <div className="h-32 flex items-center justify-center text-slate-500">Loading…</div>
                    ) : (
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase">Owner</th>
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase">Saved Contact</th>
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase">Registered Match</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/10">
                          {adminContacts.map((ct) => (
                            <tr key={ct.id} className="hover:bg-white/[0.02]">
                              <td className="px-5 py-3 text-sm text-slate-300">@{ct.owner_username || `#${ct.user_id}`}</td>
                              <td className="px-5 py-3 text-sm text-slate-300">
                                <span className="font-bold text-slate-200">{ct.contact_name || '—'}</span>
                                <span className="block text-xs text-slate-500 font-mono">{ct.contact_phone}</span>
                              </td>
                              <td className="px-5 py-3 text-sm">
                                {ct.matched_user_id ? (
                                  <span className="text-emerald-300 font-bold">@{ct.matched_username}</span>
                                ) : (
                                  <span className="text-slate-500">Not joined</span>
                                )}
                              </td>
                            </tr>
                          ))}
                          {adminContacts.length === 0 && (
                            <tr><td colSpan="3" className="px-5 py-10 text-center text-slate-500">No contacts found</td></tr>
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>

                <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="p-4 border-b border-white/10 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">Friend Requests</h3>
                    <select
                      value={friendStatusFilter}
                      onChange={(e) => setFriendStatusFilter(e.target.value)}
                      className="bg-[#0a0c0f] border border-white/10 rounded-lg px-3 py-2 text-xs font-bold text-slate-200 focus:border-amber-500 focus:outline-none"
                    >
                      <option value="all">All</option>
                      <option value="pending">Pending</option>
                      <option value="accepted">Accepted</option>
                      <option value="declined">Declined</option>
                    </select>
                  </div>
                  <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
                    {contactsLoading ? (
                      <div className="h-32 flex items-center justify-center text-slate-500">Loading…</div>
                    ) : (
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase">Sender → Receiver</th>
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase">Status</th>
                            <th className="px-5 py-3 text-xs font-bold text-slate-400 uppercase text-right">Controls</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/10">
                          {friendRequests.map((fr) => (
                            <tr key={fr.id} className="hover:bg-white/[0.02]">
                              <td className="px-5 py-3 text-sm text-slate-300">
                                @{fr.sender_username || `#${fr.sender_id}`} <span className="text-slate-500">→</span> @{fr.receiver_username || `#${fr.receiver_id}`}
                              </td>
                              <td className="px-5 py-3">
                                <span className={`inline-block px-2.5 py-1 rounded-full text-[11px] font-bold border capitalize ${fr.status === 'accepted' ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : fr.status === 'declined' ? 'bg-rose-500/10 border-rose-500/30 text-rose-300' : 'bg-amber-500/10 border-amber-500/30 text-amber-300'}`}>
                                  {fr.status}
                                </span>
                              </td>
                              <td className="px-5 py-3 text-right whitespace-nowrap">
                                {canWriteSettings && fr.status === 'pending' && (
                                  <button onClick={() => handleFriendPatch(fr.id, 'accepted')} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/10 mr-1.5">Accept</button>
                                )}
                                {canWriteSettings && fr.status === 'pending' && (
                                  <button onClick={() => handleFriendPatch(fr.id, 'declined')} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-white/15 text-slate-300 hover:bg-white/5 mr-1.5">Decline</button>
                                )}
                                {canWriteSettings && (
                                  <button onClick={() => handleFriendDelete(fr.id)} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10">Delete</button>
                                )}
                              </td>
                            </tr>
                          ))}
                          {friendRequests.length === 0 && (
                            <tr><td colSpan="3" className="px-5 py-10 text-center text-slate-500">No friend requests</td></tr>
                          )}
                        </tbody>
                      </table>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ── System ── */}
          {activeSection === 'system' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">System Control</h2>
                <p className="text-slate-400 text-sm">
                  Overview & health · settings & legal texts · media vault · database browser
                  {sysStatus?.db_label && <span className="block mt-1 text-xs text-amber-300/90">{sysStatus.db_label} · {sysStatus.db_mode}</span>}
                </p>
              </div>

              <div className="flex flex-wrap gap-2 mb-6">
                {[
                  ['overview', 'Overview & Health'],
                  ['settings', 'Settings & Legal'],
                  ['media', 'Media Vault'],
                  ['db', 'Database'],
                ].map(([tabId, tabLabel]) => (
                  <button
                    key={tabId}
                    onClick={() => setSysTab(tabId)}
                    className={`px-4 py-2.5 text-xs font-bold rounded-xl border transition-all ${sysTab === tabId ? 'bg-amber-500/15 border-amber-500/40 text-amber-300' : 'border-white/10 text-slate-400 hover:bg-white/5 hover:text-white'}`}
                  >
                    {tabLabel}
                  </button>
                ))}
                <button onClick={() => loadSystemAll()} className="ml-auto inline-flex items-center gap-2 px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">
                  <RefreshCw className="w-3.5 h-3.5" /> Refresh
                </button>
              </div>

              {sysTab === 'overview' && (
                <>
                  {sysStatus && (
                    <div className="flex flex-wrap gap-2 mb-6">
                      <span className={`px-3 py-1.5 rounded-full text-[11px] font-bold border ${sysStatus.schema_current ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-rose-500/10 border-rose-500/30 text-rose-300'}`}>
                        Schema {sysStatus.schema_current ? 'Current' : 'Needs Init'}
                      </span>
                      <span className={`px-3 py-1.5 rounded-full text-[11px] font-bold border ${sysStatus.fcm_configured ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                        FCM {sysStatus.fcm_configured ? 'Ready' : 'Unset'}
                      </span>
                      <span className={`px-3 py-1.5 rounded-full text-[11px] font-bold border ${sysStatus.supabase_private_ready ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                        Supabase Private {sysStatus.supabase_private_ready ? 'Ready' : 'Public'}
                      </span>
                      <span className={`px-3 py-1.5 rounded-full text-[11px] font-bold border ${sysStatus.turn_configured ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300' : 'bg-white/5 border-white/10 text-slate-400'}`}>
                        TURN {sysStatus.turn_configured ? 'Ready' : 'STUN Only'}
                      </span>
                    </div>
                  )}

                  <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 gap-4 mb-8">
                    {[
                      ['Chat Users', sysOverview?.stats?.chat_users_total ?? '--', `${sysOverview?.stats?.chat_users_online ?? 0} online · ${sysOverview?.stats?.chat_users_disabled ?? 0} disabled`],
                      ['Chat Rooms', sysOverview?.stats?.rooms_total ?? '--', `${sysOverview?.stats?.rooms_support ?? 0} support · ${sysOverview?.stats?.rooms_direct ?? 0} DM · ${sysOverview?.stats?.rooms_group ?? 0} groups`],
                      ['Messages', sysOverview?.stats?.messages_total ?? '--', `${sysOverview?.stats?.messages_unread_support ?? 0} unread in support`],
                      ['Live Calls', sysOverview?.stats?.calls_live ?? '--', `${sysOverview?.stats?.calls_total ?? 0} total`],
                      ['Open Reports', sysOverview?.stats?.reports_open ?? '--', `${sysOverview?.stats?.reports_total ?? 0} total · ${sysOverview?.stats?.blocks_total ?? 0} blocks`],
                      ['Push Devices', ((sysOverview?.stats?.push_fcm_tokens || 0) + (sysOverview?.stats?.push_web_subs || 0)) || '--', `${sysOverview?.stats?.push_fcm_tokens ?? 0} FCM · ${sysOverview?.stats?.push_web_subs ?? 0} Web`],
                      ['Synced Contacts', sysOverview?.stats?.contacts_synced ?? '--', `${sysOverview?.stats?.friend_requests_pending ?? 0} pending requests`],
                      ['Rate Limit Keys', sysOverview?.stats?.rate_limit_keys ?? '--', `${sysOverview?.stats?.security_events_total ?? 0} audit events · ${sysOverview?.stats?.staff_admins ?? 0} staff`],
                    ].map(([label, value, sub]) => (
                      <div key={label} className="bg-[#0f1114] border border-white/10 rounded-2xl p-5">
                        <p className="text-xs font-bold text-slate-500 uppercase tracking-wider">{label}</p>
                        <p className="text-2xl font-black text-white mt-2">{value}</p>
                        <p className="text-xs text-slate-500 mt-1">{sub}</p>
                      </div>
                    ))}
                  </div>

                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                    <div className="flex flex-wrap items-center gap-2 mb-4">
                      <h3 className="text-sm font-bold text-white mr-2">Health & Maintenance</h3>
                      <button onClick={() => handleHealthProbe()} className="px-4 py-2.5 text-xs font-bold rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/20">
                        Probe Health
                      </button>
                      {isSuperAdmin && (
                        <button onClick={() => handleMaintenance('init_db')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-amber-500/30 text-amber-300 hover:bg-amber-500/10">Init / Verify Schema</button>
                      )}
                      <button onClick={() => handleMaintenance('expire_stale_calls')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">Expire Stale Calls</button>
                      {isSuperAdmin && (
                        <button onClick={() => handleMaintenance('sweep_rate_limits')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">Clear Rate Limits</button>
                      )}
                      <button onClick={() => handleMaintenance('clear_typing')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">Clear Typing</button>
                      <button onClick={() => handleMaintenance('cleanup_sso_codes')} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">Purge Auth Codes</button>
                    </div>
                    {sysHealth && (
                      <div className="text-xs text-slate-400 bg-[#0a0c0f] border border-white/10 rounded-xl p-4 font-mono whitespace-pre-wrap">
                        {`DB: ${sysHealth.db?.ok ? 'OK' : 'FAIL'} · ${sysHealth.db?.latency_ms ?? '--'}ms · ${sysHealth.db?.label || ''}${sysHealth.db?.error ? `\nError: ${sysHealth.db.error}` : ''}${sysHealth.remote ? `\nRemote: ${sysHealth.remote.url} → ${sysHealth.remote.status_code || sysHealth.remote.error || '--'} · ${sysHealth.remote.latency_ms ?? '--'}ms` : ''}`}
                      </div>
                    )}
                    {sysLoading && <p className="text-xs text-slate-500 mt-3">Loading system data…</p>}
                  </div>

                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                    <div className="flex flex-wrap items-center gap-2 mb-2">
                      <h3 className="text-sm font-bold text-white mr-2">Server environment overrides</h3>
                      <button onClick={() => loadEnvOverrides()} disabled={envLoading} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-60">Refresh</button>
                    </div>
                    <p className="text-xs text-slate-500 mb-4">
                      Panel-set values win over the hosting environment and are never shown back (masked only).
                      Super-admin only to change. Keys marked “restart” persist in the encrypted boot cache and apply after a backend restart/redeploy;
                      removing an override restores the hosting value.
                    </p>
                    {envBootStatus && (!envBootStatus.writable || !envBootStatus.synced) && (
                      <div className="mb-4 p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-rose-200 text-xs flex items-start gap-2.5">
                        <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                        <span>
                          {!envBootStatus.writable
                            ? 'Backend boot cache path is read-only or not writable. Changes that require writing runtime_env.local.json will fail safely instead of silently reverting on restart.'
                            : 'Boot cache file is out of sync with the database. Run a clean restart/migration before relying on restart-required overrides.'}
                        </span>
                      </div>
                    )}
                    <div className="flex flex-col md:flex-row gap-2 mb-4">
                      <select
                        value={envKey}
                        onChange={(e) => setEnvKey(e.target.value)}
                        disabled={envLoading || !isSuperAdmin}
                        className="md:w-72 bg-[#0a0c0f] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none disabled:opacity-60"
                        aria-label="Env key"
                      >
                        {envItems.map((item) => (
                          <option key={item.key} value={item.key}>{item.key}{item.restart_required ? ' · restart' : ''}</option>
                        ))}
                      </select>
                      <input
                        type="password"
                        value={envValue}
                        onChange={(e) => setEnvValue(e.target.value)}
                        disabled={!isSuperAdmin}
                        placeholder="New value (never displayed after save)"
                        className="flex-1 bg-[#0a0c0f] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none disabled:opacity-60"
                        aria-label="Env value"
                      />
                      <button onClick={() => handleSetEnvOverride()} disabled={envSaving || !isSuperAdmin || !envKey} className="px-4 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black">
                        {envSaving ? 'Saving…' : 'Set override'}
                      </button>
                    </div>
                    {!isSuperAdmin && <p className="text-xs text-slate-500 mb-3">Sign in as super-admin to change values. You can still see masked presence.</p>}
                    <div className="divide-y divide-white/5 max-h-80 overflow-y-auto">
                      {envItems.map((item) => (
                        <div key={item.key} className="py-2 flex items-center justify-between gap-3">
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-slate-200 truncate">{item.key}
                              <span className={`ml-2 text-[10px] px-1.5 py-0.5 rounded ${item.source === 'panel' ? 'bg-amber-500/15 text-amber-300' : item.source === 'environment' ? 'bg-emerald-500/10 text-emerald-300' : 'bg-white/5 text-slate-500'}`}>{item.source}</span>
                              {item.restart_required && <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-white/5 text-slate-400">restart</span>}
                              {item.pending_restart && <span className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/30">pending restart</span>}
                            </p>
                            <p className="text-[11px] text-slate-500 truncate">{item.label}{item.masked_value ? ` · ${item.masked_value}` : ''}</p>
                          </div>
                          {item.source === 'panel' && (
                            <button onClick={() => handleDeleteEnvOverride(item.key)} disabled={!isSuperAdmin} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 disabled:opacity-40 shrink-0">Remove</button>
                          )}
                        </div>
                      ))}
                      {envItems.length === 0 && <p className="py-4 text-center text-xs text-slate-500">{envLoading ? 'Loading env status…' : 'No env keys reported'}</p>}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
                    <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-white/10"><h3 className="text-sm font-bold text-white">Newest Registered Users</h3></div>
                      <div className="divide-y divide-white/10">
                        {(sysOverview?.recent_users || []).map((u) => (
                          <div key={u.id} className="px-5 py-3 flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-slate-200 truncate">{u.name} <span className="text-slate-500 font-semibold">@{u.username} · #{u.id}</span></p>
                              <p className="text-xs text-slate-500">{u.phone || ''} · {u.email || ''}</p>
                            </div>
                            <button onClick={() => { setActiveSection('users'); openManageUser(u.id) }} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-amber-500/30 text-amber-300 hover:bg-amber-500/10 shrink-0">Inspect</button>
                          </div>
                        ))}
                        {(sysOverview?.recent_users || []).length === 0 && <p className="px-5 py-8 text-center text-xs text-slate-500">No users yet</p>}
                      </div>
                    </div>
                    <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-white/10"><h3 className="text-sm font-bold text-white">Latest Security & Auth Events</h3></div>
                      <div className="divide-y divide-white/10 max-h-[420px] overflow-y-auto">
                        {(sysOverview?.recent_events || []).map((ev) => (
                          <div key={ev.id} className="px-5 py-3">
                            <p className="text-sm font-bold text-slate-200">{ev.event_type} <span className="text-xs text-slate-500 font-semibold">· {formatDate(ev.created_at)}</span></p>
                            <p className="text-xs text-slate-400">@{ev.username || `#${ev.user_id}`} {ev.details ? `· ${ev.details}` : ''}</p>
                          </div>
                        ))}
                        {(sysOverview?.recent_events || []).length === 0 && <p className="px-5 py-8 text-center text-xs text-slate-500">No recent events</p>}
                      </div>
                    </div>
                  </div>
                </>
              )}

              {sysTab === 'settings' && (
                <>
                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                    <h3 className="text-sm font-bold text-white mb-1">Legal & Compliance Pages</h3>
                    <p className="text-xs text-slate-500 mb-5">Empty text = the app&apos;s built-in default shows. Grievance Officer details live in the generic settings table below (key <span className="font-mono text-slate-300">official_chat_grievance_officer</span>).</p>
                    <div className="space-y-6">
                      {[
                        ['terms', 'Terms & Conditions'],
                        ['privacy', 'Privacy Policy'],
                        ['grievance', 'Grievance Redressal Policy'],
                        ['child_safety', 'Child Safety Policy'],
                        ['account_deletion', 'Account & Data Deletion Policy'],
                      ].map(([page, label]) => (
                        <div key={page}>
                          <div className="flex items-center justify-between mb-2">
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-wider">{label}</label>
                            <button onClick={() => handleSaveLegal(page)} disabled={legalTexts[page] === ''} className="px-3 py-1.5 text-[11px] font-bold rounded-lg bg-amber-500 hover:bg-amber-600 text-black disabled:opacity-40">Save {label.split(' ')[0]}</button>
                          </div>
                          <textarea
                            value={legalTexts[page] || ''}
                            onChange={(e) => setLegalTexts((p) => ({ ...p, [page]: e.target.value }))}
                            rows={5}
                            placeholder="Using app default text (empty)…"
                            className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none font-mono"
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                    <h3 className="text-sm font-bold text-white mb-4">Add / Update Setting</h3>
                    <form onSubmit={handleSaveSystemSetting} className="grid grid-cols-1 md:grid-cols-[1fr_2fr_auto] gap-3">
                      <input type="text" value={settingForm.key} onChange={(e) => setSettingForm((p) => ({ ...p, key: e.target.value }))} placeholder="Setting key (e.g. official_chat_name)" className="bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none font-mono" />
                      <input type="text" value={settingForm.value} onChange={(e) => setSettingForm((p) => ({ ...p, value: e.target.value }))} placeholder="Value" className="bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none font-mono" />
                      <button type="submit" disabled={!settingForm.key.trim()} className="px-5 py-3 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black disabled:opacity-40">Save Key</button>
                    </form>
                  </div>

                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                    <div className="p-4 border-b border-white/10 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-white">All System Settings</h3>
                      <span className="text-xs text-slate-500">{systemSettingsList.length} keys</span>
                    </div>
                    <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
                      <table className="w-full text-left">
                        <thead>
                          <tr className="border-b border-white/10 bg-[#0a0c0f]/50 sticky top-0 bg-[#0f1114]">
                            <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Key</th>
                            <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Value</th>
                            <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-white/10">
                          {systemSettingsList.map((s) => (
                            <tr key={s.key} className="hover:bg-white/[0.02]">
                              <td className="px-6 py-3 text-sm text-amber-300 font-mono whitespace-nowrap">{s.key}</td>
                              <td className="px-6 py-3 text-sm text-slate-300 font-mono">
                                <span className="block truncate max-w-xl" title={s.value}>{String(s.value || '').slice(0, 180)}</span>
                              </td>
                              <td className="px-6 py-3 text-right whitespace-nowrap">
                                <button onClick={() => setSettingForm({ key: s.key, value: s.value || '' })} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-white/15 text-slate-300 hover:bg-white/5 mr-1.5">Edit</button>
                                {canWriteSettings && (
                                  <button onClick={() => handleDeleteSystemSetting(s.key)} className="px-2.5 py-1.5 text-[11px] font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10">Delete</button>
                                )}
                              </td>
                            </tr>
                          ))}
                          {systemSettingsList.length === 0 && (
                            <tr><td colSpan="3" className="px-6 py-12 text-center text-slate-500">No settings stored yet</td></tr>
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </>
              )}

              {sysTab === 'media' && (
                <>
                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 mb-8">
                    <h3 className="text-sm font-bold text-white mb-1">Upload Official Logo</h3>
                    <p className="text-xs text-slate-500 mb-4">Uploading also updates the Chat Settings logo URL above.</p>
                    <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={handleUploadLogoFile} className="block text-sm text-slate-300 file:mr-4 file:py-2.5 file:px-4 file:rounded-xl file:border-0 file:text-xs file:font-bold file:bg-amber-500 file:text-black hover:file:bg-amber-600 cursor-pointer" />
                  </div>
                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                    <div className="p-4 border-b border-white/10 flex items-center justify-between">
                      <h3 className="text-sm font-bold text-white">Uploaded Media Vault</h3>
                      <span className="text-xs text-slate-500">{mediaList.length} files</span>
                    </div>
                    <div className="overflow-x-auto max-h-[560px] overflow-y-auto">
                      {mediaLoading ? (
                        <div className="h-32 flex items-center justify-center text-slate-500">Loading media…</div>
                      ) : (
                        <table className="w-full text-left">
                          <thead>
                            <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                              <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Preview</th>
                              <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Filename</th>
                              <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Size</th>
                              <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-white/10">
                            {mediaList.map((m) => (
                              <tr key={m.id} className="hover:bg-white/[0.02]">
                                <td className="px-6 py-3">
                                  {resolveAdminMediaUrl(m.preview_url) ? (
                                    <img src={resolveAdminMediaUrl(m.preview_url)} alt="" className="h-10 w-10 rounded-lg object-cover border border-white/10 bg-white/5" />
                                  ) : (
                                    <span className="text-xs text-slate-600">DB only</span>
                                  )}
                                </td>
                                <td className="px-6 py-3 text-sm text-slate-300 font-mono">
                                  {m.filename}
                                  <span className="block text-[11px] text-slate-500">{m.mime_type}</span>
                                </td>
                                <td className="px-6 py-3 text-sm text-slate-400">{m.byte_size != null ? `${(m.byte_size / 1024).toFixed(1)} KB` : '--'}</td>
                                <td className="px-6 py-3 text-right">
                                  {canWriteSettings && (
                                    <button onClick={() => handleDeleteMedia(m.filename)} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-rose-500/30 text-rose-300 hover:bg-rose-500/10 inline-flex items-center gap-1.5">
                                      <Trash2 className="w-3.5 h-3.5" /> Delete
                                    </button>
                                  )}
                                </td>
                              </tr>
                            ))}
                            {mediaList.length === 0 && (
                              <tr><td colSpan="4" className="px-6 py-12 text-center text-slate-500">No uploaded media</td></tr>
                            )}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                </>
              )}

              {sysTab === 'db' && (
                <>
                  {!isSuperAdmin && (
                    <div className="mb-8 rounded-2xl border border-white/10 bg-[#0f1114] p-5 text-sm text-slate-300">
                      <p className="font-bold text-white">Database Browser is super-admin only</p>
                      <p className="mt-1 text-xs text-slate-400">Table browsing can expose credentials and live tokens, so it is restricted to super admins. The SQL Console below remains available with the existing read permissions (writes stay super-admin only).</p>
                    </div>
                  )}
                  {isSuperAdmin && (
                  <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-8">
                    <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-white/10 space-y-3">
                        <div className="relative">
                          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-slate-500" />
                          <input type="text" value={dbTableSearch} onChange={(e) => setDbTableSearch(e.target.value)} placeholder="Filter tables by name…" className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl pl-10 pr-4 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                        </div>
                        <label className="inline-flex items-center gap-2 text-xs font-bold text-slate-300 cursor-pointer select-none">
                          <input type="checkbox" checked={dbIncludeCounts} onChange={(e) => setDbIncludeCounts(e.target.checked)} className="accent-amber-500 w-4 h-4" />
                          Include row counts
                        </label>
                      </div>
                      <div className="max-h-[480px] overflow-y-auto p-2 space-y-1">
                        {dbTables.filter((t) => t.name.toLowerCase().includes(dbTableSearch.trim().toLowerCase())).map((t) => (
                          <button
                            key={t.name}
                            onClick={() => openDbTable(t.name, 0)}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-left text-xs font-mono transition-colors ${dbSelectedTable === t.name ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' : 'text-slate-300 hover:bg-white/5 border border-transparent'}`}
                          >
                            <span className="truncate">{t.name}</span>
                            {t.row_count >= 0 && <span className="text-slate-500 shrink-0">{t.row_count}</span>}
                          </button>
                        ))}
                        {dbTables.length === 0 && <p className="px-3 py-8 text-center text-xs text-slate-500">No tables loaded</p>}
                      </div>
                    </div>

                    <div className="xl:col-span-2 bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                      <div className="p-4 border-b border-white/10 flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-bold text-white font-mono">{dbSelectedTable || 'Select a table'}</h3>
                        {dbRowsData && (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-slate-500">{dbRowsData.total} rows</span>
                            <button disabled={dbOffset === 0} onClick={() => openDbTable(dbSelectedTable, Math.max(0, dbOffset - 50))} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40">Prev</button>
                            <button disabled={dbOffset + 50 >= (dbRowsData.total || 0)} onClick={() => openDbTable(dbSelectedTable, dbOffset + 50)} className="px-3 py-1.5 text-xs font-bold rounded-lg border border-white/10 text-slate-300 hover:bg-white/5 disabled:opacity-40">Next</button>
                          </div>
                        )}
                      </div>
                      <div className="overflow-auto max-h-[520px]">
                        {dbRowsData ? (
                          <table className="w-full text-left">
                            <thead>
                              <tr className="border-b border-white/10 bg-[#0a0c0f]/50 sticky top-0 bg-[#0f1114]">
                                {dbRowsData.columns.map((col) => (
                                  <th key={col} className="px-4 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap">{col}</th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/10">
                              {dbRowsData.rows.map((row, idx) => (
                                <tr key={idx} className="hover:bg-white/[0.02]">
                                  {dbRowsData.columns.map((col) => (
                                    <td key={col} className="px-4 py-2 text-xs text-slate-300 font-mono whitespace-nowrap max-w-[260px] truncate" title={String(row[col] ?? '')}>
                                      {row[col] == null ? <span className="text-slate-600">NULL</span> : String(row[col])}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                              {dbRowsData.rows.length === 0 && (
                                <tr><td colSpan={Math.max(1, dbRowsData.columns.length)} className="px-4 py-10 text-center text-slate-500 text-sm">No rows</td></tr>
                              )}
                            </tbody>
                          </table>
                        ) : (
                          <p className="px-6 py-16 text-center text-sm text-slate-500">Pick a table on the left to browse its rows.</p>
                        )}
                      </div>
                    </div>
                  </div>
                  )}

                  <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                    <div className="flex flex-wrap items-center gap-3 mb-4">
                      <h3 className="text-sm font-bold text-white flex items-center gap-2"><Database className="w-4 h-4 text-amber-400" /> SQL Console</h3>
                      {sqlHistory.length > 0 && (
                        <select onChange={(e) => { if (e.target.value) setSqlText(e.target.value) }} className="bg-[#0a0c0f] border border-white/10 rounded-lg px-3 py-2 text-xs text-slate-300 focus:border-amber-500 focus:outline-none" defaultValue="">
                          <option value="">Recent queries…</option>
                          {sqlHistory.map((q, i) => <option key={i} value={q}>{q.slice(0, 60)}</option>)}
                        </select>
                      )}
                      <label className="inline-flex items-center gap-2 text-xs font-bold text-rose-300 cursor-pointer select-none ml-auto">
                        <input type="checkbox" checked={sqlAllowWrite} onChange={(e) => setSqlAllowWrite(e.target.checked)} className="accent-rose-500 w-4 h-4" />
                        Allow Write SQL {isSuperAdmin ? '' : '(super-admin only)'}
                      </label>
                    </div>
                    <textarea
                      value={sqlText}
                      onChange={(e) => setSqlText(e.target.value)}
                      rows={4}
                      spellCheck={false}
                      placeholder="SELECT * FROM chat_users ORDER BY id DESC LIMIT 20"
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-amber-100 focus:border-amber-500 focus:outline-none font-mono"
                    />
                    <div className="flex gap-2 mt-3">
                      <button onClick={() => handleDbQuery()} className="px-5 py-2.5 text-xs font-bold rounded-xl bg-amber-500 hover:bg-amber-600 text-black">Execute SQL</button>
                      <button onClick={() => { setSqlText(''); setSqlResult(null) }} className="px-4 py-2.5 text-xs font-bold rounded-xl border border-white/10 text-slate-300 hover:bg-white/5">Clear</button>
                      <span className="text-[11px] text-slate-500 self-center">One statement · max 250 rows · writes need checkbox + super-admin · sab kuch audit log me jata hai</span>
                    </div>
                    {sqlResult && (
                      <div className="mt-5">
                        {sqlResult.kind === 'write' ? (
                          <p className="text-sm text-emerald-300 font-bold">Write executed — {sqlResult.rowcount} row(s) affected · {sqlResult.elapsed_ms}ms</p>
                        ) : (
                          <div className="overflow-auto max-h-[420px] border border-white/10 rounded-xl">
                            <table className="w-full text-left">
                              <thead>
                                <tr className="border-b border-white/10 bg-[#0a0c0f]/80 sticky top-0">
                                  {(sqlResult.columns || []).map((col) => (
                                    <th key={col} className="px-4 py-2.5 text-[11px] font-bold text-slate-400 uppercase whitespace-nowrap">{col}</th>
                                  ))}
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-white/10">
                                {(sqlResult.rows || []).map((row, idx) => (
                                  <tr key={idx} className="hover:bg-white/[0.02]">
                                    {(sqlResult.columns || []).map((col) => (
                                      <td key={col} className="px-4 py-2 text-xs text-slate-300 font-mono whitespace-nowrap max-w-[260px] truncate" title={String(row[col] ?? '')}>
                                        {row[col] == null ? <span className="text-slate-600">NULL</span> : String(row[col])}
                                      </td>
                                    ))}
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                            <p className="px-4 py-2 text-[11px] text-slate-500 border-t border-white/10">
                              {(sqlResult.rows || []).length} row(s){sqlResult.truncated ? ' (capped at 250)' : ''} · {sqlResult.elapsed_ms}ms
                            </p>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </>
              )}
            </>
          )}

          {/* ── Settings ── */}
          {activeSection === 'settings' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Chat Settings</h2>
                <p className="text-slate-400 text-sm">Configure Official Chat branding and appearance</p>
              </div>

              <div className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 max-w-xl">
                <form onSubmit={saveSettings} className="space-y-6">
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Chat Name</label>
                    <input
                      type="text"
                      value={settingsName}
                      onChange={(e) => setSettingsName(e.target.value)}
                      disabled={settingsLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      placeholder="JDLX Chat"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Logo URL</label>
                    <input
                      type="text"
                      value={settingsLogo}
                      onChange={(e) => setSettingsLogo(e.target.value)}
                      disabled={settingsLoading}
                      className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      placeholder="https://example.com/logo.png"
                    />
                  </div>
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Advertising · Android and web</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Start.io serves Android ads. The website can show a configured Monetag link.
                        Ads are limited to the mobile chat list and About page. Changes can take up to five
                        minutes to reach an open screen. Super-admin only.
                      </p>
                    </div>
                    {[
                      { label: 'Enable ads (master switch)', hint: 'Controls all Android and website ads.', value: settingsAdsEnabled, setter: setSettingsAdsEnabled },
                      { label: 'Banner ads', hint: 'Android banners and the website sponsored link.', value: settingsAdsBannerEnabled, setter: setSettingsAdsBannerEnabled },
                      { label: 'Native ads', hint: 'Themed sponsored card on the chat list (preferred format).', value: settingsAdsNativeEnabled, setter: setSettingsAdsNativeEnabled },
                    ].map((toggle) => (
                      <label key={toggle.label} className="flex items-start justify-between gap-4 cursor-pointer">
                        <span>
                          <span className="block text-sm font-semibold text-slate-200">{toggle.label}</span>
                          <span className="block text-xs text-slate-500 mt-0.5">{toggle.hint}</span>
                        </span>
                        <input
                          type="checkbox"
                          checked={toggle.value}
                          onChange={(e) => toggle.setter(e.target.checked)}
                          disabled={settingsLoading}
                          className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer"
                          aria-label={toggle.label}
                        />
                      </label>
                    ))}
                  </div>
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Access & app state</p>
                      <p className="text-xs text-slate-500 mt-1">Existing users are never signed out by these toggles.</p>
                    </div>
                    <label className="flex items-start justify-between gap-4 cursor-pointer">
                      <span>
                        <span className="block text-sm font-semibold text-slate-200">Allow new registrations</span>
                        <span className="block text-xs text-slate-500 mt-0.5">Off blocks new sign-ups (password + Google completion). Sign-in for existing users keeps working.</span>
                      </span>
                      <input type="checkbox" checked={settingsRegistrationEnabled} onChange={(e) => setSettingsRegistrationEnabled(e.target.checked)} disabled={settingsLoading} className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer" aria-label="Allow new registrations" />
                    </label>
                    <label className="flex items-start justify-between gap-4 cursor-pointer">
                      <span>
                        <span className="block text-sm font-semibold text-slate-200">Maintenance mode</span>
                        <span className="block text-xs text-slate-500 mt-0.5">Shows the maintenance screen and pauses regular chat API calls. This panel, health and legal/support pages stay reachable.</span>
                      </span>
                      <input type="checkbox" checked={settingsMaintenanceEnabled} onChange={(e) => setSettingsMaintenanceEnabled(e.target.checked)} disabled={settingsLoading} className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer" aria-label="Maintenance mode" />
                    </label>
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Maintenance message</label>
                      <input type="text" value={settingsMaintenanceMessage} onChange={(e) => setSettingsMaintenanceMessage(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="e.g. Back after a short upgrade." />
                    </div>
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-2">
                        <label className="block text-xs font-bold text-slate-400 uppercase tracking-wider">Public Support Email</label>
                        {settingsSupportEmail !== DEFAULT_SUPPORT_EMAIL && (
                          <button
                            type="button"
                            onClick={() => setSettingsSupportEmail(DEFAULT_SUPPORT_EMAIL)}
                            disabled={settingsLoading}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-amber-400 hover:text-amber-300 cursor-pointer"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>Use {DEFAULT_SUPPORT_EMAIL}</span>
                          </button>
                        )}
                      </div>
                      <input
                        type="email"
                        value={settingsSupportEmail}
                        onChange={(e) => setSettingsSupportEmail(e.target.value)}
                        disabled={settingsLoading}
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                        placeholder={DEFAULT_SUPPORT_EMAIL}
                      />
                      <p className="text-[11px] text-slate-500 mt-1.5">
                        Shown on Support Center, About, Delete Account, Privacy, Terms, Grievance &amp; Child Safety pages. Leave blank to restore {DEFAULT_SUPPORT_EMAIL}.
                      </p>
                    </div>
                  </div>
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Website ad placements</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Leave empty to keep the build defaults. The In-Page loader itself is build-gated
                        (MONETAG_INPAGE_PUSH_ENABLED on Vercel) — a zone here only takes effect when that switch is on.
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Direct Link URL (smartlink)</label>
                      <input type="text" value={settingsSmartlinkUrl} onChange={(e) => setSettingsSmartlinkUrl(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="https://uplcm.com/4/…" />
                    </div>
                    <div>
                      <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">In-Page Push zone ID</label>
                      <input type="text" value={settingsInpageZone} onChange={(e) => setSettingsInpageZone(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="12481770 (build default)" />
                    </div>
                  </div>
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Android APK release</p>
                      <p className="text-xs text-slate-500 mt-1">Overrides merge over the shipped release metadata; empty/0 keeps shipped values.</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Version name</label>
                        <input type="text" value={settingsApkVersionName} onChange={(e) => setSettingsApkVersionName(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="1.2.24" />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Version code</label>
                        <input type="number" min="0" value={settingsApkVersionCode} onChange={(e) => setSettingsApkVersionCode(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="27" />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Min supported code</label>
                        <input type="number" min="0" value={settingsApkMinVersionCode} onChange={(e) => setSettingsApkMinVersionCode(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="1" />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">APK download URL</label>
                        <input type="text" value={settingsApkDownloadUrl} onChange={(e) => setSettingsApkDownloadUrl(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" placeholder={IS_PLAY_BUILD ? 'Official HTTPS URL for direct Android distribution' : 'https://jdlx-chat.vercel.app/downloads/official-chat.apk'} />
                        <p className="text-[11px] text-slate-500 mt-1">Official JDLX host only (.apk or /api/chat/download/apk).</p>
                      </div>
                      <div className="col-span-2">
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">APK SHA-256 checksum (optional)</label>
                        <input type="text" value={settingsApkSha256} onChange={(e) => setSettingsApkSha256(e.target.value)} disabled={settingsLoading} maxLength={64} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-xs font-mono text-slate-100 focus:border-amber-500 focus:outline-none" placeholder="64 lowercase/uppercase hex characters (empty keeps shipped hash)" />
                      </div>
                    </div>
                    <label className="flex items-start justify-between gap-4 cursor-pointer">
                      <span>
                        <span className="block text-sm font-semibold text-slate-200">Force update</span>
                        <span className="block text-xs text-slate-500 mt-0.5">Older APK builds cannot dismiss the update prompt.</span>
                      </span>
                      <input type="checkbox" checked={settingsApkForceUpdate} onChange={(e) => setSettingsApkForceUpdate(e.target.checked)} disabled={settingsLoading} className="mt-0.5 h-5 w-5 shrink-0 accent-amber-500 cursor-pointer" aria-label="Force APK update" />
                    </label>
                  </div>
                  <div className="border-t border-white/10 pt-5 space-y-4">
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Sessions & limits</p>
                      <p className="text-xs text-slate-500 mt-1">New sign-ins/uploads only — live tokens keep their original expiry.</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Access token (hours)</label>
                        <input type="number" min="1" max="720" value={settingsAccessTtlHours} onChange={(e) => setSettingsAccessTtlHours(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                      </div>
                      <div>
                        <label className="block text-xs font-bold text-slate-400 mb-2 uppercase tracking-wider">Refresh / inactivity (days)</label>
                        <input type="number" min="1" max="365" value={settingsRefreshTtlDays} onChange={(e) => setSettingsRefreshTtlDays(e.target.value)} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-3 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                      </div>
                    </div>
                    <div>
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider mb-2">Upload cap per file (MB)</p>
                      <div className="grid grid-cols-3 gap-3">
                        {[
                          ['image', 'Images'], ['avatar', 'Avatars'], ['audio', 'Audio'], ['video', 'Video'], ['document', 'Docs'],
                        ].map(([kind, label]) => (
                          <div key={kind}>
                            <label className="block text-[11px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">{label}</label>
                            <input type="number" min="1" max="32" value={settingsMediaCaps[kind]} onChange={(e) => setSettingsMediaCaps((prev) => ({ ...prev, [kind]: e.target.value }))} disabled={settingsLoading} className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-3 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none" />
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={settingsLoading}
                    className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-bold text-sm py-3 rounded-xl transition-all active:scale-[0.98]"
                  >
                    {settingsLoading ? 'Saving…' : 'Save Settings'}
                  </button>
                </form>
              </div>

              <div className="bg-[#0f1114] border border-rose-500/25 rounded-2xl p-6 max-w-xl mt-6">
                <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <Shield className="w-4 h-4 text-rose-400 shrink-0" />
                      <h3 className="text-sm font-black text-white">Security Kill Switch · Chat Rate Limits</h3>
                    </div>
                    <p className="text-xs text-slate-400 mt-1">
                      Temporarily pauses non-auth chat/media throttles (5–60 min auto-expiry). Login lockouts, password checks, PIN lockouts, and admin step-up guards stay active.
                    </p>
                  </div>
                  <span
                    className={`px-2.5 py-1 rounded-full text-[10.5px] font-bold uppercase tracking-wider border shrink-0 ${
                      settingsRateLimitsDisabled
                        ? 'bg-rose-500/15 text-rose-300 border-rose-500/35'
                        : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                    }`}
                  >
                    {settingsRateLimitsDisabled
                      ? `Paused${settingsRateLimitsDisabledUntil ? ` until ${formatRateLimitUntil(settingsRateLimitsDisabledUntil)}` : ''}`
                      : 'Active (Protected)'}
                  </span>
                </div>

                {!isSuperAdmin ? (
                  <p className="text-xs text-slate-500">Super-admin role required to modify rate-limit protections.</p>
                ) : settingsRateLimitsDisabled ? (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={handleResumeRateLimits}
                      disabled={rateLimitActionSaving}
                      className="w-full py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-black text-xs font-black transition cursor-pointer"
                    >
                      {rateLimitActionSaving ? 'Restoring Rate Limits…' : 'Re-Enable Rate Limits Immediately'}
                    </button>
                  </div>
                ) : !showRateLimitStepUp ? (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        clearMessages()
                        setShowRateLimitStepUp(true)
                      }}
                      className="px-4 py-2.5 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-bold transition cursor-pointer"
                    >
                      Temporarily Pause Rate Limits (Step-Up Required)…
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handlePauseRateLimits} className="space-y-3 pt-3 border-t border-white/10">
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-200">
                      Confirm both duration and your super-admin password. Rate limits automatically resume when the timer expires.
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Auto-Resume Duration</label>
                      <select
                        value={rateLimitDisableMinutes}
                        onChange={(e) => setRateLimitDisableMinutes(Number(e.target.value))}
                        disabled={rateLimitActionSaving}
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                      >
                        <option value={5}>5 minutes</option>
                        <option value={15}>15 minutes (Recommended max)</option>
                        <option value={30}>30 minutes</option>
                        <option value={60}>60 minutes</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Type DISABLE RATE LIMITS</label>
                      <input
                        type="text"
                        value={rateLimitStepUpConfirm}
                        onChange={(e) => setRateLimitStepUpConfirm(e.target.value)}
                        disabled={rateLimitActionSaving}
                        placeholder="DISABLE RATE LIMITS"
                        autoComplete="off"
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm font-mono text-slate-100 focus:border-rose-500 focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-bold text-slate-400 mb-1.5 uppercase tracking-wider">Super-Admin Password</label>
                      <input
                        type="password"
                        value={rateLimitStepUpPassword}
                        onChange={(e) => setRateLimitStepUpPassword(e.target.value)}
                        disabled={rateLimitActionSaving}
                        placeholder="Re-enter your password"
                        autoComplete="current-password"
                        className="w-full bg-[#0a0c0f] border border-white/10 rounded-xl px-3.5 py-2.5 text-sm text-slate-100 focus:border-rose-500 focus:outline-none"
                      />
                    </div>
                    <div className="flex items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          setShowRateLimitStepUp(false)
                          setRateLimitStepUpPassword('')
                          setRateLimitStepUpConfirm('')
                        }}
                        disabled={rateLimitActionSaving}
                        className="flex-1 py-2.5 px-4 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          rateLimitActionSaving ||
                          String(rateLimitStepUpConfirm || '').trim().toUpperCase() !== 'DISABLE RATE LIMITS' ||
                          !rateLimitStepUpPassword
                        }
                        className="flex-1 py-2.5 px-4 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-40 text-white text-xs font-black cursor-pointer transition"
                      >
                        {rateLimitActionSaving ? 'Verifying…' : 'Confirm & Pause Limits'}
                      </button>
                    </div>
                  </form>
                )}
              </div>
            </>
          )}

          {/* ── Help & Support tickets ── */}
          {activeSection === 'support' && (
            <>
              <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="text-2xl font-black text-white mb-2">Help &amp; Support</h2>
                  <p className="text-slate-400 text-sm">
                    Grievances, urgent escalations, support replies, resolutions and appeals.
                  </p>
                </div>
                <button
                  onClick={loadSupportTickets}
                  disabled={supportLoading}
                  className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-60"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${supportLoading ? 'animate-spin' : ''}`} /> Refresh
                </button>
              </div>

              {canWriteSettings && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    saveSupportEmailOnly()
                  }}
                  className="bg-[#0f1114] border border-white/10 rounded-2xl p-5 mb-6"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3 mb-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-9 h-9 rounded-xl bg-amber-500/10 border border-amber-500/20 flex items-center justify-center text-amber-400 shrink-0 mt-0.5">
                        <Mail className="w-4 h-4" />
                      </div>
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-black text-white">Public Support &amp; Contact Email</h3>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                            {settingsSupportEmail || DEFAULT_SUPPORT_EMAIL}
                          </span>
                        </div>
                        <p className="text-xs text-slate-400 mt-0.5">
                          Updates Support Center, About, Delete Account, Privacy, Terms, Grievance &amp; Child Safety pages everywhere.
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2.5">
                    <input
                      type="email"
                      value={settingsSupportEmail}
                      onChange={(e) => setSettingsSupportEmail(e.target.value)}
                      disabled={supportEmailSaving || settingsLoading}
                      placeholder={DEFAULT_SUPPORT_EMAIL}
                      aria-label="Public Support Email"
                      className="flex-1 min-w-[220px] bg-[#0a0c0f] border border-white/10 rounded-xl px-4 py-2.5 text-sm text-slate-100 focus:border-amber-500 focus:outline-none"
                    />
                    {settingsSupportEmail !== DEFAULT_SUPPORT_EMAIL && (
                      <button
                        type="button"
                        onClick={() => saveSupportEmailOnly(DEFAULT_SUPPORT_EMAIL)}
                        disabled={supportEmailSaving || settingsLoading}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 text-xs font-bold text-slate-300 hover:text-white transition cursor-pointer disabled:opacity-50"
                        title={`Reset to ${DEFAULT_SUPPORT_EMAIL}`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                        <span>Reset</span>
                      </button>
                    )}
                    <button
                      type="submit"
                      disabled={supportEmailSaving || settingsLoading}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-black text-xs font-black transition cursor-pointer disabled:opacity-50"
                    >
                      {supportEmailSaving ? 'Saving…' : 'Save Email'}
                    </button>
                  </div>
                </form>
              )}

              <div className="grid grid-cols-2 md:grid-cols-4 gap-4 mb-6">
                {[
                  { label: 'Open', value: supportSummary.counts?.open ?? 0, icon: LifeBuoy, color: 'text-sky-400' },
                  { label: 'In Progress', value: supportSummary.counts?.in_progress ?? 0, icon: Clock, color: 'text-amber-400' },
                  { label: 'Urgent Open', value: supportSummary.urgent_open ?? 0, icon: AlertTriangle, color: 'text-rose-400' },
                  { label: 'Pending Appeals', value: supportSummary.pending_appeals ?? 0, icon: RefreshCw, color: 'text-violet-400' },
                ].map((card) => (
                  <div key={card.label} className="bg-[#0f1114] border border-white/10 rounded-2xl p-5">
                    <div className="flex items-center justify-between">
                      <div>
                        <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">{card.label}</p>
                        <p className="text-2xl font-black text-white mt-1">{card.value}</p>
                      </div>
                      <div className="w-9 h-9 rounded-xl flex items-center justify-center bg-white/5 border border-white/10">
                        <card.icon className={`w-4 h-4 ${card.color}`} />
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-2 mb-4">
                {[
                  { id: 'all', label: 'All' },
                  { id: 'open', label: 'Open' },
                  { id: 'in_progress', label: 'In progress' },
                  { id: 'resolved', label: 'Resolved' },
                  { id: 'closed', label: 'Closed' },
                  { id: 'appeals', label: 'Appeals' },
                ].map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setSupportStatus(tab.id)}
                    className={`px-3.5 py-2 text-xs font-bold rounded-xl border transition-all ${
                      supportStatus === tab.id
                        ? 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                        : 'border-transparent text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 mb-5">
                <div className="flex items-center gap-2 flex-1 min-w-[220px] px-3 py-2 rounded-xl bg-[#0f1114] border border-white/10">
                  <Search className="w-3.5 h-3.5 text-slate-500" />
                  <input
                    value={supportSearch}
                    onChange={(e) => setSupportSearch(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') loadSupportTickets() }}
                    placeholder="Search ticket ID, subject, email or username"
                    className="w-full bg-transparent text-sm text-white placeholder-slate-600 outline-none"
                  />
                </div>
                <select
                  value={supportPriority}
                  onChange={(e) => setSupportPriority(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#0f1114] border border-white/10 text-xs font-bold text-slate-300 outline-none"
                >
                  <option value="">All priorities</option>
                  <option value="urgent">Urgent</option>
                  <option value="normal">Normal</option>
                </select>
                <button
                  onClick={loadSupportTickets}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold"
                >
                  Search
                </button>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-5 gap-5">
                <div className="xl:col-span-2 bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
                    <span className="text-xs font-bold text-white uppercase tracking-wider">Tickets</span>
                    <span className="text-[10px] font-bold text-slate-500">{supportTickets.length} shown</span>
                  </div>
                  <div className="divide-y divide-white/5 max-h-[560px] overflow-y-auto">
                    {supportLoading && supportTickets.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-slate-500">Loading tickets…</p>
                    ) : supportTickets.length === 0 ? (
                      <p className="px-4 py-8 text-center text-xs text-slate-500">No tickets match these filters.</p>
                    ) : (
                      supportTickets.map((ticket) => (
                        <button
                          key={ticket.id}
                          onClick={() => openSupportTicket(ticket.id)}
                          className={`w-full text-left px-4 py-3 transition-colors ${
                            supportTicket?.id === ticket.id ? 'bg-amber-500/[0.07]' : 'hover:bg-white/[0.03]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-[10px] text-slate-500">{ticket.ticket_number}</span>
                            <div className="flex items-center gap-1.5">
                              {ticket.priority === 'urgent' && (
                                <span className="px-1.5 py-0.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-[9px] font-bold uppercase text-rose-400">Urgent</span>
                              )}
                              <span className={`px-1.5 py-0.5 rounded-full border text-[9px] font-bold uppercase ${
                                ticket.status === 'open'
                                  ? 'border-sky-500/30 bg-sky-500/10 text-sky-400'
                                  : ticket.status === 'in_progress'
                                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-400'
                                    : ticket.status === 'resolved'
                                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                                      : 'border-slate-500/30 bg-slate-500/10 text-slate-400'
                              }`}>
                                {ticket.status.replace('_', ' ')}
                              </span>
                            </div>
                          </div>
                          <p className="mt-1 text-sm font-semibold text-white truncate">{ticket.subject}</p>
                          <p className="mt-0.5 text-[10px] text-slate-500 truncate">
                            {ticket.user_username ? `@${ticket.user_username}` : ticket.contact_name || 'Public grievance'}
                            {' · '}{ticket.category.replace('_', ' ')}
                            {' · '}{formatDate(ticket.updated_at)}
                          </p>
                          {ticket.appeal_status === 'pending' && (
                            <p className="mt-1 text-[10px] font-bold text-violet-400">Appeal pending review</p>
                          )}
                        </button>
                      ))
                    )}
                  </div>
                </div>

                <div className="xl:col-span-3 bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                  {!supportTicket ? (
                    <div className="h-full min-h-[280px] flex flex-col items-center justify-center gap-2 p-8 text-center">
                      <LifeBuoy className="w-8 h-8 text-slate-600" />
                      <p className="text-sm font-bold text-slate-400">Select a ticket</p>
                      <p className="text-xs text-slate-500">Open a complaint to reply, resolve, or decide an appeal.</p>
                    </div>
                  ) : supportTicketLoading ? (
                    <p className="px-4 py-10 text-center text-xs text-slate-500">Loading ticket…</p>
                  ) : (
                    <>
                      <div className="px-5 py-4 border-b border-white/10">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[10px] text-slate-500">{supportTicket.ticket_number}</span>
                          <span className="text-[10px] font-bold text-slate-400 uppercase">{supportTicket.status.replace('_', ' ')}</span>
                          {supportTicket.priority === 'urgent' && (
                            <span className="px-1.5 py-0.5 rounded-full border border-rose-500/30 bg-rose-500/10 text-[9px] font-bold uppercase text-rose-400">Urgent</span>
                          )}
                          {supportTicket.appeal_status && (
                            <span className="px-1.5 py-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 text-[9px] font-bold uppercase text-violet-400">
                              Appeal {supportTicket.appeal_status}
                            </span>
                          )}
                        </div>
                        <h3 className="mt-1.5 text-base font-bold text-white">{supportTicket.subject}</h3>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {supportTicket.user_username
                            ? `@${supportTicket.user_username}${supportTicket.user_name ? ` · ${supportTicket.user_name}` : ''}`
                            : `${supportTicket.contact_name || 'Public user'}${supportTicket.contact_email ? ` · ${supportTicket.contact_email}` : ''}`}
                          {supportTicket.contact_phone ? ` · ${supportTicket.contact_phone}` : ''}
                          {' · '}{supportTicket.category.replace('_', ' ')}
                          {' · '}{formatDate(supportTicket.created_at)}
                        </p>
                        {resolveAdminMediaUrl(supportTicket.evidence_url) && (
                          <a
                            href={resolveAdminMediaUrl(supportTicket.evidence_url)}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-2 inline-flex items-center gap-1.5 text-[11px] font-bold text-amber-400 hover:text-amber-300"
                          >
                            <Paperclip className="w-3.5 h-3.5" /> View evidence
                          </a>
                        )}
                      </div>

                      <div className="px-5 py-4 space-y-2.5 max-h-[300px] overflow-y-auto">
                        {(supportTicket.messages || []).map((message) => {
                          if (message.sender_type === 'system') {
                            return (
                              <p key={message.id} className="text-center text-[10px] text-slate-500">
                                {message.message}
                              </p>
                            )
                          }
                          const isSupport = message.sender_type === 'support'
                          return (
                            <div
                              key={message.id}
                              className={`rounded-xl border px-3 py-2 ${
                                isSupport
                                  ? 'border-emerald-500/20 bg-emerald-500/[0.06]'
                                  : 'border-white/10 bg-white/[0.03]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-2">
                                <span className={`text-[9.5px] font-bold uppercase tracking-wide ${isSupport ? 'text-emerald-400' : 'text-slate-400'}`}>
                                  {isSupport ? 'JDLX Support' : message.sender_name || 'User'}
                                </span>
                                <span className="text-[9px] text-slate-500">{formatDate(message.created_at)}</span>
                              </div>
                              <p className="mt-1 whitespace-pre-wrap text-xs text-slate-200 leading-relaxed">{message.message}</p>
                            </div>
                          )
                        })}
                      </div>

                      {supportTicket.resolution_note && (
                        <div className="mx-5 mb-3 rounded-xl border border-emerald-500/20 bg-emerald-500/[0.06] px-3 py-2">
                          <p className="text-[9.5px] font-bold uppercase text-emerald-400">Resolution</p>
                          <p className="mt-0.5 text-xs text-slate-200 whitespace-pre-wrap">{supportTicket.resolution_note}</p>
                        </div>
                      )}

                      <div className="px-5 py-4 border-t border-white/10 space-y-3">
                        <textarea
                          value={supportReply}
                          onChange={(e) => setSupportReply(e.target.value)}
                          rows={2}
                          maxLength={4000}
                          placeholder="Reply to the user…"
                          className="w-full rounded-xl bg-[#14171b] border border-white/10 px-3 py-2 text-xs text-white placeholder-slate-600 outline-none focus:border-amber-500/50"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            onClick={handleSupportReply}
                            disabled={supportSaving || !supportReply.trim()}
                            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-black text-xs font-bold disabled:opacity-50"
                          >
                            <Send className="w-3.5 h-3.5" /> Send reply
                          </button>
                          {supportTicket.status !== 'in_progress' && (
                            <button
                              onClick={() => handleSupportUpdate({ status: 'in_progress' })}
                              disabled={supportSaving}
                              className="px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-50"
                            >
                              Mark in progress
                            </button>
                          )}
                          <button
                            onClick={() => handleSupportUpdate({ status: 'resolved', resolution_note: supportResolutionNote.trim() || undefined })}
                            disabled={supportSaving}
                            className="px-3 py-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs font-bold text-emerald-400 hover:bg-emerald-500/20 disabled:opacity-50"
                          >
                            Resolve
                          </button>
                          <button
                            onClick={() => handleSupportUpdate({ status: 'closed' })}
                            disabled={supportSaving}
                            className="px-3 py-2 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-400 hover:bg-rose-500/20 disabled:opacity-50"
                          >
                            Close
                          </button>
                          <button
                            onClick={() => handleSupportUpdate({ priority: supportTicket.priority === 'urgent' ? 'normal' : 'urgent' })}
                            disabled={supportSaving}
                            className="px-3 py-2 rounded-xl border border-white/10 bg-white/5 text-xs font-bold text-slate-300 hover:text-white disabled:opacity-50"
                          >
                            {supportTicket.priority === 'urgent' ? 'Remove urgent' : 'Mark urgent'}
                          </button>
                        </div>
                        <input
                          value={supportResolutionNote}
                          onChange={(e) => setSupportResolutionNote(e.target.value)}
                          maxLength={2000}
                          placeholder="Resolution note shown to the user (optional)"
                          className="w-full rounded-xl bg-[#14171b] border border-white/10 px-3 py-2 text-xs text-white placeholder-slate-600 outline-none focus:border-emerald-500/50"
                        />
                        {supportTicket.appeal_status === 'pending' && (
                          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-violet-500/20 bg-violet-500/[0.06] px-3 py-2.5">
                            <span className="text-[11px] font-bold text-violet-300">Appeal pending</span>
                            <button
                              onClick={() => handleSupportUpdate({ appeal_decision: 'accepted' })}
                              disabled={supportSaving}
                              className="px-3 py-1.5 rounded-lg bg-violet-500/20 text-[11px] font-bold text-violet-300 hover:bg-violet-500/30 disabled:opacity-50"
                            >
                              Accept appeal
                            </button>
                            <button
                              onClick={() => handleSupportUpdate({ appeal_decision: 'rejected' })}
                              disabled={supportSaving}
                              className="px-3 py-1.5 rounded-lg bg-white/5 text-[11px] font-bold text-slate-300 hover:text-white disabled:opacity-50"
                            >
                              Reject appeal
                            </button>
                          </div>
                        )}
                      </div>
                    </>
                  )}
                </div>
              </div>
            </>
          )}

          {/* ── Flow Health ── */}
          {activeSection === 'flows' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Flow Health Monitor</h2>
                <p className="text-slate-400 text-sm">
                  See which JDLX Chat flows are enabled, active, or broken — so you can tell
                  whether a user is facing a problem in any specific flow.
                </p>
              </div>

              {/* Overall health banner */}
              {flowHealth && (
                <div className="mb-8 p-4 rounded-2xl border flex items-center gap-4">
                  <div className={`w-2 h-2 rounded-full ${flowHealth.overall === 'healthy' ? 'bg-emerald-500' : flowHealth.overall === 'degraded' ? 'bg-amber-500' : 'bg-rose-500'}`} />
                  <div>
                    <p className="font-bold text-white text-sm">System Flows: {flowHealth.overall}</p>
                    <p className="text-xs text-slate-300">
                      {flowHealth.totals.workingCount} working ·
                      {flowHealth.totals.idleCount} idle ·
                      {flowHealth.totals.lowCount} low activity ·
                      {flowHealth.totals.disabledCount} disabled
                    </p>
                  </div>
                  <button
                    onClick={() => { loadFeatureFlags(); loadInnovationAnalytics(); loadAdminReconnect() }}
                    className="ml-auto text-xs font-bold text-amber-400 hover:text-amber-300"
                  >
                    Refresh
                  </button>
                </div>
              )}

              <section className="mb-8 rounded-2xl border border-white/10 bg-[#0f1114] p-5">
                <h3 className="font-bold text-white">Vibe social features</h3>
                <p className="mt-1 text-xs text-slate-400">Only tracks with matching grants in License Verification are eligible. YouTube playback controls whether published, verified YouTube tracks appear in Vibe. Vibe Together requires Listen Together. Synced lyrics also require approved timed text.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  {Object.entries({ share: 'Chat sharing', profile: 'Profile song', mood: 'Mood song',
                    listen: 'Listen Together', status: 'Music status', chat_listen: 'Vibe Together',
                    lyrics: 'Synced lyrics', youtube: 'YouTube playback' }).map(([use, label]) => {
                    const key = 'music_' + use
                    return <button key={key} disabled={featureFlagsLoading || !(key in featureFlags)}
                      className="rounded-xl border border-white/15 px-3 py-2 text-xs font-bold text-white aria-pressed:bg-amber-400 aria-pressed:text-black"
                      aria-pressed={!!featureFlags[key]} onClick={() => toggleFeatureFlag(key, !!featureFlags[key])}>
                      {label} · {featureFlags[key] ? 'ON' : 'OFF'}
                    </button>
                  })}
                </div>
              </section>
              {/* Flow cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-8">
                {flowHealth ? flowHealth.flows.map((f) => {
                  const statusConfig = {
                    working: { label: 'Working', color: 'text-emerald-600', bg: 'bg-emerald-500/10 border-emerald-500/30' },
                    disabled: { label: 'Disabled', color: 'text-slate-600', bg: 'bg-slate-500/10 border-slate-500/30' },
                    idle: { label: 'Idle (no usage)', color: 'text-amber-600', bg: 'bg-amber-500/10 border-amber-500/30' },
                    low_activity: { label: 'Low Activity', color: 'text-amber-600', bg: 'bg-amber-500/10 border-amber-500/30' },
                  }
                  const cfg = statusConfig[f.status]
                  const iconByCategory = {
                    Connection: '🔌', Social: '👥', Safety: '🛡️', Messaging: '💬',
                    Media: '📁', Privacy: '👻', Access: '🚪',
                  }
                  return (
                    <div key={f.key} className={`bg-[#0f1114] border border-white/10 rounded-2xl p-6 ${f.enabled ? '' : 'opacity-60'}`}>
                      <div className="flex items-center justify-between mb-4">
                        <div className="w-10 h-10 rounded-xl flex items-center justify-center bg-white/5 border border-white/10">
                          <span className="text-lg">{iconByCategory[f.category] || '⚡'}</span>
                        </div>
                        <button
                          onClick={() => toggleFeatureFlag(f.key, f.enabled)}
                          className={`px-2 py-1 rounded text-xs font-bold transition-colors ${f.enabled ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/40' : 'bg-rose-500/20 text-rose-400 border border-rose-500/30 hover:bg-rose-500/40'}`}
                          disabled={featureFlagsLoading}
                        >
                          {f.enabled ? 'ON' : 'OFF'}
                        </button>
                      </div>
                      <div className="mb-2">
                        <p className="text-sm font-bold text-white">{f.label}</p>
                        <p className="text-xs text-slate-500">{f.category}</p>
                      </div>
                      <div className={`px-2.5 py-1 rounded-full text-xs font-bold mb-4 ${cfg.bg}`}>
                        {cfg.label}
                      </div>
                      <div className="flex items-center justify-between text-xs text-slate-400 mb-2">
                        <span>Usage events</span>
                        <span className="font-mono font-bold text-white">{f.hits}</span>
                      </div>
                      <div className="w-full bg-slate-700/30 h-1.5 rounded-full overflow-hidden">
                        <div
                          className="h-full"
                          style={{
                            width: `${f.enabled ? Math.min(100, Math.max(0, (f.hits / 50) * 100)) : 0}%`,
                            backgroundColor: f.enabled ? (f.status === 'working' ? '#22c55e' : '#f59e0b') : '#64748b',
                          }}
                        />
                      </div>
                      {!f.enabled && (
                        <p className="text-xs text-rose-500 mt-2">Flow is turned off — users cannot use this feature.</p>
                      )}
                      {f.enabled && f.status === 'idle' && (
                        <p className="text-xs text-amber-500 mt-2">Flow is on but no user activity recorded recently.</p>
                      )}
                      {f.enabled && f.status === 'low_activity' && (
                        <p className="text-xs text-amber-500 mt-2">Flow is on but usage is very low.</p>
                      )}
                    </div>
                  )
                }) : (
                  Array.from({ length: 8 }).map((_, i) => (
                    <div key={i} className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 animate-pulse">
                      <div className="h-4 bg-slate-700/30 rounded mb-4"></div>
                      <div className="h-3 bg-slate-700/30 rounded w-3/4 mb-2"></div>
                      <div className="h-3 bg-slate-700/30 rounded w-1/2"></div>
                    </div>
                  ))
                )}
              </div>

              {/* JDLX Reconnect Admin Control */}
              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden mb-8">
                <div className="p-4 sm:p-5 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white flex items-center gap-2">
                      <Sparkles className="w-4 h-4 text-amber-400" />
                      <span>JDLX Reconnect Control</span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                          reconnectAdminConfig.locked
                            ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                            : 'bg-white/5 text-slate-300 border-white/10'
                        }`}
                      >
                        {reconnectAdminConfig.locked ? 'Locked for Users (Admin Only)' : 'User Customizations Allowed'}
                      </span>
                    </h3>
                    <p className="text-xs text-slate-400 mt-1">
                      Full admin control over JDLX Reconnect reminders, schedules, copy language, privacy and manual sweeps.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={loadAdminReconnect}
                      disabled={reconnectAdminLoading || reconnectAdminSaving}
                      className="px-3 py-1.5 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-bold text-slate-200 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${reconnectAdminLoading ? 'animate-spin' : ''}`} />
                      Reload
                    </button>
                    <button
                      type="button"
                      onClick={handleRunAdminReconnectSweep}
                      disabled={reconnectAdminRunning || reconnectAdminLoading || !reconnectAdminConfig.enabled}
                      className="px-3 py-1.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 text-xs font-bold text-emerald-300 flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send className="w-3.5 h-3.5" />
                      {reconnectAdminRunning
                        ? reconnectSweepProgress && reconnectSweepProgress.processed > 0
                          ? `Running… (${reconnectSweepProgress.processed})`
                          : 'Running…'
                        : 'Run Reconnect Sweep'}
                    </button>
                  </div>
                </div>

                <form onSubmit={handleSaveAdminReconnect} className="p-4 sm:p-5 space-y-5">
                  {reconnectAdminError && (
                    <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-300">
                      {reconnectAdminError}
                    </div>
                  )}

                  {/* Stats summary */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="rounded-xl bg-[#0a0c0f] border border-white/10 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-400">Deliveries Sent</div>
                      <div className="text-lg font-black text-white tabular-nums mt-0.5">
                        {reconnectAdminConfig.stats?.deliveries_total ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#0a0c0f] border border-white/10 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-400">Enabled Users</div>
                      <div className="text-lg font-black text-white tabular-nums mt-0.5">
                        {reconnectAdminConfig.stats?.active_users ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#0a0c0f] border border-white/10 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-400">Snoozed Chats</div>
                      <div className="text-lg font-black text-white tabular-nums mt-0.5">
                        {reconnectAdminConfig.stats?.snoozed_rooms ?? 0}
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#0a0c0f] border border-white/10 px-3.5 py-2.5">
                      <div className="text-[11px] text-slate-400">Muted Chats</div>
                      <div className="text-lg font-black text-white tabular-nums mt-0.5">
                        {reconnectAdminConfig.stats?.muted_rooms ?? 0}
                      </div>
                    </div>
                  </div>

                  {/* Master toggles */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0a0c0f] border border-white/10 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(reconnectAdminConfig.enabled)}
                        onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, enabled: e.target.checked }))}
                        className="mt-1 accent-amber-400"
                      />
                      <div>
                        <div className="text-xs font-bold text-white">Enable JDLX Reconnect</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Master switch controlling Reconnect prompts and scheduled notifications.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0a0c0f] border border-white/10 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(reconnectAdminConfig.locked)}
                        onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, locked: e.target.checked }))}
                        className="mt-1 accent-amber-400"
                      />
                      <div>
                        <div className="text-xs font-bold text-white flex items-center gap-1.5">
                          <Lock className="w-3.5 h-3.5 text-amber-400" />
                          Lock User Settings
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Blocks per-user settings changes (403) and applies Admin rules globally.
                        </div>
                      </div>
                    </label>

                    <label className="flex items-start gap-3 p-3.5 rounded-xl bg-[#0a0c0f] border border-white/10 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(reconnectAdminConfig.lock_screen_privacy)}
                        onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, lock_screen_privacy: e.target.checked }))}
                        className="mt-1 accent-amber-400"
                      />
                      <div>
                        <div className="text-xs font-bold text-white">Hide Names on Lock Screen</div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          Uses generic push titles so friend names are hidden on locked screens.
                        </div>
                      </div>
                    </label>
                  </div>

                  {/* Schedule, milestones & language */}
                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <span className="block text-xs font-bold text-slate-300 mb-2">Inactivity Milestones</span>
                      <div className="flex flex-wrap gap-2">
                        {[7, 15, 30].map((day) => {
                          const active = (reconnectAdminConfig.milestones || []).includes(day)
                          return (
                            <button
                              key={day}
                              type="button"
                              onClick={() => {
                                setReconnectAdminConfig((p) => {
                                  const curr = Array.isArray(p.milestones) ? p.milestones : [7]
                                  const exists = curr.includes(day)
                                  const next = exists ? curr.filter((d) => d !== day) : [...curr, day].sort((a, b) => a - b)
                                  return { ...p, milestones: next }
                                })
                              }}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                                active
                                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                                  : 'bg-[#0a0c0f] text-slate-400 border-white/10 hover:text-white'
                              }`}
                            >
                              {day} days
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-2" htmlFor="reconnect-admin-lang">
                        Reminder Tone / Language
                      </label>
                      <select
                        id="reconnect-admin-lang"
                        value={reconnectAdminConfig.reminder_language || 'mixed'}
                        onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, reminder_language: e.target.value }))}
                        className="w-full rounded-xl bg-[#0a0c0f] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-amber-500/50"
                      >
                        <option value="mixed">Mixed (English + Hinglish)</option>
                        <option value="hinglish">Hinglish Only</option>
                        <option value="english">English Only</option>
                      </select>
                    </div>

                    <div>
                      <span className="block text-xs font-bold text-slate-300 mb-2">Quiet Hours (Local)</span>
                      <div className="flex items-center gap-2">
                        <input
                          type="time"
                          aria-label="Quiet hours start"
                          value={reconnectAdminConfig.quiet_start || '22:00'}
                          onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, quiet_start: e.target.value }))}
                          className="w-full rounded-xl bg-[#0a0c0f] border border-white/10 px-2.5 py-2 text-xs text-white outline-none focus:border-amber-500/50"
                        />
                        <span className="text-xs text-slate-500">to</span>
                        <input
                          type="time"
                          aria-label="Quiet hours end"
                          value={reconnectAdminConfig.quiet_end || '08:00'}
                          onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, quiet_end: e.target.value }))}
                          className="w-full rounded-xl bg-[#0a0c0f] border border-white/10 px-2.5 py-2 text-xs text-white outline-none focus:border-amber-500/50"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-300 mb-2" htmlFor="reconnect-admin-tz">
                        Schedule Timezone
                      </label>
                      <input
                        id="reconnect-admin-tz"
                        type="text"
                        value={reconnectAdminConfig.timezone || 'Asia/Kolkata'}
                        onChange={(e) => setReconnectAdminConfig((p) => ({ ...p, timezone: e.target.value }))}
                        placeholder="Asia/Kolkata"
                        className="w-full rounded-xl bg-[#0a0c0f] border border-white/10 px-3 py-2 text-xs text-white outline-none focus:border-amber-500/50"
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-end gap-3 pt-1">
                    <button
                      type="submit"
                      disabled={reconnectAdminSaving || reconnectAdminLoading}
                      className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black hover:brightness-105 disabled:opacity-50"
                    >
                      {reconnectAdminSaving ? 'Saving Policy…' : 'Save Reconnect Policy'}
                    </button>
                  </div>
                </form>
              </div>

              {/* Analytics detail table */}
              <div className="bg-[#0f1114] border border-white/10 rounded-2xl overflow-hidden">
                <div className="p-4 border-b border-white/10 flex items-center justify-between">
                  <h3 className="text-sm font-bold text-white">Feature Usage Analytics</h3>
                  <span className="text-xs text-slate-500">
                    {innovationAnalytics.length} metric rows · aggregated per feature / event / platform
                  </span>
                </div>
                {analyticsLoading ? (
                  <div className="h-64 flex items-center justify-center text-slate-500">Loading analytics…</div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Feature</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Event</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Platform</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Count</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Enabled</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/10">
                         {innovationAnalytics.map((m) => {
                           const enabled = !!featureFlags[m.feature_key]
                           return (
                           <tr key={`${m.feature_key}-${m.event_name}-${m.platform}`} className="hover:bg-white/5 transition-colors">
                             <td className="px-6 py-3">
                               <span className="text-sm text-slate-300">{m.feature_key}</span>
                               <div className="text-xs text-slate-500">{enabled ? 'Enabled' : 'Disabled'}</div>
                             </td>
                             <td className="px-6 py-3 text-sm text-slate-300">{m.event_name}</td>
                             <td className="px-6 py-3 text-sm text-slate-300 font-mono">{m.platform}</td>
                             <td className="px-6 py-3 text-right">
                               <span className={`font-mono text-xs ${Number(m.total_count || 0) > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                                 {m.total_count || 0}
                               </span>
                             </td>
                             <td className="px-6 py-3 text-right">
                               <span className={`px-2 py-0.5 rounded text-xs font-bold ${enabled ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-400 border border-rose-500/30'}`}>
                                 {enabled ? 'ON' : 'OFF'}
                               </span>
                             </td>
                           </tr>
                           )
                         })}
                        {innovationAnalytics.length === 0 && (
                          <tr>
                            <td colSpan="5" className="px-6 py-12 text-center text-slate-500">
                              No analytics data yet
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>

              {/* User problem indicators */}
              <div className="mt-8 bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                <h3 className="text-sm font-bold text-white mb-4">User Problem Detection</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Unresolved Security Events</p>
                    <p className="text-2xl font-black text-white">{securityStats?.unresolved_alerts ?? '--'}</p>
                    <p className="text-xs text-slate-500 mt-1">Alerts that need admin attention</p>
                  </div>
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Failed Logins (24h)</p>
                    <p className="text-2xl font-black text-white">{securityStats?.failed_logins_today ?? '--'}</p>
                    <p className="text-xs text-slate-500 mt-1">Possible brute force or user lockout</p>
                  </div>
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Blocked Users</p>
                    <p className="text-2xl font-black text-white">{securityStats?.blocked_users ?? '--'}</p>
                    <p className="text-xs text-slate-500 mt-1">Users currently blocked from chat</p>
                  </div>
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Rate Limit Keys</p>
                    <p className="text-2xl font-black text-white">{sysOverview?.stats?.rate_limit_keys ?? rateLimits.length}</p>
                    <p className="text-xs text-slate-500 mt-1">Users/API hitting rate limits</p>
                  </div>
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Disabled Flows</p>
                    <p className="text-2xl font-black text-white">{flowHealth ? flowHealth.totals.disabledCount : '--'}</p>
                    <p className="text-xs text-slate-500 mt-1">Feature flags turned off</p>
                  </div>
                  <div className="p-4 rounded-xl border border-white/10">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-2">Idle Flows</p>
                    <p className="text-2xl font-black text-white">{flowHealth ? flowHealth.totals.idleCount : '--'}</p>
                    <p className="text-xs text-slate-500 mt-1">Enabled but no usage</p>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* ── User Feedback Inbox ── */}
          {activeSection === 'feedback' && (
            <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400">Loading Feedback…</div>}>
              <FeedbackAdminSection
                onNotify={(kind, msg) => {
                  if (kind === 'error') { setError(msg); setSuccess('') }
                  else { setSuccess(msg); setError('') }
                }}
              />
            </Suspense>
          )}

          {/* ── JDLX Vibe (standalone workspace) ── */}
          {isVibeMode && (
            <div className="mx-auto w-full max-w-7xl">
              <Suspense fallback={<div className="p-8 text-center text-xs text-slate-400">Loading JDLX Vibe Admin…</div>}>
                <VibeAdminSection />
              </Suspense>
            </div>
          )}

          {activeSection === 'services' && (
            <>
              <div className="mb-6">
                <h2 className="text-2xl font-black text-white mb-2">Connected Services</h2>
                <p className="text-slate-400 text-sm">
                  Every service JDLX Chat depends on — frontend, backend, database, ads, push, calling and more.
                  Status is probed live from the backend; quota and usage numbers live on each provider dashboard (linked per card).
                </p>
              </div>

              <div className="mb-8 p-4 rounded-2xl border border-white/10 bg-[#0f1114] flex flex-wrap items-center gap-4">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${servicesData && servicesData.summary?.down > 0 ? 'bg-rose-500' : servicesData && servicesData.summary?.warning > 0 ? 'bg-amber-500' : 'bg-emerald-500'}`} />
                  <div>
                    <p className="font-bold text-white text-sm">
                      {servicesData
                        ? `${servicesData.summary?.up ?? 0} up · ${servicesData.summary?.warning ?? 0} warning · ${servicesData.summary?.down ?? 0} down · ${servicesData.summary?.unknown ?? 0} unknown`
                        : servicesLoading ? 'Checking services…' : 'Not checked yet'}
                    </p>
                    <p className="text-xs text-slate-500">
                      {servicesData?.checkedAt ? `Last checked ${new Date(servicesData.checkedAt).toLocaleString()}` : 'Refreshes every minute while this tab is open'}
                    </p>
                  </div>
                </div>
                <button
                  onClick={loadServices}
                  disabled={servicesLoading}
                  className="ml-auto inline-flex items-center gap-1.5 text-xs font-bold text-amber-400 hover:text-amber-300 disabled:opacity-50"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${servicesLoading ? 'animate-spin' : ''}`} /> Refresh now
                </button>
              </div>

              {servicesError && (
                <div className="mb-6 p-4 rounded-2xl border border-rose-500/30 bg-rose-500/10 text-sm text-rose-300">{servicesError}</div>
              )}

              {!servicesData && !servicesError ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                  {Array.from({ length: 6 }).map((_, i) => (
                    <div key={i} className="bg-[#0f1114] border border-white/10 rounded-2xl p-6 animate-pulse">
                      <div className="h-4 bg-slate-700/30 rounded mb-4"></div>
                      <div className="h-3 bg-slate-700/30 rounded w-3/4 mb-2"></div>
                      <div className="h-3 bg-slate-700/30 rounded w-1/2"></div>
                    </div>
                  ))}
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6 mb-8">
                    {(servicesData?.services || []).map((svc) => {
                      const badge = {
                        up: { label: 'Up', cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30', dot: 'bg-emerald-500' },
                        down: { label: 'Down', cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30', dot: 'bg-rose-500' },
                        warning: { label: 'Warning', cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30', dot: 'bg-amber-500' },
                        unknown: { label: 'Unknown', cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', dot: 'bg-slate-500' },
                      }[svc.status] || { label: svc.status, cls: 'bg-slate-500/15 text-slate-400 border-slate-500/30', dot: 'bg-slate-500' }
                      return (
                        <div key={svc.id} className="bg-[#0f1114] border border-white/10 rounded-2xl p-6">
                          <div className="flex items-start justify-between gap-3 mb-3">
                            <div className="min-w-0">
                              <p className="text-sm font-bold text-white truncate">{svc.name}</p>
                              <p className="text-xs text-slate-500">{svc.provider}</p>
                            </div>
                            <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs font-bold shrink-0 ${badge.cls}`}>
                              <span className={`w-1.5 h-1.5 rounded-full ${badge.dot}`} />{badge.label}
                            </span>
                          </div>
                          <p className="text-xs text-slate-400 leading-relaxed mb-3">{svc.purpose}</p>
                          <div className="text-xs space-y-1 mb-4">
                            <p className="text-slate-300">{svc.detail}{svc.latencyMs != null ? ` · ${svc.latencyMs} ms` : ''}</p>
                            {svc.url && (
                              <p className="truncate">
                                <a href={svc.url} target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:text-sky-300 underline underline-offset-2 break-all">{svc.url}</a>
                              </p>
                            )}
                          </div>
                          <div className="mb-4">
                            <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500 mb-1.5">Limits & usage</p>
                            <ul className="space-y-1">
                              {(svc.limits || []).map((limit, i) => (
                                <li key={i} className="text-xs text-slate-400 leading-relaxed">• {limit}</li>
                              ))}
                            </ul>
                          </div>
                          <p className="text-xs text-amber-200/80 leading-relaxed mb-4">{svc.upgrade}</p>
                          {svc.dashboardUrl && (
                            <a
                              href={svc.dashboardUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs font-bold text-amber-400 hover:bg-white/10 transition-colors"
                            >
                              <Globe className="w-3.5 h-3.5" /> Open dashboard
                            </a>
                          )}
                        </div>
                      )
                    })}
                  </div>
                  <p className="text-xs text-slate-500">{servicesData?.note}</p>
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  )
}
