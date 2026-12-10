import UsersList from '../../../components/UsersList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Staff users | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UsersPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <UsersList lang={lang} />
    </div>
  );
}
