import ProductDetail from '../../../../components/ProductDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Product | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ProductPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const role = await currentRole();
  const canWrite = canOpen(role, 'catalogue', ['write']);
  const canArchive = canOpen(role, 'catalogue', ['delete']);
  return (
    <div lang={lang}>
      <ProductDetail lang={lang} id={id} canWrite={canWrite} canArchive={canArchive} />
    </div>
  );
}
