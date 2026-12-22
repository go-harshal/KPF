import UserDetail from '../../../../components/UserDetail.js';
import UserRestrictions from '../../../../components/UserRestrictions.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess, currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Staff account | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UserPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <UserDetail
        lang={lang}
        id={id}
        actorRole={role}
        canWrite={canOpen(access, 'managementAccounts', ['write'])}
        canResetMfa={canOpen(access, 'managementMfaReset', ['write'])}
        canSwitchMfa={canOpen(access, 'managementMfaRequirement', ['write'])}
        canDelete={canOpen(access, 'managementAccounts', ['delete'])}
      />
      {canOpen(access, 'managementAccounts', ['write']) && <UserRestrictions lang={lang} id={id} />}
    </div>
  );
}
