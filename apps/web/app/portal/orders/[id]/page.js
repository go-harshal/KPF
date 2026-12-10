import OrderDetail from '../../../../components/OrderDetail.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Order | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OrderPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <OrderDetail lang={lang} id={id} />
    </div>
  );
}
