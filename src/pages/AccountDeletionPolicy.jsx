import { Link } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import LegalDocumentPage from '../components/LegalDocumentPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_DELETION_POLICY = `# Account & Data Deletion Policy

## 1. Your Right to Delete
You can permanently delete your JDLX Chat account and the personal data associated with it at any time. Deletion is free and does not require contacting support.

## 2. Delete Your Account in the App
Open the app, tap your profile picture, and choose Delete Account (available on the profile and security tabs, and on the About screen). Confirm with your password and type DELETE to finish. Your account is removed immediately.

## 3. Delete Your Account on the Website
Visit the Delete Account page on this website. Enter your username, email address, or mobile number and your password, then type DELETE to confirm. The same permanent deletion runs on our servers.

## 4. What Is Deleted
When your account is deleted, we remove:
- Your profile details (name, username, email, phone number, bio, avatar, gender).
- Your login credentials, recovery PIN data, and identity key backups.
- Your contacts, friend requests, blocks, and reports you filed.
- Your statuses, moods, memories, ghost-mode settings, reconnect settings, and message capsules.
- Your push notification subscriptions and device tokens.
- Your messages in direct chats, together with the direct conversations themselves.
- Your group memberships. If you were a group admin, admin rights pass to the earliest remaining member; a group with no members left is deleted with its content.

## 5. What May Be Retained
- Safety and moderation records required to protect other users (for example, reports filed against an account) may be retained for a limited period as required by law and our safety obligations.
- Records we must keep to comply with legal obligations, resolve disputes, or enforce agreements.
- Aggregate, non-identifying analytics counters that cannot be linked back to you.
Retained records are deleted when the applicable retention period ends.

## 6. Processing Time
In-app and website deletion takes effect immediately on our active systems. Backup copies, if any, are purged within 30 days. Some data may be retained longer only where the law requires it.

## 7. Contact
If you cannot access your account or have questions about deletion, email ${DEFAULT_SUPPORT_EMAIL}. You can also contact the Grievance Officer listed in our Grievance Redressal Policy.
`

export default function AccountDeletionPolicy() {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_DELETION_POLICY.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalDocumentPage
      title="Account & Data Deletion"
      subtitle="How to delete your account and data"
      icon={Trash2}
      brandingField="official_chat_account_deletion_text"
      defaultContent={defaultContentWithEmail}
      contentId="account-deletion-content"
      renderExtra={(_, { isLight }) => (
        <Link
          to="/delete-account"
          className={`mt-5 w-full touch-manipulation ui-btn ui-btn-primary ${isLight ? '' : ''}`}
        >
          Delete My Account Now
        </Link>
      )}
    />
  )
}
