import {
  Activity,
  AudioWaveform,
  BarChart3,
  Database,
  Dices,
  Flag,
  Globe,
  HardDrive,
  LifeBuoy,
  Mail,
  MessageCircle,
  MessageSquareHeart,
  Phone,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Users,
} from 'lucide-react'

// Mirrors the backend guards exactly so unauthorized controls never render.
export const SETTINGS_ROLES = new Set(['super_admin', 'admin', 'manager'])
export const BROADCAST_ROLES = new Set(['super_admin', 'admin', 'team_admin'])
export const FLOWS_ROLES = new Set(['super_admin', 'admin', 'manager', 'team_admin', 'support_admin'])
export const SUPPORT_ROLES = new Set(['super_admin', 'admin', 'manager', 'support_admin'])

export function canUseSection(sectionId, role) {
  if (!sectionId) return false
  if (sectionId === 'settings' || sectionId === 'system' || sectionId === 'services') return SETTINGS_ROLES.has(role)
  if (sectionId === 'broadcast') return BROADCAST_ROLES.has(role)
  if (sectionId === 'flows') return FLOWS_ROLES.has(role)
  if (sectionId === 'support' || sectionId === 'mail' || sectionId === 'feedback' || sectionId === 'games' || sectionId === 'vibe') {
    return SUPPORT_ROLES.has(role)
  }
  if (sectionId === 'staff') return role === 'super_admin'
  return SECTION_BY_ID.has(sectionId)
}

export const ROLE_LABELS = {
  super_admin: { label: 'Super Admin', cls: 'border-amber-500/40 bg-amber-500/15 text-amber-300' },
  admin: { label: 'Admin', cls: 'border-emerald-500/35 bg-emerald-500/15 text-emerald-300' },
  manager: { label: 'Manager', cls: 'border-sky-500/35 bg-sky-500/15 text-sky-300' },
  support_admin: { label: 'Support', cls: 'border-violet-500/35 bg-violet-500/15 text-violet-300' },
  team_admin: { label: 'Team Admin', cls: 'border-slate-500/35 bg-slate-500/15 text-slate-300' },
}

export const NAV_GROUPS = [
  {
    id: 'overview',
    label: 'Overview',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: BarChart3, desc: 'Live KPIs, alerts & quick jump actions' },
      { id: 'flows', label: 'Flow Health', icon: Sparkles, desc: 'Feature flags, Reconnect & usage analytics' },
      { id: 'services', label: 'Services', icon: Globe, desc: 'Live probes for connected infrastructure' },
    ],
  },
  {
    id: 'community',
    label: 'Community',
    items: [
      { id: 'rooms', label: 'Chats', icon: MessageCircle, desc: 'Monitor rooms, reply & manage members' },
      { id: 'users', label: 'Users', icon: Users, desc: 'Accounts, bans, passwords & force logout' },
      { id: 'calls', label: 'Calls', icon: Phone, desc: 'Active audio/video calls & force end' },
      { id: 'contacts', label: 'Contacts', icon: Smartphone, desc: 'Synced contacts & friend requests' },
      { id: 'games', label: 'Games', icon: Dices, desc: 'Live 1v1 / 6P Hex Ludo & feature toggle' },
    ],
  },
  {
    id: 'inbox',
    label: 'Inbox & Trust',
    items: [
      { id: 'support', label: 'Support', icon: LifeBuoy, desc: 'Help center tickets & SLA replies' },
      { id: 'mail', label: 'Mail', icon: Mail, desc: 'Inbound mail, grievances, Sent & compose' },
      { id: 'feedback', label: 'Feedback', icon: MessageSquareHeart, desc: 'Ratings, suggestions & Buddy bug notes' },
      { id: 'reports', label: 'Reports', icon: Flag, desc: 'Abuse reports & blocked user pairs' },
      { id: 'security', label: 'Security', icon: Shield, desc: 'Alerts, lockouts, rate limits & retention' },
    ],
  },
  {
    id: 'messaging',
    label: 'Messaging',
    items: [
      { id: 'broadcast', label: 'Broadcast', icon: Activity, desc: 'Team notices, targeted push & devices' },
    ],
  },
  {
    id: 'admin',
    label: 'Administration',
    items: [
      { id: 'system', label: 'System', icon: Server, desc: 'Overview, config, media, DB & SQL' },
      { id: 'staff', label: 'Staff', icon: ShieldCheck, desc: 'Admin accounts, roles & access tokens' },
      { id: 'settings', label: 'Settings', icon: Settings, desc: 'Branding, ads, APK release & runtime' },
    ],
  },
]

export const ALL_SECTIONS = NAV_GROUPS.flatMap((g) => g.items.map((item) => ({ ...item, groupId: g.id, groupLabel: g.label })))

export const SECTION_BY_ID = new Map(ALL_SECTIONS.map((s) => [s.id, s]))

// Extra deep-link shortcuts surfaced inside the Command Palette (Ctrl+K).
export const QUICK_LINKS = [
  { id: 'system:db', section: 'system', sysTab: 'db', label: 'Database & Custom Export', groupLabel: 'System', icon: Database, desc: 'Browse tables, filter rows, PDF/Excel/CSV export & SQL', keywords: 'db sql export pdf excel xlsx csv json txt download tables' },
  { id: 'system:overview', section: 'system', sysTab: 'overview', label: 'System Overview', groupLabel: 'System', icon: Server, desc: 'Server status, health probe & env overrides', keywords: 'env overrides health maintenance' },
  { id: 'system:settings', section: 'system', sysTab: 'settings', label: 'System Settings & Legal', groupLabel: 'System', icon: Settings, desc: 'KV config keys, terms, privacy & grievance text', keywords: 'legal terms privacy config' },
  { id: 'system:media', section: 'system', sysTab: 'media', label: 'Uploaded Media Files', groupLabel: 'System', icon: HardDrive, desc: 'Browse and clean uploaded server assets', keywords: 'uploads images storage files' },
  { id: 'security:blocked', section: 'security', securityTab: 'blocked', label: 'Blocked Users', groupLabel: 'Security', icon: Shield, desc: 'Unblock locked or suspended chat accounts', keywords: 'unblock lockouts banned' },
  { id: 'security:rate-limits', section: 'security', securityTab: 'rate-limits', label: 'Rate Limits', groupLabel: 'Security', icon: Shield, desc: 'Inspect and clear active rate-limit buckets', keywords: 'throttle buckets 429 rate-limits' },
  { id: 'vibe:workspace', section: 'vibe', label: 'JDLX Vibe Admin', groupLabel: 'Workspace', icon: AudioWaveform, desc: 'Switch to music catalog, imports & YouTube controls', keywords: 'music vibe songs youtube playlists' },
]

export function parseAdminHash(rawHash) {
  const cleaned = String(rawHash || '').replace(/^#\/?/, '').trim().toLowerCase()
  if (!cleaned) return null
  const [section, sub] = cleaned.split(':')
  if (!section) return null
  if (section === 'vibe') return { section: 'vibe', sub: sub || '' }
  if (SECTION_BY_ID.has(section)) return { section, sub: sub || '' }
  return null
}

export function formatAdminHash(sectionId, subTab = '') {
  if (!sectionId) return '#dashboard'
  if (sectionId === 'system' && subTab && ['overview', 'settings', 'media', 'db'].includes(subTab)) {
    return `#system:${subTab}`
  }
  if (sectionId === 'security' && subTab && ['events', 'blocked', 'rate-limits'].includes(subTab)) {
    return `#security:${subTab}`
  }
  return `#${sectionId}`
}
