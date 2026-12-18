import { useEffect, useMemo, useState } from 'react'
import { Check, Mic, Search, Video, X } from 'lucide-react'
import AvatarImage from './AvatarImage'
import { groupCallMaxParticipants } from '../utils/groupCallHelpers'

function memberInitials(name) {
  return String(name || '?')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0])
    .join('')
    .toUpperCase() || '?'
}

/**
 * WhatsApp-style participant picker for group calls, in JDLX house style.
 * Limits apply here, at invite time: everyone who is selected rings and can
 * always join — there is no "call full" moment after answering.
 *
 * Props:
 * - members: group member rows ({ id|user_id, name, username, avatar|profile_image })
 * - selfId: current user id (excluded from the list)
 * - existingCount: people already in the call including self (add mode)
 * - mode: 'start' (new call, type selectable) | 'add' (join existing call)
 * - onStart(callType, inviteeIds): awaited; parent closes/handles errors
 */
export default function GroupCallPicker({
  members = [],
  selfId,
  initialType = 'voice',
  existingCount = 1,
  mode = 'start',
  onClose,
  onStart,
  onOpen,
}) {
  const isAddMode = mode === 'add'
  const [callType, setCallType] = useState(initialType === 'video' ? 'video' : 'voice')
  const [selected, setSelected] = useState(() => new Set())
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    onOpen?.()
    // Refresh members once when the sheet opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const maxTotal = groupCallMaxParticipants(callType)
  const seatsLeft = Math.max(0, maxTotal - existingCount)

  const people = useMemo(() => (Array.isArray(members) ? members : [])
    .map((m) => ({
      id: m?.id ?? m?.user_id,
      name: m?.name || m?.username || 'Member',
      username: m?.username || '',
      avatar: m?.profile_image || m?.avatar || null,
    }))
    .filter((m) => m.id != null && String(m.id) !== String(selfId)), [members, selfId])

  const visiblePeople = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return people
    return people.filter((m) => `${m.name} ${m.username}`.toLowerCase().includes(q))
  }, [people, query])

  const toggle = (id) => {
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else if (next.size < seatsLeft) next.add(id)
      return next
    })
  }

  const submit = async () => {
    if (!selected.size || busy) return
    setBusy(true)
    try {
      await onStart?.(callType, [...selected])
    } finally {
      setBusy(false)
    }
  }

  const limitText = callType === 'video'
    ? 'Video group calls support up to 4 people together'
    : 'Voice group calls support up to 6 people together'

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={isAddMode ? 'Add people to call' : 'Start group call'}
      onClick={onClose}
    >
      <div
        className="flex max-h-[85dvh] w-full max-w-lg flex-col rounded-t-3xl border-t border-white/10 bg-[#14171b] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 pt-2.5">
          <div className="mx-auto h-1.5 w-10 rounded-full bg-white/15" />
        </div>

        <div className="flex items-start justify-between gap-3 px-5 pt-3">
          <div className="min-w-0">
            <h2 className="text-lg font-black tracking-tight text-white">
              {isAddMode ? 'Add people' : 'Group call'}
            </h2>
            <p className="mt-0.5 text-xs font-medium text-slate-400">{limitText}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-white/5 text-slate-300 transition-colors hover:bg-white/10 hover:text-white"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {!isAddMode && (
          <div className="mx-5 mt-4 grid grid-cols-2 gap-2 rounded-2xl border border-white/10 bg-black/30 p-1.5">
            <button
              type="button"
              onClick={() => setCallType('voice')}
              className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition-colors ${
                callType === 'voice' ? 'bg-amber-500 text-black' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Mic className="h-4 w-4" />
              Voice call
            </button>
            <button
              type="button"
              onClick={() => setCallType('video')}
              className={`flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-bold transition-colors ${
                callType === 'video' ? 'bg-amber-500 text-black' : 'text-slate-300 hover:text-white'
              }`}
            >
              <Video className="h-4 w-4" />
              Video call
            </button>
          </div>
        )}

        <div className="px-5 pt-4">
          <div className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-black/30 px-3.5 py-2.5">
            <Search className="h-4 w-4 shrink-0 text-slate-500" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search people"
              className="w-full bg-transparent text-sm font-medium text-slate-100 outline-none placeholder:text-slate-500"
            />
          </div>
          <p className="pt-3 text-[11px] font-bold uppercase tracking-wider text-slate-500">
            {existingCount + selected.size} of {maxTotal} people
            {selected.size > 0 ? ` · ${selected.size} selected` : ''}
          </p>
        </div>

        <div className="min-h-[120px] flex-1 overflow-y-auto px-3 py-2">
          {visiblePeople.length === 0 ? (
            <p className="px-3 py-8 text-center text-sm font-medium text-slate-500">
              {people.length === 0 ? 'No group members to call yet' : 'No one matches your search'}
            </p>
          ) : (
            visiblePeople.map((person) => {
              const isSelected = selected.has(person.id)
              const isFull = !isSelected && selected.size >= seatsLeft
              return (
                <button
                  key={String(person.id)}
                  type="button"
                  onClick={() => toggle(person.id)}
                  disabled={isFull}
                  className={`flex w-full items-center gap-3 rounded-2xl px-2 py-2.5 text-left transition-colors ${
                    isSelected ? 'bg-amber-500/10' : 'hover:bg-white/5'
                  } ${isFull ? 'opacity-40' : ''}`}
                >
                  <AvatarImage
                    src={person.avatar}
                    alt={person.name}
                    className="h-11 w-11 shrink-0 rounded-full object-cover"
                    fallback={(
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-white/8 text-sm font-black text-amber-400">
                        {memberInitials(person.name)}
                      </span>
                    )}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-bold text-white">{person.name}</span>
                    {person.username ? (
                      <span className="block truncate text-xs font-medium text-slate-500">@{person.username}</span>
                    ) : null}
                  </span>
                  <span className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border transition-colors ${
                    isSelected ? 'border-amber-500 bg-amber-500 text-black' : 'border-white/20 text-transparent'
                  }`}>
                    <Check className="h-3.5 w-3.5" strokeWidth={3.5} />
                  </span>
                </button>
              )
            })
          )}
        </div>

        <div className="border-t border-white/10 px-5 pb-6 pt-4">
          <button
            type="button"
            onClick={submit}
            disabled={!selected.size || busy}
            className="w-full rounded-2xl bg-amber-500 py-3.5 text-sm font-black text-black shadow-lg shadow-amber-500/20 transition-all hover:bg-amber-400 active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none"
          >
            {busy ? 'Starting…' : isAddMode ? 'Add to call' : 'Start group call'}
          </button>
        </div>
      </div>
    </div>
  )
}
