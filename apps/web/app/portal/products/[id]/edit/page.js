import ProductForm from '../../../../../components/ProductForm.js';
import { messages } from '../../../../../lib/i18n.js';
import { canOpen } from '../../../../../lib/nav.js';
import { currentLanguage } from '../../../../../lib/server-lang.js';
import { currentAccess } from '../../../../../lib/server-session.js';

export const metadata = { title: 'Edit product | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function EditProductPage({ params, searchParams }) {
  const { id } = await params;
  const { created } = await searchParams;
  const lang = await currentLanguage();
  const access = await currentAccess();
  if (!canOpen(access, 'catalogue', ['write']))
    return (
      <div lang={lang}>
        <p role="alert" className="form-error">
          {messages[lang].cf_no_access}
        </p>
      </div>
    );
  return (
    <div lang={lang}>
      <ProductForm lang={lang} id={id} created={created === '1'} canTax={access.role === 'SUPER_ADMIN'} />
    </div>
  );
}
