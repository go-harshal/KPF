'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';

/** The menu for the signed-in role. Built screens are links; the rest are plain text with a visible "not built" label (not colour only). */
export default function NavLinks({ groups, labels }) {
  const pathname = usePathname();
  return (
    <nav aria-label={labels.navLabel} className="nav">
      {groups.map((g) => (
        <section key={g.id} aria-labelledby={`nav-${g.id}`}>
          <h2 id={`nav-${g.id}`} className="nav__group">
            {labels[`group_${g.id}`]}
          </h2>
          <ul>
            {g.items.map((i) => (
              <li key={i.id}>
                {i.built ? (
                  <Link
                    href={i.href}
                    aria-current={pathname === i.href || (i.href !== '/portal' && pathname.startsWith(`${i.href}/`)) ? 'page' : undefined}
                    className="nav__link"
                  >
                    {labels[`nav_${i.id}`]}
                  </Link>
                ) : (
                  <span className="nav__link nav__link--off" aria-disabled="true">
                    {labels[`nav_${i.id}`]} <span className="status status--info">{labels.notBuilt}</span>
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
