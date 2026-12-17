import Preferences from '../../components/Preferences.js';
import StaffActivate from '../../components/StaffActivate.js';
import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Set up your account | KPF Management Portal' };
export const dynamic = 'force-dynamic';

// Public: a new staff member opens the e-mailed link here before they have a password or a session.
export default async function ActivatePage() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <h1>{t.appName}</h1>
      <StaffActivate lang={lang} />
    </main>
  );
}
