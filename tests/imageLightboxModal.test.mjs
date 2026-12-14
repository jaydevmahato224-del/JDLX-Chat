import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

test('ImageLightboxModal supports Bright theme, edge-to-edge mobile stage, top floating actions, and floating thumbnails', () => {
  const modal = read('src/components/ImageLightboxModal.jsx')
  const conv = read('src/pages/ChatConversation.jsx')

  // Bright theme prop wired and used across backdrop, controls, and thumbnails
  assert.match(conv, /<ImageLightboxModal[\s\S]*?isLight=\{isLight\}/)
  assert.match(modal, /isLight\s*=\s*false/)
  assert.match(modal, /248,\s*250,\s*252/)

  // Galaxy-style full-bleed mobile stage with edge-to-edge photos
  assert.match(modal, /px-0 py-0 sm:px-16 sm:py-16/)
  assert.match(modal, /rounded-none sm:rounded-2xl/)

  // Floating WhatsApp-style top header with Forward, Download/Save, and More menu options (Zoom/Rotate/Copy/Share)
  assert.match(modal, /<header[\s\S]*?className=\{`absolute top-0 inset-x-0 z-30/)
  assert.match(modal, /ariaLabel="Forward photo"/)
  assert.match(modal, /ariaLabel="Download photo"/)
  assert.match(modal, /ariaLabel="More photo options"/)

  // Bottom thumbnail preview filmstrip and captions float over the image
  assert.match(modal, /<footer[\s\S]*?className=\{`absolute bottom-0 inset-x-0 z-30 w-full pointer-events-none/)
  assert.match(modal, /function LightboxThumbnail/)
  assert.match(modal, /<ImageOff className="w-4 h-4"/)

  // Directional left/right arrows render only when previous/next photos exist and UI needs them
  assert.match(modal, /const hasPrev = previewImages\.length > 1 && previewIndex > 0/)
  assert.match(modal, /const hasNext = previewImages\.length > 1 && previewIndex < previewImages\.length - 1/)
  assert.match(modal, /showFloatingNavArrows/)
})

test('App and nativePlugins synchronize Bright/Dark theme across root classes and Capacitor StatusBar', () => {
  const app = read('src/App.jsx')
  const plugins = read('src/utils/nativePlugins.js')
  const conv = read('src/pages/ChatConversation.jsx')

  assert.match(plugins, /export async function syncNativeTheme/)
  assert.match(app, /syncNativeTheme\(isDark\)/)
  assert.match(app, /classList\.toggle\('light', !isDark\)/)
  assert.match(conv, /isLight \? 'light bg-\[#f6f7f9\]/)
})
