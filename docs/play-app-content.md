# JDLX Chat · Google Play App content

Prepared on 31 December 2026 for **in.jdlxmobile.chat**. These answers apply to the Google Play channel targeting API 36. They are drafts. No Play Console save, declaration, agreement, rating or approval is implied.

## 1. Data safety

| Field | Proposed answer |
| --- | --- |
| Collect or share user data | Yes |
| All collected data encrypted in transit | Verification pending. The release network policy blocks cleartext HTTP. Confirm all off-device paths including SDKs, maps, WebRTC signaling, STUN/TURN, embedded media and reporting before selecting Yes. A single uncovered transfer changes the answer. |
| Account creation | Username and password, OAuth via Google. The app also accepts an email or mobile number as a login identifier. A Google signup for a new profile requires completion of the profile and password fields. |
| Can users request deletion of their account and associated data | Yes |
| Account deletion URL | https://jdlx-chat.vercel.app/delete-account |
| Can users request some data deletion while keeping an account | Yes. Users can stop sync and remove synced contacts. Requests for selected records can go through support. Use https://jdlx-chat.vercel.app/privacy for the rights and contact instructions if a URL is requested. |
| Independent security review or Families badge | No verified certification. Leave these claims unselected. |
| Privacy policy URL | https://jdlx-chat.vercel.app/privacy |

