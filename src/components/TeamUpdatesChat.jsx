import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, Lock, ShieldCheck, X } from 'lucide-react'
import AvatarImage from './AvatarImage'
import { CircularSpinner } from './CircularLoader'
import { resolveCustomTeamLogo } from '../utils/avatarHelpers'
import { apiFetch } from '../utils/apiFetch'
import { useChatStore } from '../store/useChatStore'



const AVATAR_SIZES = {
  sm: 'h-8 w-8',
  md: 'h-10 w-10 sm:h-11 sm:w-11',
  lg: 'h-12 w-12',
  xl: 'h-20 w-20',
}

export function TeamAvatar({ logo, isLight = false, size = 'md' }) {
  const officialChatLogo = useChatStore((s) => s.officialChatLogo)
  const appLogo = officialChatLogo || '/logo192.png'
  const customLogo = resolveCustomTeamLogo(logo, appLogo)
  const sizeClass = AVATAR_SIZES[size] || AVATAR_SIZES.md
  const bundledImg = (
    <img
      className="h-full w-full object-contain p-0.5"
      alt="JDLX Chat Team logo"
      src={appLogo}
    />
  )

  return (
    <span
      className={`inline-flex ${sizeClass} shrink-0 items-center justify-center overflow-hidden rounded-full border ${
        isLight
          ? 'border-slate-200 bg-white shadow-xs'
          : 'border-white/10 bg-[#14171b]'
      }`}
    >
      {customLogo ? (
        <AvatarImage
          src={customLogo}
          alt="JDLX Chat Team logo"
          loading="eager"
          className="h-full w-full object-cover"
          fallback={bundledImg}
        />
      ) : (
        bundledImg
      )}
    </span>
  )
}

async function loadPage(before, signal) {
  const response = await apiFetch('/chat/team-updates' + (before ? `?before_id=${before}` : ''), { signal, timeoutMs: 15000 })
  if (!response.ok) throw new Error('Could not load team updates.')
  const { data } = await response.json()
  return data
}

