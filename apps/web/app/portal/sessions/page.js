import SessionsList from '../../../components/SessionsList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Signed-in devices | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function SessionsPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <SessionsList lang={lang} />
    </div>
  );
}
