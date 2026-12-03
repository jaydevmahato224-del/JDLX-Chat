import { ShieldCheck } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'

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

## 9. Governing Law
These Terms are governed by the laws of India. Any disputes will be subject to the jurisdiction of the appropriate courts in India.

## 10. Changes to Terms
We may update these Terms from time to time. Continued use of the App after changes are posted constitutes acceptance of the revised Terms.
`

export default function TermsAndConditions() {
  return (
    <LegalPolicyPage
      title="Terms & Conditions"
      subtitle={(brand) => `By using ${brand}`}
      icon={ShieldCheck}
      brandingField="official_chat_terms_text"
      defaultContent={DEFAULT_TERMS}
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
