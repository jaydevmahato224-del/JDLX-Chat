import assert from 'node:assert/strict'
import test from 'node:test'
import {
  computeFeedbackSummary,
  isFeedbackTicket,
  parseFeedbackTicket,
} from './feedbackParser.js'

test('isFeedbackTicket identifies in-app feedback tickets without catching plain grievances', () => {
  assert.equal(isFeedbackTicket({ subject: 'App Feedback · Love: Mast!', description: 'Feedback mood: Loved it (5/5)' }), true)
  assert.equal(isFeedbackTicket({ subject: 'Something else', description: 'Feedback mood: Good (4/5)\n\nNice app' }), true)
  assert.equal(isFeedbackTicket({ subject: 'Account login issue', description: 'Cannot sign in' }), false)
})

test('parseFeedbackTicket extracts mood, rating, topic, platform, and clean message', () => {
  const parsed = parseFeedbackTicket({
    id: 42,
    ticket_number: 'JDLX-270101-ABC123',
    category: 'bug',
    status: 'open',
    subject: 'App Feedback · Bug: Button stuck',
    description: 'Feedback mood: Buggy (2/5)\nTopic: Bug\nPlatform: Android app\n\nButton stuck after upload.',
  })
  assert.equal(parsed.feedback.rating, 2)
  assert.equal(parsed.feedback.mood?.label, 'Buggy')
  assert.equal(parsed.feedback.topic, 'Bug')
  assert.equal(parsed.feedback.platform, 'Android app')
  assert.equal(parsed.feedback.message, 'Button stuck after upload.')
  assert.equal(parsed.feedback.isBug, true)

  const summary = computeFeedbackSummary([
    parsed,
    parseFeedbackTicket({
      id: 43,
      category: 'other',
      status: 'resolved',
      subject: 'App Feedback · Compliment: Awesome',
      description: 'Feedback mood: Loved it (5/5)\nTopic: Compliment\n\nSmooth UI!',
    }),
  ])
  assert.equal(summary.total, 2)
  assert.equal(summary.openCount, 1)
  assert.equal(summary.bugCount, 1)
  assert.equal(summary.avgRating, '3.5')
})
