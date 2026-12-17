import { Lock } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_PRIVACY = `# Privacy Policy

## 1. Introduction
This Privacy Policy explains how JDLX Chat (the "App", "we", "us") collects, uses, shares and protects your information. It covers the JDLX Chat website, the installable web app (PWA) and the JDLX Chat Android app. By using the App, you agree to the practices described below. This policy describes the current App; if a feature is turned off, the data described for it is not collected while it is off.

## 2. Information We Collect
- Account information: name, username, email address, mobile number, optional profile details (bio, gender, avatar), Google sign-in identifier when you use Google sign-in, and your last seen time. Your password is stored only as a one-way hash, never as plain text.
- Encryption keys: your public encryption key, an optional PIN-encrypted backup of your identity key, and a verifier hash that confirms a PIN unlock. Your private key and your PIN stay on your device.
- Messages and chat data: message content as stored on our servers, sender and recipient identifiers, room or group, timestamps, delivery and read state, reactions, replies, edits, deleted flags, and message type.
- Media and other content you send: photos, videos, voice notes, files, avatars, status updates, message capsules, polls and group tool data, and personal memories.
- Calls: call history (caller, callee, call type, start and end time, state) and connection setup data (such as call offers, answers and network candidates). Our servers do not record call audio or video.
- Contacts (optional): when you choose to sync your phone address book, we receive and store the phone numbers and contact names you send. We replace your stored list on each sync and use it to suggest friends who already use the App and invite options for others.
- Device, session and usage data: app version, device model and operating system, device label, browser user agent, IP address recorded with your login sessions and security events, last seen time, feature usage counters and basic diagnostics.
- Push notifications: your device push token (Firebase Cloud Messaging on Android), your browser push subscription (on supported browsers), device platform and, on Android, device model.
- Safety data: users you block, reports you file, suspicious domain reports, and security events such as login and session records.
- Support data: the contact name, email address and phone number you provide, ticket subject and description, and any screenshots or files you attach to a support request.

## 3. Messages, Encryption and Its Limits
Current versions of the App encrypt direct and group chat messages on your device before sending. Your private key stays on your device; the server stores only your public key and an optional PIN-encrypted backup.
- Message text is stored on our servers as encrypted content, called ciphertext, and is decrypted on recipient devices. We cannot read encrypted message content.
- Not every item is end-to-end encrypted. Photos, videos, voice notes and other files you send are uploaded to and stored on our servers as sent, so we can deliver them to recipients. Avatars, status updates and support attachments are stored the same way.
- Older chats, or messages sent by older app versions, may not be encrypted. The App marks such messages as "Not E2EE". Messages sent without encryption are stored as plain text on our servers.
- We can see message metadata, such as who sent a message, to whom, when, and its delivery and read state. This metadata is needed to deliver messages.
- Calls use WebRTC. Audio and video travel between the participants' devices and are encrypted in transit by WebRTC. Connection servers (STUN, and TURN relay when used) help devices find each other; during a call your IP address may be visible to the other participant and to those connection servers.
- Data stored on your device, including your chat history cache, stays on that device and is protected by the App's local storage controls.

## 4. How We Use Your Information
We use your information to: create and manage your account; sign you in, including with Google; deliver messages, media, calls and notifications; sync contacts you choose to share and suggest friends; show your chosen mood or status to the audience you select; keep the App working through updates and crash reports; prevent fraud, spam, abuse and child safety violations; enforce our Terms; respond to support requests and legal requests; and understand feature usage so we can improve the App.

## 5. Legal Bases
Where applicable law requires a legal basis, we process data as needed to provide the service you request, with your consent (for example contacts sync, notifications, ads and optional security lookups), to comply with legal obligations, and for legitimate safety and security purposes.

## 6. Information We Share
We do not sell, rent or trade your personal information. We share data only as described here:
- Other users: when you chat, call or share content, other users can see your name, username, avatar, the messages and media you send, and a mood or status you choose to share. People in a group can see your group membership and messages sent to the group.
- Service providers who operate the App for us under contract: cloud hosting and database providers (Vercel for the website, Railway for the chat backend, and a hosted database), Supabase for real-time event delivery, Google for Google sign-in, Firebase Cloud Messaging for push notifications, and Google public STUN servers for call connections.
- Crash reporting: when error reporting is enabled, crash and error reports go to Sentry. We redact password fields before sending them.
- Advertising providers, as described in sections 8, 9 and 10 below.
- Security lookup: when you use the link-safety check while the optional external lookup is enabled and you consent to the external lookup, the domain name you check is sent to a reputation lookup service.
- Legal and safety: when required by law; to respond to valid legal process; to protect the safety, rights or property of our users or the public; or to enforce our Terms.
- Business changes: if the App or our business is transferred or merged, data may transfer as part of that transaction, subject to this policy.

## 7. Data Retention
We keep your account information while your account is active. We keep messages, media, call records, statuses, moods, contacts and push tokens until you delete them, delete your account, or a feature's own expiry applies. For example, synced contacts are replaced each time you sync, and statuses expire. Security and session records and support tickets are kept for as long as needed for safety, dispute resolution and legal obligations. After account deletion, backup copies, if any, are removed within 30 days.

## 8. Advertising in the Android App (Start.io)
The JDLX Chat Android app may show ads from Start.io (formerly StartApp) on the conversation list screen and the About page only. Ads never appear inside private or group conversations, during calls, or on login and registration screens, and there are no splash, return or full-screen interstitial ads.
- Data shared with Start.io is limited to what the advertising SDK needs to serve an ad: device and app information, the Android advertising ID, and ad interaction data such as impressions and clicks.
- Message content, your contacts, encryption keys, username, phone number, age and gender are never sent to the advertising SDK and are never used for advertising.
- Ads are off by default and are controlled remotely by JDLX; they can be disabled at any time. You can also reset or delete your advertising ID and limit ad personalization in Android Settings > Privacy > Ads. Start.io provides its own privacy disclosure where the law requires it.
- The web and PWA versions of JDLX Chat do not load the Start.io SDK and show no Start.io ads.

## 9. Sponsored Links on the Website
JDLX Chat may show a sponsored Monetag link on the mobile chat list and the About page. The link is labelled as sponsored and opens an external offer in a new tab only when you select it. We do not include messages, contacts, account identifiers or the page address in the link. The external site receives standard connection information such as your IP address and browser details when you visit it, and it may use its own cookies or device identifiers under its own privacy policy.

## 10. Sponsored Page with Monetag In-Page Push (Website)
JDLX Chat may show Monetag In-Page Push ads on a separate public page (/sponsored.html), and on the website that page may also appear inside the sponsored slot at the bottom of the chat list and the About page. In both cases the ads load in a frame separate from your chats. This sponsorship is off by default and is enabled only when JDLX turns it on. The page loads no chat features and JDLX sends Monetag no messages, contacts, encryption keys, account identifiers or session information. When sponsorship is enabled, Monetag's script may collect standard advertising data such as your IP address, browser and device details, and ad impressions and interactions, as described in Monetag's own privacy policy. Ads never appear inside private or group conversations, during calls, or on login and registration screens, and the Android app does not load this website sponsorship.

## 11. Your Rights
You may: access and update your profile information; request a copy of your data; correct inaccurate data; request deletion of your account and associated data; withdraw consent for optional features such as contacts sync, notifications or advertising personalization; and opt out of in-app ads where the App offers that control. To exercise these rights, contact us at ${DEFAULT_SUPPORT_EMAIL}. Depending on your location, including under India's Digital Personal Data Protection Act, 2023, you may also have the right to nominate someone to exercise your rights and to complain to the Data Protection Board of India.

## 12. Account & Data Deletion
You can permanently delete your account and personal data at any time:
- In the App: Profile, then Delete Account.
- On the website: open the Delete Account page and confirm with your username, email or mobile number and password.
Deletion removes your profile, credentials, contacts, blocks, reports you filed, statuses, moods, memories, settings, push tokens, and your messages in direct chats. See the Account & Data Deletion Policy for full details, including limited records that may be retained for legal and safety obligations.

## 13. Security
We use encryption in transit, hashed passwords, access controls and device-side encryption for your keys to protect your data. No method of transmission or storage is completely secure. You are responsible for keeping your password, recovery PIN and device safe.

## 14. Children's Privacy
The App is not intended for children under 13. We do not knowingly collect personal information from children under 13. If we learn that a child under 13 has an account, we disable the account and delete the associated personal data. If you believe a child has provided us with personal information, contact us at ${DEFAULT_SUPPORT_EMAIL} or see our Child Safety Policy.

## 15. Permissions We Request
The App asks for device permissions only when a feature needs them, and you can deny any permission and still use the rest of the App:
- Microphone: record voice notes and make voice or video calls. Audio is captured only while you are recording or on a call.
- Camera: make video calls and take photos you choose to send. The camera is active only while you are using it.
- Contacts (optional): match your address book on your device to suggest friends who already use the App. The phone numbers and names you sync are stored on our servers as described in section 2 and are not sold or shared for advertising.
- Notifications (Android 13+): show new message, call and update alerts. You can turn notifications off at any time in App settings or system settings.
- Full-screen call alerts (Android 14+): show the incoming-call screen over the lock screen. This can be disabled in system settings.
- Photos, files and media: upload images, voice notes, videos or files you explicitly pick. We receive only the items you choose to send.

## 16. International Data Transfers
Our service providers may process and store data in countries other than your own. Where required, we use appropriate safeguards for these transfers.

## 17. Changes to This Policy
We may update this Privacy Policy from time to time. We will post the revised policy here and update its effective date. Continued use of the App after changes are posted constitutes acceptance of the revised policy.

## 18. Contact Us
If you have questions about this Privacy Policy or your data, contact us at ${DEFAULT_SUPPORT_EMAIL}. Grievance Officer details are published in our Grievance Redressal Policy.
`

export default function PrivacyPolicy() {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_PRIVACY.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalPolicyPage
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
