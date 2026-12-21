import { useEffect, useRef, useState } from 'react'
import { Bell, BellOff, ChartNoAxesColumn, ChevronRight, Crown, Ellipsis, Pin, PinOff, Plus, Search, ShieldCheck, Star, Tag, UserMinus, Wallpaper, X } from 'lucide-react'
import { sameId } from '../utils/ids'
import { createGroupPoll, openGroupPoll } from '../utils/groupTools'
import { getMeaningfulMessageText } from '../utils/chatUiHelpers'
import { PollEditorForm, PollResultsList, usePollExpired } from './PollSheet'

const field = 'min-h-10 w-full min-w-0 rounded-xl border border-current/15 bg-transparent px-3 text-sm outline-none focus:border-amber-500'
const save = 'rounded-xl bg-amber-400 px-4 py-2.5 text-xs font-bold text-zinc-950 disabled:opacity-50'
const row = 'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold hover:bg-amber-500/10 disabled:opacity-50'
const card = 'rounded-2xl border border-current/10 text-left text-xs'
const accent = 'font-bold text-amber-600 dark:text-amber-400'

function useDecryptedGroupPoll(roomId, secret, poll) {
  const [decoded, setDecoded] = useState()
  const payload = poll?.payload || null
  const size = poll?.counts?.length || 0
  useEffect(() => {
    if (!poll || !payload) {
      setDecoded(undefined)
      return undefined
    }
    let live = true
    openGroupPoll({ id: roomId, e2e_secret: secret, poll: { payload, counts: Array(size) } })
      .then((value) => { if (live) setDecoded(value) })
      .catch(() => { if (live) setDecoded(null) })
    return () => { live = false }
  }, [roomId, secret, poll, payload, size])
  return decoded
}

export function GroupBar({ group, messages, admin, busy, onAction, onJump, onPoll, light }) {
  const pin = group.pin
  const poll = group.poll
  const pinOver = usePollExpired(pin?.until)
  const pollOver = usePollExpired(poll?.until)
  const voting = Boolean(poll && !poll.closed && !pollOver)
  const decodedPoll = useDecryptedGroupPoll(group.id, group.e2e_secret, voting ? poll : null)
  const message = pin && messages.find(item => sameId(item.id, pin.id))
  const pinned = pin && !pinOver && !message?.deleted && message?.message_type !== 'deleted'
  if (!pinned && !voting) return null
  const voted = Boolean(voting && poll.mine != null)
  return (
    <div className={'flex min-h-10 shrink-0 items-center gap-1.5 border-b px-3 py-1 text-xs ' +
      (light ? 'border-slate-200/80 bg-white text-slate-800' : 'border-white/[0.06] bg-[#111419] text-zinc-100')}>
      {pinned && <>
        <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1.5 text-left" onClick={() => onJump(pin.id)}>
          <Pin size={15} className="shrink-0 text-amber-500" />
          <span className="truncate border-l-2 border-amber-500 pl-2">
            {message && !message._locked && getMeaningfulMessageText(message) || 'Pinned message'}
          </span>
        </button>
        {admin && <button type="button" disabled={busy} className="p-2 opacity-75" aria-label="Unpin message"
          onClick={() => onAction({ action: 'unpin', message_id: pin.id })}><PinOff size={16} /></button>}
      </>}
      {voting && (
        <button
          type="button"
          onClick={onPoll}
          className={'flex min-w-0 cursor-pointer items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-left transition-colors ' +
            (pinned ? 'max-w-[52%] shrink-0 ' : 'w-full flex-1 ') +
            (light ? 'bg-[#f4f6f8] hover:bg-[#eaedf2]' : 'bg-white/[0.05] hover:bg-white/[0.09]')}
        >
          <ChartNoAxesColumn size={15} className={light ? 'shrink-0 text-teal-700' : 'shrink-0 text-teal-300'} />
          <span className="min-w-0 flex-1 truncate font-medium">
            {decodedPoll?.question || (voted ? 'View poll' : 'Vote in poll')}
          </span>
          <span className={'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ' +
            (voted
              ? (light ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.08] text-zinc-300')
              : (light ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-amber-300'))}>
            {voted ? 'Voted' : 'Vote'}
          </span>
          <ChevronRight size={13} className="shrink-0 opacity-60" />
        </button>
      )}
    </div>
  )
}

export function GroupTools({ group, userId, admin, busy, onAction, focusPoll, confirm, muted, shortcuts, isLight = false }) {
  const mine = group.members.find(member => sameId(userId, member.id))
  const [tag, setTag] = useState(null)
  const poll = group.poll
  const expired = usePollExpired(poll?.until)
  const closed = Boolean(poll?.closed || expired)
  const canCreate = (!group.only_admins_post || admin) && (!poll || closed)
  const [creating, setCreating] = useState(Boolean(focusPoll && canCreate))
  const pollRef = useRef(null)
  const decodedPoll = useDecryptedGroupPoll(group.id, group.e2e_secret, poll)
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
      {(poll || canCreate) && (
        <section className={card} ref={pollRef}>
          <div className={row}>
            <ChartNoAxesColumn size={16} className={isLight ? 'text-teal-700' : 'text-teal-300'} />
            <span>Group poll</span>
            {canCreate && !creating && (
              <button type="button" onClick={() => setCreating(true)} className={'ml-auto flex cursor-pointer items-center gap-1 py-1 ' + accent}>
                <Plus size={15} />New poll
              </button>
            )}
          </div>
          {creating && canCreate ? (
            <PollEditorForm
              compact
              isLight={isLight}
              busy={busy}
              hasPreviousPoll={Boolean(poll)}
              submitLabel="Start poll"
              onSuccess={() => setCreating(false)}
              onCancel={() => setCreating(false)}
              onSubmit={async ({ question, options, hours }) =>
                onAction(await createGroupPoll(group, question, options, hours))
              }
            />
          ) : poll && (
            <PollResultsList
              key={poll.id}
              compact
              isLight={isLight}
              decoded={decodedPoll}
              poll={poll}
              closed={closed}
              canClose={Boolean(admin || sameId(poll.creator_id, userId))}
              busy={busy}
              onVote={(choice) => onAction({ action: 'vote', poll_id: poll.id, choice })}
              onClosePoll={() => onAction({ action: 'close_poll', poll_id: poll.id })}
              confirm={confirm}
            />
          )}
        </section>
      )}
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
