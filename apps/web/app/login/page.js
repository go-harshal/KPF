import BrandLogo from '../../components/BrandLogo.js';
import Preferences from '../../components/Preferences.js';
import SignInForm from '../../components/SignInForm.js';
import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Sign in | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <BrandLogo />
      <h1>{t.appName}</h1>
      <h2 className="form-title">{t.signInTitle}</h2>
      <SignInForm lang={lang} />
    </main>
  );
}
