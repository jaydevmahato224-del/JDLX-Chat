import { useEffect, useRef, useState } from 'react'
import { ChartNoAxesColumn, Check, Loader2, Lock, Plus, X } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import { createGroupPoll, openGroupPoll, pollContent } from '../utils/groupTools'
import { decryptDirectPollPayload } from '../utils/directPoll'
import { backdropMotionClass, sheetModalMotionClass } from '../hooks/useAnimatedPresence'
import { SheetGrabHandle } from './SwipeableConversationRow'

export const POLL_DURATION_OPTIONS = [
  { hours: 1, shortLabel: '1h', label: '1 hour' },
  { hours: 24, shortLabel: '24h', label: '24 hours' },
  { hours: 168, shortLabel: '7d', label: '7 days' },
  { hours: 720, shortLabel: '30d', label: '30 days' },
]

export function usePollExpired(until) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!until) return undefined
    const remaining = until * 1000 - Date.now()
    if (remaining <= 0) {
      if (now < until * 1000) setNow(Date.now())
      return undefined
    }
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, remaining + 100))
    return () => clearTimeout(timer)
  }, [until, now])
  return Boolean(until && now >= until * 1000)
}

export function PollEditorForm({
  isLight = false,
  busy = false,
  onSubmit,
  onSuccess,
  onCancel,
  submitLabel = 'Start poll',
  hasPreviousPoll = false,
  autoFocus = false,
  compact = false,
}) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [hours, setHours] = useState(24)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const optionRefs = useRef([])
  const pendingFocusIndexRef = useRef(null)

  useEffect(() => {
    if (pendingFocusIndexRef.current == null) return
    const idx = pendingFocusIndexRef.current
    pendingFocusIndexRef.current = null
    optionRefs.current[idx]?.focus()
  }, [options.length])

  const fieldClass = `min-h-[42px] w-full min-w-0 rounded-xl border px-3.5 text-sm outline-none transition-colors ${
    isLight
      ? 'border-slate-200 bg-[#f6f7f9] text-slate-900 placeholder:text-slate-400 focus:border-amber-500 focus:bg-white'
      : 'border-white/[0.09] bg-[#16191e] text-zinc-100 placeholder:text-zinc-500 focus:border-amber-400/70 focus:bg-[#1a1d23]'
  }`

  const filledCount = options.filter((o) => o.trim()).length

  const updateOption = (index, value) => {
    if (error) setError('')
    setOptions((prev) => prev.map((item, i) => (i === index ? value : item)))
  }

  const addOption = (focusNew = false) => {
    if (options.length >= 8) return
    if (focusNew) pendingFocusIndexRef.current = options.length
    setOptions((prev) => (prev.length >= 8 ? prev : [...prev, '']))
  }

  const removeOption = (index) => {
    if (options.length <= 2) return
    if (error) setError('')
    setOptions((prev) => prev.filter((_, i) => i !== index))
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (saving || busy) return
    // Drop accidental extra blank inputs when at least 2 valid answers exist,
    // while keeping strict pollContent validation as the single source of truth.
    const nonEmpty = options.map((v) => v.trim()).filter(Boolean)
    const candidateOptions = nonEmpty.length >= 2 ? nonEmpty : options.map((v) => v.trim())
    try {
      pollContent(question, candidateOptions)
    } catch (err) {
      setError(err?.message || 'Please check your question and answers.')
      return
    }
    setSaving(true)
    setError('')
    try {
      const result = await onSubmit({ question, options: candidateOptions, hours })
      if (result === true || result?.success) {
        onSuccess?.()
      } else if (result && typeof result === 'object' && result.error) {
        setError(result.error)
      }
    } catch (err) {
      setError(err?.message || 'Could not start this poll')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className={compact ? 'space-y-3 px-3 pb-3' : 'space-y-4'}>
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor={compact ? 'poll-q-inline' : 'poll-q-sheet'}
            className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}
          >
            Question
          </label>
          {question.length >= 100 && (
            <span className={`text-[11px] tabular-nums ${question.length >= 135 ? 'text-amber-500' : isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
              {question.length}/140
            </span>
          )}
        </div>
        <input
          id={compact ? 'poll-q-inline' : 'poll-q-sheet'}
          aria-label="Poll question"
          placeholder="Ask a question…"
          autoFocus={autoFocus}
          maxLength={140}
          value={question}
          onChange={(e) => {
            if (error) setError('')
            setQuestion(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              optionRefs.current[0]?.focus()
            }
          }}
          className={fieldClass}
        />
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className={`text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
            Options
          </span>
          <span className={`text-[11px] tabular-nums ${isLight ? 'text-slate-400' : 'text-zinc-500'}`}>
            {filledCount}/8
          </span>
        </div>
        <div className="space-y-2">
          {options.map((answer, index) => (
            <div key={index} className="flex items-center gap-1.5">
              <input
                ref={(el) => { optionRefs.current[index] = el }}
                aria-label={`Option ${index + 1}`}
                placeholder={`Option ${index + 1}`}
                maxLength={60}
                value={answer}
                onChange={(e) => updateOption(index, e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return
                  e.preventDefault()
                  if (index < options.length - 1) {
                    optionRefs.current[index + 1]?.focus()
                  } else if (answer.trim() && options.length < 8) {
                    addOption(true)
                  }
                }}
                className={fieldClass}
              />
              {options.length > 2 && (
                <button
                  type="button"
                  onClick={() => removeOption(index)}
                  aria-label={`Remove option ${index + 1}`}
                  className={`flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-full transition-colors ${
                    isLight
                      ? 'text-slate-400 hover:bg-slate-200/70 hover:text-slate-700'
                      : 'text-zinc-500 hover:bg-white/[0.08] hover:text-zinc-200'
                  }`}
                >
                  <X className="h-4 w-4" />
                </button>
              )}
            </div>
          ))}
        </div>

        {options.length < 8 && (
          <button
            type="button"
            onClick={() => addOption(true)}
            className={`inline-flex cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1.5 text-xs font-medium transition-colors ${
              isLight
                ? 'text-amber-700 hover:bg-amber-50'
                : 'text-amber-300 hover:bg-amber-400/10'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add option</span>
          </button>
        )}
      </div>

      <div className="space-y-1.5">
        <span className={`block text-xs font-semibold ${isLight ? 'text-slate-600' : 'text-zinc-400'}`}>
          Voting ends in
        </span>
        <div role="group" aria-label="Voting duration" className="grid grid-cols-4 gap-1.5">
          {POLL_DURATION_OPTIONS.map((item) => {
            const active = hours === item.hours
            return (
              <button
                key={item.hours}
                type="button"
                aria-pressed={active}
                aria-label={item.label}
                onClick={() => setHours(item.hours)}
                className={`min-h-[36px] cursor-pointer rounded-xl border text-xs font-semibold transition-colors ${
                  active
                    ? isLight
                      ? 'border-amber-500 bg-amber-50 text-amber-800'
                      : 'border-amber-400/60 bg-amber-400/15 text-amber-300'
                    : isLight
                      ? 'border-slate-200 bg-[#f6f7f9] text-slate-600 hover:bg-slate-100'
                      : 'border-white/[0.08] bg-[#16191e] text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-200'
                }`}
              >
                {item.shortLabel}
              </button>
            )
          })}
        </div>
      </div>

      <p className={`flex items-start gap-1.5 text-[11px] leading-relaxed ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
        <Lock className="mt-0.5 h-3 w-3 shrink-0 opacity-75" />
        <span>
          One vote each · End-to-end encrypted.
          {hasPreviousPoll ? ' Starting a new poll replaces previous results.' : ''}
        </span>
      </p>

      {error && (
        <p
          role="alert"
          className={`rounded-xl border px-3 py-2 text-xs font-medium ${
            isLight
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {error}
        </p>
      )}

      <div className="flex items-center justify-end gap-2 pt-1">
        {onCancel && (
          <button
            type="button"
            disabled={saving}
            onClick={onCancel}
            className={`min-h-[40px] cursor-pointer rounded-xl px-4 text-xs font-semibold transition-colors disabled:opacity-50 ${
              isLight
                ? 'text-slate-600 hover:bg-slate-100'
                : 'text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100'
            }`}
          >
            Cancel
          </button>
        )}
        <button
          type="submit"
          disabled={busy || saving}
          className="inline-flex min-h-[40px] cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-5 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          <span>{saving ? 'Starting…' : submitLabel}</span>
        </button>
      </div>
    </form>
  )
}

export function PollResultsList({
  isLight = false,
  decoded,
  identityLocked = false,
  poll,
  closed = false,
  canClose = false,
  busy = false,
  actionError = '',
  onVote,
  onClosePoll,
  onNewPoll,
  confirm,
  compact = false,
}) {
  const total = (poll?.counts || []).reduce((a, b) => a + b, 0)
  const closesLabel = closed
    ? 'Poll closed'
    : 'Closes ' + new Date(poll.until * 1000).toLocaleString([], {
        month: 'short',
        day: 'numeric',
        hour: 'numeric',
        minute: '2-digit',
      })

  return (
    <div className={compact ? 'space-y-2.5 px-3 pb-3' : 'space-y-3'}>
      <h4 className={`break-words font-semibold leading-snug ${compact ? 'text-sm' : 'text-[15px]'} ${isLight ? 'text-slate-900' : 'text-zinc-100'}`}>
        {decoded ? decoded.question : decoded === null ? 'Unable to open this poll' : 'Opening poll…'}
      </h4>

      {decoded === null && (
        <p className={`rounded-xl border px-3 py-2.5 text-xs leading-relaxed ${
          isLight
            ? 'border-slate-200 bg-slate-50 text-slate-600'
            : 'border-white/[0.08] bg-[#16191e] text-zinc-400'
        }`}>
          {identityLocked
            ? 'Unlock your Recovery PIN to view this encrypted poll.'
            : 'Encryption keys are not ready for this poll yet. Try reopening in a moment.'}
        </p>
      )}

      {decoded?.options && (
        <div className="space-y-2">
          {decoded.options.map((answer, i) => {
            const selected = i === poll.mine
            const count = poll.counts[i] || 0
            const pct = total ? Math.round((count / total) * 100) : 0
            return (
              <button
                key={i}
                type="button"
                disabled={busy || closed}
                aria-pressed={selected}
                onClick={() => onVote?.(selected ? null : i)}
                className={`relative flex min-h-[46px] w-full cursor-pointer items-center gap-2.5 overflow-hidden rounded-xl border px-3.5 py-2.5 text-left transition-colors disabled:cursor-default ${
                  selected
                    ? isLight
                      ? 'border-amber-500 bg-amber-50/50'
                      : 'border-amber-400/60 bg-amber-400/[0.06]'
                    : isLight
                      ? 'border-slate-200 bg-[#f6f7f9] hover:border-slate-300'
                      : 'border-white/[0.08] bg-[#16191e] hover:border-white/[0.16]'
                }`}
              >
                <span
                  aria-hidden="true"
                  style={{ width: `${pct}%` }}
                  className={`absolute inset-y-0 left-0 transition-[width] duration-300 motion-reduce:transition-none ${
                    selected
                      ? isLight ? 'bg-amber-400/25' : 'bg-amber-400/18'
                      : isLight ? 'bg-slate-200/70' : 'bg-white/[0.06]'
                  }`}
                />
                <span
                  className={`relative flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors ${
                    selected
                      ? 'border-amber-400 bg-amber-400 text-zinc-950'
                      : isLight
                        ? 'border-slate-300 bg-white'
                        : 'border-white/25 bg-transparent'
                  }`}
                >
                  {selected && <Check className="h-3 w-3 stroke-[2.6]" />}
                </span>
                <span className={`relative min-w-0 flex-1 break-words text-[13px] font-medium ${isLight ? 'text-slate-900' : 'text-zinc-100'}`}>
                  {answer}
                </span>
                <span className={`relative shrink-0 text-xs font-medium tabular-nums ${isLight ? 'text-slate-600' : 'text-zinc-300'}`}>
                  {count} · {pct}%
                </span>
              </button>
            )
          })}
        </div>
      )}

      <p className={`text-[11px] ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
        {total} {total === 1 ? 'vote' : 'votes'} · {closesLabel}
        {!closed && decoded && (
          <span> · {poll.mine != null ? 'Tap again to change or remove' : 'Tap an option to vote'}</span>
        )}
      </p>

      {actionError && (
        <p
          role="alert"
          className={`rounded-xl border px-3 py-2 text-xs font-medium ${
            isLight
              ? 'border-rose-200 bg-rose-50 text-rose-700'
              : 'border-rose-500/30 bg-rose-500/10 text-rose-300'
          }`}
        >
          {actionError}
        </p>
      )}

      {!closed && (poll.mine != null || canClose) && (
        <div className="flex items-center justify-between gap-2 pt-0.5">
          {poll.mine != null && (
            <button
              type="button"
              disabled={busy}
              onClick={() => onVote?.(null)}
              className={`cursor-pointer rounded-lg px-2 py-1.5 text-xs font-medium transition-colors disabled:opacity-50 ${
                isLight ? 'text-slate-600 hover:bg-slate-100' : 'text-zinc-300 hover:bg-white/[0.06]'
              }`}
            >
              Withdraw vote
            </button>
          )}
          {canClose && (
            <button
              type="button"
              disabled={busy}
              onClick={() => confirm({
                title: 'End voting?',
                message: 'Everyone can still see the results until the next poll.',
                confirmLabel: 'End poll',
                destructive: true,
                onConfirm: () => onClosePoll?.(),
              })}
              className={`ml-auto cursor-pointer rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:opacity-50 ${
                isLight ? 'text-rose-600 hover:bg-rose-50' : 'text-rose-400 hover:bg-rose-500/10'
              }`}
            >
              End poll
            </button>
          )}
        </div>
      )}

      {closed && onNewPoll && (
        <div className="pt-1">
          <button
            type="button"
            onClick={onNewPoll}
            className="inline-flex min-h-[40px] w-full cursor-pointer items-center justify-center gap-1.5 rounded-xl bg-amber-400 px-4 text-xs font-semibold text-zinc-950 transition-colors hover:bg-amber-300 active:scale-[0.98]"
          >
            <Plus className="h-4 w-4" />
            <span>New poll</span>
          </button>
        </div>
      )}
    </div>
  )
}

function PollSheetBody({
  mode,
  initialIntent,
  roomId,
  group,
  userId,
  admin,
  busy,
  onGroupAction,
  onRefreshDirect,
  onRefreshGroup,
  confirm,
  isLight,
  onClose,
}) {
  const directPollState = useChatStore((s) => s.directPoll)
  const identityKeypair = useChatStore((s) => s.identityKeypair)
  const identityNeedsPassphrase = useChatStore((s) => Boolean(s.identityNeedsPassphrase))
  const activeConversation = useChatStore((s) => s.activeConversation)
  const conversations = useChatStore((s) => s.conversations)

  const isGroup = mode === 'group'
  const poll = isGroup
    ? group?.poll || null
    : (directPollState && sameId(directPollState.roomId, roomId) ? directPollState.poll : null)

  const expired = usePollExpired(poll?.until)
  const closed = Boolean(poll?.closed || expired)
  const canCreate = isGroup
    ? Boolean(group) && (!group.only_admins_post || admin) && (!poll || closed)
    : Boolean(roomId) && (!poll || closed)
  const canClose = Boolean(poll && ((isGroup && admin) || sameId(poll.creator_id, userId)))

  const [viewMode, setViewMode] = useState(() => {
    if (poll && !closed) return 'view'
    if (initialIntent === 'view' && poll) return 'view'
    if (canCreate) return 'create'
    return poll ? 'view' : 'create'
  })
  const [loadingInitial, setLoadingInitial] = useState(true)
  const [decoded, setDecoded] = useState()
  const [actionBusy, setActionBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const prevPollIdRef = useRef(poll?.id || null)

  // Always refresh latest state when opening the sheet so counts/status are fresh.
  useEffect(() => {
    let live = true
    const load = isGroup
      ? Promise.resolve(onRefreshGroup?.())
      : Promise.resolve(onRefreshDirect?.(roomId))
    load.catch(() => {}).finally(() => {
      if (live) setLoadingInitial(false)
    })
    return () => { live = false }
  }, [isGroup, roomId, onRefreshDirect, onRefreshGroup])

  // Switch to the active poll view when an open poll is present or newly created.
  useEffect(() => {
    if (poll && !closed) {
      setViewMode('view')
    } else if (!poll && !loadingInitial && canCreate) {
      setViewMode('create')
    }
    if (poll?.id && poll.id !== prevPollIdRef.current) {
      setActionError('')
      setDecoded(undefined)
    }
    prevPollIdRef.current = poll?.id || null
  }, [poll, closed, loadingInitial, canCreate])

  // Decrypt poll question & options (reactively retries once identity unlocks).
  const payload = poll?.payload || null
  const size = poll?.counts?.length || 0
  const groupSecret = group?.e2e_secret || null

  useEffect(() => {
    if (!poll || !payload) {
      setDecoded(undefined)
      return undefined
    }
    let live = true
    if (isGroup) {
      openGroupPoll({ id: roomId, e2e_secret: groupSecret, poll: { payload, counts: Array(size) } })
        .then((value) => { if (live) setDecoded(value) })
        .catch(() => { if (live) setDecoded(null) })
    } else {
      const conv = (activeConversation && sameId(activeConversation.id, roomId) ? activeConversation : null)
        || (conversations || []).find((c) => sameId(c.id, roomId))
      decryptDirectPollPayload(payload, {
        roomId,
        conv,
        identity: identityKeypair,
        identityNeedsPassphrase,
      }).then((value) => { if (live) setDecoded(value) })
        .catch(() => { if (live) setDecoded(null) })
    }
    return () => { live = false }
  }, [
    isGroup,
    poll,
    roomId,
    groupSecret,
    payload,
    size,
    activeConversation,
    conversations,
    identityKeypair,
    identityNeedsPassphrase,
  ])

  const handleCreate = async ({ question, options, hours }) => {
    setActionError('')
    if (isGroup) {
      if (!group) return { success: false, error: 'Group is still loading. Try again.' }
      const ok = await onGroupAction(await createGroupPoll(group, question, options, hours))
      if (ok) {
        setViewMode('view')
        return { success: true }
      }
      return { success: false }
    }
    const res = await useChatStore.getState().createDirectPoll(roomId, question, options, hours)
    if (res?.success) {
      setViewMode('view')
      return { success: true }
    }
    return { success: false, error: res?.error || 'Could not start this poll' }
  }

  const handleVote = async (choice) => {
    if (actionBusy || busy || !poll) return
    setActionBusy(true)
    setActionError('')
    try {
      if (isGroup) {
        await onGroupAction({ action: 'vote', poll_id: poll.id, choice })
      } else {
        const res = await useChatStore.getState().voteDirectPoll(choice)
        if (!res?.success) {
          setActionError(res?.error || 'Could not record your vote')
        }
      }
    } finally {
      setActionBusy(false)
    }
  }

  const handleClosePoll = async () => {
    if (actionBusy || busy || !poll) return
    setActionBusy(true)
    setActionError('')
    try {
      if (isGroup) {
        await onGroupAction({ action: 'close_poll', poll_id: poll.id })
      } else {
        const res = await useChatStore.getState().closeDirectPoll()
        if (!res?.success) {
          setActionError(res?.error || 'Could not end this poll')
        }
      }
    } finally {
      setActionBusy(false)
    }
  }

  const showingCreate = viewMode === 'create' && canCreate
  const title = showingCreate ? (isGroup ? 'Create group poll' : 'Create poll') : (isGroup ? 'Group poll' : 'Poll')
  const showToggleToPrev = showingCreate && Boolean(poll)

  return (
    <>
      <div className={`flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3 ${isLight ? 'border-slate-200' : 'border-white/[0.07]'}`}>
        <div className="flex min-w-0 items-center gap-2">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${
            isLight ? 'bg-[#f2f4f7] text-teal-700' : 'bg-white/[0.06] text-teal-300/90'
          }`}>
            <ChartNoAxesColumn className="h-4 w-4 stroke-[1.9]" />
          </span>
          <h3 className="truncate text-sm font-semibold">{title}</h3>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {showToggleToPrev && (
            <button
              type="button"
              onClick={() => setViewMode('view')}
              className={`cursor-pointer rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors ${
                isLight
                  ? 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                  : 'bg-white/[0.06] text-zinc-300 hover:bg-white/[0.11]'
              }`}
            >
              Previous results
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close poll"
            className="ui-icon-btn h-8 w-8"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 pb-[max(1.25rem,env(safe-area-inset-bottom,0px))]">
        {loadingInitial && !poll && !canCreate ? (
          <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
            <Loader2 className={`h-5 w-5 animate-spin ${isLight ? 'text-slate-400' : 'text-zinc-500'}`} />
            <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>Loading poll…</p>
          </div>
        ) : showingCreate ? (
          <PollEditorForm
            isLight={isLight}
            busy={busy || actionBusy}
            hasPreviousPoll={Boolean(poll)}
            submitLabel="Start poll"
            autoFocus
            onSubmit={handleCreate}
            onSuccess={() => setViewMode('view')}
            onCancel={onClose}
          />
        ) : poll ? (
          <PollResultsList
            key={poll.id}
            isLight={isLight}
            decoded={decoded}
            identityLocked={identityNeedsPassphrase}
            poll={poll}
            closed={closed}
            canClose={canClose}
            busy={busy || actionBusy}
            actionError={actionError}
            onVote={handleVote}
            onClosePoll={handleClosePoll}
            onNewPoll={canCreate ? () => setViewMode('create') : undefined}
            confirm={confirm}
          />
        ) : (
          <div className="py-6 text-center">
            <p className={`text-xs ${isLight ? 'text-slate-500' : 'text-zinc-400'}`}>
              {isGroup && group?.only_admins_post && !admin
                ? 'Only group admins can start polls here.'
                : 'No poll in this chat yet.'}
            </p>
          </div>
        )}
      </div>
    </>
  )
}

export default function PollSheet({
  presence,
  mode,
  initialIntent = 'create',
  roomId,
  group,
  userId,
  admin,
  busy,
  onGroupAction,
  onRefreshDirect,
  onRefreshGroup,
  confirm,
  isLight = false,
  dialogRef,
  onClose,
}) {
  if (!presence?.mounted) return null
  const bodyKey = `${mode}:${roomId}:${initialIntent}`
  return (
    <div
      onClick={onClose}
      className={`fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-0 backdrop-blur-xs sm:items-center sm:bg-black/55 sm:p-4 ${backdropMotionClass(presence.isClosing)}`}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={mode === 'group' ? 'Group poll' : 'Poll'}
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className={`flex max-h-[90dvh] w-full max-w-md flex-col overflow-hidden rounded-t-[24px] border-t shadow-2xl sm:rounded-2xl sm:border ${sheetModalMotionClass(presence.isClosing, 'sm')} ${
          isLight
            ? 'border-slate-200 bg-white text-slate-900'
            : 'border-white/[0.08] bg-[#0f1114] text-zinc-100'
        }`}
      >
        <SheetGrabHandle breakpoint="sm" onDismiss={onClose} />
        <PollSheetBody
          key={bodyKey}
          mode={mode}
          initialIntent={initialIntent}
          roomId={roomId}
          group={group}
          userId={userId}
          admin={admin}
          busy={busy}
          onGroupAction={onGroupAction}
          onRefreshDirect={onRefreshDirect}
          onRefreshGroup={onRefreshGroup}
          confirm={confirm}
          isLight={isLight}
          onClose={onClose}
        />
      </div>
    </div>
  )
}
