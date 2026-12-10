import AuditDetail from '../../../../components/AuditDetail.js';
import { currentLanguage } from '../../../../lib/server-lang.js';

export const metadata = { title: 'Audit event | KPF Management Portal' };
export const dynamic = 'force-dynamic';

export default async function AuditEventPage({ params }) {
  const { id } = await params;
  const lang = await currentLanguage();
  return (
    <div lang={lang}>
      <AuditDetail lang={lang} id={id} />
    </div>
  );
}
