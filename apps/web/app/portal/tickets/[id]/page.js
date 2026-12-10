import TicketDetail from '../../../../components/TicketDetail.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Ticket | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function TicketPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <TicketDetail lang={lang} id={id} role={role} />
    </div>
  );
}
