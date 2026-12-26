import { useEffect, useMemo, useState } from 'react'
import { FileText, Film, Lock, Music, Search, Send, Share2, X } from 'lucide-react'
import AvatarImage from './AvatarImage'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { filterShareConversations, summarizeSharedPayload } from '../utils/shareTargetHelpers'

/**
 * WhatsApp-style recipient picker shown when the user shares a photo, video,
 * audio, document, or link into JDLX Chat from the device Share Sheet.
 * Never auto-sends: selecting a chat opens it (or its Chat Lock gate first)
 * and routes the payload through the existing preview/composer/E2EE flows.
 */
export default function ShareToChatSheet({
  share,
  conversations,
  lockedRoomIds,
  isLight = false,
  getDisplayName,
  isSystem,
  isDeleted,
  onSelectConversation,
  onCancel,
}) {
  const [search, setSearch] = useState('')
  const dialogRef = useDialogA11y(Boolean(share), onCancel)

  useEffect(() => {
    if (!share) setSearch('')
  }, [share])

  const previewUrl = useMemo(() => {
    const firstImage = share?.files?.find((f) => String(f?.type || '').startsWith('image/'))
    if (!firstImage || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return ''
    try {
      return URL.createObjectURL(firstImage)
    } catch {
      return ''
    }
  }, [share])

  useEffect(() => () => {
    if (previewUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  const filtered = useMemo(
    () => filterShareConversations(conversations, search, { isSystem, isDeleted }),
    [conversations, search, isSystem, isDeleted],
  )

  if (!share) return null

  const summary = summarizeSharedPayload(share)
  const firstFile = share.files?.[0] || null
  const firstMime = String(firstFile?.type || '')
  const PreviewIcon = firstMime.startsWith('video/')
    ? Film
    : firstMime.startsWith('audio/')
      ? Music
      : firstFile
        ? FileText
        : Share2

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end sm:items-center justify-center bg-black/70 backdrop-blur-sm p-0 sm:p-4"
      onClick={onCancel}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="jdlx-share-sheet-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full sm:max-w-md max-h-[86dvh] flex flex-col overflow-hidden rounded-t-3xl sm:rounded-3xl border shadow-2xl ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#121418] border-white/10 text-white'
        }`}
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))' }}
      >
        <div className={`flex items-center justify-between gap-3 px-4 py-3.5 border-b ${
          isLight ? 'border-slate-200' : 'border-white/[0.08]'
        }`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-400 text-[#171204]">
              <Share2 className="h-4 w-4 stroke-[2.2]" />
            </span>
            <div className="min-w-0">
              <h2 id="jdlx-share-sheet-title" className="text-sm font-extrabold tracking-tight truncate">
                Share to JDLX Chat
              </h2>
              <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Choose a chat to continue
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            aria-label="Cancel share"
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full cursor-pointer transition-colors ${
              isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-zinc-300'
            }`}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Shared content preview strip */}
        <div className={`mx-4 mt-3 flex items-center gap-3 rounded-2xl p-2.5 border ${
          isLight ? 'bg-slate-50 border-slate-200/80' : 'bg-white/[0.04] border-white/[0.08]'
        }`}>
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Shared preview"
              className="h-12 w-12 shrink-0 rounded-xl object-cover bg-black"
            />
          ) : (
            <div className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-xl ${
              isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-amber-300'
            }`}>
              <PreviewIcon className="h-5 w-5" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold truncate">{summary}</p>
            {share.text ? (
              <p className={`text-[11px] truncate mt-0.5 ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
                {share.text}
              </p>
            ) : firstFile?.name ? (
              <p className={`text-[11px] truncate mt-0.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                {firstFile.name}
              </p>
            ) : null}
          </div>
        </div>

        {/* Recipient search */}
        <div className="px-4 pt-3 pb-2">
          <div className={`flex items-center gap-2 rounded-xl border px-3 h-10 ${
            isLight
              ? 'bg-slate-100 border-transparent focus-within:bg-white focus-within:border-amber-500/50'
              : 'bg-[#1a1d23] border-white/[0.06] focus-within:border-amber-400/50'
          }`}>
            <Search className={`h-4 w-4 shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search chats..."
              aria-label="Search chats to share with"
              className="w-full min-w-0 bg-transparent text-base sm:text-xs font-medium outline-none"
            />
          </div>
        </div>

        {/* Conversations list */}
        <div className="flex-1 min-h-0 overflow-y-auto px-2 pb-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className={`py-10 text-center text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              No matching chats found.
            </div>
          ) : (
            filtered.map((conv) => {
              const title = getDisplayName?.(conv) || conv.title || conv.contact_name || 'Chat'
              const avatar = conv.contact_avatar || conv.other_user?.avatar || conv.avatar_url || conv.avatar || ''
              const isLocked = Boolean(lockedRoomIds?.has?.(String(conv.id)))
              const fallbackChar = String(title).trim().charAt(0).toUpperCase() || '?'
              return (
                <button
                  key={String(conv.id)}
                  type="button"
                  onClick={() => onSelectConversation(conv)}
                  className={`w-full flex items-center gap-3 rounded-2xl px-3 py-2.5 text-left transition-colors cursor-pointer ${
                    isLight ? 'hover:bg-slate-100 active:bg-slate-200/70' : 'hover:bg-white/[0.06] active:bg-white/10'
                  }`}
                >
                  <div className={`relative h-10 w-10 shrink-0 rounded-full overflow-hidden flex items-center justify-center font-bold text-sm ${
                    isLight ? 'bg-amber-100 text-amber-800' : 'bg-[#22262f] text-amber-300'
                  }`}>
                    <AvatarImage
                      src={avatar}
                      alt={title}
                      className="h-full w-full object-cover"
                      fallback={fallbackChar}
                    />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold truncate">{title}</span>
                      {isLocked && (
                        <Lock className="h-3 w-3 shrink-0 text-amber-500" aria-label="Locked chat" />
                      )}
                    </div>
                    {(conv.contact_username || conv.other_user?.username) && (
                      <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                        @{conv.contact_username || conv.other_user?.username}
                      </p>
                    )}
                  </div>
                  <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
                    isLight ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-amber-300'
                  }`}>
                    <Send className="h-3.5 w-3.5" />
                  </span>
                </button>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
