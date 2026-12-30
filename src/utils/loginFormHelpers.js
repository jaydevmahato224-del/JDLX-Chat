/**
 * Pure validation, formatting, and presentation helpers shared by ChatLogin.
 * Keeps password policy and phone/identifier normalization consistent and unit-testable.
 */

export const GENDER_OPTIONS = Object.freeze([
  { value: 'male', label: 'Male' },
  { value: 'female', label: 'Female' },
  { value: 'other', label: 'Other' },
  { value: 'prefer_not_to_say', label: 'Prefer not to say' },
])

export function getPasswordRequirements(password) {
  const pw = password || ''
  return {
    minLength: Array.from(pw).length >= 8,
    hasUpper: /[A-Z]/.test(pw),
    hasLower: /[a-z]/.test(pw),
    hasNumber: /\p{Nd}/u.test(pw),
  }
}

export function getPasswordStrength(password) {
  if (!password) return { score: 0, label: '', color: '', textColor: '', hint: '' }
  const error = getPasswordPolicyError(password)
  const length = Array.from(password).length

  if (error && length < 8) {
    return {
      score: 1,
      label: 'Weak',
      color: 'bg-rose-500',
      textColor: 'text-rose-500',
      hint: error,
    }
  }
  if (error) {
    return {
      score: 2,
      label: 'Fair',
      color: 'bg-amber-500',
      textColor: 'text-amber-500',
      hint: error,
    }
  }
  if (length < 12 && !/[^\p{L}\p{N}]/u.test(password)) {
    return {
      score: 3,
      label: 'Good',
      color: 'bg-emerald-500',
      textColor: 'text-emerald-500',
      hint: 'Meets all password requirements.',
    }
  }
  return {
    score: 4,
    label: 'Strong',
    color: 'bg-emerald-400',
    textColor: 'text-emerald-400',
    hint: 'Meets all password requirements.',
  }
}

/**
 * Mirrors backend password rules: 8+ chars, uppercase, lowercase, and number.
 * Returns null when compliant or a user-facing error message otherwise.
 */
export function getPasswordPolicyError(password) {
  const reqs = getPasswordRequirements(password)
  if (!reqs.minLength) return 'Password must be at least 8 characters long.'
  if (!reqs.hasUpper) return 'Password must include at least one uppercase letter.'
  if (!reqs.hasLower) return 'Password must include at least one lowercase letter.'
  if (!reqs.hasNumber) return 'Password must include at least one number.'
  return null
}

/**
 * Normalize Indian mobile input by stripping leading 0 / 91 country prefix
 * before clamping to 10 digits.
 */
function stripPhonePrefix(rawValue) {
  let digits = String(rawValue || '').replace(/\D/g, '')
  if (digits.startsWith('0091')) return digits.slice(4)
  if (digits.startsWith('0')) digits = digits.replace(/^0/, '')
  if (digits.startsWith('91') && (digits.length === 12 || /^\s*\+91/.test(rawValue))) return digits.slice(2)
  return digits
}

export function normalizeIndianPhoneDigits(rawValue) {
  return stripPhonePrefix(rawValue).slice(0, 10)
}

export function formatIndianPhone(value) {
  const digits = String(value || '').replace(/\D/g, '').slice(0, 10)
  if (digits.length > 5) {
    return `${digits.slice(0, 5)} ${digits.slice(5)}`
  }
  return digits
}

export function getIdentifierType(value) {
  const clean = (value || '').trim()
  if (!clean) return null
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(clean)) {
    return { kind: 'email', label: 'Email', color: 'text-sky-500' }
  }
  if (/^[+\d().\s-]+$/.test(clean) && stripPhonePrefix(clean).length === 10) {
    return { kind: 'phone', label: 'Mobile (India)', color: 'text-emerald-500' }
  }
  if (/^@?[a-zA-Z0-9_]{3,30}$/.test(clean) && /[a-z]/i.test(clean)) {
    return { kind: 'username', label: 'Username', color: 'text-amber-500' }
  }
  return null
}
