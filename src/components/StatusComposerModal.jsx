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
import { compressImageForChat } from '../utils/imageCompression'
import { normalizeUploadFilename } from '../utils/uploadHelpers'
import { pauseBlurShield } from '../utils/screenProtection'
import { triggerHaptic } from '../utils/haptics'
import {
  getStatusFontClass,
  getStatusGradientClass,
  STATUS_FONTS,
  STATUS_GRADIENTS,
} from '../utils/statusThemes'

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

  useEffect(() => {
    if (!open) {
      setTextContent('')
      setSelectedFile(null)
      setMediaKind('image')
      setVisibility('friends')
      setAudienceIds([])
      setPublishing(false)
      setPreviewUrl((prev) => {
        if (prev) {
          try { URL.revokeObjectURL(prev) } catch {}
        }
        return ''
      })
    }
  }, [open])

  if (!open) return null

  const handleFilePicked = (e) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    const isVideo = file.type.startsWith('video/')
    const isImage = file.type.startsWith('image/')
    if (!isVideo && !isImage) {
      toast.error('Please pick a photo or MP4/WebM video')
      return
    }
    const maxBytes = isVideo ? 30 * 1024 * 1024 : 10 * 1024 * 1024
    if (file.size > maxBytes) {
      toast.error(isVideo ? 'Video status must be under 30MB' : 'Photo status must be under 10MB')
      return
    }
    if (previewUrl) {
      try { URL.revokeObjectURL(previewUrl) } catch {}
    }
    setSelectedFile(file)
    setMediaKind(isVideo ? 'video' : 'image')
    setPreviewUrl(URL.createObjectURL(file))
    setMode('media')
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
      toast.error('Write something for your status')
      return
    }
    if (mode === 'media' && !selectedFile) {
      toast.error('Select a photo or video first')
      return
    }
    if (visibility === 'only' && audienceIds.length === 0) {
      toast.error('Select at least one friend to share with')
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
          toast.error(upJson?.message || 'Failed to upload status media')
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
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-11 h-1 rounded-full bg-zinc-500/35" />
        </div>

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
            accept="image/*,video/mp4,video/webm"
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
                  <span className="text-[11px] opacity-65">Photos up to 10MB • Videos up to 30MB</span>
                </button>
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
            <span>{publishing ? 'Posting…' : 'Post Status'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
