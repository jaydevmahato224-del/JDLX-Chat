import { memo } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Forward,
  Loader2,
  Lock,
  Maximize2,
  Minimize2,
  RotateCw,
  Share2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react'
import { getAvatarCandidates, getChatPhotoCandidates, resolveMediaUrl } from '../config'
import { formatMessageTime } from '../utils/chatUiHelpers'
import { protectedMediaProps } from '../utils/screenProtection'
import RetryableChatImage from './RetryableChatImage'

const ImageLightboxModal = memo(function ImageLightboxModal({
  selectedPreviewImage,
  setSelectedPreviewImage,
  previewImages,
  previewIndex,
  isClosingPreview,
  lightboxDialogRef,
  activeConversation,
  chatUser,
  previewZoom,
  setPreviewZoom,
  panOffset,
  setPanOffset,
  previewRotation,
  setPreviewRotation,
  downloadingPreview,
  isFullscreen,
  toggleFullscreen,
  previewImageFailed,
  setPreviewImageFailed,
  isPanningRef,
  panStartRef,
  swipeTouchStartRef,
  touchDistRef,
  handleClosePreview,
  handleNextPreview,
  handlePrevPreview,
  handleJumpToPreview,
  handleCopyMedia,
  handleDownloadMedia,
  onForwardPreviewImage,
}) {
  if (!selectedPreviewImage) return null

  const currentPreview = previewImages[previewIndex]
  const isAvatarPreview = Boolean(
    currentPreview?.is_avatar ||
    currentPreview?.id === 'avatar' ||
    currentPreview?.id === 'contact-avatar' ||
    currentPreview?.id === 'my-avatar' ||
    currentPreview?.title === 'Profile Photo' ||
    currentPreview?.url === resolveMediaUrl(activeConversation?.contact_avatar) ||
    (chatUser?.profile_image && currentPreview?.url === resolveMediaUrl(chatUser.profile_image))
  )

  return (
    <div
      onClick={handleClosePreview}
      className={`fixed inset-0 z-50 flex flex-col justify-between bg-black/95 backdrop-blur-2xl select-none overflow-hidden jdlx-privacy-sensitive ${
        isClosingPreview ? 'animate-viewer-backdrop-exit' : 'animate-viewer-backdrop'
      }`}
      role="dialog"
      aria-modal="true"
      aria-label="Photo viewer"
      ref={lightboxDialogRef}
      tabIndex={-1}
    >
      {/* Top Minimalist Header Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`w-full px-3 sm:px-6 pt-[max(0.75rem,env(safe-area-inset-top,0px))] pb-3 sm:py-4 flex items-center justify-between z-30 bg-gradient-to-b from-black/85 via-black/40 to-transparent ${
          isClosingPreview ? 'animate-viewer-header-exit' : 'animate-viewer-header'
        }`}
      >
        {/* Left: Photo Info & Counter */}
        <div className="flex items-center gap-3 min-w-0">
          <div className="min-w-0 flex flex-col">
            <div className="flex items-center gap-2">
              <span className="text-white text-sm sm:text-base font-bold truncate">
                {isAvatarPreview ? 'Profile Photo' : (previewImages[previewIndex]?.title || (previewImages.length > 1
                  ? `${previewIndex + 1} of ${previewImages.length}`
                  : 'Photo'))}
              </span>
              <div className="w-1.5 h-1.5 rounded-full bg-[#facc15] shrink-0" />
              <span className="text-zinc-400 text-xs font-medium truncate">
                {previewImages[previewIndex]?.sender_name || 'JDLX Chat'}
              </span>
              {isAvatarPreview && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider bg-yellow-500/15 border border-yellow-500/30 text-[#facc15] flex items-center gap-1 shrink-0">
                  <Lock className="w-2.5 h-2.5" />
                  <span>Protected</span>
                </span>
              )}
            </div>
            {previewImages[previewIndex] && (
              <p className="text-[11px] text-zinc-400 font-medium truncate">
                {previewImages[previewIndex].subtitle || (
                  previewImages[previewIndex].created_at
                    ? `${previewImages[previewIndex].sender_name ? `${previewImages[previewIndex].sender_name} • ` : ''}${formatMessageTime(previewImages[previewIndex].created_at)}`
                    : (previewImages[previewIndex].sender_name ? `${previewImages[previewIndex].sender_name}` : '')
                )}
              </p>
            )}
          </div>
        </div>

        {/* Right: Action Buttons & Close */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {isAvatarPreview && (
            <div className="hidden sm:flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-yellow-500/10 border border-yellow-500/25 text-[#facc15] text-[11px] font-bold select-none mr-1">
              <Lock className="w-3 h-3 text-amber-500 shrink-0" />
              <span>Screenshots &amp; Downloads Disabled</span>
            </div>
          )}

          {/* Desktop Zoom Controls */}
          <div className="hidden md:flex items-center gap-1 bg-white/5 border border-white/10 rounded-full px-2 py-1 backdrop-blur-md mr-1">
            <button
              type="button"
              onClick={() => setPreviewZoom((z) => {
                const next = Math.max(1, +(z - 0.5).toFixed(1))
                if (next === 1) setPanOffset({ x: 0, y: 0 })
                return next
              })}
              disabled={previewZoom <= 1}
              title="Zoom out (-)"
              className="p-1 rounded-full text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                setPreviewZoom(1)
                setPanOffset({ x: 0, y: 0 })
              }}
              title="Reset zoom (0)"
              className="px-1.5 text-[11px] font-mono font-bold text-[#facc15] cursor-pointer"
            >
              {Math.round(previewZoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => setPreviewZoom((z) => Math.min(3.5, +(z + 0.5).toFixed(1)))}
              disabled={previewZoom >= 3.5}
              title="Zoom in (+)"
              className="p-1 rounded-full text-zinc-300 hover:text-white disabled:opacity-30 disabled:cursor-not-allowed transition cursor-pointer"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => setPreviewRotation((r) => (r + 90) % 360)}
            title="Rotate 90° (R)"
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
          >
            <RotateCw className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>

          {!isAvatarPreview && (
            <>
              <button
                type="button"
                onClick={() => handleCopyMedia(selectedPreviewImage)}
                title="Copy Image (C)"
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
              >
                <Copy className="w-4 h-4 sm:w-5 sm:h-5" />
              </button>

              {onForwardPreviewImage && (
                <button
                  type="button"
                  onClick={() => onForwardPreviewImage()}
                  title="Forward photo"
                  aria-label="Forward photo"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                >
                  <Forward className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}

              {typeof navigator !== 'undefined' && navigator.share && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await navigator.share({
                        title: 'JDLX Chat Photo',
                        url: selectedPreviewImage,
                      })
                    } catch {}
                  }}
                  title="Share photo"
                  className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
                >
                  <Share2 className="w-4 h-4 sm:w-5 sm:h-5" />
                </button>
              )}

              <button
                type="button"
                disabled={downloadingPreview}
                onClick={() => handleDownloadMedia(selectedPreviewImage)}
                title="Download photo (D)"
                aria-label="Download photo"
                className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] flex items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer disabled:opacity-60 disabled:cursor-wait"
              >
                {downloadingPreview ? (
                  <Loader2 className="w-4 h-4 sm:w-5 sm:h-5 animate-spin" />
                ) : (
                  <Download className="w-4 h-4 sm:w-5 sm:h-5" />
                )}
              </button>
            </>
          )}

          <button
            type="button"
            onClick={toggleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen (F)' : 'Enter Fullscreen (F)'}
            className="hidden sm:flex w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 text-white/90 hover:text-[#facc15] items-center justify-center transition border border-white/10 backdrop-blur-md cursor-pointer"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={handleClosePreview}
            className="w-10 h-10 sm:w-11 sm:h-11 rounded-full bg-white/15 hover:bg-rose-500/90 active:scale-95 text-white flex items-center justify-center transition-all duration-200 border border-white/20 backdrop-blur-md shadow-xl ml-1 cursor-pointer hover:rotate-90 group"
            title="Close viewer (Esc)"
            aria-label="Close"
          >
            <X className="w-5 h-5 sm:w-6 sm:h-6 transition-transform group-hover:scale-110" />
          </button>
        </div>
      </div>

      {/* Centered Image Canvas */}
      <div
        onClick={(e) => e.stopPropagation()}
        onTouchStart={(e) => {
          if (e.target instanceof Element && e.target.closest('button')) return
          if (e.touches.length === 1 && previewZoom === 1) {
            swipeTouchStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, active: true }
          } else if (e.touches.length === 2) {
            swipeTouchStartRef.current = { x: 0, y: 0, active: false }
            const dist = Math.hypot(
              e.touches[0].clientX - e.touches[1].clientX,
              e.touches[0].clientY - e.touches[1].clientY
            )
            touchDistRef.current = dist
          }
        }}
        onTouchEnd={(e) => {
          const start = swipeTouchStartRef.current
          const wasPinch = Boolean(touchDistRef.current)
          touchDistRef.current = null
          if (!wasPinch && start?.active && e.changedTouches.length === 1 && previewZoom === 1) {
            swipeTouchStartRef.current = { x: 0, y: 0, active: false }
            const diffX = e.changedTouches[0].clientX - start.x
            const diffY = e.changedTouches[0].clientY - start.y
            if (diffY > 70 && Math.abs(diffY) > Math.abs(diffX) * 1.5) {
              handleClosePreview()
              return
            }
            if (Math.abs(diffX) > 40 && Math.abs(diffX) > Math.abs(diffY) * 1.5) {
              if (diffX < 0) {
                handleNextPreview()
              } else {
                handlePrevPreview()
              }
            }
          } else {
            swipeTouchStartRef.current = { x: 0, y: 0, active: false }
          }
        }}
        className="flex-1 w-full flex items-center justify-center overflow-hidden p-2 sm:p-4 my-auto relative"
      >
        {previewImages.length > 1 && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handlePrevPreview()
              }}
              className="absolute left-2 sm:left-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/60 hover:bg-black/85 text-white/90 hover:text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all hover:scale-110 active:scale-95 cursor-pointer shadow-2xl"
              title="Previous photo (Left Arrow)"
            >
              <ChevronLeft className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                handleNextPreview()
              }}
              className="absolute right-2 sm:right-6 top-1/2 -translate-y-1/2 z-30 w-11 h-11 sm:w-12 sm:h-12 rounded-full bg-black/60 hover:bg-black/85 text-white/90 hover:text-white border border-white/15 backdrop-blur-md flex items-center justify-center transition-all hover:scale-110 active:scale-95 cursor-pointer shadow-2xl"
              title="Next photo (Right Arrow)"
            >
              <ChevronRight className="w-6 h-6" />
            </button>
          </>
        )}

        <div
          className={`relative flex items-center justify-center max-w-full max-h-full ${
            isClosingPreview ? 'animate-viewer-image-exit' : 'animate-viewer-image'
          }`}
        >
          {isAvatarPreview && (
            <div className="absolute -inset-6 sm:-inset-12 rounded-[50px] bg-gradient-to-tr from-[#facc15]/30 via-amber-500/20 to-yellow-600/10 blur-3xl pointer-events-none -z-10 animate-ambient-glow" />
          )}

          {previewImageFailed ? (
            <div className={
              isAvatarPreview
                ? 'w-[min(88vw,420px)] h-[min(88vw,420px)] sm:w-[min(80vw,520px)] sm:h-[min(80vw,520px)] max-h-[75vh] sm:max-h-[80vh] aspect-square rounded-[36px] sm:rounded-[44px] bg-[#16181d] text-amber-300 flex flex-col items-center justify-center gap-3 shadow-2xl border-2 sm:border-4 border-yellow-500/30 ring-4 sm:ring-8 ring-black/60 select-none'
                : 'px-8 py-12 rounded-2xl bg-[#16181d] text-zinc-400 flex flex-col items-center justify-center gap-2 border border-white/10 shadow-2xl'
            }>
              <span className="text-5xl font-black">
                {(currentPreview?.sender_name?.[0] || 'U').toUpperCase()}
              </span>
              <span className="text-xs font-medium text-zinc-400">
                {isAvatarPreview ? 'Profile photo unavailable' : 'Image unavailable'}
              </span>
            </div>
          ) : (
            <img
              key={selectedPreviewImage}
              src={selectedPreviewImage}
              alt={isAvatarPreview ? 'Profile Photo' : 'Enlarged Attachment'}
              referrerPolicy="no-referrer"
              onError={() => {
                const source = currentPreview?.url || selectedPreviewImage
                const candidates = isAvatarPreview
                  ? getAvatarCandidates(source)
                  : getChatPhotoCandidates(source)
                const currentIdx = candidates.indexOf(selectedPreviewImage)
                const nextCandidate = currentIdx >= 0
                  ? candidates[currentIdx + 1]
                  : candidates.find((url) => url !== selectedPreviewImage)
                if (nextCandidate && nextCandidate !== selectedPreviewImage) {
                  setSelectedPreviewImage(nextCandidate)
                  return
                }
                setPreviewImageFailed(true)
              }}
              style={{
                transform: `translate(${panOffset.x}px, ${panOffset.y}px) scale(${previewZoom}) rotate(${previewRotation}deg)`,
                cursor: previewZoom > 1 ? 'grab' : 'zoom-in',
              }}
              onPointerDown={(e) => {
                if (previewZoom > 1) {
                  isPanningRef.current = true
                  panStartRef.current = { x: e.clientX - panOffset.x, y: e.clientY - panOffset.y }
                  try { e.currentTarget.setPointerCapture(e.pointerId) } catch {}
                }
              }}
              onPointerMove={(e) => {
                if (isPanningRef.current && previewZoom > 1) {
                  setPanOffset({
                    x: e.clientX - panStartRef.current.x,
                    y: e.clientY - panStartRef.current.y,
                  })
                }
              }}
              onPointerUp={(e) => {
                isPanningRef.current = false
                try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
              }}
              onPointerCancel={(e) => {
                isPanningRef.current = false
                try { e.currentTarget.releasePointerCapture(e.pointerId) } catch {}
              }}
              onDoubleClick={() => {
                if (previewZoom > 1) {
                  setPreviewZoom(1)
                  setPanOffset({ x: 0, y: 0 })
                } else {
                  setPreviewZoom(2)
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && touchDistRef.current) {
                  const dist = Math.hypot(
                    e.touches[0].clientX - e.touches[1].clientX,
                    e.touches[0].clientY - e.touches[1].clientY
                  )
                  const diff = dist - touchDistRef.current
                  if (Math.abs(diff) > 8) {
                    setPreviewZoom((z) => {
                      const next = Math.max(1, Math.min(3.5, +(z + (diff > 0 ? 0.08 : -0.08)).toFixed(2)))
                      if (next === 1) setPanOffset({ x: 0, y: 0 })
                      return next
                    })
                    touchDistRef.current = dist
                  }
                }
              }}
              className={
                isAvatarPreview
                  ? 'w-[min(88vw,420px)] h-[min(88vw,420px)] sm:w-[min(80vw,520px)] sm:h-[min(80vw,520px)] max-h-[75vh] sm:max-h-[80vh] aspect-square rounded-[36px] sm:rounded-[44px] object-cover shadow-2xl border-2 sm:border-4 border-yellow-500/30 ring-4 sm:ring-8 ring-black/60 transition-transform duration-75 select-none touch-none jdlx-protected-image'
                  : 'max-h-[78vh] sm:max-h-[82vh] max-w-[92vw] min-w-[min(88vw,340px)] sm:min-w-[min(70vw,480px)] w-auto h-auto rounded-2xl object-contain shadow-2xl border border-white/10 transition-transform duration-75 select-none touch-none'
              }
              {...(isAvatarPreview ? protectedMediaProps : {})}
            />
          )}
          {isAvatarPreview && (
            <div
              className="absolute inset-0 z-20 pointer-events-auto cursor-default rounded-[36px] sm:rounded-[44px]"
              onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); return false }}
              onDragStart={(e) => { e.preventDefault(); e.stopPropagation(); return false }}
            />
          )}
        </div>
      </div>

      {/* Caption Bar */}
      {previewImages[previewIndex]?.caption && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`max-w-xl mx-auto px-4 py-2 my-1 rounded-2xl bg-black/75 border border-white/10 backdrop-blur-md text-white text-xs sm:text-sm text-center shadow-xl select-text z-20 ${
            isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
          }`}
        >
          {previewImages[previewIndex].caption}
        </div>
      )}

      {/* Bottom Thumbnail Filmstrip */}
      {previewImages.length > 1 && (
        <div
          onClick={(e) => e.stopPropagation()}
          className={`w-full max-w-xl mx-auto flex items-center justify-center gap-2 px-3 py-2 overflow-x-auto scrollbar-none z-20 my-1 ${
            isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
          }`}
        >
          {previewImages.map((pImg, pIdx) => (
            <div
              key={pImg.id || pIdx}
              onClick={() => handleJumpToPreview(pIdx)}
              className={`relative w-11 h-11 sm:w-12 sm:h-12 rounded-xl overflow-hidden cursor-pointer shrink-0 transition-all ${
                pIdx === previewIndex
                  ? 'ring-2 ring-[#facc15] scale-105 opacity-100 shadow-lg shadow-yellow-500/30'
                  : 'opacity-40 hover:opacity-85'
              }`}
            >
              <RetryableChatImage src={pImg.url} alt="" className="w-full h-full object-cover" />
            </div>
          ))}
        </div>
      )}

      {/* Bottom Hint */}
      <div className={`text-[11px] text-zinc-400 select-none px-3 pt-0.5 pb-[max(0.65rem,env(safe-area-inset-bottom,0px))] font-medium text-center ${
        isClosingPreview ? 'animate-viewer-footer-exit' : 'animate-viewer-footer'
      }`}>
        {isAvatarPreview
          ? '🔒 Profile Photo Protected: Screenshots & downloads are disabled • Esc to close'
          : `${previewImages.length > 1 ? 'Use ← / → arrows or swipe to browse • ' : ''}Double-click to zoom • F for fullscreen • D to download • C to copy • Esc to close`}
      </div>
    </div>
  )
})

export default ImageLightboxModal
