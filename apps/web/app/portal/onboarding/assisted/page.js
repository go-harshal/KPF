import AssistedSignup from '../../../../components/AssistedSignup.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';

export const metadata = { title: 'Assisted sign-up | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AssistedSignupPage() {
  const lang = await currentLanguage();
  const access = await currentAccess();
  return (
    <div lang={lang}>
      <AssistedSignup lang={lang} canWrite={canOpen(access, 'onboardingDrafts', ['create'])} />
    </div>
  );
}
