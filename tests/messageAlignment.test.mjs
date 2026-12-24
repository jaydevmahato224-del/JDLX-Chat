import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { directChatTitle, isOwnChatMessage, matchesChatAccount, sameChatSender } from '../src/utils/messageSender.js'
import { sanitizeCachedConversation, sanitizeCachedMessage } from '../src/utils/cacheSanitizers.js'
import { groupChatMessages } from '../src/utils/chatUiHelpers.js'

const source = readFileSync(new URL('../src/components/ChatMessageList.jsx', import.meta.url), 'utf8')

const mine = { user_id: 10, username: 'first', sender_type: 'user', sender_name: 'Same name' }
const peer = { user_id: '20', username: 'second', sender_type: 'user', sender_name: 'Same name' }
const fromMe = (m) => isOwnChatMessage(m, '10', 'first')

test('each participant sees the other on the left for live and cached photos', () => {
  for (const sender of [mine, peer]) {
    const photo = { ...sender, message_type: 'image', raw_message: 'enc:v2:test' }
    for (const row of [photo, sanitizeCachedMessage(photo)]) {
      assert.equal(fromMe(row), sender === mine)
      assert.equal(isOwnChatMessage(row, 20, 'second'), sender === peer)
    }
  }
  assert.equal(fromMe({ ...peer, username: mine.username }), false)
  assert.equal(fromMe({ ...mine, username: peer.username }), true)
  assert.equal(fromMe({ ...mine, id: -1, _uploading: true }), true)
  assert.equal(fromMe({ ...mine, sender_type: 'call' }), true)
  assert.equal(fromMe({ ...peer, sender_type: 'call' }), false)
  assert.match(source, /const isUser = isOwnChatMessage\(m, chatUserId, chatUserUsername\)/)
  assert.match(source, /isUser \? 'items-end' : 'items-start'/)
  assert.match(source, /isUser \? 'ml-auto' : 'mr-auto'/)
})

test('legacy messages require a real username when ids are absent', () => {
  assert.equal(fromMe({ ...mine, user_id: null }), true)
  assert.equal(fromMe({ ...peer, user_id: null }), false)
  assert.equal(isOwnChatMessage({ sender_type: 'user', user_id: ' ', username: '' }, '', ''), false)
  assert.equal(isOwnChatMessage({ sender_type: 'user' }), false)
  assert.equal(sameChatSender({ ...mine, user_id: null }, mine), false)
})

test('photos and bubble corners cannot group different senders via stale handles or shared support ids', () => {
  assert.equal(sameChatSender(mine, { ...mine, user_id: '10', username: 'renamed' }), true)
  assert.equal(sameChatSender(mine, { ...peer, username: mine.username }), false)
  for (const sender_type of ['system', 'specialist']) {
    const staff = { ...mine, sender_type }
    assert.equal(fromMe(staff), false)
    assert.equal(sameChatSender(mine, staff), false)
    assert.equal(sameChatSender(staff, mine), false)
    const cached = sanitizeCachedConversation({ id: 1, last_message_user_id: 10, last_message_sender_type: sender_type })
    assert.equal(cached.last_message_sender_type, sender_type)
  }
})

test('albums preserve ordering, reply boundaries and separate incoming photos from outgoing', () => {
  const photo = (id, sender, seconds, extra) => ({
    ...sender, id, media_url: '/test.png', created_at: new Date(seconds * 1000).toISOString(), ...extra,
  })
  const groups = groupChatMessages([
    photo(1, mine, 0), photo(2, peer, 1, { username: mine.username }),
    photo(3, peer, 16), photo(4, peer, 32), photo(5, peer, 40),
    photo(6, peer, 41, { reply_to_id: 1 }), photo(7, peer, 42, { _locked: true }),
    photo(8, mine, 43), photo(9, mine, 44, { sender_type: 'specialist' }),
  ])
  // 2->3 gap is exactly the 15s window (joins); 3->4 gap of 16s breaks the
  // album; 4->5 gap of 8s starts a new one. Reply/locked/sender boundaries
  // behave as before.
  assert.deepEqual(groups.map(g => g.id), [1, 'album-2', 'album-4', 6, 7, 8, 9])
  assert.deepEqual(groups.map(g => fromMe(g.message)), [true, false, false, false, false, true, false])
  assert.deepEqual(groups[1].messages.map(m => m.id), [2, 3])
  assert.equal(groups[1].lastMessage.id, 3)
  assert.deepEqual(groups[2].messages.map(m => m.id), [4, 5])
})

test('separately sent captioned photos stay separate; one batch still forms an album', () => {
  const photo = (id, seconds, caption) => ({
    ...mine, id, media_url: '/test.png', message_type: 'image', message: caption,
    created_at: new Date(seconds * 1000).toISOString(),
  })
  // Two individual sends ~45s apart (attach -> caption -> send each time)
  // must not merge into one album with joined captions.
  const separate = groupChatMessages([
    photo(10, 100, 'first photo comment'),
    photo(11, 145, 'second photo comment'),
  ])
  assert.deepEqual(separate.map(g => g.id), [10, 11])
  assert.deepEqual(separate.map(g => g.type), ['single', 'single'])

  // Photos sent together from one preview sheet commit back-to-back and
  // still form a single album.
  const batch = groupChatMessages([
    photo(20, 200, 'batch one'),
    photo(21, 202, 'batch two'),
    photo(22, 205, ''),
  ])
  assert.deepEqual(batch.map(g => g.id), ['album-20'])
  assert.deepEqual(batch[0].messages.map(m => m.id), [20, 21, 22])
})

