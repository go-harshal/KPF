import '@fontsource/noto-sans/400.css';
import '@fontsource/noto-sans/600.css';
import '@fontsource/noto-sans/700.css';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/600.css';
import '@fontsource/noto-sans-devanagari/700.css';
import './tokens.css';
import './globals.css';
import BrandTheme from '../components/BrandTheme.js';
import { messages } from '../lib/i18n.js';
import { currentLanguage } from '../lib/server-lang.js';

export const metadata = {
  title: 'KPF Management Portal',
  description: 'Kunal Poultry Farms management portal',
  robots: { index: false, follow: false },
};

// Reading the language cookie also makes every page render per request, which the one-time script value needs (proxy.js).
export default async function RootLayout({ children }) {
  const lang = await currentLanguage();
  return (
    <html lang={lang}>
      <body>
        <BrandTheme />
        <a className="skip-link" href="#main">
          {messages[lang].skip}
        </a>
        {children}
      </body>
    </html>
  );
}
