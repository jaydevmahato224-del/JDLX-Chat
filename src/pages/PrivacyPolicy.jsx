import { Lock } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_PRIVACY = `# Privacy Policy

Last updated: 1 January 2027
Effective date: 1 January 2027

## 1. Introduction
This Privacy Policy explains how JDLX Official operates JDLX Chat and how JDLX Chat (the "App", "we", "us") collects, uses, shares and protects your information. It covers the JDLX Chat website, the installable web app (PWA), the JDLX Chat Android app, location sharing, JDLX Vibe music features, optional in-chat casual games (such as Ludo) and JDLX Buddy. Optional features have separate controls. Turning off a feature may leave earlier records subject to the retention rules below.

## 2. Information We Collect
- Account information: name, username, email address, mobile number, gender selection (including “Prefer not to say”), optional bio and avatar, Google sign-in identifier when you use Google sign-in, and your last seen time. Your password is stored only as a one-way hash, never as plain text.
- Encryption keys: your public encryption key, an optional PIN-encrypted backup of your identity key, and a verifier hash that confirms a PIN unlock. Your private key and your PIN stay on your device.
- Messages and chat data: message content as stored on our servers, sender and recipient identifiers, room or group, timestamps, delivery and read state, reactions, replies, edits, deleted flags, and message type.
- Media and other content you send: photos, videos, voice notes, files, avatars, status updates, message capsules, polls and group tool data, personal memories, and shared location pins.
- Location and live location: when you share your location, the latitude and longitude (and accuracy, when available) of the selected place. When you share live location, we also receive the duration you select (15 minutes, 1 hour or 8 hours), repeated updates of your latitude, longitude, accuracy and update time, and a session identifier. Live-location updates are sent to our servers and stored there in readable form so participants in that chat can see your progress.
- Vibe and music data: Vibe profile and mood song references, music references in stories, music shares and listening invitations, room membership and roles, queue and playback state, track identifiers and timestamps. The app keeps favourites, playlists, listening and search history and resume positions on this device. It uses recent plays locally for recommendations. Catalogue searches and requests for tracks and artwork reach our services.
- JDLX Buddy (local-only companion): JDLX Buddy runs entirely on your device using local rules and animations — no AI models, no external APIs and no backend transmission. Your Buddy preferences (enabled state, tips, dismissed tips, safe roaming, Vibe companion toggle, animation intensity and outfit) are stored only in your device's local storage per account. Optional reactions to typing duration, numeric character count, delivery state or selected sweet phrases (for example "I love you" / "I miss you") are evaluated transiently in memory on your device and are never logged, stored or sent to our servers or third parties.
- In-chat casual games (Ludo and similar features): when you create, join or play a game inside a chat room, we process the room identifier, match identifier, host/creator identifier, participant display names, seat colours and human/bot flags, chosen game rules, match phase (lobby, playing or finished), token positions, server-generated dice outcomes, turn timers, match version and timestamps. Quick emoji reactions sent during a game are relayed in real time to participants and are not stored as permanent chat messages. We do not collect payment cards, bank details, UPI IDs, betting records, wallet balances or tournament entry fees for in-chat games, because our games are free and strictly prohibit real-money gambling, betting ("satta") or paid tournaments.
- Calls: call history (caller, callee, call type, start and end time, state) and connection setup data (such as call offers, answers and network candidates). Our servers do not record call audio or video.
- Contacts (optional): when you choose to sync your phone address book, we receive and store the phone numbers and contact names you send. We replace your stored list on each sync to suggest friends and invitations. Android sync runs on opening or returning to the app after you allow sync for your account and grant Contacts access. On supported browsers you choose which contacts to send. Use Stop sync and remove synced contacts in the Contacts tab to remove the list. Other devices with sync enabled can upload their lists again.
- Device, session and usage data: app version, device model and operating system, device label, browser user agent, IP address recorded with your login sessions and security events, last seen time, feature usage counters and basic diagnostics.
- Push notifications: your device push token (Firebase Cloud Messaging on Android), your browser push subscription (on supported browsers), device platform and, on Android, device model.
- Safety data: users you block, reports you file (accounts, chat or message references, reason and details you enter), screenshot alert events on supported devices, suspicious domain reports, and security events such as login and session records.
- Support data: the contact name, email address and phone number you provide, ticket subject and description, and any screenshots or files you attach to a support request.

## 3. Messages, Encryption and Its Limits
Current versions encrypt chat text on your device before sending. A recovery PIN can unlock an encrypted identity backup. It cannot recover message history that exists only on a lost device.
- Direct chats using device keys protect message text with end-to-end encryption. Group and legacy chats can use a server-provided room secret. This allows the service to access the key needed to decrypt those messages.
- In supported direct chats, the app also encrypts photos and videos before upload. Other uploads, including voice notes, documents, avatars, status updates, support attachments and media in older or group chats, may be readable on our servers.
- Location pins and live-location share cards are sent as chat messages and stored like other message content. Live-location updates are different: while you are sharing, our servers receive, store and relay your latitude, longitude, accuracy and timestamps in readable form, not as end-to-end encrypted text. Ending or expiring a share stops further updates.
- Vibe profile songs, mood songs and music stories are stored with the profile, mood or story they belong to. Listening room and Vibe Together membership, roles, queue and playback timeline are stored on our servers and are not end-to-end encrypted.
- In-chat game match state (lobby membership, display names, seat colours, rules, dice rolls, token positions, turn timers and finish ranks) is stored on our servers in readable form (not end-to-end encrypted) so our servers can validate turns, prevent cheating, keep devices in sync, and allow administrators to monitor or close matches that violate our Terms (including suspected gambling, "satta" or unauthorised paid tournaments).
- Older chats, or messages sent by older app versions, may not be encrypted. Messages sent without encryption are stored as plain text on our servers.
- We can see message metadata, such as who sent a message, to whom, when, and its delivery and read state. This metadata is needed to deliver messages.
- Calls use WebRTC. Audio and video travel between the participants' devices and are encrypted in transit by WebRTC. Connection servers (STUN, and TURN relay when used) help devices find each other; during a call your IP address may be visible to the other participant and to those connection servers.
- Data stored on your device, including your chat history cache, Vibe favourites list and JDLX Buddy preferences, stays on that device and is protected by the App's local storage controls.

## 4. How We Use Your Information
We use your information to: create and manage your account; sign you in, including with Google; deliver messages, media, location shares, calls and notifications; sync contacts you choose to share and suggest friends; show your chosen mood, status, profile song or music story to the audience you select; provide Vibe music playback, sharing and listening rooms; operate and synchronize free in-chat casual games and enforce fair-play and anti-gambling rules; keep the App working through updates and crash reports; prevent fraud, spam, abuse, illegal betting ("satta"), unauthorised paid tournaments and child safety violations; enforce our Terms; respond to support requests and legal requests; and understand feature usage so we can improve the App.

## 5. Legal Bases
Where applicable law requires a legal basis, we process data as needed to provide the service you request, with your consent (for example contacts sync, location sharing, Vibe music features, notifications, ads and optional security lookups), to comply with legal obligations, and for legitimate safety and security purposes.

## 6. Information We Share
We do not sell, rent or trade your personal information. We share data only as described here:
- Other users: when you chat, call or share content, other users can see your name, username, avatar, the messages, media and location you send, and a mood or status you choose to share. If you share live location, participants in that chat can see your live position, accuracy and update time until you stop sharing or the selected time ends. People in a group can see your group membership and messages sent to the group. When Vibe features are enabled, friends or your chosen audience can see a profile song, mood song or music story, and music-room participants can see room membership, roles, queue and playback position. When you join an in-chat game, other participants in that chat room can see your display name, seat colour, bot/human indicator, dice rolls, token moves, turn timer, finish rank and quick reactions.
- Service providers who operate the App for us under contract: cloud hosting and database providers (Vercel for the website, Railway for the chat backend, and hosted or isolated databases), Supabase for real-time event delivery, Backblaze B2 for Vibe audio storage and streaming, Google for Google sign-in, Firebase Cloud Messaging for push notifications, and Google public STUN servers for call connections.
- Crash reporting: when error reporting is enabled, crash and error reports go to Sentry. We redact password fields before sending them.
- Maps: map previews load tiles from OpenStreetMap, which receives standard connection information such as your IP address and browser details and the map tile requested. When you open directions or an external map app, the coordinates of the shared place are sent to that map service or app. Their own terms and privacy policies apply.
- YouTube: when YouTube tracks are enabled and you play one, the embedded YouTube player loads from YouTube (Google) and YouTube may receive standard device, browser, IP address and playback information under Google's privacy policy. We do not send your messages, contacts, encryption keys or chat contents to YouTube.
- Advertising providers, as described in sections 8, 9 and 10 below.
- Security lookup: when you use the link-safety check while the optional external lookup is enabled and you consent to the external lookup, the domain name you check is sent to a reputation lookup service.
- Legal and safety: when required by law; to respond to valid legal process; to protect the safety, rights or property of our users or the public; or to enforce our Terms.
- Business changes: if the App or our business is transferred or merged, data may transfer as part of that transaction, subject to this policy.

## 7. Data Retention
We keep your account information while your account is active. We keep messages, media, call records, statuses, moods, contacts and push tokens until deletion, expiry or cleanup. Once participating devices confirm local storage, eligible message bodies and unused attachments may be removed from our servers after at least 24 hours. References and delivery records can remain. Signing out manually or clearing app data may erase the last local copy. For example, synced contacts are replaced each time you sync, and statuses expire.
- Location pins stay with the chat messages they belong to. Live-location updates and session records (including the last coordinates, accuracy, timestamps and status) are stored on our servers while you share and afterward as a session record. Stopping or expiry stops further sharing and updates but does not by itself delete that record. We remove live-location records when the related chat or account is deleted, except for limited records we must keep for legal or safety obligations.
- Vibe listening sessions, membership and invitation records are kept to operate the features and for safety. Expired session records may be retained by our systems until a retention process or related account deletion removes them.
- In-chat game match records are stored one active slot per chat room until replaced by a new match, closed by the host, force-closed by an administrator, or deleted when the chat room or the match creator's account is deleted. Limited moderation or audit records (for example, an administrative force-close event or a filed abuse report) may be retained as needed for safety, anti-gambling enforcement and legal obligations.
- Resolved or closed support tickets and their messages are removed by our retention process after 365 days unless an appeal is pending; open tickets are kept as needed. Resolved security events are eligible for removal after 180 days and read in-app notifications after 90 days.
- Security and session records, and unresolved support tickets, are kept for as long as needed for safety, dispute resolution and legal obligations. After account deletion, any remaining backups follow the backup retention schedule described in the deletion policy.

## 8. Advertising in the Android App (Start.io)
The JDLX Chat Android app may show ads from Start.io (formerly StartApp) on the conversation list screen and the About page only. Ads never appear inside private or group conversations, during calls, or on login and registration screens, and there are no splash, return or full-screen interstitial ads.
- Start.io may collect and share your IP address, device and app information, advertising ID when available, ad views and interactions and approximate or precise device location if location access is granted. Depending on Android settings and availability of the advertising ID, it may collect information about installed apps. It also collects SDK performance and crash diagnostics. Advertising partners may use this information to serve, personalize and measure ads.
- Message content, your contacts, encryption keys, username, phone number, age and gender are never sent to the advertising SDK and are never used for advertising.
- In the Google Play version, the app asks before starting Start.io. Declining leaves chat available. To stop new ad requests, open About and turn off ads. Restart the app to end a running SDK session. The choice applies to this installation. Direct downloads may use different ad controls. JDLX can also disable ads remotely.
- Android settings let you remove your advertising ID or revoke location permission. See the Start.io privacy policy for its data practices, retention and opt-out options.
- The web and PWA versions of JDLX Chat do not load the Start.io SDK and show no Start.io ads.

## 9. Sponsored Links on the Website
JDLX Chat may show a sponsored Monetag link on the mobile chat list and the About page. The link is labelled as sponsored and opens an external offer in a new tab only when you select it. We do not include messages, contacts, account identifiers or the page address in the link. The external site receives standard connection information such as your IP address and browser details when you visit it, and it may use its own cookies or device identifiers under its own privacy policy.

## 10. Sponsored Page with Monetag In-Page Push (Website)
JDLX Chat may show Monetag In-Page Push ads on a separate public page (/sponsored.html), and on the website that page may also appear inside the sponsored slot at the bottom of the chat list and the About page. In both cases the ads load in a frame separate from your chats. This sponsorship is off by default and is enabled only when JDLX turns it on. The page loads no chat features and JDLX sends Monetag no messages, contacts, encryption keys, account identifiers or session information. When sponsorship is enabled, Monetag's script may collect standard advertising data such as your IP address, browser and device details, and ad impressions and interactions, as described in Monetag's own privacy policy. Ads never appear inside private or group conversations, during calls, or on login and registration screens, and the Android app does not load this website sponsorship.

## 11. Your Rights
You may: access and update your profile information; request a copy of your data; correct inaccurate data; request deletion of your account and associated data; withdraw consent for optional features such as contacts sync, location sharing, Vibe music features, notifications or advertising personalization; and opt out of in-app ads where the App offers that control. To exercise these rights, contact us at ${DEFAULT_SUPPORT_EMAIL}. Depending on your location, including under India's Digital Personal Data Protection Act, 2023, you may also have the right to nominate someone to exercise your rights and to complain to the Data Protection Board of India.

## 12. Account & Data Deletion
You can permanently delete your account and personal data at any time:
- In the App: Profile, then Delete Account.
- On the website, open /delete-account, enter your username, email or mobile number and password, then type DELETE. If you use only Google sign-in, sign in first and open About → Delete Account, or email ${DEFAULT_SUPPORT_EMAIL} to request deletion.
Deletion removes your profile, credentials, contacts, blocks, reports you filed, statuses, moods, memories, settings, push tokens, support tickets you opened, live-location records, Vibe profile and mood music, music-room memberships, in-chat game matches you created, direct chats and messages you sent in groups. Copies others saved or forwarded may remain. See the Account & Data Deletion Policy for full details, including limited records that may be retained for legal and safety obligations.

## 13. Security
We use encryption in transit, hashed passwords, access controls and device-side encryption for your keys to protect your data. Live-location updates and Vibe room state are protected in transit but stored in readable form on our servers so the features can work; share location and music only with people you trust. No method of transmission or storage is completely secure. You are responsible for keeping your password, recovery PIN and device safe.

## 14. Children's Privacy
Children under 13 cannot use the App, even with permission. Users aged 13–17 need a parent’s or guardian’s permission and supervision. A higher local minimum age still applies. We do not knowingly collect personal information from children under 13. When we confirm an under-13 account, we disable it and delete associated personal data, subject to limited legal and safety retention requirements.
Parents and guardians can open Child Safety → Parent or guardian request or email ${DEFAULT_SUPPORT_EMAIL} without signing in to report an underage account, withdraw permission or request review or deletion of a child’s data. Use your own contact details. Do not send passwords, codes, identity documents, private chats or images. We may verify your relationship before acting. We handle requests as support records under section 7.

## 15. Permissions We Request
The App asks for device permissions only when a feature needs them, and you can deny any permission and still use the rest of the App:
- Microphone: record voice notes and make voice or video calls. Audio is captured only while you are recording or on a call.
- Camera: make video calls and take photos you choose to send. The camera is active only while you are using it.
- Contacts (optional): read phonebook names and numbers for matching on our servers. The phone numbers and names you sync are stored on our servers as described in section 2 and are not sold or shared for advertising.
- Location (optional): share a one-time pin or live location in a chat. Android and browsers ask for permission when you start sharing, and live updates stop when you tap stop or the selected time ends. We do not request background or always-on location access. With ads enabled, the advertising SDK may also use location permission as explained in section 8.
- Notifications (Android 13+): show new message, call and update alerts. You can turn notifications off at any time in App settings or system settings.
- Full-screen call alerts (Android 14+): show the incoming-call screen over the lock screen. This can be disabled in system settings.
- Photos, files and media are selected through the system picker in the Google Play version. Direct downloads may also request audio access. Android 7–9 may need storage access to save to the gallery.
- Biometric unlock uses the system authentication result. The app does not receive your fingerprint or face template.
- On supported Android devices the system can tell the app about a screenshot. The app can notify the chat about the event without receiving the screenshot image.
- During an ongoing call, a foreground service can keep the microphone and, for video, the camera active when the app goes into the background. Ending the call stops this service.

## 16. International Data Transfers
Our service providers may process and store data in countries other than your own. Where required, we use appropriate safeguards for these transfers.

## 17. Changes to This Policy
We may update this Privacy Policy from time to time. We will post the revised policy here and update its effective date. Continued use of the App after changes are posted constitutes acceptance of the revised policy.

## 18. Contact Us
If you have questions about this Privacy Policy or your data, contact us at ${DEFAULT_SUPPORT_EMAIL}. Grievance Officer details are published in our Grievance Redressal Policy.
`

export default function PrivacyPolicy({ onReturnToSignup }) {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_PRIVACY.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalPolicyPage
      onReturnToSignup={onReturnToSignup}
      title="Privacy Policy"
      subtitle="Your data, your control"
      icon={Lock}
      brandingField="official_chat_privacy_text"
      defaultContent={defaultContentWithEmail}
      contentId="privacy-content"
      checkboxId="privacy-checkbox"
      primaryLabel="Privacy Policy"
      companionLabel="Terms & Conditions"
      companionTo="/terms"
      readErrorMessage="Please read the full privacy policy before accepting."
      acceptToastMessage={(brand) => `Privacy policy accepted. Welcome to ${brand}!`}
      idleButtonLabel="Read & Accept Privacy Policy"
      scrollHint="Please scroll to the bottom of the privacy policy before accepting."
    />
  )
}
