import Preferences from '../../components/Preferences.js';
import StaffReset from '../../components/StaffReset.js';
import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Choose a new password | KPF Management Portal' };
export const dynamic = 'force-dynamic';

// Public: a staff member opens the e-mailed reset link here, with no session.
export default async function ResetPasswordPage() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <h1>{t.appName}</h1>
      <StaffReset lang={lang} />
    </main>
  );
}
