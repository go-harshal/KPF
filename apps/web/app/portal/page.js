import Dashboard from '../../components/Dashboard.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Dashboard | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PortalHome() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <Dashboard lang={lang} />
    </div>
  );
}
