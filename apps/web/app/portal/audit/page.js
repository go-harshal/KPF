import AuditList from '../../../components/AuditList.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const metadata = { title: 'Audit log | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AuditPage() {
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <AuditList lang={lang} />
    </div>
  );
}
