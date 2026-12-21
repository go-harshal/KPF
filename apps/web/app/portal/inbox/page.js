import InboxList from '../../../components/InboxList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Inbox | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function InboxPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <InboxList lang={lang} />
    </div>
  );
}
