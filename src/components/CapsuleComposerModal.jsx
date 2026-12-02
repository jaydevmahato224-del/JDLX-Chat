import { useEffect, useMemo, useState } from 'react'
import {
  BellRing,
  Cake,
  Calendar,
  Clock,
  Edit3,
  Heart,
  Hourglass,
  Lock,
  Loader2,
  Send,
  Sparkles,
  Trash2,
  Unlock,
  X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { useShallow } from 'zustand/react/shallow'
import { isCapacitorNative } from '../config'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { getCapabilityStatus } from '../utils/platformCapabilities'

const PRESET_OPTIONS = [
  { key: '24h', label: '24 Hours', icon: Hourglass, desc: 'Unlocks in 24h' },
  { key: 'birthday', label: 'Birthday', icon: Cake, desc: 'Set birthday date' },
  { key: 'anniversary', label: 'Anniversary', icon: Heart, desc: 'Set special date' },
  { key: 'custom', label: 'Custom', icon: Calendar, desc: 'Pick date & time' },
]

const COMMON_TIMEZONES = [
  'Asia/Kolkata',
  'UTC',
  'Asia/Dubai',
  'Asia/Singapore',
  'Europe/London',
  'America/New_York',
  'America/Los_Angeles',
]

function detectTimezone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata'
  } catch {
    return 'Asia/Kolkata'
  }
}

function formatLocalInputs(dateObj, timeZone = '') {
  if (timeZone) {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
        hourCycle: 'h23',
      }).formatToParts(dateObj)
      const pick = (t) => parts.find((p) => p.type === t)?.value
      const y = pick('year')
      const m = pick('month')
      const d = pick('day')
      const h = pick('hour') === '24' ? '00' : pick('hour')
      const min = pick('minute')
      if (y && m && d && h && min) {
        return { date: `${y}-${m}-${d}`, time: `${h}:${min}` }
      }
    } catch {
      /* fall through to local clock */
    }
  }
  const pad = (n) => String(n).padStart(2, '0')
  return {
    date: `${dateObj.getFullYear()}-${pad(dateObj.getMonth() + 1)}-${pad(dateObj.getDate())}`,
    time: `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`,
  }
}

