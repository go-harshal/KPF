import Handoff from '../../components/Handoff.js';
import PublicShell from '../../components/PublicShell.js';
import { loadPublished } from '../../lib/public-cms.js';
import { currentLanguage } from '../../lib/server-lang.js';

export const metadata = { title: 'Finish your sign-up | Kunal Poultry Farms' };
export const dynamic = 'force-dynamic';

export default async function HandoffPage() {
  const lang = await currentLanguage();
  const [terms, privacy] = await Promise.all([loadPublished('terms'), loadPublished('privacy')]);
  return (
    <PublicShell>
      <Handoff lang={lang} termsVersion={terms?.version ?? null} privacyVersion={privacy?.version ?? null} />
    </PublicShell>
  );
}
