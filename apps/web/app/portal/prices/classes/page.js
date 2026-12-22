import PricingClassesAdmin from '../../../../components/PricingClassesAdmin.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Pricing classes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PricingClassesPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <PricingClassesAdmin
        lang={lang}
        canCreate={canOpen(access, 'basePrice', ['create'])}
        canWrite={canOpen(access, 'basePrice', ['write'])}
      />
    </div>
  );
}