function formatCountdown(secondsTotal) {
  const s = Math.max(0, Math.floor(secondsTotal))
  if (s <= 0) return 'Unlocking soon...'
  const d = Math.floor(s / 86400)
  const h = Math.floor((s % 86400) / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = s % 60
  if (d > 0) return `${d}d ${h}h ${m}m`
  if (h > 0) return `${h}h ${m}m ${sec}s`
  return `${m}m ${sec}s`
}

export default function CapsuleComposerModal({
  open = false,
  onClose,
  roomId,
  roomTitle = 'Chat',
  onOpenAppOnlyNotice,
  isLight = false,
}) {
  const {
    capsulesByRoom,
    capsulesLoading,
    fetchRoomCapsules,
    scheduleCapsule,
    updateCapsule,
    cancelCapsule,
  } = useChatStore(useShallow((s) => ({
    capsulesByRoom: s.capsulesByRoom,
    capsulesLoading: s.capsulesLoading,
    fetchRoomCapsules: s.fetchRoomCapsules,
    scheduleCapsule: s.scheduleCapsule,
    updateCapsule: s.updateCapsule,
    cancelCapsule: s.cancelCapsule,
  })))

  const dialogRef = useDialogA11y(open, onClose)
  const detectedTz = useMemo(() => detectTimezone(), [])
  const [tab, setTab] = useState('compose')
  const [editingCapsuleId, setEditingCapsuleId] = useState(null)
  const [preset, setPreset] = useState('24h')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [dateStr, setDateStr] = useState('')
  const [timeStr, setTimeStr] = useState('')
  const [timezone, setTimezone] = useState(detectedTz)
  const tzOptions = useMemo(
    () => Array.from(new Set([timezone, detectedTz, ...COMMON_TIMEZONES].filter(Boolean))),
    [timezone, detectedTz]
  )
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now())

  const roomBucket = capsulesByRoom?.[String(roomId)] || capsulesByRoom?.[roomId]
  const capsules = useMemo(() => roomBucket?.capsules || [], [roomBucket])
  const scheduledCount = useMemo(
    () => capsules.filter((c) => c.status === 'scheduled').length,
    [capsules]
  )

  const resetComposeForm = () => {
    const plus24h = new Date(Date.now() + 24 * 60 * 60 * 1000)
    const { date, time } = formatLocalInputs(plus24h, detectedTz)
    setEditingCapsuleId(null)
    setPreset('24h')
    setTitle('')
    setText('')
    setDateStr(date)
    setTimeStr(time)
    setTimezone(detectedTz)
  }

  useEffect(() => {
    if (!open || !roomId) return
    resetComposeForm()
    fetchRoomCapsules(roomId)
  }, [open, roomId])

  // Live 1-second countdown tick while modal is visible.
  useEffect(() => {
    if (!open) return
    const timer = setInterval(() => {
      setNowTick(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [open])

  // Refresh capsules cleanly if a live countdown reaches 0 while modal is open.
  useEffect(() => {
    if (!open || !roomId || !capsules.length) return
    const hasJustHitDue = capsules.some((c) => {
      if (c.status !== 'scheduled' || !c.unlock_at_utc) return false
      const targetMs = new Date(c.unlock_at_utc).getTime()
      return Number.isFinite(targetMs) && targetMs <= nowTick
    })
    if (hasJustHitDue && !capsulesLoading) {
      fetchRoomCapsules(roomId)
    }
  }, [nowTick, open, roomId, capsules, capsulesLoading, fetchRoomCapsules])

  if (!open) return null

  const applyPreset = (key) => {
    setPreset(key)
    if (key === '24h') {
      const plus24h = new Date(Date.now() + 24 * 60 * 60 * 1000)
      const { date, time } = formatLocalInputs(plus24h, timezone)
      setDateStr(date)
      setTimeStr(time)
    } else if (key === 'birthday' || key === 'anniversary') {
      // Event date stays user-entered; only prefill default label if blank.
      if (!title.trim()) {
        setTitle(key === 'birthday' ? 'Happy Birthday Capsule' : 'Happy Anniversary Capsule')
      }
      if (!dateStr) {
        const tomorrow = new Date(Date.now() + 24 * 60 * 60 * 1000)
        const { date } = formatLocalInputs(tomorrow, timezone)
        setDateStr(date)
      }
      if (!timeStr) setTimeStr('09:00')
    }
  }

  const handleStartEdit = (capsule) => {
    const targetTz = capsule.timezone || detectedTz
    setEditingCapsuleId(capsule.id)
    setPreset(capsule.preset_type || 'custom')
    setTitle(capsule.title || '')
    setText(capsule.decrypted_text || '')
    setTimezone(targetTz)
    if (capsule.unlock_at_utc) {
      const dt = new Date(capsule.unlock_at_utc)
      if (!Number.isNaN(dt.getTime())) {
        const { date, time } = formatLocalInputs(dt, targetTz)
        setDateStr(date)
        setTimeStr(time)
      }
    }
    setTab('compose')
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!roomId || submitting) return
    const cleanText = text.trim()
    if (!cleanText) {
      toast.error('Please write a message for your Secret Capsule.')
      return
    }
    if (!dateStr || !timeStr) {
      toast.error('Please select the unlock date and time.')
      return
    }
    const localDatetime = `${dateStr}T${timeStr}:00`
    const payload = {
      title: title.trim(),
      preset_type: preset,
      text: cleanText,
      local_datetime: localDatetime,
      timezone,
    }

    setSubmitting(true)
    const res = editingCapsuleId
      ? await updateCapsule(editingCapsuleId, roomId, payload)
      : await scheduleCapsule(roomId, payload)
    setSubmitting(false)

    if (res?.success) {
      toast.success(editingCapsuleId ? 'Secret Capsule updated' : 'Secret Capsule sealed & scheduled!')
      resetComposeForm()
      setTab('list')
    } else {
      toast.error(res?.error || 'Could not save Secret Capsule')
    }
  }

  const handleCancelCapsule = async (capsuleId) => {
    setBusyId(capsuleId)
    const ok = await cancelCapsule(capsuleId, roomId)
    setBusyId(null)
    if (ok) {
      toast.success('Capsule cancelled and wiped')
      if (editingCapsuleId === capsuleId) resetComposeForm()
    } else {
      toast.error('Could not cancel capsule')
    }
  }

  const handleAlarmPreferenceClick = () => {
    const capStatus = getCapabilityStatus('capsule_unlock_alarm')
    if (!isCapacitorNative() && !capStatus.supported) {
      onOpenAppOnlyNotice?.(
        'Background Capsule Unlock Alerts',
        'Get guaranteed lock-screen wake alerts the moment a Secret Capsule unlocks in the JDLX Chat Android app.'
      )
      return
    }
    if (!isCapacitorNative()) {
      onOpenAppOnlyNotice?.(
        'Android Lock-Screen Capsule Alerts',
        'Web browsers may delay background alarms when closed. Use the Android app for reliable lock-screen unlock notifications.'
      )
      return
    }
    toast.success('Android unlock notifications are active for Secret Capsules!')
  }

  return (
    <div className="fixed inset-0 z-[150] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-md">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="Secret Message Capsule"
        tabIndex={-1}
        className={`w-full max-w-lg rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden flex flex-col max-h-[90dvh] sm:max-h-[88dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#121216] border-white/10 text-white'
        }`}
      >
        <div className="sm:hidden flex justify-center pt-2.5 pb-0.5 shrink-0">
          <div className="w-11 h-1 rounded-full bg-zinc-500/35" />
        </div>
        {/* Header */}
        <div className={`px-4 sm:px-5 py-3.5 sm:py-4 border-b flex items-center justify-between gap-3 shrink-0 ${
          isLight ? 'border-slate-100 bg-slate-50/70' : 'border-white/10 bg-[#18181f]'
        }`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#facc15] to-amber-500 text-black flex items-center justify-center shrink-0 shadow-sm">
              <Hourglass className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-black tracking-tight truncate">Secret Message Capsule</h2>
              <p className={`text-[11px] truncate ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                With {roomTitle} • Text E2EE Scheduled Unlock
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className={`p-2 rounded-xl cursor-pointer transition-colors ${
              isLight ? 'hover:bg-slate-200 text-slate-500' : 'hover:bg-white/10 text-zinc-400'
            }`}
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className={`px-5 pt-3 pb-2 flex items-center gap-2 border-b ${
          isLight ? 'border-slate-100' : 'border-white/5'
        }`}>
          <button
            type="button"
            onClick={() => setTab('compose')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-colors cursor-pointer ${
              tab === 'compose'
                ? 'bg-[#facc15] text-black'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-[#1e1e26] text-zinc-300 hover:bg-[#272732]'
            }`}
          >
            {editingCapsuleId ? 'Edit Capsule' : 'Seal New Capsule'}
          </button>
          <button
            type="button"
            onClick={() => setTab('list')}
            className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-colors cursor-pointer flex items-center gap-1.5 ${
              tab === 'list'
                ? 'bg-[#facc15] text-black'
                : isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-[#1e1e26] text-zinc-300 hover:bg-[#272732]'
            }`}
          >
            <span>Vault ({capsules.length})</span>
            {scheduledCount > 0 && (
              <span className={`px-1.5 py-0.5 rounded-md text-[10px] font-black ${
                tab === 'list' ? 'bg-black/15 text-black' : 'bg-amber-500/20 text-amber-400'
              }`}>
                {scheduledCount} locked
              </span>
            )}
          </button>
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">
          {tab === 'compose' ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Presets */}
              <div>
                <label className={`block text-[10px] font-black uppercase tracking-widest mb-2 ${
                  isLight ? 'text-slate-500' : 'text-zinc-400'
                }`}>
                  Occasion Preset
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PRESET_OPTIONS.map((opt) => {
                    const Icon = opt.icon
                    const active = preset === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => applyPreset(opt.key)}
                        className={`p-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                          active
                            ? isLight
                              ? 'bg-amber-50 border-amber-400 text-amber-950'
                              : 'bg-[#facc15]/15 border-[#facc15]/60 text-[#facc15]'
                            : isLight
                              ? 'bg-slate-50 border-slate-200 text-slate-700 hover:border-slate-300'
                              : 'bg-[#1a1a22] border-white/10 text-zinc-300 hover:border-white/20'
                        }`}
                      >
                        <Icon className="w-4 h-4 mb-1" />
                        <p className="text-[11px] font-black leading-tight">{opt.label}</p>
                        <p className={`text-[9px] mt-0.5 ${active ? 'opacity-80' : 'opacity-60'}`}>{opt.desc}</p>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Optional Title */}
              <div>
                <label className={`block text-[10px] font-black uppercase tracking-widest mb-1.5 ${
                  isLight ? 'text-slate-500' : 'text-zinc-400'
                }`}>
                  Capsule Label (Optional — shown on countdown)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Open on your birthday!"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs outline-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                  }`}
                />
              </div>

              {/* Date, Time & Timezone */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className={`block text-[10px] font-black uppercase tracking-widest mb-1 ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    Unlock Date
                  </label>
                  <input
                    type="date"
                    required
                    value={dateStr}
                    onChange={(e) => setDateStr(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-[#1a1a22] border-white/10 text-white'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-[10px] font-black uppercase tracking-widest mb-1 ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    Unlock Time
                  </label>
                  <input
                    type="time"
                    required
                    value={timeStr}
                    onChange={(e) => setTimeStr(e.target.value)}
                    className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-[#1a1a22] border-white/10 text-white'
                    }`}
                  />
                </div>
                <div>
                  <label className={`block text-[10px] font-black uppercase tracking-widest mb-1 ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    Timezone
                  </label>
                  <select
                    value={timezone}
                    onChange={(e) => setTimezone(e.target.value)}
                    className={`w-full px-2.5 py-2 rounded-xl border text-xs outline-none ${
                      isLight
                        ? 'bg-slate-50 border-slate-200 text-slate-900'
                        : 'bg-[#1a1a22] border-white/10 text-white'
                    }`}
                  >
                    {tzOptions.map((tz) => (
                      <option key={tz} value={tz}>{tz}</option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Message */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className={`text-[10px] font-black uppercase tracking-widest ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    Secret Message (Text E2EE)
                  </label>
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                    isLight ? 'text-emerald-700' : 'text-emerald-400'
                  }`}>
                    <Lock className="w-3 h-3" /> Encrypted until unlock
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Write something special for the future..."
                  className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs leading-relaxed outline-none resize-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                  }`}
                />
                <p className={`text-[10px] text-right mt-1 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                  {text.length} / 4000
                </p>
              </div>

              {/* Background Unlock Alert bar */}
              <div className={`rounded-2xl border p-3 flex items-center justify-between gap-3 ${
                isLight ? 'bg-slate-50 border-slate-200' : 'bg-[#181820] border-white/10'
              }`}>
                <div className="flex items-center gap-2.5 min-w-0">
                  <BellRing className={`w-4 h-4 shrink-0 ${isCapacitorNative() ? 'text-emerald-500' : 'text-[#facc15]'}`} />
                  <p className={`text-[11px] leading-snug ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                    {isCapacitorNative()
                      ? 'Android unlock alert wakes recipient silently at unlock time.'
                      : 'Want guaranteed lock-screen alerts when capsules unlock?'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleAlarmPreferenceClick}
                  className={`px-2.5 py-1.5 rounded-xl text-[10px] font-black shrink-0 cursor-pointer ${
                    isCapacitorNative()
                      ? 'bg-emerald-500/15 text-emerald-500'
                      : 'bg-[#facc15]/15 text-[#facc15] hover:bg-[#facc15]/25'
                  }`}
                >
                  {isCapacitorNative() ? 'APK Active' : 'Use App'}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {editingCapsuleId && (
                  <button
                    type="button"
                    onClick={resetComposeForm}
                    className={`px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                      isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting || !text.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black shadow-sm disabled:opacity-50 cursor-pointer"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{editingCapsuleId ? 'Update Capsule' : 'Seal Secret Capsule'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {capsulesLoading && capsules.length === 0 ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 opacity-70">
                  <Loader2 className="w-6 h-6 animate-spin text-[#facc15]" />
                  <p className="text-xs font-bold">Loading capsules...</p>
                </div>
              ) : capsules.length === 0 ? (
                <div className="py-10 text-center space-y-2">
                  <Hourglass className="w-8 h-8 mx-auto text-[#facc15] opacity-80" />
                  <p className="text-xs font-black">No Secret Capsules in this chat yet</p>
                  <p className={`text-[11px] max-w-xs mx-auto ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Write a future note for a birthday, anniversary, or 24-hour surprise. It unlocks only when the timer ends.
                  </p>
                </div>
              ) : (
                capsules.map((cap) => {
                  const targetMs = cap.unlock_at_utc ? new Date(cap.unlock_at_utc).getTime() : 0
                  const liveRemaining = targetMs > 0 ? Math.max(0, Math.floor((targetMs - nowTick) / 1000)) : cap.seconds_remaining
                  const statusColor =
                    cap.status === 'scheduled'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : cap.status === 'unlocked'
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        : 'bg-zinc-500/15 text-zinc-400 border-white/10'

                  return (
                    <div
                      key={cap.id}
                      className={`rounded-2xl border p-3.5 space-y-2 ${
                        cap.status === 'unlocked'
                          ? isLight
                            ? 'bg-emerald-50/70 border-emerald-200'
                            : 'bg-emerald-500/10 border-emerald-500/25'
                          : isLight
                            ? 'bg-slate-50 border-slate-200'
                            : 'bg-[#181820] border-white/10'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            {cap.status === 'unlocked' ? (
                              <Sparkles className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            ) : cap.status === 'scheduled' ? (
                              <Lock className="w-3.5 h-3.5 text-[#facc15] shrink-0" />
                            ) : (
                              <Unlock className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
                            )}
                            <span className="text-xs font-black truncate">
                              {cap.title || `${(cap.preset_type || 'custom').toUpperCase()} Capsule`}
                            </span>
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase border ${statusColor}`}>
                              {cap.status}
                            </span>
                          </div>
                          <p className={`text-[10px] mt-0.5 flex items-center gap-1 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>
                              {cap.is_mine ? 'From You' : `From ${cap.sender_name || `@${cap.sender_username}`}`}
                              {' • '}
                              {cap.unlock_at_utc ? new Date(cap.unlock_at_utc).toLocaleString() : ''}
                            </span>
                          </p>
                        </div>

                        {cap.status === 'scheduled' && (
                          <span className="px-2.5 py-1 rounded-xl bg-[#facc15]/15 text-[#facc15] text-[10px] font-mono font-black shrink-0">
                            {formatCountdown(liveRemaining)}
                          </span>
                        )}
                      </div>

                      {cap.status === 'scheduled' && !cap.is_mine && (
                        <p className={`text-[11px] italic flex items-center gap-1.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                          <span>Sealed until unlock time. Contents stay hidden even from notifications.</span>
                        </p>
                      )}

                      {(cap.status === 'unlocked' || (cap.status === 'scheduled' && cap.is_mine)) && cap.decrypted_text && (
                        <div className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          isLight ? 'bg-white border border-slate-200 text-slate-800' : 'bg-black/30 border border-white/5 text-zinc-200'
                        }`}>
                          {cap.decrypted_text}
                        </div>
                      )}

                      {cap.status === 'expired' && (
                        <p className="text-[11px] text-rose-400">
                          Expired before delivery because friendship/room membership or account status changed.
                        </p>
                      )}

                      {cap.status === 'scheduled' && cap.is_mine && (
                        <div className="flex items-center justify-end gap-2 pt-1">
                          {cap.can_edit && (
                            <button
                              type="button"
                              onClick={() => handleStartEdit(cap)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                                isLight ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
                              }`}
                            >
                              <Edit3 className="w-3 h-3" /> Edit
                            </button>
                          )}
                          {cap.can_cancel && (
                            <button
                              type="button"
                              disabled={busyId === cap.id}
                              onClick={() => handleCancelCapsule(cap.id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                            >
                              {busyId === cap.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                              Cancel Capsule
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