In the app use Profile or About → Delete Account. Signed-out password users can use the web form. Google-only users can sign in and open About or request help from support. The [deletion policy](https://jdlx-chat.vercel.app/account-deletion-policy) describes immediate active-system deletion and a backup window of up to 30 days. Verify the backup schedule with operators. Other people’s copies and limited legal or safety records may remain.

**CSV workflow.** Keep a backup via Export to CSV first. Import overwrites earlier answers. Data-Safety-DRAFT.csv uses the official [Google Play sample and instructions](https://support.google.com/googleplay/android-developer/answer/10787469). Only response values have been changed. The encryption field is intentionally open. Resolve it and review every selected data type before importing. The sample has older labels and lacks some newer questions, including account creation and deletion URLs. If the current export differs, use Data-inventory.csv to fill the live fields. Check the preview, including every other distributed version and region.

The draft marks 23 of 38 data types as collected, including 5 also shared. Ten are marked required. All selected types have a use that may outlast a live request, so the draft makes no ephemeral-only claim. Reconfirm the following assumptions.

- Basic sign-up fields and core messaging are required. Gender can be withheld. Use Other info for gender. The obsolete combined gender and sexual-orientation label in the sample does not describe the current field.
- Photos, video, audio, files, status, location, contacts and search use optional features. Online user and music queries leave the device. Check logs and retention. Mood is used for social expression. Reassess health disclosures if mood is used for a health feature.
- Direct device-only encryption and deliberate recipient transfers have limited disclosure exceptions. Group or legacy messages, support evidence, status, audio, ordinary files and live location can be server-readable. Do not make a universal end-to-end encryption claim.
- The draft treats hosting, FCM, Sentry and storage as processing on the developer’s behalf. Check contracts and any independent uses, including maps, embedded YouTube, domain lookups and SDK subprocessors. Verify whether any partner uses location or device metadata for additional purposes. [Firebase Android data guidance](https://firebase.google.com/docs/android/play-data-disclosure)
- Confirm whether IP-derived location is generated for every session, whether search logs are retained, whether all users can opt out of diagnostics and whether ad partners process installed-app query results in this configuration. Adjust required status, retention and sharing accordingly. A permission alone cannot establish actual collection.

## 2. Ads and advertising ID

| Field | Proposed answer |
| --- | --- |
| Contains ads | Yes |
| Uses advertising ID | Yes |
| Advertising ID purposes | Advertising or marketing, including delivery and ad measurement. Check for additional independent analytics, personalization or anti-fraud uses in the active provider agreement. |
| SDK and placements | Start.io 5.5.2. Native card and banner fallback on the phone chat list, banner on About. |
| Choice | Allow or decline before SDK activation in the Play build. About → Optional ads on this device controls future requests. Restart to end a running session. |

Advertising can involve approximate and permitted precise location, device identifiers, app interactions and conditional app-presence queries. The draft treats SDK crashes and performance diagnostics as collected for analytics. Confirm the [SDK disclosure](https://support.start.io/hc/en-us/articles/4413793394962-Google-Play-Safety-Section-Data-Disclosure) against the [provider policy](https://www.start.io/policy/privacy-policy/) and actual settings, including SDK version, age restrictions, consent and creative categories. Ads are optional and have no role in signup, sending a message or making a call. Monetag belongs to the website. The live ad switches were enabled at the check. This does not prove ad delivery or child-safe inventory. [Advertising ID guidance](https://support.google.com/googleplay/android-developer/answer/6048248)

## 3. Audience and child safety

| Field | Proposed answer |
| --- | --- |
| Target audience | 13–15, 16–17, 18 and over. Leave all younger groups unselected. |
| Intended for children under 13 | No. Guardian approval does not create an exception. Teens under 18 need permission and supervision. Apply any higher local minimum age. |
| Published standards | https://jdlx-chat.vercel.app/child-safety |
| Designated person | Jaydev |
| Contact email | jdlxofficial@gmail.com |
| In-app reporting | Yes. Received message menu → Report message, or Report Contact → Child safety or exploitation. Group or status concerns can use Help & Support → Harassment & Abuse and urgent escalation. |
| Blocking | Yes for direct contacts. Shared group visibility can remain. |
| Review, removal and reporting | Operator confirmed a review process, removal of confirmed CSAM and reporting to the applicable authority. The operator must make any compliance certification in the live form. |
| Parent requests | https://jdlx-chat.vercel.app/support?request=guardian |
| Terms and grievance | https://jdlx-chat.vercel.app/terms and https://jdlx-chat.vercel.app/grievance |

**Suggested standards response**

JDLX Chat prohibits child sexual abuse and exploitation, grooming, sextortion and child sexual abuse material. Users can report a message or contact in the app and block direct contact. Our team prioritizes child safety reports, removes confirmed material, bans offending accounts and reports confirmed cases to the appropriate authority under applicable law. Parents can request account review or deletion without signing in. Never download, attach or forward abusive material.

The signup checkbox is self-attestation. Do not claim verified age or verified parental consent. Check regional obligations, suitability of all advertising and the appeal of listing art to children. The [audience form](https://support.google.com/googleplay/android-developer/answer/9285070) and [Families rules](https://support.google.com/googleplay/android-developer/answer/9893335) depend on audience and market. Complete the [Child Safety Standards](https://support.google.com/googleplay/android-developer/answer/14747720) form when applicable. Google names Social, Dating and anonymous or random chat apps in its scope. Store category and actual features determine applicability.

## 4. Content rating and app access

| Prompt | Proposed answer |
| --- | --- |
| Contact email | jdlxofficial@gmail.com |
| Store category | Communication, subject to the actual listing |
| IARC category | Social or Communication. Primary feature is messaging. |
| Game, dating, anonymous or random matching | No. Users have accounts, can search for people and can communicate beyond their own phone contacts. |
| Users interact or exchange content | Yes. Direct and group text, calls, images, video, audio, documents, polls, status and music sharing. |
| Report or block | Yes. Reports can be reviewed after submission. Do not claim every message is screened before delivery. |
| Moderation | Reactive reporting and enforcement. If the question specifically asks about pre-moderation or proactive filtering, no universal screening is established. |
| Physical location shared with other users | Yes, when a user shares a pin or live location with a selected chat. Public broadcast to everyone by default is No. Match the exact question. |
| Online material beyond the download | Yes. User content and Vibe streaming, including embedded video where enabled. |
| General web browser, gambling, prizes, purchases, randomized paid items | No such core features identified in the Play app. External web links and optional ads exist. |
| Developer-provided violence, sex, language, drugs or other mature content | No such feature identified in the app shell. Check enabled music, artwork, lyrics, videos, editorial material and relevant ad categories before answering each content question. |
| Restricted access | Yes. A login is needed for chats and calls. Use dedicated reviewer accounts with a repeatable sign-in method in the secure Play form only. |

**Reviewer instructions**

Sign in with the provided test account. Open a prepared conversation, send a message, open its menu and review reporting options on a received message. Open the contact profile to review blocking. Use the call icons with a second authorized test account to try voice and video. During a connected call, press Home, open the ongoing notification and return to the call. Hang up. Open Contacts for optional sync and About for ad controls and account deletion.

A second staffed account or a reliable review procedure is needed for two-ended calls. Do not delete the only reviewer account. Complete the current [rating questionnaire](https://support.google.com/googleplay/android-developer/answer/9859655) and accept any IARC terms only with authority. Ratings are assigned by the rating bodies. The target ages above are separate.

## 5. Permissions and special access

Use **Permissions.csv** for the merged Play manifest and **Call-declarations.md** for the foreground service and incoming-call fields. A real, reviewable video of each requested foreground service use remains necessary. Complete only applicable forms for the uploaded bundle and check [App content](https://support.google.com/googleplay/android-developer/answer/9859455) for changes.

**Contacts access statement**

JDLX Chat lets users enable address book sync to find existing contacts on the service and keep those matches up to date when they return. It sends selected account sync data consisting of names and phone numbers to our matching service after consent and Android permission. The Contacts tab lets users stop sync and remove synced contacts. Declining leaves manual search and chat available. A one-time picker cannot keep the whole opted-in address book matched as contacts are added or changed.

The current target is API 36. If prompted, choose the matching contact discovery or synchronization use case. Reassess full access and the system picker before targeting API 37 under the [contacts guidance](https://support.google.com/googleplay/android-developer/answer/16935362). Do not claim default dialer or SMS privileges.
