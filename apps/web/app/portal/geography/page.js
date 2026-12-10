import GeographyBrowser from '../../../components/GeographyBrowser.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Areas and PIN codes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function GeographyPage() {
  const lang = await currentLanguage();
  const canWrite = canOpen(await currentRole(), 'areaPin', ['write']);
  return (
    <div lang={lang}>
      <GeographyBrowser lang={lang} canWrite={canWrite} />
    </div>
  );
}
