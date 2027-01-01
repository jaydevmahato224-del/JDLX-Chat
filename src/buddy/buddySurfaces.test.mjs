import assert from 'node:assert/strict'
import test from 'node:test'
import {
  BUDDY_HINT_TARGETS,
  classifySearchCategory,
  collectBuddySurfaces,
  computeAvatarClipBottom,
  computeProfilePerchSpot,
  computeProfileSurfaceSeat,
  computeSearchScanX,
  computeSurfacePerchSeat,
  computeTargetAwareTooltip,
  computeTargetHighlightBox,
  computeVibeSeekSeat,
  computeVibeSheetSeat,
  computeYouTubePopupSeat,
  doesBoxOverlapRect,
  findDropSurfacePerch,
  findDropYouTubePopupPerch,
  findHintTarget,
  findProfileDropSpot,
  findVibeSheetDropSpot,
  getProfileSurfaceLinePool,
  getVibeSheetLinePool,
  getYouTubePopupObstacle,
  isSearchInputElement,
  isVibeSeekBarVisible,
  pickAutonomousSurface,
  pickClearRoamX,
  readSeekBarProgress,
  resolveProfileFieldFocus,
} from './buddySurfaces.js'
import { BUDDY_REACTIONS } from './buddyManifest.js'
import { findDropBubblePerch, pickChatBubblePerch, pickTypingComposerAntic } from './buddyEngine.js'

function mockEl({
  tagName = 'DIV',
  attrs = {},
  rect = { left: 20, top: 200, right: 200, bottom: 380, width: 180, height: 180 },
  dataset = {},
  hidden = false,
  inert = false,
  disabled = false,
  readOnly = false,
  closestMap = {},
  parentElement = null,
} = {}) {
  return {
    tagName,
    hidden,
    inert,
    disabled,
    readOnly,
    dataset,
    parentElement,
    isConnected: true,
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    getBoundingClientRect: () => rect,
    closest: (sel) => {
      for (const [k, v] of Object.entries(closestMap)) {
        if (sel.includes(k)) return v
      }
      return null
    },
  }
}

test('search detector recognizes every app search bar and never reads input values', () => {
  let valueRead = false
  const makeSecretInput = (opts) => {
    const el = mockEl(opts)
    Object.defineProperty(el, 'value', {
      get() {
        valueRead = true
        return 'private-query-never-read'
      },
    })
    return el
  }

  const vibeSearch = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'search', 'aria-label': 'Search music tracks, artists or tags', placeholder: 'Songs, artists or moods' },
    closestMap: { '.vd-search': {} },
  })
  const chatListSearch = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'text', role: 'searchbox', 'aria-label': 'Search chats or friends', placeholder: 'Search chats or friends' },
  })
  const msgSearch = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'text', placeholder: 'Search messages with Alex…', 'aria-label': 'Search messages with Alex' },
  })
  const peopleSearch = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'text', 'aria-label': 'Search people by username, name, email or phone' },
  })
  const passwordInput = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'password', placeholder: 'Search password' },
  })
  const normalComposer = makeSecretInput({
    tagName: 'TEXTAREA',
    attrs: { placeholder: 'Type a message' },
  })
  const disabledSearch = makeSecretInput({
    tagName: 'INPUT',
    attrs: { type: 'search' },
    disabled: true,
  })

  assert.equal(isSearchInputElement(vibeSearch), true)
  assert.equal(isSearchInputElement(chatListSearch), true)
  assert.equal(isSearchInputElement(msgSearch), true)
  assert.equal(isSearchInputElement(peopleSearch), true)
  assert.equal(isSearchInputElement(passwordInput), false)
  assert.equal(isSearchInputElement(normalComposer), false)
  assert.equal(isSearchInputElement(disabledSearch), false)

  assert.equal(classifySearchCategory(vibeSearch), 'music')
  assert.equal(classifySearchCategory(chatListSearch), 'chats')
  assert.equal(classifySearchCategory(msgSearch), 'messages')
  assert.equal(classifySearchCategory(peopleSearch), 'people')
  assert.equal(valueRead, false, 'search detection must never read input value text')
})

