import ProductsList from '../../../components/ProductsList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Products | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ProductsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <ProductsList lang={lang} />
    </div>
  );
}
