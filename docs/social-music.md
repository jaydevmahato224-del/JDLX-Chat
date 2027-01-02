# JDLX Vibe social music

## Audit and integration plan

The messenger and the Capacitor app share the persistent React workspace for `/chat` and `/vibe`. The pre-change Vibe implementation has one HTML audio controller, an in-memory queue, a mini-player and a catalogue. There was no separate Vibe playlist or favourites API in this checkout. The new library stores up to 100 favourite track IDs per account on this device. It stores no audio or signed URLs.

1. Keep catalogue data, copyright verification, aggregate egress accounting and Backblaze signing in the isolated Vibe database and Flask blueprint. Enforce reviewed usage rights before publication to social surfaces and again before playback.
2. Use the chat sender and the same filtered conversation selector as forwarding. Keep social identities and eligibility in the Chat database. Preserve the existing profile, mood, group, story, block, lock and account-deletion rules.
3. Use the existing personal Supabase channel as an invalidation signal. Re-authorize all state reads and commands in Flask. Avoid a new room subscription, a new worker or a separate audio player.
4. Stage activation independently. Verify with disposable databases and separately registered listeners before enabling a pilot.

## Using the features

- In Vibe, open the ellipsis on a song or in the player. The sheet offers licensed actions and attribution. In a conversation use **Attach → Vibe**. Share to up to ten existing chats, with an optional note. Hidden, system and blocked chats are excluded. Locked chats require a session unlock. Only group admins and creators can target an admin-only group. Shares and invitations use the usual message notifications, delivery indicators, deep links, mute preferences, retry and reporting flows.
- An optional song prompt follows a successful mood selection. Mood recommendations rank existing tags, genres and regions. Profile settings and the Vibe settings button manage persistent profile music, mood music and visibility of incoming music stories. Changing the mood key or clearing or expiring a mood ends its association. A persistent profile song is visible to unblocked accepted friends. Publishing one is opt-in.
- Select **Listen Together** to open a paused room. The host can invite existing contacts or groups, seek, enqueue, remove, change tracks, transfer control to a present listener and end the room. Opening an invitation shows a confirmation. Join explicitly to follow the host. Use the Vibe mini-player or the chat attachment menu to reopen a minimized room. A flag beside a participant sends a confirmed report through Chat moderation. The device's own volume controls remain in effect.
- The status composer's **Music** tab previews a full-track reference, with a caption and the existing friends, except and only audiences. Existing rings, receipts, reply and delete actions remain available. Stories last 24 hours. Playback is opt-in. Text and artwork remain separate from audio. There is no clip export, audio upload, remix, timed visual edit or promotional playback.

Closing a playing music story restores the previous queue and position paused. Calls and privacy locks pause social playback and cancel pending starts. Outside a listening room, tap play to resume. In a room, the client refreshes the host's timeline before resuming.

## Vibe Together in direct chats

Open an eligible direct chat and choose **⋮ → Vibe Together** on mobile or the headphones button on desktop. **Attach → Music → Vibe Together** and **Attach → Vibe → Vibe Together** also open the picker. Choose a recording, confirm the invitation and wait for the other person to tap **Join & listen**. The first person is the music admin. Open the strip to manage the queue, request or pass control, change local mute or lyrics visibility, or leave. Requests expire after 30 seconds. Ending this two-person session restores the previous queue paused. Group Listen Together retains its existing controls and host succession.

If availability cannot be checked, reconnect and use **Check again**. If the picker is empty, clear the search and the synced lyrics filter. In **License Verification → Verified**, check that the published recording has documented grants for **On-demand streaming**, **In-app references** and **Listen Together**. The separate **Share in Chat** switch can stay off. The lyrics filter also requires **Timed lyrics display** and reviewed cues matching this recording.

**Auto-play on chat entry** defaults on for an already joined session and is saved per account, chat and device. Leaving the chat sends a hold. When both return, music that was playing can resume. A manually paused song stays paused. With auto-play off use **Resume**. The player ramps volume over 400 ms on entry and 280 ms on ordinary navigation out where media volume is writable. Calls, recording, locks and backgrounding interrupt playback immediately. Browser gesture restrictions may require a tap.

