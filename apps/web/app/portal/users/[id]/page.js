import UserDetail from '../../../../components/UserDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Staff account | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UserPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <UserDetail
        lang={lang}
        id={id}
        actorRole={role}
        canWrite={canOpen(role, 'managementAccounts', ['write'])}
        canResetMfa={canOpen(role, 'managementMfaReset', ['write'])}
        canSwitchMfa={canOpen(role, 'managementMfaRequirement', ['write'])}
        canDelete={canOpen(role, 'managementAccounts', ['delete'])}
      />
    </div>
  );
}
