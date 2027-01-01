import { getUsernameValidationError } from './loginFormHelpers'

export function profileEditorValues(user) {
  return {
    name: user?.name || '',
    username: user?.username || '',
    bio: user?.bio || '',
    gender: user?.gender || 'prefer_not_to_say',
  }
}

// Untouched fields always follow profile sync. Reverting an edit gives the
// field back to the server, including while another device is updating it.
export function editProfileField(draft, saved, field, value) {
  const next = { ...draft }
  if (value === saved[field]) delete next[field]
  else next[field] = value
  return next
}

export function profileChanges(draft, saved) {
  const changes = {}
  for (const field of Object.keys(saved)) {
    if (!Object.hasOwn(draft, field)) continue
    const value = draft[field].trim()
    if (value !== saved[field]) changes[field] = value
  }
  return changes
}

export function profileHandleError(value, saved) {
  if (value === saved) return null
  if (!value) return 'Enter a username to replace your current one.'
  return getUsernameValidationError(value.replace(/^_+|_+$/g, ''))
}
