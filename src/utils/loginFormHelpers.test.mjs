import assert from 'node:assert/strict'
import test from 'node:test'
import {
  buildUsernameCandidates,
  formatIndianPhone,
  GENDER_OPTIONS,
  getEmailValidationError,
  getIdentifierType,
  getPasswordPolicyError,
  getPasswordRequirements,
  getPasswordStrength,
  getSignupBuddyGuide,
  getSignupStepForError,
  getUsernameValidationError,
  isReservedOrEmailProviderUsername,
  joinFullName,
  normalizeIndianPhoneDigits,
  SIGNUP_STEPS,
  splitFullName,
} from './loginFormHelpers.js'

test('getPasswordPolicyError and getPasswordRequirements enforce 8+ mixed-case + number policy', () => {
  assert.equal(getPasswordPolicyError('short'), 'Password must be at least 8 characters long.')
  assert.equal(getPasswordPolicyError('lowercase123'), 'Password must include at least one uppercase letter.')
  assert.equal(getPasswordPolicyError('UPPERCASE123'), 'Password must include at least one lowercase letter.')
  assert.equal(getPasswordPolicyError('UpperLowerOnly'), 'Password must include at least one number.')
  assert.equal(getPasswordPolicyError('ValidPass1'), null)

  assert.deepEqual(getPasswordRequirements('ValidPass1!'), {
    minLength: true,
    hasUpper: true,
    hasLower: true,
    hasNumber: true,
  })
  assert.equal(getPasswordStrength('ValidPass1!').score, 4)
  assert.equal(getPasswordStrength('').score, 0)
})

test('normalizeIndianPhoneDigits and formatIndianPhone handle leading 0 and +91 cleanly', () => {
  assert.equal(normalizeIndianPhoneDigits('09876543210'), '9876543210')
  assert.equal(normalizeIndianPhoneDigits('0091 98765 43210'), '9876543210')
  assert.equal(normalizeIndianPhoneDigits('9198765432'), '9198765432')
  assert.equal(normalizeIndianPhoneDigits('+91 98765 43210'), '9876543210')
  assert.equal(normalizeIndianPhoneDigits('98765432101234'), '9876543210')
  assert.equal(formatIndianPhone('9876543210'), '98765 43210')
  assert.equal(formatIndianPhone('98765'), '98765')
})

test('the meter never approves an invalid password even when it contains punctuation', () => {
  for (const password of ['lowercase1!', 'UPPERCASE1!', 'Numberless!', 'Aa1!xy', 'Aa1!xy🙂']) {
    const meter = getPasswordStrength(password)
    assert.ok(meter.score < 3)
    assert.equal(meter.hint, getPasswordPolicyError(password))
  }
  assert.equal(getPasswordStrength('Example1').score, 3)
  assert.equal(getPasswordPolicyError('Example१'), null)
})

test('getIdentifierType distinguishes email, Indian mobile, and username handles', () => {
  assert.equal(getIdentifierType('alice@example.com')?.kind, 'email')
  assert.equal(getIdentifierType('9876543210')?.kind, 'phone')
  assert.equal(getIdentifierType('+91 98765 43210')?.kind, 'phone')
  assert.equal(getIdentifierType('0091-98765-43210')?.kind, 'phone')
  assert.equal(getIdentifierType('09876543210')?.kind, 'phone')
  assert.equal(getIdentifierType('@demo9876543210')?.kind, 'username')
  assert.equal(getIdentifierType('demo9876543210')?.kind, 'username')
  assert.equal(getIdentifierType('12345'), null)
  assert.equal(getIdentifierType('@'), null)
  assert.equal(getIdentifierType('@jaydev_01')?.kind, 'username')
  assert.equal(getIdentifierType('jaydev')?.kind, 'username')
  assert.equal(getIdentifierType('ab'), null)
  assert.equal(getIdentifierType(''), null)
})

test('GENDER_OPTIONS covers all supported registration options', () => {
  assert.deepEqual(
    GENDER_OPTIONS.map((o) => o.value),
    ['male', 'female', 'other', 'prefer_not_to_say']
  )
})

test('SIGNUP_STEPS follows low-friction progressive order', () => {
  assert.deepEqual(
    SIGNUP_STEPS.map((s) => s.id),
    ['name', 'username', 'dob', 'gender', 'contact', 'security']
  )
})

test('splitFullName and joinFullName round-trip cleanly', () => {
  assert.deepEqual(splitFullName('  Jaydev   Mahato  '), { firstName: 'Jaydev', lastName: 'Mahato' })
  assert.deepEqual(splitFullName('Jaydev Kumar Mahato'), { firstName: 'Jaydev', lastName: 'Kumar Mahato' })
  assert.deepEqual(splitFullName('Aarav'), { firstName: 'Aarav', lastName: '' })
  assert.deepEqual(splitFullName('   '), { firstName: '', lastName: '' })
  assert.equal(joinFullName('Jaydev', 'Mahato'), 'Jaydev Mahato')
  assert.equal(joinFullName('  Aarav ', '  '), 'Aarav')
})

