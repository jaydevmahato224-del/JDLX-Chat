import test from 'node:test'
import assert from 'node:assert/strict'
import { decryptMessageForRoom, encryptMessageForRoom } from '../src/utils/chatCrypto.js'
import { availableUses, canRetryTransport, clockSample, driftCorrection, musicMessage, musicReference, roomPosition,
  togetherTarget, togetherSyncDecision, TOGETHER_SYNC_DELAY_MS } from '../src/vibe/socialCore.js'
import { VibePlayerController } from '../src/vibe/vibePlayerController.js'
import { loadJsxModule } from './helpers/renderReact.mjs'

const track = { id: 'track_001', title: 'Evergreen', artist_name: 'Test artist', duration_ms: 180000 }
const group = { id: 3, room_type: 'group', is_group: true, e2e_secret: 'test-only-group-secret' }

async function identity() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'])
  const publicKeyB64 = Buffer.from(await crypto.subtle.exportKey('spki', pair.publicKey)).toString('base64')
  return { privateKey: pair.privateKey, publicKeyB64 }
}

test('old clients can read references and notes in direct v2 and group v1 messages', async () => {
  const alice = await identity()
  const bob = await identity()
  const note = 'A song for you 🎵'
  const text = musicMessage(track, note)
  assert.match(text, /Evergreen — Test artist/)
  assert.equal(musicReference(text).note, note)
  for (const conv of [group, {id: 4, room_type:'direct', contact_public_key:bob.publicKeyB64}]) {
    const wire = await encryptMessageForRoom(text, conv.id, conv, alice)
    assert.ok(wire.startsWith(conv.is_group ? 'enc:v1:aad:' : 'enc:v2:'))
    assert.ok(!wire.includes(note) && !wire.includes(track.id))
    const read = await decryptMessageForRoom(wire, { roomId:conv.id, conv, identity:bob, peerKeys:[alice.publicKeyB64] })
    assert.equal(read.text,text)
    assert.deepEqual(musicReference(read.text), {kind:'track',id:track.id,note})
  }
  await assert.rejects(encryptMessageForRoom(text, 3, {...group,e2e_secret:null}, alice))
})

test('music message parser only recognizes bounded references, including room invitations', () => {
  const sid = 'c'.repeat(32)
  assert.deepEqual(musicReference(musicMessage(null, '', sid)), {kind:'room',id:sid,note:''})
  for (const value of [null, 'https://example.org', musicMessage(null,'','room1'),
    musicMessage({...track,id:'https://example.org/audio'}), musicMessage({...track,id:'../track_0001'}),
    'quoted: '+musicMessage(track),musicMessage(track,'x')+'x'.repeat(1000)]) {
    assert.equal(musicReference(value),null)
  }
})

test('independent grants and parent flags gate music actions', () => {
  const all = { music_share:true, music_profile:true, music_status:true, music_listen:true, music_mood:true }
  const permissions = {stream:true, reference:true, status:true, mood:true}
  assert.deepEqual(availableUses(all,{permissions}),['share','mood','status'])
  assert.deepEqual(availableUses({...all,status_stories:false,mood_connect:false},{permissions}),['share'])
  assert.deepEqual(availableUses(all,{permissions:{...permissions,reference:false}}),[])
  const granted = { ...permissions, profile: true, listen: true }
  assert.deepEqual(availableUses(all, { permissions: granted }), ['share', 'mood', 'profile', 'listen', 'status'])
  assert.deepEqual(availableUses(all, { permissions: granted, playback_provider: 'youtube' }), ['share', 'listen'])
  assert.deepEqual(availableUses({}, {permissions}),[])
})

test('a host seek can follow a listener join without replaying over a newer timeline or host', () => {
  const room = {id:'abc', state:'joined', track, track_id:track.id, playing:true, anchor_ms:200, position_ms:0, revision:2, host_id:1}
  const next = {...room, revision:3}
  assert.equal(canRetryTransport('seek', room, next), true)
  for (const change of [{host_id:2}, {revision:2}, {anchor_ms:201}, {position_ms:100}, {playing:false}, {track:null}]) {
    assert.equal(canRetryTransport('seek', room, {...next, ...change}), false)
  }
  assert.equal(canRetryTransport('next', room, next), false)
})

