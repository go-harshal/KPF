import CustomerDetail from '../../../../components/CustomerDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Customer | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CustomerPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  const canWrite = canOpen(role, 'endUsers', ['write']);
  const canClassify = canOpen(role, 'customerClassification', ['write']);
  const canDelete = canOpen(role, 'endUsers', ['delete']);
  return (
    <div lang={lang}>
      <CustomerDetail lang={lang} id={id} canWrite={canWrite} canClassify={canClassify} canDelete={canDelete} />
    </div>
  );
}
