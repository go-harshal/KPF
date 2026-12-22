import StockCounts from '../../../../components/StockCounts.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Stock counts | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <StockCounts lang={lang} canCreate={canOpen(access, 'inventory', ['create'])} canDecide={canOpen(access, 'inventory', ['decide'])} />
    </div>
  );
}
