import TrackPicker from '../vibe/TrackPicker'
import VibeArtwork from '../vibe/VibeArtwork'
import { useEffect, useRef, useState } from 'react'
import {
  Camera,
  Check,
  Clock,
  Image as ImageIcon,
  Palette,
  Send,
  Type,
  Users,
  Video,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { formatMediaByteSize } from '../utils/imageCompression'
import { dismissStatusUpload, getFailedStatusDraft, startStatusUpload } from '../store/statusUpload'
import StatusVideoEditor from './StatusVideoEditor'
import { dismissShield, pauseBlurShield } from '../utils/screenProtection'
import { SheetGrabHandle } from './SwipeableConversationRow'
import {
  getStatusFontClass,
  getStatusGradientClass,
  STATUS_FONTS,
  STATUS_GRADIENTS,
} from '../utils/statusThemes'

export default function StatusComposerModal({ open, ...props }) {
  return open ? <StatusDraft {...props} /> : null
}

function StatusDraft({ onClose, isLight = false, initialTrack }) {
  const musicEnabled = useChatStore(s => s.featureFlags.music_status)
  const friends = useChatStore((s) => s.friends)
  const dialogRef = useDialogA11y(true, onClose)
  const fileInputRef = useRef(null)
  const [retry] = useState(getFailedStatusDraft)
  const original = retry?.payload
  const [song, setSong] = useState(retry?.song || initialTrack)
  const [mode, setMode] = useState(retry?.file ? 'media' : song && musicEnabled ? 'music' : 'text')
  const [textContent, setTextContent] = useState(original?.text_content || '')
  const [bgGradient, setBgGradient] = useState(original?.bg_gradient || 'amber_gold')
  const [fontStyle, setFontStyle] = useState(original?.font_style || 'sans')
  const [selectedFile, setSelectedFile] = useState(retry?.file || null)
  const [previewUrl, setPreviewUrl] = useState('')
  const [visibility, setVisibility] = useState(original?.visibility || 'friends')
  const [audienceIds, setAudienceIds] = useState(original?.audience_ids || [])
  const [clip, setClip] = useState(retry?.clip || null)
  const [crop, setCrop] = useState(retry?.crop || { ratio: 0 })
  const mediaKind = selectedFile?.type.startsWith('video/') ? 'video' : 'image'

  useEffect(() => {
    if (!selectedFile) return
    const url = URL.createObjectURL(selectedFile)
    setPreviewUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [selectedFile])

  function chooseFile() {
    pauseBlurShield(8000)
    fileInputRef.current?.click()
  }

  function handleFilePicked(e) {
    dismissShield()
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    if (!file.type.startsWith('video/') && !file.type.startsWith('image/')) {
      toast.error('Please choose a photo or an MP4/WebM video.')
      return
    }
    if (file.type.startsWith('image/') && file.size > 10 * 1024 * 1024) {
      toast.error('This photo is ' + formatMediaByteSize(file.size) + '. Choose a photo up to 10 MB.')
      return
    }
    setClip(null)
    setCrop({ ratio: 0 })
    setSelectedFile(file)
    setMode('media')
  }

  const toggleAudienceFriend = (fid) => {
    const idNum = Number(fid)
    setAudienceIds((prev) =>
      prev.includes(idNum) ? prev.filter((x) => x !== idNum) : [...prev, idNum]
    )
  }

  const handlePublish = () => {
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

    if (mode === 'music' && !song) return toast.error('Select a song first.')
    const started = startStatusUpload({
      song: mode === 'music' ? song : undefined,
      file: mode === 'media' ? selectedFile : null,
      clip,
      crop,
      payload: {
        status_type: mode === 'media' ? mediaKind : 'text',
        music_track_id: mode === 'music' ? song.id : undefined,
        text_content: textContent.trim(),
        bg_gradient: bgGradient,
        font_style: fontStyle,
        visibility,
        audience_ids: visibility === 'friends' ? [] : audienceIds,
      },
    })
    if (started) onClose?.()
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
              if (!selectedFile) chooseFile()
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
          {musicEnabled && <button type="button" onClick={() => setMode('music')}
            aria-pressed={mode === 'music'} className="flex-1 rounded-xl py-2 text-xs font-bold aria-pressed:bg-amber-400 aria-pressed:text-black">
            ♫ Music
          </button>}
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*,video/mp4,video/webm,video/quicktime"
            className="hidden"
            onChange={handleFilePicked}
            onCancel={() => dismissShield()}
          />
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {retry && <div role="alert" className="text-xs rounded-xl p-3 bg-amber-500/15">Post didn’t finish. Check your updates before retrying.</div>}
          {mode === 'music' ? song ? (
            <div className="vs-preview">
              <div className="vs-label">Music status · 24h</div>
              <VibeArtwork size="card" src={song.cover_url} title={song.title} />
              <strong>{song.title}</strong><small>{song.artist_name}</small>
              <textarea rows={2} maxLength={700} value={textContent} placeholder="Add a note or emoji…"
                onChange={e => setTextContent(e.target.value)} aria-label="Music status caption" />
              <button type="button" className="vs-link" onClick={() => setSong(null)}>Change song</button>
            </div>
          ) : <TrackPicker use="status" light={isLight} choose={setSong} /> : mode === 'text' ? (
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
              {previewUrl && mediaKind === 'video' ? (
                <StatusVideoEditor key={previewUrl} file={selectedFile} src={previewUrl}
                  clip={clip} onClip={setClip} crop={crop} onCrop={setCrop} onChangeFile={chooseFile} />
              ) : previewUrl ? (
                <div className="relative rounded-2xl overflow-hidden bg-black border border-white/10 flex items-center justify-center max-h-[260px]">
                  <img src={previewUrl} alt="Status preview" className="max-h-[260px] w-full object-contain" />
                  <button type="button" onClick={chooseFile}
                    className="absolute bottom-2.5 right-2.5 px-3 py-1.5 rounded-xl bg-black/75 text-white text-xs font-bold border border-white/15 backdrop-blur-md cursor-pointer hover:bg-black">
                    Change
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={chooseFile}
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
            onClick={() => { if (retry) dismissStatusUpload(); onClose?.() }}
            className={`px-4 py-2 rounded-xl text-xs font-bold cursor-pointer ${
              isLight ? 'bg-slate-100 text-slate-700 hover:bg-slate-200' : 'bg-white/[0.06] text-zinc-300 hover:bg-white/10'
            }`}
          >
            {retry ? 'Discard' : 'Cancel'}
          </button>
          <button
            type="button"
            onClick={handlePublish}
            className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black flex items-center gap-1.5 shadow-md cursor-pointer active:scale-95 transition-transform disabled:opacity-50"
          >
            <Send className="w-3.5 h-3.5" />
            <span>{retry ? 'Retry post' : 'Post Status'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}
