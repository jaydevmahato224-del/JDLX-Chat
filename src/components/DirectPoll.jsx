import { useEffect, useRef, useState } from 'react'
import { ChartNoAxesColumn, Check, ChevronRight, Plus, X } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import { decryptDirectPollPayload } from '../utils/directPoll'

const field = 'min-h-10 w-full min-w-0 rounded-xl border border-current/15 bg-transparent px-3 text-sm outline-none focus:border-amber-500'
const save = 'rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 disabled:opacity-50'
const row = 'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold hover:bg-amber-500/10 disabled:opacity-50'
const card = 'rounded-2xl border border-current/10 text-left text-xs'
const accent = 'font-bold text-amber-600 dark:text-amber-400'

function useExpired(until) {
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

function useDirectPoll(roomId) {
  const directPoll = useChatStore((s) => s.directPoll)
  useEffect(() => {
    if (roomId) useChatStore.getState().fetchDirectPoll(roomId).catch(() => {})
  }, [roomId])
  return directPoll && sameId(directPoll.roomId, roomId) ? directPoll.poll : null
}

/** Slim in-chat strip while a 1:1 poll is open (mirrors the group bar). */
export function DirectPollBar({ roomId, onPoll, light }) {
  const poll = useDirectPoll(roomId)
  const pollOver = useExpired(poll?.until)
  const voting = poll && !poll.closed && !pollOver
  if (!voting) return null
  return (
    <div className={'flex min-h-10 shrink-0 items-center gap-1 border-b border-current/10 px-3 text-xs ' +
      (light ? 'bg-white text-slate-800' : 'bg-[#13161a] text-zinc-100')}>
      <button type="button" className="flex shrink-0 items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1.5 font-semibold" onClick={onPoll}>
        <ChartNoAxesColumn size={16} className="text-amber-500" />
        {poll.mine == null ? 'Vote in poll' : 'View poll'}
        <ChevronRight size={13} />
      </button>
    </div>
  )
}

function DirectPollEditor({ roomId, onDone, busy, setBusy }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [hours, setHours] = useState(24)
  const [error, setError] = useState('')

  async function submit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const res = await useChatStore.getState().createDirectPoll(roomId, question, options, hours)
      if (res?.success) onDone()
      else setError(res?.error || 'Could not start this poll')
    } catch (err) {
      setError(err?.message || 'Could not start this poll')
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-2 px-3 pb-3">
      <input aria-label="Poll question" placeholder="Ask a question" className={field} maxLength={140} value={question} onChange={e => setQuestion(e.target.value)} />
      {options.map((answer, index) => (
        <div key={index} className="flex items-center gap-1">
          <input aria-label={'Option ' + (index + 1)} placeholder={'Option ' + (index + 1)} maxLength={60} className={field}
            value={answer} onChange={e => setOptions(options.map((value, i) => i === index ? e.target.value : value))} />
          {options.length > 2 && <button type="button" className="p-2" aria-label={'Remove option ' + (index + 1)}
            onClick={() => setOptions(options.filter((_, i) => i !== index))}><X size={16} /></button>}
        </div>
      ))}
      {options.length < 8 && <button type="button" className={'flex items-center gap-1 py-2 ' + accent}
        onClick={() => setOptions([...options, ''])}><Plus size={16} />Add option</button>}
      <div className="flex items-center justify-between gap-1">
        <label htmlFor="direct-poll-length">Voting ends in</label>
        <select id="direct-poll-length" className="rounded-lg border border-current/15 bg-transparent p-2" value={hours} onChange={e => setHours(Number(e.target.value))}>
          <option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option>
        </select>
      </div>
      <p className="text-[11px] leading-4 opacity-70">One vote each. You both see totals and your own vote. A new poll replaces the previous results.</p>
      {error && <p role="alert" className="text-rose-500">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <button type="button" disabled={busy} onClick={onDone} className="p-2">Cancel</button>
        <button type="submit" disabled={busy} className={save}>{busy ? 'Starting…' : 'Start poll'}</button>
      </div>
    </form>
  )
}

function DirectPollResults({ roomId, poll, userId, closed, confirm }) {
  const [decoded, setDecoded] = useState()
  const [busy, setBusy] = useState(false)
  const size = poll.counts.length
  const payload = poll.payload

  useEffect(() => {
    let live = true
    const state = useChatStore.getState()
    const conv = (sameId(state.activeRoomId, roomId) ? state.activeConversation : null)
      || (state.conversations || []).find((c) => sameId(c.id, roomId))
    decryptDirectPollPayload(payload, {
      roomId,
      conv,
      identity: state.identityKeypair,
      identityNeedsPassphrase: Boolean(state.identityNeedsPassphrase),
    }).then((value) => { if (live) setDecoded(value) })
    return () => { live = false }
  }, [roomId, payload, size])

  const total = poll.counts.reduce((a, b) => a + b, 0)
  const act = async (parts) => {
    if (busy) return
    setBusy(true)
    try {
      if (parts === 'close') await useChatStore.getState().closeDirectPoll()
      else await useChatStore.getState().voteDirectPoll(parts)
    } finally {
      setBusy(false)
    }
  }
  const vote = (choice) => act(choice)

  return (
    <div className="space-y-2 px-3 pb-3">
      <h4 className="break-words text-sm font-bold">{decoded ? decoded.question : decoded === null ? 'Unable to open this poll' : 'Opening poll…'}</h4>
      {decoded?.options.map((answer, i) => {
        const selected = i === poll.mine
        const count = poll.counts[i]
        const pct = total ? Math.round(count / total * 100) : 0
        return (
          <button key={i} type="button" disabled={busy || closed} aria-pressed={selected}
            onClick={() => vote(selected ? null : i)}
            className={'relative flex min-h-11 w-full items-center gap-2 overflow-hidden rounded-xl border px-3 py-2 text-left ' +
              (selected ? 'border-amber-500' : 'border-current/15')}>
            <span aria-hidden="true" style={{ width: pct + '%' }} className="absolute inset-y-0 left-0 bg-amber-500/15 transition-[width] motion-reduce:transition-none" />
            <span className={'relative flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ' +
              (selected ? 'border-amber-400 bg-amber-400 text-black' : 'border-current/40')}>{selected && <Check size={12} />}</span>
            <span className="relative min-w-0 flex-1 break-words font-semibold">{answer}</span>
            <span className="relative shrink-0 tabular-nums">{count} · {pct}%</span>
          </button>
        )
      })}
      <p className="text-[11px] opacity-75">{total} {total === 1 ? 'vote' : 'votes'} · {closed ? 'Poll closed' :
        'Closes ' + new Date(poll.until * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
      {!closed && <div className="flex justify-between gap-2">
        {poll.mine != null && <button type="button" disabled={busy} className="py-2 font-semibold" onClick={() => vote(null)}>Withdraw vote</button>}
        {sameId(poll.creator_id, userId) && <button type="button" className="ml-auto py-2 font-bold text-rose-500" disabled={busy}
          onClick={() => confirm({ title: 'End voting?', message: 'Everyone can still see the results until the next poll.',
            confirmLabel: 'End poll', destructive: true, onConfirm: () => act('close') })}>End poll</button>}
      </div>}
    </div>
  )
}

/** Poll section for direct chats in the contact-info modal. */
export function DirectPollSection({ roomId, focusPoll, confirm }) {
  const poll = useDirectPoll(roomId)
  const userId = useChatStore((s) => s.chatUser?.id)
  const expired = useExpired(poll?.until)
  const closed = Boolean(poll?.closed || expired)
  const canCreate = !poll || closed
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const pollRef = useRef(null)

  useEffect(() => {
    if (focusPoll && canCreate) setCreating(true)
  }, [focusPoll, canCreate])

  useEffect(() => {
    if (!canCreate) setCreating(false)
  }, [canCreate])

  if (!poll && !canCreate) return null

  return (
    <section className={card} ref={pollRef}>
      <div className={row}>
        <ChartNoAxesColumn size={17} className="text-amber-500" />Poll
        {canCreate && !creating && <button type="button" onClick={() => setCreating(true)} className={'ml-auto flex items-center gap-1 py-1 ' + accent}><Plus size={15} />New poll</button>}
      </div>
      {creating && canCreate
        ? <DirectPollEditor roomId={roomId} busy={busy} setBusy={setBusy} onDone={() => setCreating(false)} />
        : poll && <DirectPollResults key={poll.id} roomId={roomId} poll={poll} userId={userId} closed={closed} confirm={confirm} />}
    </section>
  )
}
