import PriceRulesAdmin from '../../../components/PriceRulesAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Price rules | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PricesPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <PriceRulesAdmin
        lang={lang}
        canCreate={canOpen(access, 'basePrice', ['create'])}
        canWrite={canOpen(access, 'basePrice', ['write'])}
        canDecide={canOpen(access, 'basePrice', ['decide'])}
      />
    </div>
  );
}
