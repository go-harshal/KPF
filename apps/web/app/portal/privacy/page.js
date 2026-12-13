import RightsList from '../../../components/RightsList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Data-rights request | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function Page() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <RightsList lang={lang} kind="privacy" />
    </div>
  );
}
