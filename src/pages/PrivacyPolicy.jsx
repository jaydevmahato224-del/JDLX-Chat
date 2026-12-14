import { Lock } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_PRIVACY = `# Privacy Policy

## 1. Introduction
This Privacy Policy explains how JDLX Chat (the "App") collects, uses, and protects your information when you use the App. By using the App, you agree to the practices described below.

## 2. Information We Collect
- Account information: username, email, mobile number, and full name you provide during registration.
- Authentication data: password hash and login credentials used to verify your identity.
- Device information: device model, operating system, and app version for crash reporting and compatibility.
- Usage data: feature usage, login times, and general interaction metadata to improve the App.

## 3. Messages & End-to-End Encryption
Your messages are end-to-end encrypted. They are encrypted on your device before being sent and decrypted only on the recipient's device. We do not hold the encryption keys and cannot read your private conversations. Message content is never stored in plaintext on our servers.

## 4. How We Use Your Information
We use your information to: create and manage your account; deliver messages between you and your contacts; send notifications about new messages or calls; prevent fraud, spam, and abuse; and improve the App's performance and security.

## 5. Information We Share
We do not sell, rent, or trade your personal information. We may share limited data only when: required by law; to protect the safety of users; or with service providers who help operate the App under strict confidentiality obligations.

## 6. Data Retention
We retain your account information as long as your account is active. Message delivery records may be kept temporarily to ensure messages reach recipients. When you delete your account, your personal data is removed from our active systems.

## 7. Your Rights
You may: access and update your profile information; request a copy of your data; request deletion of your account and associated data; or withdraw consent by contacting support at ${DEFAULT_SUPPORT_EMAIL}.

## 8. Security
We use industry-standard encryption and security measures to protect your data. However, no method of transmission over the internet is 100% secure. You are responsible for keeping your password and recovery PIN confidential.

## 9. Children's Privacy
The App is not intended for children under 13. We do not knowingly collect personal information from children under 13. If you believe a child has provided us with personal information, please contact us.

## 10. Permissions We Request
The App asks for device permissions only when a feature needs them, and you can deny any permission and still use the rest of the App:
- Microphone: record voice notes and make voice or video calls. Audio is captured only while you are recording or on a call.
- Camera: make video calls and take photos you choose to send. The camera is active only while you are using it.
- Contacts (optional): match your address book on your device to suggest friends who already use the App. Contact data is used for matching and is not sold or shared for advertising.
- Notifications (Android 13+): show new message, call, and update alerts. You can turn notifications off at any time in App settings or system settings.
- Full-screen call alerts (Android 14+): show the incoming-call screen over the lock screen. This can be disabled in system settings.
- Photos, files, and media: upload images, voice notes, videos, or files you explicitly pick. We only receive the items you choose to send.

## 11. Data Collection & Permission Disclosure
We collect the minimum data needed to run the App:
- Account data: name, username, email or phone number, password hash, and optional profile details (bio, gender, avatar).
- Message metadata: sender, recipient, timestamps, delivery and read state. Message content is end-to-end encrypted and not readable by us.
- Device and usage data: app version, device model, operating system, crash logs, and feature usage counters. These are used for compatibility, security, and product improvement, and are never sold.
- Safety data: blocks, reports, and suspicious-link domain hashes used to keep users safe.
We do not sell personal data and do not use message content for advertising.

## 11A. Advertising in the Android App (Start.io)
The JDLX Chat Android app may show ads from Start.io (formerly StartApp) on the conversation list screen and the About page only. Ads never appear inside private or group conversations, during calls, or on login/registration screens, and there are no splash, return, or full-screen interstitial ads.
- Data shared with Start.io is limited to what the advertising SDK needs to serve an ad: device and app information, the Android advertising ID, and ad interaction data (such as impressions and clicks).
- Message content, your contacts, encryption keys, username, phone number, age, and gender are never sent to the advertising SDK and are never used for advertising.
- Ads are off by default and are controlled remotely by JDLX; they can be disabled at any time. You can also limit ad personalization in Android Settings > Privacy > Ads, and Start.io provides its own privacy disclosure in the app where the law requires it.
- The web/PWA version of JDLX Chat does not load the Start.io SDK and shows no Start.io ads.

## 11B. Sponsored links on the website
JDLX Chat may show a sponsored Monetag link on the mobile chat list and the About page. The link opens an external offer in a new tab when you select it. We do not include messages, contacts, account identifiers or the page address in the link. The external site receives standard connection information such as your IP address and browser details when you visit it.

## 11C. Sponsored page with Monetag In-Page Push (website)
JDLX Chat may show Monetag In-Page Push ads on a separate public page (/sponsored.html), and on the website that page may also appear inside the sponsored slot at the bottom of the chat list and the About page. In both cases the ads load in a frame separate from your chats. This sponsorship is off by default and is enabled only when JDLX turns it on. The page loads no chat features and JDLX sends Monetag no messages, contacts, encryption keys, account identifiers or session information. When sponsorship is enabled, Monetag's script may collect standard advertising data such as your IP address, browser and device details, and ad impressions and interactions, as described in Monetag's own privacy policy. Ads never appear inside private or group conversations, during calls, or on login and registration screens, and the Android app does not load this website sponsorship.

## 12. Account & Data Deletion
You can permanently delete your account and personal data at any time:
- In the App: Profile → Delete Account.
- On the website: open the Delete Account page and confirm with your username/email/mobile number and password.
Deletion removes your profile, credentials, contacts, blocks, reports you filed, statuses, memories, settings, push tokens, and your messages in direct chats. See the Account & Data Deletion Policy for full details, including limited records that may be retained for legal and safety obligations.

## 13. Changes to This Policy
We may update this Privacy Policy from time to time. Continued use of the App after changes are posted constitutes acceptance of the revised policy.

## 14. Contact Us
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
