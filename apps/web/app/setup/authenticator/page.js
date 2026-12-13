import FirstSetup from '../../../components/FirstSetup.js';
import Preferences from '../../../components/Preferences.js';
import { messages } from '../../../lib/i18n.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'First-time set-up | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function SetupPage() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <h1>{t.appName}</h1>
      <FirstSetup lang={lang} start="enrol" />
    </main>
  );
}
