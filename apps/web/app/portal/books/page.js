import BooksAdmin from '../../../components/BooksAdmin.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Business statements | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function BooksPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <BooksAdmin lang={lang} />
    </div>
  );
}
