import OrdersList from '../../../components/OrdersList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Orders | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OrdersPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <OrdersList lang={lang} />
    </div>
  );
}
