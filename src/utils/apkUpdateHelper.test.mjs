import assert from 'node:assert/strict'
import test from 'node:test'
import {
  APK_DISMISSED_VERSION_KEY,
  compareVersionNames,
  formatApkSizeMb,
  isApkUpdateAvailable,
  isTrustedApkDownloadUrl,
  normalizeApkReleaseInfo,
  persistDismissedApkVersionCode,
  readDismissedApkVersionCode,
  shouldShowApkBanner,
} from './apkUpdateHelper.js'

test('compareVersionNames and isApkUpdateAvailable compare versionCode first then semver', () => {
  assert.equal(compareVersionNames('1.2.2', '1.2.1'), 1)
  assert.equal(compareVersionNames('1.10.0', '1.2.9'), 1)
  assert.equal(compareVersionNames('1.2.1', '1.2.1'), 0)
  assert.equal(compareVersionNames('1.2.0', '1.2.1'), -1)

  const release = normalizeApkReleaseInfo({
    versionName: '1.2.2',
    versionCode: 5,
    releaseTitle: 'Voice & Speed Upgrade',
    summary: 'Faster reconnects and clearer calls.',
    sizeBytes: 3900000,
    downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
    highlights: [
      { category: 'Calls', title: 'HD Noise Reduction', description: 'Cleaner call audio on 4G.' },
    ],
  })

  assert.equal(
    isApkUpdateAvailable({ installedVersionCode: 4, installedVersionName: '1.2.1', remoteRelease: release }),
    true
  )
  assert.equal(
    isApkUpdateAvailable({ installedVersionCode: 5, installedVersionName: '1.2.2', remoteRelease: release }),
    false
  )
  assert.equal(
    isApkUpdateAvailable({ installedVersionCode: 6, installedVersionName: '1.2.3', remoteRelease: release }),
    false
  )
  // Matching versionCode but higher semver falls back cleanly
  assert.equal(
    isApkUpdateAvailable({ installedVersionCode: 5, installedVersionName: '1.2.1', remoteRelease: release }),
    true
  )
})

test('isTrustedApkDownloadUrl rejects arbitrary third-party or non-APK links', () => {
  assert.equal(isTrustedApkDownloadUrl('https://jdlx-chat.vercel.app/downloads/official-chat.apk'), true)
  assert.equal(isTrustedApkDownloadUrl('https://chat.jdlxmobile.in/downloads/official-chat.apk'), true)
  assert.equal(isTrustedApkDownloadUrl('https://jdlx-chat-production.up.railway.app/api/chat/download/apk'), true)
  assert.equal(isTrustedApkDownloadUrl('https://evil.example.com/official-chat.apk'), false)
  assert.equal(isTrustedApkDownloadUrl('javascript:alert(1)'), false)
  assert.equal(isTrustedApkDownloadUrl('http://jdlx-chat.vercel.app/downloads/official-chat.apk'), false)
})

test('normalizeApkReleaseInfo supports string releaseNotes and formats size cleanly', () => {
  const fromNotes = normalizeApkReleaseInfo({
    versionName: '1.3.0',
    versionCode: 7,
    downloadUrl: 'https://evil.example/bad.apk',
    releaseNotes: '- Faster chat load\n- Improved battery usage',
  })
  assert.equal(fromNotes.downloadUrl, 'https://jdlx-chat.vercel.app/downloads/official-chat.apk')
  assert.equal(fromNotes.highlights.length, 2)
  assert.equal(fromNotes.highlights[0].title, 'Faster chat load')
  assert.equal(formatApkSizeMb(3807692), '3.63 MB')
})

test('banner dismissal persists per versionCode until a newer release arrives or forceUpdate is set', () => {
  const map = new Map()
  const storage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)) },
  }

  assert.equal(readDismissedApkVersionCode(storage), 0)
  persistDismissedApkVersionCode(5, storage)
  assert.equal(map.get(APK_DISMISSED_VERSION_KEY), '5')
  assert.equal(readDismissedApkVersionCode(storage), 5)

  // Dismissed for versionCode 5 -> hidden
  assert.equal(
    shouldShowApkBanner({ available: true, forceUpdate: false, remoteVersionCode: 5, dismissedVersionCode: 5 }),
    false
  )
  // New versionCode 6 released -> shown again automatically!
  assert.equal(
    shouldShowApkBanner({ available: true, forceUpdate: false, remoteVersionCode: 6, dismissedVersionCode: 5 }),
    true
  )
  // forceUpdate overrides dismissal
  assert.equal(
    shouldShowApkBanner({ available: true, forceUpdate: true, remoteVersionCode: 5, dismissedVersionCode: 5 }),
    true
  )
})
