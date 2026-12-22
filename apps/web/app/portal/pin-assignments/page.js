import PinAssignments from '../../../components/PinAssignments.js';
import { canOpen } from '../../../lib/nav.js';
import { currentLanguage } from '../../../lib/server-lang.js';
import { currentRole } from '../../../lib/server-session.js';

export const metadata = { title: 'Marketing PIN codes | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function PinAssignmentsPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <PinAssignments lang={lang} canWrite={canOpen(role, 'pinAssignments', ['write'])} />
    </div>
  );
}
