import PublicReset from '../../../components/PublicReset.js';
import PublicShell from '../../../components/PublicShell.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Choose a new password | Kunal Poultry Farms' };
export const dynamic = 'force-dynamic';

export default async function CustomerResetPage() {
  return (
    <PublicShell>
      <PublicReset lang={await currentLanguage()} />
    </PublicShell>
  );
}
