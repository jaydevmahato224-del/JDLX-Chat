# JDLX Chat advertising guide

This guide covers the standalone messenger at [jdlx-chat.vercel.app](https://jdlx-chat.vercel.app/) and Android package `in.jdlxmobile.chat`. The two providers run on different platforms. There is no cross-provider fallback in the APK.

## Where each ad appears

| Surface | Website and PWA | Android APK |
| --- | --- | --- |
| Phone chat list at 767 CSS pixels or narrower | Sponsored Monetag link | Start.io native card, then one banner fallback if allowed |
| Wide chat layout | Hidden because a conversation can be visible | Hidden |
| [About](https://jdlx-chat.vercel.app/about) | Sponsored link below the policy links at any width | Start.io banner on narrow screens |
| Conversations, calls, login, registration, legal pages, support, admin | Hidden | Hidden |

The website shows **Sponsored · Monetag** and **View offer**. Selecting the link opens an external destination in a new tab. No automatic popup, click interception, third-party advertising script or tracking pixel is needed. The link has `rel="sponsored nofollow noopener noreferrer"` and `referrerPolicy="no-referrer"`. Keep the destination fixed. Do not append a user ID, message, chat identifier, current URL, phone number, key or session token.

## Website setup

1. In Monetag, open **Websites** and select `jdlx-chat.vercel.app` (site ID `3619416`). Use **Insert code**. The public `<meta name="monetag">` is in the initial `index.html` head. Commit `c7f2f2e` deployed this tag. On 13 December 2026 the homepage and `/login` each returned the expected tag exactly once. Check the actual verification status in Monetag. A tag present in HTML alone does not confirm dashboard approval.
2. Keep `public/sw.js` intact. It implements offline caching, updates and push notifications. The provider's file upload option would compete for that path. Keep the existing CSP in `vercel.json` and `public/_headers`. A standard anchor needs no new script permissions.
3. Under **Direct Link**, the publisher supplied zone `12481716`. The public default URL is in `src/utils/websiteAds.js`. This zone is separate from the website verification ID. A Direct Link is a user-selected offer, with different reporting from a display banner. [Monetag Direct Link guide](https://help.monetag.com/en/articles/6726647-direct-link-smart-link-direct-ads)
4. `vite.config.js` reads `MONETAG_SMARTLINK` at build time and inserts a separate `jdlx-sponsored-link` meta element in web builds. An unset variable uses the public default. An explicitly empty value omits the link. A replacement must be the complete HTTPS URL copied from the publisher's Direct Link screen. The validator accepts only `https://uplcm.com/4/<numeric zone>`. Review any future domain change with the publisher before adjusting that validation.
5. Production rendering requires the exact origin in `src/utils/chatWebsite.js` and a non-native browser. Localhost, previews and the APK do not render the offer. The Android sync script sets `JDLX_ANDROID_BUILD=1` to omit the sponsored URL. The ownership tag itself is inert. Do not copy a regular web build directly into Capacitor.

## Shared switches, privacy and timing

The super-admin controls are in `src/pages/AdminPanel.jsx`. The public endpoint is [GET /api/chat/ads-config](https://jdlx-chat-production.up.railway.app/api/chat/ads-config). It returns booleans in `data`. Keep provider credentials out of this response and the client bundle.

| Setting | Effect |
| --- | --- |
| `ads_enabled` | Master switch for both platforms |
| `ads_banner_enabled` | Website link and Android banners, including fallback |
| `ads_native_enabled` | Android chat-list card only |

The backend in `backend/chat_routes.py` defaults missing settings to false. The server and client both cache config for 300 seconds. A change may take several minutes to appear. Check the actual response and the client cache when diagnosing a stale setting. A missing, malformed or failed config keeps new ads off. Config requests time out after 15 seconds and retry after 3, 12, then 60 seconds while eligible. Android SDK load failures use a 60-second retry.

- `src/utils/adPolicy.js` holds the route allowlist, flags and layout heights. `src/utils/adManager.js` checks the route, matching placement, viewport, document visibility, dialogs, host eligibility and local opt-out (`jdlx_ads_opt_out=1`). A pending result must not revive an ad after navigation.
- `src/pages/ChatConversation.jsx` and `src/pages/AboutApp.jsx` register screen availability. `src/components/ChatAdSlot.jsx` renders the link or reserves space for the native overlay. If the website row height changes, check the floating New Chat button and phone safe areas.
- `src/pages/PrivacyPolicy.jsx` describes each platform. Revisit it if any new provider, placement or data sharing is introduced.

## Android and the missing-ad investigation

| Identifier | Purpose |
| --- | --- |
| `211283103` | Start.io Android application ID for JDLX Chat Messenger in `android/app/src/main/java/in/jdlxmobile/chat/StartAdsPlugin.java` |
| `194883441` | Start.io publisher/seller ID in `public/app-ads.txt` |
| `in.jdlxmobile.chat` | Android package in `android/app/build.gradle` |

On 13 December 2026 the official APK was v1.2.22, build 25, with Start.io SDK 5.5.2. All three backend flags were enabled. A physical phone with the local diagnostic variant showed SDK initialization complete. The SDK logs contained six banner failures with HTTP 204 / NO FILL and five native failures with Empty Response. The owner saw failures on both Wi-Fi and mobile data. This proves those attempts returned no usable ad. The logs do not establish an account restriction or the reason for the missing inventory. Emulator test inventory had displayed successfully.

Start.io listed the app under Active Apps with **Missing URL** and no alerts on Debug Dashboard. A missing store URL can affect campaign access. Its causal role here is unconfirmed. Use a genuine published listing if available. Ask [Start.io support](https://support.start.io/hc/en-us/requests/new) about eligibility for direct APK distribution. See [Start.io's URL guidance](https://support.start.io/hc/en-us/articles/360007109314-Why-It-s-Important-to-Add-your-App-URL).

The [APK download page](https://jdlx-chat.vercel.app/login) has a public download button. The [APK file](https://jdlx-chat.vercel.app/downloads/official-chat.apk) is the binary. These serve different purposes from a store listing. Pasting either URL into a publisher portal does not install an Android SDK. A future Monetag Android integration needs separate review of eligible formats, SDK configuration, consent and a signed app release.

The local ad-check APKs use the same package, version and signature as build 25. Only diagnostic variants have the expandable **About → Ad status** panel. Do not assume it is available in the official download. Diagnostic variants are local build outputs and may be removed by a clean build. Do not publish them as official releases. Keep test ads limited to debug builds. Inspect only app-scoped SDK outcomes and remove URLs or identifiers before sharing logs.

## Verification and rollback

1. Run `node --test tests/adManager.test.mjs src/utils/adPolicy.test.mjs`, `npm test`, `npm run lint` and `npm run build`. For backend flag changes run `python3 -m pytest -q backend/tests/test_ads_config.py` against a disposable local test database.
2. Inspect `dist/index.html` and the deployed homepage source. Expect one verification tag and one sponsored URL when enabled. Confirm the sponsored URL is absent from an Android-targeted build. Compare the official APK checksum with `public/downloads/apk-release.json`.
3. With a fresh web session check About at phone and desktop widths. Test the mobile list with a test account. Verify that the link goes away when opening a conversation, entering a call, opening a blocking sheet, opting out or widening the chat layout. Check login and legal pages separately. Test disabled and unavailable config with mocks. Avoid synthetic ad clicks and inspect the link attributes instead.
4. Website-only rollback uses an empty `MONETAG_SMARTLINK` build value and a new website deployment. Leave the verification tag and worker in place. Turning off the shared banner switch also affects Android. Turning off the master switch affects both platforms. Allow for caching and reload the page after rollout.
5. A website deployment does not require an APK release. `npm run android:apk:debug` builds a local debug artifact. `npm run android:apk` signs an official release, regenerates metadata and replaces the download copies. Use the latter only for an intended Android release.
