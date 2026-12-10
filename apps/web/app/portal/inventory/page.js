import StockLevels from '../../../components/StockLevels.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Stock | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <StockLevels lang={lang} />
    </div>
  );
}
