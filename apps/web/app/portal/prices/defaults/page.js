import ClassDefaultsAdmin from '../../../../components/ClassDefaultsAdmin.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Default pricing classes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ClassDefaultsPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <ClassDefaultsAdmin lang={lang} canWrite={canOpen(access, 'basePrice', ['write'])} />
    </div>
  );
}
