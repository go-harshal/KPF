import OnboardingList from '../../../components/OnboardingList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Customer approvals | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function OnboardingPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <OnboardingList lang={lang} />
    </div>
  );
}
