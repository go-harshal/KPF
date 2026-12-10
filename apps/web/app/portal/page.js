import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import Preferences from '../../components/Preferences.js';
import SignOutButton from '../../components/SignOutButton.js';
import { bff } from '../../lib/bff-instance.js';
import { ADMIN_COOKIE } from '../../lib/bff.js';
import { messages } from '../../lib/i18n.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Portal | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PortalHome() {
  const jar = await cookies();
  const { status, user } = await bff.me(jar.get(ADMIN_COOKIE)?.value);
  // No session, or the API refused it: back to sign-in. (The API still checks every call; this only decides what to show.)
  if (status !== 200 || !user) redirect('/login');
  const lang = await currentLanguage();
  const t = messages[lang];
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <h1>{t.portalHome}</h1>
      <p>
        {t.signedInAs}: <strong>{user.fullName || user.email}</strong>
      </p>
      <p>
        {t.role}: <strong>{user.managementRole ?? '-'}</strong>
      </p>
      <p className="notice">{t.portalNote}</p>
      <SignOutButton lang={lang} />
    </main>
  );
}
