import OrderDetail from '../../../../components/OrderDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Order | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  const canDecide = canOpen(role, 'orders', ['decide']);
  const canWrite = canOpen(role, 'orders', ['write']);
  return (
    <div lang={lang}>
      <OrderDetail lang={lang} id={id} canDecide={canDecide} canWrite={canWrite} />
    </div>
  );
}
