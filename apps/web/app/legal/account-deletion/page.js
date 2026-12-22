import PublicShell from '../../../components/PublicShell.js';
import { messages } from '../../../lib/i18n.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Delete your account | Kunal Poultry Farms' };
export const dynamic = 'force-dynamic';

// How to ask for an account to be deleted (Google Play requires a web address for this). The contact address is a deployment setting
// (KPF_CONTACT_EMAIL); none is assumed.
export default async function AccountDeletionPage() {
  const t = messages[await currentLanguage()];
  const contact = String(process.env.KPF_CONTACT_EMAIL ?? '').trim();
  return (
    <PublicShell>
      <h2 className="form-title">{t.pub_deleteTitle}</h2>
      <p>{t.pub_deleteApp}</p>
      {contact ? (
        <p>
          {t.pub_deleteEmail} <a href={`mailto:${contact}`}>{contact}</a>
        </p>
      ) : null}
      <p>{t.pub_deleteKept}</p>
    </PublicShell>
  );
}
