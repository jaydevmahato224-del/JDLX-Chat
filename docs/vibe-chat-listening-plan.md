# Vibe Together · Ek chat, ek shared song

**Design proposal · 1-to-1 chats · PWA aur Android**

Yeh original design proposal hai. Implemented controls, auto-play, permissions, timings aur rollout ke liye [Vibe Together setup](social-music.md#vibe-together-in-direct-chats) dekhein.

## 1. Experience kaisa hoga

Aarav aur Meera ek doosre ko message kar rahe hain. Aarav **Attach → Vibe → Vibe Together** se gaana choose karta hai. Meera **Join & listen** tap karti hai. Dono ko usi recording ka audio aur usi waqt ki lyrics line milti hai. Meera **Request music control** karti hai. Aarav approve karta hai. Gaana beech mein chalta rehta hai. Ab Meera next song select kar sakti hai. Aarav apne phone par volume kam kar sakta hai.

Feature ka naam **Vibe Together** hai. Music control waale participant ko **Admin** dikhega. Isse kisi ko messages delete karne, contacts dekhne, doosre ka volume badalne ya koi chat admin permission nahi milegi. Host ka personal Vibe history, device audio aur doosri apps mein kya chal raha hai, private rahega.

**Recommended default** — Dono ki sahmati aur isi chat mein active presence ke dauran shared playback chale. Ek chat mein ek live session, har device par ek audible player. Alag chats ka host, queue, lyrics, timing aur invite alag rahega. Background listening ko pehle version mein off rakhein.

## 2. Chat screen

| Jagah | UI aur behavior |
| --- | --- |
| Normal chat | Existing header, messages, attachments aur composer waise hi. Inactive chats mein extra bar, timer ya network polling nahi. |
| Invite | Existing encrypted message path par ek compact card. **Join & listen**, **Decline**. Join se pehle batayein ki host shared songs control karega aur dono ko joined state dikhegi. Chat kholne ya notification tap karne se audio start nahi hoga. |
| Active session | Header ke neeche 48–52 px ki strip. Chhota cover, title, host ka naam, play state, local mute. Host ko play/pause. Title tap karne par controls. Is chat mein duplicate floating player chhupayein. |
| Lyrics | Optional ek line, lagbhag 22 px. Current line highlight ho. Long line ka poora text expanded sheet mein ho. Instrumental gap mein stale line clear karein. Har line ke liye chat message, sound ya notification nahi. |
| Expanded sheet | Cover, time, host, previous/current/next line, queue, track change, host transfer, **Report**, **Leave**. Android Back pehle sheet band kare. Swipe down se song continue rahe. |
| Typing | Keyboard khulte hi lyrics collapse ho. Draft, reply, selected message, scroll anchor aur last visible message stable rakhein. Composer aur send button kabhi cover na hon. |
| Privacy aur accessibility | Locked view mein title, cover, host, lyrics aur media controls clear karein. Light/dark mode, screen-reader labels, 44 px tap targets, reduced motion aur bade text par wrapping test karein. Automatic lyrics ko har line par loud announce na karein. |

### Controls

| Action | Music admin | Listener |
| --- | --- | --- |
| Shared play, pause, seek, next, change, queue | Haan | Request music control |
| Transfer | Offer ya request approve | Request ya offer accept |
| Volume, mute, lyrics hide, sheet close | Apne phone par | Apne phone par |
| Report, leave, block | Haan | Haan |
| End for both | Confirmation ke saath | Leave se two-person session khatam |

**Song selection** — Host jab room picker khole to destination clear dikhe, jaise **Play in this chat · Meera**. Usi picker ke play, next aur queue updates dono tak jayein. Personal catalogue, favourites, profile, mood, story ya message preview apne aap broadcast na ho. Personal listening par switch karte waqt **Leave & play privately** aur **Cancel** dein. Cancel par session jaisa tha waisa rahe.

## 3. Session ka lifecycle

1. **Create.** Existing eligible, unlocked direct chat mein accepted friends aur dono taraf ke block rules check karein. Server asli chat se peer derive kare. First successful create karne wala host ho. Dono saath start karein to atomic unique binding se ek hi session bane. Doosre ko usi invite ka Join option mile.
2. **Invite.** Room paused rahe. Invited peer ko minimum preview mile. Invitation link ya forwarded marker apne aap access nahi dega. Chat sender aur room creation alag operations hain. Send fail ho to usi invite ko retry/cancel karein, duplicate notification ya orphan live room na banayein. Proposed invite expiry 2 minutes. Decline, cancel ya expiry ke baad card inactive ho. Dobara invite sirf explicit action aur cooldown ke saath.
3. **Join.** Host ka **Start together** aur peer ka **Join & listen** dono user gestures hain. Join aur device readiness ko alag track karein. Pehle ready ka matlab hai ki dono ne consent diya hai, isi chat mein active hain aur player free hai. Tab host ka pending play apply ho. Kisi par autoplay block ho to local **Tap to resume** aur doosre phone par generic **Waiting for partner**. Actual playback confirm aur timing match hone par hi synced label dikhayein.
4. **Listen.** Accepted host action dono clients par same latest state apply kare. Track change par purane stream, scheduled start, pending seek aur lyrics fetch cancel karein. Paused room mein track change paused hi rahe. Playing room mein naya track common start time se chale. Song end par sirf current host ka active device ek baar queue advance kare.
5. **Break.** Chat change, background, privacy lock, call, voice recording ya exclusive media playback pe local audio turant rokein. Available network par session ko shared hold bhejein. Peer ko sirf **Listening paused** dikhe, private reason chhupa rahe. Purani chat ke naam, artwork, controls aur lyrics nayi chat mein kabhi na dikhayein. Draft aur room queue rakhein. Dono wapas ready hon to latest position se host resume kare.
6. **Switch.** Sirf doosri chat kholne se uska music join na karein. Naya session join karne par **Leave current session & join** confirm karayein. Pehle current device release aur old session cleanup, phir naya Join. Cancel par koi nayi membership nahi. Doosri chat ke messages bhejna hamesha possible rahe.
7. **Leave.** Explicit leave ya host end par playback, timers, lyrics aur old controls band. Do logon ke mode mein ek ke leave par dono ka shared session close ho. Personal queue aur position paused restore karein. Wapas sunne ke liye fresh invite. Temporary disconnect par yeh final leave rule apply na karein.

### Host exchange

- **Host initiates** — Aarav → **Pass music control** → Meera **Accept** ya **Decline**.
- **Listener initiates** — Meera → **Request music control** → Aarav **Approve** ya **Decline**.
- Ek waqt mein ek pending request. Sender cancel kar sakta hai. Proposed validity 30 seconds. Decline, timeout, hold, leave ya permission loss par request clear ho. Valid response ke pehle current host hi controls rakhe.
- Server ek transaction mein pending request, intended responder, dono ki active membership, expiry aur current host generation verify kare. Accept par host badle, generation aur revision badhein, request clear ho. Track, playback anchor, lyrics aur queue untouched rahein. Old host ke in-flight commands reject hon. Handover dono directions mein repeat ho sake.
- **Host offline** — Last confirmed timeline hold par rahe. Presence timeout ke baad listener ko **Wait** ya **Leave** mile. Bina consent automatic host takeover na ho. Proposed 90 seconds ke baad inactive pair close karein. Yeh rule sirf naye 1-to-1 mode ka hai. Existing multi-person rooms ka automatic succession waise hi rahe.

## 4. Audio aur lyrics ko kaise milayenge

**Ek shared timeline.** Server session ID, revision, host, track ID, exact recording version, play state, base position, anchor time, queue version, lyric version aur server time bheje. Dono devices apna authorized stream independently kholein. Kisi ka mic, phone audio ya private stream URL doosre user ko send karne ki zarurat nahi hai.

1. Existing clock estimate mein server processing time nikaal kar network delay estimate karein. Dono ready hone par server playing state ke saath thoda aage ka anchor de, pilot mein lagbhag 1.5 seconds. Existing stream authorization playing state maangta hai. Readiness se pehle paused stream ka access na kholein. Anchor se pehle playback ko explicitly gate karein.
2. Playing mein target milliseconds = base position + max(0, estimated server time − anchor), track duration tak bounded. Pause ya hold mein base position fixed. Late load par current target se shuru karein. Example mein 45 seconds par anchor aur 2 seconds late join ka target 47 seconds hoga.
3. Existing correction reuse karein. 250 ms se chhota difference ignore, medium gap mein rate ±3.5%, 1.2 seconds ya zyada par seek. Focus, reconnect aur seek ke baad fresh state. Timer ko lyrics ka source na banayein.
4. Private `music_changed` event sirf refresh hint rahe. Har command ke baad verified snapshot padhein. Per-second DB writes aur per-line messages se bachein. Existing fallback polling mein command visible hone mein seconds lag sakte hain. Start/hold ke waqt bounded faster refresh test karein. Unreliable connection par **Syncing** ya **Reconnecting** dikhayein.
5. Confirmed local playback state ke liye actual media events aur `play()` result use karein. Browser playback rok sakta hai. [MDN ka playback guide](https://developer.mozilla.org/en-US/docs/Web/API/HTMLMediaElement/play) is behavior ko explain karta hai. Ek device stall kare to brief grace ke baad shared hold, phir ready hone par resync. Lost network mein immediate remote stop ki guarantee nahi hai. Online foreground pair ke liye proposed 5 second heartbeat aur 15 second missing-peer cutoff ko load aur battery tests se tune karein. Hidden clients ki ordinary polling ko active presence na ginen.

### Same lyrics ka rule

- Vibe catalogue mein approved timed lyrics source, exact audio version, language, offset, cue version aur separate display permission rakhein. Existing `stream`, `reference`, `listen` grants ke saath lyrics permission alag verify karein. Reserved `visual_sync` ko automatic lyric approval na maanein.
- Pilot mein **Synced lyrics** filter se sirf dono ke liye available tracks choose karayein. Rights ya timing file missing ho to track ko compatible list se hata dein. Existing music-only flows available rahein. Live session ke beech sirf lyrics unavailable hon to dono par lyrics clear, **Lyrics unavailable** aur **Choose another song**. Valid audio continue kar sakta hai. Audio permission revoke ho to playback bhi rokein.
- Same recording ke liye dono ko same approved cue version aur language mile. [WebVTT](https://developer.mozilla.org/en-US/docs/Web/API/WebVTT_API) ya validated equivalent mein har line ka start, end aur plain text rahe. Local player ke actual `currentTime` se matching line choose karein. Seek, pause, buffering, track change aur reconnect par recompute karein. Purane song ka delayed response ignore karein.
- Display choice local rahe. Kisi ne lyrics hide ki to doosre ki screen unaffected. Text length, cue count, order aur duration validate karein. HTML/script rendering aur arbitrary remote lyrics URLs band rakhein.

## 5. Existing code ke saath integration

| Aaj ka code | Proposed addition |
| --- | --- |
| [Chat integration](../src/pages/ChatConversation.jsx), [player](../src/vibe/VibeChatPlayer.jsx), [sheet](../src/vibe/MusicSheet.jsx) | Active direct chat ID match hone par compact strip aur scoped picker. Existing attach, share, invite, generic Listen Together aur floating player baaki contexts mein waise hi. |
| [Room UI](../src/vibe/ListeningRoom.jsx), [social host](../src/vibe/SocialHost.jsx) | Direct mode mein private pair controls, consent prompts, lyrics aur hold states. Generic room ka Invite friends, Make host aur Report preserve karein. |
| [Store](../src/vibe/socialStore.js), [clock](../src/vibe/socialCore.js), [audio controller](../src/vibe/vibePlayerController.js) | Existing single audio element aur paused queue restore reuse karein. Responses ko account, chat, session, recording aur local request generation se match karein. Sirf active session monitor ho. |
| [Chat schema](../backend/music_schema.py), [listening API](../backend/listening.py) | Abhi invite ka chat ID member par hai aur ek room multiple chats ko invite kar sakta hai. Naye direct sessions par immutable scope aur canonical chat binding rakhein. Generic rows par current behavior default ho. |
| [Authorization](../backend/social_music.py), [Vibe permissions](../backend/vibe/permissions.py) | Direct scope aur lyrics grants server par enforce karein. Chat DB mein identities, membership aur timeline. Vibe DB mein recording, timed text aur licence evidence. |

**Suggested contract**

- Existing `POST /api/chat/music/sessions` mein optional direct mode, canonical chat reference, track, client capability aur idempotency key. Server-side unique active binding per chat. End/expiry par same transaction mein active slot release ho. Scope marker retained rahe taaki stale direct IDs kabhi generic mode mein na khulein.
- Existing `POST /api/chat/music/sessions/<id>` par direct-specific ready, hold, offer/request, respond aur cancel. Generic invite, unilateral transfer aur automatic host election ko direct mode mein server par reject karein. Existing join, sync, controls, leave aur end ke checks preserve karein. Old clients ko readable invite aur update prompt mile.
- Proposed authenticated lyrics read `GET /api/chat/music/sessions/<id>/lyrics`. Current recording aur approved version server resolve kare. Joined pair, rights aur flags recheck. Private no-store response. Stream signing ke liye existing `/api/vibe/tracks/<id>/stream` aur listening subject reuse karein.
- Commands mein expected revision, host generation aur unique request ID. Stale revision par 409 aur refresh. Old transfer, next, finished ya change blindly replay na ho. Duplicate request same result de. Concurrent tabs mein per-user active device lease rakhein. **Continue here** confirm hone par old device ki lease, controls aur pending starts invalidate karein.
- Presence heartbeat ke liye existing sync request mein lightweight option rakhein. Heartbeat ko host action ya timeline revision increment na ginen. Sirf joined member apna ready/hold badal sake. Server dono ki readiness se hold derive kare. Listener ko arbitrary position, play ya seek set karne ka access na mile.

## 6. Privacy aur failure handling

- Har read, join, command, stream renewal aur lyrics request par authenticated actor, exact chat pair, active accounts, accepted friendship, session scope, block in both directions, role aur expiry server verify kare. Invited member ko stream, queue aur lyrics access na mile. Yeh [OWASP object authorization guidance](https://api-security.owasp.org/editions/2023/en/0xa1-broken-object-level-authorization/) follow karta hai.
- Hidden, system, deleted ya ineligible chat mein action hide rahe. Device unlock local gate hai. Server independently membership check kare. Block, account deletion, unfriend ya revoked access par pending grants cancel karein, private refresh bhejein aur next access deny karein. Client par generic **Session unavailable**. Block ka reason disclose na karein.
- Direct invitation existing encrypted message flow se jaye. Music coordination ke liye server participants, track ID aur timing dekh sakta hai. Is metadata ko end-to-end encrypted describe na karein. Lyrics, playback history, signed links aur private identifiers push, analytics, public channel, ad URL ya diagnostic logs mein na bhejein.
- Short-lived stream grants, no-store lyrics aur session responses, logout par memory clear. [Service worker](../public/sw.js) ke audio aur API cache exclusions preserve karein. Issued stream URL expiry tak usable ho sakta hai aur buffered bytes remotely wapas nahi liye ja sakte. Active binding end par clear, inactive records ke liye bounded cleanup aur account-deletion tests rakhein.
- Existing invite limits, report aur block retain karein. Decline ke baad auto re-invite band, host requests par cooldown. Session/API outage mein sirf Vibe status aur Retry dikhe. Chat receive, send, replies, uploads, typing aur calls continue rahein.

## 7. Rollout aur release checks

1. **Baseline.** [Existing social music behavior](social-music.md) aur [backend](../backend/tests/test_social_music.py), [sync](../tests/socialMusic.test.mjs), [chat player](../tests/vibeChatPlayer.test.mjs) tests record karein. Live feature settings aur licensed timed catalogue availability pilot se pehle verify karein.
2. **Internal pilot.** Existing `music_listen` ke under proposed `music_chat_listen` aur `music_lyrics` switches default off. Additive schema, direct session guards, two-way handover aur one-player recovery pehle. Phir approved timed lyrics aur compact UI. Dono available hon tabhi same-lyrics experience advertise karein.
3. **Two-device verification.** Independent accounts ke saath PWA ↔ Android, PWA ↔ PWA aur Android ↔ Android. Foreground stable network mein initial settling ke baad playback difference ka p95 target 500 ms ya kam rakhein. Ye proposed target hai. Actual audible sync, Bluetooth delay, start, seek aur recovery alag measure karein. Cue boundaries ke bahar same line verify karein.
4. **Gradual release.** Pilot mein join failure, buffering, handover conflict, drift aur reconnect ka aggregate count dekhein. Private event contents log na karein. Lyrics issue par lyric switch off, direct session issue par direct switch off. Pending starts cancel aur new grants deny karein, exit available rahe. Purane features aur data preserve karein.

| Test | Pass condition |
| --- | --- |
| Same chat mein simultaneous starts, double Join, delayed command | Ek session, ek host, ek queue advance. |
| A → B → A, reject, timeout, stale Accept, two tabs | Sirf current host device control kare aur handover se song restart na ho. |
| A–B aur A–C sessions, forwarded card, unauthorized account | Kisi doosri chat ko audio, host, lyrics, invite access ya queue leak na ho. |
| Denied autoplay, late Join, slow network, background, call, lock | Clear recovery, stale audio band, unauthorized auto-resume kabhi nahi. |
| Wrong recording, missing lyrics, revoked rights, old fetch | Stale lines clear, current grant enforce ho, message flow unaffected. |
| Keyboard, Back, scroll, draft, reply, recording, group, story, mood, personal queue, old client, flags off | Existing flows regression ke bina chalein. |

**Release gate** — Cross-chat leak, unauthorized playback, host race, lost draft ya existing chat regression mile to direct pilot rok dein. Actual two-device results ke baad hi sync quality ka claim karein.

## Review ke waqt kya verify hua

Current code ke 11 social music tests, 3 chat player tests aur 8 isolated backend tests pass hue. Silent demo mein 320 px aur 736 px par pause, next, local mute, lyrics hide, host offer/request, decline, end aur fresh invite check hue. Demo mein sample line numbers hain. Naya session protocol, live feature settings, approved timed lyrics aur do physical devices ka audio sync abhi verify hona baaki hai.