test('grid card perch stays clear of top-right actions and control seat faces the target', () => {
  const viewport = { left: 0, top: 0, w: 390, h: 844 }

  // Vibe track card: Buddy perches on left-top edge so `+` add-to-queue stays clear
  const trackSeat = computeSurfacePerchSeat(
    { left: 16, top: 240, right: 186, bottom: 420, width: 170, height: 180 },
    { kind: 'grid_card', feature: 'vibe_track', viewport, spriteSize: 46, avoidTopRightPx: 42 }
  )
  assert.equal(trackSeat.anchorMode, 'top')
  assert.equal(trackSeat.y, 240 - 46 + 6)
  assert.ok(trackSeat.x + 46 <= 186 - 42)

  // Control near right edge (e.g. Add Friend / Stream settings ⋮): sits to the LEFT facing RIGHT
  const rightBtnSeat = computeSurfacePerchSeat(
    { left: 332, top: 18, right: 374, bottom: 60, width: 42, height: 42 },
    { kind: 'control', feature: 'vibe_settings', viewport, spriteSize: 46 }
  )
  assert.equal(rightBtnSeat.anchorMode, 'beside_left')
  assert.equal(rightBtnSeat.facing, 'right')
  assert.ok(rightBtnSeat.x + 46 <= 332)

  // Control near left edge (e.g. Profile avatar): sits to the RIGHT facing LEFT
  const leftBtnSeat = computeSurfacePerchSeat(
    { left: 12, top: 18, right: 56, bottom: 62, width: 44, height: 44 },
    { kind: 'control', feature: 'profile_settings', viewport, spriteSize: 46 }
  )
  assert.equal(leftBtnSeat.anchorMode, 'beside_right')
  assert.equal(leftBtnSeat.facing, 'left')
  assert.ok(leftBtnSeat.x >= 56)

  // Grid card flush against top edge still gets a safe non-null fallback for guided explanations
  const topCardSeat = computeSurfacePerchSeat(
    { left: 14, top: 10, right: 376, bottom: 180, width: 362, height: 170 },
    { kind: 'grid_card', feature: 'vibe_spotlight', viewport, spriteSize: 46 }
  )
  assert.ok(topCardSeat)
  assert.ok(topCardSeat.y >= 4)
})

test('search scan position sweeps smoothly and stays bounded clear of trailing icons', () => {
  const rect = { left: 20, top: 80, right: 370, bottom: 126, width: 350, height: 46 }
  const x0 = computeSearchScanX(rect, 0, { feature: 'vibe_search', viewport: { left: 0, w: 390 }, spriteSize: 46 })
  const xMid = computeSearchScanX(rect, 12, { feature: 'vibe_search', viewport: { left: 0, w: 390 }, spriteSize: 46 })
  const xBack = computeSearchScanX(rect, 24, { feature: 'vibe_search', viewport: { left: 0, w: 390 }, spriteSize: 46 })
  assert.ok(x0 < xMid)
  assert.equal(x0, xBack)
  assert.ok(xMid + 46 <= rect.right - 88)
})

test('collectBuddySurfaces discovers Vibe grids, prefers playing track, and skips quiet pages', () => {
  const currentCard = mockEl({
    dataset: { current: 'true' },
    rect: { left: 16, top: 260, right: 186, bottom: 450, width: 170, height: 190 },
  })
  const secondCard = mockEl({
    dataset: { current: 'false' },
    rect: { left: 202, top: 260, right: 372, bottom: 450, width: 170, height: 190 },
  })
  const hiddenCard = mockEl({
    hidden: true,
    rect: { left: 16, top: 470, right: 186, bottom: 650, width: 170, height: 180 },
  })
  const offscreenCard = mockEl({
    rect: { left: 16, top: 960, right: 186, bottom: 1140, width: 170, height: 180 },
  })

  const doc = {
    querySelectorAll(sel) {
      if (sel.includes('[data-current="true"]')) return [currentCard]
      if (sel.includes('.vd-track')) return [currentCard, secondCard, hiddenCard, offscreenCard]
      return []
    },
  }

  assert.deepEqual(collectBuddySurfaces(doc, { pageMode: 'quiet', isVibeRoute: false }), [])

  const found = collectBuddySurfaces(doc, {
    pageMode: 'vibe',
    isVibeRoute: true,
    viewport: { left: 0, top: 0, w: 390, h: 844 },
    roomBottom: 740,
    spriteSize: 46,
  })
  assert.equal(found.length, 2)
  assert.equal(pickAutonomousSurface(found, { preferCurrentTrack: true })?.el, currentCard)

  const dropped = findDropSurfacePerch({ surfaces: found, dropX: 225, dropY: 222, spriteSize: 46 })
  assert.equal(dropped?.el, secondCard)
  assert.equal(dropped?.seat.y, 260 - 46 + 6)
  assert.equal(findDropSurfacePerch({ surfaces: found, dropX: 225, dropY: 600, spriteSize: 46 }), null)
})

