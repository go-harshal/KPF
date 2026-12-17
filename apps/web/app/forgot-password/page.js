import Preferences from '../../components/Preferences.js';
import StaffForgot from '../../components/StaffForgot.js';
import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Forgot your password | KPF Management Portal' };
export const dynamic = 'force-dynamic';

// Public: a staff member who cannot sign in asks for a reset link here.
export default async function ForgotPasswordPage() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <h1>{t.appName}</h1>
      <StaffForgot lang={lang} />
    </main>
  );
}
