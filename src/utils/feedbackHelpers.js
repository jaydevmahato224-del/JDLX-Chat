/**
 * Pure helpers for the interactive in-app Feedback flow powered by JDLX Buddy.
 *
 * Strictly privacy-safe and aligned with POST /api/chat/support/tickets:
 * - Never includes credentials, chat content, contacts, keys, or user IDs.
 * - Maps user-friendly feedback topics onto the backend's exact
 *   `_CHAT_SUPPORT_CATEGORIES` enum so submissions persist cleanly.
 */

import { describeSendFailure } from './authSessionHelpers.js'

export const FEEDBACK_MIN_MESSAGE_LEN = 4
export const FEEDBACK_MAX_MESSAGE_LEN = 1200
export const BACKEND_MIN_DESC_LEN = 10
export const BACKEND_MAX_DESC_LEN = 5000
export const BACKEND_MAX_SUBJECT_LEN = 140

export const FEEDBACK_MOODS = Object.freeze([
  Object.freeze({
    id: 'loved',
    emoji: '🥰',
    label: 'Loved it',
    rating: 5,
    buddyState: 'love',
    expression: 'love',
    line: 'Aww! That made my day! What did you love most?',
  }),
  Object.freeze({
    id: 'good',
    emoji: '😊',
    label: 'Good',
    rating: 4,
    buddyState: 'greet',
    expression: 'happy',
    line: 'Yay! How can we make it even better?',
  }),
  Object.freeze({
    id: 'okay',
    emoji: '🙂',
    label: 'Okay',
    rating: 3,
    buddyState: 'think',
    expression: 'curious',
    line: 'Be honest — what could we improve?',
  }),
  Object.freeze({
    id: 'buggy',
    emoji: '😕',
    label: 'Buggy',
    rating: 2,
    buddyState: 'ouch',
    expression: 'ouch',
    line: 'Oops! Where did you hit a bug? We’ll fix it fast!',
  }),
  Object.freeze({
    id: 'upset',
    emoji: '😢',
    label: 'Needs work',
    rating: 1,
    buddyState: 'miss',
    expression: 'miss',
    line: 'Sorry about that! Tell us what went wrong — we’re listening.',
  }),
])

export const FEEDBACK_TOPICS = Object.freeze([
  Object.freeze({
    id: 'idea',
    label: 'Suggestion',
    backendCategory: 'other',
    subjectPrefix: 'App Feedback · Suggestion',
  }),
  Object.freeze({
    id: 'bug',
    label: 'Bug',
    backendCategory: 'bug',
    subjectPrefix: 'App Feedback · Bug',
  }),
  Object.freeze({
    id: 'messaging',
    label: 'Chats',
    backendCategory: 'messaging',
    subjectPrefix: 'App Feedback · Chats',
  }),
  Object.freeze({
    id: 'calls',
    label: 'Calls & Media',
    backendCategory: 'calls',
    subjectPrefix: 'App Feedback · Calls & Media',
  }),
  Object.freeze({
    id: 'design',
    label: 'Design / UX',
    backendCategory: 'other',
    subjectPrefix: 'App Feedback · Design',
  }),
  Object.freeze({
    id: 'love',
    label: 'Compliment',
    backendCategory: 'other',
    subjectPrefix: 'App Feedback · Compliment',
  }),
])

export const FEEDBACK_QUICK_CHIPS = Object.freeze({
  loved: Object.freeze(['Smooth UI', 'Cute Buddy', 'Fast chats', 'Love Vibe music']),
  good: Object.freeze(['More themes', 'Faster loading', 'Small polish needed']),
  okay: Object.freeze(['Confusing option', 'Needs speed boost', 'Design idea']),
  buggy: Object.freeze(['Freeze / lag', 'Button not working', 'Audio / call issue', 'Upload issue']),
  upset: Object.freeze(['Slow network errors', 'App feels heavy', 'Missing feature']),
})

