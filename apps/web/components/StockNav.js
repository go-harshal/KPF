// The stock screens share one small menu. The current page is marked with aria-current, not by colour alone.
import Link from 'next/link';
import { messages } from '../lib/i18n.js';

const LINKS = [
  ['levels', '/portal/inventory', 'inv_nav_levels'],
  ['movements', '/portal/inventory/movements', 'inv_nav_movements'],
  ['opening', '/portal/inventory/opening', 'inv_nav_opening'],
  ['adjustments', '/portal/inventory/adjustments', 'inv_nav_adjustments'],
  ['counts', '/portal/inventory/counts', 'inv_nav_counts'],
  ['exceptions', '/portal/inventory/exceptions', 'inv_nav_exceptions'],
];

export default function StockNav({ lang, current }) {
  const t = messages[lang];
  return (
    <nav aria-label={t.inv_nav_label} className="subnav">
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
