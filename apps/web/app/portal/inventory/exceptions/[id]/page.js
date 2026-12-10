import StockExceptionDetail from '../../../../../components/StockExceptionDetail.js';
import { currentLanguage } from '../../../../../lib/server-lang.js';

export const metadata = { title: 'Stock exception | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function StockExceptionPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <StockExceptionDetail lang={lang} id={id} />
    </div>
  );
}
