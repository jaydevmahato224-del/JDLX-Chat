import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowRight,
  BellRing,
  Cake,
  Calendar,
  Check,
  Clock,
  Copy,
  Edit3,
  Globe,
  Heart,
  Hourglass,
  Lock,
  Loader2,
  Plus,
  RefreshCw,
  Send,
  ShieldAlert,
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
import { copyTextToClipboard } from '../utils/clipboard'
import { getCapabilityStatus } from '../utils/platformCapabilities'
import { SheetGrabHandle } from './SwipeableConversationRow'

const PRESET_OPTIONS = [
  { key: 'custom', label: 'Surprise Note', icon: Sparkles, desc: 'Any message & time' },
  { key: '24h', label: '24 Hours', icon: Hourglass, desc: 'Unlocks tomorrow' },
  { key: 'birthday', label: 'Birthday', icon: Cake, desc: 'Birthday greeting' },
  { key: 'anniversary', label: 'Anniversary', icon: Heart, desc: 'Special milestone' },
]

const QUICK_TIMINGS = [
  { key: '15m', label: 'In 15 min', preset: 'custom' },
  { key: '1h', label: 'In 1 hr', preset: 'custom' },
  { key: '6h', label: 'In 6 hrs', preset: 'custom' },
  { key: 'tonight', label: 'Tonight 9 PM', preset: 'custom' },
  { key: 'tomorrow', label: 'Tomorrow 9 AM', preset: 'custom' },
  { key: '24h', label: 'In 24 Hours', preset: '24h' },
  { key: '7d', label: 'Next Week', preset: 'custom' },
]

