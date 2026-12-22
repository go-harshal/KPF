import ProductsList from '../../../components/ProductsList.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Products | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ProductsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <ProductsList lang={lang} canWrite={canOpen(await currentAccess(), 'catalogue', ['write'])} />
    </div>
  );
}
