import AdsAdmin from '../../../components/AdsAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Advertisements | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AdvertisementsPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <AdsAdmin
        lang={lang}
        canCreate={canOpen(role, 'advertisements', ['create'])}
        canWrite={canOpen(role, 'advertisements', ['write'])}
        canArchive={canOpen(role, 'advertisements', ['delete'])}
      />
    </div>
  );
}
