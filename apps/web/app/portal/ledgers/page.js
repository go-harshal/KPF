import LedgersAdmin from '../../../components/LedgersAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Statements | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function LedgersPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <LedgersAdmin
        lang={lang}
        canConfigure={canOpen(access, 'ledgers', ['configure'])}
        canExport={canOpen(access, 'exports', ['create'])}
      />
    </div>
  );
}
