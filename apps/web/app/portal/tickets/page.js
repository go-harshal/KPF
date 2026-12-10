import TicketsList from '../../../components/TicketsList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Support tickets | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function TicketsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <TicketsList lang={lang} />
    </div>
  );
}
