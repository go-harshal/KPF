import UnitsAdmin from '../../../components/UnitsAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Units | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UnitsPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <UnitsAdmin lang={lang} canWrite={canOpen(role, 'catalogue', ['write'])} />
    </div>
  );
}
