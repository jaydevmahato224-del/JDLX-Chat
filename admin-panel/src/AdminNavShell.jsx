import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  AudioWaveform,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Command,
  LogOut,
  Menu,
  MessageCircle,
  PanelLeftClose,
  PanelLeftOpen,
  Search,
  Shield,
  X,
} from 'lucide-react'
import {
  NAV_GROUPS,
  QUICK_LINKS,
  ROLE_LABELS,
  SECTION_BY_ID,
  canUseSection,
} from './navConfig'

const COLLAPSED_STORAGE_KEY = 'jdlx_admin_sidebar_collapsed'
const GROUPS_STORAGE_KEY = 'jdlx_admin_sidebar_groups'

function readStoredBool(key, fallback = false) {
  try {
    const raw = window.localStorage.getItem(key)
    if (raw === '1') return true
    if (raw === '0') return false
    return fallback
  } catch {
    return fallback
  }
}

function readClosedGroups() {
  try {
    const raw = window.localStorage.getItem(GROUPS_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function BadgePill({ count, compact = false }) {
  if (!count || count <= 0) return null
  const text = count > 99 ? '99+' : String(count)
  if (compact) {
    return (
      <span className="absolute -top-0.5 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-amber-400 text-black text-[9px] font-black leading-4 text-center tabular-nums shadow">
        {text}
      </span>
    )
  }
  return (
    <span className="ml-auto min-w-[20px] px-1.5 py-0.5 rounded-full bg-amber-400 text-black text-[10px] font-black leading-none text-center tabular-nums">
      {text}
    </span>
  )
}

export default function AdminNavShell({
  activeSection,
  activeSubLabel = '',
  adminRole,
  canUseVibe,
  isVibeMode,
  recentSections = [],
  getSectionBadge,
  onNavigate,
  onOpenChatWorkspace,
  onOpenVibeWorkspace,
  onLogout,
  error,
  success,
  onDismissError,
  onDismissSuccess,
  mainRef,
  children,
}) {
  const [collapsed, setCollapsed] = useState(() => readStoredBool(COLLAPSED_STORAGE_KEY, false))
  const [closedGroups, setClosedGroups] = useState(() => readClosedGroups())
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false)
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [paletteQuery, setPaletteQuery] = useState('')
  const [paletteIdx, setPaletteIdx] = useState(0)
  const paletteInputRef = useRef(null)

  const roleMeta = ROLE_LABELS[adminRole] || {
    label: adminRole ? adminRole.replace(/_/g, ' ') : 'Staff',
    cls: 'border-slate-500/35 bg-slate-500/15 text-slate-300',
  }

  const permittedGroups = useMemo(
    () =>
      NAV_GROUPS.map((group) => ({
        ...group,
        items: group.items.filter((item) => canUseSection(item.id, adminRole)),
      })).filter((group) => group.items.length > 0),
    [adminRole]
  )

  const currentMeta = isVibeMode
    ? { label: 'JDLX Vibe Admin', groupLabel: 'Workspace', desc: 'Music catalog, imports, playlists & YouTube controls' }
    : SECTION_BY_ID.get(activeSection) || { label: 'Dashboard', groupLabel: 'Overview', desc: '' }

  // Command Palette searchable entries (strictly role-filtered).
  const paletteItems = useMemo(() => {
    const base = []
    for (const group of permittedGroups) {
      for (const item of group.items) {
        base.push({
          key: item.id,
          section: item.id,
          label: item.label,
          groupLabel: group.label,
          icon: item.icon,
          desc: item.desc,
          keywords: `${item.label} ${group.label} ${item.desc} ${item.id}`,
          badge: getSectionBadge?.(item.id) || 0,
        })
      }
    }
    for (const q of QUICK_LINKS) {
      if (!canUseSection(q.section, adminRole)) continue
      base.push({
        key: q.id,
        section: q.section,
        sysTab: q.sysTab,
        securityTab: q.securityTab,
        label: q.label,
        groupLabel: q.groupLabel,
        icon: q.icon,
        desc: q.desc,
        keywords: `${q.label} ${q.groupLabel} ${q.desc} ${q.keywords || ''}`,
        badge: q.section === 'vibe' ? 0 : (getSectionBadge?.(q.section) || 0),
      })
    }
    const needle = paletteQuery.trim().toLowerCase()
    if (!needle) return base
    return base.filter((entry) => entry.keywords.toLowerCase().includes(needle))
  }, [permittedGroups, paletteQuery, adminRole, getSectionBadge])

  useEffect(() => {
    setPaletteIdx(0)
  }, [paletteQuery, paletteOpen])

  // Global keyboard shortcuts: Ctrl/Cmd+K or "/" opens Quick Jump palette.
  useEffect(() => {
    const onKeyDown = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setPaletteOpen((v) => !v)
        setPaletteQuery('')
        return
      }
      if (e.key === 'Escape') {
        if (paletteOpen) {
          e.preventDefault()
          setPaletteOpen(false)
        } else if (mobileDrawerOpen) {
          setMobileDrawerOpen(false)
        }
        return
      }
      if (
        !paletteOpen &&
        e.key === '/' &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        const tag = String(e.target?.tagName || '').toLowerCase()
        if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.target?.isContentEditable) return
        e.preventDefault()
        setPaletteOpen(true)
        setPaletteQuery('')
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [paletteOpen, mobileDrawerOpen])

  useEffect(() => {
    if (paletteOpen) {
      requestAnimationFrame(() => paletteInputRef.current?.focus())
    }
  }, [paletteOpen])

  const toggleCollapsed = () => {
    setCollapsed((prev) => {
      const next = !prev
      try { window.localStorage.setItem(COLLAPSED_STORAGE_KEY, next ? '1' : '0') } catch { /* ignore */ }
      return next
    })
  }

  const toggleGroup = (groupId) => {
    setClosedGroups((prev) => {
      const next = { ...prev, [groupId]: !prev[groupId] }
      try { window.localStorage.setItem(GROUPS_STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }

  const handleSelectItem = (target) => {
    const sectionId = target?.section || target?.id
    if (!sectionId) return
    setPaletteOpen(false)
    setMobileDrawerOpen(false)
    if (sectionId === 'vibe') {
      onOpenVibeWorkspace?.()
      return
    }
    onNavigate?.(sectionId, {
      sysTab: target.sysTab,
      securityTab: target.securityTab,
    })
  }

  const handlePaletteKey = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      setPaletteIdx((i) => (paletteItems.length ? (i + 1) % paletteItems.length : 0))
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      setPaletteIdx((i) => (paletteItems.length ? (i - 1 + paletteItems.length) % paletteItems.length : 0))
    } else if (e.key === 'Enter' && paletteItems[paletteIdx]) {
      e.preventDefault()
      handleSelectItem(paletteItems[paletteIdx])
    }
  }

  const mobileQuickItems = useMemo(() => {
    const preferred = ['dashboard', 'rooms', 'mail', 'users']
    return preferred
      .filter((id) => canUseSection(id, adminRole))
      .map((id) => SECTION_BY_ID.get(id))
      .filter(Boolean)
  }, [adminRole])

  const totalPendingBadges = useMemo(() => {
    if (!getSectionBadge) return 0
    let total = 0
    for (const g of permittedGroups) {
      for (const item of g.items) {
        total += Number(getSectionBadge(item.id) || 0)
      }
    }
    return total
  }, [permittedGroups, getSectionBadge])

  const recentChips = useMemo(
    () =>
      recentSections
        .filter((id) => id && id !== activeSection && canUseSection(id, adminRole) && SECTION_BY_ID.has(id))
        .slice(0, 3)
        .map((id) => SECTION_BY_ID.get(id)),
    [recentSections, activeSection, adminRole]
  )

  return (
    <div
      className="h-[100dvh] flex flex-col overflow-hidden bg-[#080a0d] text-slate-100"
      style={{
        paddingTop: 'env(safe-area-inset-top)',
        paddingLeft: 'env(safe-area-inset-left)',
        paddingRight: 'env(safe-area-inset-right)',
      }}
    >
      {/* Top Header */}
      <header className="shrink-0 h-14 border-b border-white/[0.08] bg-[#0e1116]/95 backdrop-blur-xl z-40">
        <div className="h-full flex items-center justify-between gap-2 px-3 md:px-4">
          <div className="flex min-w-0 items-center gap-2">
            {!isVibeMode && (
              <>
                <button
                  type="button"
                  onClick={() => setMobileDrawerOpen(true)}
                  aria-label="Open navigation menu"
                  className="md:hidden relative p-2 rounded-xl border border-white/10 bg-white/[0.04] text-slate-200 hover:bg-white/[0.09] cursor-pointer"
                >
                  <Menu className="w-4 h-4" />
                  {totalPendingBadges > 0 && (
                    <span className="absolute top-1 right-1 w-2 h-2 rounded-full bg-amber-400" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={toggleCollapsed}
                  title={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
                  className="hidden md:inline-flex p-2 rounded-xl border border-white/[0.08] bg-white/[0.03] text-slate-400 hover:text-white hover:bg-white/[0.08] transition cursor-pointer"
                >
                  {collapsed ? <PanelLeftOpen className="w-4 h-4" /> : <PanelLeftClose className="w-4 h-4" />}
                </button>
              </>
            )}

            <button
              type="button"
              onClick={() => (isVibeMode ? onOpenChatWorkspace?.() : onNavigate?.('dashboard'))}
              className="flex min-w-0 items-center gap-2.5 cursor-pointer group"
            >
              <span className="w-8 h-8 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center shrink-0">
                {isVibeMode
                  ? <AudioWaveform className="w-4 h-4 text-amber-400" />
                  : <Shield className="w-4 h-4 text-amber-400" />}
              </span>
              <div className="min-w-0 text-left">
                <span className="block text-sm font-black text-white tracking-tight truncate leading-none">
                  {isVibeMode ? 'JDLX Vibe Admin' : 'JDLX Admin'}
                </span>
                <span className="hidden sm:block text-[10px] font-semibold text-slate-500 leading-tight mt-0.5 truncate">
                  {isVibeMode ? 'Music & Media Console' : 'Official Chat Control Center'}
                </span>
              </div>
            </button>
          </div>

          {/* Center: Quick Jump search trigger (desktop) */}
          <button
            type="button"
            onClick={() => { setPaletteOpen(true); setPaletteQuery('') }}
            className="hidden lg:flex items-center gap-2.5 w-72 xl:w-80 px-3 py-1.5 rounded-xl border border-white/10 bg-[#080a0d]/80 hover:border-amber-500/40 text-xs text-slate-400 transition cursor-pointer"
          >
            <Search className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            <span className="truncate">Jump to section, DB, export…</span>
            <kbd className="ml-auto inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-white/[0.07] border border-white/10 text-[10px] font-mono text-slate-300">
              <Command className="w-2.5 h-2.5" />K
            </kbd>
          </button>

          {/* Right: Workspace switcher, mobile search, role & logout */}
          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2.5">
            <button
              type="button"
              onClick={() => { setPaletteOpen(true); setPaletteQuery('') }}
              aria-label="Quick jump search"
              className="lg:hidden p-2 rounded-xl border border-white/10 bg-white/[0.04] text-slate-300 hover:text-white cursor-pointer"
            >
              <Search className="w-4 h-4" />
            </button>

            {canUseVibe && (
              <div
                role="group"
                aria-label="Admin workspace"
                className="inline-flex shrink-0 items-center gap-0.5 rounded-xl border border-white/10 bg-[#080a0d]/90 p-0.5"
              >
                <button
                  type="button"
                  aria-pressed={!isVibeMode}
                  aria-label="Switch to JDLX Chat Admin"
                  onClick={onOpenChatWorkspace}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                    !isVibeMode
                      ? 'bg-amber-400 text-black shadow-[0_0_12px_rgba(250,204,21,0.25)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Chat</span>
                </button>
                <button
                  type="button"
                  aria-pressed={isVibeMode}
                  aria-label="Switch to JDLX Vibe Admin"
                  onClick={onOpenVibeWorkspace}
                  className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[11px] font-bold whitespace-nowrap transition cursor-pointer ${
                    isVibeMode
                      ? 'bg-amber-400 text-black shadow-[0_0_12px_rgba(250,204,21,0.25)]'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <AudioWaveform className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Vibe</span>
                </button>
              </div>
            )}

            <span className={`hidden xl:inline-flex items-center px-2 py-1 rounded-lg border text-[10px] font-black uppercase tracking-wide ${roleMeta.cls}`}>
              {roleMeta.label}
            </span>

            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign out"
              title="Sign out"
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-transparent hover:border-rose-500/30 hover:bg-rose-500/10 px-2 py-1.5 text-xs font-bold text-slate-400 hover:text-rose-300 transition cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0" />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Desktop Grouped Collapsible Sidebar */}
        {!isVibeMode && (
          <aside
            className={`hidden md:flex shrink-0 flex-col border-r border-white/[0.08] bg-[#0c0f14] transition-[width] duration-200 ease-out ${
              collapsed ? 'w-[68px]' : 'w-64'
            }`}
          >
            <nav aria-label="Admin sections" className="flex-1 overflow-y-auto px-2.5 py-3 space-y-3 admin-scroll">
              {permittedGroups.map((group) => {
                const isGroupClosed = !collapsed && Boolean(closedGroups[group.id])
                const groupBadgeSum = group.items.reduce((acc, it) => acc + Number(getSectionBadge?.(it.id) || 0), 0)
                return (
                  <div key={group.id}>
                    {!collapsed ? (
                      <button
                        type="button"
                        onClick={() => toggleGroup(group.id)}
                        className="w-full flex items-center justify-between px-2.5 py-1 mb-1 text-[10px] font-black uppercase tracking-widest text-slate-500 hover:text-slate-300 transition cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5">
                          {group.label}
                          {isGroupClosed && groupBadgeSum > 0 && (
                            <span className="px-1.5 py-0.5 rounded-full bg-amber-400/20 text-amber-300 text-[9px] tabular-nums">
                              {groupBadgeSum}
                            </span>
                          )}
                        </span>
                        {isGroupClosed
                          ? <ChevronRight className="w-3 h-3 opacity-70" />
                          : <ChevronDown className="w-3 h-3 opacity-70" />}
                      </button>
                    ) : (
                      <div className="mx-3 my-2 h-px bg-white/[0.07]" />
                    )}

                    {!isGroupClosed && (
                      <div className="space-y-0.5">
                        {group.items.map((item) => {
                          const active = activeSection === item.id
                          const badge = Number(getSectionBadge?.(item.id) || 0)
                          return (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => handleSelectItem(item)}
                              title={collapsed ? `${item.label} — ${item.desc}` : undefined}
                              aria-current={active ? 'page' : undefined}
                              className={`relative w-full flex items-center rounded-xl border transition-all cursor-pointer ${
                                collapsed ? 'justify-center px-2 py-2.5' : 'gap-2.5 px-3 py-2'
                              } text-[13px] font-bold ${
                                active
                                  ? 'bg-amber-500/[0.12] border-amber-500/30 text-amber-300 shadow-[inset_2px_0_0_#f59e0b]'
                                  : 'border-transparent text-slate-400 hover:text-white hover:bg-white/[0.05]'
                              }`}
                            >
                              <item.icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                              {!collapsed && <span className="truncate">{item.label}</span>}
                              <BadgePill count={badge} compact={collapsed} />
                            </button>
                          )
                        })}
                      </div>
                    )}
                  </div>
                )
              })}
            </nav>

            {/* Bottom Account / Role Footer */}
            <div className={`shrink-0 border-t border-white/[0.08] p-3 ${collapsed ? 'flex flex-col items-center gap-2' : 'space-y-2.5'}`}>
              {!collapsed ? (
                <div className="flex items-center justify-between gap-2 px-1">
                  <div className="min-w-0">
                    <p className="text-[10px] font-bold uppercase tracking-wider text-slate-500">Signed in as</p>
                    <span className={`inline-flex mt-1 items-center px-2 py-0.5 rounded-md border text-[10px] font-black uppercase ${roleMeta.cls}`}>
                      {roleMeta.label}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={onLogout}
                    title="Sign out"
                    aria-label="Sign out"
                    className="p-2 rounded-xl border border-white/[0.08] text-rose-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                  >
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={onLogout}
                  title="Sign out"
                  aria-label="Sign out"
                  className="p-2 rounded-xl border border-white/[0.08] text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          </aside>
        )}

        {/* Main Content Viewport */}
        <main
          ref={mainRef}
          className="flex-1 min-w-0 min-h-0 overflow-y-auto admin-scroll"
        >
          {/* Sticky Context Breadcrumb Strip (Chat workspace only) */}
          {!isVibeMode && (
            <div className="sticky top-0 z-20 border-b border-white/[0.06] bg-[#080a0d]/85 backdrop-blur-md px-3 sm:px-5 md:px-7 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 text-xs">
                  <span className="text-slate-400 font-semibold hidden sm:inline">{currentMeta.groupLabel}</span>
                  <ChevronRight className="w-3.5 h-3.5 text-slate-500 hidden sm:inline shrink-0" />
                  <span className="font-black text-white truncate">{currentMeta.label}</span>
                  {activeSubLabel && (
                    <>
                      <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      <span className="font-bold text-amber-300 truncate">{activeSubLabel}</span>
                    </>
                  )}
                  {currentMeta.desc && (
                    <span className="hidden xl:inline text-slate-500 ml-2 truncate">— {currentMeta.desc}</span>
                  )}
                </div>

                {recentChips.length > 0 && (
                  <div className="hidden md:flex items-center gap-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">Recent</span>
                    {recentChips.map((chip) => (
                      <button
                        key={chip.id}
                        type="button"
                        onClick={() => handleSelectItem(chip)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-white/[0.07] bg-white/[0.03] hover:bg-white/[0.08] text-[11px] font-semibold text-slate-400 hover:text-white transition cursor-pointer"
                      >
                        <chip.icon className="w-3 h-3 opacity-70" />
                        <span>{chip.label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          <div className={`p-3 sm:p-5 md:p-7 ${isVibeMode ? 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]' : 'pb-[calc(5.2rem+env(safe-area-inset-bottom))] md:pb-[calc(2rem+env(safe-area-inset-bottom))]'}`}>
            {children}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Quick Dock (Chat workspace only) */}
      {!isVibeMode && (
        <nav
          aria-label="Quick navigation"
          className="md:hidden shrink-0 border-t border-white/10 bg-[#0e1116]/95 backdrop-blur-xl px-2 pt-1.5 pb-[calc(0.45rem+env(safe-area-inset-bottom))] z-30"
        >
          <div className="grid grid-cols-5 gap-1">
            {mobileQuickItems.map((item) => {
              const active = activeSection === item.id
              const badge = Number(getSectionBadge?.(item.id) || 0)
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectItem(item)}
                  className={`relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold transition cursor-pointer ${
                    active ? 'text-amber-300 bg-amber-500/10' : 'text-slate-400'
                  }`}
                >
                  <span className="relative">
                    <item.icon className="w-4 h-4" />
                    <BadgePill count={badge} compact />
                  </span>
                  <span className="truncate max-w-full">{item.label}</span>
                </button>
              )
            })}
            <button
              type="button"
              onClick={() => setMobileDrawerOpen(true)}
              className="relative flex flex-col items-center justify-center gap-0.5 py-1.5 rounded-xl text-[10px] font-bold text-slate-400 cursor-pointer"
            >
              <span className="relative">
                <Menu className="w-4 h-4" />
                {totalPendingBadges > 0 && <span className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-amber-400" />}
              </span>
              <span>More</span>
            </button>
          </div>
        </nav>
      )}

      {/* Mobile Slide-Over Grouped Drawer */}
      {mobileDrawerOpen && (
        <div
          className="md:hidden fixed inset-0 z-50 flex bg-black/70 backdrop-blur-xs"
          onClick={() => setMobileDrawerOpen(false)}
        >
          <div
            className="w-[82%] max-w-[310px] h-full bg-[#0c0f14] border-r border-white/10 shadow-2xl flex flex-col"
            style={{ paddingTop: 'env(safe-area-inset-top)', paddingBottom: 'env(safe-area-inset-bottom)' }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3.5 border-b border-white/10">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-amber-400" />
                <span className="text-sm font-black text-white">Navigation</span>
                <span className={`px-1.5 py-0.5 rounded border text-[9px] font-black uppercase ${roleMeta.cls}`}>
                  {roleMeta.label}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMobileDrawerOpen(false)}
                aria-label="Close navigation menu"
                className="p-1.5 rounded-lg text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-3 border-b border-white/[0.06]">
              <button
                type="button"
                onClick={() => { setMobileDrawerOpen(false); setPaletteOpen(true); setPaletteQuery('') }}
                className="w-full flex items-center gap-2 px-3 py-2 rounded-xl border border-white/10 bg-[#080a0d] text-xs text-slate-400 cursor-pointer"
              >
                <Search className="w-3.5 h-3.5 text-slate-500" />
                <span>Search sections, DB, export…</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
              {permittedGroups.map((group) => (
                <div key={group.id}>
                  <p className="px-2 mb-1.5 text-[10px] font-black uppercase tracking-widest text-slate-500">
                    {group.label}
                  </p>
                  <div className="space-y-1">
                    {group.items.map((item) => {
                      const active = activeSection === item.id
                      const badge = Number(getSectionBadge?.(item.id) || 0)
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => handleSelectItem(item)}
                          className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl border text-sm font-bold cursor-pointer ${
                            active
                              ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                              : 'border-transparent text-slate-300 hover:bg-white/[0.05]'
                          }`}
                        >
                          <item.icon className={`w-4 h-4 shrink-0 ${active ? 'text-amber-400' : 'text-slate-500'}`} />
                          <span>{item.label}</span>
                          <BadgePill count={badge} />
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="p-3 border-t border-white/10">
              <button
                type="button"
                onClick={() => { setMobileDrawerOpen(false); onLogout?.() }}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl border border-rose-500/30 bg-rose-500/10 text-xs font-bold text-rose-300 cursor-pointer"
              >
                <LogOut className="w-4 h-4" /> Sign out
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Command Palette (Ctrl+K / Cmd+K / "/") */}
      {paletteOpen && (
        <div
          className="fixed inset-0 z-[60] flex items-start justify-center pt-[10vh] px-4 bg-black/75 backdrop-blur-xs"
          onClick={() => setPaletteOpen(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Quick jump command palette"
            className="w-full max-w-xl rounded-2xl border border-white/15 bg-[#0f1218] shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center gap-2.5 px-4 py-3 border-b border-white/10">
              <Search className="w-4 h-4 text-amber-400 shrink-0" />
              <input
                ref={paletteInputRef}
                type="text"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                onKeyDown={handlePaletteKey}
                placeholder="Type a section, Database, PDF export, Mail, Ludo…"
                className="flex-1 bg-transparent text-sm text-white placeholder:text-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setPaletteOpen(false)}
                aria-label="Close quick jump"
                className="px-1.5 py-0.5 rounded bg-white/[0.06] text-[10px] font-mono text-slate-400 hover:text-white cursor-pointer"
              >
                ESC
              </button>
            </div>

            <div className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5 admin-scroll">
              {paletteItems.length === 0 ? (
                <p className="py-10 text-center text-xs text-slate-500">No matching admin pages</p>
              ) : (
                paletteItems.map((entry, idx) => {
                  const selected = idx === paletteIdx
                  return (
                    <button
                      key={entry.key}
                      type="button"
                      onMouseEnter={() => setPaletteIdx(idx)}
                      onClick={() => handleSelectItem(entry)}
                      className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-left transition cursor-pointer ${
                        selected ? 'bg-amber-500/15 border border-amber-500/35' : 'border border-transparent hover:bg-white/[0.04]'
                      }`}
                    >
                      <span className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 border ${
                        selected ? 'border-amber-500/30 bg-amber-500/15 text-amber-300' : 'border-white/10 bg-white/[0.03] text-slate-400'
                      }`}>
                        <entry.icon className="w-4 h-4" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white truncate">{entry.label}</span>
                          <span className="text-[10px] font-semibold text-slate-500">{entry.groupLabel}</span>
                        </div>
                        <p className="text-[11px] text-slate-400 truncate">{entry.desc}</p>
                      </div>
                      <BadgePill count={entry.badge} />
                    </button>
                  )
                })
              )}
            </div>

            <div className="px-4 py-2 border-t border-white/[0.07] bg-[#080a0d]/60 flex items-center justify-between text-[10.5px] text-slate-500">
              <span>Use ↑ ↓ to navigate · Enter to jump</span>
              <span className="font-mono">Ctrl+K / /</span>
            </div>
          </div>
        </div>
      )}

      {/* Floating Dismissible Toasts (top-right below header so they never collide with InstallPrompt or mobile dock) */}
      {!isVibeMode && (error || success) && (
        <div className="fixed right-3 sm:right-5 top-[calc(4rem+env(safe-area-inset-top))] z-50 flex flex-col gap-2 max-w-[92vw] sm:max-w-md">
          {error && (
            <div role="alert" className="p-3.5 rounded-2xl bg-[#1f0f13]/95 border border-rose-500/40 text-rose-200 text-xs shadow-2xl backdrop-blur flex items-start gap-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="flex-1 leading-relaxed break-words">{error}</span>
              <button
                type="button"
                onClick={onDismissError}
                aria-label="Dismiss error"
                className="p-0.5 text-rose-300/70 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {success && (
            <div role="status" className="p-3.5 rounded-2xl bg-[#0d1f18]/95 border border-emerald-500/40 text-emerald-200 text-xs shadow-2xl backdrop-blur flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span className="flex-1 leading-relaxed break-words">{success}</span>
              <button
                type="button"
                onClick={onDismissSuccess}
                aria-label="Dismiss success"
                className="p-0.5 text-emerald-300/70 hover:text-white cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
