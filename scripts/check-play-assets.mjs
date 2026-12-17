import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { verifyApkRelease } from './apk-release.mjs'

const root = process.argv[2]
const read = path => readFileSync(join(root, path), 'utf8')
const version = JSON.parse(readFileSync('android/play-release.json', 'utf8'))
assert.deepEqual(JSON.parse(read('jdlx-play-release.json')), version)
assert.ok(Number.isSafeInteger(version.versionCode) && version.versionCode > 0 && version.versionName)
// This is a Play upload check only. A newer direct release must still be
// publishable while the previous Play build is in review.
const published = await verifyApkRelease('public/downloads')
assert.ok(version.versionCode > published.versionCode,
  'Increase the Play version code above the published direct APK before building.')
for (const path of ['downloads', 'sponsored.html', 'monetag-inpage.js']) {
  assert.ok(!existsSync(join(root, path)), 'Unexpected Play asset ' + path)
}
const scripts = readdirSync(join(root, 'assets')).filter(name => name.endsWith('.js'))
const html = read('index.html')
assert.ok(!/jdlx-sponsored-link|jdlx-monetag-inpage/.test(html), 'Play must not include web ad configuration')
const content = [html, ...scripts.map(name => read('assets/' + name))].join('\n')
for (const text of ['official-chat.apk', '/downloads/apk-release.json', 'New Android APK Release',
  'APK update available']) {
  assert.ok(!content.includes(text), 'Play build still contains ' + text)
}
for (const text of ['https://play.google.com/store/apps/details?id=in.jdlxmobile.chat', 'Open Google Play', 'mood-flight']) {
  assert.ok(content.includes(text), 'Play build is missing ' + text)
}
console.log('Verified Play assets', version.versionName, version.versionCode)