test('buildUsernameCandidates generates valid unique handles derived from name', () => {
  const candidates = buildUsernameCandidates('Jaydev', 'Mahato', {
    extraSeeds: ['42', '108', '777'],
    count: 6,
  })
  assert.equal(candidates.length, 6)
  assert.equal(new Set(candidates).size, 6)
  assert.equal(candidates[0], 'jaydev_mahato')
  assert.equal(candidates[1], 'jaydevmahato')
  assert.equal(candidates[2], 'jaydev_m')
  for (const c of candidates) {
    assert.equal(getUsernameValidationError(c), null, `candidate ${c} should be valid`)
    assert.equal(isReservedOrEmailProviderUsername(c), false)
  }

  // Filters out email provider words and falls back cleanly for non-Latin names.
  const safeFromEmail = buildUsernameCandidates('ज़यदेव', '', {
    email: 'gmailuser@gmail.com',
    extraSeeds: ['25', '309'],
    count: 4,
  })
  assert.ok(safeFromEmail.length >= 2)
  for (const c of safeFromEmail) {
    assert.equal(getUsernameValidationError(c), null, `fallback ${c} should be valid`)
    assert.equal(isReservedOrEmailProviderUsername(c), false)
  }

  // Very long names stay strictly <= 30 chars even with numeric suffixes.
  const longCandidates = buildUsernameCandidates('AlexandriaSuperLongFirstName', 'EvenLongerFamilySurnameHere', {
    extraSeeds: ['9876', '432'],
    count: 6,
  })
  for (const c of longCandidates) {
    assert.ok(c.length >= 3 && c.length <= 30, `length out of range for ${c}`)
    assert.equal(getUsernameValidationError(c), null)
  }
})

test('email/username validation and error-to-step routing stay aligned with backend', () => {
  assert.equal(getEmailValidationError('user@example.com'), null)
  assert.equal(getEmailValidationError('First.Last+tag@Gmail.com'), null)
  for (const email of ['.+tag@gmail.com', '...@googlemail.com', 'user@example.12', 'u@bad_domain.com']) {
    assert.ok(getEmailValidationError(email))
    assert.equal(getIdentifierType(email), null)
  }
  assert.ok(getEmailValidationError('not-an-email'))
  assert.equal(getUsernameValidationError('jdlx_team'), 'This username is reserved for JDLX Chat Team.')
  assert.ok(getUsernameValidationError('my_gmail_acc'))
  assert.ok(getUsernameValidationError('123456'))
  assert.equal(getUsernameValidationError('jaydev_01'), null)

  assert.equal(getSignupStepForError('Please enter your full name (at least 2 characters).'), 0)
  assert.equal(getSignupStepForError("Username '@jaydev' is already taken."), 1)
  assert.equal(getSignupStepForError('Children under 13 cannot create or use a JDLX Chat account.'), 2)
  assert.equal(getSignupStepForError('Users aged 13–17 need permission and supervision from a parent or guardian.'), 2)
  assert.equal(getSignupStepForError('Please select a valid gender.'), 3)
  assert.equal(getSignupStepForError('An Official Chat account already exists with this mobile number.'), 4)
  assert.equal(getSignupStepForError('An account with this email already exists.'), 4)
  assert.equal(getSignupStepForError('Password must include at least one uppercase letter.'), 5)
  assert.equal(getSignupStepForError('Please accept the Terms & Conditions to create an account.'), 5)
  assert.equal(getSignupStepForError('Too many registration attempts.'), null)
})

test('getSignupBuddyGuide produces empathetic state-aware hints without leaking sensitive fields', () => {
  const nameReady = getSignupBuddyGuide({ stepId: 'name', firstName: 'Jaydev', fullNameValid: true })
  assert.equal(nameReady.state, 'celebrate')
  assert.match(nameReady.message, /Jaydev/)

  const checking = getSignupBuddyGuide({ stepId: 'username', firstName: 'Jaydev', autoSuggesting: true })
  assert.equal(checking.state, 'search')

  const available = getSignupBuddyGuide({
    stepId: 'username',
    usernameStatus: { checking: false, available: true, message: '@jaydev is available!' },
  })
  assert.equal(available.tone, 'success')

  const contact = getSignupBuddyGuide({
    stepId: 'contact',
    email: 'secret@example.com',
    phone: '98765',
  })
  assert.doesNotMatch(contact.message, /secret@example\.com|98765/)
  assert.match(contact.message, /5 digit/)

  const pwWeak = getSignupBuddyGuide({ stepId: 'security', password: 'password123' })
  assert.equal(pwWeak.tone, 'warn')
  assert.doesNotMatch(pwWeak.message, /password123/)

  const ready = getSignupBuddyGuide({
    stepId: 'security',
    firstName: 'Jaydev',
    password: 'StrongPass1',
    termsAgreed: true,
  })
  assert.equal(ready.state, 'love')
  assert.match(ready.message, /Create account/)
})
