import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DOB_PROMPT_SNOOZE_MS,
  calculateAgeFromDob,
  clearDobSetupPromptSnooze,
  createBalloonSet,
  createConfettiBurst,
  formatBirthdayCountdown,
  formatDobDisplay,
  formatDobIso,
  formatOrdinal,
  getDaysUntilNextBirthday,
  isBirthdayToday,
  markBirthdayWished,
  parseDobParts,
  shouldShowBirthdayWish,
  shouldShowDobSetupPrompt,
  snoozeDobSetupPrompt,
  stepBalloons,
  stepBirthdayParticles,
  validateSignupDob,
} from './birthdayWish.js'

test('formatDobIso and parseDobParts reject invalid calendar dates', () => {
  assert.equal(formatDobIso('2001', '8', '15'), '2001-08-15')
  assert.equal(formatDobIso('2000', '2', '29'), '2000-02-29')
  assert.equal(formatDobIso('2001', '2', '29'), '')
  assert.equal(formatDobIso('2001', '4', '31'), '')
  assert.equal(formatDobIso('99', '1', '1'), '')
  assert.deepEqual(parseDobParts('2001-08-15'), { year: '2001', month: '08', day: '15' })
  assert.equal(formatDobDisplay('2001-08-15'), '15 Aug 2001')
})

test('validateSignupDob enforces under-13 block, 13-17 parent permission, and 18+ clean pass', () => {
  const today = new Date(2026, 11, 31) // 31 Dec 2026

  // Turns 13 tomorrow -> still 12 -> blocked
  const age12 = validateSignupDob('2014-01-01', today)
  assert.equal(age12.valid, false)
  assert.equal(age12.blockedUnder13, true)
  assert.equal(age12.age, 12)

  // Turns 13 today -> allowed with parent permission
  const age13 = validateSignupDob('2013-12-31', today)
  assert.equal(age13.valid, true)
  assert.equal(age13.age, 13)
  assert.equal(age13.requiresParentPermission, true)
  assert.equal(age13.blockedUnder13, false)

  // 17 years old -> allowed with parent permission
  const age17 = validateSignupDob('2009-01-15', today)
  assert.equal(age17.valid, true)
  assert.equal(age17.requiresParentPermission, true)

  // 18+ -> clean pass, no parent permission needed
  const age18 = validateSignupDob('2008-12-31', today)
  assert.equal(age18.valid, true)
  assert.equal(age18.age, 18)
  assert.equal(age18.requiresParentPermission, false)

  // Future date rejected
  assert.equal(validateSignupDob('2027-01-01', today).valid, false)
  assert.equal(calculateAgeFromDob('2027-01-01', today), null)
})

test('birthday detection handles exact matches, leap days, and once-per-year storage gating', () => {
  assert.deepEqual(isBirthdayToday('2001-12-31', new Date(2026, 11, 31)), {
    isBirthday: true,
    isLeapDayFallback: false,
  })
  assert.deepEqual(isBirthdayToday('2004-02-29', new Date(2026, 1, 28)), {
    isBirthday: true,
    isLeapDayFallback: true,
  })
  assert.deepEqual(isBirthdayToday('2004-02-29', new Date(2028, 1, 29)), {
    isBirthday: true,
    isLeapDayFallback: false,
  })
  const feb28 = new Date(2026, 1, 28)
  assert.equal(shouldShowBirthdayWish({ user: { id: 15, date_of_birth: '2004-02-29' }, today: feb28 }).age, 22)
  assert.equal(validateSignupDob('2008-02-29', feb28).requiresParentPermission, true)

  const mem = new Map()
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
  }
  const user = { id: 7, name: 'Jaydev Mahato', date_of_birth: '2005-12-31' }
  const first = shouldShowBirthdayWish({ user, today: new Date(2026, 11, 31), storage })
  assert.equal(first.show, true)
  assert.equal(first.age, 21)
  assert.equal(first.firstName, 'Jaydev')
  markBirthdayWished(user.id, first.year, storage)
  assert.equal(shouldShowBirthdayWish({ user, today: new Date(2026, 11, 31), storage }).show, false)
  assert.equal(shouldShowBirthdayWish({ user, today: new Date(2026, 11, 31), storage, replay: true }).show, true)
  assert.equal(shouldShowBirthdayWish({ user, today: new Date(2026, 11, 30), storage, replay: true }).show, false)
  assert.equal(shouldShowBirthdayWish({ user, today: new Date(2027, 11, 31), storage }).show, true)
})