test('server timeline compensates for latency and unrelated clocks without seeking for jitter', () => {
  const data = { server_ms: 900050, anchor_ms: 899000, processing_ms:60, playing:true, position_ms:5000, track }
  const clock = clockSample(null,40,200,data)
  assert.equal(clock.rtt,100)
  assert.equal(roomPosition({...data,...clock},200),6.1)
  assert.equal(roomPosition({...data,...clock,playing:false},2000000),5)
  assert.equal(roomPosition({...data,...clock},2000000),180)
  assert.deepEqual(driftCorrection(0.11),{seek:false,rate:1})
  assert.equal(driftCorrection(0.8).seek,false)
  assert.ok(driftCorrection(-0.9).rate<1)
  assert.equal(driftCorrection(0.9,0.7).seek,true)
})

test('together playback uses a shared delay cushion and avoids a seek-buffer loop', () => {
  const room = { server_ms: 900050, offset: 899850, anchor_ms: 899000, position_ms: 5000, playing: true, track }
  assert.equal(togetherTarget(room, 2000, TOGETHER_SYNC_DELAY_MS), 7.15)
  assert.equal(togetherTarget({ ...room, anchor_ms: room.offset + 2000 }, 2000), 5)
  assert.equal(togetherTarget(room, 2000000), track.duration_ms / 1000)
  // A paused room keeps its stored position instead of going behind it.
  assert.equal(togetherTarget({ ...room, playing: false }, 2000, TOGETHER_SYNC_DELAY_MS), 5)

  // Small drift is corrected by rate only, never by seeking.
  assert.deepEqual(togetherSyncDecision({ delta: 0.1 }), { seek: false, rate: 1 })
  const gentle = togetherSyncDecision({ delta: 0.8 })
  assert.equal(gentle.seek, false)
  assert.ok(gentle.rate > 1 && gentle.rate <= 1.08)
  // Large drift seeks once the player is settled.
  assert.deepEqual(togetherSyncDecision({ delta: 1.5, sinceSeekMs: 10000, sinceBufferMs: 10000 }), { seek: true, rate: 1 })
  // Right after a seek or a buffer stall, catch up by rate instead of looping seeks.
  assert.equal(togetherSyncDecision({ delta: 1.5, sinceSeekMs: 500 }).seek, false)
  assert.equal(togetherSyncDecision({ delta: 1.5, sinceBufferMs: 500 }).seek, false)
  // A very large jump (e.g. tab resumed after a long background) may still seek.
  assert.equal(togetherSyncDecision({ delta: 9, sinceBufferMs: 500 }).seek, true)
})

test('social playback uses one audio element, scoped authorization, pause cancellation and queue restoration', async () => {
  let created = 0, requests = 0, revoked = false, finish, plays = 0
  const audio = {
    addEventListener(){}, pause(){}, removeAttribute(){this.src=''}, play(){plays++},
  }
  const player = new VibePlayerController({createAudio:()=>{created++;return audio}})
  const stream = {url:'https://example.invalid/one', expiresAtMs:Date.now()+180000}
  player._setRequestStream(async (_id,{social}) => {
    requests++
    return social?.use === 'listen' ? new Promise(done=>{finish=done}) : stream
  },async ()=>{if(revoked) throw new Error('Revoked')})
  const share = {...track,social:{use:'share'}}
  await player.playTrack(track,[track])
  await player.playTrack(share,[share])
  assert.equal(requests,2)
  assert.equal(created,1)
  player.pause()
  revoked = true
  await player.togglePlayPause()
  assert.equal(player.getState().error,'Revoked')
  assert.equal(plays,2)
  player.setRoom({id:'test',open(){}})
  const playing = player.playTrack({...track,social:{use:'listen',subject:'test'}})
  await Promise.resolve()
  player.pause()
  finish(stream)
  await playing
  assert.equal(plays,2)
  player.setRoom(null)
  assert.deepEqual(player.getState().queue,[share])
  assert.equal(player.getState().status,'paused')
  player.destroy()
})

test('room resumes at the host position and a delayed audio error cannot restart paused audio', async () => {
  const starts = []
  const audio = {
    currentTime: 0, addEventListener(){}, pause(){}, removeAttribute(){this.src=''},
    play(){starts.push(this.currentTime)},
  }
  const player = new VibePlayerController({
    createAudio: () => audio,
    requestStream: async () => ({url:'https://example.invalid/track', expiresAtMs:Date.now()+180000}),
  })
  player.setRoom({id:'test',open(){}})
  await player.playTrack({...track,social:{use:'listen',subject:'test'}})
  player.pause()
  await player.togglePlayPause(true, 35)
  player.pause()
  await player._handleAudioError()
  assert.deepEqual(starts, [0,35])
  player.destroy()
})

