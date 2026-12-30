import assert from 'node:assert/strict'
import test from 'node:test'
import {
  formatIndianPhone,
  GENDER_OPTIONS,
  getIdentifierType,
  getPasswordPolicyError,
  getPasswordRequirements,
  getPasswordStrength,
  normalizeIndianPhoneDigits,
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
