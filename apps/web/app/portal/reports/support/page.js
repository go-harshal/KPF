import TicketReport from '../../../../components/TicketReport.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Support report | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function SupportReportPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <TicketReport lang={lang} />
    </div>
  );
}
