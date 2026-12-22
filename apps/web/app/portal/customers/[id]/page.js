import CustomerDetail from '../../../../components/CustomerDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Customer | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CustomerPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const access = await currentAccess();
  const canWrite = canOpen(access, 'endUsers', ['write']);
  const canClassify = canOpen(access, 'customerClassification', ['write']);
  const canDelete = canOpen(access, 'endUsers', ['delete']);
  const canAssign = canOpen(access, 'couponAssignments', ['create']) && canOpen(access, 'coupons', ['read']);
  return (
    <div lang={lang}>
      <CustomerDetail
        lang={lang}
        id={id}
        canWrite={canWrite}
        canClassify={canClassify}
        canDelete={canDelete}
        canAssign={canAssign}
        isSuper={access.role === 'SUPER_ADMIN'}
      />
    </div>
  );
}
