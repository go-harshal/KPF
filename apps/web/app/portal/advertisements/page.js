import AdsAdmin from '../../../components/AdsAdmin.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Advertisements | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AdvertisementsPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <AdsAdmin
        lang={lang}
        canCreate={canOpen(access, 'advertisements', ['create'])}
        canWrite={canOpen(access, 'advertisements', ['write'])}
        canArchive={canOpen(access, 'advertisements', ['delete'])}
      />
    </div>
  );
}
