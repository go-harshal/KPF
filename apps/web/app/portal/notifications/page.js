import NotificationsPanel from '../../../components/NotificationsPanel.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Notifications | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function NotificationsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <NotificationsPanel lang={lang} />
    </div>
  );
}
