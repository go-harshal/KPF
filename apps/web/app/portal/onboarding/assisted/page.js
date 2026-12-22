import AssistedSignup from '../../../../components/AssistedSignup.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentRole } from '../../../../lib/server-session.js';

export const metadata = { title: 'Assisted sign-up | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AssistedSignupPage() {
  const lang = await currentLanguage();
  const role = await currentRole();
  return (
    <div lang={lang}>
      <AssistedSignup lang={lang} canWrite={canOpen(role, 'onboardingDrafts', ['create'])} />
    </div>
  );
}
