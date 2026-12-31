import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const source = readFileSync(new URL('./appLock.js', import.meta.url), 'utf8')
const moduleUrl = body => 'data:text/javascript;charset=utf-8,' + encodeURIComponent(body)

async function loadLock(native) {
  // Just like a Capacitor proxy, an unknown property resolves to a native
  // method. Promise resolution must never ask this proxy for a "then" method.
  const biometric = moduleUrl(`
    export const BiometricAuth = new Proxy({
      checkBiometry: async () => ({ isAvailable: true, biometryType: 3 }),
      authenticate: async ({reason}) => { if (reason === 'cancel') throw Error('cancelled') },
    }, { get: (target, name) => {
      if (name === 'then') throw Error('Unexpected native then method')
      return target[name]
    } })
  `)
  return import(moduleUrl(source
    .replace("'@capacitor/core'", JSON.stringify(moduleUrl('export const Capacitor={isNativePlatform:()=>'+native+'}')))
    .replace("'@aparajita/capacitor-biometric-auth'", JSON.stringify(biometric))))
}

test('native biometric checks resolve without treating the plugin as a promise', async () => {
  const lock = await loadLock(true)
  assert.deepEqual(await lock.checkBiometricAvailable(), { available: true, biometryType: 3 })
  assert.equal(await lock.verifyBiometric('confirm'), true)
  assert.equal(await lock.verifyBiometric('cancel'), false)
})

test('web app keeps PIN fallback when native biometrics are unavailable', async () => {
  const lock = await loadLock(false)
  assert.deepEqual(await lock.checkBiometricAvailable(), { available: false, biometryType: null })
  assert.equal(await lock.verifyBiometric('confirm'), false)
})
