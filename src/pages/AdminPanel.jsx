import { useState, useEffect, useCallback } from 'react'
import {
  Shield,
  Users,
  MessageCircle,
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
  Database,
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
} from '../utils/adminApi'
import { isCapacitorNative } from '../config'
import { registerNativeBackHandler } from '../utils/nativeBackHandler'

const SECTIONS = [
  { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
  { id: 'rooms', label: 'Chats', icon: MessageCircle },
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'broadcast', label: 'Broadcast', icon: Activity },
  { id: 'support', label: 'Support', icon: LifeBuoy },
  { id: 'flows', label: 'Flow Health', icon: Activity },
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
  if (sectionId === 'settings') return SETTINGS_ROLES.has(role)
  if (sectionId === 'broadcast') return BROADCAST_ROLES.has(role)
  if (sectionId === 'flows') return FLOWS_ROLES.has(role)
  if (sectionId === 'support') return SUPPORT_ROLES.has(role)
  return true
}

export default function AdminPanel() {
  const [isAuthenticated, setIsAuthenticated] = useState(false)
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
  // Start.io ads toggles (default OFF/fail-closed; enabling requires a
  // super-admin — the backend rejects config writes from other roles).
  const [settingsAdsEnabled, setSettingsAdsEnabled] = useState(false)
  const [settingsAdsBannerEnabled, setSettingsAdsBannerEnabled] = useState(false)
  const [settingsAdsNativeEnabled, setSettingsAdsNativeEnabled] = useState(false)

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

  const [activeSection, setActiveSection] = useState('dashboard')
  const [adminRole, setAdminRole] = useState(() => getAdminRole())

  useEffect(() => {
    if (!isCapacitorNative()) return undefined
    if (activeSection !== 'rooms' || !selectedRoom) return undefined
    return registerNativeBackHandler(() => {
      setSelectedRoom(null)
      setRoomMessages([])
      return true
    })
  }, [activeSection, selectedRoom])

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

  const openRoom = async (room) => {
    setSelectedRoom(room)
    setRoomMessages([])
    setRoomMessagesLoading(true)
    try {
      const result = await getAdminRoomMessages(room.id)
      if (result.success) {
        setRoomMessages(result.data?.messages || [])
        const roomData = result.data?.room || room
        setSelectedRoom(roomData)
      } else {
        setError(result.error || 'Failed to load messages')
      }
    } catch (err) {
      setError(err.message || 'Failed to load messages')
    } finally {
      setRoomMessagesLoading(false)
    }
  }

  const closeRoom = () => {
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
          setSelectedRoom(result.data || selectedRoom)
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
    setBroadcastLoading(true)
    clearMessages()
    try {
      const result = await postAdminBroadcast({ title: broadcastTitle.trim(), message: broadcastMessage.trim() })
      if (result.success) {
        setSuccess('Broadcast sent')
        setBroadcastTitle('')
        setBroadcastMessage('')
        loadBroadcastHistory()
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
    if (activeSection === 'broadcast') loadBroadcastHistory()
  }, [activeSection])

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
      } else {
        setError(result.error || 'Failed to load settings')
      }
    } catch (err) {
      setError(err.message || 'Failed to load settings')
    } finally {
      setSettingsLoading(false)
    }
  }

  const saveSettings = async (e) => {
    e.preventDefault()
    setSettingsLoading(true)
    clearMessages()
    try {
      const result = await updateAdminSettings({
        officialChatLogo: settingsLogo,
        officialChatName: settingsName,
        adsEnabled: settingsAdsEnabled,
        adsBannerEnabled: settingsAdsBannerEnabled,
        adsNativeEnabled: settingsAdsNativeEnabled,
      })
      if (result.success) {
        setSuccess('Settings saved')
        setSettings({
          official_chat_logo: settingsLogo,
          official_chat_name: settingsName,
          ads_enabled: settingsAdsEnabled ? 'true' : 'false',
          ads_banner_enabled: settingsAdsBannerEnabled ? 'true' : 'false',
          ads_native_enabled: settingsAdsNativeEnabled ? 'true' : 'false',
        })
      } else {
        setError(result.error || 'Failed to save settings')
      }
    } catch (err) {
      setError(err.message || 'Failed to save settings')
    } finally {
      setSettingsLoading(false)
    }
  }

  // ── Flow Health ──

  const loadFeatureFlags = async () => {
    setFeatureFlagsLoading(true)
    try {
      const result = await getAdminFeatureFlags()
      if (result.success) setFeatureFlags(result.data || {})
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
      if (result.success) setInnovationAnalytics(result.data || [])
      else setError(result.error || 'Failed to load analytics')
    } catch (err) {
      setError(err.message || 'Failed to load analytics')
    } finally {
      setAnalyticsLoading(false)
    }
  }

  const computeFlowHealth = useCallback(() => {
    const flags = featureFlags || {}
    const metrics = innovationAnalytics || []

    const flowList = [
      { key: 'reconnect_mvp', label: 'JDLX Reconnect', category: 'Connection' },
      { key: 'mood_connect', label: 'Mood Connect', category: 'Social' },
      { key: 'privacy_shield', label: 'Privacy Shield', category: 'Safety' },
      { key: 'secret_capsule', label: 'Secret Capsule', category: 'Messaging' },
      { key: 'our_memories', label: 'Our Memories', category: 'Media' },
      { key: 'ghost_mode', label: 'Ghost Mode', category: 'Privacy' },
      { key: 'status_stories', label: 'Status Stories', category: 'Social' },
      { key: 'platform_gate', label: 'Platform Gate', category: 'Access' },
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
      } else {
        setError(result.error || 'Failed to update feature flag')
      }
    } catch (err) {
      setError(err.message || 'Failed to update feature flag')
    }
  }

  useEffect(() => {
    if (activeSection === 'settings') loadSettings()
  }, [activeSection])

  useEffect(() => {
    if (activeSection === 'flows') {
      loadFeatureFlags()
      loadInnovationAnalytics()
    }
  }, [activeSection])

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
      <div className="min-h-screen bg-[#0f1114] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white/5 border border-white/10 rounded-3xl p-8 backdrop-blur-md shadow-2xl">
          <div className="flex items-center gap-2 mb-6">
            <Shield className="w-7 h-7 text-amber-500" />
            <h1 className="text-2xl font-black text-white tracking-tight">JDLX Admin</h1>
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
    <div className="min-h-screen bg-[#0a0c0f] text-slate-100">
      {/* Top bar */}
      <header className="border-b border-white/10 bg-[#0f1114]/80 backdrop-blur sticky top-0 z-40">
        <div className="flex items-center justify-between px-6 py-4">
          <div className="flex items-center gap-3">
            <Shield className="w-6 h-6 text-amber-500" />
            <span className="text-lg font-black text-white tracking-tight">JDLX Admin</span>
          </div>
          <div className="flex items-center gap-4">
            <button
              onClick={handleLogout}
              className="flex items-center gap-2 text-xs font-bold text-slate-400 hover:text-white transition-colors"
            >
              <LogOut className="w-4 h-4" /> Sign out
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 overflow-hidden">
        {/* Sidebar */}
        <nav className="w-64 border-r border-white/10 bg-[#0f1114]/50 flex flex-col">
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

        {/* Main content */}
        <main className="flex-1 overflow-y-auto p-8">
          {/* Alerts */}
          {error && (
            <div className="mb-6 p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-400 text-sm flex items-center gap-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          {success && (
            <div className="mb-6 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-sm flex items-center gap-3">
              <CheckCircle2 className="w-5 h-5 shrink-0" />
              <span>{success}</span>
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
                          (r.phone && r.phone.includes(q))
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
                            <p className="whitespace-pre-wrap">{msg.message}</p>
                            <p className="text-[10px] opacity-50 mt-1 text-right">
                              {msg.sender_name || 'Specialist'} · {formatDate(msg.created_at)}
                            </p>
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
                              ) : (
                                <button
                                  onClick={() => handleResolveEvent(evt.id)}
                                  className="text-xs font-bold text-emerald-400 hover:text-emerald-300"
                                >
                                  Resolve
                                </button>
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
                          <tr key={u.user_id}>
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
                              <button
                                onClick={() => handleUnblock(u.user_id)}
                                className="text-xs font-bold text-emerald-400 hover:text-emerald-300"
                              >
                                Unblock
                              </button>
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
                    <button
                      onClick={loadRateLimits}
                      className="text-xs font-bold text-amber-400 hover:text-amber-300"
                    >
                      <RefreshCw className="w-3 h-3 mr-1" /> Refresh
                    </button>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left">
                      <thead>
                        <tr className="border-b border-white/10 bg-[#0a0c0f]/50">
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Key</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase">Count</th>
                          <th className="px-6 py-3 text-xs font-bold text-slate-400 uppercase text-right">Window Start</th>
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
                          </tr>
                        ))}
                        {rateLimits.length === 0 && (
                          <tr>
                            <td colSpan="3" className="px-6 py-12 text-center text-slate-500">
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
                  <button
                    type="submit"
                    disabled={broadcastLoading || !broadcastTitle.trim() || !broadcastMessage.trim()}
                    className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-bold text-sm py-3 rounded-xl transition-all active:scale-[0.98]"
                  >
                    {broadcastLoading ? 'Sending…' : 'Send Broadcast'}
                  </button>
                </form>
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
                        {broadcastHistory.map((b) => (
                          <tr key={b.id || b.title}>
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
                      <p className="text-xs font-bold text-slate-400 uppercase tracking-wider">Start.io Advertising (Android app)</p>
                      <p className="text-xs text-slate-500 mt-1">
                        Off by default. When enabled, banner/native ads appear only on the chat list and About page —
                        never inside conversations, calls, or login. Changes take effect within minutes (no app
                        release needed). Super-admin only.
                      </p>
                    </div>
                    {[
                      { label: 'Enable ads (master switch)', hint: 'Kill-switch: off hides every ad immediately.', value: settingsAdsEnabled, setter: setSettingsAdsEnabled },
                      { label: 'Banner ads', hint: 'Bottom banner on the chat list and About page.', value: settingsAdsBannerEnabled, setter: setSettingsAdsBannerEnabled },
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
                  <button
                    type="submit"
                    disabled={settingsLoading}
                    className="w-full bg-amber-500 hover:bg-amber-600 disabled:opacity-60 text-black font-bold text-sm py-3 rounded-xl transition-all active:scale-[0.98]"
                  >
                    {settingsLoading ? 'Saving…' : 'Save Settings'}
                  </button>
                </form>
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
                        {supportTicket.evidence_url && (
                          <a
                            href={supportTicket.evidence_url}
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
                    onClick={() => { loadFeatureFlags(); loadInnovationAnalytics() }}
                    className="ml-auto text-xs font-bold text-amber-400 hover:text-amber-300"
                  >
                    Refresh
                  </button>
                </div>
              )}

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
                            width: f.enabled ? Math.min(100, Math.max(0, (f.hits / 50) * 100)) : 0,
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
                    <p className="text-2xl font-black text-white">{rateLimits.length}</p>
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
        </main>
      </div>
    </div>
  )
}