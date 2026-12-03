import { Lock } from 'lucide-react'
import LegalPolicyPage from '../components/LegalPolicyPage'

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
You may: access and update your profile information; request a copy of your data; request deletion of your account and associated data; or withdraw consent by contacting support at support@jdlxmobile.in.

## 8. Security
We use industry-standard encryption and security measures to protect your data. However, no method of transmission over the internet is 100% secure. You are responsible for keeping your password and recovery PIN confidential.

## 9. Children's Privacy
The App is not intended for children under 13. We do not knowingly collect personal information from children under 13. If you believe a child has provided us with personal information, please contact us.

## 10. Changes to This Policy
We may update this Privacy Policy from time to time. Continued use of the App after changes are posted constitutes acceptance of the revised policy.

## 11. Contact Us
If you have questions about this Privacy Policy or your data, contact us at support@jdlxmobile.in.
`

export default function PrivacyPolicy() {
  return (
    <LegalPolicyPage
      title="Privacy Policy"
      subtitle="Your data, your control"
      icon={Lock}
      brandingField="official_chat_privacy_text"
      defaultContent={DEFAULT_PRIVACY}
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
