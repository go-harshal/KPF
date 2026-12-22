import { notFound } from 'next/navigation';
import PublicShell from '../../../components/PublicShell.js';
import { messages } from '../../../lib/i18n.js';
import { inLanguage, loadPublished } from '../../../lib/public-cms.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const dynamic = 'force-dynamic';

// The published Terms and Privacy Notice, readable without the app (the app stores ask for a web address of the privacy policy).
export default async function LegalPage({ params }) {
  const { key } = await params;
  if (!['terms', 'privacy'].includes(key)) notFound();
  const lang = await currentLanguage();
  const t = messages[lang];
  const doc = await loadPublished(key);
  return (
    <PublicShell>
      <h2 className="form-title">{key === 'terms' ? t.pub_terms : t.pub_privacy}</h2>
      {doc ? <div style={{ whiteSpace: 'pre-wrap' }}>{inLanguage(doc.content, lang)}</div> : <p>{t.pub_notPublished}</p>}
    </PublicShell>
  );
}
