import { useEffect, useState } from 'react'
import { ChartNoAxesColumn, ChevronRight, Plus } from 'lucide-react'
import { useChatStore } from '../store/useChatStore'
import { sameId } from '../utils/ids'
import { decryptDirectPollPayload } from '../utils/directPoll'
import { PollEditorForm, PollResultsList, usePollExpired } from './PollSheet'

const row = 'flex min-h-11 w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-xs font-semibold disabled:opacity-50'
const card = 'rounded-2xl border border-current/10 text-left text-xs'
const accent = 'font-bold text-amber-600 dark:text-amber-400'

function useDirectPoll(roomId) {
  const directPoll = useChatStore((s) => s.directPoll)
  useEffect(() => {
    if (roomId) useChatStore.getState().fetchDirectPoll(roomId).catch(() => {})
  }, [roomId])
  return directPoll && sameId(directPoll.roomId, roomId) ? directPoll.poll : null
}

function useDecryptedDirectPoll(roomId, poll) {
  const identityKeypair = useChatStore((s) => s.identityKeypair)
  const identityNeedsPassphrase = useChatStore((s) => Boolean(s.identityNeedsPassphrase))
  const activeConversation = useChatStore((s) => s.activeConversation)
  const conversations = useChatStore((s) => s.conversations)
  const [decoded, setDecoded] = useState()
  const payload = poll?.payload || null
  const size = poll?.counts?.length || 0

  useEffect(() => {
    if (!poll || !payload) {
      setDecoded(undefined)
      return undefined
    }
    let live = true
    const conv = (activeConversation && sameId(activeConversation.id, roomId) ? activeConversation : null)
      || (conversations || []).find((c) => sameId(c.id, roomId))
    decryptDirectPollPayload(payload, {
      roomId,
      conv,
      identity: identityKeypair,
      identityNeedsPassphrase,
    }).then((value) => { if (live) setDecoded(value) })
      .catch(() => { if (live) setDecoded(null) })
    return () => { live = false }
  }, [roomId, poll, payload, size, activeConversation, conversations, identityKeypair, identityNeedsPassphrase])

  return { decoded, identityNeedsPassphrase }
}

/** Slim in-chat strip while a 1:1 poll is open (mirrors the group bar). */
export function DirectPollBar({ roomId, onPoll, light }) {
  const poll = useDirectPoll(roomId)
  const pollOver = usePollExpired(poll?.until)
  const voting = Boolean(poll && !poll.closed && !pollOver)
  const { decoded } = useDecryptedDirectPoll(roomId, voting ? poll : null)
  if (!voting) return null
  const voted = poll.mine != null
  return (
    <div className={'flex min-h-10 shrink-0 items-center gap-2 border-b px-3 py-1.5 text-xs ' +
      (light ? 'border-slate-200/80 bg-white text-slate-800' : 'border-white/[0.06] bg-[#111419] text-zinc-100')}>
      <button
        type="button"
        onClick={onPoll}
        className={'flex w-full min-w-0 cursor-pointer items-center gap-2 rounded-xl px-2.5 py-1.5 text-left transition-colors ' +
          (light ? 'bg-[#f4f6f8] hover:bg-[#eaedf2]' : 'bg-white/[0.05] hover:bg-white/[0.09]')}
      >
        <ChartNoAxesColumn size={15} className={light ? 'shrink-0 text-teal-700' : 'shrink-0 text-teal-300'} />
        <span className="min-w-0 flex-1 truncate font-medium">
          {decoded?.question || (voted ? 'View poll' : 'Vote in poll')}
        </span>
        <span className={'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ' +
          (voted
            ? (light ? 'bg-slate-200 text-slate-700' : 'bg-white/[0.08] text-zinc-300')
            : (light ? 'bg-amber-100 text-amber-800' : 'bg-amber-400/15 text-amber-300'))}>
          {voted ? 'Voted' : 'Vote'}
        </span>
        <ChevronRight size={13} className="shrink-0 opacity-60" />
      </button>
    </div>
  )
}

/** Poll section for direct chats inside the 1:1 contact-info drawer. */
export function DirectPollSection({ roomId, focusPoll, confirm, isLight = false }) {
  const poll = useDirectPoll(roomId)
  const userId = useChatStore((s) => s.chatUser?.id)
  const expired = usePollExpired(poll?.until)
  const closed = Boolean(poll?.closed || expired)
  const canCreate = !poll || closed
  const [creating, setCreating] = useState(false)
  const [busy, setBusy] = useState(false)
  const [actionError, setActionError] = useState('')
  const { decoded, identityNeedsPassphrase } = useDecryptedDirectPoll(roomId, poll)

  useEffect(() => {
    if (focusPoll && canCreate) setCreating(true)
  }, [focusPoll, canCreate])

  useEffect(() => {
    if (!canCreate) setCreating(false)
  }, [canCreate])

  if (!poll && !canCreate) return null

  const handleVote = async (choice) => {
    if (busy || !poll) return
    setBusy(true)
    setActionError('')
    try {
      const res = await useChatStore.getState().voteDirectPoll(choice)
      if (!res?.success) setActionError(res?.error || 'Could not record your vote')
    } finally {
      setBusy(false)
    }
  }

  const handleClose = async () => {
    if (busy || !poll) return
    setBusy(true)
    setActionError('')
    try {
      const res = await useChatStore.getState().closeDirectPoll()
      if (!res?.success) setActionError(res?.error || 'Could not end this poll')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className={card}>
      <div className={row}>
        <ChartNoAxesColumn size={16} className={isLight ? 'text-teal-700' : 'text-teal-300'} />
        <span>Poll</span>
        {canCreate && !creating && (
          <button
            type="button"
            onClick={() => { setActionError(''); setCreating(true) }}
            className={'ml-auto flex cursor-pointer items-center gap-1 py-1 ' + accent}
          >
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
          onSubmit={({ question, options, hours }) =>
            useChatStore.getState().createDirectPoll(roomId, question, options, hours)
          }
        />
      ) : poll && (
        <PollResultsList
          key={poll.id}
          compact
          isLight={isLight}
          decoded={decoded}
          identityLocked={identityNeedsPassphrase}
          poll={poll}
          closed={closed}
          canClose={sameId(poll.creator_id, userId)}
          busy={busy}
          actionError={actionError}
          onVote={handleVote}
          onClosePoll={handleClose}
          confirm={confirm}
        />
      )}
    </section>
  )
}
