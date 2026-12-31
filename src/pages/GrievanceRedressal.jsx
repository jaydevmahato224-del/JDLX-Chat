import { Scale, LifeBuoy, ChevronRight } from 'lucide-react'
import { Link } from 'react-router-dom'
import LegalDocumentPage from '../components/LegalDocumentPage'
import { useChatStore } from '../store/useChatStore'
import { CHAT_WEBSITE, DEFAULT_SUPPORT_EMAIL } from '../utils/chatWebsite'

const DEFAULT_OFFICER = `Jaydev | Grievance Officer for JDLX Chat | ${DEFAULT_SUPPORT_EMAIL} | ${CHAT_WEBSITE}`
const GRIEVANCE_EXTRA_KEYS = ['official_chat_grievance_officer']

const DEFAULT_GRIEVANCE = `# Grievance Redressal Policy

## 1. Purpose
JDLX Chat is committed to addressing user complaints and grievances promptly, fairly, and transparently. This policy explains how to raise a complaint and the timelines that apply.

## 2. How to File a Grievance
- In the app: use Report Contact in a direct chat or Report message on a received message. Blocking a contact does not file a report.
- By email: write to ${DEFAULT_SUPPORT_EMAIL} with your username, a description of the issue, and any relevant message references. Never attach child abuse material or share passwords or sign-in codes.
- Through the website: visit the Help & Support page (/support) to submit and track a complaint, or the Delete Account page for account and data requests.
Please include enough detail for us to identify the issue (your username, the other user's username if relevant, and the date/time).

## 3. Grievance Officer
Use the grievance contact below for complaints about JDLX Chat. You may contact the Grievance Officer directly for complaints that are not resolved through normal support.

## 4. Acknowledgement and Resolution Timelines
Under India’s IT Rules, 2021, as amended, the following deadlines apply where the relevant rule covers a complaint.
- Acknowledge complaints within 24 hours and resolve general grievances within 7 days of receipt.
- Resolve qualifying removal requests under Rule 3(2)(a)(i) within 36 hours.
- For complaints from affected people or their representatives involving intimate images or impersonation covered by Rule 3(2)(b), take reasonable and practicable steps to remove or disable access within 2 hours.

## 5. Escalation
If you are not satisfied with the resolution, reply to the resolution email with "ESCALATION" in the subject. Where applicable, you can also appeal to a Grievance Appellate Committee under Rule 3A.

## 6. Information Technology Rules Compliance
Applicable intermediary duties under India’s IT Rules include the following.
- Publishing the name and contact details of the Grievance Officer.
- Following the complaint deadlines in section 4.
- Removing or disabling access to unlawful content upon receiving a court order or a direction from a competent government authority.
- Prohibiting content that is unlawful, harmful, or prohibited under the rules, including child sexual abuse material and content that threatens the sovereignty, integrity, or security of India.
- Cooperating with law enforcement agencies and maintaining records as required by applicable law.
- Publishing periodic compliance reports as required.

## 7. Contact
For any questions about this policy or a pending complaint, contact ${DEFAULT_SUPPORT_EMAIL}.
`

function OfficerCard({ officer, isLight }) {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const lines = String(officer || DEFAULT_OFFICER)
    .replaceAll('support@jdlxmobile.in', supportEmail)
    .replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
    .split(/\||\n/)
    .map((part) => part.trim())
    .filter(Boolean)

  return (
    <div className={`mt-5 rounded-2xl border p-4 sm:p-5 ${
      isLight ? 'border-amber-200 bg-amber-50/70' : 'border-amber-500/20 bg-amber-500/[0.06]'
    }`}>
      <p className={`flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.14em] ${
        isLight ? 'text-amber-700' : 'text-amber-400'
      }`}>
        <Scale className="h-3.5 w-3.5 shrink-0" />
        <span>Grievance Officer</span>
      </p>
      <div className={`mt-2 space-y-1 text-[12.5px] leading-relaxed ${isLight ? 'text-slate-700' : 'text-zinc-300'}`}>
        {lines.map((line, index) => (
          <p key={index} className={index === 0 ? 'font-semibold' : ''}>{line}</p>
        ))}
      </div>
      <p className={`mt-2 text-[10.5px] ${isLight ? 'text-slate-500' : 'text-zinc-500'}`}>
        General grievance deadlines are 24 hours for acknowledgment and 7 days for resolution. See section 4 for urgent cases.
      </p>
    </div>
  )
}

export default function GrievanceRedressal() {
  const supportEmail = useChatStore((s) => s.supportEmail) || DEFAULT_SUPPORT_EMAIL
  const defaultContentWithEmail = DEFAULT_GRIEVANCE.replaceAll(DEFAULT_SUPPORT_EMAIL, supportEmail)
  return (
    <LegalDocumentPage
      title="Grievance Redressal"
      subtitle="Complaints & IT Rules compliance"
      icon={Scale}
      brandingField="official_chat_grievance_text"
      defaultContent={defaultContentWithEmail}
      contentId="grievance-content"
      brandingExtraKeys={GRIEVANCE_EXTRA_KEYS}
      renderExtra={(branding, { isLight }) => (
        <>
          <OfficerCard
            officer={branding.official_chat_grievance_officer}
            isLight={isLight}
          />
          <Link
            to="/support"
            className={`mt-3 flex items-center justify-between gap-3 rounded-2xl border px-4 py-3 transition-colors ${
              isLight
                ? 'border-slate-200 bg-white/80 text-slate-700 hover:bg-white'
                : 'border-white/10 bg-[#14171b] text-zinc-200 hover:bg-[#181b20]'
            }`}
          >
            <span className="flex items-center gap-2 text-[12px] font-semibold">
              <LifeBuoy className="h-4 w-4 text-amber-500" />
              Submit a grievance or track an existing complaint
            </span>
            <ChevronRight className="h-4 w-4 shrink-0 opacity-60" />
          </Link>
        </>
      )}
    />
  )
}