test('findHintTarget and target-aware tooltip point to visible options without covering them', () => {
  const settingsBtn = mockEl({
    tagName: 'BUTTON',
    rect: { left: 332, top: 18, right: 374, bottom: 60, width: 42, height: 42 },
  })
  const doc = {
    querySelectorAll(sel) {
      if (sel.includes('Stream settings and more')) return [settingsBtn]
      return []
    },
  }

  assert.ok(BUDDY_HINT_TARGETS.vibe_default_home_tip.length > 0)
  const target = findHintTarget(doc, 'vibe_default_home_tip', {
    viewport: { left: 0, top: 0, w: 390, h: 844 },
    roomBottom: 740,
    spriteSize: 46,
  })
  assert.equal(target?.el, settingsBtn)
  assert.equal(target?.kind, 'control')
  assert.equal(target?.seat.facing, 'right')

  const box = computeTargetHighlightBox(settingsBtn.getBoundingClientRect(), { left: 0, top: 0, w: 390, h: 844 }, 740)
  assert.ok(box.left <= 332 && box.left + box.width >= 374)

  const tip = computeTargetAwareTooltip({
    targetRect: settingsBtn.getBoundingClientRect(),
    bodyX: target.seat.x,
    bodyY: target.seat.y,
    spriteSize: 46,
    popup: { left: 0, top: 0, right: 390, bottom: 740 },
    tooltipWidth: 238,
    estimatedHeight: 132,
  })
  assert.ok(tip.left >= 12 && tip.left + tip.width <= 378)
  assert.ok(tip.top >= 60, 'tooltip should sit cleanly below top-bar target without covering it')
})

test('profile avatar emerge clip mask and perch spots stay crisp with zero overlap', () => {
  // Hidden behind photo top border (avatarTop = 260, spriteSize = 56)
  assert.equal(computeAvatarClipBottom(268, 56, 260), 62)
  // Halfway peeking over the photo border
  assert.equal(computeAvatarClipBottom(228, 56, 260), 22)
  // Fully cleared above the photo top border -> clip turns off cleanly!
  assert.equal(computeAvatarClipBottom(200, 56, 260), 0)

  const desktopViewport = { left: 0, top: 0, w: 1280, h: 720 }
  const dialogRect = { left: 352, top: 144, right: 928, bottom: 684, width: 576, height: 540 }
  const cardRect = { left: 372, top: 268, right: 908, bottom: 396, width: 536, height: 128 }
  const avatarRect = { left: 388, top: 284, right: 484, bottom: 380, width: 96, height: 96 }

  // Desktop wide card with clear open right pocket -> sits inside card facing the photo
  const cardSpot = computeProfilePerchSpot({
    avatarRect,
    cardRect,
    contentRight: 710,
    dialogRect,
    viewport: desktopViewport,
    spriteSize: 56,
  })
  assert.equal(cardSpot.anchorMode, 'profile_card_right')
  assert.equal(cardSpot.facing, 'left')
  assert.ok(cardSpot.x >= 710 + 18)
  assert.ok(cardSpot.x + 56 <= cardRect.right)

  // Long name / tight card -> lands cleanly on the modal's golden top rim
  const rimSpot = computeProfilePerchSpot({
    avatarRect,
    cardRect,
    contentRight: 870,
    dialogRect,
    viewport: desktopViewport,
    spriteSize: 56,
  })
  assert.equal(rimSpot.anchorMode, 'profile_modal_rim')
  assert.equal(rimSpot.y, dialogRect.top - 56 + 6)
  assert.ok(rimSpot.x + 56 <= dialogRect.right - 50)

  // Narrow mobile sheet flush near top -> tucks inside header clear of close button
  const mobileSpot = computeProfilePerchSpot({
    avatarRect: { left: 16, top: 180, right: 96, bottom: 260, width: 80, height: 80 },
    cardRect: { left: 12, top: 164, right: 378, bottom: 288, width: 366, height: 124 },
    contentRight: 340,
    dialogRect: { left: 0, top: 32, right: 390, bottom: 844, width: 390, height: 812 },
    viewport: { left: 0, top: 0, w: 390, h: 844 },
    spriteSize: 46,
  })
  assert.equal(mobileSpot.anchorMode, 'profile_header_right')
  assert.ok(mobileSpot.x + 46 <= 390 - 50)
})

