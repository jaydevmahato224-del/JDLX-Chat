import { ShieldCheck } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_TERMS = `# Terms & Conditions

Last updated: 1 January 2027
Effective date: 1 January 2027

## 1. Acceptance of Terms
By creating an account, accessing or using JDLX Chat (the "App"), you agree to these Terms and Conditions, our Privacy Policy and our other policies published in the App. If you do not agree, do not use the App. If you use the App on behalf of another person, you confirm that you are allowed to accept these Terms for them.

## 2. Who Can Use the App
You must be at least 13 years old to use JDLX Chat. A parent or guardian cannot give permission for a child under 13 to join. Users aged 13–17 need permission and supervision from a parent or guardian. A higher local minimum age still applies. Parents and guardians can report an underage account, withdraw permission or request data review or deletion through Child Safety → Parent or guardian request without signing in.

## 3. Your Account
- Provide accurate information during registration and keep it current.
- Keep your password, recovery PIN, device and one-time codes confidential. You are responsible for all activity under your account.
- You may not create an account for someone else, impersonate any person, or use another person's account without permission.
- We may suspend, disable or permanently terminate any account that violates these Terms, our policies or the law, or that creates risk to other users, with or without notice. Where we provide an appeal option in our support channel, you may contact us at ${DEFAULT_SUPPORT_EMAIL}.
- You can delete your account at any time from Profile, then Delete Account, or from the website Delete Account page. Deletion is handled as described in our Account & Data Deletion Policy.

## 4. Privacy and Data
Our Privacy Policy explains what data we collect, how we use and share it, how long we keep it, and your rights. Use of the App is also subject to that policy. Do not share passwords, recovery PINs, one-time codes or private keys with anyone, including people who claim to be from JDLX Chat.

## 5. Messages, Media and Encryption
- Current versions encrypt direct and group message text on your device. Direct chats using device keys provide end-to-end encryption. Group and legacy chats may use a room secret available to the server. We can see message metadata, such as sender, recipient, room, time and delivery and read state, as needed to deliver messages.
- Supported direct chats also encrypt photos and videos. Voice notes, documents, group media, avatars, statuses, support attachments and older messages may be readable on our servers.
- Location pins and live-location share cards are sent as messages in the chat. During live location sharing, your device sends updated coordinates and accuracy to our servers so participants can receive them. Live-location updates are stored on our servers in readable form, are not end-to-end encrypted, and stop updating when you stop sharing or the selected time ends.
- We do not hold your private key or recovery PIN. If you lose your device, forget your PIN and have no encrypted backup, encrypted chats may be permanently unreadable. Keep your own backup.
- You are responsible for the content you send, upload, share or store in the App. Only send content you have the right to send. You grant us a limited licence to host, store, transmit and display that content only as needed to operate the App, enforce these Terms and comply with law.

## 6. Calls, Location, Vibe and Other Features
- Voice and video calls use the internet and depend on your device, network and connection servers. Call quality is not guaranteed. Calls are not a replacement for emergency services. Do not rely on JDLX Chat for urgent or emergency communication.
- Location sharing and live location: one-time location pins and live location (15 minutes, 1 hour or 8 hours) may be available in chats when enabled. Location data comes from your device, may be inaccurate, and depends on device permissions, network coverage and map services. Only share location when you have the right and consent to do so. Never rely on JDLX Chat for emergency services or emergency location.
- Vibe music and YouTube: JDLX Vibe may let you browse and play licensed tracks, save favourites on your device, share music in chats, add songs to profiles, moods or stories, and listen together in rooms when those features are enabled. Availability depends on licences, location, feature settings and third-party services. YouTube tracks play through YouTube's embedded player under YouTube's and Google's terms. Do not download, capture, re-upload or redistribute third-party music or video unless allowed by law or the rights holder.
- JDLX Buddy (optional animated companion): JDLX Buddy is a local, rule-based 2.5D animated companion (Buffy) that provides playful reactions, contextual app tips, interactive physics, Vibe playback animations and optional on-device phrase reactions (for example, brief reactions to selected phrases or message length). JDLX Buddy does not use artificial intelligence models, external services or extra backend processing. Its preferences are stored locally on your device, and you can disable Buddy, contextual tips, roaming, Vibe reactions or animation intensity at any time in Profile → Settings → JDLX Buddy.
- In-chat casual games (such as Ludo): when enabled, chat rooms may offer free social games (1 vs 1 in direct chats and up to 6 players in group chats, including optional practice bots). Games are strictly for casual entertainment with no money, entry fees, prizes, wagers or cash value.
- Groups, statuses, moods, polls, message capsules, personal memories, reconnect reminders, ghost mode, app lock and screenshot protection are provided as convenience features. Encryption and protection features depend on your device and app version.
- If you are a group admin, you are responsible for managing your group and for the content shared in it. Admin rights may pass to another member if you leave or your account is deleted.
- We may add, change, limit or remove features at any time.

## 6A. In-Chat Games — Strictly No Gambling, Betting or Paid Tournaments
- Entertainment only (no real-money gaming): Ludo and any other games offered in JDLX Chat are free, casual social games provided solely for fun and friendly interaction. They have no monetary value, no paid entry fees, no wallets, no deposits, no withdrawals, no redeemable coins or points, and no cash or non-cash prizes offered or administered by JDLX Chat.
- Strict prohibition on gambling ("satta"), betting and unauthorised tournaments: you must NOT use any game, chat room, group, direct message, call, status or other App feature — alone or together with external payment apps, UPI, bank transfers, wallets, cryptocurrency or cash — to organise, host, promote, advertise, broker, participate in, record, or settle any gambling, betting, "satta", wagering, lotteries, betting pools, match-fixing, or unauthorised paid tournaments, contests or prize leagues.
- No solicitation of money linked to game outcomes: you must not ask for, offer, promise, collect or pay money, gifts or anything of monetary value based on the outcome of any in-chat game, dice roll, score or match.
- Off-platform arrangements are entirely unauthorised and at your own risk: JDLX Chat does not authorise, supervise, verify, sponsor, endorse, hold escrow for, resolve disputes over, or bear any responsibility or liability for any side bet, wager, pool, tournament fee, payout, promise or financial loss between users, whether arranged inside or outside the App.
- Fair play and no manipulation: you must not cheat, exploit bugs, automate rolls or moves, intercept traffic, run bots outside the built-in practice bots, or use multiple accounts to manipulate any game result.
- Server-operated casual gameplay: game state and dice rolls are processed on our servers solely to operate friendly gameplay. Matches may be paused, interrupted, reset, expired or closed by the host or by an administrator at any time without notice, liability or compensation.
- Strict enforcement and legal cooperation: if we reasonably suspect that an account, room or group is using games or chats for gambling, "satta", betting, unauthorised paid tournaments, fraud or cheating, we may immediately close active matches, disable game access, restrict group features, and suspend or permanently terminate the involved accounts without notice. Where required or permitted by law (including applicable Indian anti-gambling, online gaming and information technology laws), we may preserve relevant records and cooperate with law enforcement or competent authorities.
- You are solely responsible for ensuring that your use of the App and participation in any game complies with all laws applicable in your state, country or jurisdiction.

## 7. Acceptable Use
You agree not to use the App to:
- Send spam, bulk messages, chain messages, or automation, or to scrape or harvest data from the App.
- Harass, threaten, bully, stalk, blackmail, defame or intimidate anyone, or promote violence or self-harm.
- Share, request or promote child sexual abuse material or any sexual exploitation of minors.
- Post or share content that is unlawful, obscene, pornographic where prohibited, hateful, terror-related or that threatens the unity, integrity, defence, security or sovereignty of India, or encourages illegal acts.
- Share non-consensual intimate images or another person's private information without permission.
- Use location sharing, live location, music sharing or listening rooms to track, monitor, stalk or locate anyone without consent, or share another person's location without permission.
- Impersonate a person or claim to represent JDLX Chat when you do not.
- Infringe copyright or other rights in music, video, images or other content, or bypass licence, paywall or access restrictions.
- Send viruses, malware, phishing links, or attempt to hack, probe, overload, bypass security or reverse-engineer the App, except as allowed by applicable law.
- Use the App or its in-chat games to organise, promote, facilitate, participate in, or settle gambling, betting, "satta", wagering, lotteries, betting pools, match-fixing, or unauthorised paid tournaments or prize leagues (including via external payment apps, UPI, bank transfers, wallets or cash), or solicit money tied to any game outcome.
- Cheat, exploit bugs, automate gameplay, manipulate random dice outcomes, or use multiple accounts to interfere with fair play in in-chat games.
- Use the App for free bulk file storage, or abuse uploads, calls, reports, location sharing, music rooms, games or notifications.
- Violate any applicable law.

## 8. Reports, Blocks and Moderation
- Use Report Contact or Block Contact in a direct chat, or open the menu on a received message and choose Report message. For a group, game, status or other concern, open Help & Support and choose Harassment & Abuse.
- Do not make false or malicious reports.
- We may review reported content and accounts, remove or restrict content, stop a live-location, music or game session where needed, disable accounts and keep records of such actions as needed to protect our users and to comply with the law. We may report unlawful content and related account data to law enforcement, including child protection authorities, when required or permitted by law.
- Reports include the references and details you provide. The app does not automatically forward private message text or attachments to moderators.

## 9. Advertising and Third-Party Services
- The Android app may show ads from Start.io on the chat list screen and the About page only, when enabled. The website may show a sponsored Monetag link and a separate isolated sponsored page when enabled. Ads never appear inside conversations, calls, login or legal pages.
- Sponsored links and ads from third parties are not endorsements by JDLX Chat. Your dealings with advertisers are solely between you and the advertiser. Data shared with advertising providers is described in our Privacy Policy.
- The App also relies on third-party providers such as cloud hosting, database and storage providers (including Backblaze B2 for Vibe audio), Google sign-in, YouTube and Google for embedded YouTube playback, OpenStreetMap for map tiles and external map apps you choose, push notification, crash reporting and connection services. Their own terms and privacy policies may apply.
- The App is distributed through the website and may be distributed through app stores such as Google Play. Store terms also apply to your use of the downloaded app.

## 10. Intellectual Property
The App, its design, logo, software and content provided by us are owned by or licensed to JDLX Chat and are protected by applicable law. We grant you a personal, limited, non-exclusive, non-transferable and revocable licence to use the App for lawful purposes under these Terms. You may not copy, modify, distribute, sell, sublicense or reverse-engineer the App, except as allowed by law. Third-party music, videos, artwork, lyrics and other content made available through the App belong to their respective rights holders and are provided only for personal listening and viewing through the App, subject to their licences and third-party terms.

## 11. Suspension and Termination
We may suspend or terminate your access immediately, with or without notice, if you violate these Terms, our policies or the law, or to protect the App, our users or the public. Upon termination, your right to use the App ends immediately. We may preserve and disclose records as required or permitted by law. Sections on acceptable use, content responsibility, disclaimers, liability and governing law survive termination.

## 12. Disclaimer of Warranties
The App is provided on an "as is" and "as available" basis. To the fullest extent permitted by law, we do not make any express or implied warranties, including merchantability, fitness for a particular purpose, accuracy, uninterrupted availability, or that messages will always be delivered on time or that content cannot be lost. Location data and live location may be inaccurate or delayed, Vibe tracks or third-party playback may be unavailable, and in-chat games may be interrupted, reset or closed without compensation. Use of the App is at your own risk.

## 13. Limitation of Liability
To the fullest extent permitted by law, JDLX Chat and its team are not liable for any indirect, incidental, special, consequential or punitive damages, or for any loss of data, messages, media, encryption keys, profits, reputation or goodwill, or for any unauthorised side bets, wagers, gambling ("satta"), paid tournaments or off-platform financial arrangements between users, arising out of your use of or inability to use the App. Nothing in these Terms limits liability that cannot be limited under applicable law.

## 14. Indemnity
You agree to indemnify and hold harmless JDLX Chat and its team from any claims, losses, liabilities, penalties, fines and expenses, including legal fees, arising from your use of the App, your content, your violation of these Terms, applicable law or the rights of others, or any unauthorised gambling, betting, "satta", wagering or paid tournament organised, promoted or participated in by you through or alongside the App.

## 15. Grievance Redressal & IT Rules Compliance
See our Grievance Redressal Policy for contacts and complaint procedures. Where India’s IT Rules, 2021 apply, the acknowledgment deadline is 24 hours and the general resolution deadline is 7 days. Certain removal requests have shorter deadlines. We remove or disable access to unlawful content upon a court order or a direction from a competent government authority, prohibit unlawful and harmful content, and cooperate with law enforcement agencies. You can report users or content in the App or email ${DEFAULT_SUPPORT_EMAIL}. Child safety concerns can be reported through our Child Safety Policy.

## 16. Governing Law and Disputes
These Terms are governed by the laws of India. Any disputes will be subject to the jurisdiction of the appropriate courts in India. If any provision of these Terms is found unenforceable, the remaining provisions stay in effect.

## 17. Changes to Terms
We may update these Terms from time to time. We will post the revised Terms here and update the effective date. Continued use of the App after changes are posted constitutes acceptance of the revised Terms. If you do not agree, stop using the App and you may delete your account.

## 18. Contact Us
For questions about these Terms, contact us at ${DEFAULT_SUPPORT_EMAIL}. Grievance Officer details are published in our Grievance Redressal Policy.
`

export default function TermsAndConditions({ onReturnToSignup }) {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_TERMS.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalPolicyPage
      onReturnToSignup={onReturnToSignup}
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