test('direct chats resolve by id and disambiguate equal display names only', () => {
  assert.equal(matchesChatAccount(10, 'first', 20, 'first'), false)
  assert.equal(matchesChatAccount('10', 'old', 10, 'new'), true)
  assert.equal(matchesChatAccount(10, undefined, 20, undefined), false)
  assert.equal(matchesChatAccount(10, 'first', null, 'FIRST'), true)
  const room = { other_user: { username: 'second' } }
  assert.equal(directChatTitle('Same name', room, 'Same name'), 'Same name · @second')
  assert.equal(directChatTitle('Nickname', room, 'Same name'), 'Nickname')
  assert.equal(directChatTitle('Same name', { ...room, is_group: true }, 'Same name'), 'Same name')
})

test('long messages collapse to 10 lines until Read more is tapped', () => {
  // Regression: the collapsed span used to combine `block` with
  // `line-clamp-[10]`. Tailwind emits `.block` after `.line-clamp-[10]` in
  // the generated stylesheet, so display:block won, the clamp was ignored,
  // and Read more/Show less only flipped the label (full text both ways).
  assert.doesNotMatch(source, /'block line-clamp-\[10\]'/)
  assert.match(source, /expanded \? 'block' : 'line-clamp-\[10\]'/)
  assert.match(source, /<span className="block">\s*<span className=\{expanded \? 'block' : 'line-clamp-\[10\]'\}>/)

  // Thresholds, per-room expansion state and the propagation-stopping toggle
  // are unchanged — this is display-only collapsing of very long texts.
  assert.match(source, /LONG_TEXT_CHAR_THRESHOLD = 700/)
  assert.match(source, /LONG_TEXT_LINE_THRESHOLD = 12/)
  assert.match(source, /value\.length > LONG_TEXT_CHAR_THRESHOLD \|\| lineCount > LONG_TEXT_LINE_THRESHOLD/)
  assert.match(source, /if \(!isLong\) return children/)
  assert.match(source, /aria-expanded=\{expanded\}/)
  assert.match(source, /e\.stopPropagation\(\)/)
  assert.match(source, /onToggle\(\)/)
  assert.match(source, /expanded \? \(\s*<>\s*Show less/)
  assert.match(source, /Read more/)
  assert.match(source, /setExpandedMessageIds\(new Set\(\)\)\s*\}, \[activeRoomId\]\)/)
})

test('mobile media keeps WhatsApp-style compact widths', () => {
  assert.match(source, /w-\[min\(252px,72vw\)\] sm:w-\[276px\]/)
  assert.match(source, /w-\[min\(240px,70vw\)\] sm:w-\[264px\]/)
  assert.match(source, /aspect-\[5\/4\].*group\/single/)
  assert.match(source, /w-full h-full rounded-xl object-cover object-center/)
  assert.match(source, /openLightbox\(chatMediaSource\(m\), allChatImages, singleImageIdx/)
  assert.equal(source.includes('max-h-72'), false)
})

test('message timeline uses a single consistent vertical spacing rhythm', () => {
  const conversation = readFileSync(new URL('../src/pages/ChatConversation.jsx', import.meta.url), 'utf8')
  const css = readFileSync(new URL('../src/index.css', import.meta.url), 'utf8')
  const swipeable = readFileSync(new URL('../src/components/SwipeableMessageBubble.jsx', import.meta.url), 'utf8')

  // No competing space-y-1.5 margin-block-end + :has(+ .chat-message-row) reset.
  assert.match(
    conversation,
    /ref=\{messagesContentRef\} className="relative z-10 flex w-full min-w-0 max-w-full flex-col overflow-x-clip px-3 py-4 sm:px-6"/
  )
  assert.doesNotMatch(css, /\.chat-message-row:has\(\+ \.chat-message-row\)/)

  // Every row uses 4px intra-group (mt-1), 12px/14px group break (mt-3 sm:mt-3.5),
  // and mt-0 right after a date divider's my-3 so spacing stays symmetrical.
  const marginExpr = /\$\{showDateDivider \? 'mt-0' : isFirstInGroup \? 'mt-3 sm:mt-3\.5' : 'mt-1'\}/g
  assert.equal((source.match(marginExpr) || []).length, 2)
  assert.doesNotMatch(source, /isImage \|\| isAlbum \? 'mt-2' : 'mt-0\.5'/)
  assert.doesNotMatch(source, /isLastInGroup \? 'mb-2' : 'mb-1'/)
  assert.match(source, /data-room-notice=""/)
  assert.match(source, /chat-message-row flex flex-col items-center text-center \$\{showDateDivider \? 'mt-0' : 'mt-3 sm:mt-3\.5'\}/)

  // Resting bubbles do not hold permanent composited transform layers.
  assert.match(swipeable, /const isTransforming = offsetX !== 0 \|\| isAnimating \|\| isPressed \|\| isHighlighted/)
  assert.match(swipeable, /isTransforming \? 'will-change-transform' : ''/)
  assert.match(css, /\.animate-bubble-user \{[^}]*backwards;/)
  assert.match(css, /\.animate-bubble-peer \{[^}]*backwards;/)
})
