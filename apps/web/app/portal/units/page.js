import UnitsAdmin from '../../../components/UnitsAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Units | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function UnitsPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <UnitsAdmin lang={lang} canWrite={canOpen(access, 'catalogue', ['write'])} />
    </div>
  );
}
