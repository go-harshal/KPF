import StockExceptions from '../../../../components/StockExceptions.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Stock exceptions | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <StockExceptions lang={lang} />
    </div>
  );
}
