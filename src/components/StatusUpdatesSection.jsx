import { memo, useId } from 'react'
import {
  ChevronDown,
  Eye,
  Image as ImageIcon,
  Music2,
  Play,
  Plus,
  Type,
} from 'lucide-react'
import AvatarImage from './AvatarImage'
import StatusUploadRing from './StatusUploadRing'
import { useStatusUpload } from '../store/statusUpload'
import {
  buildCollapsedAvatarStack,
  buildStatusRingSegments,
  formatCompactStatusTime,
  getFeaturedStatus,
  getMyStatusSublabel,
  getStatusMediaKind,
  getTotalMyStatusViews,
  summarizeUpdatesSubtitle,
} from '../utils/statusUpdatesHelpers'

const RING_SIZE = 56
const RING_CENTER = RING_SIZE / 2
const RING_RADIUS = 25.5
const RING_STROKE = 2.4

const StatusSegmentedRing = memo(function StatusSegmentedRing({
  statuses,
  isLight = false,
  isMe = false,
  hasUnseen = false,
}) {
  const rawId = useId()
  const gradId = `jdlx-ring-${rawId.replace(/:/g, '')}`
  const { segments } = buildStatusRingSegments(statuses, {
    radius: RING_RADIUS,
    maxSegments: 12,
    isMe,
  })
  if (!segments.length) return null

  const viewedStroke = isLight ? '#cbd5e1' : 'rgba(255, 255, 255, 0.22)'
  const activeStroke = `url(#${gradId})`

  return (
    <>
      {hasUnseen && !isMe && <span aria-hidden="true" className="status-ring-aura" />}
      <svg
        viewBox={`0 0 ${RING_SIZE} ${RING_SIZE}`}
        width={RING_SIZE}
        height={RING_SIZE}
        aria-hidden="true"
        className="status-ring-svg pointer-events-none absolute inset-0"
      >
        <defs>
          <linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#fde047" />
            <stop offset="52%" stopColor="#facc15" />
            <stop offset="100%" stopColor="#f59e0b" />
          </linearGradient>
        </defs>
        {segments.map((seg) => (
          <circle
            key={seg.id}
            cx={RING_CENTER}
            cy={RING_CENTER}
            r={RING_RADIUS}
            fill="none"
            stroke={seg.unseen ? activeStroke : viewedStroke}
            strokeWidth={seg.unseen ? RING_STROKE : 2}
            strokeLinecap="round"
            strokeDasharray={seg.strokeDasharray}
            strokeDashoffset={seg.strokeDashoffset}
            className="transition-[stroke,stroke-width,opacity] duration-300"
          />
        ))}
      </svg>
    </>
  )
})

function StatusTypeBadge({ kind, isLight, hasUnseen }) {
  const iconClass = 'h-[9px] w-[9px]'
  let icon = <Type className={iconClass} strokeWidth={2.6} />
  let label = 'Text status'
  if (kind === 'image') {
    icon = <ImageIcon className={iconClass} strokeWidth={2.4} />
    label = 'Photo status'
  } else if (kind === 'video') {
    icon = <Play className={`${iconClass} translate-x-[0.5px] fill-current`} strokeWidth={2.2} />
    label = 'Video status'
  } else if (kind === 'music') {
    icon = <Music2 className={iconClass} strokeWidth={2.5} />
    label = 'Music status'
  }

  return (
    <span
      title={label}
      aria-hidden="true"
      className={`status-type-badge pointer-events-none absolute bottom-0 right-0 flex h-[18px] w-[18px] items-center justify-center rounded-full ring-2 transition-[background-color,color,transform] duration-200 group-hover:scale-110 ${
        hasUnseen
          ? isLight
            ? 'bg-amber-400 text-[#171204] ring-white'
            : 'bg-amber-400 text-[#171204] ring-[#13161b]'
          : isLight
            ? 'bg-slate-200 text-slate-600 ring-white'
            : 'bg-[#222731] text-zinc-300 ring-[#13161b]'
      }`}
    >
      {icon}
    </span>
  )
}

