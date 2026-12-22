import NewTicket from '../../../../components/NewTicket.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'New ticket | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function NewTicketPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <NewTicket lang={lang} />
    </div>
  );
}
