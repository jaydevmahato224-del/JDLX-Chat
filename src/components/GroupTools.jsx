import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, ChartNoAxesColumn, Check, ChevronRight, Crown, Ellipsis, Pin, PinOff, Plus, Search, ShieldCheck, Star, Tag, UserMinus, Wallpaper, X } from 'lucide-react'
import { sameId } from '../utils/ids'
import { createGroupPoll, openGroupPoll } from '../utils/groupTools'
import { getMeaningfulMessageText } from '../utils/chatUiHelpers'

const field = 'min-h-10 w-full min-w-0 rounded-xl border border-current/15 bg-transparent px-3 text-sm outline-none focus:border-amber-500'
const save = 'rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 disabled:opacity-50'
const row = 'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold hover:bg-amber-500/10 disabled:opacity-50'
const card = 'rounded-2xl border border-current/10 text-left text-xs'
const accent = 'font-bold text-amber-600 dark:text-amber-400'

function useExpired(until) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    if (!until) return
    const remaining = until * 1000 - Date.now()
    if (remaining <= 0) {
      if (now < until * 1000) setNow(Date.now())
      return
    }
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, remaining + 100))
    return () => clearTimeout(timer)
  }, [until, now])
  return until && now >= until * 1000
}

export function GroupBar({ group, messages, admin, busy, onAction, onJump, onPoll, light }) {
  const pin = group.pin
  const poll = group.poll
  const pinOver = useExpired(pin?.until)
  const pollOver = useExpired(poll?.until)
  const voting = poll && !poll.closed && !pollOver
  const message = pin && messages.find(item => sameId(item.id, pin.id))
  const pinned = pin && !pinOver && !message?.deleted && message?.message_type !== 'deleted'
  if (!pinned && !voting) return null
  return (
    <div className={'flex min-h-10 shrink-0 items-center gap-1 border-b border-current/10 px-3 text-xs ' +
      (light ? 'bg-white text-slate-800' : 'bg-[#13161a] text-zinc-100')}>
      {pinned && <>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-2 text-left" onClick={() => onJump(pin.id)}>
          <Pin size={15} className="shrink-0 text-amber-500" />
          <span className="truncate border-l-2 border-amber-500 pl-2">
            {message && !message._locked && getMeaningfulMessageText(message) || 'Pinned message'}
          </span>
        </button>
        {admin && <button type="button" disabled={busy} className="p-2 opacity-75" aria-label="Unpin message"
          onClick={() => onAction({ action: 'unpin', message_id: pin.id })}><PinOff size={16} /></button>}
      </>}
      {voting && <button type="button" className="flex shrink-0 items-center gap-2 rounded-full bg-amber-500/15 px-3 py-1.5 font-semibold" onClick={onPoll}>
        <ChartNoAxesColumn size={16} className="text-amber-500" />{poll.mine == null ? 'Vote in poll' : 'View poll'} <ChevronRight size={13} />
      </button>}
    </div>
  )
}

function PollEditor({ group, onAction, busy, cancel }) {
  const [question, setQuestion] = useState('')
  const [options, setOptions] = useState(['', ''])
  const [hours, setHours] = useState(24)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  async function submit(e) {
    e.preventDefault()
    if (saving || busy) return
    setSaving(true)
    setError('')
    try {
      if (await onAction(await createGroupPoll(group, question, options, hours))) cancel()
    } catch (err) {
      setError(err.message || 'Could not prepare this poll')
    } finally {
      setSaving(false)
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
        <label htmlFor="poll-length">Voting ends in</label>
        <select id="poll-length" className="rounded-lg border border-current/15 bg-transparent p-2" value={hours} onChange={e => setHours(Number(e.target.value))}>
          <option value="1">1 hour</option><option value="24">24 hours</option><option value="168">7 days</option>
        </select>
      </div>
      <p className="text-[11px] leading-4 opacity-70">One vote per person. Members see totals and their own vote. A new poll replaces the previous results.</p>
      {error && <p role="alert" className="text-rose-500">{error}</p>}
      <div className="flex items-center justify-end gap-3">
        <button type="button" disabled={saving} onClick={cancel} className="p-2">Cancel</button>
        <button type="submit" disabled={busy || saving} className={save}>{saving ? 'Starting…' : 'Start poll'}</button>
      </div>
    </form>
  )
}

function PollResults({ group, userId, closed, admin, onAction, busy, confirm }) {
  const { poll } = group
  const [decoded, setDecoded] = useState()
  const roomId = group.id
  const secret = group.e2e_secret
  const size = poll.counts.length
  const payload = poll.payload
  useEffect(() => {
    let live = true
    openGroupPoll({ id: roomId, e2e_secret: secret, poll: { payload, counts: Array(size) } })
      .then(value => { if (live) setDecoded(value) })
    return () => { live = false }
  }, [roomId, secret, payload, size])
  const total = poll.counts.reduce((a, b) => a + b, 0)
  const vote = choice => onAction({ action: 'vote', poll_id: poll.id, choice })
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
        {(admin || sameId(poll.creator_id, userId)) && <button type="button" className="ml-auto py-2 font-bold text-rose-500" disabled={busy}
          onClick={() => confirm({ title: 'End voting?', message: 'Everyone can still see the results until the next poll.',
            confirmLabel: 'End poll', destructive: true, onConfirm: () => onAction({ action: 'close_poll', poll_id: poll.id }) })}>End poll</button>}
      </div>}
    </div>
  )
}

