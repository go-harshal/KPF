import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Dashboard | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PortalHome() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <div lang={lang}>
      <h1>{t.nav_dashboard}</h1>
      <p className="notice">{t.portalNote}</p>
    </div>
  );
}
