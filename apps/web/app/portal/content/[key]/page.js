import ContentEditor from '../../../../components/ContentEditor.js';
import { cleanKey } from '../../../../lib/content-rules.js';
import { canOpen } from '../../../../lib/nav.js';
import { currentLanguage } from '../../../../lib/server-lang.js';
import { currentAccess } from '../../../../lib/server-session.js';
import { messages } from '../../../../lib/i18n.js';

export const metadata = { title: 'Content | KPF Management Portal' };
export const dynamic = 'force-dynamic';

// A key with a broken percent sign in the address is just a key that is not valid.
function safeDecode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return '';
  }
}

export default async function ContentKeyPage({ params }) {
  const { key } = await params;
  const lang = await currentLanguage();
  const valid = cleanKey(safeDecode(key));
  if (!valid)
    return (
      <div lang={lang}>
        <h1>{messages[lang].cms_title}</h1>
        <p role="alert">{messages[lang].cms_key_bad}</p>
      </div>
    );
  const canWrite = canOpen(await currentAccess(), 'cms', ['write']);
  return (
    <div lang={lang}>
      <ContentEditor lang={lang} contentKey={valid} canWrite={canWrite} />
    </div>
  );
}
