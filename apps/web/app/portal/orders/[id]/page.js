import OrderDetail from '../../../../components/OrderDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Order | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const access = await currentAccess();
  const canDecide = canOpen(access, 'orders', ['decide']);
  const canWrite = canOpen(access, 'orders', ['write']);
  const canWeigh = canOpen(access, 'actualWeight', ['write']); // PRD 10.4
  const canCash = canOpen(access, 'cashCollection', ['override']); // counter cash is the Super Admin's (D-0281)
  return (
    <div lang={lang}>
      <OrderDetail lang={lang} id={id} canDecide={canDecide} canWrite={canWrite} canWeigh={canWeigh} canCash={canCash} />
    </div>
  );
}
