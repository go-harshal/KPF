import RefundsList from '../../../components/RefundsList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Refunds | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function RefundsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <RefundsList lang={lang} />
    </div>
  );
}
