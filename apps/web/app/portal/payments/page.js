import PaymentsList from '../../../components/PaymentsList.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Payments | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PaymentsPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <PaymentsList lang={lang} canDecide={canOpen(access, 'payments', ['decide'])} canRefund={canOpen(access, 'refunds', ['decide'])} />
    </div>
  );
}
