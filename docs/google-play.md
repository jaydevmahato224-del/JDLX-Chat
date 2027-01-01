# JDLX Chat Google Play release

Candidate **1.2.51 (54)** targets Android 16 (API 36) and supports API 24 and up. The public direct APK remains 1.2.49 (52). The first destination for the signed bundle is internal testing. Production approval depends on the checks below. See the [App content answers and verification notes](play-app-content.md).

## Build and distribution

Run `npm run android:play` from the repository root with the installed npm dependencies, Android SDK 36, JDK 21, a configured release keystore and Firebase Android configuration. The script builds a private copy of the project. It uses the existing local signing configuration and removes the copy on exit. Keep signing credentials, Firebase configuration and reviewer credentials out of Git.

Set the Play version in `android/play-release.json` before a new release. Keep the application ID `in.jdlxmobile.chat`. Choose a version code above every code previously uploaded to Play and above the direct build being upgraded. Check the Play Console release history before uploading. The direct APK version and download metadata have their own release process.

The output directory is `android/app/build/outputs/play/`.

| File | Purpose |
| --- | --- |
| `jdlx-chat-play.aab` | Signed bundle for the Google Play internal testing track |
| `jdlx-chat-play-test.apk` | Local install and upgrade checks for the same Play build |
| `mapping.txt` | Keep with this release for interpreting R8 crash reports |
| `SHA256SUMS` | Run `sha256sum -c SHA256SUMS` in the output directory |

The Play build sends users to Google Play for updates. Its build check rejects direct updater assets. The website and directly distributed Android app retain their existing download and update behavior. The command `npm run android:apk` publishes direct downloads and is a separate release action.

The Play build checks the version code against the published direct APK and compares both APK signing certificates. It runs release unit tests, checks the merged APK manifest for unexpected permissions and exported components, verifies signatures and checks the bundle archive. These local checks cannot see earlier uploads in Play Console or verify which signing certificate Google will use for installed builds. With a populated Gradle cache, `JDLX_GRADLE_OFFLINE=1 npm run android:play` avoids Gradle network requests.

## Release manifest review