An ordinary Vibe playback session stays private. In a direct chat, expand the player and select **Vibe Together → Invite with this song → Send invitation** to share an eligible recording from the current playback position. Selecting a song from the catalogue starts at the beginning. The private queue pauses while the invitation is pending. The recipient can open the message card or use **View invite** in the chat banner. A recent incoming message triggers a server preview before the banner appears. Only **Join & listen** starts the shared session. Invitations expire after two minutes.

### Pilot setup

1. Apply the normal Chat migration and Vibe migration 4 before serving the new clients. Chat adds nullable direct session fields and enforces one live session per chat. Vibe keeps reviewed text separate from Chat. Upgrade all API workers before enabling the pilot. Older workers do not enforce the direct session rules.
2. In **Flow Health → Vibe social features** enable **Listen Together** and **Vibe Together**. The new direct and lyrics flags are off on migration. Existing settings are preserved.
3. Confirm the recording has the stream, reference and listen grants. In **License Verification** enable **Timed lyrics display** only for approved text. Document the grant and submit ordered UTF-8 LRC lines with a single timestamp such as `[00:01.50]` per line. Empty timed lines clear the display. The maximum is 800 lines, 240 characters per cue and 64 KB total. Leaving the field blank keeps the existing version. Removing the grant or revoking the licence removes the cues.
4. Turn on **Synced lyrics**. Test a reviewed track with the picker filter and a track without lyrics. Verify each participant can hide lyrics independently. Test both transfer directions, blocked access, interrupted starts, old invitations, a second device, manual pause, rapid navigation and both auto-play settings.
5. To disable timed text, turn off **Synced lyrics**. To stop private listening, turn off **Vibe Together**. Keep the current server and additive schema. Clients recheck on sync. A signed media URL already issued can continue until it expires.

The session endpoints use `mode=together` and bind the canonical room and device lease. The encrypted invite contains a bounded reference. Membership, role and timeline remain server-visible. The private refresh event carries no track or chat content. The `lyrics` action verifies a joined member, recording, active grant and cue version. Invitations expire after two minutes. Missing presence holds playback after 15 seconds and ends access after 90 seconds. A new invitation releases an expired slot.

Shared audio is also bound to the original direct chat on the server. A current client claims `chat_present` only while its device is viewing that chat (create, join, sync and transport calls; never for hold/leave), and the server keeps a separate 15-second chat lease per member in the session state. Serving or resolving a direct-session stream, and host transport commands, require that member's chat lease to be fresh once the member has ever claimed it; a stale lease is swept into the same hold as a stale sync, pauses both sides, and the existing `ready` path resumes on return. Clients predating chat presence keep the previous sync/hold rules per member, so a mixed-version pair still works and the older side is governed by its sync lease. Already-issued signed URLs remain valid until their short expiry, as before. Non-direct Listen Together rooms are unchanged: they keep their continuous membership, friendship and block rechecks and their mini-player flow, and carry no direct-chat screen lease.

## Interfaces and boundaries

All music routes below require a Chat session, except the existing public feature discovery endpoint. Admin operations require existing admin permissions.

| Method and route | Purpose |
| --- | --- |
| GET `/api/chat/features`, POST `/api/chat/admin/features` | Discover or administer the music switches below |
| GET `/api/vibe/tracks` | Optional `use`, `recommend` and bounded `ids` filters. List and detail include a permissions map |
| POST `/api/vibe/admin/tracks/<id>/verify-license` | Optional boolean `permissions` map, existing dual verification, reviewer notes and audit log |
| POST `/api/vibe/tracks/<id>/stream` | Original no-body request for catalogue playback. Optional `social` object containing `use` and, when required, `subject` |
| POST `/api/chat/music/resolve` | Resolve `track_id`, `use` and optional `subject` against current ACLs and catalogue permissions |
| GET `/api/chat/music/profiles/<owner>` | Authorized profile and mood references. Only the owner sees the incoming visibility setting |
| PUT `/api/chat/music/profile` | Set or remove `track_id` with `use` equal to `profile` or `mood` and current `mood_key` for mood. Use `status` with boolean `hide_statuses` for incoming stories |
| POST `/api/chat/music/sessions` | Create from a verified `track_id` |
| POST `/api/chat/music/sessions/<id>` | Read with `sync`, answer invitations and issue revision-checked commands |
| Existing mood and story APIs | Optional `music_track_id` on visible moods and stories. POST `/api/chat/statuses` accepts this field on text stories only |

