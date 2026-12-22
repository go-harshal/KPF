import UsersList from '../../../components/UsersList.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Staff users | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <UsersList lang={lang} canInvite={canOpen(access, 'managementAccounts', ['create'])} />
    </div>
  );
}
