import StaffInvite from '../../../../components/StaffInvite.js';
import { messages } from '../../../../lib/i18n.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess, currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Invite a staff member | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function InviteStaffPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  const access = await currentAccess();
  if (!canOpen(access, 'managementAccounts', ['create']))
    return (
      <div lang={lang}>
        <p role="alert" className="form-error">
          {messages[lang].users_denied}
        </p>
      </div>
    );
  return (
    <div lang={lang}>
      <StaffInvite lang={lang} actorRole={role} />
    </div>
  );
}