A profile or mood subject is the owner's numeric ID. A story subject is its ID. A listening subject is an opaque session ID. Chat sharing supplies no subject. A catalogue reference conveys no entitlement to an invitation, story or private association. The public track metadata projection and aggregate stream counters receive no message contents, room membership, contacts, invitation records or recipient IDs.

A music share is human-readable text with a bounded version-compatible marker inside the existing encrypted body. Direct messages follow the existing v2 policy. Groups use the existing v1 authenticated room-secret path, which does not offer the same server-blind guarantees as v2. The server cannot inspect or prevent someone typing a reference into arbitrary encrypted text. It checks the licensed song at resolution and stream issuance. Clients never treat a message as an audio URL. Older versions display the fallback text and note. Existing chat message schemas and native push decryptors are unchanged.

## Listening protocol

`invite` takes a Chat `room_id`. Other commands are `join`, `decline`, `leave`, `play`, `pause`, `seek` with `position_ms`, `enqueue`, `remove` and `change` with `track_id`, `next`, `finished`, `transfer` with `user_id`, and `end`. A mutation includes the last observed `revision`. A conditional update serializes mutations across workers. On HTTP 409 the client fetches a new snapshot. It can retry play, pause or seek once if the host, track and timeline are unchanged. All other conflicts require a new decision.

Membership is unique per session and account. Declining or leaving is final for that invitation. The room supports 64 people and 30 ordered queue entries. The invitation grant and encrypted chat delivery are separate operations. A failed message may require retry in the same picker. Group invitations require current posting rights. Access is rechecked against the original inviting chat, active accounts and blocks. In addition to the existing per-process rate limits, the server counts invitations by sender in Chat and limits them to 100 recipients per hour.

If a listener blocks another guest after both have joined, the server excludes the blocked guest from the room roster and denies subsequent state and stream requests. A block in either direction between the host and a guest excludes that guest. The client combines change notifications received during a command or refresh into one follow-up read.

The snapshot contains the server clock, processing time, anchor timestamp, position, play state, track, host, listeners, revision and queue version. Clients use monotonic time and estimated response transit time. Every device requests its own stream. The host advances the queue on track completion. Clients reconcile locally every 900 ms, tolerate drift under 250 ms, adjust speed by up to 3.5%, and seek for larger errors. `VITE_VIBE_DRIFT_SECONDS` configures the seek threshold at build time, default 1.2, clamped to 0.6–4 seconds. In Vibe Together the local target also carries a shared cushion delay behind the room timeline, `VITE_VIBE_SYNC_DELAY_SECONDS` (default 0.7, clamped to 0–3 seconds), so both devices stay aligned with each other. After a seek or a buffer stall, a 6-second cooldown corrects drift with playback rate (up to 8%) instead of seeking again; only a very large jump seeks during that window. This prevents a slow stream from looping through seek and buffer.

With the existing Supabase JWT signing configuration and private user-channel policies in `supabase/realtime_rls.sql`, a change sends an empty `music_changed` hint. No room state is trusted from the channel. The browser rereads authenticated state. No new Supabase tables or policies are required. Without private realtime the client reconciles every 5 seconds. With a joined private channel it checks every 16 seconds. Hidden tabs request every 24 seconds when allowed. This fallback has visible command latency. Presence writes occur at most once per 30 seconds per active membership outside changes. Unchanged playback generates no position writes. A listener can succeed a missing host after 90 seconds. Five minutes without live listeners or six hours total makes a room inaccessible. Expiry is evaluated on access. Expired records are retained. Monitor storage and apply the operator's retention policy to these new records.

The device can suspend scripts, networking or the media element. Foreground and online events cause a refresh. Playback pauses on prolonged loss of state. Browser gesture restrictions may require a second tap. Reopening an invitation after a reload requires interaction. An already issued direct B2 URL remains valid until its configured expiry, and buffered audio cannot be remotely recalled. Social cards revalidate active playback every 25 seconds and on foreground. Rooms revalidate on each state read. No frame-accurate sync or reliable background execution is promised.

## YouTube-only playback

