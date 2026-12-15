import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  Check,
  Clock,
  Image as ImageIcon,
  Loader2,
  Palette,
  Send,
  Type,
  Users,
  Video,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { apiFetch } from '../utils/apiFetch'
import { compressImageForChat, formatMediaByteSize } from '../utils/imageCompression'
import { normalizeUploadFilename } from '../utils/uploadHelpers'
import { probeVideoDurationSeconds, transcodeVideoFile } from '../utils/videoTrimCompress'
import { pauseBlurShield } from '../utils/screenProtection'
import { triggerHaptic } from '../utils/haptics'
import { SheetGrabHandle } from './SwipeableConversationRow'
import {
  getStatusFontClass,
  getStatusGradientClass,
  STATUS_FONTS,
  STATUS_GRADIENTS,
} from '../utils/statusThemes'

// Status-only rules (chat videos are unaffected): a status video may run
// longer than STATUS_VIDEO_MAX_SECONDS as long as the uploaded file stays
// within STATUS_VIDEO_TARGET_BYTES. Videos already at/under the target are
// uploaded untouched; larger ones are compressed on publish, and the manual
// trimmer (user-picked part, never automatic) is the fallback.
const STATUS_VIDEO_MAX_SECONDS = 60
const STATUS_VIDEO_TARGET_BYTES = 15 * 1024 * 1024
const STATUS_VIDEO_TRANSCODE_TARGET_BYTES = Math.floor(STATUS_VIDEO_TARGET_BYTES * 0.95)

function formatStatusSeconds(totalSeconds) {
  const safe = Math.max(0, Math.floor(Number(totalSeconds) || 0))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return minutes > 0 ? `${minutes}:${String(seconds).padStart(2, '0')}` : `${seconds}s`
}

