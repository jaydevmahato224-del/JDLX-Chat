import { openMusic } from '../vibe/socialStore'
import { useEffect, useRef, useState } from 'react'
import { ChevronRight, SmilePlus, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { useDialogA11y } from '../hooks/useDialogA11y'
import { useChatStore } from '../store/useChatStore'
import { checkinHandled, DAILY_MOODS } from '../utils/dailyMood'
import AvatarImage from './AvatarImage'
import MoodArt from './MoodArt'
import { captureMoodFlight } from '../utils/moodFlight'
import './moodCheckIn.css'

function MorningHeader({ user, onDismiss }) {
  const name = (user?.name || user?.full_name || user?.username || '').trim().split(/\s+/)[0] || 'there'
  const hidden = useChatStore(s => s.ghostSettings?.hide_online_status)
  return (
    <header className="mood-intro">
      <div className="mood-top">
        <div className="mood-pill">
          <SmilePlus aria-hidden="true" />
          <div><strong>SET MOOD</strong><span>Daily Check-in</span></div>
        </div>
        <button type="button" onClick={onDismiss}>Skip</button>
      </div>
      <div className="mood-avatar">
        <AvatarImage src={user?.profile_image || user?.avatar} fallback={name[0].toUpperCase()} />
        {!hidden && <i />}
      </div>
      <p className="mood-greeting">Good morning, {name}! 🌅</p>
      {user?.username && <p className="mood-handle">@{user.username}</p>}
      <h2 id="mood-heading" tabIndex={-1}>How are you feeling today?</h2>
      <p className="mood-subtitle">Your friends will see your mood in chat <span>•</span> Set for today</p>
    </header>
  )
}

export default function MoodCheckIn({ morning, closing, user, onDismiss, onClose, onAdvanced, onFlight }) {
  const dialog = useDialogA11y(!closing, onDismiss, '#mood-heading')
  const myMood = useChatStore(s => s.myMood)
  const checkin = useChatStore(s => s.moodCheckin)
  const saving = useChatStore(s => s.moodSaving)
  const [choice, setChoice] = useState('')
  const [inFlight, setInFlight] = useState(false)
  const closeTimer = useRef(null)
  useEffect(() => () => {
    clearTimeout(closeTimer.current)
    closeTimer.current = null
  }, [])

  // A check-in may also have completed on a second device while this was open.
  useEffect(() => {
    if (morning && !closing && !choice && !saving && checkinHandled(user?.id, checkin, myMood)) onClose()
  }, [morning, closing, choice, saving, checkin, myMood, user?.id, onClose])

  const choose = async (item, button) => {
    if (choice || closing || saving) return
    const store = useChatStore.getState()
    const flight = onFlight && item && captureMoodFlight(button.querySelector('.mood-art'), item)
    setChoice(item?.key || 'clear')
    const started = Date.now()
    const result = item ? store.saveMyMood({ mood_key: item.key, for_today: true }) : store.clearMyMood()
    if (flight) {
      setInFlight(true)
      onFlight(flight)
    }
    // Keep fast failures retryable in place. A slow connection cannot hold
    // the user in the picker while the optimistic save completes.
    closeTimer.current = window.setTimeout(onClose, flight ? 175 : 1200)
    const response = await result
    if (useChatStore.getState().chatUser?.id !== user?.id) return
    if (item ? response.success : response) {
      if (!flight && closeTimer.current !== null) {
        clearTimeout(closeTimer.current)
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
        const duration = reduced ? 0 : morning ? 440 : 230
        closeTimer.current = window.setTimeout(onClose, Math.max(0, duration - (Date.now() - started)))
      }
      if (item && useChatStore.getState().featureFlags.music_mood) openMusic('mood', { mood: response.mood })
      toast.success(item ? `Mood set to ${item.label}` : 'Mood cleared', { id: 'mood-feedback', duration: 1800, position: 'bottom-center' })
    } else {
      clearTimeout(closeTimer.current)
      if (flight) onFlight(current => current === flight ? null : current)
      setInFlight(false)
      setChoice('')
      toast.error(response?.error || 'Could not update mood. Please try again.', { id: 'mood-feedback' })
    }
  }

  return (
    <div
      className={`mood-overlay ${morning ? 'mood-morning' : 'mood-compact'}${closing ? ' mood-closing' : ''}`}
      onClick={morning ? undefined : onDismiss}
    >
      <div
        className="mood-layout" ref={dialog} tabIndex={-1} role="dialog" aria-modal="true"
        aria-labelledby="mood-heading" onClick={e => e.stopPropagation()}
      >
        {morning ? <MorningHeader user={user} onDismiss={onDismiss} /> : (
          <header className="mood-quick-header">
            <div>
              <h2 id="mood-heading" tabIndex={-1}>Set your mood</h2>
              <p>{myMood?.visibility === 'hidden' ? 'Only you' : myMood?.visibility === 'selected' ? 'Selected friends' : 'All friends'} • Until midnight</p>
            </div>
            <button type="button" aria-label="Close mood picker" onClick={onDismiss}><X size={20} /></button>
          </header>
        )}
        <div className="mood-options" data-chosen={choice || undefined} data-flying={inFlight || undefined}>
          {morning && <div aria-hidden="true" className="mood-particles"><i /><i /><i /><i /></div>}
          {DAILY_MOODS.map(item => (
            <button
              type="button" className={`mood-option mood-${item.key}`} key={item.key}
              disabled={Boolean(choice || saving)} data-picked={choice === item.key || undefined}
              aria-pressed={myMood?.mood_key === item.key}
              onClick={event => choose(item, event.currentTarget)}
            >
              <span className="mood-float">
                <span className="mood-orb">
                  <MoodArt mood={item.key} />
                  <strong>{item.label}</strong>
                  {morning && <span className="mood-hint">{item.hint}{item.extra && <><br />{item.extra}</>}</span>}
                </span>
              </span>
            </button>
          ))}
        </div>
        {morning ? (
          <button type="button" className="mood-skip" onClick={onDismiss}>Skip for now</button>
        ) : (
          <footer className="mood-quick-actions">
            <button type="button" onClick={() => choose(null)} disabled={!myMood || saving || Boolean(choice)}>
              <Trash2 size={15} /> Clear mood
            </button>
            <button type="button" onClick={onAdvanced} disabled={saving || Boolean(choice)}>
              Mood Connect <ChevronRight size={16} />
            </button>
          </footer>
        )}
      </div>
    </div>
  )
}
