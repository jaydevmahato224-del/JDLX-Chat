import { Baby } from 'lucide-react'
import LegalDocumentPage from '../components/LegalDocumentPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_CHILD_SAFETY = `# Child Safety Policy

## 1. Zero Tolerance for Child Abuse
JDLX Chat has zero tolerance for child sexual abuse and exploitation (CSAE). Any account that shares, requests, or promotes child sexual abuse material (CSAM) is permanently removed, and the content is reported to the appropriate authorities.

## 2. Age Requirement
JDLX Chat is intended for users aged 13 and above. We do not knowingly allow children under 13 to create accounts. If we learn that a user is under 13, the account is disabled and the associated personal data is deleted.

## 3. Prohibited Content and Behaviour
The following is strictly prohibited on JDLX Chat:
- Child sexual abuse material (CSAM) in any form, including photos, videos, links, or encrypted attachments.
- Grooming, sexual solicitation, or exploitation of minors.
- Sextortion, blackmail, or coercion involving a minor.
- Any content that sexualizes or endangers children.

## 4. Reporting and Removal
- Every user can report a profile, message, or group instantly from the in-app Report option.
- Every user can block another user at any time; blocks stop all messages and calls in both directions.
- Reports involving children are treated as highest priority and reviewed as quickly as possible.
- Confirmed CSAM is removed immediately, the offending account is permanently banned, and the material is reported to law enforcement and relevant child safety organisations.

## 5. Cooperation with Authorities
We cooperate fully with law enforcement and child protection authorities, including the National Center for Missing & Exploited Children (NCMEC) and Indian authorities. We preserve and disclose relevant account and safety records when required by law or when necessary to protect a child.

## 6. Prevention and Awareness
We provide in-app reporting and blocking tools, limit contact requests, and review abuse patterns to keep the platform safe for younger users. Parents and guardians are encouraged to monitor device usage and report concerns.

## 7. Contact
To report a child safety concern, use the in-app Report option and email ${DEFAULT_SUPPORT_EMAIL} with the subject "CHILD SAFETY". You can also contact the Grievance Officer listed in our Grievance Redressal Policy. In an emergency, contact local emergency services or Childline India at 1098.
`

export default function ChildSafety() {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_CHILD_SAFETY.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalDocumentPage
      title="Child Safety Policy"
      subtitle="Protecting minors on JDLX Chat"
      icon={Baby}
      brandingField="official_chat_child_safety_text"
      defaultContent={defaultContentWithEmail}
      contentId="child-safety-content"
    />
  )
}
