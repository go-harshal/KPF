import PricingClassesAdmin from '../../../../components/PricingClassesAdmin.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Pricing classes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PricingClassesPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <PricingClassesAdmin
        lang={lang}
        canCreate={canOpen(role, 'basePrice', ['create'])}
        canWrite={canOpen(role, 'basePrice', ['write'])}
      />
    </div>
  );
}
