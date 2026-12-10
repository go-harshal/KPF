'use client';
// The menu: always visible beside the page on wide screens; on narrow screens it sits behind a Menu button so the page content
// is not pushed below 20 links. The button states whether the menu is open (aria-expanded) and closes it after a choice.
import { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import NavLinks from './NavLinks.js';

export default function SideMenu({ groups, labels }) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  useEffect(() => {
    // Closing after the page changes is the point; this is a reaction to navigation, not derived state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(false);
  }, [pathname]);
  return (
    <>
      <button type="button" className="menu-toggle" aria-expanded={open} aria-controls="site-menu" onClick={() => setOpen((o) => !o)}>
        {labels.menu}
      </button>
      <div id="site-menu" className="menu-body" data-open={open}>
        <NavLinks groups={groups} labels={labels} />
      </div>
    </>
  );
}
