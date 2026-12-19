/**
 * 1:1 poll payload crypto. Same JSON shape and validation as group polls
 * (utils/groupTools pollContent), encrypted with the room's normal message
 * encryption (v2 ECDH for direct rooms) so no new key material exists.
 * Every failure returns null/throws a readable Error for the editor.
 */
import { decryptMessageForRoom, encryptMessageForRoom } from './chatCrypto.js'
import { pollContent } from './groupTools.js'

export async function encryptDirectPollPayload({
  roomId, conv, identity, identityNeedsPassphrase = false, question, options,
}) {
  const body = pollContent(question, options)
  const payload = await encryptMessageForRoom(
    JSON.stringify(body),
    roomId,
    conv,
    identity,
    { identityNeedsPassphrase: Boolean(identityNeedsPassphrase) },
  )
  return { payload, size: body.options.length }
}

export async function decryptDirectPollPayload(payload, {
  roomId, conv, identity, identityNeedsPassphrase = false,
} = {}) {
  if (typeof payload !== 'string' || !payload) return null
  try {
    const dec = await decryptMessageForRoom(payload, {
      roomId,
      conv,
      identity,
      identityNeedsPassphrase: Boolean(identityNeedsPassphrase),
    })
    if (!dec || dec.locked || typeof dec.text !== 'string') return null
    const body = JSON.parse(dec.text)
    return pollContent(body.question, body.options)
  } catch {
    return null
  }
}