function audioFixture() {
  const events = {}
  const audio = {
    currentTime: 0, starts: 0, paused: true,
    addEventListener(name, listener) { events[name] = listener },
    play() { this.starts++; this.paused = false },
    pause() { this.paused = true },
    removeAttribute() { this.src = '' },
  }
  const stream = { url: 'https://example.invalid/music', expiresAtMs: Date.now() + 180000 }
  const player = new VibePlayerController({ createAudio: () => audio, requestStream: async () => stream })
  return { player, audio, events, stream }
}

test('offline during a pending stream request cannot start audio after reconnect', async () => {
  const { player, audio, stream } = audioFixture()
  const request = Promise.withResolvers()
  player._setRequestStream(() => request.promise, async () => {})
  const play = player.playTrack({ ...track, social: { use: 'share' } })
  await Promise.resolve()
  player._onOffline()
  player._onOnline()
  request.resolve(stream)
  await play
  assert.equal(audio.starts, 0)
  assert.equal(player.getState().status, 'paused')
  await player.togglePlayPause()
  assert.equal(audio.starts, 1)
  player.destroy()
})

test('a lock or call interrupts social audio and cancels a pending resume without affecting catalogue playback', async () => {
  const { player, audio, stream } = audioFixture()
  const auth = Promise.withResolvers()
  player._setRequestStream(async () => stream, () => auth.promise)
  const song = { ...track, social: { use: 'profile', subject: 3 } }
  await player.playTrack(song, [song])
  player.setSocialSuspended(true)
  assert.equal(audio.paused, true)
  await player.togglePlayPause()
  await player.playTrack(song)
  assert.equal(audio.starts, 1)
  player.setSocialSuspended(false)
  const resume = player.togglePlayPause()
  player.setSocialSuspended(true)
  auth.resolve()
  await resume
  assert.equal(audio.starts, 1)
  await player.playTrack(track, [track])
  assert.equal(audio.starts, 2)
  player.destroy()
})

test('closing a music status restores the previous queue paused, even for the same track', async () => {
  const { player, audio, events } = audioFixture()
  const queue = [{ ...track, id: 'previous' }, track]
  const song = { ...track, social: { use: 'status', subject: 9 } }
  await player.playTrack(track, queue)
  await player.seekTo(27)
  await player.playTrack(song, [song])
  player.closeStatus(8)
  assert.equal(player.getState().currentTrack, song)
  player.closeStatus(9)
  audio.currentTime = 0
  events.timeupdate()
  assert.equal(audio.paused, true)
  assert.equal(player.getState().currentTime, 27)
  assert.deepEqual(player.getState().queue, queue)
  assert.equal(player.getState().currentIndex, 1)
  assert.equal(player.getState().status, 'paused')
  await player.playTrack(song, [song])
  player._onSessionExpired()
  player.closeStatus(9)
  assert.equal(player.getState().currentTrack, null)
  player.destroy()
})

test('room refreshes coalesce during slow reads and host commands and ignore a closed invitation', async t => {
  const { openMusic, closeMusic, startRoom, syncRoom, command, resetSocial, useSocial } =
    await loadJsxModule('src/vibe/socialStore.js')
  t.after(resetSocial)
  const room = { id: 'a'.repeat(32), state: 'joined', host_id: 1, track_id: track.id, track,
    playing: false, members: [], queue: [], server_ms: 1000, expires_ms: 1000000 }
  let requests = 0
  let gate
  t.mock.method(globalThis, 'fetch', async () => {
    const revision = ++requests
    if (gate) await gate.promise
    return Response.json({ success: true, data: { ...room, revision } })
  })
  openMusic('invitation', { sid: room.id })
  gate = Promise.withResolvers()
  const join = startRoom(null, room.id)
  closeMusic()
  gate.resolve()
  await join
  assert.equal(useSocial.getState().room, null)
  openMusic('listen')
  await startRoom(track.id)
  for (const start of [syncRoom, () => command('pause')]) {
    const before = requests
    gate = Promise.withResolvers()
    const loading = start()
    await Promise.all([syncRoom(), syncRoom(), syncRoom()])
    assert.equal(requests, before + 1)
    gate.resolve()
    await loading
    await new Promise(done => setImmediate(done))
    assert.equal(requests, before + 2)
    assert.equal(useSocial.getState().room.revision, requests)
  }
})