test('findProfileDropSpot snaps to Display Name, Username, Bio, Tabs, and Footer without blocking Done', () => {
  const viewport = { left: 0, top: 0, w: 1280, h: 720 }
  const dialogRect = { left: 352, top: 120, right: 928, bottom: 660, width: 576, height: 540 }
  const scrollRect = { left: 352, top: 248, right: 928, bottom: 604, width: 576, height: 356 }

  const detailsCard = mockEl({
    attrs: { 'data-buddy-surface': 'profile_details' },
    rect: { left: 372, top: 416, right: 908, bottom: 720, width: 536, height: 304 },
  })
  const nameBar = mockEl({
    attrs: { 'data-buddy-surface': 'display_name' },
    rect: { left: 388, top: 454, right: 892, bottom: 498, width: 504, height: 44 },
  })
  const userBar = mockEl({
    attrs: { 'data-buddy-surface': 'username' },
    rect: { left: 388, top: 532, right: 892, bottom: 576, width: 504, height: 44 },
  })
  const footerBar = mockEl({
    attrs: { 'data-buddy-surface': 'profile_footer' },
    rect: { left: 352, top: 604, right: 928, bottom: 660, width: 576, height: 56 },
  })

  const scroller = { getBoundingClientRect: () => scrollRect }
  const dialog = {
    getBoundingClientRect: () => dialogRect,
    getAttribute: (k) => (k === 'data-buddy-profile-tab' ? 'profile' : null),
    querySelector: (sel) => (sel === '.overflow-y-auto' ? scroller : null),
    querySelectorAll: (sel) => (sel === '[data-buddy-surface]' ? [detailsCard, nameBar, userBar, footerBar] : []),
  }
  const doc = {
    querySelector: (sel) => (sel === '[data-buddy-profile-dialog="true"]' ? dialog : null),
  }

  // Dropping onto Display Name bar MUST win over the larger parent profile_details card!
  const onName = findProfileDropSpot({ doc, dropX: 520, dropY: 422, viewport, spriteSize: 56 })
  assert.equal(onName?.feature, 'display_name')
  assert.equal(onName?.el, nameBar)
  assert.equal(onName?.y, 454 - 56 + 6)
  assert.ok(onName.x >= 388 && onName.x + 56 <= 892)

  // Dropping on Username bar selects username
  const onUser = findProfileDropSpot({ doc, dropX: 640, dropY: 510, viewport, spriteSize: 56 })
  assert.equal(onUser?.feature, 'username')
  assert.equal(onUser?.y, 532 - 56 + 6)

  // Dropping near far right of Footer keeps the Done button clear!
  const onFooter = findProfileDropSpot({ doc, dropX: 860, dropY: 575, viewport, spriteSize: 56 })
  assert.equal(onFooter?.feature, 'profile_footer')
  assert.ok(onFooter.x + 56 <= footerBar.getBoundingClientRect().right - 92)

  // Modal top rim works cleanly too
  const onRim = findProfileDropSpot({ doc, dropX: 580, dropY: 82, viewport, spriteSize: 56 })
  assert.equal(onRim?.feature, 'profile_modal_rim')
  assert.equal(onRim?.y, dialogRect.top - 56 + 6)

  // Every Profile field focus helper ignores input value text (zero PII!)
  let readSecret = false
  const nameInput = mockEl({ attrs: { 'data-buddy-field': 'display_name' } })
  Object.defineProperty(nameInput, 'value', { get() { readSecret = true; return 'Secret Name' } })
  assert.equal(resolveProfileFieldFocus(nameInput), 'display_name')
  assert.equal(resolveProfileFieldFocus(mockEl({ attrs: { 'data-buddy-field': 'bio' }, readOnly: true })), null)
  assert.equal(readSecret, false)

  // All Profile surface dialogue pools exist and are non-empty
  for (const key of ['display_name', 'username', 'bio', 'profile_card', 'profile_tabs', 'buddy_settings', 'settings_card', 'security_card', 'profile_details', 'profile_footer', 'profile_modal_rim']) {
    const pool = getProfileSurfaceLinePool(key)
    assert.ok(Array.isArray(BUDDY_REACTIONS[pool]) && BUDDY_REACTIONS[pool].length > 0, `Missing dialogue pool for ${key}`)
  }
  assert.ok(computeProfileSurfaceSeat(nameBar.getBoundingClientRect(), { feature: 'display_name', viewport, spriteSize: 56 }).x > 388)
})

