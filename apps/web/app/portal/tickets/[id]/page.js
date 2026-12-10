import TicketDetail from '../../../../components/TicketDetail.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Ticket | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function TicketPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <TicketDetail lang={lang} id={id} />
    </div>
  );
}
