import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { checkGradleVersion, verifyApkRelease } from '../scripts/apk-release.mjs'
import { BUNDLED_APK_FALLBACK, isApkUpdateAvailable, shouldShowApkBanner } from '../src/utils/apkUpdateHelper.js'

const officialApk = new URL('../public/downloads/official-chat.apk', import.meta.url)
const release = JSON.parse(readFileSync(new URL('../public/downloads/apk-release.json', import.meta.url)))
const previous = {
  ...release,
  versionCode: release.versionCode - 1,
  versionName: '0.0.1',
  releasedAt: '2000-01-01T00:00:00Z',
  sizeBytes: 1,
  sha256: '0'.repeat(64),
  forceUpdate: true,
  minSupportedVersionCode: 2,
}

test('the shipped APK matches Gradle, the bundled fallback and the advertised update', async () => {
  const apk = await verifyApkRelease('public/downloads')
  checkGradleVersion(apk)
  assert.deepEqual(BUNDLED_APK_FALLBACK, { versionCode: apk.versionCode, versionName: apk.versionName })
  for (const [installed, expected] of [[previous, true], [apk, false]]) {
    const available = isApkUpdateAvailable({
      installedVersionCode: installed.versionCode,
      installedVersionName: installed.versionName,
      remoteRelease: release,
    })
    assert.equal(available, expected)
    assert.equal(shouldShowApkBanner({ available, forceUpdate: true, remoteVersionCode: release.versionCode }), expected)
  }
})

// Use the actual manifest reader and signed APK. Only Gradle, the SDK and
// web sync are substituted, so tests can run without signing credentials.
function setupProject(t) {
  const root = mkdtempSync(join(tmpdir(), 'jdlx-apk-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  function write(relativePath, contents, mode = 0o644) {
    const path = join(root, relativePath)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents, { mode })
  }

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  pkg.scripts['android:sync'] = 'mkdir -p dist/downloads && cp public/downloads/* dist/downloads/'
  write('package.json', JSON.stringify(pkg))
  symlinkSync(new URL('../scripts', import.meta.url), join(root, 'scripts'), 'dir')
  copyFileSync(officialApk, join(root, 'release.apk'))
  write('android/app/build.gradle', readFileSync(new URL('../android/app/build.gradle', import.meta.url)))
  write('android/gradlew', `#!/bin/sh
set -eu
case "$1" in
  assembleDebug) variant=debug ;;
  assembleRelease) variant=release ;;
  *) exit 1 ;;
esac
dir="app/build/outputs/apk/$variant"
mkdir -p "$dir"
if [ "$variant" = release ]; then
  cp ../release.apk "$dir/app-release.apk"
else
  echo debug > "$dir/app-debug.apk"
fi
`, 0o755)
  write('android/keystore.properties', '')
  write('sdk/build-tools/35/apksigner', `#!/bin/sh
test "$1" = verify && cmp -s "$2" release.apk && test "$FAIL_VERIFY" != yes
`, 0o755)
  const directories = ['public/downloads', 'backend/static/downloads', 'dist/downloads']
  for (const directory of directories) {
    write(join(directory, 'official-chat.apk'), 'previous signed release\n')
    write(join(directory, 'apk-release.json'), JSON.stringify(previous))
  }
  return {
    root, write, directories,
    run(script, env = {}) {
      execFileSync('npm', ['run', script], {
        cwd: root,
        env: { ...process.env, ANDROID_HOME: join(root, 'sdk'), ...env },
        stdio: ['ignore', 'ignore', 'pipe'],
      })
    },
    checkUnchanged() {
      for (const directory of directories) {
        assert.equal(readFileSync(join(root, directory, 'official-chat.apk'), 'utf8'), 'previous signed release\n')
        assert.equal(readFileSync(join(root, directory, 'apk-release.json'), 'utf8'), JSON.stringify(previous))
      }
    },
  }
}

test('debug builds only publish an APK in the Android debug output', t => {
  const project = setupProject(t)
  rmSync(join(project.root, 'android/keystore.properties'))
  project.run('android:apk:debug')
  assert.equal(readFileSync(join(project.root, 'android/app/build/outputs/apk/debug/app-debug.apk'), 'utf8'), 'debug\n')
  project.checkUnchanged()
})

test('a verified release publishes identical APKs and metadata, preserving policy and notes', async t => {
  const project = setupProject(t)
  project.run('android:apk')
  const metadata = JSON.parse(readFileSync(join(project.root, 'public/downloads/apk-release.json')))
  assert.ok(Date.parse(metadata.releasedAt) > Date.parse(previous.releasedAt))
  for (const dir of project.directories) {
    const directory = join(project.root, dir)
    const apk = await verifyApkRelease(directory)
    assert.equal(apk.sha256, release.sha256)
    assert.deepEqual(JSON.parse(readFileSync(join(directory, 'apk-release.json'))), metadata)
    assert.deepEqual(metadata, { ...previous, ...apk, releasedAt: metadata.releasedAt })
  }
})

test('an unsigned or unverified release keeps existing downloads available', t => {
  const project = setupProject(t)
  assert.throws(() => project.run('android:apk', { FAIL_VERIFY: 'yes' }), { status: 1 })
  project.checkUnchanged()
  rmSync(join(project.root, 'android/keystore.properties'))
  assert.throws(() => project.run('android:apk'), { status: 1 })
  project.checkUnchanged()
})

test('a signed APK older than the Gradle version cannot replace downloads or metadata', t => {
  const project = setupProject(t)
  const gradle = readFileSync(join(project.root, 'android/app/build.gradle'), 'utf8')
  project.write('android/app/build.gradle', gradle.replace(/versionCode\s+\d+/, `versionCode ${release.versionCode + 1}`))
  assert.throws(() => project.run('android:apk'), /APK versionCode .*build.gradle/)
  project.checkUnchanged()
})

test('web verification rejects an advertised upgrade even if the old hash and size still match', async t => {
  const project = setupProject(t)
  const dir = join(project.root, 'public/downloads')
  copyFileSync(officialApk, join(dir, 'official-chat.apk'))
  for (const change of [
    { versionCode: release.versionCode + 1 }, { versionName: '99.0.0' }, { appId: 'wrong.package' },
    { sha256: previous.sha256 }, { sizeBytes: previous.sizeBytes },
  ]) {
    project.write('public/downloads/apk-release.json', JSON.stringify({ ...release, ...change }))
    await assert.rejects(verifyApkRelease(dir), new RegExp(`APK ${Object.keys(change)[0]} .*apk-release.json`))
  }
})