const MESSAGE_TEMPLATES = [
  'Open this when you need a smile!',
  'Happy Birthday! Wishing you the best year ahead.',
  'Read this tomorrow morning with your coffee.',
  'Remembering our best moment together.',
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

const MAX_CAPSULE_LEAD_MS = 730 * 24 * 60 * 60 * 1000

const TIMEZONE_ALIASES = {
  'asia/calcutta': 'Asia/Kolkata',
  calcutta: 'Asia/Kolkata',
  'asia/katmandu': 'Asia/Kathmandu',
  'asia/rangoon': 'Asia/Yangon',
  'asia/saigon': 'Asia/Ho_Chi_Minh',
  'europe/kiev': 'Europe/Kyiv',
  'us/eastern': 'America/New_York',
  'us/central': 'America/Chicago',
  'us/mountain': 'America/Denver',
  'us/pacific': 'America/Los_Angeles',
  gmt: 'UTC',
  'etc/utc': 'UTC',
  'etc/gmt': 'UTC',
}

function normalizeTimezone(tz) {
  const clean = String(tz || '').trim() || 'Asia/Kolkata'
  return TIMEZONE_ALIASES[clean.toLowerCase()] || clean
}

function detectTimezone() {
  try {
    return normalizeTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata')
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

/** Convert (YYYY-MM-DD, HH:mm) in a target IANA timezone into UTC epoch ms accurately. */
function zonedDateTimeToUtcMs(dateStr, timeStr, timeZone) {
  if (!dateStr || !timeStr) return NaN
  const [y, m, d] = dateStr.split('-').map(Number)
  const [hh, mm] = timeStr.split(':').map(Number)
  if (![y, m, d, hh, mm].every(Number.isFinite)) return NaN
  const desiredUtc = Date.UTC(y, m - 1, d, hh, mm, 0)
  if (!timeZone) return new Date(y, m - 1, d, hh, mm, 0).getTime()
  try {
    const readZoneAsUtcMs = (ms) => {
      const p = formatLocalInputs(new Date(ms), timeZone)
      const [zy, zm, zd] = p.date.split('-').map(Number)
      const [zh, zmin] = p.time.split(':').map(Number)
      return Date.UTC(zy, zm - 1, zd, zh, zmin, 0)
    }
    let guess = desiredUtc - (readZoneAsUtcMs(desiredUtc) - desiredUtc)
    guess = guess - (readZoneAsUtcMs(guess) - desiredUtc)
    return guess
  } catch {
    return new Date(y, m - 1, d, hh, mm, 0).getTime()
  }
}

function computeQuickTargetDate(timingKey, timeZone) {
  const now = new Date()
  if (timingKey === '15m') return new Date(now.getTime() + 15 * 60 * 1000)
  if (timingKey === '1h') return new Date(now.getTime() + 60 * 60 * 1000)
  if (timingKey === '6h') return new Date(now.getTime() + 6 * 60 * 60 * 1000)
  if (timingKey === '24h') return new Date(now.getTime() + 24 * 60 * 60 * 1000)
  if (timingKey === '7d') return new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000)
  if (timingKey === 'tonight') {
    const today = formatLocalInputs(now, timeZone)
    const candidateMs = zonedDateTimeToUtcMs(today.date, '21:00', timeZone)
    if (Number.isFinite(candidateMs) && candidateMs - now.getTime() > 5 * 60 * 1000) {
      return new Date(candidateMs)
    }
    const tomorrow = formatLocalInputs(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone)
    const nextMs = zonedDateTimeToUtcMs(tomorrow.date, '21:00', timeZone)
    return new Date(Number.isFinite(nextMs) ? nextMs : now.getTime() + 12 * 60 * 60 * 1000)
  }
  // tomorrow morning 9:00 AM
  const tomorrow = formatLocalInputs(new Date(now.getTime() + 24 * 60 * 60 * 1000), timeZone)
  const tmrMs = zonedDateTimeToUtcMs(tomorrow.date, '09:00', timeZone)
  return new Date(Number.isFinite(tmrMs) ? tmrMs : now.getTime() + 24 * 60 * 60 * 1000)
}

function formatCountdown(secondsTotal) {
  const s = Math.max(0, Math.floor(secondsTotal))
  if (s <= 0) return 'Unlocking…'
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
  initialTab = 'compose',
  onClose,
  roomId,
  roomTitle = 'Chat',
  e2eeSendBlock = null,
  isRefreshingKeys = false,
  onRefreshKeys,
  onUnlockPin,
  onJumpToMessage,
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
  const [vaultFilter, setVaultFilter] = useState('all')
  const [editingCapsuleId, setEditingCapsuleId] = useState(null)
  const [preset, setPreset] = useState('24h')
  const [activeQuickKey, setActiveQuickKey] = useState('24h')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [dateStr, setDateStr] = useState('')
  const [timeStr, setTimeStr] = useState('')
  const [timezone, setTimezone] = useState(detectedTz)
  const [showTzPicker, setShowTzPicker] = useState(false)
  const tzOptions = useMemo(
    () => Array.from(new Set([timezone, detectedTz, ...COMMON_TIMEZONES].filter(Boolean))),
    [timezone, detectedTz]
  )
  const [submitting, setSubmitting] = useState(false)
  const [busyId, setBusyId] = useState(null)
  const [confirmCancelId, setConfirmCancelId] = useState(null)
  const [copiedId, setCopiedId] = useState(null)
  const [nowTick, setNowTick] = useState(() => Date.now())
  const lastAutoRefreshRef = useRef(0)

  const roomBucket = capsulesByRoom?.[String(roomId)] || capsulesByRoom?.[roomId]
  const capsules = useMemo(() => roomBucket?.capsules || [], [roomBucket])
  const scheduledCount = useMemo(
    () => capsules.filter((c) => c.status === 'scheduled').length,
    [capsules]
  )
  const unlockedCount = useMemo(
    () => capsules.filter((c) => c.status === 'unlocked').length,
    [capsules]
  )
  const filteredCapsules = useMemo(() => {
    if (vaultFilter === 'scheduled') return capsules.filter((c) => c.status === 'scheduled')
    if (vaultFilter === 'unlocked') return capsules.filter((c) => c.status === 'unlocked')
    return capsules
  }, [capsules, vaultFilter])

  const resetComposeForm = (defaultTiming = '24h') => {
    const targetDt = computeQuickTargetDate(defaultTiming, detectedTz)
    const { date, time } = formatLocalInputs(targetDt, detectedTz)
    setEditingCapsuleId(null)
    setPreset(defaultTiming === '24h' ? '24h' : 'custom')
    setActiveQuickKey(defaultTiming)
    setTitle('')
    setText('')
    setDateStr(date)
    setTimeStr(time)
    setTimezone(detectedTz)
    setShowTzPicker(false)
  }

  useEffect(() => {
    if (!open || !roomId) return
    resetComposeForm('24h')
    setTab(initialTab === 'list' ? 'list' : 'compose')
    setVaultFilter('all')
    setConfirmCancelId(null)
    fetchRoomCapsules(roomId)
  }, [open, roomId, initialTab])

  // Live 1-second countdown tick while modal is visible.
  useEffect(() => {
    if (!open) return
    setNowTick(Date.now())
    const timer = setInterval(() => {
      setNowTick(Date.now())
    }, 1000)
    return () => clearInterval(timer)
  }, [open])

  // Refresh capsules cleanly with a 3s cooldown when a countdown hits 0 while modal is open.
  useEffect(() => {
    if (!open || !roomId || !capsules.length || capsulesLoading) return
    const hasJustHitDue = capsules.some((c) => {
      if (c.status !== 'scheduled' || !c.unlock_at_utc) return false
      const targetMs = new Date(c.unlock_at_utc).getTime()
      return Number.isFinite(targetMs) && targetMs <= nowTick
    })
    if (hasJustHitDue && nowTick - lastAutoRefreshRef.current >= 3000) {
      lastAutoRefreshRef.current = nowTick
      fetchRoomCapsules(roomId)
    }
  }, [nowTick, open, roomId, capsules, capsulesLoading, fetchRoomCapsules])

  const scheduleValidation = useMemo(() => {
    const targetMs = zonedDateTimeToUtcMs(dateStr, timeStr, timezone)
    if (!Number.isFinite(targetMs)) {
      return { valid: false, targetMs: NaN, remainingSec: 0, error: 'Choose an unlock date and time.' }
    }
    const deltaMs = targetMs - nowTick
    if (deltaMs < 55 * 1000) {
      return { valid: false, targetMs, remainingSec: 0, error: 'Pick a time at least 1 minute from now.' }
    }
    if (deltaMs > MAX_CAPSULE_LEAD_MS) {
      return { valid: false, targetMs, remainingSec: 0, error: 'Unlock date must be within 2 years.' }
    }
    return {
      valid: true,
      targetMs,
      remainingSec: Math.max(0, Math.floor(deltaMs / 1000)),
      formatted: new Intl.DateTimeFormat(undefined, {
        timeZone: timezone || undefined,
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      }).format(new Date(targetMs)),
      error: null,
    }
  }, [dateStr, timeStr, timezone, nowTick])

  if (!open) return null

  const applyQuickTiming = (opt) => {
    const dt = computeQuickTargetDate(opt.key, timezone)
    const { date, time } = formatLocalInputs(dt, timezone)
    setActiveQuickKey(opt.key)
    setDateStr(date)
    setTimeStr(time)
    if (opt.key === '24h') setPreset('24h')
    else if (preset === '24h') setPreset('custom')
  }

  const applyOccasionPreset = (key) => {
    setPreset(key)
    if (key === '24h') {
      const plus24h = computeQuickTargetDate('24h', timezone)
      const { date, time } = formatLocalInputs(plus24h, timezone)
      setActiveQuickKey('24h')
      setDateStr(date)
      setTimeStr(time)
    } else if (key === 'birthday' || key === 'anniversary') {
      if (!title.trim() || title === 'Happy Birthday Capsule' || title === 'Happy Anniversary Capsule') {
        setTitle(key === 'birthday' ? 'Happy Birthday Capsule' : 'Happy Anniversary Capsule')
      }
      if (!dateStr) {
        const tmr = computeQuickTargetDate('tomorrow', timezone)
        const { date } = formatLocalInputs(tmr, timezone)
        setDateStr(date)
      }
      if (!timeStr) setTimeStr('09:00')
      setActiveQuickKey('')
    }
  }

  const handleStartEdit = (capsule) => {
    const targetTz = normalizeTimezone(capsule.timezone || detectedTz)
    setEditingCapsuleId(capsule.id)
    setPreset(capsule.preset_type || 'custom')
    setActiveQuickKey('')
    setTitle(capsule.title || '')
    setText(capsule._locked ? '' : (capsule.decrypted_text || ''))
    setTimezone(targetTz)
    setShowTzPicker(targetTz !== detectedTz)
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

  const handleReuseCapsule = (capsule) => {
    resetComposeForm('tomorrow')
    setPreset(capsule.preset_type || 'custom')
    setTitle(capsule.title || '')
    setText(!capsule._locked && capsule.decrypted_text ? capsule.decrypted_text : '')
    setTab('compose')
  }

  const handleCopyText = async (cap) => {
    if (!cap?.decrypted_text || cap._locked) return
    const ok = await copyTextToClipboard(cap.decrypted_text)
    if (ok) {
      setCopiedId(cap.id)
      toast.success('Capsule message copied')
      setTimeout(() => setCopiedId((prev) => (prev === cap.id ? null : prev)), 1800)
    } else {
      toast.error('Could not copy message')
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!roomId || submitting) return
    if (e2eeSendBlock) {
      toast.error(e2eeSendBlock.warning || 'Encryption key is required before sealing a capsule.')
      return
    }
    const cleanText = text.trim()
    if (!cleanText) {
      toast.error('Please write a message for your Secret Capsule.')
      return
    }
    if (!dateStr || !timeStr) {
      toast.error('Please select the unlock date and time.')
      return
    }
    if (!scheduleValidation.valid) {
      toast.error(scheduleValidation.error || 'Choose a valid future unlock date & time.')
      return
    }
    const localDatetime = `${dateStr}T${timeStr}:00`
    const payload = {
      title: title.trim(),
      preset_type: preset,
      text: cleanText,
      local_datetime: localDatetime,
      timezone: normalizeTimezone(timezone),
    }

    setSubmitting(true)
    const res = editingCapsuleId
      ? await updateCapsule(editingCapsuleId, roomId, payload)
      : await scheduleCapsule(roomId, payload)
    setSubmitting(false)

    if (res?.success) {
      toast.success(editingCapsuleId ? 'Secret Capsule updated!' : 'Secret Capsule sealed & scheduled!')
      resetComposeForm('24h')
      setVaultFilter('scheduled')
      setTab('list')
    } else {
      toast.error(res?.error || 'Could not save Secret Capsule')
    }
  }

  const handleCancelCapsule = async (capsuleId) => {
    setBusyId(capsuleId)
    const ok = await cancelCapsule(capsuleId, roomId)
    setBusyId(null)
    setConfirmCancelId(null)
    if (ok) {
      toast.success('Capsule cancelled and wiped')
      if (editingCapsuleId === capsuleId) resetComposeForm('24h')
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
        className={`w-full max-w-lg rounded-t-[24px] sm:rounded-3xl border border-b-0 sm:border-b shadow-2xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[88dvh] pb-[max(0.75rem,env(safe-area-inset-bottom,0px))] sm:pb-0 ${
          isLight ? 'bg-white border-slate-200 text-slate-900' : 'bg-[#121216] border-white/10 text-white'
        }`}
      >
        <SheetGrabHandle onDismiss={onClose} />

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
                With {roomTitle} • Time-locked E2EE message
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
        <div className={`px-4 sm:px-5 pt-3 pb-2.5 flex items-center justify-between gap-2 border-b shrink-0 ${
          isLight ? 'border-slate-100' : 'border-white/5'
        }`}>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setTab('compose')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-colors cursor-pointer ${
                tab === 'compose'
                  ? 'bg-[#facc15] text-black shadow-xs'
                  : isLight
                    ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    : 'bg-[#1e1e26] text-zinc-300 hover:bg-[#272732]'
              }`}
            >
              {editingCapsuleId ? 'Edit Capsule' : 'Seal New'}
            </button>
            <button
              type="button"
              onClick={() => setTab('list')}
              className={`px-3.5 py-1.5 rounded-xl text-xs font-black transition-colors cursor-pointer flex items-center gap-1.5 ${
                tab === 'list'
                  ? 'bg-[#facc15] text-black shadow-xs'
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
                  {scheduledCount} sealed
                </span>
              )}
            </button>
          </div>
          {tab === 'list' && (
            <button
              type="button"
              onClick={() => {
                resetComposeForm('24h')
                setTab('compose')
              }}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-black cursor-pointer ${
                isLight ? 'bg-amber-50 text-amber-800 hover:bg-amber-100' : 'bg-amber-500/15 text-[#facc15] hover:bg-amber-500/25'
              }`}
            >
              <Plus className="w-3.5 h-3.5" /> New
            </button>
          )}
        </div>

        <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">
          {tab === 'compose' ? (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Pre-flight E2EE warning inside modal */}
              {e2eeSendBlock && (
                <div className={`rounded-2xl border p-3 flex flex-wrap items-center justify-between gap-2 text-xs ${
                  isLight ? 'bg-amber-50 border-amber-200 text-amber-950' : 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                }`}>
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <ShieldAlert className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                    <span className="text-[11px] leading-snug font-semibold">{e2eeSendBlock.warning}</span>
                  </div>
                  {e2eeSendBlock.reason === 'pin_required' && onUnlockPin ? (
                    <button
                      type="button"
                      onClick={onUnlockPin}
                      className="px-2.5 py-1 rounded-lg bg-amber-500 text-black text-[11px] font-black cursor-pointer shrink-0"
                    >
                      Unlock PIN
                    </button>
                  ) : onRefreshKeys ? (
                    <button
                      type="button"
                      onClick={onRefreshKeys}
                      disabled={isRefreshingKeys}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 border border-amber-500/30 text-[11px] font-black cursor-pointer disabled:opacity-60 shrink-0"
                    >
                      <RefreshCw className={`w-3 h-3 ${isRefreshingKeys ? 'animate-spin' : ''}`} />
                      <span>{isRefreshingKeys ? 'Checking…' : 'Refresh keys'}</span>
                    </button>
                  ) : null}
                </div>
              )}

              {/* Quick Unlock Timing Chips */}
              <div>
                <div className="flex items-center justify-between mb-2">
                  <label className={`text-[10px] font-black uppercase tracking-widest ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    When Should It Unlock?
                  </label>
                  <button
                    type="button"
                    onClick={() => setShowTzPicker((v) => !v)}
                    className={`inline-flex items-center gap-1 text-[10px] font-bold cursor-pointer hover:underline ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}
                    title="Change timezone"
                  >
                    <Globe className="w-3 h-3" />
                    <span>{timezone}</span>
                  </button>
                </div>

                <div className="flex flex-wrap gap-1.5 mb-2.5">
                  {QUICK_TIMINGS.map((opt) => {
                    const isActive = activeQuickKey === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => applyQuickTiming(opt)}
                        className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold border transition-all cursor-pointer ${
                          isActive
                            ? 'bg-[#facc15] text-black border-[#facc15] shadow-xs'
                            : isLight
                              ? 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                              : 'bg-[#1a1a22] border-white/10 text-zinc-300 hover:border-white/20'
                        }`}
                      >
                        {opt.label}
                      </button>
                    )
                  })}
                </div>

                {/* Date & Time Inputs */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className={`block text-[10px] font-bold mb-1 ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}>
                      Unlock Date
                    </label>
                    <input
                      type="date"
                      required
                      value={dateStr}
                      onChange={(e) => {
                        setActiveQuickKey('')
                        setDateStr(e.target.value)
                      }}
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                          : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                      }`}
                    />
                  </div>
                  <div>
                    <label className={`block text-[10px] font-bold mb-1 ${
                      isLight ? 'text-slate-500' : 'text-zinc-400'
                    }`}>
                      Unlock Time
                    </label>
                    <input
                      type="time"
                      required
                      value={timeStr}
                      onChange={(e) => {
                        setActiveQuickKey('')
                        setTimeStr(e.target.value)
                      }}
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
                        isLight
                          ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                          : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                      }`}
                    />
                  </div>
                </div>

                {showTzPicker && (
                  <div className="mt-2">
                    <select
                      value={timezone}
                      onChange={(e) => setTimezone(e.target.value)}
                      className={`w-full px-3 py-2 rounded-xl border text-xs outline-none ${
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
                )}

                {/* Live Schedule Summary / Validation Pill */}
                <div className={`mt-2.5 px-3 py-2 rounded-xl border text-[11px] font-semibold flex items-center gap-2 ${
                  scheduleValidation.valid
                    ? isLight
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                    : isLight
                      ? 'bg-rose-50 border-rose-200 text-rose-700'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-300'
                }`}>
                  <Clock className="w-3.5 h-3.5 shrink-0" />
                  {scheduleValidation.valid ? (
                    <span className="truncate">
                      Unlocks <strong>{scheduleValidation.formatted}</strong> ({formatCountdown(scheduleValidation.remainingSec)})
                    </span>
                  ) : (
                    <span>{scheduleValidation.error}</span>
                  )}
                </div>
              </div>

              {/* Occasion Presets */}
              <div>
                <label className={`block text-[10px] font-black uppercase tracking-widest mb-2 ${
                  isLight ? 'text-slate-500' : 'text-zinc-400'
                }`}>
                  Occasion Theme
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PRESET_OPTIONS.map((opt) => {
                    const Icon = opt.icon
                    const active = preset === opt.key
                    return (
                      <button
                        key={opt.key}
                        type="button"
                        onClick={() => applyOccasionPreset(opt.key)}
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
                  Seal Title (Optional — visible while counting down)
                </label>
                <input
                  type="text"
                  maxLength={80}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Open on midnight! / Read after exam"
                  className={`w-full px-3.5 py-2.5 rounded-xl border text-xs outline-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                  }`}
                />
              </div>

              {/* Secret Message */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className={`text-[10px] font-black uppercase tracking-widest ${
                    isLight ? 'text-slate-500' : 'text-zinc-400'
                  }`}>
                    Sealed Message (E2EE)
                  </label>
                  <span className={`inline-flex items-center gap-1 text-[10px] font-bold ${
                    isLight ? 'text-emerald-700' : 'text-emerald-400'
                  }`}>
                    <Lock className="w-3 h-3" /> Hidden until timer ends
                  </span>
                </div>
                <textarea
                  rows={4}
                  maxLength={4000}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Write a future surprise, reminder, wish, or secret note..."
                  className={`w-full px-3.5 py-2.5 rounded-2xl border text-xs leading-relaxed outline-none resize-none ${
                    isLight
                      ? 'bg-slate-50 border-slate-200 text-slate-900 focus:border-amber-500'
                      : 'bg-[#1a1a22] border-white/10 text-white focus:border-[#facc15]'
                  }`}
                />
                <div className="flex items-center justify-between gap-2 mt-1.5">
                  {!text.trim() ? (
                    <div className="flex flex-wrap gap-1">
                      {MESSAGE_TEMPLATES.slice(0, 2).map((tpl) => (
                        <button
                          key={tpl}
                          type="button"
                          onClick={() => setText(tpl)}
                          className={`text-[10px] px-2 py-0.5 rounded-full border cursor-pointer transition-colors ${
                            isLight
                              ? 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-slate-200'
                              : 'bg-white/5 border-white/10 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          + &ldquo;{tpl.slice(0, 26)}…&rdquo;
                        </button>
                      ))}
                    </div>
                  ) : <span />}
                  <p className={`text-[10px] shrink-0 ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
                    {text.length} / 4000
                  </p>
                </div>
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
                      : 'Capsules unlock automatically into chat even if you are offline.'}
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
                  {isCapacitorNative() ? 'APK Active' : 'Alerts Info'}
                </button>
              </div>

              <div className="flex items-center justify-end gap-2 pt-1">
                {editingCapsuleId && (
                  <button
                    type="button"
                    onClick={() => resetComposeForm('24h')}
                    className={`px-4 py-2.5 rounded-xl text-xs font-bold cursor-pointer ${
                      isLight ? 'bg-slate-100 text-slate-700' : 'bg-white/10 text-zinc-200'
                    }`}
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="submit"
                  disabled={submitting || !text.trim() || !scheduleValidation.valid || Boolean(e2eeSendBlock)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black shadow-sm disabled:opacity-45 cursor-pointer disabled:cursor-not-allowed"
                >
                  {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{editingCapsuleId ? 'Save Changes' : 'Seal Secret Capsule'}</span>
                </button>
              </div>
            </form>
          ) : (
            <div className="space-y-3">
              {/* Filter Pills when vault has entries */}
              {capsules.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {[
                    { key: 'all', label: `All (${capsules.length})` },
                    { key: 'scheduled', label: `Sealed (${scheduledCount})` },
                    { key: 'unlocked', label: `Unlocked (${unlockedCount})` },
                  ].map((f) => (
                    <button
                      key={f.key}
                      type="button"
                      onClick={() => setVaultFilter(f.key)}
                      className={`px-2.5 py-1 rounded-xl text-[11px] font-bold cursor-pointer transition-colors ${
                        vaultFilter === f.key
                          ? isLight
                            ? 'bg-slate-900 text-white'
                            : 'bg-white text-black'
                          : isLight
                            ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                            : 'bg-white/5 text-zinc-400 hover:bg-white/10'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              )}

              {capsulesLoading && capsules.length === 0 ? (
                <div className="py-10 flex flex-col items-center justify-center gap-2 opacity-70">
                  <Loader2 className="w-6 h-6 animate-spin text-[#facc15]" />
                  <p className="text-xs font-bold">Loading capsules…</p>
                </div>
              ) : filteredCapsules.length === 0 ? (
                <div className="py-10 text-center space-y-2.5">
                  <Hourglass className="w-8 h-8 mx-auto text-[#facc15] opacity-80" />
                  <p className="text-xs font-black">
                    {capsules.length === 0 ? 'No Secret Capsules in this chat yet' : `No ${vaultFilter} capsules found`}
                  </p>
                  <p className={`text-[11px] max-w-xs mx-auto ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                    Schedule a time-locked encrypted note for a birthday, midnight surprise, or tomorrow morning.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      resetComposeForm('1h')
                      setTab('compose')
                    }}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-[#facc15] to-[#eab308] text-black text-xs font-black cursor-pointer shadow-xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Seal First Capsule</span>
                  </button>
                </div>
              ) : (
                filteredCapsules.map((cap) => {
                  const targetMs = cap.unlock_at_utc ? new Date(cap.unlock_at_utc).getTime() : 0
                  const createdMs = cap.created_at ? new Date(cap.created_at).getTime() : 0
                  const liveRemaining = targetMs > 0 ? Math.max(0, Math.floor((targetMs - nowTick) / 1000)) : cap.seconds_remaining
                  const totalSpan = createdMs > 0 && targetMs > createdMs ? (targetMs - createdMs) : 0
                  const elapsedPct = totalSpan > 0
                    ? Math.min(100, Math.max(6, Math.round(((nowTick - createdMs) / totalSpan) * 100)))
                    : 0
                  const statusColor =
                    cap.status === 'scheduled'
                      ? 'bg-amber-500/15 text-amber-400 border-amber-500/30'
                      : cap.status === 'unlocked'
                        ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                        : 'bg-zinc-500/15 text-zinc-400 border-white/10'

                  return (
                    <div
                      key={cap.id}
                      className={`rounded-2xl border p-3.5 space-y-2.5 ${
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
                          <p className={`text-[10px] mt-0.5 flex items-center gap-1 flex-wrap ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                            <Clock className="w-3 h-3 shrink-0" />
                            <span>
                              {cap.is_mine ? 'Sealed by You' : `Surprise from ${cap.sender_name || `@${cap.sender_username}`}`}
                              {' • '}
                              {cap.unlock_at_utc ? new Date(cap.unlock_at_utc).toLocaleString([], {
                                month: 'short',
                                day: 'numeric',
                                hour: 'numeric',
                                minute: '2-digit',
                              }) : ''}
                            </span>
                          </p>
                        </div>

                        {cap.status === 'scheduled' && (
                          <span className="px-2.5 py-1 rounded-xl bg-[#facc15]/15 text-[#facc15] text-[10px] font-mono font-black shrink-0">
                            {formatCountdown(liveRemaining)}
                          </span>
                        )}
                      </div>

                      {cap.status === 'scheduled' && totalSpan > 0 && (
                        <div className={`w-full h-1.5 rounded-full overflow-hidden ${isLight ? 'bg-slate-200' : 'bg-white/10'}`}>
                          <div
                            className="h-full rounded-full bg-gradient-to-r from-amber-500 to-[#facc15] transition-all duration-500"
                            style={{ width: `${elapsedPct}%` }}
                          />
                        </div>
                      )}

                      {cap.status === 'scheduled' && !cap.is_mine && (
                        <p className={`text-[11px] italic flex items-center gap-1.5 ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
                          <Lock className="w-3 h-3 text-amber-500 shrink-0" />
                          <span>Sealed until unlock time. Contents stay encrypted even from notifications.</span>
                        </p>
                      )}

                      {(cap.status === 'unlocked' || (cap.status === 'scheduled' && cap.is_mine)) && (cap._locked || cap.decrypted_text) && (
                        <div className={`rounded-xl px-3 py-2 text-xs leading-relaxed ${
                          isLight ? 'bg-white border border-slate-200 text-slate-800' : 'bg-black/30 border border-white/5 text-zinc-200'
                        }`}>
                          {cap._locked ? '🔒 Unlock your encryption keys to preview this sealed text.' : cap.decrypted_text}
                        </div>
                      )}

                      {cap.status === 'expired' && (
                        <p className="text-[11px] text-rose-400">
                          Expired before delivery because friendship/room membership or account status changed.
                        </p>
                      )}

                      {/* Actions row for Scheduled (sender) & Unlocked (both users) */}
                      {cap.status === 'scheduled' && cap.is_mine && (
                        <div className="flex items-center justify-end gap-2 pt-0.5 flex-wrap">
                          {cap.can_edit && confirmCancelId !== cap.id && (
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
                            confirmCancelId === cap.id ? (
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setConfirmCancelId(null)}
                                  className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                                    isLight ? 'bg-slate-200 text-slate-700' : 'bg-white/10 text-zinc-300'
                                  }`}
                                >
                                  Keep
                                </button>
                                <button
                                  type="button"
                                  disabled={busyId === cap.id}
                                  onClick={() => handleCancelCapsule(cap.id)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500 text-white hover:bg-rose-600 text-[11px] font-bold cursor-pointer disabled:opacity-50"
                                >
                                  {busyId === cap.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <Trash2 className="w-3 h-3" />}
                                  Confirm Wipe
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmCancelId(cap.id)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-rose-500/15 text-rose-400 hover:bg-rose-500/25 text-[11px] font-bold cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" /> Cancel
                              </button>
                            )
                          )}
                        </div>
                      )}

                      {cap.status === 'unlocked' && (
                        <div className="flex items-center justify-end gap-2 pt-0.5 flex-wrap">
                          {cap.decrypted_text && !cap._locked && (
                            <button
                              type="button"
                              onClick={() => handleCopyText(cap)}
                              className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                                isLight ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
                              }`}
                            >
                              {copiedId === cap.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                              <span>{copiedId === cap.id ? 'Copied' : 'Copy'}</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => handleReuseCapsule(cap)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-bold cursor-pointer ${
                              isLight ? 'bg-white border border-slate-200 text-slate-700 hover:bg-slate-100' : 'bg-white/10 text-zinc-200 hover:bg-white/15'
                            }`}
                          >
                            <Plus className="w-3 h-3" /> Send Similar
                          </button>
                          {cap.unlocked_message_id && onJumpToMessage && (
                            <button
                              type="button"
                              onClick={() => onJumpToMessage(cap.unlocked_message_id)}
                              className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-[#facc15]/15 text-[#facc15] hover:bg-[#facc15]/25 text-[11px] font-bold cursor-pointer"
                            >
                              <span>View in Chat</span>
                              <ArrowRight className="w-3 h-3" />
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