In **Admin panel → JDLX Vibe → Settings → Listener playback**, enable **YouTube Playback** and then **YouTube only**. Each switch saves immediately. The second switch (`vibe_youtube_only`) defaults to off. It hides all stored audio, including manual uploads and imports. Admins can still manage the catalogue. Turning it off restores eligible audio without republishing.

Only clients that support the embedded YouTube player receive published, verified videos. The existing licence checks and social permissions still apply. If YouTube Playback is disabled while YouTube only is on, the catalogue stays empty. Audio-only profile songs, mood songs and music statuses resume with their previous settings when stored audio is allowed again. Existing status expiry times still apply.

The server checks each new catalogue and stream request. Updated clients stop unavailable playback when their feature flags refresh. Previously signed storage URLs expire on their original schedule.

## Deployment and rollback

1. Stage with separate Chat and Vibe database copies. Keep existing JWT, vault, B2 and Turso settings. See [Vibe infrastructure](jdlx-vibe-infrastructure.md). Ensure the existing permitted origins and Range requests work on the intended clients. For realtime updates verify the backend's `SUPABASE_JWT_SECRET`, the existing personal-channel RLS policies and a frontend built with `VITE_SUPABASE_PRIVATE_CHANNELS` enabled. Keep the signing secret on the server.
2. From `backend/`, the normal `python3 migrations_boot.py` path adds nullable `music_track_id` to `chat_user_moods` and `chat_statuses`, plus `chat_music_profiles`, `chat_music_sessions`, `chat_music_members`, their indexes and disabled feature rows. The ordered queue is stored in the session row. User and room references have cascading foreign keys. Cross-database track references are resolved by the service. Run `python3 -m vibe.migrations` for Vibe version 3 or allow the existing lazy initializer. This adds `vibe_track_licenses.usage_mask` with legacy streaming-only default. Both paths are repeatable.
3. Build with `npm run build` and `npm --prefix admin-panel run build`. Ship authorized backend, admin and web releases through their normal pipelines. Native release signing and distribution are separate.
4. In Vibe License Verification, confirm composition and recording rights with evidence. Grant only covered uses. All social playback requires `stream` and `reference`. Mood, profile, rooms and stories also require `mood`, `profile`, `listen` or `status`, respectively. `excerpt`, `promotion`, `modify` and `visual_sync` are reserved grants and enable no editing features. Old verification requests without permissions grant only streaming. Revocation removes the rights and follows the existing unpublish flow.
5. In Flow Health turn on the desired switches individually. The keys are `music_share`, `music_mood`, `music_profile`, `music_listen`, `music_status`, `music_chat_listen` and `music_lyrics`. Existing `mood_connect` and `status_stories` must also be enabled for the dependent features. Check a blocked pair, group removal, expiry, artwork and an actual signed stream before expanding rollout.
6. Roll back by turning off the relevant flags. Refresh clients. Keep the added schema and data in place. A previous client can display the fallback text. Keep the rights-aware streaming service deployed while any normal streaming grants are denied. An older server cannot enforce the new usage mask. No data removal or restoration is needed.

## Implementation inventory

| Area | Files |
| --- | --- |
| Chat service, schema, eligibility and notifications | `backend/chat_app.py`, `backend/chat_routes.py`, `backend/chat_innovation_routes.py`, `backend/database.py`, `backend/music_schema.py`, `backend/social_music.py`, `backend/listening.py` |
| Catalogue and rights | `backend/vibe/migrations.py`, `backend/vibe/permissions.py`, `backend/vibe/routes.py` |
| Administration | `admin-panel/src/AdminPanel.jsx`, `admin-panel/src/vibe/VibeAdminTabsA.jsx` |
| Shared workspace and personal channel | `src/pages/ChatConversation.jsx`, `src/store/useChatStore.js` |
| Chat, moods, profiles and stories under `src/components/` | `ChatMessageList.jsx`, `MoodCheckIn.jsx`, `MoodConnectModal.jsx`, `ProfileSettingsModal.jsx`, `StatusComposerModal.jsx`, `StatusViewerModal.jsx` |
| Existing Vibe components and player under `src/vibe/` | `VibePage.jsx`, `VibePlayerSheet.jsx`, `VibeMiniPlayer.jsx`, `useVibePlayerStore.js`, `vibePlayerController.js`, `vibeApi.js`, `vibeHelpers.js`, `vibe.css` |
| New social components under `src/vibe/` | `SocialHost.jsx`, `MusicCard.jsx`, `MusicSheet.jsx`, `TrackPicker.jsx`, `ListeningRoom.jsx`, `socialCore.js`, `socialStore.js`, `social.css` |
| Automated coverage | `backend/tests/test_social_music.py`, `tests/socialMusic.test.mjs` |

