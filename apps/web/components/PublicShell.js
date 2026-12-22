import BrandLogo from './BrandLogo.js';
import Preferences from './Preferences.js';
import { messages } from '../lib/i18n.js';
import { currentLanguage } from '../lib/server-lang.js';

/** The frame of every public customer page: language and theme choice, the business name, the page. */
export default async function PublicShell({ children }) {
  const lang = await currentLanguage();
  return (
    <main id="main" lang={lang}>
      <Preferences lang={lang} />
      <BrandLogo />
      <h1>{messages[lang].pub_brand}</h1>
      {children}
    </main>
  );
}
