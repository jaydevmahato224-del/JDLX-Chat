import assert from 'node:assert/strict'
import test from 'node:test'
import {
  APK_DISMISSED_VERSION_KEY,
  compareVersionNames,
  computeBufferSha256Hex,
  downloadVerifiedApkBytes,
  formatApkSizeMb,
  isApkUpdateAvailable,
  isTrustedApkDownloadUrl,
  mergeApkReleaseOverrides,
  normalizeApkReleaseInfo,
  persistDismissedApkVersionCode,
  readDismissedApkVersionCode,
  resetApkUpdateStateForTests,
  shouldShowApkBanner,
  triggerApkDownload,
  verifyApkBytesSha256,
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
  assert.equal(isTrustedApkDownloadUrl('https://jdlx-chat-evil.vercel.app/downloads/official-chat.apk'), false)
  assert.equal(
    isTrustedApkDownloadUrl(
      'https://jdlx-chat-preview.vercel.app/downloads/official-chat.apk',
      'https://jdlx-chat-preview.vercel.app'
    ),
    true
  )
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

test('mergeApkReleaseOverrides applies only validated panel fields', () => {
  const remote = normalizeApkReleaseInfo({
    versionName: '1.2.24',
    versionCode: 27,
    minSupportedVersionCode: 1,
    forceUpdate: false,
    downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
  })

  const sampleSha = 'ABCDEF0123456789'.repeat(4)
  const merged = mergeApkReleaseOverrides(remote, {
    versionName: '9.9.9',
    versionCode: 99,
    minSupportedVersionCode: 90,
    forceUpdate: true,
    downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
    sha256: sampleSha,
  })
  assert.equal(merged.versionName, '9.9.9')
  assert.equal(merged.versionCode, 99)
  assert.equal(merged.minSupportedVersionCode, 90)
  assert.equal(merged.forceUpdate, true)
  assert.equal(merged.sha256, sampleSha.toLowerCase())

  // Garbage/untrusted values keep the shipped metadata untouched.
  const untouched = mergeApkReleaseOverrides(remote, {
    versionCode: 'nope',
    versionName: '   ',
    forceUpdate: 'yes',
    downloadUrl: 'https://evil.example.com/bad.apk',
    sha256: 'not-a-valid-sha',
  })
  assert.equal(untouched.versionCode, 27)
  assert.equal(untouched.versionName, '1.2.24')
  assert.equal(untouched.forceUpdate, false)
  assert.equal(untouched.downloadUrl, remote.downloadUrl)
  assert.equal(untouched.sha256, remote.sha256)

  assert.equal(mergeApkReleaseOverrides(remote, null), remote)
  assert.equal(mergeApkReleaseOverrides(null, { versionCode: 5 }), null)
  assert.equal(mergeApkReleaseOverrides(remote, { checksumMismatch: true }).checksumMismatch, true)
})

test('verifyApkBytesSha256 and triggerApkDownload verify APK payloads and block mismatches', async () => {
  resetApkUpdateStateForTests()
  const payload = new TextEncoder().encode('signed-jdlx-apk-payload-bytes')
  const validSha = await computeBufferSha256Hex(payload)
  const wrongSha = '0'.repeat(64)

  const okCheck = await verifyApkBytesSha256(payload, validSha.toUpperCase(), { requireExpected: true })
  assert.equal(okCheck.verified, true)
  assert.equal(okCheck.actual, validSha)

  const badCheck = await verifyApkBytesSha256(payload, wrongSha, { requireExpected: true })
  assert.equal(badCheck.verified, false)
  assert.equal(badCheck.reason, 'sha256_mismatch')

  // downloadVerifiedApkBytes rejects both header mismatch and HTTP 503
  await assert.rejects(
    downloadVerifiedApkBytes('https://jdlx-chat.vercel.app/downloads/official-chat.apk', validSha, {
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ 'x-content-sha256': wrongSha }),
        arrayBuffer: async () => payload.buffer,
      }),
    }),
    (err) => err?.code === 'APK_SHA256_MISMATCH',
  )

  await assert.rejects(
    downloadVerifiedApkBytes('https://jdlx-chat.vercel.app/downloads/official-chat.apk', validSha, {
      fetchImpl: async () => ({ ok: false, status: 503, headers: new Headers() }),
    }),
    (err) => err?.code === 'APK_SERVER_INTEGRITY_FAILED',
  )

  // Minimal DOM/URL shims to exercise triggerApkDownload end-to-end
  const prevDoc = globalThis.document
  const prevCreateObj = URL.createObjectURL
  const prevRevokeObj = URL.revokeObjectURL
  const clicks = []
  globalThis.document = {
    body: { appendChild: () => {} },
    createElement: () => ({
      href: '',
      download: '',
      rel: '',
      style: {},
      click() { clicks.push({ href: this.href, download: this.download }) },
      remove() {},
    }),
  }
  URL.createObjectURL = () => 'blob:https://jdlx-chat.vercel.app/verified-apk'
  URL.revokeObjectURL = () => {}

  try {
    // Verified download succeeds via blob URL
    const goodRes = await triggerApkDownload(
      {
        versionName: '1.2.30',
        downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
        sha256: validSha,
      },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers({ 'x-content-sha256': validSha }),
          arrayBuffer: async () => payload.buffer,
        }),
      },
    )
    assert.equal(goodRes.started, true)
    assert.equal(goodRes.verified, true)
    assert.equal(goodRes.method, 'verified_blob')
    assert.equal(goodRes.sha256, validSha)
    assert.equal(clicks.length, 1)
    assert.equal(clicks[0].download, 'official-chat-v1.2.30.apk')

    // Tampered APK bytes block download completely (no anchor click)
    const tamperedRes = await triggerApkDownload(
      {
        versionName: '1.2.30',
        downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
        sha256: wrongSha,
      },
      {
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          headers: new Headers(),
          arrayBuffer: async () => payload.buffer,
        }),
      },
    )
    assert.equal(tamperedRes.started, false)
    assert.equal(tamperedRes.verified, false)
    assert.match(tamperedRes.error, /SHA-256/i)
    assert.equal(clicks.length, 1)

    // Flagged server checksumMismatch also blocks immediately
    const blockedRes = await triggerApkDownload({
      versionName: '1.2.30',
      downloadUrl: 'https://jdlx-chat.vercel.app/downloads/official-chat.apk',
      sha256: validSha,
      checksumMismatch: true,
    })
    assert.equal(blockedRes.started, false)
    assert.equal(blockedRes.verified, false)
    assert.equal(clicks.length, 1)
  } finally {
    globalThis.document = prevDoc
    URL.createObjectURL = prevCreateObj
    URL.revokeObjectURL = prevRevokeObj
    resetApkUpdateStateForTests()
  }
})
