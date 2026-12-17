import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { build } from 'esbuild'
import { PLAY_LISTING, PLAY_RELEASE } from '../src/utils/androidDistribution.js'
import { verifyApkRelease } from '../scripts/apk-release.mjs'

const release = JSON.parse(readFileSync(new URL('../android/play-release.json', import.meta.url)))

test('Play release is explicit and points to the existing Android package', async () => {
  const published = await verifyApkRelease('public/downloads')
  assert.equal(PLAY_RELEASE, null)
  assert.equal(new URL(PLAY_LISTING).searchParams.get('id'), published.appId)
  assert.ok(Number.isSafeInteger(release.versionCode) && release.versionCode > 0)
})

test('Play ignores automatic and forced direct updates, even with a valid APK URL', async t => {
  const bundle = await build({
    entryPoints: ['src/utils/apkUpdateHelper.js'],
    bundle: true, write: false, format: 'esm', external: ['@capacitor/*'],
    define: { __JDLX_PLAY_BUILD__: 'true', __JDLX_PLAY_RELEASE__: JSON.stringify(release) },
  })
  const data = Buffer.from(bundle.outputFiles[0].contents).toString('base64')
  const helper = await import('data:text/javascript;base64,' + data)
  const fetch = t.mock.method(globalThis, 'fetch', () => { throw new Error('Unexpected direct update request') })
  assert.deepEqual(helper.BUNDLED_APK_FALLBACK, release)
  for (const options of [{}, { force: true, allowWebCheck: true, respectCooldown: false }]) {
    const state = await helper.checkForApkUpdate(options)
    assert.equal(state.available, false)
    assert.equal(state.release, null)
    assert.equal(state.checkedAt, 0)
  }
  const url = 'https://jdlx-chat.vercel.app/downloads/official-chat.apk'
  await assert.rejects(helper.downloadVerifiedApkBytes(url, 'a'.repeat(64)), /Google Play/)
  const result = await helper.triggerApkDownload({
    downloadUrl: url, sha256: 'a'.repeat(64), forceUpdate: true,
  })
  assert.equal(result.started, false)
  assert.equal(result.method, 'blocked')
  assert.equal(fetch.mock.callCount(), 0)
})
