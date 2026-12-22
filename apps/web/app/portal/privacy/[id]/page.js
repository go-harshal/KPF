import RightsDetail from '../../../../components/RightsDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Data-rights request | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const canAct = canOpen(await currentAccess(), 'privacyRequests', ['decide']);
  return (
    <div lang={lang}>
      <RightsDetail lang={lang} kind="privacy" id={id} canAct={canAct} />
    </div>
  );
}
