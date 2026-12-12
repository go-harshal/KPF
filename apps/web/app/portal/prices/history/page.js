import PriceHistory from '../../../../components/PriceHistory.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Price history | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PriceHistoryPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <PriceHistory lang={lang} />
    </div>
  );
}