const StatusUploadHeaderBar = memo(function StatusUploadHeaderBar({ isLight, phase }) {
  const progress = useStatusUpload((s) => s.progress)
  const width = phase === 'preparing'
    ? Math.max(8, progress || 12)
    : phase === 'uploading'
      ? Math.max(15, progress || 30)
      : phase === 'posting'
        ? 92
        : 0

  return (
    <span
      aria-hidden="true"
      className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] ${
        isLight ? 'bg-amber-100' : 'bg-white/[0.06]'
      }`}
    >
      <span
        className="status-upload-bar-sheen block h-full rounded-r-full bg-gradient-to-r from-[#fde047] to-[#f59e0b] transition-[width] duration-300 ease-out"
        style={{ width: `${width}%` }}
      />
    </span>
  )
})

function StatusUpdatesSection({
  isLight = false,
  headerRef,
  chevronRef,
  showStatusRings = false,
  onToggleExpand,
  myStatuses = [],
  friendStatuses = [],
  chatUser = null,
  unseenStatusCount = 0,
  statusUploadPhase = 'idle',
  statusUploadFailed = false,
  uploadingStatus = false,
  getFriendDisplayName,
  onOpenMyStatus,
  onOpenComposer,
  onOpenFriendStatus,
}) {
  const safeFriends = Array.isArray(friendStatuses) ? friendStatuses : []
  const safeMine = Array.isArray(myStatuses) ? myStatuses : []
  const myViewsCount = getTotalMyStatusViews(safeMine)
  const hasOwnStatuses = safeMine.length > 0

  const firstUnseenFriend = safeFriends.find((fb) => (fb?.unseen_count || 0) > 0)
  const firstUnseenName = firstUnseenFriend ? getFriendDisplayName(firstUnseenFriend) : ''
  const latestFriendName = safeFriends[0] ? getFriendDisplayName(safeFriends[0]) : ''

  const subtitle = summarizeUpdatesSubtitle({
    myStatuses: safeMine,
    friendStatuses: safeFriends,
    unseenStatusCount,
    statusUploadPhase,
    firstUnseenName,
    latestFriendName,
  })

  const collapsedAvatars = buildCollapsedAvatarStack({
    myStatuses: safeMine,
    friendStatuses: safeFriends,
    chatUser,
    getFriendName: getFriendDisplayName,
    limit: 3,
  })

  const mySublabel = getMyStatusSublabel({
    myStatuses: safeMine,
    statusUploadPhase,
    statusUploadFailed,
  })

  const subtitleColorClass =
    subtitle.tone === 'error'
      ? isLight ? 'text-rose-600' : 'text-rose-400'
      : subtitle.tone === 'success'
        ? isLight ? 'text-emerald-700' : 'text-emerald-400'
        : subtitle.tone === 'active'
          ? isLight ? 'text-amber-700' : 'text-amber-300/90'
          : isLight ? 'text-slate-500' : 'text-zinc-500'

  return (
    <div className="shrink-0 px-2 pt-0.5 pb-1.5">
      <section
        aria-label="Status updates"
        data-open={showStatusRings}
        className={`status-updates-panel relative isolate overflow-hidden rounded-2xl border transition-[background-color,border-color,box-shadow] duration-300 ${
          showStatusRings
            ? isLight
              ? 'border-amber-200/90 bg-white text-slate-900 shadow-[0_8px_26px_-18px_rgba(146,94,10,0.22)]'
              : 'border-amber-400/20 bg-[#13161b] text-white shadow-[0_10px_28px_-22px_rgba(250,204,21,0.3)]'
            : isLight
              ? 'border-slate-200/75 bg-[#f6f7f9] text-slate-900 hover:border-slate-300/80'
              : 'border-white/[0.06] bg-[#13161b]/85 text-white hover:border-white/[0.1]'
        }`}
      >
        {/* Full-width clickable & swipeable header */}
        <button
          ref={headerRef}
          type="button"
          aria-expanded={showStatusRings}
          aria-controls="status-stories-list"
          aria-label={showStatusRings ? 'Hide status updates' : 'Show status updates'}
          onClick={onToggleExpand}
          className={`group relative z-10 flex min-h-[54px] w-full cursor-pointer select-none items-center justify-between gap-2.5 px-3 py-2 text-left transition-[background-color,transform] duration-150 ease-out active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-400/70 ${
            isLight
              ? 'hover:bg-slate-900/[0.025] active:bg-slate-900/[0.04]'
              : 'hover:bg-white/[0.025] active:bg-white/[0.045]'
          }`}
        >
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <h2 className="text-[13px] font-bold tracking-[-0.015em] leading-none">
                Updates
              </h2>
              <span
                aria-hidden="true"
                className={`text-[10px] font-semibold leading-none ${
                  isLight ? 'text-slate-400' : 'text-zinc-500'
                }`}
              >
                · 24h
              </span>
            </div>
            <p className={`mt-1 truncate text-[11px] font-medium leading-tight transition-colors duration-200 ${subtitleColorClass}`}>
              {subtitle.text}
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Compact overlapping avatar preview stack (shown while collapsed) */}
            {collapsedAvatars.length > 0 && (
              <div
                aria-hidden="true"
                className={`status-avatar-stack flex items-center -space-x-2 ${
                  showStatusRings ? 'is-hidden' : ''
                }`}
              >
                {collapsedAvatars.map((item) => (
                  <span
                    key={item.key}
                    className={`status-stack-avatar relative h-[22px] w-[22px] overflow-hidden rounded-full ring-2 ${
                      item.unseen
                        ? isLight
                          ? 'ring-amber-400 bg-amber-50'
                          : 'ring-amber-400 bg-[#1a1d22]'
                        : isLight
                          ? 'ring-[#f6f7f9] bg-slate-200'
                          : 'ring-[#13161b] bg-[#1e232b]'
                    }`}
                  >
                    <AvatarImage
                      src={item.src}
                      className="h-full w-full object-cover pointer-events-none"
                      fallback={
                        <span className={`flex h-full w-full items-center justify-center text-[9px] font-bold ${
                          isLight ? 'text-slate-600' : 'text-zinc-300'
                        }`}>
                          {item.fallback}
                        </span>
                      }
                    />
                  </span>
                ))}
              </div>
            )}

            {unseenStatusCount > 0 && (
              <span className="status-unseen-pill inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-amber-400 px-1.5 text-[10px] font-bold tabular-nums leading-none text-[#171204]">
                {unseenStatusCount}
              </span>
            )}

            <span
              className={`inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[11px] font-semibold transition-all duration-200 ${
                showStatusRings
                  ? isLight
                    ? 'bg-amber-50 text-amber-800 ring-1 ring-inset ring-amber-200/90'
                    : 'bg-amber-400/[0.14] text-[#fde047] ring-1 ring-inset ring-amber-400/25'
                  : isLight
                    ? 'bg-white text-slate-600 ring-1 ring-inset ring-slate-200/90 group-hover:text-slate-900'
                    : 'bg-white/[0.06] text-zinc-300 group-hover:bg-white/[0.1] group-hover:text-white'
              }`}
            >
              <span key={showStatusRings ? 'hide' : 'view'} className="status-toggle-label">
                {showStatusRings ? 'Hide' : 'View'}
              </span>
              <ChevronDown
                ref={chevronRef}
                className={`h-3.5 w-3.5 transition-transform duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] ${
                  showStatusRings ? 'rotate-180' : 'group-hover:translate-y-[1px]'
                }`}
              />
            </span>
          </div>

          {/* Slim upload progress bar along header bottom while posting */}
          {uploadingStatus && (
            <StatusUploadHeaderBar isLight={isLight} phase={statusUploadPhase} />
          )}
        </button>

        {/* Smooth GPU-only expandable story rail */}
        <div
          className={`status-stories-reveal relative z-10 ${showStatusRings ? 'is-open' : ''}`}
          aria-hidden={!showStatusRings}
        >
          <div className="min-h-0 overflow-hidden">
            <div
              className={`border-t transition-colors duration-300 ${
                isLight ? 'border-slate-200/70' : 'border-white/[0.055]'
              }`}
            >
              <div
                id="status-stories-list"
                inert={!showStatusRings}
                className="flex snap-x snap-mandatory items-start gap-1 overflow-x-auto overscroll-x-contain px-2 pb-2.5 pt-2 scrollbar-none touch-scroll"
              >
                {/* My Status Tile (sibling + button avoids invalid nested buttons) */}
                <div
                  className="status-story-item relative w-[72px] shrink-0 snap-start sm:w-[76px]"
                  style={{ '--story-index': 0 }}
                >
                  <button
                    type="button"
                    onClick={onOpenMyStatus}
                    disabled={uploadingStatus && !hasOwnStatuses}
                    title={
                      statusUploadFailed
                        ? 'Review and retry status'
                        : hasOwnStatuses
                          ? `View my status (${safeMine.length})`
                          : 'Add a 24h status update'
                    }
                    className={`group flex w-full cursor-pointer select-none flex-col items-center rounded-2xl px-1 pb-1.5 pt-1.5 transition-[background-color,transform] duration-150 ease-out active:scale-[0.95] disabled:opacity-70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                      isLight ? 'hover:bg-slate-900/[0.04]' : 'hover:bg-white/[0.045]'
                    }`}
                  >
                    <span className="relative mb-1.5 flex h-[56px] w-[56px] shrink-0 items-center justify-center transition-transform duration-250 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-translate-y-0.5 group-hover:scale-[1.05]">
                      {hasOwnStatuses ? (
                        <StatusSegmentedRing
                          statuses={safeMine}
                          isLight={isLight}
                          isMe
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className={`absolute inset-[1px] rounded-full border-[1.75px] border-dashed transition-colors duration-200 ${
                            statusUploadFailed
                              ? 'border-rose-400/75 bg-rose-500/[0.06]'
                              : isLight
                                ? 'border-amber-400/80 bg-amber-50/70 group-hover:border-amber-500'
                                : 'border-amber-400/45 bg-amber-400/[0.05] group-hover:border-amber-400/75'
                          }`}
                        />
                      )}
                      <span
                        className={`relative flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 text-sm font-bold ${
                          isLight
                            ? 'bg-amber-100/80 text-amber-900 ring-white'
                            : 'bg-[#1f242e] text-amber-300 ring-[#13161b]'
                        }`}
                      >
                        <AvatarImage
                          src={chatUser?.profile_image || chatUser?.avatar}
                          className="h-full w-full object-cover pointer-events-none"
                          fallback={(chatUser?.name?.[0] || chatUser?.username?.[0] || 'U').toUpperCase()}
                        />
                      </span>
                      <StatusUploadRing />
                    </span>

                    <span
                      className={`w-full truncate text-center text-[11px] font-semibold leading-tight ${
                        isLight ? 'text-slate-900' : 'text-zinc-100'
                      }`}
                    >
                      Your status
                    </span>
                    <span
                      className={`mt-0.5 inline-flex max-w-full items-center justify-center gap-0.5 truncate text-[10px] font-medium tabular-nums leading-tight ${
                        statusUploadFailed
                          ? isLight ? 'text-rose-600' : 'text-rose-400'
                          : statusUploadPhase === 'done'
                            ? isLight ? 'text-emerald-700' : 'text-emerald-400'
                            : uploadingStatus || !hasOwnStatuses
                              ? isLight ? 'text-amber-700' : 'text-amber-300/90'
                              : isLight ? 'text-slate-500' : 'text-zinc-400'
                      }`}
                    >
                      {!uploadingStatus && !statusUploadFailed && statusUploadPhase !== 'done' && myViewsCount > 0 && (
                        <Eye className="h-2.5 w-2.5 shrink-0 opacity-80" aria-hidden="true" />
                      )}
                      <span className="truncate">{mySublabel}</span>
                    </span>
                  </button>

                  {!uploadingStatus && !statusUploadFailed && (
                    <button
                      type="button"
                      aria-label="Create new status"
                      title="Post a new status"
                      onClick={(e) => {
                        e.stopPropagation()
                        onOpenComposer()
                      }}
                      className={`status-add-badge absolute left-[calc(50%+9px)] top-[41px] z-10 flex h-[21px] w-[21px] cursor-pointer items-center justify-center rounded-full bg-gradient-to-br from-[#fde047] to-[#f59e0b] text-[#171204] ring-2 shadow-sm transition-transform duration-200 ease-[cubic-bezier(0.34,1.56,0.64,1)] hover:scale-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 ${
                        isLight ? 'ring-white' : 'ring-[#13161b]'
                      }`}
                    >
                      <Plus className="status-add-plus h-3 w-3 stroke-[3]" />
                    </button>
                  )}
                </div>

                {safeFriends.length > 0 && (
                  <div
                    aria-hidden="true"
                    className={`mx-0.5 mt-[18px] h-8 w-px shrink-0 ${
                      isLight ? 'bg-slate-200/90' : 'bg-white/[0.08]'
                    }`}
                  />
                )}

                {/* Friends' Active Status Tiles */}
                {safeFriends.map((fb, friendIndex) => {
                  const hasUnseen = (fb?.unseen_count || 0) > 0
                  const displayName = getFriendDisplayName(fb)
                  const featured = getFeaturedStatus(fb)
                  const mediaKind = getStatusMediaKind(featured)
                  const compactTime = formatCompactStatusTime(featured?.created_at || fb?.latest_at)
                  const sublabel = hasUnseen
                    ? compactTime && compactTime !== 'now' ? `New · ${compactTime}` : 'New'
                    : compactTime
                      ? compactTime === 'now' ? 'Just now' : `${compactTime} ago`
                      : 'Viewed'

                  return (
                    <div
                      key={fb.user_id}
                      className="status-story-item relative w-[72px] shrink-0 snap-start sm:w-[76px]"
                      style={{ '--story-index': friendIndex + 1 }}
                    >
                      <button
                        type="button"
                        onClick={() => onOpenFriendStatus(fb)}
                        title={`View ${displayName}'s status (${fb.total_count})`}
                        className={`group flex w-full cursor-pointer select-none flex-col items-center rounded-2xl px-1 pb-1.5 pt-1.5 transition-[background-color,transform] duration-150 ease-out active:scale-[0.95] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400 ${
                          isLight ? 'hover:bg-slate-900/[0.04]' : 'hover:bg-white/[0.045]'
                        }`}
                      >
                        <span className="relative mb-1.5 flex h-[56px] w-[56px] shrink-0 items-center justify-center transition-transform duration-250 ease-[cubic-bezier(0.34,1.56,0.64,1)] group-hover:-translate-y-0.5 group-hover:scale-[1.05]">
                          <StatusSegmentedRing
                            statuses={fb.statuses}
                            isLight={isLight}
                            hasUnseen={hasUnseen}
                          />
                          <span
                            className={`relative flex h-[46px] w-[46px] shrink-0 items-center justify-center overflow-hidden rounded-full ring-2 text-sm font-bold ${
                              isLight
                                ? 'bg-[#edf1f6] text-slate-700 ring-white'
                                : 'bg-[#1f242e] text-zinc-200 ring-[#13161b]'
                            }`}
                          >
                            <AvatarImage
                              src={fb.avatar}
                              className={`h-full w-full object-cover pointer-events-none transition-opacity duration-300 ${
                                hasUnseen ? 'opacity-100' : 'opacity-75 group-hover:opacity-95'
                              }`}
                              fallback={(displayName[0] || 'U').toUpperCase()}
                            />
                          </span>

                          {fb.unseen_count > 0 && (
                            <span
                              aria-label={`${fb.unseen_count} unseen`}
                              className={`absolute -right-0.5 -top-0.5 flex h-[17px] min-w-[17px] items-center justify-center rounded-full bg-amber-400 px-1 text-[9.5px] font-black tabular-nums leading-none text-[#171204] ring-2 ${
                                isLight ? 'ring-white' : 'ring-[#13161b]'
                              }`}
                            >
                              {fb.unseen_count}
                            </span>
                          )}

                          <StatusTypeBadge
                            kind={mediaKind}
                            isLight={isLight}
                            hasUnseen={hasUnseen}
                          />
                        </span>

                        <span
                          className={`w-full truncate text-center text-[11px] leading-tight ${
                            hasUnseen
                              ? isLight ? 'font-bold text-slate-900' : 'font-bold text-white'
                              : isLight ? 'font-medium text-slate-500' : 'font-medium text-zinc-400'
                          }`}
                        >
                          {displayName}
                        </span>
                        <span
                          className={`mt-0.5 w-full truncate text-center text-[10px] tabular-nums leading-tight ${
                            hasUnseen
                              ? isLight ? 'font-semibold text-amber-700' : 'font-semibold text-amber-300'
                              : isLight ? 'font-medium text-slate-400' : 'font-medium text-zinc-500'
                          }`}
                        >
                          {sublabel}
                        </span>
                      </button>
                    </div>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  )
}

export default memo(StatusUpdatesSection)
