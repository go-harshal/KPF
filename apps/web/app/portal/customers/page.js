import CustomersList from '../../../components/CustomersList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Customers | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CustomersPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <CustomersList lang={lang} />
    </div>
  );
}
