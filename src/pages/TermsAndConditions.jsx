import { ShieldCheck } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_TERMS = `# Terms & Conditions

## 1. Acceptance of Terms
By accessing or using JDLX Chat (the "App"), you agree to be bound by these Terms and Conditions. If you do not agree, you may not use the App.

## 2. Account & Registration
You must provide accurate information during registration. You are responsible for maintaining the confidentiality of your account credentials and for all activities under your account.

## 3. Privacy
Your privacy matters. Please read our Privacy Policy to understand how we collect, use, and protect your data. Messages are end-to-end encrypted; we cannot read your private conversations.

## 4. Acceptable Use
You agree not to use the App to: send spam or illegal content; harass, threaten, or impersonate others; share content you do not own rights to; or reverse-engineer the App. Violations may result in account suspension or termination.

## 5. End-to-End Encryption
Messages are encrypted on your device and decrypted only on the recipient's device. We do not hold the keys to read your messages. You are solely responsible for your recovery PIN and identity keys.

## 6. Termination
We may suspend or terminate your account at any time, with or without notice, for violation of these Terms. Upon termination, your right to use the App ends immediately.

## 7. Disclaimer of Warranties
The App is provided "as is" without warranties of any kind. We do not guarantee uninterrupted or error-free service. Use is at your own risk.

## 8. Limitation of Liability
To the fullest extent permitted by law, we are not liable for any indirect, incidental, or consequential damages arising out of your use of the App.

## 9. Account Deletion
You may permanently delete your account and personal data at any time from the App (Profile → Delete Account) or from the website Delete Account page. Deletion is immediate on our active systems and covers the data described in our Account & Data Deletion Policy. Some records may be retained where required by law or for safety and moderation purposes.

## 10. Grievance Redressal & IT Rules Compliance
We comply with the Information Technology Act, 2000 and the Information Technology (Intermediary Guidelines and Digital Media Ethics Code) Rules, 2021. A Grievance Officer is appointed and their contact details are published in our Grievance Redressal Policy. Complaints are acknowledged within 24 hours and resolved within 15 days. We remove or disable access to unlawful content upon a court order or a direction from a competent government authority, prohibit unlawful and harmful content (including child sexual abuse material), and cooperate with law enforcement agencies. You can report users or content in the App or email ${DEFAULT_SUPPORT_EMAIL}.

## 11. Governing Law
These Terms are governed by the laws of India. Any disputes will be subject to the jurisdiction of the appropriate courts in India.

## 12. Changes to Terms
We may update these Terms from time to time. Continued use of the App after changes are posted constitutes acceptance of the revised Terms.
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
