import CustomerDetail from '../../../../components/CustomerDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Customer | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CustomerPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const canWrite = canOpen(await currentRole(), 'endUsers', ['write']);
  return (
    <div lang={lang}>
      <CustomerDetail lang={lang} id={id} canWrite={canWrite} />
    </div>
  );
}
