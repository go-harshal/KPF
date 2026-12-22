import OnboardingDetail from '../../../../components/OnboardingDetail.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Customer approval | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OnboardingPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  const access = await currentAccess();
  const canDecide = canOpen(access, 'onboardingApproval', ['decide']);
  const canOverride = canOpen(access, 'onboardingApproval', ['override']);
  return (
    <div lang={lang}>
      <OnboardingDetail lang={lang} id={id} canDecide={canDecide} canOverride={canOverride} />
    </div>
  );
}
