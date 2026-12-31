import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readAndroidManifest } from 'native-run/dist/android/utils/apk.js'
import { readApkInfo } from './apk-release.mjs'

// Inspect the merged release manifest. Library manifests can add permissions
// even when the application's source manifest looks correct.
const apk = process.argv[2]
const release = JSON.parse(readFileSync(new URL('../android/play-release.json', import.meta.url)))
const { versionCode, versionName } = await readApkInfo(apk)
assert.deepEqual({ versionCode, versionName }, release)
const { childNodes } = await readAndroidManifest(apk)
const attr = (node, name) => node.attributes.find(a => a.name === name)?.typedValue.value
const sdk = childNodes.find(node => node.nodeName === 'uses-sdk')
assert.ok(attr(sdk, 'targetSdkVersion') >= 36)
assert.equal(attr(sdk, 'minSdkVersion'), 24)
const app = childNodes.find(node => node.nodeName === 'application')
assert.equal(attr(app, 'allowBackup'), false)
assert.notEqual(attr(app, 'debuggable'), true)
assert.notEqual(attr(app, 'usesCleartextTraffic'), true)
for (const component of app.childNodes) {
  const name = attr(component, 'name')
  assert.notEqual(name, 'com.startapp.sdk.adsbase.StartAppInitProvider')
  if (attr(component, 'exported') === true && name !== 'in.jdlxmobile.chat.MainActivity') {
    assert.ok(attr(component, 'permission'), 'Review exported component ' + name)
  }
}
const permissions = new Map(childNodes.filter(node => node.nodeName.startsWith('uses-permission'))
  .map(node => [attr(node, 'name'), node]))
for (const name of ['READ_MEDIA_AUDIO', 'READ_MEDIA_VIDEO', 'READ_MEDIA_IMAGES', 'READ_EXTERNAL_STORAGE',
  'REQUEST_INSTALL_PACKAGES', 'MANAGE_EXTERNAL_STORAGE', 'QUERY_ALL_PACKAGES', 'ACCESS_BACKGROUND_LOCATION']) {
  assert.ok(!permissions.has('android.permission.' + name), 'Unexpected Play permission ' + name)
}
assert.equal(attr(permissions.get('android.permission.WRITE_EXTERNAL_STORAGE'), 'maxSdkVersion'), 28)
console.log('Verified Play APK version, target SDK, permissions and component exports')
