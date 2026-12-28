/**
 * Versioned local manifest for JDLX Buddy — keeps costumes, expressions,
 * accessories, motion presets, and deterministic guidance rules modular so
 * future wardrobe/hint packs can plug in without touching the engine or UI.
 *
 * Strictly local: no paid services, no AI models, no rewards or purchases.
 */

export const BUDDY_MANIFEST_VERSION = '1.0.0'

export const BUDDY_MOTION_INTENSITIES = Object.freeze([
  { id: 'off', label: 'Off', speed: 1, amp: 0 },
  { id: 'calm', label: 'Calm', speed: 1.45, amp: 0.65 },
  { id: 'normal', label: 'Normal', speed: 1, amp: 1 },
  { id: 'lively', label: 'Lively', speed: 0.78, amp: 1.2 },
])

export const BUDDY_COSTUMES = Object.freeze([
  {
    id: 'classic_gold',
    label: 'Gold Hoodie',
    swatch: '#FFD348',
    hoodStops: ['#FFE889', '#FFD348', '#E99B13'],
    clothStops: ['#FFDF65', '#FFC735', '#ECA21B'],
    liningStops: ['#8E5C26', '#432D20'],
    pocketFill: '#F5B52B',
    pocketStroke: '#AF721B',
    pocketHighlight: '#FFE48C',
    hoodRim: '#FFD95D',
    hoodHighlight: '#FFF4BA',
    hemShade: '#D99A22',
    drawstringHighlight: '#FFF0A7',
    sleeveHighlight: '#FFF1A2',
    badgeBg: '#34333A',
    badgeText: '#FFF1BA',
    headphoneAccent: '#FFD447',
  },
  {
    id: 'obsidian_night',
    label: 'Obsidian',
    swatch: '#2E3440',
    hoodStops: ['#4A5263', '#2E3440', '#181B22'],
    clothStops: ['#3E4554', '#272C36', '#15181F'],
    liningStops: ['#4C3A16', '#21190B'],
    pocketFill: '#242933',
    pocketStroke: '#14171D',
    pocketHighlight: '#677185',
    hoodRim: '#FACC15',
    hoodHighlight: '#909AB0',
    hemShade: '#1A1E26',
    drawstringHighlight: '#FDE047',
    sleeveHighlight: '#7E889C',
    badgeBg: '#FACC15',
    badgeText: '#171204',
    headphoneAccent: '#FACC15',
  },
  {
    id: 'mint_chill',
    label: 'Mint Chill',
    swatch: '#34D399',
    hoodStops: ['#A7F3D0', '#34D399', '#059669'],
    clothStops: ['#6EE7B7', '#10B981', '#047857'],
    liningStops: ['#115E59', '#0F2E2B'],
    pocketFill: '#0EA371',
    pocketStroke: '#065F46',
    pocketHighlight: '#A7F3D0',
    hoodRim: '#6EE7B7',
    hoodHighlight: '#D1FAE5',
    hemShade: '#047857',
    drawstringHighlight: '#D1FAE5',
    sleeveHighlight: '#BBF7D0',
    badgeBg: '#062C23',
    badgeText: '#A7F3D0',
    headphoneAccent: '#6EE7B7',
  },
])

export const BUDDY_ACCESSORIES = Object.freeze([
  { id: 'headphones', label: 'Vibe Headphones', autoOnState: 'vibe' },
])

export const BUDDY_EXPRESSIONS = Object.freeze({
  default: { id: 'default', eyes: 'open', mouth: 'smile', blush: 0.72 },
  happy: { id: 'happy', eyes: 'open', mouth: 'grin', blush: 0.9 },
  sleepy: { id: 'sleepy', eyes: 'closed', mouth: 'soft', blush: 0.48 },
  curious: { id: 'curious', eyes: 'wide', mouth: 'smile', blush: 0.65 },
  wink: { id: 'wink', eyes: 'wink', mouth: 'grin', blush: 0.88 },
  excited: { id: 'excited', eyes: 'sparkle', mouth: 'grin', blush: 0.96 },
  ouch: { id: 'ouch', eyes: 'ouch', mouth: 'wavy', blush: 0.9 },
  dizzy: { id: 'dizzy', eyes: 'dizzy', mouth: 'wavy', blush: 0.72 },
  fainted: { id: 'fainted', eyes: 'ko', mouth: 'tongue', blush: 0.4 },
  laugh: { id: 'laugh', eyes: 'laugh', mouth: 'grin', blush: 0.95 },
  innocent: { id: 'innocent', eyes: 'sparkle_wide', mouth: 'soft', blush: 0.92 },
  funny: { id: 'funny', eyes: 'funny', mouth: 'blep', blush: 0.9 },
  love: { id: 'love', eyes: 'hearts', mouth: 'grin', blush: 1 },
  miss: { id: 'miss', eyes: 'misty', mouth: 'soft', blush: 0.85 },
})

