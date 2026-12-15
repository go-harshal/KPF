import ExportsPanel from '../../../components/ExportsPanel.js';
import ImportsPanel from '../../../components/ImportsPanel.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Imports and exports | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function DataPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <ExportsPanel lang={lang} />
      <ImportsPanel lang={lang} />
    </div>
  );
}
