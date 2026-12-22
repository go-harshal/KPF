import PublicConfirm from '../../../components/PublicConfirm.js';
import PublicShell from '../../../components/PublicShell.js';
import { messages } from '../../../lib/i18n.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Confirm your email | Kunal Poultry Farms' };
export const dynamic = 'force-dynamic';

// Works in the same browser the sign-up was opened in: the confirmation belongs to that session.
export default async function HandoffVerifyPage() {
  const lang = await currentLanguage();
  return (
    <PublicShell>
      <PublicConfirm lang={lang} path="/bff/handoff/verify" doneText={messages[lang].pub_handoffVerified} />
    </PublicShell>
  );
}
