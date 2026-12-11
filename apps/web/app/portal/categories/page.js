import CategoriesAdmin from '../../../components/CategoriesAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Categories | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CategoriesPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <CategoriesAdmin lang={lang} canWrite={canOpen(role, 'catalogue', ['write'])} canArchive={canOpen(role, 'catalogue', ['delete'])} />
    </div>
  );
}
