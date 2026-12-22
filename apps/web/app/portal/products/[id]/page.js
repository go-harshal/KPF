import ProductDetail from '../../../../components/ProductDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Product | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ProductPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const access = await currentAccess();
  const canWrite = canOpen(access, 'catalogue', ['write']);
  const canArchive = canOpen(access, 'catalogue', ['delete']);
  // Bringing an earlier version back is Super Admin only (PRD 9.4).
  const canRestore = canOpen(access, 'catalogue', ['override']);
  return (
    <div lang={lang}>
      <ProductDetail lang={lang} id={id} canWrite={canWrite} canArchive={canArchive} canRestore={canRestore} />
    </div>
  );
}
