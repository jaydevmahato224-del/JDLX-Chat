import { openMusic } from '../vibe/socialStore'
import { useEffect, useRef, useState } from 'react'
import { Check, Eye, HeartHandshake, Loader2, Sparkles, Trash2, Users, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import { SheetGrabHandle } from './SwipeableConversationRow'
import { MoodEmoji } from './MoodArt'
import { captureMoodFlight } from '../utils/moodFlight'

const EXPIRY_OPTIONS = [
  { value: 1, label: '1 hr' },
  { value: 4, label: '4 hrs' },
  { value: 8, label: '8 hrs' },
  { value: 24, label: '24 hrs' },
  { value: 72, label: '3 days' },
  { value: 0, label: 'Manual' },
]

/**
 * Mood Connect modal: manually share mood/preference + view friends' moods.
 * Zero automated mood inference or emotional profiling.
 */
export default function MoodConnectModal({
  open = false,
  initialTab = 'mine',
  onClose,
  onFlight,
  isLight = false,
}) {
  const {
    myMood,
    moodCatalog,
    moodQuickReplies,
    friendMoods,
    moodResponses,
    friends,
    fetchMoodState,
    saveMyMood,
    clearMyMood,
    sendMoodQuickReply,
  } = useChatStore(useShallow((s) => ({
    myMood: s.myMood,
    moodCatalog: s.moodCatalog,
    moodQuickReplies: s.moodQuickReplies,
    friendMoods: s.friendMoods,
    moodResponses: s.moodResponses,
    friends: s.friends,
    fetchMoodState: s.fetchMoodState,
    saveMyMood: s.saveMyMood,
    clearMyMood: s.clearMyMood,
    sendMoodQuickReply: s.sendMoodQuickReply,
  })))

  const dialogRef = useDialogA11y(open, onClose)
  const selectionRef = useRef(null)
  const editedSelection = useRef(false)
  const [tab, setTab] = useState(initialTab)
  const [selectedMood, setSelectedMood] = useState('happy')
  const [note, setNote] = useState('')
  const [visibility, setVisibility] = useState('friends')
  const [audienceIds, setAudienceIds] = useState([])
  const [expiryHours, setExpiryHours] = useState(24)
  const [saving, setSaving] = useState(false)
  const [replyBusyKey, setReplyBusyKey] = useState('')

  useEffect(() => {
    if (!open) return
    editedSelection.current = false
    setTab(initialTab)
    fetchMoodState()
  }, [open, initialTab, fetchMoodState])

  useEffect(() => {
    if (!open) return
    // A delayed fetch must not reset fields the user already started editing.
    if (editedSelection.current) return
    if (!myMood) {
      setSelectedMood('happy')
      setNote('')
      setVisibility('friends')
      setAudienceIds([])
      setExpiryHours(24)
      return
    }
    setSelectedMood(myMood.mood_key || 'happy')
    setNote(myMood.note || '')
    setVisibility(myMood.visibility || 'friends')
    setAudienceIds(Array.isArray(myMood.audience_ids) ? myMood.audience_ids : [])
  }, [open, myMood])

  if (!open) return null

  const toggleAudienceFriend = (fid) => {
    editedSelection.current = true
    setAudienceIds((prev) => (
      prev.some((id) => sameId(id, fid))
        ? prev.filter((id) => !sameId(id, fid))
        : [...prev, fid]
    ))
  }

  const handleSave = async () => {
    if (visibility === 'selected' && audienceIds.length === 0) {
      toast.error('Select at least one friend or switch visibility to All Friends')
      return
    }
    setSaving(true)
    const res = await saveMyMood({
      mood_key: selectedMood,
      note: note.trim(),
      visibility,
      audience_ids: audienceIds,
      expiry_hours: expiryHours === 0 ? null : expiryHours,
    })
    setSaving(false)
    if (res.success) {
      const item = moodCatalog.find(entry => entry.key === selectedMood)
      const flight = captureMoodFlight(selectionRef.current, item)
      if (flight && res.mood?.mood_key === selectedMood) onFlight?.(flight)
      toast.success('Mood updated')
      if (useChatStore.getState().featureFlags.music_mood) openMusic('mood', { mood: res.mood })
      onClose?.()
    } else {
      toast.error(res.error || 'Could not update mood')
    }
  }

  const handleClear = async () => {
    setSaving(true)
    const ok = await clearMyMood()
    setSaving(false)
    if (ok) {
      toast.success('Mood cleared')
      setNote('')
      onClose?.()
    } else {
      toast.error('Could not clear mood')
    }
  }

  const handleQuickReply = async (targetUserId, responseKey) => {
    const busyId = `${targetUserId}:${responseKey}`
    setReplyBusyKey(busyId)
    const res = await sendMoodQuickReply(targetUserId, responseKey)
    setReplyBusyKey('')
    if (res.success) toast.success('Supportive reply sent')
    else toast.error(res.error || 'Could not send quick reply')
  }

  return (
    <div
      className="fixed inset-0 z-[10030] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/65 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="mood-connect-title"
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`relative w-full max-w-lg max-h-[90dvh] sm:max-h-[88dvh] flex flex-col rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight
            ? 'bg-white border-slate-200 text-slate-900'
            : 'bg-[#111216] border-white/10 text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />
        {/* Header */}
        <div className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
          isLight ? 'border-slate-200' : 'border-white/[0.08]'
        }`}>
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-amber-500/15 border border-amber-500/30 text-amber-500 flex items-center justify-center shrink-0">
              <HeartHandshake className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <h3 id="mood-connect-title" className="text-sm font-black tracking-tight">
                Mood Connect
              </h3>
              <p className={`text-[10.5px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                Manual mood &amp; preference sharing — never inferred automatically
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Mood Connect"
            className="ui-icon-btn h-8 w-8 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Tabs */}
        <div className={`px-5 pt-3 flex gap-2 border-b pb-3 ${
          isLight ? 'border-slate-200' : 'border-white/[0.08]'
        }`}>
          <button
            type="button"
            onClick={() => setTab('mine')}
            className={`flex-1 py-2 rounded-xl text-xs font-black transition cursor-pointer ${
              tab === 'mine'
                ? 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-xs'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-white/[0.05] text-zinc-400 hover:text-white'
            }`}
          >
            My Mood
          </button>
          <button
            type="button"
            onClick={() => setTab('friends')}
            className={`flex-1 py-2 rounded-xl text-xs font-black transition cursor-pointer flex items-center justify-center gap-1.5 ${
              tab === 'friends'
                ? 'bg-gradient-to-r from-[#facc15] to-[#eab308] text-black shadow-xs'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-white/[0.05] text-zinc-400 hover:text-white'
            }`}
          >
            <span>Friends&apos; Moods</span>
            {friendMoods.length > 0 && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] ${
                tab === 'friends' ? 'bg-black/20 text-black' : 'bg-amber-500 text-black'
              }`}>
                {friendMoods.length}
              </span>
            )}
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-5 space-y-4">
          {tab === 'mine' ? (
            <>
              <div className="grid grid-cols-2 gap-2">
                {moodCatalog.map((item) => {
                  const active = selectedMood === item.key
                  return (
                    <button
                      key={item.key}
                      type="button"
                      aria-pressed={active}
                      disabled={saving}
                      onClick={() => {
                        editedSelection.current = true
                        setSelectedMood(item.key)
                      }}
                      className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-2.5 ${
                        active
                          ? isLight
                            ? 'border-amber-500 bg-amber-50 text-slate-900 shadow-xs'
                            : 'border-[#facc15] bg-yellow-500/10 text-white'
                          : isLight
                            ? 'border-slate-200 bg-slate-50 hover:border-slate-300'
                            : 'border-white/[0.08] bg-white/[0.03] hover:border-white/20'
                      }`}
                    >
                      <span ref={active ? selectionRef : null} className="inline-flex text-xl leading-none shrink-0">
                        <MoodEmoji mood={item} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-xs font-black truncate">{item.label}</div>
                        <div className={`text-[10px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          {item.hint}
                        </div>
                      </div>
                    </button>
                  )
                })}
              </div>

              <div className="space-y-1.5">
                <label className="text-[11px] font-black uppercase tracking-wider opacity-75">
                  Optional short note ({note.length}/120)
                </label>
                <input
                  type="text"
                  maxLength={120}
                  value={note}
                  onChange={(e) => { editedSelection.current = true; setNote(e.target.value) }}
                  placeholder="e.g., Studying till 9 PM, free after that"
                  className={`w-full rounded-xl border px-3 py-2 text-xs focus:outline-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#181a20] border-white/10 text-white focus:border-[#facc15]'
                  }`}
                />
              </div>

              {/* Visibility */}
              <div className="space-y-2">
                <div className="text-[11px] font-black uppercase tracking-wider opacity-75 flex items-center gap-1.5">
                  <Eye className="w-3.5 h-3.5 text-amber-500" />
                  <span>Who can see your mood</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { key: 'friends', label: 'All Friends' },
                    { key: 'selected', label: 'Selected' },
                    { key: 'hidden', label: 'Only Me' },
                  ].map((opt) => (
                    <button
                      key={opt.key}
                      type="button"
                      onClick={() => { editedSelection.current = true; setVisibility(opt.key) }}
                      className={`py-2 px-2.5 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                        visibility === opt.key
                          ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                          : isLight
                            ? 'border-slate-200 bg-slate-50 text-slate-600'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {visibility === 'selected' && (
                  <div className={`rounded-2xl border p-2.5 max-h-36 overflow-y-auto space-y-1 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/10'
                  }`}>
                    {friends.length === 0 ? (
                      <p className="text-[11px] opacity-60 p-1">No accepted friends yet.</p>
                    ) : friends.map((fr) => {
                      const picked = audienceIds.some((id) => sameId(id, fr.friend_id))
                      return (
                        <button
                          key={fr.friend_id}
                          type="button"
                          onClick={() => toggleAudienceFriend(fr.friend_id)}
                          className={`w-full px-2.5 py-1.5 rounded-xl text-xs flex items-center justify-between cursor-pointer ${
                            picked ? 'bg-amber-500/15 text-amber-400 font-bold' : 'hover:bg-white/5'
                          }`}
                        >
                          <span className="truncate">{fr.name || `@${fr.username}`}</span>
                          {picked && <Check className="w-3.5 h-3.5 shrink-0" />}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Expiry */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-black uppercase tracking-wider opacity-75">
                  Auto-clear after
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {EXPIRY_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => { editedSelection.current = true; setExpiryHours(opt.value) }}
                      className={`px-3 py-1.5 rounded-xl border text-[11px] font-bold transition cursor-pointer ${
                        expiryHours === opt.value
                          ? 'border-amber-500 bg-amber-500/15 text-amber-500'
                          : isLight
                            ? 'border-slate-200 bg-slate-50 text-slate-600'
                            : 'border-white/10 bg-white/[0.03] text-zinc-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Recent responses to my mood */}
              {moodResponses.length > 0 && (
                <div className={`rounded-2xl border p-3 space-y-2 ${
                  isLight ? 'bg-amber-50/60 border-amber-200' : 'bg-amber-500/5 border-amber-500/20'
                }`}>
                  <div className="text-[11px] font-black text-amber-500 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Recent Supportive Replies</span>
                  </div>
                  {moodResponses.slice(0, 4).map((resp) => (
                    <div key={resp.id} className="text-[11px] flex items-center justify-between gap-2">
                      <span className="truncate">
                        <strong>{resp.sender_name || `@${resp.sender_username}`}</strong>: {resp.response_emoji} {resp.response_label}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="flex items-center gap-2 pt-1">
                {myMood && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleClear}
                    className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer ${
                      isLight
                        ? 'border-rose-200 text-rose-700 hover:bg-rose-50'
                        : 'border-rose-500/30 text-rose-400 hover:bg-rose-500/10'
                    }`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Clear</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving}
                  onClick={handleSave}
                  className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black flex items-center justify-center gap-1.5 shadow-md cursor-pointer active:scale-95 transition-transform"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                  <span>{myMood ? 'Update Mood' : 'Share Mood'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {friendMoods.length === 0 ? (
                <div className="py-10 text-center space-y-2 opacity-70">
                  <Users className="w-8 h-8 mx-auto text-amber-500" />
                  <p className="text-xs font-bold">No friends are sharing a mood right now</p>
                  <p className="text-[11px]">Moods appear here only when a friend shares theirs manually.</p>
                </div>
              ) : friendMoods.map((fm) => (
                <div
                  key={fm.user_id}
                  className={`rounded-2xl border p-3.5 space-y-2.5 ${
                    isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181a20] border-white/[0.08]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-black truncate">
                        {fm.name || `@${fm.username}`}
                      </div>
                      {fm.note && (
                        <p className={`text-[11px] mt-0.5 ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                          &ldquo;{fm.note}&rdquo;
                        </p>
                      )}
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-[11px] font-black shrink-0">
                      <MoodEmoji mood={fm} /> {fm.label}
                    </span>
                  </div>

                  {/* Optional quick response buttons */}
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {moodQuickReplies.slice(0, 4).map((qr) => {
                      const busy = replyBusyKey === `${fm.user_id}:${qr.key}`
                      return (
                        <button
                          key={qr.key}
                          type="button"
                          disabled={Boolean(replyBusyKey)}
                          onClick={() => handleQuickReply(fm.user_id, qr.key)}
                          className={`px-2.5 py-1 rounded-xl border text-[10.5px] font-bold transition cursor-pointer ${
                            isLight
                              ? 'bg-white border-slate-200 hover:border-amber-400 text-slate-700'
                              : 'bg-white/[0.04] border-white/10 hover:border-amber-400/50 text-zinc-300'
                          }`}
                        >
                          {busy ? 'Sending…' : `${qr.emoji} ${qr.label}`}
                        </button>
                      )
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
