import { memo, useState } from 'react'
import { ChevronRight, Copy, ImageOff, Star, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { resolveMediaUrl } from '../config'
import RetryableChatImage from './RetryableChatImage'
import { formatMessageTime, getMeaningfulMessageText, getMessageMediaFallbackLabel } from '../utils/chatUiHelpers'
import { triggerHaptic } from '../utils/haptics'
import { copyTextToClipboard } from '../utils/clipboard'
import { isOwnChatMessage } from '../utils/messageSender'

function StarredMediaImage({ src, isLight }) {
  const [failedSrc, setFailedSrc] = useState(null)
  const failed = !src || failedSrc === src
  return (
    <div
      className={`rounded-xl overflow-hidden max-h-48 border flex items-center justify-center ${
        isLight ? 'border-slate-200 bg-slate-100' : 'border-white/10 bg-black/20'
      }`}
    >
      {failed ? (
        <div
          className={`w-full min-h-[120px] flex flex-col items-center justify-center gap-1.5 px-4 py-5 text-center ${
            isLight ? 'text-slate-500' : 'text-zinc-400'
          }`}
        >
          <ImageOff className="w-5 h-5 opacity-75" />
          <span className="text-[11px] font-semibold">Photo unavailable</span>
        </div>
      ) : (
        <RetryableChatImage
          src={src}
          alt="Starred media"
          onFailed={() => setFailedSrc(src)}
          className="max-h-48 w-full object-cover rounded-xl"
        />
      )}
    </div>
  )
}

const StarredMessagesModal = memo(function StarredMessagesModal({
  presence,
  isLight,
  chatUser,
  activeConversation,
  activeRoomStarredMessages,
  getContactDisplayName,
  toggleStarMessage,
  onClose,
  onJumpToMessage,
}) {
  if (!presence?.mounted) return null

  return (
    <div
      role="presentation"
      onClick={onClose}
      className={`fixed inset-0 z-50 bg-black/75 backdrop-blur-md flex items-end sm:items-center justify-center p-0 sm:p-4 ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Starred Messages"
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg max-h-[85dvh] rounded-t-[24px] sm:rounded-2xl border border-b-0 sm:border-b flex flex-col shadow-2xl ${sheetModalMotionClass(presence.isClosing, 'sm')} overflow-hidden pb-[max(1rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#0f1114] border-white/[0.07] text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Modal Header */}
        <div className={`p-4 sm:p-5 border-b flex items-center justify-between shrink-0 ${
          isLight ? 'border-slate-100 bg-slate-50/50' : 'border-[#202026] bg-[#16161a]/60'
        }`}>
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-amber-500/20 text-[#facc15] border border-amber-500/30 flex items-center justify-center shadow-xs">
              <Star className="w-5 h-5 fill-amber-400 text-amber-400" />
            </div>
            <div>
              <h3 className="text-base font-black tracking-tight flex items-center gap-2">
                <span>Starred Messages</span>
                <span className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full ${
                  isLight ? 'bg-amber-100 text-amber-800' : 'bg-yellow-500/10 text-[#facc15] border border-yellow-500/25'
                }`}>
                  {activeRoomStarredMessages.length}
                </span>
              </h3>
              <p className="text-xs text-zinc-400">
                Saved messages in chat with {getContactDisplayName(activeConversation)}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-xl transition cursor-pointer ${
              isLight ? 'hover:bg-slate-100 text-slate-600' : 'hover:bg-white/10 text-zinc-400'
            }`}
            title="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Modal Content / List */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-3 custom-scrollbar">
          {activeRoomStarredMessages.length === 0 ? (
            <div className="py-12 px-4 text-center space-y-3">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-amber-500 flex items-center justify-center mx-auto">
                <Star className="w-7 h-7 stroke-[1.8]" />
              </div>
              <div>
                <h4 className="text-sm font-black">No starred messages yet</h4>
                <p className="text-xs text-zinc-400 max-w-xs mx-auto pt-1">
                  Star important messages, photos, links, or notes to easily find them here anytime.
                </p>
              </div>
              <p className="text-[11px] text-amber-500/80 font-medium">
                Tip: Hover over or tap any message in chat and select "Star Message".
              </p>
            </div>
          ) : (
            activeRoomStarredMessages.map((sMsg) => {
              const isMine = isOwnChatMessage(sMsg, chatUser?.id, chatUser?.username)
              const senderName = isMine ? 'You' : (sMsg.sender_name || getContactDisplayName(activeConversation))
              const starredText = getMeaningfulMessageText(sMsg)

              return (
                <div
                  key={sMsg.id}
                  className={`p-3.5 rounded-2xl border transition-all space-y-2.5 group ${
                    isLight
                      ? 'bg-slate-50 hover:bg-slate-100/80 border-slate-200'
                      : 'bg-[#18181b] hover:bg-[#1e1e24] border-white/[0.07]'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-2">
                      <span className={`font-bold ${isMine ? 'text-amber-500' : 'text-emerald-500'}`}>
                        {senderName}
                      </span>
                      <span className="text-[10px] opacity-60">
                        {formatMessageTime(sMsg.created_at)}
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light')
                        toggleStarMessage(sMsg)
                      }}
                      className={`p-1.5 rounded-lg text-amber-400 hover:text-rose-400 transition cursor-pointer ${
                        isLight ? 'hover:bg-slate-200' : 'hover:bg-white/10'
                      }`}
                      title="Unstar message"
                    >
                      <Star className="w-4 h-4 fill-amber-400 hover:fill-none" />
                    </button>
                  </div>

                  {sMsg.media_url ? (
                    <div className="space-y-2">
                      <StarredMediaImage src={resolveMediaUrl(sMsg.media_url)} isLight={isLight} />
                      {starredText && (
                        <p className="text-xs leading-relaxed break-words line-clamp-3 select-text">
                          {starredText}
                        </p>
                      )}
                    </div>
                  ) : (
                    <p className="text-xs leading-relaxed break-words line-clamp-4 select-text">
                      {starredText || getMessageMediaFallbackLabel(sMsg) || <span className="italic opacity-60">Empty message</span>}
                    </p>
                  )}

                  <div className="flex items-center justify-between pt-1 border-t border-black/5 dark:border-white/5">
                    <span className="text-[10px] opacity-50">
                      {sMsg.starredAt ? `Starred ${new Date(sMsg.starredAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}` : ''}
                    </span>

                    <div className="flex items-center gap-2">
                      {starredText && (
                        <button
                          type="button"
                          onClick={async () => {
                            triggerHaptic('light')
                            const ok = await copyTextToClipboard(starredText)
                            if (ok) toast.success('Text copied')
                          }}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition flex items-center gap-1 cursor-pointer ${
                            isLight
                              ? 'border-slate-300 hover:bg-slate-200 text-slate-700'
                              : 'border-zinc-700 hover:bg-white/10 text-zinc-300'
                          }`}
                        >
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light')
                          onJumpToMessage?.(sMsg.id)
                        }}
                        className="px-3 py-1 rounded-lg text-[11px] font-bold bg-amber-500 hover:bg-amber-600 text-black transition flex items-center gap-1 cursor-pointer shadow-xs active:scale-95"
                      >
                        <span>Go to message</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              )
            })
          )}
        </div>

        {activeRoomStarredMessages.length > 0 && (
          <div className={`p-3 border-t text-center shrink-0 ${
            isLight ? 'border-slate-100 bg-slate-50/50' : 'border-[#202026] bg-[#16161a]/60'
          }`}>
            <p className="text-[11px] text-zinc-400">
              Starred messages are private to your device &amp; session.
            </p>
          </div>
        )}
      </div>
    </div>
  )
})

export default StarredMessagesModal
