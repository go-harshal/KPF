import PinAssignments from '../../../components/PinAssignments.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentAccess } from '../../../lib/server-session.js';

export const metadata = { title: 'Marketing PIN codes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PinAssignmentsPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <PinAssignments lang={lang} canWrite={canOpen(access, 'pinAssignments', ['write'])} />
    </div>
  );
}
