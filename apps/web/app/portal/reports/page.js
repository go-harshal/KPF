import Link from 'next/link';
import SalesReport from '../../../components/SalesReport.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { messages } from '../../../lib/i18n.js';

export const metadata = { title: 'Reports | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ReportsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <p>
        <Link href="/portal/reports/support">{messages[lang].tr_link}</Link>
      </p>
      <SalesReport lang={lang} />
    </div>
  );
}
