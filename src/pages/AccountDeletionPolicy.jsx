import { Link } from 'react-router-dom'
import { Trash2 } from 'lucide-react'
import LegalDocumentPage from '../components/LegalDocumentPage'
import { useChatStore } from '../store/useChatStore'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_DELETION_POLICY = `# Account & Data Deletion Policy

## 1. Your Right to Delete
You can permanently delete your JDLX Chat account and the personal data associated with it at any time. Deletion is free. You can also request it by emailing ${DEFAULT_SUPPORT_EMAIL}. We may need to verify ownership. Never send a password, sign-in code or recovery PIN by email.

## 2. Delete Your Account in the App
Open the app, tap your profile picture, and choose Delete Account (available on the profile and security tabs, and on the About screen). Confirm with your password if you have one, then type DELETE. Google-only accounts can leave the password blank after signing in.

## 3. Delete Your Account on the Website
Open https://jdlx-chat.vercel.app/delete-account. If you use Google without a password, sign in first and choose About → Delete Account. For password accounts, you can also use the form while signed out. Enter your username, email address, or mobile number and your password, then type DELETE to confirm. The same permanent deletion runs on our servers.

## 4. What Is Deleted
When your account is deleted, we remove:
- Your profile details (name, username, email, phone number, bio, avatar, gender).
- Your login credentials, recovery PIN data, and identity key backups.
- Your contacts, friend requests, blocks, and reports you filed.
- Your statuses, moods, memories, ghost-mode settings, reconnect settings, and message capsules.
- Your push notification subscriptions and device tokens.
- Direct conversations and their messages, messages you authored in groups, call records, live locations, linked support tickets, Vibe profile songs, hosted listening sessions and memberships. Unused uploads linked to your account are removed.
- Your group memberships. If you were a group admin, another admin takes over or the earliest remaining member becomes admin, and a group with no members left is deleted with its content.

## 5. What May Be Retained
- Copies other users saved, exported or forwarded, files still used by other accounts, and information those users keep in their own address books. Deleting your account cannot erase copies on other devices.
- Limited records of the deletion and other safety records needed for legal or security obligations.
- Records we must keep to comply with legal obligations, resolve disputes, or enforce agreements.
- Aggregate, non-identifying analytics counters that cannot be linked back to you.
We remove retained safety records when the applicable retention period ends.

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