export const FEEDBACK_BUDDY_LINES = Object.freeze({
  intro: Object.freeze([
    'Hey! How are you liking JDLX Chat? Pick a mood!',
    'Feedback time! You can grab and toss me too!',
  ]),
  tap: Object.freeze([
    'Boop! We read every single note!',
    'Hehe! You can toss me around too!',
    'Your ideas help make JDLX Chat even better!',
  ]),
  shake: Object.freeze([
    'Whoa, getting dizzy… write your note!',
    'I’m not a washing machine!',
  ]),
  fainted: Object.freeze([
    'Knocked out… send feedback to wake me up!',
    'Need a coffee… give me 2 seconds!',
  ]),
  typing: Object.freeze([
    'Ooh, keep going… I’m listening closely!',
    'Awesome! Every detail helps a lot.',
  ]),
  ready: Object.freeze([
    'Perfect! Go ahead and tap Send Feedback!',
    'Ready! I’ll deliver this straight to the team!',
  ]),
  sending: Object.freeze([
    'Sending this to the team…',
    'One second, flying your note over!',
  ]),
  sent: Object.freeze([
    'Woohoo! Delivered! Thank you so much!',
    'Thanks! Your feedback is saved!',
  ]),
  error: Object.freeze([
    'Oops! Couldn’t send just yet — tap Retry!',
    'Network hiccup, your note is still safe!',
  ]),
})

export function getFeedbackMoodById(id) {
  return FEEDBACK_MOODS.find((m) => m.id === id) || null
}

export function getFeedbackTopicById(id) {
  return FEEDBACK_TOPICS.find((t) => t.id === id) || FEEDBACK_TOPICS[0]
}

export function pickDefaultTopicForMood(moodId) {
  if (moodId === 'buggy') return 'bug'
  if (moodId === 'loved') return 'love'
  return 'idea'
}

export function pickFeedbackLine(poolKey, lastLine = '', rand = Math.random) {
  const pool = FEEDBACK_BUDDY_LINES[poolKey]
  if (!Array.isArray(pool) || pool.length === 0) return ''
  if (pool.length === 1) return pool[0]
  const choices = pool.filter((line) => line !== lastLine)
  const src = choices.length > 0 ? choices : pool
  return src[Math.floor(rand() * src.length) % src.length]
}

export function appendQuickChipText(currentText, chipText, maxLen = FEEDBACK_MAX_MESSAGE_LEN) {
  const base = String(currentText || '').trimEnd()
  const chip = String(chipText || '').trim()
  if (!chip) return base
  if (base.toLowerCase().includes(chip.toLowerCase())) return base
  const joined = base ? `${base}${base.endsWith('.') || base.endsWith(',') ? ' ' : ' · '}${chip}` : chip
  return joined.slice(0, maxLen)
}

export function validateFeedbackDraft({ moodId, message } = {}) {
  const mood = getFeedbackMoodById(moodId)
  if (!mood) {
    return { ok: false, field: 'mood', error: 'Please pick a mood first.' }
  }
  const cleanMsg = String(message || '').trim()
  if (cleanMsg.length < FEEDBACK_MIN_MESSAGE_LEN) {
    return {
      ok: false,
      field: 'message',
      error: `Please write at least ${FEEDBACK_MIN_MESSAGE_LEN} characters so we can understand your note.`,
    }
  }
  if (cleanMsg.length > FEEDBACK_MAX_MESSAGE_LEN) {
    return {
      ok: false,
      field: 'message',
      error: `Please keep it under ${FEEDBACK_MAX_MESSAGE_LEN} characters.`,
    }
  }
  return { ok: true, field: null, error: null }
}

/**
 * Builds the exact JSON payload accepted by `POST /api/chat/support/tickets`.
 * Only non-PII generic platform label is included (never IDs, chats, or tokens).
 */
