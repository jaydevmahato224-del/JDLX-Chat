import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const page = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')
const viewOnce = readFileSync(new URL('../src/components/ViewOnce.jsx', import.meta.url), 'utf8')

test('image caption capsule can shrink below its content size on narrow screens', () => {
  // Capsule + input both need min-w-0, otherwise the flex row refuses to
  // shrink and pushes the floating send button outside the viewport.
  assert.match(page, /flex-1 min-w-0 flex items-center gap-2 border rounded-full px-3\.5 py-2/)
  assert.match(page, /flex-1 min-w-0 bg-transparent text-sm focus:outline-none/)
  // Clear-caption button keeps its size instead of being squeezed.
  assert.match(page, /p-1 rounded-full shrink-0 transition cursor-pointer/)
  // Send button stays fixed-size outside the capsule.
  assert.match(page, /w-12 h-12 rounded-full bg-gradient-to-tr from-\[#facc15\].*shrink-0/)
})

test('video caption capsule has the same shrink guards', () => {
  assert.match(viewOnce, /flex flex-1 min-w-0 items-center gap-1\.5 rounded-full border py-1\.5 pl-4 pr-2/)
  assert.match(viewOnce, /flex-1 min-w-0 bg-transparent text-sm text-white/)
  assert.match(viewOnce, /shrink-0 cursor-pointer rounded-full p-1 text-zinc-400/)
  assert.match(viewOnce, /flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-amber-400/)
})