function formatUpdateTime(raw) {
  if (!raw) return ''
  const parsed = new Date(raw)
  if (Number.isNaN(parsed.getTime())) return ''
  return parsed.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export default function TeamUpdatesChat({ logo, isLight, latestId, isVisible = true, onBack, belowHeader }) {
  const [page, setPage] = useState(null)
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [showOfficialInfo, setShowOfficialInfo] = useState(false)
  const olderRequest = useRef(null)
  const scrollBox = useRef(null)
  const followLatest = useRef(true)
  const pendingScrollRestore = useRef(null)
  const newest = page?.updates[0]

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    loadPage(null, controller.signal).then((next) => {
      if (!active) return
      setError('')
      setPage((previous) => {
        const oldest = next.updates.at(-1)?.id
        if (!previous || !next.has_more || !previous.updates.some((row) => row.id === oldest)) return next
        return { updates: [...next.updates, ...previous.updates.filter((row) => row.id < oldest)], has_more: previous.has_more }
      })
      const throughId = next.updates[0]?.id
      const hasUnread = useChatStore.getState().teamUpdatesSummary?.unread_count > 0 || next.updates.some((row) => !row.is_read)
      if (throughId && hasUnread && isVisible && document.visibilityState === 'visible') {
        apiFetch('/chat/team-updates/read', {
          method: 'POST',
          signal: controller.signal,
          timeoutMs: 15000,
          body: JSON.stringify({ through_id: throughId }),
        }).then((response) => {
          if (!active) return
          if (!response.ok) throw new Error()
          useChatStore.setState((state) => ({
            teamUpdatesSummary: state.teamUpdatesSummary
              ? { ...state.teamUpdatesSummary, unread_count: 0 }
              : state.teamUpdatesSummary,
            notifications: (state.notifications || []).map((n) =>
              n.is_team_update && n.id <= throughId ? { ...n, is_read: 1 } : n
            ),
          }))
          const store = useChatStore.getState()
          store.fetchConversations()
          store.fetchNotifications()
          store.fetchUnreadCount()
        }).catch((err) => {
          if (active && err?.name !== 'AbortError') setError('Could not mark updates as read.')
        })
      }
    }).catch((err) => {
      if (active && err?.name !== 'AbortError') setError('Could not load team updates.')
    })
    return () => { active = false; controller.abort() }
  }, [latestId, retry, isVisible])

  useEffect(() => {
    const resume = () => { if (document.visibilityState === 'visible') setRetry((value) => value + 1) }
    document.addEventListener('visibilitychange', resume)
    return () => {
      document.removeEventListener('visibilitychange', resume)
      olderRequest.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!showOfficialInfo) return undefined
    const onKeyDown = (event) => {
      if (event.key === 'Escape') setShowOfficialInfo(false)
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [showOfficialInfo])

  useLayoutEffect(() => {
    const box = scrollBox.current
    if (!box) return
    if (pendingScrollRestore.current != null) {
      const delta = box.scrollHeight - pendingScrollRestore.current
      if (delta > 0) box.scrollTop += delta
      pendingScrollRestore.current = null
      return
    }
    if (followLatest.current) box.scrollTop = box.scrollHeight
  }, [newest?.id, page?.updates?.length])

  async function loadOlder() {
    if (olderRequest.current || !page?.has_more || !page.updates.length) return
    const before = page.updates.at(-1).id
    const controller = new AbortController()
    olderRequest.current = controller
    setLoadingOlder(true)
    try {
      const older = await loadPage(before, controller.signal)
      if (controller.signal.aborted) return
      pendingScrollRestore.current = scrollBox.current?.scrollHeight ?? null
      setPage((current) => current?.updates.at(-1)?.id === before
        ? { updates: [...current.updates, ...older.updates], has_more: older.has_more } : current)
    } catch {
      if (!controller.signal.aborted) setError('Could not load older updates.')
    } finally {
      olderRequest.current = null
      if (!controller.signal.aborted) setLoadingOlder(false)
    }
  }

  return (
    <>
      <header
        className={`ios-safe-header flex min-h-[58px] sm:min-h-[64px] shrink-0 items-center justify-between gap-3 border-b px-3 sm:px-4 ${
          isLight
            ? 'border-[#e4e7ec] bg-white text-slate-900'
            : 'border-white/[0.07] bg-[#0f1114] text-white'
        }`}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <button
            type="button"
            className="ui-icon-btn h-9 w-9 shrink-0"
            aria-label="Back to chats"
            onClick={onBack}
          >
            <ArrowLeft size={19} />
          </button>
          <button
            type="button"
            onClick={() => setShowOfficialInfo(true)}
            className="flex min-w-0 items-center gap-2.5 text-left rounded-xl py-1 pr-2 transition-opacity hover:opacity-90 cursor-pointer"
            title="View JDLX Chat Team official account info"
          >
            <TeamAvatar logo={logo} isLight={isLight} size="md" />
            <div className="min-w-0">
              <h2 className="flex items-center gap-1.5 truncate text-[15px] font-semibold">
                <span className="truncate">JDLX Chat Team</span>
                <ShieldCheck size={16} className="shrink-0 text-amber-500" aria-label="Official account" />
              </h2>
              <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Official account • Updates
              </p>
            </div>
          </button>
        </div>
      </header>
      {belowHeader && <div className="relative h-0 shrink-0">{belowHeader}</div>}

      <div
        ref={scrollBox}
        className={`min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto p-4 ${
          isLight ? 'bg-[#f6f7f9] text-slate-900' : 'bg-[#090a0c] text-zinc-100'
        }`}
        onScroll={(event) => {
          const box = event.currentTarget
          if (box.scrollLeft !== 0) {
            box.scrollLeft = 0
          }
          followLatest.current = box.scrollHeight - box.scrollTop - box.clientHeight < 60
        }}
      >
        {page?.has_more && (
          <button
            className={`mx-auto mb-4 flex w-fit items-center justify-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-60 ${
              isLight
                ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                : 'border-white/10 bg-[#14171b] text-zinc-300 hover:bg-white/5'
            }`}
            type="button"
            disabled={loadingOlder}
            onClick={loadOlder}
          >
            {loadingOlder && <CircularSpinner size="xs" tone="current" isDark={!isLight} />}
            <span>{loadingOlder ? 'Loading…' : 'Load older updates'}</span>
          </button>
        )}

        {error && (
          <p
            role="alert"
            className={`mb-3 rounded-xl border px-3 py-2 text-center text-xs font-medium ${
              isLight
                ? 'border-rose-200 bg-rose-50 text-rose-700'
                : 'border-rose-500/30 bg-rose-950/30 text-rose-300'
            }`}
          >
            {error}{' '}
            <button
              type="button"
              className="font-bold underline cursor-pointer ml-1"
              onClick={() => {
                if (error === 'Could not load older updates.') {
                  setError('')
                  loadOlder()
                } else {
                  setRetry((value) => value + 1)
                }
              }}
            >
              Retry
            </button>
          </p>
        )}

        {!page && !error && (
          <p role="status" className={`text-center text-sm ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            Loading updates…
          </p>
        )}

        {page?.updates.length === 0 && (
          <p className={`text-center text-sm ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
            No team updates yet.
          </p>
        )}

        <ol className="mx-auto flex w-full min-w-0 max-w-3xl flex-col gap-3 overflow-x-clip">
          {page?.updates.slice().reverse().map((update) => {
            const formattedTime = formatUpdateTime(update.created_at)
            return (
              <li
                key={update.id}
                className={`w-fit min-w-0 max-w-[90%] rounded-2xl rounded-tl-sm border px-4 py-3 shadow-sm sm:max-w-lg ${
                  isLight
                    ? 'border-slate-200/80 bg-white text-slate-900'
                    : 'border-white/[0.06] bg-[#16191e] text-zinc-100'
                }`}
              >
                <div className="mb-1 flex items-center gap-1.5">
                  <span className="text-[11px] font-bold text-amber-500">JDLX Chat Team</span>
                  <ShieldCheck size={12} className="text-amber-500 shrink-0" aria-hidden="true" />
                </div>
                {update.title && (
                  <h3 className="break-words [overflow-wrap:anywhere] text-sm font-semibold">{update.title}</h3>
                )}
                <p className="mt-1 whitespace-pre-wrap break-words [overflow-wrap:anywhere] text-sm leading-relaxed">{update.message}</p>
                {formattedTime && (
                  <time
                    className={`mt-1.5 block text-right text-[11px] ${
                      isLight ? 'text-slate-400' : 'text-zinc-500'
                    }`}
                    dateTime={update.created_at}
                  >
                    {formattedTime}
                  </time>
                )}
              </li>
            )
          })}
        </ol>
      </div>

      <footer
        className={`shrink-0 border-t px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] text-center text-xs flex items-center justify-center gap-1.5 ${
          isLight
            ? 'border-[#e4e7ec] bg-white text-slate-500'
            : 'border-white/[0.07] bg-[#0f1114] text-zinc-400'
        }`}
      >
        <Lock size={12} className="shrink-0 opacity-70" />
        <span>Only JDLX Chat Team can send messages here.</span>
      </footer>

      {showOfficialInfo && (
        <div
          onClick={() => setShowOfficialInfo(false)}
          className="fixed inset-0 z-[75] bg-black/70 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-label="JDLX Chat Team official account details"
            className={`w-full max-w-sm rounded-2xl border p-6 shadow-2xl ${
              isLight
                ? 'border-slate-200 bg-white text-slate-900'
                : 'border-white/10 bg-[#0f1114] text-white'
            }`}
          >
            <div className="flex items-center justify-between mb-4">
              <span className="text-[11px] font-bold uppercase tracking-wider text-amber-500">
                Official Account
              </span>
              <button
                type="button"
                onClick={() => setShowOfficialInfo(false)}
                aria-label="Close"
                className={`p-1.5 rounded-full border cursor-pointer ${
                  isLight
                    ? 'border-slate-200 bg-slate-100 text-slate-700 hover:bg-slate-200'
                    : 'border-white/10 bg-[#1a1d22] text-zinc-300 hover:bg-white/10'
                }`}
              >
                <X size={16} />
              </button>
            </div>

            <div className="flex flex-col items-center text-center">
              <TeamAvatar logo={logo} isLight={isLight} size="xl" />
              <h3 className="mt-3 flex items-center gap-1.5 text-lg font-bold">
                <span>JDLX Chat Team</span>
                <ShieldCheck size={18} className="text-amber-500 shrink-0" />
              </h3>
              <p className={`text-xs font-mono ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                @jdlx_team
              </p>
              <p className={`mt-3 text-xs leading-relaxed ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                Official JDLX Chat account. Sends important product announcements, security notices, and updates.
              </p>
              <div
                className={`mt-4 w-full rounded-xl border px-3 py-2.5 text-[11px] leading-relaxed ${
                  isLight
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-amber-500/25 bg-amber-500/10 text-amber-200'
                }`}
              >
                This is a verified one-way official account. You cannot message, call, block, or take contact actions on it.
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