test('setup waits for an explicit empty DOB and remembers dismissals when storage is blocked', () => {
  const storage = {
    getItem() { throw new Error('blocked') },
    setItem() { throw new Error('blocked') },
    removeItem() { throw new Error('blocked') },
  }
  const user = { id: 25 }
  const nowMs = 1_700_000_000_000
  const visible = () => shouldShowDobSetupPrompt({ user, storage, nowMs })
  assert.equal(visible(), false)
  user.date_of_birth = null
  assert.equal(visible(), true)
  snoozeDobSetupPrompt(user.id, nowMs, storage)
  assert.equal(visible(), false)
  assert.equal(shouldShowDobSetupPrompt({ user: { id: 26, date_of_birth: null }, storage, nowMs }), true)
  assert.equal(shouldShowDobSetupPrompt({ user, storage, nowMs: nowMs + DOB_PROMPT_SNOOZE_MS }), true)
  clearDobSetupPromptSnooze(user.id, storage)
  assert.equal(visible(), true)
})

test('formatOrdinal and physics particle steppers behave cleanly', () => {
  assert.equal(formatOrdinal(1), '1st')
  assert.equal(formatOrdinal(12), '12th')
  assert.equal(formatOrdinal(13), '13th')
  assert.equal(formatOrdinal(21), '21st')
  assert.equal(formatOrdinal(22), '22nd')
  assert.equal(formatOrdinal(23), '23rd')

  const confetti = createConfettiBurst({ originX: 100, originY: 300, count: 12, rand: () => 0.5 })
  assert.equal(confetti.length, 12)
  const initialY = confetti[0].y
  const afterStep = stepBirthdayParticles(confetti, 0.016, { height: 800 })
  assert.ok(afterStep[0].y < initialY, 'upward burst moves up before gravity pulls down')

  const balloons = createBalloonSet({ width: 390, height: 844, count: 5, rand: () => 0.5 })
  const by0 = balloons[0].y
  stepBalloons(balloons, 0.05, { width: 390, height: 844, time: 1, rand: () => 0.5 })
  assert.ok(balloons[0].y < by0, 'balloons float upward via buoyancy')
})

test('DOB setup prompt snooze and next-birthday countdown work cleanly', () => {
  const mem = new Map()
  const storage = {
    getItem: (k) => mem.get(k) ?? null,
    setItem: (k, v) => mem.set(k, v),
    removeItem: (k) => mem.delete(k),
  }
  const existingUser = { id: 12, name: 'Aarav', date_of_birth: null }
  const now = 1_700_000_000_000

  assert.equal(shouldShowDobSetupPrompt({ user: existingUser, nowMs: now, storage }), true)
  assert.equal(shouldShowDobSetupPrompt({ user: { ...existingUser, date_of_birth: '2000-05-10' }, nowMs: now, storage }), false)

  snoozeDobSetupPrompt(existingUser.id, now, storage)
  assert.equal(shouldShowDobSetupPrompt({ user: existingUser, nowMs: now + 1000, storage }), false)
  assert.equal(shouldShowDobSetupPrompt({ user: existingUser, nowMs: now + DOB_PROMPT_SNOOZE_MS + 1, storage }), true)

  clearDobSetupPromptSnooze(existingUser.id, storage)
  assert.equal(shouldShowDobSetupPrompt({ user: existingUser, nowMs: now + 1000, storage }), true)

  const today = new Date(2026, 11, 31)
  assert.equal(getDaysUntilNextBirthday('2001-12-31', today), 0)
  assert.equal(getDaysUntilNextBirthday('2001-01-01', today), 1)
  assert.equal(getDaysUntilNextBirthday('2001-01-10', today), 10)
  assert.equal(getDaysUntilNextBirthday('2004-02-29', new Date(2026, 1, 27)), 1)
  assert.equal(getDaysUntilNextBirthday('invalid', today), null)
  assert.equal(formatBirthdayCountdown(0), 'Today!')
  assert.equal(formatBirthdayCountdown(1), 'Tomorrow!')
  assert.equal(formatBirthdayCountdown(10), 'In 10 days')
})
