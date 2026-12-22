import PublicConfirm from '../../../components/PublicConfirm.js';
import PublicShell from '../../../components/PublicShell.js';
import { messages } from '../../../lib/i18n.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Confirm your email | Kunal Poultry Farms' };
export const dynamic = 'force-dynamic';

export default async function VerifyEmailPage() {
  const lang = await currentLanguage();
  return (
    <PublicShell>
      <PublicConfirm lang={lang} path="/bff/auth/customer-verify" doneText={messages[lang].pub_verifyDone} />
    </PublicShell>
  );
}
