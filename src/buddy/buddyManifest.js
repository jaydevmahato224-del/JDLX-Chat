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
    title: 'Chat chhup gayi! 🤫',
    body: 'Hidden chats kholne ke liye “All” button ko thodi der press & hold karo.',
    ctaLabel: 'Samajh gaya',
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
  bump: ['Ouch!', 'Aaram se bhai!', 'Arre! Lag gayi!', 'Whoa, careful!'],
  wall_dizzy: ['Chakkar aa raha hai… 😵‍💫', 'Deewar itni hard kyun hai?!', 'Saare taare dikh gaye!', 'Duniya ghoom rahi hai!'],
  ceiling_bonk: ['Sar lag gaya bhai!', 'Ceiling ne rok liya!', 'Oof! Upar deewar thi!'],
  floor_slam: ['Dhap! Kamar toot gayi!', 'Zameen bahut tight hai!', 'Oof! Belly flop!'],
  fainted: ['Behos ho gaya main… 😵', 'Chai pila do koi…', 'System hang… 2 sec do!', 'Aakhon ke aage taare!'],
  recover: ['Uff… main zinda hoon!', 'Thoda slow feko bhai!', 'Okay okay, main theek hoon!', 'Phew… dimag hil gaya tha!'],
  recover_drop: ['Uff… sambhal gaya main!', 'Okay okay, main theek hoon!', 'Phew… soft landing chahiye thi! ✨', 'Dhap! Par chot nahi lagi! 😊'],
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
    'Yahan mast jagah hai! 😊',
    'Aram se baith gaya yahan! ✨',
    'Hehe, mast lag raha hai yahan!',
    'Bilkul cozy corner mil gaya!',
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
    'Dhap! Upar se phisal gaya!',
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
  search_music: [
    'Chalo, mast gaana dhoondhte hain! 🔍🎵',
    'Ruko, accha music khoj raha hoon! 🔎',
    'Bas dhoondh raha hoon, milte hi batata hoon! 🎧',
  ],
  search_chats: [
    'Chats scan kar raha hoon! 🔍',
    'Ruko, dhoondh ke nikaalta hoon! 🔎',
  ],
  search_messages: [
    'Purane messages khoj raha hoon! 🔍',
    'Detective Buddy on duty! 🕵️',
  ],
  search_people: [
    'Doston ko dhoondh raha hoon! 🔍',
    'Zoom karke check kar raha hoon! 🔎',
  ],
  search_memories: [
    'Memories me khoj chalu hai! 🔍✨',
  ],
  search_settings: [
    'Setting khoj raha hoon! 🔍⚙️',
  ],
  search_generic: [
    'Glass ON! Khoj chalu hai! 🔍',
    'Zoom karke dekh raha hoon! 🔎',
  ],
  search_found: [
    'Mil gaya! Ye lo! ✨',
    'Aha! Found it! 🔍🎉',
    'Ye rahe results! Mast!',
  ],
  search_empty: [
    'Arre, kuch nahi mila… dusra try karo! 🔍',
    'Hmm, ye nahi mila! Thoda alag likh ke dekho!',
  ],
  grid_vibe_track: [
    'Ye gaana mast lag raha hai! Sunoge? 🎶',
    'Play dabao na, saath me sunte hain! 🎧',
    'Ooh, ye wali vibe acchi hai! ✨',
    'Isko chala ke dekho, mazaa aayega! 😊',
  ],
  grid_vibe_playing: [
    'Arre waah, abhi yahi baj raha hai! 🎧🔥',
    'Full vibe chal raha hai ispe! 🎶',
    'Mast choice hai yaar! Dance mode ON! 🕺',
  ],
  grid_vibe_video: [
    'Isme video bhi hai! Chala ke dekhein? 🎬',
    'Video song! Mazaa aayega! ✨',
  ],
  yt_popup_perch: [
    'Video ke upar mast seat mil gayi! 🎬🎧',
    'Pop-up player mera stage hai! 🕺✨',
    'Aaram se video dekho, main upar dance kar raha hoon! 🎶',
  ],
  vibe_sheet_playing: [
    'Arre wah, full vibe baj raha hai! 🎧',
    'Main yahin upar baith ke sun raha hoon! 🎶',
    'Mast beat hai, chill scene set! ✨',
  ],
  vibe_seek_playing: [
    'Progress bar pe dance mode ON! 🕺🎶',
    'Beat ke saath aage badh raha hoon! 🎧',
    'Is level pe full groove chal raha hai! ✨',
    'Seek bar mera dance floor hai! 🔥',
  ],
  vibe_sheet_paused: [
    'Gaana pause hai — play dabao na! 😊',
    'Main ready hoon, jab bolenge bajaa denge! 🎧',
    'Thoda break? Fir se play karein? 🎵',
  ],
  vibe_sheet_queue: [
    'Aage ke gaane ready hain line me! 🎶',
    'Queue sahi set kiya hai tumne! ✨',
    'Next track ka intezaar ho raha hai! 😄',
  ],
  vibe_sheet_art: [
    'Cover mast lag raha hai yahan se! ✨',
    'Iske upar baith ke sunne ka alag hi mazaa hai! 🎧',
  ],
  grid_vibe_spot: [
    'Ye wala gaana aaj special lag raha hai! ✨',
    'Waah, yahan sabse mast vibe aa rahi hai! 🎶',
  ],
  grid_vibe_library: [
    'Explore, Recent aur Most played sab yahin mil jayega! 🎵',
  ],
  grid_vibe_listen: [
    'Saath me gaana sunna ho to yahin se aa jao! 🎧',
  ],
  grid_card_sit: [
    'Mast jagah mil gayi baithne ko! ✨',
    'Yahan se sab acche se dikh raha hai! 😊',
  ],
  guide_point: [
    'Idhar dekho! Ye raha option! 👉',
    'Main yahin bata raha hoon! ✨',
  ],
  hidden_unlocked: [
    'Shhh! Mil gaya! ✨',
    'Perfect! Bas aise hi kholna hai! 🤫',
    'Nice! Done daba ke wapas chhupa do!',
  ],
  profile_emerge: [
    'Hii! Main photo ke pichhe chhupa tha! 👋',
    'Arre! Profile khol liya? Peek-a-boo! ✨',
    'Tadaa! Photo ke pichhe se aa gaya! 😊',
  ],
  profile_land: [
    'Mast photo hai yaar! 📸',
    'Kuch update karna ho to batao! ✨',
    'Waah, full hero vibe hai! 😎',
  ],
  profile_settings: [
    'Settings! Outfit aur tips yahin se badlo! ⚙️',
    'Yahan se sab customize kar lo! ✨',
  ],
  profile_security: [
    'Full security ON hai bhai! 🔒',
    'Privacy ekdum tight rakho! 🛡️',
  ],
  profile_display_name: [
    'Naam ekdum mast rakha hai! ✨',
    'Ooh, naam badalne ka mood hai kya? 😊',
    'Cool naam lag raha hai yaar! 👀',
  ],
  profile_username: [
    'Ye wala @handle kaafi cool hai! 😎',
    'Aapka unique @handle yahi hai! 🔥',
    'Simple aur yaad rehne wala @handle rakho! 😉',
  ],
  profile_bio: [
    'Yahan apne baare me kuch pyaara likho na! ✍️',
    'Bio me koi mast si line add kar lo! 😊',
    'Aram se soch ke likho, main yahin hoon! 💭',
  ],
  profile_card_sit: [
    'Mast photo hai yaar! Smile karo! 📸',
    'Aapki DP ke paas baithna sabse accha lagta hai! ✨',
    'Hehe, yahan se aapki photo ekdum clear dikh rahi hai! 😎',
  ],
  profile_tabs_sit: [
    'Profile, Settings aur Security — sab yahin se! ✨',
    'Teen mast tabs! Kisi pe bhi tap karo! 😊',
  ],
  profile_buddy_card: [
    'Arre! Ye toh mera room hai! Outfit change karna hai kya? 🐧✨',
    'Ooh, mujhe customize kar rahe ho? Mint ya Gold? 💛',
  ],
  profile_settings_card: [
    'Mast setting hai ye! Apne hisaab se set kar lo! ⚙️',
    'Yahan se app ekdum smooth bana sakte ho! ✨',
  ],
  profile_security_card: [
    'Guard Buddy on duty! Privacy tight rakhna! 🛡️',
    'Full security zone! Safe & sound! 🔒',
  ],
  profile_details_sit: [
    'Apni details mast update rakho! 😊',
    'Cozy corner mil gaya mujhe yahan! ✨',
  ],
  profile_footer_sit: [
    'Ho jaye to Done daba dena, main bahar aa jaunga! 😊',
    'Save karna mat bhoolna yaar! ✨',
  ],
  profile_rim_sit: [
    'Golden border pe full king feel aa raha hai! 👑',
    'Upar se pura profile mast dikh raha hai! ✨',
  ],
  profile_typing_name: [
    'Ooh, naya naam likh rahe ho! Mast! 😊',
    'Cute lag raha hai! Save karna mat bhoolna! ✨',
  ],
  profile_typing_username: [
    'Unique @handle ready ho raha hai! 🔥',
    'Letters, numbers ya _ — mast choice! 😎',
  ],
  profile_typing_bio: [
    'Waah, bio edit chal raha hai! ✍️',
    'Preset bhi try kar sakte ho neeche! 😊',
  ],
  outfit_gold: [
    'Oho! Classic Gold hoodie! Ekdum hero look! 💛',
    'Gold hoodie wapas! Mast chamak raha hoon! ✨',
  ],
  outfit_obsidian: [
    'Obsidian look! Ekdum cool lag raha hoon! 😎',
    'Dark hoodie ON! Full stealth vibe! 🖤',
  ],
  outfit_mint: [
    'Mint Chill! Ekdum fresh lag raha hoon! 💚✨',
    'Ye green color mujhpe mast lagta hai na? 😊',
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