export function GroupTools({ group, userId, admin, busy, onAction, focusPoll, confirm, muted, shortcuts }) {
  const mine = group.members.find(member => sameId(userId, member.id))
  const [tag, setTag] = useState(null)
  const poll = group.poll
  const expired = useExpired(poll?.until)
  const closed = poll?.closed || expired
  const canCreate = (!group.only_admins_post || admin) && (!poll || closed)
  const [creating, setCreating] = useState(Boolean(focusPoll && canCreate))
  const pollRef = useRef(null)
  useEffect(() => {
    if (focusPoll) {
      const frame = requestAnimationFrame(() => pollRef.current?.scrollIntoView({ block: 'nearest' }))
      return () => cancelAnimationFrame(frame)
    }
  }, [focusPoll])
  useEffect(() => { if (!canCreate) setCreating(false) }, [canCreate])
  return (
    <>
      <div className="grid grid-cols-4 gap-1.5">
        {[[Search, 'Search'], [muted ? BellOff : Bell, muted ? 'Muted' : 'Mute'], [Wallpaper, 'Wallpaper'], [Star, 'Starred']].map(([Icon, label], i) =>
          <button key={label} type="button" className="flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl border border-current/10 text-[10px] font-bold hover:bg-amber-500/10"
            onClick={shortcuts[i]}><Icon size={18} className="text-amber-500" />{label}</button>
        )}
      </div>
      {mine && <section className={card}>
        <button type="button" className={row} onClick={() => setTag(tag === null ? mine.member_tag || '' : null)}>
          <Tag size={16} className="shrink-0 text-amber-500" />Your tag
          <span className="ml-auto min-w-0 truncate opacity-75">{mine.member_tag || 'Add your role'}</span><ChevronRight size={15} />
        </button>
        {tag !== null && <form className="space-y-2 px-3 pb-3" onSubmit={async e => {
          e.preventDefault()
          if (!busy && await onAction({ action: 'tag', tag: tag.trim() })) setTag(null)
        }}>
          <input className={field} value={tag} onChange={e => setTag(e.target.value)} maxLength={24} aria-label="Your group tag" placeholder="For example, Goalkeeper" />
          <div className="flex items-center justify-between gap-2">
            <span className="opacity-75">Visible in this group only</span>
            <button disabled={busy} type="submit" className={save}>{!tag.trim() && mine.member_tag ? 'Remove' : 'Save'}</button>
          </div>
        </form>}
      </section>}
      {(poll || canCreate) && <section className={card} ref={pollRef}>
        <div className={row}><ChartNoAxesColumn size={17} className="text-amber-500" />Group poll
          {canCreate && !creating && <button type="button" onClick={() => setCreating(true)} className={'ml-auto flex items-center gap-1 py-1 ' + accent}><Plus size={15} />New poll</button>}
        </div>
        {creating && canCreate ? <PollEditor group={group} onAction={onAction} busy={busy} cancel={() => setCreating(false)} /> :
          poll && <PollResults key={poll.id} group={group} userId={userId} admin={admin} busy={busy} closed={closed} onAction={onAction} confirm={confirm} />}
      </section>}
    </>
  )
}

export function GroupPersonSearch({ label, query, setQuery, admins, setAdmins, count }) {
  return (
    <div className="mb-2 flex items-center gap-2">
      <input type="search" value={query} onChange={e => setQuery(e.target.value)} aria-label={label} placeholder={label} className={field} />
      {setAdmins && <button type="button" aria-pressed={admins} onClick={() => setAdmins(!admins)}
        className={'min-h-10 rounded-xl border px-3 text-xs font-bold ' + (admins ? 'border-amber-500 bg-amber-500/15' : 'border-current/15')}>Admins</button>}
      {count && <span className="shrink-0 text-xs font-semibold tabular-nums opacity-75">{count}</span>}
    </div>
  )
}

export function MemberOptions({ member, owner, onRole, onRemove, onTransfer, busy }) {
  const [open, setOpen] = useState(false)
  const name = member.name || member.username || 'member'
  const admin = member.role === 'admin'
  return (
    <div className={open ? 'w-full' : ''}>
      <button type="button" aria-label={'Manage ' + name} aria-expanded={open} className="ml-auto flex min-h-10 min-w-10 items-center justify-center rounded-xl bg-current/5"
        onClick={() => setOpen(!open)}>{open ? <X size={16}/> : <Ellipsis size={18} />}</button>
      {open && <div className="mt-1 rounded-xl bg-current/5">
        <button type="button" className={row} disabled={busy} onClick={() => { setOpen(false); onRole(member) }}><ShieldCheck size={16} />{admin ? 'Remove admin rights' : 'Make admin'}</button>
        {owner && admin && <button type="button" className={row} disabled={busy} onClick={() => { setOpen(false); onTransfer(member) }}><Crown size={16} />Transfer ownership</button>}
        <button type="button" className={row + ' text-rose-500'} disabled={busy} onClick={() => { setOpen(false); onRemove(member) }}><UserMinus size={16} />Remove from group</button>
      </div>}
    </div>
  )
}