export const BUDDY_DEFAULT_PREFS = Object.freeze({
  manifestVersion: BUDDY_MANIFEST_VERSION,
  enabled: true,
  hintsEnabled: true,
  roamingEnabled: true,
  vibeIntegration: true,
  motionIntensity: 'normal',
  costumeId: 'classic_gold',
  accessoryIds: [],
  dismissedHints: {},
  seenHints: {},
})

/**
 * Deterministic, rule-based contextual hints. Zero AI, zero message-content
 * inspection, zero simulated clicks, zero automatic permission prompts.
 */
export const BUDDY_HINTS = Object.freeze([
  {
    id: 'first_launch',
    priority: 90,
    title: 'Hey! I’m JDLX Buddy',
    body: 'Tap me anytime for quick tips, or customize me in Profile → Settings.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => !ctx.seenHints.first_launch,
  },
  {
    id: 'repeated_error',
    priority: 100,
    title: 'Running into hiccups?',
    body: 'Check your connection or tap Retry on the failed action. I’ll keep out of your way.',
    ctaLabel: 'Got it',
    cooldownMs: 5 * 60 * 1000,
    when: (ctx) => ctx.repeatedErrorCount >= 2,
  },
  {
    id: 'empty_chat_list',
    priority: 80,
    title: 'Start your first chat',
    body: 'Tap Add Friend at the top right to connect and message privately.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.signals?.showFirstFriendAction && !ctx.isVibeRoute),
  },
  {
    id: 'chat_created_first',
    priority: 72,
    title: 'Ready to say hi?',
    body: 'You can send messages, voice notes, photos, videos, PDFs, or ZIP files here.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.signals?.activeRoomEmpty && !ctx.isVibeRoute),
  },
  {
    id: 'status_feature_intro',
    priority: 65,
    title: '24-hour Updates',
    body: 'Tap + on Your status to share a photo, video, song, or text moment.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.signals?.statusExpanded && !ctx.isVibeRoute),
  },
  {
    id: 'document_feature_tip',
    priority: 60,
    title: 'Share files easily',
    body: 'Pick Document to send PDFs or ZIP archives (up to 20 MB), or paste files right into chat.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.signals?.attachmentTrayOpen && !ctx.isVibeRoute),
  },
  {
    id: 'alert_nudge_context',
    priority: 58,
    title: 'Missed alerts tip',
    body: 'Enable notifications in the banner below if you want real-time calls and messages.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.signals?.alertNudgeMode && !ctx.isVibeRoute),
  },
  {
    id: 'vibe_first_use',
    priority: 75,
    title: 'Welcome to JDLX Vibe',
    body: 'Play any song and I’ll put on my headphones and dance along.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(ctx.isVibeRoute && ctx.prefs?.vibeIntegration),
  },
  {
    id: 'vibe_default_home_tip',
    priority: 68,
    title: 'Open straight on Vibe?',
    body: 'Set Vibe as your default home page so the app opens right here. Switch back anytime in ⋮ settings.',
    ctaLabel: 'Set Vibe home',
    actionId: 'set_default_home_vibe',
    oneTime: true,
    when: (ctx) => Boolean(
      ctx.isVibeRoute &&
      ctx.signals?.canSetDefaultHome &&
      ctx.signals?.defaultHome !== 'vibe'
    ),
  },
  {
    id: 'vibe_buffering_hint',
    priority: 70,
    title: 'Stream taking a moment',
    body: 'Slow connection? Try Retry or switch to a lower stream quality inside the player.',
    ctaLabel: 'Got it',
    cooldownMs: 3 * 60 * 1000,
    when: (ctx) => Boolean(ctx.isVibeRoute && (ctx.vibeStatus === 'error' || ctx.vibeSlowBuffering)),
  },
  {
    id: 'login_welcome',
    priority: 95,
    title: 'Hiii! 👋 Welcome to JDLX Chat',
    body: 'Sign in or create your private account whenever you’re ready. Tap or drag me anytime!',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => ctx.pageMode === 'login',
  },
  {
    id: 'support_tip',
    priority: 62,
    title: 'Need help?',
    body: 'Describe the issue and attach a screenshot or PDF — the team will look into it.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => ctx.pageMode === 'support',
  },
  {
    id: 'about_welcome',
    priority: 52,
    title: 'Hi from JDLX Buddy!',
    body: 'I’m your 2.5D companion. You can turn me on/off or change my outfit in Chat Settings.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => ctx.pageMode === 'about',
  },
  {
    id: 'inactivity_nudge',
    priority: 20,
    title: 'Taking a quick nap',
    body: 'Tap me anytime to wake me back up.',
    ctaLabel: 'Okay',
    cooldownMs: 20 * 60 * 1000,
    when: (ctx) => Boolean(ctx.isIdleNudgeReady && !ctx.isVibeRoute && ctx.vibeStatus !== 'playing'),
  },
])