## Local verification on 23 December 2026

Testing used disposable Chat and Vibe databases and synthetic accounts. No live database, production rollout, APK distribution or remote repository was changed. Existing local edits to chat locks, native code and image handling remain outside the music changes.

| Check | Result |
| --- | --- |
| Frontend baseline and latest | `npm test` went from 84 to 85 passing files. Both files in `node --test src/vibe/*.test.mjs` passed. The social file has eleven passing cases, including offline cancellation, interrupted playback, queue restoration and overlapping requests. |
| Backend baseline and regression | The pre-implementation baseline had 380 passes, four skips and five local socket errors. The recheck had 381 passes and four skips excluding the HTTP driver. All 11 driver tests passed separately with loopback access. A new three-account test reproduced the mid-session block problem. After fixing it, all eight social tests passed, giving 393 distinct passes across runs. The four skipped cases use the separate storefront app fixture. |
| Focused backend checks | 57 passes for music, innovation, stories, Vibe, Railway optimizations, E2EE and authentication. After keeping the roster query compatible with Turso's read retry logic, all 29 social music, group chat and web push tests passed. Focused reruns overlap the broad run. |
| Upgrade rehearsal | Created local databases from the pre-change code, inserted a hidden mood, status and verified track, then ran both upgrades twice. Values, visibility and foreign-key integrity were preserved. The old track had streaming-only rights and all five new features were disabled. |
| Builds and checks | Web, standalone admin, Android-targeted web assets and Python compilation passed. ESLint reported 0 errors and 936 warnings, up from 881. The added warnings concern JSX references reported as unused. No dedicated type-check script or TypeScript project exists. Node 22.23.3 was available locally, while the manifest requests Node 24. |
| Bundle size | The compressed ChatConversation JavaScript chunk went from 276.37 to 288.74 kB in the working tree. The lazy MusicSheet chunk including the room is 5.63 kB compressed. Vite still flags the large ChatConversation chunk. |

The Chromium checks used the production build, real Flask handlers and the shared HTML audio player. The harness supplied local artwork and a 90-second audio fixture in place of remote object storage, with WebSockets disabled. In two isolated browser contexts, sampled differences in playback position were 399 ms after a late join, 28 ms after a seek, 44 ms after resume, 73 ms after network reconnection and 38 ms after freezing and restoring the listener tab. Both players stopped on host pause. These are individual samples after reconciliation. They do not measure command delivery latency, hardware output latency or performance on a mobile network.

Two further runs at 375 × 800 and 1152 × 800 measured 163–436 ms after joining, 9–26 ms after seeking, 17–123 ms after resuming and 55–116 ms after reconnecting. The default 1.2-second seek threshold was unchanged. The host transferred control, the new host ended the room, and both players stopped. Closing a playing story restored the previous song paused. Manual resume continued from its saved position. The final run also checked adding and removing favourites, mood and profile song removal, absence of autoplay, page overflow and uncaught JavaScript errors.

Dark mobile layouts at 375 × 812 and 320 × 640 and a light desktop layout at 1152 × 780 were checked. The small-screen rerun measured 12 px between the mini-player and navigation and about 28 px between the last scrolled card and mini-player. The expanded player hid navigation. Browser checks also covered an encrypted multi-chat send, card playback, opening Vibe, room queue changes, invitation acceptance, leaving, ending, favourites, profile and mood saves, posting and playing a story, and admin-only group selection. The server test covers decline, removed membership and blocked access. Compatibility was checked by decrypting the fallback text through the existing message formats. An older APK was not installed.

Before releasing, run a private two-device pilot against staging with approved tracks and a functioning private Supabase channel. Check real Range requests, muted and blocked notifications, backgrounding, calls, a revoked track and a host offline for over 90 seconds. No Android device was attached during the original ADB check. iOS, native background execution, live push delivery, live Supabase policies, Railway latency and B2 delivery remain unverified. Local FCM credentials were absent. The device tests and rights review are release checks.
