import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BACKEND_MAX_DESC_LEN,
  BACKEND_MAX_SUBJECT_LEN,
  BACKEND_MIN_DESC_LEN,
  FEEDBACK_MAX_MESSAGE_LEN,
  FEEDBACK_MOODS,
  FEEDBACK_TOPICS,
  appendQuickChipText,
  buildFeedbackTicketPayload,
  confirmedFeedbackTicket,
  createFeedbackBurst,
  formatFeedbackError,
  pickDefaultTopicForMood,
  pickFeedbackLine,
  stepFeedbackParticles,
  validateFeedbackDraft,
} from './feedbackHelpers.js'

test('feedback requires a confirmed ticket before clearing the note or opening Support', () => {
  const data = { id: 42, ticket_number: 'T-42' }
  assert.equal(confirmedFeedbackTicket({ success: true, data }), data)
  for (const reply of [null, {}, { success: false, data }, { success: true, data: { id: 42 } },
    { success: true, data: { ...data, id: 0 } }, { success: true, data: { ...data, ticket_number: ' ' } }]) {
    assert.throws(() => confirmedFeedbackTicket(reply), error => /Check Help & Support/.test(formatFeedbackError(error)))
  }
})

const VALID_BACKEND_CATEGORIES = new Set([
  'account', 'security', 'harassment', 'messaging', 'calls', 'bug', 'other',
])

test('every feedback topic maps to a valid backend support category', () => {
  for (const topic of FEEDBACK_TOPICS) {
    assert.ok(VALID_BACKEND_CATEGORIES.has(topic.backendCategory), `Invalid category for ${topic.id}`)
  }
  assert.equal(pickDefaultTopicForMood('buggy'), 'bug')
  assert.equal(pickDefaultTopicForMood('loved'), 'love')
  assert.equal(pickDefaultTopicForMood('okay'), 'idea')
  assert.equal(FEEDBACK_MOODS.length, 5)
})

test('validateFeedbackDraft checks mood and message bounds cleanly', () => {
  assert.equal(validateFeedbackDraft({ moodId: null, message: 'Great app!' }).ok, false)
  assert.equal(validateFeedbackDraft({ moodId: 'loved', message: 'hi' }).ok, false)
  assert.equal(validateFeedbackDraft({ moodId: 'loved', message: 'a'.repeat(FEEDBACK_MAX_MESSAGE_LEN + 1) }).ok, false)
  assert.equal(validateFeedbackDraft({ moodId: 'loved', message: 'Love Buddy!' }).ok, true)
})

test('buildFeedbackTicketPayload respects backend length rules and includes no PII', () => {
  const shortPayload = buildFeedbackTicketPayload({
    moodId: 'loved',
    topicId: 'love',
    message: 'Mast!',
    deviceLabel: 'Web browser',
  })
  assert.equal(shortPayload.category, 'other')
  assert.equal(shortPayload.urgent, false)
  assert.ok(shortPayload.subject.length >= 3 && shortPayload.subject.length <= BACKEND_MAX_SUBJECT_LEN)
  assert.ok(shortPayload.description.length >= BACKEND_MIN_DESC_LEN && shortPayload.description.length <= BACKEND_MAX_DESC_LEN)
  assert.match(shortPayload.description, /Loved it \(5\/5\)/)
  assert.match(shortPayload.description, /Platform: Web browser/)

  const longPayload = buildFeedbackTicketPayload({
    moodId: 'buggy',
    topicId: 'bug',
    message: 'x'.repeat(2000),
  })
  assert.equal(longPayload.category, 'bug')
  assert.ok(longPayload.subject.length <= BACKEND_MAX_SUBJECT_LEN)
  assert.ok(longPayload.description.length <= BACKEND_MAX_DESC_LEN)
})

test('quick chip appending avoids duplicates and respects max length', () => {
  assert.equal(appendQuickChipText('', 'Smooth UI'), 'Smooth UI')
  assert.equal(appendQuickChipText('Smooth UI', 'smooth ui'), 'Smooth UI')
  assert.equal(appendQuickChipText('Love it', 'Cute Buddy'), 'Love it · Cute Buddy')
  assert.equal(appendQuickChipText('a'.repeat(FEEDBACK_MAX_MESSAGE_LEN), 'Extra').length, FEEDBACK_MAX_MESSAGE_LEN)
})

test('formatFeedbackError turns rate limit, offline, and raw fetch errors into friendly text', () => {
  assert.match(formatFeedbackError(new Error('Too many'), { status: 429 }), /try again/i)
  assert.match(formatFeedbackError(new Error('401'), { status: 401 }), /sign in/i)
  const offline = formatFeedbackError(new TypeError('Failed to fetch (jdlx-chat-production.up.railway.app)'), { isOffline: true })
  assert.match(offline, /no internet/i)
  assert.doesNotMatch(offline, /railway\.app|failed to fetch/i)
  const flaky = formatFeedbackError(new TypeError('Failed to fetch (jdlx-chat-production.up.railway.app)'))
  assert.match(flaky, /slow|reach the server/i)
  assert.doesNotMatch(flaky, /railway\.app|failed to fetch/i)
})

test('feedback buddy line picker and particle physics step cleanly and expire', () => {
  const first = pickFeedbackLine('tap', '')
  const second = pickFeedbackLine('tap', first)
  assert.ok(first && second && first !== second)

  const burst = createFeedbackBurst('celebrate', 100, 60, 12, () => 0.42)
  assert.equal(burst.length, 12)
  const stepped = stepFeedbackParticles(burst, 0.05)
  assert.equal(stepped.length, 12)
  assert.ok(stepped[0].y !== burst[0].y)
  const expired = stepFeedbackParticles(burst, 5)
  assert.equal(expired.length, 0)
})
