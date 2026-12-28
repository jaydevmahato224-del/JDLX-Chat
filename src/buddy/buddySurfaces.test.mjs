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
  computeVibeSheetSeat,
  findDropSurfacePerch,
  findHintTarget,
  findProfileDropSpot,
  findVibeSheetDropSpot,
  getProfileSurfaceLinePool,
  getVibeSheetLinePool,
  isSearchInputElement,
  pickAutonomousSurface,
  resolveProfileFieldFocus,
} from './buddySurfaces.js'
import { BUDDY_REACTIONS } from './buddyManifest.js'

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

  for (const [feature, playing] of [['vibe_player_sheet', true], ['vibe_player_sheet', false], ['vibe_player_art', true], ['vibe_player_queue_hdr', true]]) {
    const pool = getVibeSheetLinePool(feature, playing)
    assert.ok(Array.isArray(BUDDY_REACTIONS[pool]) && BUDDY_REACTIONS[pool].length > 0, `Missing pool ${pool}`)
  }
})