test('computeVibeSheetSeat and findVibeSheetDropSpot keep Buddy clear of controls and tabs', () => {
  const viewport = { left: 0, top: 0, w: 1280, h: 720 }
  const sheetRect = { left: 428, right: 852, top: 80, bottom: 680, width: 424, height: 600 }
  const artRect = { left: 536, right: 744, top: 150, bottom: 358, width: 208, height: 208 }
  const queueHdrRect = { left: 444, right: 836, top: 146, bottom: 196, width: 392, height: 50 }

  const rimSeat = computeVibeSheetSeat(sheetRect, { feature: 'vibe_player_sheet', viewport, spriteSize: 56 })
  assert.equal(rimSeat.anchorMode, 'vibe_player_sheet')
  assert.equal(rimSeat.y, 80 - 56 + 8)
  assert.ok(rimSeat.x >= sheetRect.left + 14 && rimSeat.x + 56 <= sheetRect.right - 14)

  // Low-top mobile sheet stays clamped inside viewport
  const mobileSeat = computeVibeSheetSeat({ left: 0, right: 360, top: 20, bottom: 720, width: 360, height: 700 }, {
    feature: 'vibe_player_sheet',
    viewport: { left: 0, top: 0, w: 360, h: 740 },
    spriteSize: 46,
  })
  assert.ok(mobileSeat.y >= 4)

  const artEl = mockEl({ attrs: { 'data-buddy-surface': 'vibe_player_art' }, rect: artRect })
  const queueHdrEl = mockEl({ attrs: { 'data-buddy-surface': 'vibe_player_queue_hdr' }, rect: queueHdrRect })
  const sheetEl = {
    ...mockEl({
      attrs: { 'data-buddy-player-sheet': 'true', 'data-buddy-surface': 'vibe_player_sheet' },
      rect: sheetRect,
    }),
    querySelectorAll: (sel) => (sel === '[data-buddy-surface]' ? [artEl, queueHdrEl] : []),
  }
  const doc = {
    querySelector: (sel) => (sel === '[data-buddy-player-sheet="true"]' ? sheetEl : null),
  }

  const onArt = findVibeSheetDropSpot({ doc, dropX: 600, dropY: 112, viewport, spriteSize: 56 })
  assert.equal(onArt?.feature, 'vibe_player_art')
  assert.equal(onArt?.y, artRect.top - 56 + 8)

  const onRim = findVibeSheetDropSpot({ doc, dropX: 760, dropY: 44, viewport, spriteSize: 56 })
  assert.equal(onRim?.feature, 'vibe_player_sheet')
  assert.equal(onRim?.y, sheetRect.top - 56 + 8)

  for (const [feature, playing] of [['vibe_player_sheet', true], ['vibe_player_sheet', false], ['vibe_player_art', true], ['vibe_player_queue_hdr', true], ['vibe_player_seek', true], ['vibe_player_seek', false]]) {
    const pool = getVibeSheetLinePool(feature, playing)
    assert.ok(Array.isArray(BUDDY_REACTIONS[pool]) && BUDDY_REACTIONS[pool].length > 0, `Missing pool ${pool}`)
  }
})