export default function StatusComposerModal({
  open = false,
  onClose,
  isLight = false,
}) {
  const { chatToken, friends, createStatus } = useChatStore(
    useShallow((s) => ({
      chatToken: s.chatToken,
      friends: s.friends,
      createStatus: s.createStatus,
    }))
  )

  const dialogRef = useDialogA11y(open, onClose)
  const fileInputRef = useRef(null)

  const [mode, setMode] = useState('text') // 'text' | 'media'
  const [textContent, setTextContent] = useState('')
  const [bgGradient, setBgGradient] = useState('amber_gold')
  const [fontStyle, setFontStyle] = useState('sans')
  const [selectedFile, setSelectedFile] = useState(null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [mediaKind, setMediaKind] = useState('image') // 'image' | 'video'
  const [visibility, setVisibility] = useState('friends') // 'friends' | 'except' | 'only'
  const [audienceIds, setAudienceIds] = useState([])
  const [publishing, setPublishing] = useState(false)
  // WhatsApp-style manual trim (status videos over the limit only): the user
  // picks the start/end of the part they want to share — nothing is trimmed
  // automatically. Nulls mean "no trim needed / not a long video".
  const [videoDurationSeconds, setVideoDurationSeconds] = useState(null)
  const [trimStartSeconds, setTrimStartSeconds] = useState(null)
  const [trimEndSeconds, setTrimEndSeconds] = useState(null)
  const [trimProgress, setTrimProgress] = useState(null)
  const [trimMode, setTrimMode] = useState(false)
  const [trimFallback, setTrimFallback] = useState(false)

  useEffect(() => {
    if (!open) {
      setTextContent('')
      setSelectedFile(null)
      setMediaKind('image')
      setVisibility('friends')
      setAudienceIds([])
      setPublishing(false)
      setVideoDurationSeconds(null)
      setTrimStartSeconds(null)
      setTrimEndSeconds(null)
      setTrimProgress(null)
      setTrimMode(false)
      setTrimFallback(false)
      setPreviewUrl((prev) => {
        if (prev) {
          try { URL.revokeObjectURL(prev) } catch {}
        }
        return ''
      })
    }
  }, [open])

  if (!open) return null

  const handleFilePicked = async (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const isVideo = file.type.startsWith('video/')
    const isImage = file.type.startsWith('image/')
    if (!isVideo && !isImage) {
      toast.error('Please choose a photo or an MP4/WebM video.')
      return
    }
    if (isImage && file.size > 10 * 1024 * 1024) {
      toast.error(
        `This photo is ${formatMediaByteSize(file.size)} — status photos can be up to 10 MB. Please choose a smaller photo.`
      )
      return
    }
    // Videos are not size-rejected at pick time: at/under the 15 MB target
    // they upload as-is (already compressed, any length); larger ones are
    // compressed on publish, with manual trimming as the fallback.
    let pickedDuration = null
    if (isVideo) {
      // Fail-open: an unprobeable duration (null) still lets the pick through;
      // the backend re-checks MP4/MOV containers for scope=status uploads.
      pickedDuration = await probeVideoDurationSeconds(file)
    }
    if (previewUrl) {
      try { URL.revokeObjectURL(previewUrl) } catch {}
    }
    setVideoDurationSeconds(pickedDuration)
    setTrimMode(false)
    setTrimFallback(false)
    if (
      pickedDuration !== null
      && pickedDuration > STATUS_VIDEO_MAX_SECONDS
      && file.size > STATUS_VIDEO_TARGET_BYTES
    ) {
      // Large AND long: compression on publish will handle it, and the
      // sliders below let the user trim a shorter part themselves instead.
      setTrimStartSeconds(0)
      setTrimEndSeconds(STATUS_VIDEO_MAX_SECONDS)
      toast(
        `This video is ${formatStatusSeconds(pickedDuration)} and ${formatMediaByteSize(file.size)}. When you post, it will be compressed to under 15 MB — or trim a shorter part below.`,
        { icon: '✂️', duration: 5000 }
      )
    } else {
      setTrimStartSeconds(null)
      setTrimEndSeconds(null)
    }
    setSelectedFile(file)
    setMediaKind(isVideo ? 'video' : 'image')
    setPreviewUrl(URL.createObjectURL(file))
    setMode('media')
  }

  const statusVideoNeedsCompression =
    mediaKind === 'video' && Boolean(selectedFile) && selectedFile.size > STATUS_VIDEO_TARGET_BYTES

  const showStatusTrimPanel =
    mediaKind === 'video'
    && Boolean(selectedFile)
    && videoDurationSeconds !== null
    && (trimFallback || (videoDurationSeconds > STATUS_VIDEO_MAX_SECONDS && statusVideoNeedsCompression))

  const shouldTrimOnPublish =
    mediaKind === 'video' && trimMode && trimStartSeconds !== null && trimEndSeconds !== null

  const handleTrimStartChange = (value) => {
    setTrimMode(true)
    const duration = videoDurationSeconds || 0
    const currentEnd = trimEndSeconds ?? STATUS_VIDEO_MAX_SECONDS
    const nextStart = Math.min(Math.max(0, value), Math.max(0, currentEnd - 1))
    setTrimStartSeconds(nextStart)
    if (currentEnd - nextStart > STATUS_VIDEO_MAX_SECONDS) {
      setTrimEndSeconds(Math.min(duration, nextStart + STATUS_VIDEO_MAX_SECONDS))
    }
  }

  const handleTrimEndChange = (value) => {
    setTrimMode(true)
    const duration = videoDurationSeconds || 0
    const currentStart = trimStartSeconds ?? 0
    const nextEnd = Math.max(Math.min(value, duration), currentStart + 1)
    setTrimEndSeconds(nextEnd)
    if (nextEnd - currentStart > STATUS_VIDEO_MAX_SECONDS) {
      setTrimStartSeconds(nextEnd - STATUS_VIDEO_MAX_SECONDS)
    }
  }

  const toggleAudienceFriend = (fid) => {
    const idNum = Number(fid)
    setAudienceIds((prev) =>
      prev.includes(idNum) ? prev.filter((x) => x !== idNum) : [...prev, idNum]
    )
  }

  const handlePublish = async () => {
    if (publishing) return
    if (mode === 'text' && !textContent.trim()) {
      toast.error('Please write something for your status.')
      return
    }
    if (mode === 'media' && !selectedFile) {
      toast.error('Please choose a photo or video first.')
      return
    }
    if (visibility === 'only' && audienceIds.length === 0) {
      toast.error('Please select at least one friend to share with.')
      return
    }

    setPublishing(true)
    try {
      let uploadedMediaUrl = null
      if (mode === 'media' && selectedFile) {
        let uploadFile = selectedFile
        if (mediaKind === 'image') {
          try {
            uploadFile = await compressImageForChat(selectedFile)
          } catch {
            uploadFile = selectedFile
          }
        }
        if (mediaKind === 'video' && shouldTrimOnPublish) {
          // The user picked a part with the trim sliders: only that part is
          // prepared and uploaded — nothing is trimmed automatically.
          try {
            uploadFile = await transcodeVideoFile(selectedFile, {
              startSeconds: trimStartSeconds || 0,
              endSeconds: Math.min(
                trimEndSeconds ?? STATUS_VIDEO_MAX_SECONDS,
                (trimStartSeconds || 0) + STATUS_VIDEO_MAX_SECONDS
              ),
              targetMaxBytes: STATUS_VIDEO_TRANSCODE_TARGET_BYTES,
              maxDimension: 1280,
              onProgress: (ratio) => setTrimProgress(ratio),
            })
          } catch {
            toast.error(
              `We couldn't prepare the part you selected. Please trim a shorter part (up to ${STATUS_VIDEO_MAX_SECONDS} seconds) and try again.`
            )
            setTrimProgress(null)
            setPublishing(false)
            return
          }
          setTrimProgress(null)
        } else if (statusVideoNeedsCompression) {
          // Larger than the 15 MB status target: compress the whole video
          // (any length is fine once it fits). Already-compressed videos at
          // or under the target never reach this branch — they upload as-is.
          const activateTrimFallback = async (message) => {
            setTrimFallback(true)
            const retryDuration = videoDurationSeconds ?? await probeVideoDurationSeconds(selectedFile)
            if (retryDuration) {
              setVideoDurationSeconds(retryDuration)
              setTrimStartSeconds((prev) => prev ?? 0)
              setTrimEndSeconds((prev) => prev ?? Math.min(retryDuration, STATUS_VIDEO_MAX_SECONDS))
            }
            toast.error(message)
          }
          try {
            const compressed = await transcodeVideoFile(selectedFile, {
              targetMaxBytes: STATUS_VIDEO_TRANSCODE_TARGET_BYTES,
              maxDimension: 1280,
              onProgress: (ratio) => setTrimProgress(ratio),
            })
            setTrimProgress(null)
            if (compressed.size > STATUS_VIDEO_TARGET_BYTES) {
              await activateTrimFallback(
                `This video is still ${formatMediaByteSize(compressed.size)} after compressing — status videos can be up to 15 MB. Please trim a shorter part below and post again.`
              )
              setPublishing(false)
              return
            }
            uploadFile = compressed
          } catch {
            setTrimProgress(null)
            await activateTrimFallback(
              'Could not compress this video on this device. Please trim a shorter part below, or choose a smaller video.'
            )
            setPublishing(false)
            return
          }
        }
        const formData = new FormData()
        formData.append('file', uploadFile, normalizeUploadFilename(uploadFile, mediaKind))
        formData.append('kind', mediaKind)
        formData.append('scope', 'status')

        const upRes = await apiFetch('/chat/upload', {
          method: 'POST',
          headers: { Authorization: `Bearer ${chatToken}` },
          body: formData,
          timeoutMs: mediaKind === 'video' ? 120000 : 45000,
        })
        const upJson = await upRes.json().catch(() => null)
        if (!upRes.ok || !upJson?.success || !upJson?.data?.url) {
          toast.error(upJson?.message || 'Could not upload your status media. Please try again.')
          setPublishing(false)
          return
        }
        uploadedMediaUrl = upJson.data.url
      }

      const res = await createStatus({
        status_type: mode === 'text' ? 'text' : mediaKind,
        text_content: textContent.trim(),
        media_url: uploadedMediaUrl,
        bg_gradient: bgGradient,
        font_style: fontStyle,
        visibility,
        audience_ids: visibility === 'friends' ? [] : audienceIds,
      })

      if (res.success) {
        triggerHaptic('medium')
        toast.success('Status posted for 24 hours')
        onClose?.()
      } else {
        toast.error(res.error || 'Could not post status')
      }
    } catch (err) {
      toast.error(err?.message || 'Could not publish status')
    } finally {
      setPublishing(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-[155] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-md"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Post a status"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`w-full max-w-lg rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#121318] border-white/10 text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

        {/* Header */}
        <div
          className={`px-4 sm:px-5 py-3.5 border-b flex items-center justify-between gap-3 shrink-0 ${
            isLight ? 'border-slate-200 bg-slate-50/70' : 'border-white/[0.08] bg-[#171920]'
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-gradient-to-br from-amber-400 to-amber-600 text-black flex items-center justify-center shrink-0 shadow-sm">
              <Camera className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-tight">Add Status</h2>
              <p className={`text-[11px] flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                <Clock className="w-3 h-3 shrink-0" />
                <span>Visible to friends for 24 hours</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close status composer"
            className="ui-icon-btn h-8 w-8 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className={`px-4 sm:px-5 py-2.5 border-b flex items-center gap-2 shrink-0 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
          <button
            type="button"
            onClick={() => setMode('text')}
            className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              mode === 'text'
                ? 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-xs'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-white/[0.05] text-zinc-400 hover:text-white'
            }`}
          >
            <Type className="w-3.5 h-3.5" />
            <span>Text Status</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('media')
              if (!selectedFile) {
                pauseBlurShield(8000)
                fileInputRef.current?.click()
              }
            }}
            className={`flex-1 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition cursor-pointer ${
              mode === 'media'
                ? 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-xs'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-white/[0.05] text-zinc-400 hover:text-white'
            }`}
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>Photo / Video</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/mp4,video/webm,video/quicktime"
            className="hidden"
            onChange={handleFilePicked}
          />
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {mode === 'text' ? (
            <>
              {/* Live Gradient Card Preview + Input */}
              <div
                className={`rounded-3xl p-5 min-h-[190px] flex flex-col justify-center items-center text-center border border-white/10 shadow-inner transition-all ${getStatusGradientClass(
                  bgGradient
                )}`}
              >
                <textarea
                  rows={4}
                  maxLength={700}
                  value={textContent}
                  onChange={(e) => setTextContent(e.target.value)}
                  placeholder="Share an update with friends…"
                  className={`w-full bg-transparent border-0 resize-none text-center text-lg sm:text-xl focus:outline-none focus:ring-0 placeholder:text-white/45 ${getStatusFontClass(
                    fontStyle
                  )}`}
                />
              </div>

              {/* Background & Font Pickers */}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-1.5">
                  <Palette className="w-3.5 h-3.5 text-amber-500 mr-1" />
                  {STATUS_GRADIENTS.map((g) => (
                    <button
                      key={g.key}
                      type="button"
                      onClick={() => setBgGradient(g.key)}
                      title={g.label}
                      aria-label={`${g.label} background`}
                      className={`w-7 h-7 rounded-full border-2 transition cursor-pointer ${g.swatchClass} ${
                        bgGradient === g.key
                          ? 'border-amber-400 scale-110 shadow-md'
                          : 'border-white/20 opacity-80 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  {STATUS_FONTS.map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setFontStyle(f.key)}
                      className={`px-2 py-1 rounded-lg text-[11px] border cursor-pointer transition ${
                        fontStyle === f.key
                          ? 'border-amber-500 bg-amber-500/20 text-amber-400 font-bold'
                          : isLight
                            ? 'border-slate-200 text-slate-600'
                            : 'border-white/10 text-zinc-400'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <>
              {/* Media Preview or Picker Trigger */}
              {previewUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center max-h-[260px]">
                  {mediaKind === 'video' ? (
                    <video
                      src={previewUrl}
                      controls
                      playsInline
                      className="max-h-[260px] w-full object-contain"
                    />
                  ) : (
                    <img
                      src={previewUrl}
                      alt="Status preview"
                      className="max-h-[260px] w-full object-contain"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      pauseBlurShield(8000)
                      fileInputRef.current?.click()
                    }}
                    className="absolute bottom-2.5 right-2.5 px-3 py-1.5 rounded-xl bg-black/75 text-white text-xs font-bold border border-white/15 backdrop-blur-md cursor-pointer hover:bg-black"
                  >
                    Change
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    pauseBlurShield(8000)
                    fileInputRef.current?.click()
                  }}
                  className={`w-full py-10 rounded-3xl border-2 border-dashed flex flex-col items-center justify-center gap-2 cursor-pointer transition ${
                    isLight
                      ? 'border-slate-300 bg-slate-50 hover:bg-slate-100 text-slate-600'
                      : 'border-white/15 bg-white/[0.03] hover:bg-white/[0.06] text-zinc-300'
                  }`}
                >
                  <div className="flex items-center gap-2 text-amber-500">
                    <ImageIcon className="w-6 h-6" />
                    <Video className="w-6 h-6" />
                  </div>
                  <span className="text-xs font-bold">Tap to select Photo or Video</span>
                  <span className="text-[11px] opacity-65">Photos up to 10 MB • Larger videos are compressed to under 15 MB</span>
                </button>
              )}

              {showStatusTrimPanel && (
                <div
                  aria-label="Trim status video"
                  className={`rounded-2xl border p-3.5 space-y-3 ${
                    isLight ? 'bg-amber-50 border-amber-200' : 'bg-white/[0.04] border-white/10'
                  }`}
                >
                  <p className={`text-xs leading-relaxed ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
                    {trimFallback
                      ? `We couldn't make this video small enough by compressing alone. Trim a shorter part below (up to ${STATUS_VIDEO_MAX_SECONDS} seconds) — it will be compressed to under 15 MB when you post.`
                      : `This video is ${formatStatusSeconds(videoDurationSeconds)} and ${selectedFile ? formatMediaByteSize(selectedFile.size) : ''}. When you post, it will be compressed to under 15 MB — longer videos are okay as long as they stay under 15 MB. Or trim a shorter part yourself:`}
                  </p>
                  <div>
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span>Start</span>
                      <span className="tabular-nums opacity-75">{formatStatusSeconds(trimStartSeconds)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Trim start"
                      min={0}
                      max={videoDurationSeconds}
                      step={0.1}
                      value={trimStartSeconds}
                      disabled={publishing}
                      onChange={(e) => handleTrimStartChange(Number(e.target.value))}
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between text-[11px] font-bold">
                      <span>End</span>
                      <span className="tabular-nums opacity-75">{formatStatusSeconds(trimEndSeconds)}</span>
                    </div>
                    <input
                      type="range"
                      aria-label="Trim end"
                      min={0}
                      max={videoDurationSeconds}
                      step={0.1}
                      value={trimEndSeconds}
                      disabled={publishing}
                      onChange={(e) => handleTrimEndChange(Number(e.target.value))}
                      className="w-full accent-amber-500"
                    />
                  </div>
                  <p className={`text-[11px] font-semibold ${isLight ? 'text-amber-800' : 'text-amber-300/90'}`}>
                    Selected part:{' '}
                    <span className="tabular-nums">
                      {formatStatusSeconds(Math.max(0, (trimEndSeconds || 0) - (trimStartSeconds || 0)))}
                    </span>{' '}
                    of {formatStatusSeconds(videoDurationSeconds)}
                    {trimProgress !== null ? ` • Preparing your clip… ${Math.round(trimProgress * 100)}%` : ''}
                  </p>
                </div>
              )}

              <input
                type="text"
                maxLength={300}
                value={textContent}
                onChange={(e) => setTextContent(e.target.value)}
                placeholder="Add a caption (optional)…"
                className={`w-full rounded-xl border px-3.5 py-2.5 text-xs font-medium focus:outline-none focus:ring-2 ${
                  isLight
                    ? 'border-slate-200 bg-slate-50 text-slate-900 focus:ring-amber-400'
                    : 'border-white/10 bg-[#1a1c22] text-white focus:ring-amber-500/30'
                }`}
              />
            </>
          )}

          {/* Privacy Audience Selector */}
          <div className={`rounded-2xl border p-3.5 space-y-2.5 ${isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/[0.08]'}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-amber-500" />
                Who can see this status
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              {[
                { id: 'friends', label: 'All Friends' },
                { id: 'except', label: 'Hide From' },
                { id: 'only', label: 'Only With' },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVisibility(opt.id)}
                  className={`py-1.5 px-2 rounded-xl text-[11px] font-bold border transition cursor-pointer ${
                    visibility === opt.id
                      ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                      : isLight
                        ? 'border-slate-200 bg-white text-slate-600'
                        : 'border-white/10 bg-white/[0.03] text-zinc-400'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {visibility !== 'friends' && (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
                {(friends || []).length === 0 ? (
                  <p className="text-[11px] opacity-60">Add friends first to customize audience.</p>
                ) : (
                  friends.map((fr) => {
                    const id = Number(fr.friend_id ?? fr.id)
                    const selected = audienceIds.includes(id)
                    return (
                      <button
                        key={id}
                        type="button"
                        onClick={() => toggleAudienceFriend(id)}
                        className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold border cursor-pointer transition ${
                          selected
                            ? 'border-amber-500 bg-amber-500 text-black'
                            : isLight
                              ? 'border-slate-200 bg-white text-slate-700'
                              : 'border-white/10 bg-white/[0.04] text-zinc-300'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                        <span>{fr.name || `@${fr.username}`}</span>
                      </button>
                    )
                  })
                )}
              </div>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className={`px-4 sm:px-5 py-3 border-t flex items-center justify-end gap-2 shrink-0 ${isLight ? 'border-slate-200 bg-white' : 'border-white/[0.08] bg-[#121318]'}`}>
          <button
            type="button"
            onClick={onClose}
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              isLight ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
            }`}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={publishing}
            onClick={handlePublish}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black flex items-center gap-1.5 shadow-md cursor-pointer active:scale-95 transition-transform disabled:opacity-50"
          >
            {publishing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
            <span>{trimProgress !== null ? `Preparing clip… ${Math.round(trimProgress * 100)}%` : publishing ? 'Posting…' : 'Post Status'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
