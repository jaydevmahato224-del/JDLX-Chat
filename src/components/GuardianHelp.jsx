import { Link } from 'react-router-dom'
import { DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

export default function GuardianHelp({ inSignup = false }) {
  return (
    <details className="mb-4 rounded-2xl border border-amber-500/40 p-3.5 text-left text-xs leading-relaxed select-text">
      <summary className="cursor-pointer font-semibold">Parent or guardian request</summary>
      <p className="mt-2">
        Children under 13 cannot use JDLX Chat, even with permission. Ages 13–17 need a parent’s
        or guardian’s permission and supervision.
      </p>
      <p className="mt-2">
        Report an underage account, withdraw permission or ask us to review or delete a child’s
        data. No login is needed. Use your own contact details and describe the request briefly.
        We may need to verify your relationship before acting.
      </p>
      <p className="mt-2">
        Do not send passwords, codes, identity documents, private chats or images of a child.
        Never download or forward abuse material.
      </p>
      {!inSignup && (
        <Link to="/support?request=guardian" className="mt-3 block font-semibold underline underline-offset-2">
          Open the parent request form
        </Link>
      )}
      <a
        href={`mailto:${DEFAULT_SUPPORT_EMAIL}?subject=Parent%20or%20guardian%20request`}
        className="mt-2 inline-block break-all font-semibold underline underline-offset-2"
      >
        {DEFAULT_SUPPORT_EMAIL}
      </a>
    </details>
  )
}
