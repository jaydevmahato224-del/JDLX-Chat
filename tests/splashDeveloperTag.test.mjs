import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('pre-hydration shell and React splash both render the From JDLX Official developer tag without breaking existing footer or fallback flow', () => {
  const html = read('index.html')
  assert.match(html, /id="pwa-splash-loader"/)
  assert.match(html, /id="pwa-splash-fallback"/)
  assert.match(html, /<span>Supports end-to-end encryption<\/span>/)
  assert.match(html, /<span class="pwa-splash-dev-from">from<\/span>/)
  assert.match(html, /JDLX\s*<span class="pwa-splash-dev-accent">Official<\/span>/)

  const component = read('src/components/LaunchSplashScreen.jsx')
  assert.match(component, /showFooter = true/)
  assert.match(component, /<span>Supports end-to-end encryption<\/span>/)
  assert.match(component, />\s*from\s*<\/span>/)
  assert.match(component, /JDLX\{' '\}[\s\S]*?>\s*Official\s*<\/span>/)
})
