import ContentIndex from '../../../components/ContentIndex.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Content | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function ContentPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <ContentIndex lang={lang} />
    </div>
  );
}
