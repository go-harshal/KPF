import StockLevels from '../../../components/StockLevels.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Stock | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  const canRecord = canOpen(await currentRole(), 'inventory', ['create']);
  return (
    <div lang={lang}>
      <StockLevels lang={lang} canRecord={canRecord} />
    </div>
  );
}
