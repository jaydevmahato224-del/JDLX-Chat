import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

/**
 * Ensures Capacitor's local WebView hostname stays distinct from the production
 * API host so WebViewLocalServer (html5mode) never intercepts /api/* requests
 * and returns local index.html instead of hitting the backend.
 */
test('capacitor.config.json server.hostname does not collide with production API host', () => {
  const capConfig = JSON.parse(readFileSync(new URL('../capacitor.config.json', import.meta.url), 'utf8'))
  const configSrc = readFileSync(new URL('../src/config.js', import.meta.url), 'utf8')
  const match = configSrc.match(/DEFAULT_PROD_BACKEND_ORIGIN\s*=\s*['"]([^'"]+)['"]/)
  assert.ok(match, 'DEFAULT_PROD_BACKEND_ORIGIN must be declared in src/config.js')

  const apiHost = new URL(match[1]).hostname.toLowerCase()
  const webViewHost = String(capConfig?.server?.hostname || 'localhost').trim().toLowerCase()

  assert.notEqual(
    webViewHost,
    apiHost,
    `capacitor.config.json server.hostname (${webViewHost}) must not match API host (${apiHost})`
  )
  assert.equal(webViewHost, 'localhost')
})
