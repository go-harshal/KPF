import StockMovements from '../../../../components/StockMovements.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Stock movements | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <StockMovements lang={lang} />
    </div>
  );
}