export function buildFeedbackTicketPayload({
  moodId,
  topicId,
  message,
  deviceLabel = '',
} = {}) {
  const mood = getFeedbackMoodById(moodId) || FEEDBACK_MOODS[1]
  const topic = getFeedbackTopicById(topicId || pickDefaultTopicForMood(mood.id))
  const cleanMsg = String(message || '').trim().slice(0, FEEDBACK_MAX_MESSAGE_LEN)
  const cleanDevice = String(deviceLabel || '').trim().slice(0, 40)

  const snippet = cleanMsg.replace(/\s+/g, ' ').slice(0, 56)
  const rawSubject = snippet
    ? `${topic.subjectPrefix}: ${snippet}`
    : `${topic.subjectPrefix} (${mood.label})`
  const subject = rawSubject.slice(0, BACKEND_MAX_SUBJECT_LEN)

  const lines = [
    `Feedback mood: ${mood.label} (${mood.rating}/5)`,
    `Topic: ${topic.label}`,
  ]
  if (cleanDevice) lines.push(`Platform: ${cleanDevice}`)
  lines.push('', cleanMsg)

  let description = lines.join('\n')
  if (description.length < BACKEND_MIN_DESC_LEN) {
    description = `${description}\n(In-app feedback)`
  }
  description = description.slice(0, BACKEND_MAX_DESC_LEN)

  return {
    category: topic.backendCategory,
    subject,
    description,
    urgent: false,
  }
}

export function confirmedFeedbackTicket(response) {
  const ticket = response?.data
  if (response?.success !== true || !Number.isSafeInteger(ticket?.id) || ticket.id < 1
    || typeof ticket.ticket_number !== 'string' || !ticket.ticket_number.trim()) {
    throw Object.assign(new Error('Missing support ticket confirmation'), { unconfirmed: true })
  }
  return ticket
}

export function formatFeedbackError(err, { status = 0, isOffline = false, isTimeout = false } = {}) {
  if (err?.unconfirmed) return 'Could not confirm delivery. Check Help & Support before sending again.'
  const code = Number(status || err?.httpStatus || err?.status || 0)
  if (code === 429) {
    return 'You’ve sent a few feedback notes already. Please try again in a little while.'
  }
  if (code === 401) {
    return 'Your session expired. Please sign in again and resend your note.'
  }
  const friendly = describeSendFailure(err, { isOffline, isTimeout })
  return friendly.toast || 'Could not send feedback right now. Please tap Retry.'
}

// Lightweight confetti / heart / star particle physics for the Buddy stage.
const CONFETTI_COLORS = Object.freeze(['#facc15', '#fb7185', '#34d399', '#38bdf8', '#fde047', '#f59e0b'])

export function createFeedbackBurst(kind, originX, originY, count = 14, rand = Math.random) {
  const out = []
  for (let i = 0; i < count; i += 1) {
    const spread = kind === 'heart' ? Math.PI * 0.9 : Math.PI * 1.6
    const angle = -Math.PI / 2 + (rand() - 0.5) * spread
    const speed = kind === 'celebrate'
      ? 110 + rand() * 140
      : kind === 'heart'
        ? 55 + rand() * 65
        : 65 + rand() * 75
    out.push({
      id: `${Date.now()}-${i}-${Math.floor(rand() * 1e6)}`,
      kind: kind === 'celebrate' ? (i % 4 === 0 ? 'heart' : i % 3 === 0 ? 'star' : 'confetti') : kind,
      x: originX,
      y: originY,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - (kind === 'celebrate' ? 50 : 22),
      rot: rand() * 360,
      vRot: (rand() - 0.5) * 420,
      size: kind === 'celebrate' ? 5 + rand() * 4 : 6 + rand() * 3,
      life: 0,
      maxLife: kind === 'celebrate' ? 1.15 + rand() * 0.55 : 0.72 + rand() * 0.35,
      color: kind === 'heart' ? (i % 2 === 0 ? '#fb7185' : '#f43f5e') : CONFETTI_COLORS[i % CONFETTI_COLORS.length],
    })
  }
  return out
}

export function stepFeedbackParticles(particles, dt) {
  if (!Array.isArray(particles) || particles.length === 0) return []
  const next = []
  for (let i = 0; i < particles.length; i += 1) {
    const p = particles[i]
    const life = p.life + dt
    if (life >= p.maxLife) continue
    const gravity = p.kind === 'heart' ? -45 : p.kind === 'confetti' ? 320 : 120
    const drag = Math.exp(-2.1 * dt)
    const vx = p.vx * drag
    const vy = (p.vy + gravity * dt) * (p.kind === 'heart' ? Math.exp(-1.5 * dt) : 1)
    next.push({
      ...p,
      x: p.x + vx * dt,
      y: p.y + vy * dt,
      vx,
      vy,
      rot: p.rot + p.vRot * dt,
      life,
    })
  }
  return next
}
