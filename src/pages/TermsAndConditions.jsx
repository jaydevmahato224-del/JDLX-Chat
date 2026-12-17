import { ShieldCheck } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_TERMS = `# Terms & Conditions

## 1. Acceptance of Terms
By creating an account, accessing or using JDLX Chat (the "App"), you agree to these Terms and Conditions, our Privacy Policy and our other policies published in the App. If you do not agree, do not use the App. If you use the App on behalf of another person, you confirm that you are allowed to accept these Terms for them.

## 2. Who Can Use the App
You must be at least 13 years old to use JDLX Chat. If you are under 18, use the App only with the permission and supervision of a parent or guardian. By using the App, you confirm that you are not barred from using it under any applicable law.

## 3. Your Account
- Provide accurate information during registration and keep it current.
- Keep your password, recovery PIN, device and one-time codes confidential. You are responsible for all activity under your account.
- You may not create an account for someone else, impersonate any person, or use another person's account without permission.
- We may suspend, disable or permanently terminate any account that violates these Terms, our policies or the law, or that creates risk to other users, with or without notice. Where we provide an appeal option in our support channel, you may contact us at ${DEFAULT_SUPPORT_EMAIL}.
- You can delete your account at any time from Profile, then Delete Account, or from the website Delete Account page. Deletion is handled as described in our Account & Data Deletion Policy.

## 4. Privacy and Data
Our Privacy Policy explains what data we collect, how we use and share it, how long we keep it, and your rights. Use of the App is also subject to that policy. Do not share passwords, recovery PINs, one-time codes or private keys with anyone, including people who claim to be from JDLX Chat.

## 5. Messages, Media and Encryption
- Current versions encrypt direct and group message text on your device. We cannot read encrypted message text. We can see message metadata, such as sender, recipient, room, time and delivery and read state, as needed to deliver messages.
- Not everything is end-to-end encrypted. Photos, videos, voice notes, files, avatars, status updates and support attachments are stored on our servers as sent. Older chats or messages from older app versions may not be encrypted and are marked as "Not E2EE".
- We do not hold your private key or recovery PIN. If you lose your device, forget your PIN and have no encrypted backup, encrypted chats may be permanently unreadable. Keep your own backup.
- You are responsible for the content you send, upload, share or store in the App. Only send content you have the right to send. You grant us a limited licence to host, store, transmit and display that content only as needed to operate the App, enforce these Terms and comply with law.

## 6. Calls, Groups and Other Features
- Voice and video calls use the internet and depend on your device, network and connection servers. Call quality is not guaranteed. Calls are not a replacement for emergency services. Do not rely on JDLX Chat for urgent or emergency communication.
- Groups, statuses, moods, polls, message capsules, personal memories, reconnect reminders, ghost mode, app lock and screenshot protection are provided as convenience features. Encryption and protection features depend on your device and app version.
- If you are a group admin, you are responsible for managing your group and for the content shared in it. Admin rights may pass to another member if you leave or your account is deleted.
- We may add, change, limit or remove features at any time.

## 7. Acceptable Use
You agree not to use the App to:
- Send spam, bulk messages, chain messages, or automation, or to scrape or harvest data from the App.
- Harass, threaten, bully, stalk, blackmail, defame or intimidate anyone, or promote violence or self-harm.
- Share, request or promote child sexual abuse material or any sexual exploitation of minors.
- Post or share content that is unlawful, obscene, pornographic where prohibited, hateful, terror-related or that threatens the unity, integrity, defence, security or sovereignty of India, or encourages illegal acts.
- Share non-consensual intimate images or another person's private information without permission.
- Impersonate a person or claim to represent JDLX Chat when you do not.
- Send viruses, malware, phishing links, or attempt to hack, probe, overload, bypass security or reverse-engineer the App, except as allowed by applicable law.
- Use the App for free bulk file storage, or abuse uploads, calls, reports or notifications.
- Violate any applicable law.

## 8. Reports, Blocks and Moderation
- You can report a profile, message or group, and block any user from the App. Reports are sent to our moderation team.
- Do not make false or malicious reports.
- We may review reported content and accounts, remove or restrict content, disable accounts and keep records of such actions as needed to protect our users and to comply with the law. We may report unlawful content and related account data to law enforcement, including child protection authorities, when required or permitted by law.
- Because encrypted messages cannot be read by us, we generally rely on user reports, metadata and moderation information visible to us to act on abuse.

## 9. Advertising and Third-Party Services
- The Android app may show ads from Start.io on the chat list screen and the About page only, when enabled. The website may show a sponsored Monetag link and a separate isolated sponsored page when enabled. Ads never appear inside conversations, calls, login or legal pages.
- Sponsored links and ads from third parties are not endorsements by JDLX Chat. Your dealings with advertisers are solely between you and the advertiser. Data shared with advertising providers is described in our Privacy Policy.
- The App also relies on third-party providers such as cloud hosting, Google sign-in, push notification, crash reporting and connection services. Their own terms may apply.
- The App is distributed through the website and may be distributed through app stores such as Google Play. Store terms also apply to your use of the downloaded app.

## 10. Intellectual Property
The App, its design, logo, software and content provided by us are owned by or licensed to JDLX Chat and are protected by applicable law. We grant you a personal, limited, non-exclusive, non-transferable and revocable licence to use the App for lawful purposes under these Terms. You may not copy, modify, distribute, sell, sublicense or reverse-engineer the App, except as allowed by law.

## 11. Suspension and Termination
We may suspend or terminate your access immediately, with or without notice, if you violate these Terms, our policies or the law, or to protect the App, our users or the public. Upon termination, your right to use the App ends immediately. We may preserve and disclose records as required or permitted by law. Sections on acceptable use, content responsibility, disclaimers, liability and governing law survive termination.

## 12. Disclaimer of Warranties
The App is provided on an "as is" and "as available" basis. To the fullest extent permitted by law, we do not make any express or implied warranties, including merchantability, fitness for a particular purpose, accuracy, uninterrupted availability, or that messages will always be delivered on time or that content cannot be lost. Use of the App is at your own risk.

## 13. Limitation of Liability
To the fullest extent permitted by law, JDLX Chat and its team are not liable for any indirect, incidental, special, consequential or punitive damages, or for any loss of data, messages, media, encryption keys, profits, reputation or goodwill, arising out of your use of or inability to use the App. Nothing in these Terms limits liability that cannot be limited under applicable law.

## 14. Indemnity
You agree to indemnify and hold harmless JDLX Chat and its team from any claims, losses, liabilities and expenses, including legal fees, arising from your use of the App, your content, or your violation of these Terms, applicable law or the rights of others.

## 15. Grievance Redressal & IT Rules Compliance
We comply with the Information Technology Act, 2000 and the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021. A Grievance Officer is appointed and their contact details are published in our Grievance Redressal Policy. Complaints are acknowledged within 24 hours and resolved within 15 days. We remove or disable access to unlawful content upon a court order or a direction from a competent government authority, prohibit unlawful and harmful content, and cooperate with law enforcement agencies. You can report users or content in the App or email ${DEFAULT_SUPPORT_EMAIL}. Child safety concerns can be reported through our Child Safety Policy.

## 16. Governing Law and Disputes
These Terms are governed by the laws of India. Any disputes will be subject to the jurisdiction of the appropriate courts in India. If any provision of these Terms is found unenforceable, the remaining provisions stay in effect.

## 17. Changes to Terms
We may update these Terms from time to time. We will post the revised Terms here and update the effective date. Continued use of the App after changes are posted constitutes acceptance of the revised Terms. If you do not agree, stop using the App and you may delete your account.

## 18. Contact Us
For questions about these Terms, contact us at ${DEFAULT_SUPPORT_EMAIL}. Grievance Officer details are published in our Grievance Redressal Policy.
`

export default function TermsAndConditions() {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_TERMS.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalPolicyPage
      title="Terms & Conditions"
      subtitle={(brand) => `By using ${brand}`}
      icon={ShieldCheck}
      brandingField="official_chat_terms_text"
      defaultContent={defaultContentWithEmail}
      contentId="terms-content"
      checkboxId="terms-checkbox"
      primaryLabel="Terms & Conditions"
      companionLabel="Privacy Policy"
      companionTo="/privacy"
      readErrorMessage="Please read the full terms before accepting."
      acceptToastMessage={(brand) => `Terms accepted. Welcome to ${brand}!`}
      idleButtonLabel="Read & Accept Terms"
      scrollHint="Please scroll to the bottom of the terms before accepting."
    />
  )
}