test('progress-bar perch tracks live playback position, respects visibility, and clips at scroll header', () => {
  const viewport = { left: 0, top: 0, w: 1280, h: 720 }
  const seekRect = { left: 395, right: 885, top: 580, bottom: 602, width: 490, height: 22 }

  // Progress reader handles numeric range attributes, CSS fallback, and clamps cleanly
  assert.equal(readSeekBarProgress({ min: '0', max: '185', value: '45' }), 45 / 185)
  assert.equal(readSeekBarProgress({ min: '0', max: '185', value: '999' }), 1)
  assert.equal(readSeekBarProgress({ min: '0', max: '0', value: '0', style: { getPropertyValue: () => '42.5%' } }), 0.425)
  assert.equal(readSeekBarProgress({ min: '0', max: '1', value: '0' }), 0)

  // At 0%, Buddy sits cleanly on left edge of progress bar; at 100%, right edge
  const atStart = computeVibeSeekSeat(seekRect, { progress: 0, viewport, spriteSize: 56 })
  const atQuarter = computeVibeSeekSeat(seekRect, { progress: 45 / 185, viewport, spriteSize: 56 })
  const atEnd = computeVibeSeekSeat(seekRect, { progress: 1, viewport, spriteSize: 56 })
  assert.equal(atStart.anchorMode, 'vibe_player_seek')
  assert.equal(atStart.x, seekRect.left)
  assert.ok(atQuarter.x > atStart.x && atQuarter.x < atEnd.x)
  assert.equal(atEnd.x, seekRect.right - 56)

  // Buddy's feet sit directly above the centered 14px yellow thumb (trackCenterY - 7)
  const expectedY = Math.round((seekRect.top + seekRect.height / 2) - 7 - 56 * 0.905)
  assert.equal(atQuarter.y, expectedY)
  assert.equal(atQuarter.clipTopPx, 0)

  // When scrolled near the top of the sheet body, clipTopPx trims Buddy cleanly behind the tab bar
  const scrolledSeat = computeVibeSeekSeat(
    { ...seekRect, top: 380, bottom: 402 },
    { progress: 0.5, viewport, bounds: { left: 0, right: 1280, top: 360, bottom: 720 }, spriteSize: 56 }
  )
  assert.ok(scrolledSeat.clipTopPx > 0)

  // Visibility check rejects hidden Queue-tab seek bar, disconnected node, and scrolled-away bar
  const visibleSeek = mockEl({
    tagName: 'INPUT',
    attrs: { 'data-buddy-surface': 'vibe_player_seek', min: '0', max: '185', value: '45' },
    rect: seekRect,
  })
  const hiddenQueueSeek = mockEl({
    tagName: 'INPUT',
    attrs: { 'data-buddy-surface': 'vibe_player_seek', min: '0', max: '185', value: '45' },
    rect: seekRect,
    closestMap: { '[hidden]': {} },
  })
  const scrolledOutSeek = mockEl({
    tagName: 'INPUT',
    attrs: { 'data-buddy-surface': 'vibe_player_seek', min: '0', max: '185', value: '45' },
    rect: { ...seekRect, top: -40, bottom: -18 },
  })
  assert.equal(isVibeSeekBarVisible(visibleSeek, viewport, 720), true)
  assert.equal(isVibeSeekBarVisible(hiddenQueueSeek, viewport, 720), false)
  assert.equal(isVibeSeekBarVisible(scrolledOutSeek, viewport, 720), false)
  assert.equal(isVibeSeekBarVisible({ ...visibleSeek, isConnected: false }, viewport, 720), false)

  // Drop spot prefers visible progress bar and ignores it while hidden
  const sheetRect = { left: 0, right: 1280, top: 300, bottom: 720, width: 1280, height: 420 }
  const makeDoc = (seekEl) => {
    const sheetEl = {
      ...mockEl({
        attrs: { 'data-buddy-player-sheet': 'true', 'data-buddy-surface': 'vibe_player_sheet' },
        rect: sheetRect,
      }),
      querySelectorAll: (sel) => (sel === '[data-buddy-surface]' ? [seekEl] : []),
    }
    return {
      querySelector: (sel) => (sel === '[data-buddy-player-sheet="true"]' ? sheetEl : null),
    }
  }
  const onSeek = findVibeSheetDropSpot({ doc: makeDoc(visibleSeek), dropX: 500, dropY: 540, viewport, spriteSize: 56 })
  assert.equal(onSeek?.feature, 'vibe_player_seek')
  assert.equal(onSeek?.x, atQuarter.x)
  assert.equal(onSeek?.y, atQuarter.y)
  assert.equal(findVibeSheetDropSpot({ doc: makeDoc(hiddenQueueSeek), dropX: 500, dropY: 540, viewport, spriteSize: 56 }), null)
})

