import PriceRulesAdmin from '../../../components/PriceRulesAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Price rules | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PricesPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <PriceRulesAdmin
        lang={lang}
        canCreate={canOpen(role, 'basePrice', ['create'])}
        canWrite={canOpen(role, 'basePrice', ['write'])}
        canDecide={canOpen(role, 'basePrice', ['decide'])}
      />
    </div>
  );
}