Review [target API requirements](https://support.google.com/googleplay/android-developer/answer/11926878) again on submission day. A manifest entry by itself does not establish whether data is collected, shared or retained.

| Feature | Check before submitting |
| --- | --- |
| Incoming calls and notifications | Review [foreground service and full-screen intent declarations](https://support.google.com/googleplay/android-developer/answer/13392821). Document the user-initiated ongoing microphone and camera service, the effect of interruption and the video demonstration. Test incoming calls on a locked phone with notifications or full-screen access denied. |
| Camera, microphone and contacts | Test call, voice note and camera permission denial. In Contacts, test declining sync, enabling it, removing the synced list and switching accounts on a shared phone. Recheck [contact permission rules](https://support.google.com/googleplay/android-developer/answer/16935362) before raising the target SDK. |
| Android ads | Declare ads and review both advertising ID and AdServices Topics. Test the initial choice, About controls and opt-out after relaunch. Follow [the advertising guide](advertising.md). |
| Photos, audio and downloads | Play uses system selection without broad media reads. Legacy storage writes end at API 28. Check camera capture, file selection, sharing, save and export. |
| Location | Check one-time and live sharing, expiration, stop, loss of permission, backgrounding and relaunch. Review access by any initialized SDK when location permission is granted. |
| App lock and screen capture | Review biometric unlock, fallback access and screen capture detection with the privacy disclosures. |

## Data safety worksheet

Use this inventory to prepare [Data safety](https://support.google.com/googleplay/android-developer/answer/10787469). Verify collection, sharing, purposes, optionality, retention and deletion for each enabled feature, processor and region using the deployed services. Confirm encryption in transit across all endpoints. Group and legacy rooms can have server-provided keys. Live-location records and ordinary document uploads are server-readable. Avoid a blanket end-to-end encryption claim.

| Data to reconcile | Processing to verify |
| --- | --- |
| Name, account identifiers, email, phone, avatar and profile | Registration, Google sign-in, recovery, account administration and safety |
| Contacts | Optional matching stores the submitted names and numbers. Test replacement and deletion on the server. |
| Messages, images, video, voice notes, documents, status, polls and group activity | Delivery, storage, expiry, local copies, forwards and deletion. Review retention after an account is closed. |
| Precise and approximate location | Optional map and live sharing, map tiles, ad SDK access and IP-derived location |
| Call activity, notifications and device identifiers | WebRTC signaling, call metadata, Firebase messaging, push tokens, session records and abuse prevention |
| App interactions, search, music and other user content | Mood, Vibe, embedded players, reports, support requests and attachments. Separate local-only history from server requests. |
| Diagnostics, advertising IDs, installed apps and ad interactions | Review any enabled Sentry reporting, Android SDK behavior, identifiers, purposes and sharing. Compare [Start.io disclosures](https://support.start.io/hc/en-us/articles/4413793394962-Google-Play-Safety-Section-Data-Disclosure) and [provider policy](https://www.start.io/policy/privacy-policy/) against SDK 5.5.2 and actual configuration. |

## Before submitting

- Deploy the matching web pages and backend. Check all public pages signed out, with JavaScript enabled, on a clean device. Check remote branding overrides for outdated text. Verify the [user data policy](https://support.google.com/googleplay/android-developer/answer/10144311) and [account deletion requirements](https://support.google.com/googleplay/android-developer/answer/13327111) against the live service. Confirm the backup deletion schedule and any legal exceptions with the operator.
- Confirm the grievance officer's appointment, monitored mailbox and staffing for the published deadlines. Review the applicable [Indian intermediary rules](https://www.meity.gov.in/static/uploads/2026/02/49d4c4b42fc2d3dce00e0fdcf7ed1389.pdf#page=12) and [amendments](https://www.meity.gov.in/static/uploads/2026/03/0b576f2071694b52e4cd6bb1b6dfab1e.pdf#page=11) with counsel before relying on the text.
- Verify the audience against the 13+ terms and parental permission for under-18s. Confirm regional requirements, age controls and ad categories. Test [reporting, blocking and moderation](https://support.google.com/googleplay/android-developer/answer/12923286) including group content. Confirm the [child safety contact, reporting process and standards](https://support.google.com/googleplay/android-developer/answer/14747720). Check regional music rights and embedded player rules for enabled Vibe sources.

- In [Play App Signing](https://developer.android.com/studio/publish/app-signing), check the package and certificates. For upgrades over the existing direct APK, plan for the same app signing key before enrolling. A signing key generated by Google can differ from the local release key. Verify OAuth, Firebase and app links against the Play signing certificate as applicable.
- Complete [App content](https://support.google.com/googleplay/android-developer/answer/9859455) with the actual audience, content rating, ad declaration, child safety contact, account deletion and reviewer access. Provide working test credentials and login instructions only in the secure Play Console form.
- Use dedicated review accounts and give reviewers a repeatable sign-in route without personal authentication codes. Include steps to reach chats, group controls, calls, Contacts, About, report/block and deletion. Keep credentials out of release archives. Refresh store screenshots with fictional profiles on the release build.
- Test the Play-delivered build on physical phones. Check clean install and upgrade, login and relaunch, recovery and logout, direct and group messages, media, read receipts, notifications and background calls. Verify morning check-in, skip, quick edit, privacy, live friend moods, expiry and clearing. Confirm About opens the Play listing and ordinary downloads work. Review Android vitals and the pre-launch report before rolling out.
- Check [production access requirements](https://support.google.com/googleplay/android-developer/answer/14151465) for the developer account. Uploading an internal test build does not complete production review.

## Public pages

- [Privacy policy](https://jdlx-chat.vercel.app/privacy)
- [Terms](https://jdlx-chat.vercel.app/terms)
- [Account deletion](https://jdlx-chat.vercel.app/delete-account)
- [Deletion policy](https://jdlx-chat.vercel.app/account-deletion-policy)
- [Child safety](https://jdlx-chat.vercel.app/child-safety)
- [Grievance redressal](https://jdlx-chat.vercel.app/grievance)
- [Support](https://jdlx-chat.vercel.app/support)
- [About](https://jdlx-chat.vercel.app/about)

## English listing draft

**JDLX Chat Messenger**

Chat with friends, start group conversations and share your daily mood.

Send messages, share photos and make voice and video calls in JDLX Chat. Create groups, run polls and keep up with friends through status updates.

Choose a mood at the start of your day or skip the check-in. Tap the mood in the header to change or clear it later. Use Mood Connect to choose who can see it.

Search your chats, pin conversations and use the unread filter to find messages you missed. Manage friend requests, notification settings and privacy controls from the app.

## Release notes draft

Choose whether to sync your contacts and remove a synced list from Contacts. Long-press a received message to report it. Review optional ads in About. This update also improves attachment handling and clarifies privacy and account deletion.
