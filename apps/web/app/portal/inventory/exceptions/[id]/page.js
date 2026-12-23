import StockExceptionDetail from '../../../../../components/StockExceptionDetail.js';
import { canOpen } from '../../../../../lib/nav.js';
import { currentLanguage } from '../../../../../lib/server-lang.js';
import { currentAccess } from '../../../../../lib/server-session.js';

export const metadata = { title: 'Stock exception | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function StockExceptionPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <StockExceptionDetail lang={lang} id={id} canResolve={canOpen(access, 'inventory', ['decide'])} />
    </div>
  );
}
