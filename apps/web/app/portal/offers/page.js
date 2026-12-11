import OffersAdmin from '../../../components/OffersAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Offers and coupons | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OffersPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <OffersAdmin
        lang={lang}
        canCreate={canOpen(role, 'coupons', ['create'])}
        canWrite={canOpen(role, 'coupons', ['write'])}
        canAssign={canOpen(role, 'couponAssignments', ['create'])}
        canRevoke={canOpen(role, 'couponAssignments', ['decide'])}
        oneAtATime={role === 'MARKETING'}
      />
    </div>
  );
}
