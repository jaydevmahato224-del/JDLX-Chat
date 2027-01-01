/**
 * Pure parser & summary helpers for in-app Feedback tickets in Admin Panel.
 * Reads structured headers produced by `buildFeedbackTicketPayload` while
 * falling back gracefully for plain support messages matching "App Feedback".
 */

export const FEEDBACK_QUERY_PREFIX = 'App Feedback'

export const MOOD_META = Object.freeze({
  loved: { id: 'loved', emoji: '🥰', label: 'Loved it', rating: 5, badgeCls: 'border-rose-500/30 bg-rose-500/15 text-rose-300' },
  good: { id: 'good', emoji: '😊', label: 'Good', rating: 4, badgeCls: 'border-emerald-500/30 bg-emerald-500/15 text-emerald-300' },
  okay: { id: 'okay', emoji: '🙂', label: 'Okay', rating: 3, badgeCls: 'border-amber-500/30 bg-amber-500/15 text-amber-300' },
  buggy: { id: 'buggy', emoji: '😕', label: 'Buggy', rating: 2, badgeCls: 'border-orange-500/30 bg-orange-500/15 text-orange-300' },
  upset: { id: 'upset', emoji: '😢', label: 'Needs work', rating: 1, badgeCls: 'border-sky-500/30 bg-sky-500/15 text-sky-300' },
})

const MOOD_BY_RATING = Object.freeze({
  5: MOOD_META.loved,
  4: MOOD_META.good,
  3: MOOD_META.okay,
  2: MOOD_META.buggy,
  1: MOOD_META.upset,
})

const MOOD_LINE_RE = /^Feedback mood:\s*(.+?)\s*\((\d)\/5\)\s*$/i
const TOPIC_LINE_RE = /^Topic:\s*(.+?)\s*$/i
const PLATFORM_LINE_RE = /^Platform:\s*(.+?)\s*$/i
const SUBJECT_TOPIC_RE = /^App Feedback\s*·\s*([^:]+?)(?::\s*|$)/i

export function isFeedbackTicket(ticket) {
  if (!ticket) return false
  const subject = String(ticket.subject || '').trim()
  const desc = String(ticket.description || '').trim()
  return /^App Feedback\b/i.test(subject) || /^Feedback mood:/im.test(desc)
}

export function parseFeedbackTicket(ticket) {
  const rawDesc = String(ticket?.description || '')
  const lines = rawDesc.replace(/\r\n/g, '\n').split('\n')

  let mood = null
  let topic = ''
  let platform = ''
  let bodyStart = 0

  for (let i = 0; i < Math.min(lines.length, 6); i += 1) {
    const line = lines[i].trim()
    if (!line) {
      if (mood || topic || platform) {
        bodyStart = i + 1
        break
      }
      continue
    }
    const moodMatch = MOOD_LINE_RE.exec(line)
    if (moodMatch) {
      const rating = Number(moodMatch[2])
      mood = MOOD_BY_RATING[rating] || null
      bodyStart = i + 1
      continue
    }
    const topicMatch = TOPIC_LINE_RE.exec(line)
    if (topicMatch) {
      topic = topicMatch[1].trim()
      bodyStart = i + 1
      continue
    }
    const platformMatch = PLATFORM_LINE_RE.exec(line)
    if (platformMatch) {
      platform = platformMatch[1].trim()
      bodyStart = i + 1
      continue
    }
    break
  }

  if (!topic) {
    const subjectMatch = SUBJECT_TOPIC_RE.exec(String(ticket?.subject || ''))
    if (subjectMatch) topic = subjectMatch[1].trim()
  }
  if (!topic) {
    topic = ticket?.category === 'bug' ? 'Bug' : 'Suggestion'
  }

  const message = lines.slice(bodyStart).join('\n').trim() || rawDesc.trim()

  return {
    ...ticket,
    feedback: {
      mood,
      rating: mood?.rating ?? null,
      topic,
      platform: platform || null,
      message,
      isBug: ticket?.category === 'bug' || /^bug$/i.test(topic) || mood?.id === 'buggy',
    },
  }
}

export function computeFeedbackSummary(parsedTickets = []) {
  let openCount = 0
  let bugCount = 0
  let ratingSum = 0
  let ratingCount = 0

  for (let i = 0; i < parsedTickets.length; i += 1) {
    const item = parsedTickets[i]
    if (item?.status === 'open' || item?.status === 'in_progress') openCount += 1
    if (item?.feedback?.isBug) bugCount += 1
    if (Number.isFinite(item?.feedback?.rating)) {
      ratingSum += item.feedback.rating
      ratingCount += 1
    }
  }

  return {
    total: parsedTickets.length,
    openCount,
    bugCount,
    avgRating: ratingCount > 0 ? (ratingSum / ratingCount).toFixed(1) : null,
    ratingCount,
  }
}
