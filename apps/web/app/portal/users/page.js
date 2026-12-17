import UsersList from '../../../components/UsersList.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Staff users | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <UsersList lang={lang} canInvite={canOpen(role, 'managementAccounts', ['create'])} />
    </div>
  );
}
