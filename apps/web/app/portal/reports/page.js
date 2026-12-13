import SalesReport from '../../../components/SalesReport.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Reports | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <SalesReport lang={lang} />
    </div>
  );
}
