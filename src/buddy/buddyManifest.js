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
    when: (ctx) => !ctx.seenHints.first_launch && !ctx.signals?.mobileChatRoom,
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
    id: 'hidden_chats_access',
    priority: 96,
    title: 'Chat hidden! 🤫',
    body: 'Press and hold the “All” button anytime to open your hidden chats.',
    ctaLabel: 'Got it',
    oneTime: true,
    when: (ctx) => Boolean(
      ctx.signals?.hasHiddenChats &&
      !ctx.signals?.inHiddenView &&
      !ctx.signals?.mobileChatRoom &&
      !ctx.isVibeRoute
    ),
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
  search: 'Scanning with my lens!',
  vibe_pause: 'Ready for the next beat!',
})

/**
 * Playful non-PII reaction dialogue pools for physics impacts, shaking,
 * fainting/recovery, and chat-room bubble perching.
 */
export const BUDDY_REACTIONS = Object.freeze({
  bump: ['Ouch!', 'Easy there!', 'Whoa, bumped!', 'Whoa, careful!'],
  wall_dizzy: ['Whoa, feeling dizzy… 😵‍💫', 'Why is this wall so hard?!', 'Seeing stars right now!', 'The room is spinning!'],
  ceiling_bonk: ['Bonked my head!', 'Hit the ceiling!', 'Oof! That was solid!'],
  floor_slam: ['Thud! What a landing!', 'That floor is pretty firm!', 'Oof! Belly flop!'],
  fainted: ['I’m knocked out… 😵', 'Someone grab me a coffee…', 'Brain rebooting… give me 2 sec!', 'Stars everywhere!'],
  recover: ['Phew… I’m back!', 'Throw me a little softer next time!', 'Okay okay, I’m fine!', 'Phew… that shook me up!'],
  recover_drop: ['Phew… caught myself!', 'Okay okay, I’m fine!', 'Phew… aimed for a soft landing! ✨', 'Thud! No harm done! 😊'],
  shake_dizzy: ['Easy on the shaking, I’m getting dizzy!', 'I’m not a washing machine!', 'Hold on, hold on, stop!'],
  chat_sit: ['Cozy spot to sit!', 'Just hanging out quietly!', 'Nice chat vibe!', 'Love this spot!'],
  chat_new_msg: ['Ooh, new message!', 'Sent! 🚀', 'Nice going!'],
  composer_sit: ['Take your time, I’m right here!', 'Looking good!', 'Ooh, typing vibes!'],
  composer_funny: ['Blep! 😜', 'Hehe… cute message!', 'Add an emoji too!', 'Hmm? What did you write?'],
  composer_peek: ['What are you typing?', 'Secret message? 👀', 'I’m not peeking… maybe!', 'Taking a tiny peek!'],
  composer_inspect: ['Ohhh… nice, nice!', 'Wait, spotted a typo? JK!', 'Sounds like a great line!', 'Paying full attention!'],
  typing_slow: [
    'Taking your sweet time writing that!',
    'Whoa, writing a whole novel?',
    'Thinking carefully, huh? I’m waiting!',
    'So slow I almost blinked twice!',
  ],
  typing_long: [
    'Whoa, that’s a big message!',
    'Writing a whole book over there?',
    'Essay mode ON? 😅',
    'We’re gonna need to scroll for this one!',
  ],
  drop_on_bubble: [
    'Great spot to sit! 😊',
    'Settled right in! ✨',
    'Hehe, comfy up here!',
    'Found the coziest corner!',
  ],
  sweet_love: [
    'Aww! ❤️ That melted my heart!',
    'Aww! What a sweet message! 💕',
    'I’m blushing right now! 💖',
    'Ooh! Love is in the air! ❤️',
  ],
  sweet_miss: [
    'Aww, right in the feels! 🥺',
    'Sending a big hug your way! 🤗',
    'Hope you two catch up soon! 💙',
    'Missing you vibes… ✨',
  ],
  send_slow: [
    'Still sending… is the internet slow? 🐌',
    'Carrier pigeon is on the way! 🕊️',
    'Sending… searching for signal!',
    'Hang on, looks a little stuck!',
  ],
  send_very_slow: [
    'Still pending! Maybe check your Wi-Fi!',
    'Think the pigeon took a wrong turn! 😂',
    'Should I hand-deliver this message? ⏳',
  ],
  send_slow_upload: [
    'Big file — still uploading!',
    'Almost there, uploading now! ⏳',
    'Heavy file, taking it nice and steady!',
  ],
  send_recovered: [
    'Finally sent! 🎉',
    'Phew! It went through!',
    'Boom, message delivered! 🚀',
  ],
  send_failed: [
    'Oops! Message didn’t send — tap Retry!',
    'Looks like the network slipped! 😅',
  ],
  room_switch: [
    'Zoom! Over to another chat!',
    'New chat! Let’s check it out!',
    'Swish! New room, fresh vibes!',
    'Fastest jump yet! ✨',
  ],
  login_hi: [
    'Hiii! I’m your JDLX Buddy!',
  ],
  login_welcome_line: [
    'Welcome to JDLX Chat! 👋',
  ],
  vibe_play: [
    'Play! Let’s vibe! 🎶',
    'Headphones ON! Sounds awesome! 🎧',
    'Ooh, music time! 🕺',
  ],
  vibe_track_change: [
    'New song! Feeling the vibe! 🎧',
    'Ooh, great track pick! ✨',
    'Next beat ready! 🎶',
  ],
  vibe_chill: [
    'Eyes closed… just music! 😌',
    'Total chill vibes right now! 🎵',
  ],
  vibe_dj: [
    'DJ Buddy in the house! 🎧',
    'Oh yeah, what a groove! 🔥',
  ],
  vibe_wave: [
    'Concert vibes! Hands up! 🙌',
    'Let’s dance! 💃',
  ],
  vibe_pause: [
    'Paused? Next beat is ready!',
    'Taking a quick breather! ☕',
  ],
  header_fell: [
    'Oops! I slipped! 😅',
    'Whoa! Lost my footing!',
    'Thud! Slid right off the top!',
  ],
  climb_start: [
    'Hold on, climbing back up!',
    'Up the rope I go!',
    'Heading back to the top!',
  ],
  climb_caught: [
    'Hey! Caught me! I’ll fall! 😅',
    'Whoa! I was mid-climb!',
    'Let go, let me reach the top!',
  ],
  climb_done: [
    'Made it! Phew! ✨',
    'Back on top, boss! 💪',
  ],
  wall_peek_enter: [
    'Hi! Sneaking in quietly!',
    'Peek-a-boo! I’m here!',
  ],
  search_music: [
    'Let’s find a great song! 🔍🎵',
    'Hunting down good music! 🔎',
    'Searching — I’ll spot it fast! 🎧',
  ],
  search_chats: [
    'Scanning your chats! 🔍',
    'Hold on, looking it up! 🔎',
  ],
  search_messages: [
    'Searching older messages! 🔍',
    'Detective Buddy on duty! 🕵️',
  ],
  search_people: [
    'Looking for your friends! 🔍',
    'Zooming in to check! 🔎',
  ],
  search_memories: [
    'Searching your Memories! 🔍✨',
  ],
  search_settings: [
    'Looking for that setting! 🔍⚙️',
  ],
  search_generic: [
    'Magnifier ON! Searching now! 🔍',
    'Zooming in to check! 🔎',
  ],
  search_found: [
    'Found it! Here you go! ✨',
    'Aha! Found it! 🔍🎉',
    'Here are the results! Nice!',
  ],
  search_empty: [
    'Nothing found — try another word! 🔍',
    'Hmm, no match! Try phrasing it differently!',
  ],
  grid_vibe_track: [
    'This track looks awesome! Wanna play? 🎶',
    'Hit play, let’s listen together! 🎧',
    'Ooh, this one’s a great vibe! ✨',
    'Give this one a spin! 😊',
  ],
  grid_vibe_playing: [
    'Nice! This one is playing now! 🎧🔥',
    'Full vibe mode on this track! 🎶',
    'Awesome pick! Dance mode ON! 🕺',
  ],
  grid_vibe_video: [
    'It has a video too! Wanna watch? 🎬',
    'Music video! This’ll be fun! ✨',
  ],
  yt_popup_perch: [
    'Found the best spot above the video! 🎬🎧',
    'Pop-up player is my stage! 🕺✨',
    'Enjoy the video, I’ll dance up top! 🎶',
  ],
  vibe_sheet_playing: [
    'Oh yeah, great track playing! 🎧',
    'Just sitting up here and jamming! 🎶',
    'Awesome beat — chill vibes set! ✨',
  ],
  vibe_seek_playing: [
    'Dance mode ON the progress bar! 🕺🎶',
    'Moving right along with the beat! 🎧',
    'Full groove at this part! ✨',
    'Seek bar is my dance floor! 🔥',
  ],
  vibe_sheet_paused: [
    'Music’s paused — tap play anytime! 😊',
    'I’m ready whenever you want to play! 🎧',
    'Quick break? Ready to play again! 🎵',
  ],
  vibe_sheet_queue: [
    'Next tracks are lined up and ready! 🎶',
    'Nice queue you’ve put together! ✨',
    'Can’t wait for the next track! 😄',
  ],
  vibe_sheet_art: [
    'Great view of the cover from here! ✨',
    'Best spot in the house for listening! 🎧',
  ],
  grid_vibe_spot: [
    'This song feels extra special today! ✨',
    'Best vibe on the whole screen right here! 🎶',
  ],
  grid_vibe_library: [
    'Explore, Recent, and Most Played are all right here! 🎵',
  ],
  grid_vibe_listen: [
    'Jump in here whenever you want to listen together! 🎧',
  ],
  grid_card_sit: [
    'Found a great spot! ✨',
    'Nice view from right here! 😊',
  ],
  guide_point: [
    'Look here! That’s the option! 👉',
    'Right over here! ✨',
  ],
  hidden_unlocked: [
    'Shhh! You found it! ✨',
    'Perfect! That’s how you open it! 🤫',
    'Nice! Tap Done to tuck it away again!',
  ],
  profile_emerge: [
    'Hi! I was hiding behind your photo! 👋',
    'Peek-a-boo! Opened your profile! ✨',
    'Tadaa! Popped out from behind your photo! 😊',
  ],
  profile_land: [
    'Awesome photo! 📸',
    'Let me know if you want to update anything! ✨',
    'Whoa, total main-character vibe! 😎',
  ],
  profile_settings: [
    'Settings! Change my outfit and tips right here! ⚙️',
    'Customize everything your way! ✨',
  ],
  profile_security: [
    'Full security is ON! 🔒',
    'Keeping your privacy locked tight! 🛡️',
  ],
  profile_display_name: [
    'Love that name! ✨',
    'Thinking of switching up your name? 😊',
    'Looks really cool! 👀',
  ],
  profile_username: [
    'That @handle looks super clean! 😎',
    'Your unique @handle lives right here! 🔥',
    'Keep it simple and easy to remember! 😉',
  ],
  profile_bio: [
    'Write something fun about yourself here! ✍️',
    'Add a cool line to your bio! 😊',
    'Take your time — I’m right here! 💭',
  ],
  profile_card_sit: [
    'Great photo! Smile! 📸',
    'Sitting near your avatar is my favorite spot! ✨',
    'Hehe, crystal-clear view from here! 😎',
  ],
  profile_tabs_sit: [
    'Profile, Settings, and Security — all right here! ✨',
    'Three neat tabs — tap any one! 😊',
  ],
  profile_buddy_card: [
    'Hey, that’s my room! Ready for a new outfit? 🐧✨',
    'Ooh, customizing me? Mint or Gold? 💛',
  ],
  profile_settings_card: [
    'Handy setting! Tune it just how you like! ⚙️',
    'Make the app feel super smooth right here! ✨',
  ],
  profile_security_card: [
    'Guard Buddy on duty! Privacy stays tight! 🛡️',
    'Security zone! Safe and sound! 🔒',
  ],
  profile_details_sit: [
    'Keep your profile details fresh! 😊',
    'Found myself a cozy corner here! ✨',
  ],
  profile_footer_sit: [
    'Tap Done when you’re finished and I’ll hop back out! 😊',
    'Don’t forget to save your changes! ✨',
  ],
  profile_rim_sit: [
    'Feeling like royalty on this gold rim! 👑',
    'Awesome view of your whole profile from up here! ✨',
  ],
  profile_typing_name: [
    'Ooh, typing a new name! Nice! 😊',
    'Looks cute! Don’t forget to save! ✨',
  ],
  profile_typing_username: [
    'Crafting a unique @handle! 🔥',
    'Letters, numbers, or _ — great pick! 😎',
  ],
  profile_typing_bio: [
    'Nice, editing your bio! ✍️',
    'You can also try a preset below! 😊',
  ],
  outfit_gold: [
    'Classic Gold hoodie! Looking sharp! 💛',
    'Gold hoodie is back! Shining bright! ✨',
  ],
  outfit_obsidian: [
    'Obsidian look! Feeling super cool! 😎',
    'Dark hoodie ON! Full stealth vibe! 🖤',
  ],
  outfit_mint: [
    'Mint Chill! Feeling super fresh! 💚✨',
    'This green looks great on me, right? 😊',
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
