import StockOpening from '../../../../components/StockOpening.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Opening stock | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <StockOpening lang={lang} canConfigure={canOpen(access, 'inventory', ['configure'])} />
    </div>
  );
}
