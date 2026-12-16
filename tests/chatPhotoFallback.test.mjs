import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('RetryableChatImage handles local blob/data errors and suppresses broken img box on caller fallback', () => {
  const retryImg = read('src/components/RetryableChatImage.jsx')

  assert.match(retryImg, /onError=\{handleError\}/)
  assert.match(retryImg, /if\s*\(isLocalPreview\)\s*\{[\s\S]*setFailed\(true\)/)
  assert.match(retryImg, /if\s*\(failed && onFailed\)\s*return null/)
})

test('ChatMessageList ChatPhoto keeps proper proportions while loading or failed instead of collapsing flat', () => {
  const list = read('src/components/ChatMessageList.jsx')

  assert.match(list, /variant="single"/)
  assert.match(list, /variant="album"/)
  assert.match(list, /aspect-\[5\/4\].*group\/single/)
  assert.match(list, /w-full h-full rounded-xl border flex flex-col items-center/)
  assert.match(list, /w-full h-full rounded-xl border \$\{placeholderSurfaceClass\}/)
  assert.match(list, /className="relative w-full h-full"[\s\S]*?!isLoaded/)
  assert.match(list, /Photo didn&apos;t load/)
  assert.match(list, /Tap to reload/)
  assert.match(list, /Loading photo…/)
  assert.match(list, /hideReloadOverlay=\{Boolean\(m\._uploading \|\| m\._uploadFailed \|\| m\._failed\)\}/)
})

test('StarredMessagesModal renders non-collapsed fallback for unavailable starred media', () => {
  const starred = read('src/components/StarredMessagesModal.jsx')

  assert.match(starred, /function StarredMediaImage/)
  assert.match(starred, /min-h-\[120px\]/)
  assert.match(starred, /Photo unavailable/)
})