export const BUDDY_TOUCH_LINES = Object.freeze({
  wave: 'Hey there!',
  bounce: 'Boop!',
  wink: 'Nice tap!',
  celebrate: 'Woohoo!',
  wake: 'I’m awake!',
  vibe: 'Grooving along!',
  think: 'Hmm, thinking…',
  peek: 'Peek-a-boo!',
  sit: 'Cozy spot!',
  slide: 'Wheee!',
  flip: 'Nailed it!',
  vibe_pause: 'Ready for the next beat!',
})

/**
 * Playful non-PII reaction dialogue pools for physics impacts, shaking,
 * fainting/recovery, and chat-room bubble perching.
 */
export const BUDDY_REACTIONS = Object.freeze({
  bump: ['Ouch!', 'Aaram se bhai!', 'Arre! Lag gayi!', 'Whoa, careful!'],
  wall_dizzy: ['Chakkar aa raha hai… 😵‍💫', 'Deewar itni hard kyun hai?!', 'Saare taare dikh gaye!', 'Duniya ghoom rahi hai!'],
  ceiling_bonk: ['Sar lag gaya bhai!', 'Ceiling ne rok liya!', 'Oof! Upar deewar thi!'],
  floor_slam: ['Dhap! Kamar toot gayi!', 'Zameen bahut tight hai!', 'Oof! Belly flop!'],
  fainted: ['Behos ho gaya main… 😵', 'Chai pila do koi…', 'System hang… 2 sec do!', 'Aakhon ke aage taare!'],
  recover: ['Uff… main zinda hoon!', 'Thoda slow feko bhai!', 'Okay okay, main theek hoon!', 'Phew… dimag hil gaya tha!'],
  shake_dizzy: ['Hilaao mat, chakkar aayega!', 'Washing machine nahi hoon!', 'Ruko ruko ruko!'],
  chat_sit: ['Mast jagah hai baithne ko!', 'Main bas chupchaap baitha hoon!', 'Nice chat vibe!', 'Arre waah!'],
  chat_new_msg: ['Ooh, naya message!', 'Sent! 🚀', 'Mast chal raha hai!'],
  composer_sit: ['Aram se likho, main hoon!', 'Badhiya likh rahe ho!', 'Ooh, typing vibes!'],
  composer_funny: ['Blep! 😜', 'Hehe… cute msg hai!', 'Ek emoji aur daalo!', 'Hmm? Kya likha?'],
  composer_peek: ['Kya type kar rahe ho?', 'Secret message? 👀', 'Main nahi dekh raha… shaayad!', 'Chupke se dekh raha hoon!'],
  composer_inspect: ['Ohhh… accha accha!', 'Wait, ek typo hai kya? JK!', 'Mast line lag rahi hai!', 'Pura dhyaan se dekh raha hoon!'],
  typing_slow: [
    'Bahut zyada time laga rahe ho likhne me yaar!',
    'Arre bhai, nibandh likh rahe ho kya?',
    'Soch-soch ke likh rahe ho na? Main wait kar raha hoon!',
    'Itna slow? Meri aankhein jhapak gayi!',
  ],
  typing_long: [
    'Arre waah, bahut bada message hai!',
    'Itna lamba msg? Book chhaap doge kya!',
    'Bro, essay mode ON hai kya? 😅',
    'Scroll karna padega isko padhne me!',
  ],
  drop_on_bubble: [
    'Yahan mast jagah hai!',
    'Is bubble pe baith gaya!',
    'Comfortable seat!',
    'Ooh, good spot!',
  ],
  sweet_love: [
    'Aww! ❤️ Dil jeet liya yaar!',
    'Hayee! Kitna pyaara message hai! 💕',
    'Blush ho gaya main toh! 💖',
    'Ohooo! Love in the air! ❤️',
  ],
  sweet_miss: [
    'Aww, dil pighal gaya! 🥺',
    'Ek tight hug meri taraf se! 🤗',
    'Jaldi milna dono! 💙',
    'Miss you vibes aa gayi… ✨',
  ],
  send_slow: [
    'Msg abhi tak jaa raha hai… net slow hai kya? 🐌',
    'Kabootar ja raha hai msg leke! 🕊️',
    'Sending… signal dhoondh raha hoon!',
    'Thoda wait yaar, atak gaya lagta hai!',
  ],
  send_very_slow: [
    'Arre bhai, abhi tak pending hi hai! Wi-Fi hila ke dekho!',
    'Kabootar rasta bhatak gaya lagta hai! 😂',
    'Main khud bhej doon kya ye msg? ⏳',
  ],
  send_slow_upload: [
    'File heavy lag rahi hai… upload chal raha hai!',
    'Bas thoda aur, upload ho raha hai! ⏳',
    'Badi file hai, aaram se jaa rahi hai!',
  ],
  send_recovered: [
    'Finally chala gaya! 🎉',
    'Phew! Send ho gaya bhai!',
    'Chalo, nikal gaya msg! 🚀',
  ],
  send_failed: [
    'Oops! Msg nahi gaya… Retry dabao!',
    'Network ne dhokha de diya! 😅',
  ],
  room_switch: [
    'Zoom! Doosri chat me aa gaya!',
    'New chat! Chalo yahan dekhte hain!',
    'Swish! Naya room, naye vibes!',
    'Pehle se zyada fast jump! ✨',
  ],
  login_hi: [
    'Hiii! Me hun aapka buddy!',
  ],
  login_welcome_line: [
    'Welcome to JDLX Chat! 👋',
  ],
  vibe_play: [
    'Play! Chalo vibe karte hain! 🎶',
    'Headphones ON! Mast lag raha hai! 🎧',
    'Ooh, music time! 🕺',
  ],
  vibe_track_change: [
    'Naya gaana! Feel aa raha hai! 🎧',
    'Ooh, mast track lagaya! ✨',
    'Next beat ready! 🎶',
  ],
  vibe_chill: [
    'Aankhein band… bas music! 😌',
    'Full chill vibe chal raha hai! 🎵',
  ],
  vibe_dj: [
    'DJ Buddy in the house! 🎧',
    'Uff, kya groove hai! 🔥',
  ],
  vibe_wave: [
    'Concert vibes! Haath upar! 🙌',
    'Naacho naacho! 💃',
  ],
  vibe_pause: [
    'Pause? Agla beat ready hai!',
    'Thoda break lete hain! ☕',
  ],
  header_fell: [
    'Uff! Gir gaya yaar! 😅',
    'Arey! Slip ho gaya main!',
    'Dhap! Header se phisal gaya!',
  ],
  climb_start: [
    'Ruko, main uppar ja raha hoon!',
    'Chalo rassi se uppar chadhun!',
    'Wapas uppar jaana padega!',
  ],
  climb_caught: [
    'Arre! Pakad liya! Gir jaunga! 😅',
    'Hey! Climb kar raha tha yaar!',
    'Haath chhodo, uppar jaane do!',
  ],
  climb_done: [
    'Pahunch gaya! Phew! ✨',
    'Top pe aa gaya boss! 💪',
  ],
  wall_peek_enter: [
    'Hii! Chhupke aa raha tha!',
    'Peek-a-boo! Aa gaya main!',
  ],
})

/**
 * Per-route personality profiles so Buddy reacts appropriately to every screen
 * without ever interfering with reading, auth forms, or account deletion.
 */
export function resolveBuddyPageMode(pathname = '/chat') {
  const path = String(pathname || '/').replace(/\/+$/, '').toLowerCase() || '/'
  if (path === '/vibe') return 'vibe'
  if (path === '/chat') return 'chat'
  if (path === '/' || path === '/login' || path === '/chat/login' || path === '/chat/invite') {
    return 'login'
  }
  if (path === '/about') return 'about'
  if (path === '/support') return 'support'
  if (
    path === '/terms' ||
    path === '/privacy' ||
    path === '/grievance' ||
    path === '/child-safety' ||
    path === '/account-deletion-policy' ||
    path === '/delete-account'
  ) {
    return 'quiet'
  }
  return 'info'
}

export function getBuddyCostumeById(id) {
  return BUDDY_COSTUMES.find((c) => c.id === id) || BUDDY_COSTUMES[0]
}

export function getBuddyMotionPreset(id) {
  return BUDDY_MOTION_INTENSITIES.find((m) => m.id === id) || BUDDY_MOTION_INTENSITIES[2]
}