test('YouTube popup player is recognized as an obstacle and perchable card across chat and Vibe', () => {
  const viewport = { left: 0, top: 0, w: 1280, h: 720 }
  const frameRect = { left: 904, top: 416, right: 1264, bottom: 618, width: 360, height: 202 }
  const hostRect = { left: 904, top: 402, right: 1264, bottom: 632, width: 360, height: 230 }
  const expandedHostRect = { left: 904, top: 365, right: 1264, bottom: 632, width: 360, height: 267 }

  const makeYtDoc = ({ mode = 'floating', surface = 'legacy', chrome = 'hidden', rect = hostRect, frame = frameRect, barHeight = 0 } = {}) => {
    const frameEl = mockEl({ rect: frame })
    const barEl = mockEl({ rect: { left: rect.left, top: rect.top, right: rect.right, bottom: rect.top + barHeight, width: rect.width, height: barHeight } })
    const hostEl = {
      ...mockEl({
        attrs: { 'data-mode': mode, 'data-surface': surface, 'data-chrome': chrome },
        dataset: { mode, surface, chrome },
        rect,
      }),
      querySelector: (sel) => {
        if (sel === '.jdlx-yt-frame-wrap') return frameEl
        if (sel === '.jdlx-yt-bar-collapse') return barEl
        return null
      },
    }
    return {
      hostEl,
      querySelector: (sel) => (sel === '.jdlx-yt-host' ? hostEl : null),
      querySelectorAll: () => [],
    }
  }

  // Collapsed chrome: feet perch right on top of frameRect (zero iframe occlusion, grabber pill clear)
  const collapsedDoc = makeYtDoc()
  const obstacle = getYouTubePopupObstacle(collapsedDoc, viewport, 650)
  assert.ok(obstacle)
  assert.equal(obstacle.hasVisibleBar, false)
  assert.equal(obstacle.anchorTop, frameRect.top)
  const topSeat = computeYouTubePopupSeat(obstacle, { viewport, roomBottom: 650, spriteSize: 56, currentX: 1200 })
  assert.equal(topSeat.anchorMode, 'top')
  assert.equal(topSeat.y, Math.round(frameRect.top - Math.round(56 * 0.905)))
  assert.ok(topSeat.x >= obstacle.grabberCenterX + 32 || topSeat.x + 56 <= obstacle.grabberCenterX - 32)
  assert.equal(doesBoxOverlapRect({ left: topSeat.x, top: topSeat.y, right: topSeat.x + 56, bottom: topSeat.y + 56 }, frameRect, -6), false)

  // Expanded controls bar: Buddy moves cleanly ABOVE the expanded bar
  const expandedObs = getYouTubePopupObstacle(makeYtDoc({ chrome: 'visible', rect: expandedHostRect, barHeight: 37 }), viewport, 650)
  assert.equal(expandedObs.hasVisibleBar, true)
  const expandedSeat = computeYouTubePopupSeat(expandedObs, { viewport, roomBottom: 650, spriteSize: 56 })
  assert.equal(expandedSeat.y, Math.round(expandedHostRect.top - Math.round(56 * 0.905)))

  // Dragged near top edge: falls back beside the popup instead of clipping off-screen or hiding behind video
  const topEdgeObs = getYouTubePopupObstacle(
    makeYtDoc({ rect: { left: 904, top: 4, right: 1264, bottom: 234, width: 360, height: 230 }, frame: { left: 904, top: 18, right: 1264, bottom: 220, width: 360, height: 202 } }),
    viewport,
    650
  )
  const besideSeat = computeYouTubePopupSeat(topEdgeObs, { viewport, roomBottom: 650, spriteSize: 56 })
  assert.equal(besideSeat.anchorMode, 'beside_left')
  assert.ok(besideSeat.x + 56 <= 904)

  // Fullscreen mode is ignored (managed by fullscreen theater z-layer)
  assert.equal(getYouTubePopupObstacle(makeYtDoc({ mode: 'fullscreen' }), viewport, 650), null)

  // Manual drop onto popup rim snaps to yt_popup
  const drop = findDropYouTubePopupPerch(collapsedDoc, { dropX: 1180, dropY: 372, viewport, roomBottom: 650, spriteSize: 56 })
  assert.equal(drop?.feature, 'yt_popup')
  assert.equal(drop?.seat.anchorMode, 'top')

  // Roam destination, bubble perch, bubble drop, and typing antic all avoid the popup rect
  const safeX = pickClearRoamX({ minX: 400, maxX: 1220, floorY: 586, spriteSize: 56, obstacleRect: frameRect, preferredX: 1180 })
  assert.ok(safeX != null && safeX + 56 <= frameRect.left - 8)

  const containerRect = { left: 390, top: 120, right: 1270, bottom: 650, width: 880, height: 530 }
  const blockedBubble = { id: 'b1', side: 'right', rect: { left: 980, top: 520, right: 1240, bottom: 580, width: 260, height: 60 } }
  const clearBubble = { id: 'b2', side: 'left', rect: { left: 420, top: 480, right: 640, bottom: 540, width: 220, height: 60 } }
  assert.equal(
    pickChatBubblePerch({ bubbles: [blockedBubble, clearBubble], containerRect, viewportW: 1280, spriteSize: 56, obstacles: [frameRect], rand: () => 0.1 })?.id,
    'b2'
  )
  assert.equal(
    findDropBubblePerch({ bubbles: [blockedBubble], containerRect, dropX: 1160, dropY: 472, viewportW: 1280, spriteSize: 56, obstacles: [frameRect] }),
    null
  )
  const typing = pickTypingComposerAntic({
    composerRect: { left: 390, top: 654, right: 1270, bottom: 710, width: 880, height: 56 },
    roomBottom: 650,
    viewportW: 1280,
    spriteSize: 56,
    obstacles: [frameRect],
    triggerChance: 1,
    rand: () => 0.95,
  })
  assert.ok(typing && typing.x + 56 <= frameRect.left)
  assert.ok(Array.isArray(BUDDY_REACTIONS.yt_popup_perch) && BUDDY_REACTIONS.yt_popup_perch.length > 0)
})

test('hidden_chats_access targets the All pill and seats Buddy cleanly underneath it', () => {
  assert.equal(BUDDY_HINT_TARGETS.hidden_chats_access[0].feature, 'all_chats_pill')
  assert.equal(BUDDY_HINT_TARGETS.hidden_chats_access[0].preferSide, 'below')
  const allPillRect = { left: 12, top: 112, right: 88, bottom: 144, width: 76, height: 32 }
  const seat = computeSurfacePerchSeat(allPillRect, {
    kind: 'control',
    feature: 'all_chats_pill',
    viewport: { left: 0, top: 0, w: 390, h: 844 },
    spriteSize: 46,
    preferSide: 'below',
  })
  assert.equal(seat?.anchorMode, 'below')
  assert.ok(seat.y >= allPillRect.bottom + 4, 'Buddy must sit below the filter pills so none are covered')
  assert.equal(seat.facing, 'right')
})
