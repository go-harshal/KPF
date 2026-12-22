import { notFound } from 'next/navigation';
import PublicShell from '../../../components/PublicShell.js';
import { messages } from '../../../lib/i18n.js';
import { inLanguage, loadPublished } from '../../../lib/public-cms.js';
import { currentLanguage } from '../../../lib/server-lang.js';

export const dynamic = 'force-dynamic';

// The published Terms, Privacy Notice and business contact text, readable without the app (the app stores ask for a web address of
// the privacy policy). What they say is written in the portal; nothing is shown that was not published.
const TITLES = { terms: 'pub_terms', privacy: 'pub_privacy', contact: 'pub_contact' };

export default async function LegalPage({ params }) {
  const { key } = await params;
  if (!Object.hasOwn(TITLES, key)) notFound();
  const lang = await currentLanguage();
  const t = messages[lang];
  const doc = await loadPublished(key);
  return (
    <PublicShell>
      <h2 className="form-title">{t[TITLES[key]]}</h2>
      {doc ? <div style={{ whiteSpace: 'pre-wrap' }}>{inLanguage(doc.content, lang)}</div> : <p>{t.pub_notPublished}</p>}
    </PublicShell>
  );
}
