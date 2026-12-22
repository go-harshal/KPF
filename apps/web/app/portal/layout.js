import { cookies } from 'next/headers';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import SideMenu from '../../components/SideMenu.js';
import BrandLogo from '../../components/BrandLogo.js';
import InboxBell from '../../components/InboxBell.js';
import Preferences from '../../components/Preferences.js';
import SignOutButton from '../../components/SignOutButton.js';
import { bff } from '../../lib/bff-instance.js';
import { ADMIN_COOKIE } from '../../lib/bff.js';
import { messages } from '../../lib/i18n.js';
import { navFor } from '../../lib/nav.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const dynamic = 'force-dynamic';

// Every portal page sits in this shell. It asks the API who is signed in; no session sends the person to sign-in.
// (The API still checks every call. This only decides what to show.)
export default async function PortalLayout({ children }) {
  const jar = await cookies();
  const { status, user } = await bff.me(jar.get(ADMIN_COOKIE)?.value);
  if (status !== 200 || !user) redirect('/login');
  const lang = await currentLanguage();
  const t = messages[lang];
  const groups = navFor({ role: user.managementRole, restrictions: user.restrictions });
  return (
    <div className="shell" lang={lang}>
      <header className="shell__bar">
        <BrandLogo />
        <strong className="shell__brand">{t.appName}</strong>
        <InboxBell lang={lang} />
        <Preferences lang={lang} signedIn />
        <span className="shell__who">
          {user.fullName || user.email}{' '}
          <span className="status status--info">{t[`role_${user.managementRole}`] ?? user.managementRole}</span>
        </span>
        <Link href="/portal/sessions">{t.sess_link}</Link>
        <SignOutButton lang={lang} />
      </header>
      <aside className="shell__side">
        <SideMenu groups={groups} labels={t} />
      </aside>
      <main id="main" className="shell__main">
        {children}
      </main>
    </div>
  );
}
