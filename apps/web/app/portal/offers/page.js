import OffersAdmin from '../../../components/OffersAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess, currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Offers and coupons | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OffersPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <OffersAdmin
        lang={lang}
        canCreate={canOpen(access, 'coupons', ['create'])}
        canWrite={canOpen(access, 'coupons', ['write'])}
        canAssign={canOpen(access, 'couponAssignments', ['create'])}
        canRevoke={canOpen(access, 'couponAssignments', ['decide'])}
        oneAtATime={role === 'MARKETING'}
      />
    </div>
  );
}
