// The small menu shared by the Prices pages.
import Link from 'next/link';
import { messages } from '../lib/i18n.js';

const LINKS = [
  ['rules', '/portal/prices', 'prc_nav_rules'],
  ['classes', '/portal/prices/classes', 'prc_nav_classes'],
  ['defaults', '/portal/prices/defaults', 'prc_nav_defaults'],
  ['history', '/portal/prices/history', 'prc_nav_history'],
];

/** The current page is marked with aria-current, not by colour alone. */
export function PricingNav({ lang, current }) {
  const t = messages[lang];
  return (
    <nav aria-label={t.prc_nav_label} className="subnav">
      <ul>
        {LINKS.map(([id, href, key]) => (
          <li key={id}>
            <Link href={href} aria-current={id === current ? 'page' : undefined}>
              {t[key]}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}
