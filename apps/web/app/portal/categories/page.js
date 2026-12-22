import CategoriesAdmin from '../../../components/CategoriesAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Categories | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function CategoriesPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <CategoriesAdmin
        lang={lang}
        canWrite={canOpen(access, 'catalogue', ['write'])}
        canArchive={canOpen(access, 'catalogue', ['delete'])}
        canRestore={canOpen(access, 'catalogue', ['override'])}
      />
    </div>
  );
}
